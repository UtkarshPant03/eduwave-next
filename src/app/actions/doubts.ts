"use server";

/**
 * Course doubt chat (5.2, SPEC-10). Every action re-checks on the server who may act on the
 * conversation (src/lib/data/doubts.ts doubtForUser: the student and the course's staff with
 * `chat.reply`; never administrators), validates its input with Zod and is rate limited per user.
 * The database enforces the rest (enrolment, authorship, locked = read-only, the 5-minute delete
 * window, at most 3 attachments): see drizzle/0014_doubt_chat.sql.
 */
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { rateLimit } from "@/lib/auth/throttle";
import {
  canDeleteDoubtMessage,
  DOUBT_MAX_ATTACHMENTS,
  DOUBT_MAX_BODY,
  DOUBT_MESSAGE_LIMIT,
  DOUBT_NEW_LIMIT,
  DOUBT_SUBJECT_MAX,
  DOUBT_SUBJECT_MIN,
  doubtAttachmentAllowed,
  doubtNotificationTitle,
  staffDoubtPath,
  studentDoubtPath,
} from "@/lib/doubts";
import { type DoubtAccess, doubtForUser, doubtPickerItems, doubtStaffIds, markDoubtRead, notifyDoubt, studentDoubtCourse } from "@/lib/data/doubts";
import { isCheckViolation, isIntegrityTrigger } from "@/lib/db-errors";
import { firstIssue, type FormState } from "@/lib/form";
import { stripImageMetadata } from "@/lib/image-metadata";
import { type CheckedFile, checkUploads } from "@/lib/uploads";

const uuid = z.uuid();
const optionalId = z.preprocess((v) => (v === "" || v == null ? undefined : v), uuid.optional());
const body = z.string().trim().max(DOUBT_MAX_BODY, `Messages can be at most ${DOUBT_MAX_BODY.toLocaleString("en-IN")} characters.`);

const startInput = z.object({
  courseId: uuid,
  subject: z
    .string()
    .trim()
    .min(DOUBT_SUBJECT_MIN, "Give your doubt a short subject.")
    .max(DOUBT_SUBJECT_MAX, `The subject can be at most ${DOUBT_SUBJECT_MAX} characters.`),
  body,
  itemId: optionalId,
});
const messageInput = z.object({ conversationId: uuid, body, itemId: optionalId });

const TOO_FAST = "You're sending messages too fast. Wait a minute and try again.";
const NOT_AVAILABLE = "This doubt isn't available.";

/** Images (metadata removed) and PDFs, at most 3, each checked by src/lib/uploads.ts. */
async function prepareAttachments(entries: FormDataEntryValue[]): Promise<CheckedFile[] | { error: string }> {
  const list = entries.filter((f): f is File => f instanceof File && f.size > 0);
  if (list.length > DOUBT_MAX_ATTACHMENTS) return { error: `You can attach at most ${DOUBT_MAX_ATTACHMENTS} files to a message.` };
  const wrong = list.find((f) => !doubtAttachmentAllowed(f.name));
  if (wrong) return { error: `${wrong.name.slice(0, 80)}: attach images (PNG, JPEG, WebP) or PDFs only.` };
  const checked = await checkUploads(list, DOUBT_MAX_ATTACHMENTS);
  if ("error" in checked) return checked;
  const out: CheckedFile[] = [];
  for (const f of checked) {
    if (!f.mimeType.startsWith("image/")) {
      out.push(f);
      continue;
    }
    const stripped = stripImageMetadata(f.mimeType, f.data);
    if ("error" in stripped) return { error: `${f.name.slice(0, 80)}: ${stripped.error}` };
    out.push({ ...f, data: stripped.data });
  }
  return out;
}

