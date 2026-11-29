"use server";

/**
 * Quiz overrides, assignment extensions and quiz review options (4.10).
 *
 * All of them need `course.manage` (instructors and coordinators). Teaching assistants
 * can't grant overrides or extensions: they change deadlines and attempt limits, which are
 * course settings (decision documented in docs/FEATURES.md). Every change takes a reason
 * and the database keeps it in `override_events` (trigger, append-only).
 *
 * Removing an override sets all its values to NULL (the row stays, so its history does).
 */
import { refresh } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireInstructor } from "@/lib/auth/dal";
import { isCheckViolation, isIntegrityTrigger } from "@/lib/db-errors";
import { firstIssue, type FormState } from "@/lib/form";
import { formatDateTime } from "@/lib/format";
import { notifyUsers } from "@/lib/notify";
import { describeExtension, describeQuizOverride } from "@/lib/overrides";
import { cleanReviewItems, REVIEW_ITEMS } from "@/lib/quiz-review";

const uuid = z.uuid();
const optionalIso = (msg: string) =>
  z
    .string()
    .optional()
    .transform((s) => s || null)
    .pipe(z.iso.datetime({ message: msg }).transform((s) => new Date(s)).nullable());
const optionalInt = (min: number, max: number, msg: string) =>
  z
    .string()
    .optional()
    .transform((s) => (s ? Number(s) : null))
    .pipe(z.number({ message: msg }).int(msg).min(min, msg).max(max, msg).nullable());
const reason = z.string().trim().min(1, "Give a reason (it is kept in the history).").max(1000);
/** "user:<uuid>" or "group:<uuid>". */
const target = z
  .string()
  .regex(/^(user|group):[0-9a-f-]{36}$/i, "Choose a student or a group.")
  .transform((s) => {
    const [kind, id] = s.split(":");
    return kind === "user" ? { userId: id, groupId: null } : { userId: null, groupId: id };
  });

/** The student or group must belong to the course (the database checks both as well). */
async function checkTarget(courseId: string, t: { userId: string | null; groupId: string | null }): Promise<string | null> {
  if (t.userId) {
    const [row] = await db
      .select({ role: schema.users.role })
      .from(schema.enrollments)
      .innerJoin(schema.users, eq(schema.users.id, schema.enrollments.userId))
      .where(and(eq(schema.enrollments.courseId, courseId), eq(schema.enrollments.userId, t.userId)));
    return row?.role === "student" ? null : "That student isn't enrolled in this course.";
  }
  const g = await db.query.courseGroups.findFirst({ where: (x, { and, eq }) => and(eq(x.id, t.groupId!), eq(x.courseId, courseId)), columns: { id: true } });
  return g ? null : "That group isn't in this course.";
}

/** Who to tell about their changed dates: the student, or the group's members (never anyone else). */
async function recipients(t: { userId: string | null; groupId: string | null }) {
  if (t.userId) return [t.userId];
  const rows = await db.select({ id: schema.groupMembers.userId }).from(schema.groupMembers).where(eq(schema.groupMembers.groupId, t.groupId!));
  return rows.map((r) => r.id);
}

function dbRefusal(err: unknown): string | null {
  if (isIntegrityTrigger(err) || isCheckViolation(err)) {
    const msg = err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : "";
    if (/more attempts/.test(msg)) return "A student has already made more attempts than this would allow.";
    if (/enrolled/.test(msg)) return "That student isn't enrolled in this course.";
    return "The database refused this change (values out of range). Check the dates and numbers.";
  }
  return null;
}

/* ================================ quizzes ================================ */

const quizOverrideInput = z.object({
  quizId: uuid,
  target,
  opensAt: optionalIso("Choose a valid opening time."),
  deadline: optionalIso("Choose a valid deadline."),
  timeLimitMinutes: optionalInt(1, 1440, "The time limit is 1–1440 minutes."),
  maxAttempts: optionalInt(1, 10, "Attempts allowed: 1–10."),
  reason,
});

/** Creates or changes a student's or group's quiz override. */
export async function saveQuizOverride(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireInstructor();
  const parsed = quizOverrideInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const o = parsed.data;
  const quiz = await db.query.quizzes.findFirst({ where: (q, { eq }) => eq(q.id, o.quizId) });
  if (!quiz) return { error: "Quiz not found." };
  const course = await courseForInstructor(user, quiz.courseId, "course.manage");
  if (o.opensAt == null && o.deadline == null && o.timeLimitMinutes == null && o.maxAttempts == null)
    return { error: "Change at least one value (opening, deadline, time limit or attempts)." };
  const targetProblem = await checkTarget(course.id, o.target);
  if (targetProblem) return { error: targetProblem };
  const opens = o.opensAt ?? quiz.opensAt;
  const deadline = o.deadline ?? quiz.deadline;
  if (opens && opens.getTime() >= deadline.getTime()) return { error: "The quiz must open before the deadline that applies." };
  if (o.deadline && o.deadline.getTime() <= Date.now()) return { error: "The new deadline must be in the future." };

  const values = { opensAt: o.opensAt, deadline: o.deadline, timeLimitMinutes: o.timeLimitMinutes, maxAttempts: o.maxAttempts, reason: o.reason, setBy: user.id };
  try {
    await db
      .insert(schema.quizOverrides)
      .values({ courseId: course.id, quizId: quiz.id, ...o.target, ...values })
      .onConflictDoUpdate({ target: [schema.quizOverrides.quizId, schema.quizOverrides.userId, schema.quizOverrides.groupId], set: values });
  } catch (err) {
    const msg = dbRefusal(err);
    if (msg) return { error: msg };
    throw err;
  }
  const summary = describeQuizOverride(o, formatDateTime);
  await audit(user.id, "deadline_overridden", `${course.code} ${course.term}: quiz ${quiz.id} ${o.target.userId ? `student ${o.target.userId}` : `group ${o.target.groupId}`}: ${summary}`);
  await notifyUsers(await recipients(o.target), { title: `${course.code}: your settings for ${quiz.title} changed`, body: summary, link: `/student/quizzes/${quiz.id}` });
  refresh();
  return { success: "Override saved." };
}