/** The linked item, if any: one the conversation's student can currently see (never a hidden one). */
async function pickItem(courseId: string, studentId: string, itemId: string | undefined) {
  if (!itemId) return { item: null };
  const item = (await doubtPickerItems(courseId, studentId)).find((i) => i.id === itemId);
  return item ? { item } : { error: "That course item can't be linked. Choose one from the list." };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function insertMessage(tx: Tx, conversationId: string, courseId: string, authorId: string, text: string, item: { id: string; kind: "resource" | "assignment" | "quiz" | "live" } | null, files: CheckedFile[]) {
  const [m] = await tx
    .insert(schema.doubtMessages)
    .values({ conversationId, courseId, authorId, body: text, itemId: item?.id ?? null, itemKind: item?.kind ?? null })
    .returning({ id: schema.doubtMessages.id });
  if (files.length) {
    await tx.insert(schema.doubtAttachments).values(
      files.map((f, position) => ({ messageId: m.id, conversationId, uploaderId: authorId, name: f.name, mimeType: f.mimeType, size: f.data.length, data: f.data, position })),
    );
  }
  return m.id;
}

/** A student starts a doubt in one of their courses (from the course page or an item page). */
export async function startDoubt(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (user.role !== "student") return { error: "Only students can start a doubt." };
  const parsed = startInput.safeParse({ courseId: formData.get("courseId"), subject: formData.get("subject"), body: formData.get("body") ?? "", itemId: formData.get("itemId") });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const course = await studentDoubtCourse(user, parsed.data.courseId);
  const files = await prepareAttachments(formData.getAll("files"));
  if ("error" in files) return files;
  if (!parsed.data.body && !files.length) return { error: "Write your question, or attach a photo or PDF of it." };
  const picked = await pickItem(course.id, user.id, parsed.data.itemId);
  if ("error" in picked) return { error: picked.error };
  if (!(await rateLimit(`doubt-new:${user.id}`, DOUBT_NEW_LIMIT.count, DOUBT_NEW_LIMIT.windowMs))) return { error: "You've started many doubts in the last hour. Try again later." };
  if (!(await rateLimit(`doubt-msg:${user.id}`, DOUBT_MESSAGE_LIMIT.count, DOUBT_MESSAGE_LIMIT.windowMs))) return { error: TOO_FAST };

  let conversationId: string;
  try {
    conversationId = await db.transaction(async (tx) => {
      const [c] = await tx
        .insert(schema.doubtConversations)
        .values({ courseId: course.id, studentId: user.id, subject: parsed.data.subject })
        .returning({ id: schema.doubtConversations.id });
      await insertMessage(tx, c.id, course.id, user.id, parsed.data.body, picked.item, files);
      return c.id;
    });
  } catch (err) {
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "Your doubt couldn't be sent. Reload the page and try again." };
    throw err;
  }
  await markDoubtRead(conversationId, user.id, studentDoubtPath(course.id, conversationId));
  await notifyDoubt(await doubtStaffIds(course.id), doubtNotificationTitle("new_doubt", course.code), staffDoubtPath(course.id, conversationId));
  redirect(studentDoubtPath(course.id, conversationId));
}

const pathFor = (a: DoubtAccess) => (a.side === "student" ? studentDoubtPath : staffDoubtPath)(a.course.id, a.conversation.id);

/** A message from the student or a member of the course's staff. */
export async function sendDoubtMessage(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = messageInput.safeParse({ conversationId: formData.get("conversationId"), body: formData.get("body") ?? "", itemId: formData.get("itemId") });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const access = await doubtForUser(user, parsed.data.conversationId);
  if (!access) return { error: NOT_AVAILABLE };
  const { conversation: c, course } = access;
  if (c.lockedAt) return { error: "This doubt is locked: no new messages can be added." };
  const files = await prepareAttachments(formData.getAll("files"));
  if ("error" in files) return files;
  const picked = await pickItem(course.id, c.studentId, parsed.data.itemId);
  if ("error" in picked) return { error: picked.error };
  if (!parsed.data.body && !files.length && !picked.item) return { error: "Write a message, attach a file or link a course item." };
  if (!(await rateLimit(`doubt-msg:${user.id}`, DOUBT_MESSAGE_LIMIT.count, DOUBT_MESSAGE_LIMIT.windowMs))) return { error: TOO_FAST };

  try {
    await db.transaction((tx) => insertMessage(tx, c.id, course.id, user.id, parsed.data.body, picked.item, files));
  } catch (err) {
    // E.g. locked, or the student unenrolled, between the check above and the insert.
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "Your message couldn't be sent. Reload the page and try again." };
    throw err;
  }
  await markDoubtRead(c.id, user.id, pathFor(access));
  if (access.side === "student") {
    await notifyDoubt(await doubtStaffIds(course.id), doubtNotificationTitle("student_message", course.code), staffDoubtPath(course.id, c.id));
  } else {
    await notifyDoubt([c.studentId], doubtNotificationTitle("staff_reply", course.code), studentDoubtPath(course.id, c.id));
  }
  refresh();
  return { success: "Message sent." };
}

/** The sender deletes their own message, within 5 minutes of sending it. */
export async function deleteDoubtMessage(conversationId: string, messageId: string): Promise<FormState> {
  const user = await requireUser();
  const ids = z.object({ conversationId: uuid, messageId: uuid }).safeParse({ conversationId, messageId });
  if (!ids.success) return { error: NOT_AVAILABLE };
  const access = await doubtForUser(user, ids.data.conversationId);
  if (!access) return { error: NOT_AVAILABLE };
  if (access.conversation.lockedAt) return { error: "This doubt is locked." };
  const msg = await db.query.doubtMessages.findFirst({
    where: (m, { and, eq }) => and(eq(m.id, ids.data.messageId), eq(m.conversationId, access.conversation.id)),
    columns: { id: true, authorId: true, createdAt: true, deletedAt: true },
  });
  const tooLate = "You can delete your own messages only within 5 minutes of sending them.";
  if (!msg || !canDeleteDoubtMessage(msg, user.id, Date.now())) return { error: tooLate };
  try {
    // The database empties the message, removes its attachments and writes the history.
    await db
      .update(schema.doubtMessages)
      .set({ deletedAt: sql`now()`, body: "", itemId: null, itemKind: null })
      .where(and(eq(schema.doubtMessages.id, msg.id), eq(schema.doubtMessages.authorId, user.id)));
  } catch (err) {
    if (isIntegrityTrigger(err)) return { error: tooLate };
    throw err;
  }
  refresh();
  return { success: "Message deleted." };
}

/** The student or staff mark the doubt resolved (a new message reopens it). */
export async function resolveDoubt(conversationId: string): Promise<FormState> {
  const user = await requireUser();
  const id = uuid.safeParse(conversationId);
  const access = id.success ? await doubtForUser(user, id.data) : null;
  if (!access) return { error: NOT_AVAILABLE };
  const c = access.conversation;
  if (c.lockedAt) return { error: "This doubt is locked." };
  if (c.status === "resolved") return { success: "Already resolved." };
  try {
    await db
      .update(schema.doubtConversations)
      .set({ status: "resolved", resolvedAt: sql`now()`, resolvedBy: user.id, changedBy: user.id })
      .where(eq(schema.doubtConversations.id, c.id));
  } catch (err) {
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "The doubt couldn't be marked resolved. Reload and try again." };
    throw err;
  }
  refresh();
  return { success: "Marked as resolved." };
}

const lockInput = z.object({
  conversationId: uuid,
  reason: z.string().trim().min(3, "Give a reason for locking (the student sees it).").max(500, "The reason can be at most 500 characters."),
});

/** Staff lock a doubt with a reason: it becomes read-only until unlocked. */
export async function lockDoubt(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = lockInput.safeParse({ conversationId: formData.get("conversationId"), reason: formData.get("reason") });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const access = await doubtForUser(user, parsed.data.conversationId);
  if (!access || access.side !== "staff") return { error: NOT_AVAILABLE };
  if (access.conversation.lockedAt) return { success: "Already locked." };
  try {
    await db
      .update(schema.doubtConversations)
      .set({ lockedAt: sql`now()`, lockedBy: user.id, lockReason: parsed.data.reason, changedBy: user.id })
      .where(eq(schema.doubtConversations.id, access.conversation.id));
  } catch (err) {
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "The doubt couldn't be locked. Reload and try again." };
    throw err;
  }
  refresh();
  return { success: "Doubt locked." };
}

export async function unlockDoubt(conversationId: string): Promise<FormState> {
  const user = await requireUser();
  const id = uuid.safeParse(conversationId);
  const access = id.success ? await doubtForUser(user, id.data) : null;
  if (!access || access.side !== "staff") return { error: NOT_AVAILABLE };
  if (!access.conversation.lockedAt) return { success: "Not locked." };
  try {
    await db
      .update(schema.doubtConversations)
      .set({ lockedAt: null, lockedBy: null, lockReason: null, changedBy: user.id })
      .where(eq(schema.doubtConversations.id, access.conversation.id));
  } catch (err) {
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "The doubt couldn't be unlocked. Reload and try again." };
    throw err;
  }
  refresh();
  return { success: "Doubt unlocked." };
}