const removeInput = z.object({ id: uuid, reason });

export async function removeQuizOverride(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireInstructor();
  const parsed = removeInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const row = await db.query.quizOverrides.findFirst({ where: (x, { eq }) => eq(x.id, parsed.data.id) });
  if (!row) return { error: "Override not found." };
  const course = await courseForInstructor(user, row.courseId, "course.manage");
  try {
    await db
      .update(schema.quizOverrides)
      .set({ opensAt: null, deadline: null, timeLimitMinutes: null, maxAttempts: null, reason: parsed.data.reason, setBy: user.id })
      .where(eq(schema.quizOverrides.id, row.id));
  } catch (err) {
    const msg = dbRefusal(err);
    if (msg) return { error: msg === "A student has already made more attempts than this would allow." ? "The student has already used the extra attempts this override gives, so it can't be removed. You can still change its other values." : msg };
    throw err;
  }
  await audit(user.id, "deadline_overridden", `${course.code} ${course.term}: quiz ${row.quizId} override ${row.id} removed`);
  refresh();
  return { success: "Override removed." };
}

/* ============================== assignments ============================== */

const extensionInput = z.object({
  assignmentId: uuid,
  target,
  dueAt: optionalIso("Choose a valid due date."),
  lateDays: optionalInt(0, 60, "The late window is 0–60 days."),
  reason,
});

/** Creates or changes a student's or group's assignment extension. */
export async function saveAssignmentExtension(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireInstructor();
  const parsed = extensionInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const e = parsed.data;
  const assignment = await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, e.assignmentId) });
  if (!assignment) return { error: "Assignment not found." };
  const course = await courseForInstructor(user, assignment.courseId, "course.manage");
  if (e.dueAt == null && e.lateDays == null) return { error: "Set a later due date or a late window." };
  if (e.dueAt && e.dueAt.getTime() <= assignment.dueAt.getTime()) return { error: "An extension's due date must be later than the assignment's own due date." };
  const targetProblem = await checkTarget(course.id, e.target);
  if (targetProblem) return { error: targetProblem };

  const values = { dueAt: e.dueAt, lateDays: e.lateDays, reason: e.reason, setBy: user.id };
  try {
    await db
      .insert(schema.assignmentExtensions)
      .values({ courseId: course.id, assignmentId: assignment.id, ...e.target, ...values })
      .onConflictDoUpdate({ target: [schema.assignmentExtensions.assignmentId, schema.assignmentExtensions.userId, schema.assignmentExtensions.groupId], set: values });
  } catch (err) {
    const msg = dbRefusal(err);
    if (msg) return { error: msg };
    throw err;
  }
  const summary = describeExtension(e, formatDateTime);
  await audit(user.id, "deadline_overridden", `${course.code} ${course.term}: assignment ${assignment.id} ${e.target.userId ? `student ${e.target.userId}` : `group ${e.target.groupId}`}: ${summary}`);
  await notifyUsers(await recipients(e.target), { title: `${course.code}: extension for ${assignment.title}`, body: summary, link: `/student/assignments/${assignment.id}` });
  refresh();
  return { success: "Extension saved." };
}

export async function removeAssignmentExtension(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireInstructor();
  const parsed = removeInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const row = await db.query.assignmentExtensions.findFirst({ where: (x, { eq }) => eq(x.id, parsed.data.id) });
  if (!row) return { error: "Extension not found." };
  const course = await courseForInstructor(user, row.courseId, "course.manage");
  await db
    .update(schema.assignmentExtensions)
    .set({ dueAt: null, lateDays: null, reason: parsed.data.reason, setBy: user.id })
    .where(eq(schema.assignmentExtensions.id, row.id));
  await audit(user.id, "deadline_overridden", `${course.code} ${course.term}: assignment ${row.assignmentId} extension ${row.id} removed`);
  refresh();
  return { success: "Extension removed." };
}

/* ============================ quiz review options ============================ */

const reviewItem = z.enum(REVIEW_ITEMS);

/** What students see of a finished attempt, right after it and after the quiz closes. */
export async function saveQuizReview(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireInstructor();
  const quizId = uuid.safeParse(formData.get("quizId"));
  const immediate = z.array(reviewItem).max(5).safeParse(formData.getAll("immediate"));
  const afterClose = z.array(reviewItem).max(5).safeParse(formData.getAll("afterClose"));
  if (!quizId.success || !immediate.success || !afterClose.success) return { error: "Invalid review options." };
  const quiz = await db.query.quizzes.findFirst({ where: (q, { eq }) => eq(q.id, quizId.data) });
  if (!quiz) return { error: "Quiz not found." };
  const course = await courseForInstructor(user, quiz.courseId, "course.manage");
  const now = cleanReviewItems(immediate.data);
  const later = cleanReviewItems(afterClose.data);
  await db.update(schema.quizzes).set({ reviewImmediate: now, reviewAfterClose: later }).where(eq(schema.quizzes.id, quiz.id));
  await audit(user.id, "quiz_review_changed", `${course.code} ${course.term}: quiz ${quiz.id} immediately [${now.join(", ")}], after close [${later.join(", ")}]`);
  refresh();
  return { success: "Review options saved." };
}
