/**
 * Course doubt chat (5.2, SPEC-10): who may read a conversation, lists, unread counts, messages.
 *
 * Privacy model: a conversation is readable ONLY by the student who started it (while enrolled in
 * the published course) and by the course's staff whose role has `chat.reply` (coordinators,
 * instructors, teaching assistants). Administrators, department managers, staff of other courses
 * and other students get the same "not found" as for an id that doesn't exist. Every page, Server
 * Action, polling endpoint and the attachment route goes through doubtForUser().
 */
import "server-only";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { courseForInstructor, courseStaffRole, type Course } from "@/lib/access";
import { type CourseStaffRole, STAFF_ROLE_LABEL, staffCan } from "@/lib/auth/capabilities";
import type { CurrentUser } from "@/lib/auth/dal";
import { doubtUnread, type DoubtStatus } from "@/lib/doubts";
import { notifyUsers } from "@/lib/notify";
import { hiddenItemIds } from "./availability";
import { courseOutline } from "./courses";
import { rowsOf } from "./sql";

const { doubtConversations: conv, doubtMessages: msgs, doubtAttachments: atts, doubtReads: reads, courses, users, enrollments } = schema;

export type Conversation = typeof conv.$inferSelect;
export type DoubtSide = "student" | "staff";
export type DoubtAccess = { conversation: Conversation; course: Course; side: DoubtSide; staffRole: CourseStaffRole | null };

/** The published course a student is enrolled in, or null (non-throwing). */
async function studentCourse(userId: string, courseId: string): Promise<Course | null> {
  const [row] = await db
    .select({ course: courses })
    .from(courses)
    .innerJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, userId)))
    .where(and(eq(courses.id, courseId), eq(courses.published, true)));
  return row?.course ?? null;
}

/** May this user read this conversation, and as which side? null = no (never says why). */
export async function doubtForUser(user: CurrentUser, conversationId: string): Promise<DoubtAccess | null> {
  const conversation = await db.query.doubtConversations.findFirst({ where: (c, { eq }) => eq(c.id, conversationId) });
  if (!conversation) return null;
  if (user.role === "student") {
    if (conversation.studentId !== user.id) return null;
    const course = await studentCourse(user.id, conversation.courseId);
    return course ? { conversation, course, side: "student", staffRole: null } : null;
  }
  // Admins are not course members: no special read access (privacy, SPEC-10 criterion 2).
  if (user.role !== "instructor") return null;
  const staffRole = await courseStaffRole(user.id, conversation.courseId);
  if (!staffCan(staffRole, "chat.reply")) return null;
  const course = await db.query.courses.findFirst({ where: (c, { eq }) => eq(c.id, conversation.courseId) });
  return course ? { conversation, course, side: "staff", staffRole } : null;
}

/** Pages: the conversation (404 otherwise), also checking it belongs to the course in the URL. */
export async function requireDoubt(user: CurrentUser, courseId: string, conversationId: string, side: DoubtSide): Promise<DoubtAccess> {
  const access = await doubtForUser(user, conversationId);
  if (!access || access.side !== side || access.course.id !== courseId) notFound();
  return access;
}

/** A course whose doubt inbox this staff member may open (admins: 404, as for everyone else). */
export async function staffDoubtCourse(user: CurrentUser, courseId: string): Promise<Course> {
  if (user.role !== "instructor") notFound();
  return courseForInstructor(user, courseId, "chat.reply");
}

/** A published course the student is enrolled in (for starting a doubt), or 404. */
export async function studentDoubtCourse(user: CurrentUser, courseId: string): Promise<Course> {
  if (user.role !== "student") notFound();
  const course = await studentCourse(user.id, courseId);
  if (!course) notFound();
  return course;
}

/* ================================ lists ================================ */

const listCols = {
  id: conv.id,
  courseId: conv.courseId,
  subject: conv.subject,
  status: conv.status,
  lockedAt: conv.lockedAt,
  createdAt: conv.createdAt,
  lastMessageAt: conv.lastMessageAt,
  lastStudentMessageAt: conv.lastStudentMessageAt,
  lastStaffMessageAt: conv.lastStaffMessageAt,
  readAt: reads.readAt,
};

/** A student's own doubts (one course or all), in courses they can still see, newest activity first. */
export async function listStudentDoubts(studentId: string, courseId?: string) {
  const rows = await db
    .select({ ...listCols, courseCode: courses.code, courseTitle: courses.title })
    .from(conv)
    .innerJoin(courses, and(eq(courses.id, conv.courseId), eq(courses.published, true)))
    .innerJoin(enrollments, and(eq(enrollments.courseId, conv.courseId), eq(enrollments.userId, studentId)))
    .leftJoin(reads, and(eq(reads.conversationId, conv.id), eq(reads.userId, studentId)))
    .where(courseId ? and(eq(conv.studentId, studentId), eq(conv.courseId, courseId)) : eq(conv.studentId, studentId))
    .orderBy(desc(conv.lastMessageAt));
  return rows.map((r) => ({ ...r, unread: doubtUnread("student", r, r.readAt) }));
}

/** A course's shared inbox for one staff member (their own read state), newest activity first. */
export async function listCourseInbox(courseId: string, userId: string) {
  const rows = await db
    .select({ ...listCols, studentName: users.name, universityId: users.studentId })
    .from(conv)
    .innerJoin(users, eq(users.id, conv.studentId))
    .leftJoin(reads, and(eq(reads.conversationId, conv.id), eq(reads.userId, userId)))
    .where(eq(conv.courseId, courseId))
    .orderBy(desc(conv.lastMessageAt));
  return rows.map((r) => ({ ...r, unread: doubtUnread("staff", r, r.readAt) }));
}

/** Number of the student's doubts with a staff message they haven't read (courses they can see). */
export async function studentUnreadDoubts(studentId: string): Promise<number> {
  const [row] = await rowsOf<{ n: number | string }>(sql`
    select count(*) as n
    from doubt_conversations c
    join courses co on co.id = c.course_id and co.published
    join enrollments e on e.course_id = c.course_id and e.user_id = ${studentId}::uuid
    left join doubt_reads r on r.conversation_id = c.id and r.user_id = ${studentId}::uuid
    where c.student_id = ${studentId}::uuid
      and c.last_staff_message_at is not null
      and (r.read_at is null or c.last_staff_message_at > r.read_at)`);
  return Number(row?.n ?? 0);
}

export type StaffDoubtCourse = { courseId: string; code: string; title: string; total: number; waiting: number; unread: number };

/**
 * Every course whose doubt inbox this staff member may open, with counts: all doubts, those
 * waiting for staff, and those with a student message this staff member hasn't read.
 */
export async function staffDoubtCourses(userId: string): Promise<StaffDoubtCourse[]> {
  const rows = await rowsOf<{ course_id: string; code: string; title: string; role: CourseStaffRole; total: number | string; waiting: number | string; unread: number | string }>(sql`
    select co.id as course_id, co.code, co.title, s.role,
      count(c.id) as total,
      count(c.id) filter (where c.status = 'open') as waiting,
      count(c.id) filter (where c.last_student_message_at is not null and (r.read_at is null or c.last_student_message_at > r.read_at)) as unread
    from course_staff s
    join courses co on co.id = s.course_id
    left join doubt_conversations c on c.course_id = co.id
    left join doubt_reads r on r.conversation_id = c.id and r.user_id = ${userId}::uuid
    where s.user_id = ${userId}::uuid
    group by co.id, co.code, co.title, s.role
    order by co.code`);
  return rows
    .filter((r) => staffCan(r.role, "chat.reply"))
    .map((r) => ({ courseId: r.course_id, code: r.code, title: r.title, total: Number(r.total), waiting: Number(r.waiting), unread: Number(r.unread) }));
}

/** Unread total for the navigation badge (students: their doubts; staff: all their courses' inboxes). */
export async function unreadDoubtTotal(user: CurrentUser): Promise<number> {
  if (user.role === "student") return studentUnreadDoubts(user.id);
  if (user.role === "instructor") return (await staffDoubtCourses(user.id)).reduce((s, c) => s + c.unread, 0);
  return 0;
}

/* ============================== course items ============================== */

export type PickerItem = { id: string; kind: "resource" | "assignment" | "quiz" | "live"; title: string; section: string };

/**
 * Items of the course that the conversation's STUDENT can currently see (restrict access and
 * hidden items applied, 4.7): the student's own outline, without labels. Greyed items are
 * included (the student sees their titles); hidden ones never are.
 */
export async function doubtPickerItems(courseId: string, studentId: string): Promise<PickerItem[]> {
  const outline = await courseOutline(courseId, studentId);
  return outline.flatMap((s) => s.items.filter((i) => i.resourceKind !== "label").map((i) => ({ id: i.id, kind: i.kind, title: i.title, section: s.title })));
}

export type ItemRef = { id: string; kind: PickerItem["kind"]; title: string | null; href: string | null; hiddenFromStudent: boolean };

/** Titles and links of the items referenced by messages, as the viewer may see them. */
async function resolveItemRefs(courseId: string, studentId: string, side: DoubtSide, refs: { id: string; kind: PickerItem["kind"] }[]): Promise<Map<string, ItemRef>> {
  const out = new Map<string, ItemRef>();
  if (!refs.length) return out;
  const ids = [...new Set(refs.map((r) => r.id))];
  const cols = (t: typeof schema.assignments | typeof schema.quizzes | typeof schema.liveSessions) => ({ id: t.id, title: t.title });
  const [res, asg, qz, live, hidden] = await Promise.all([
    db.select({ id: schema.resources.id, title: schema.resources.title, kind: schema.resources.kind }).from(schema.resources).where(and(eq(schema.resources.courseId, courseId), inArray(schema.resources.id, ids))),
    db.select(cols(schema.assignments)).from(schema.assignments).where(and(eq(schema.assignments.courseId, courseId), inArray(schema.assignments.id, ids))),
    db.select(cols(schema.quizzes)).from(schema.quizzes).where(and(eq(schema.quizzes.courseId, courseId), inArray(schema.quizzes.id, ids))),
    db.select(cols(schema.liveSessions)).from(schema.liveSessions).where(and(eq(schema.liveSessions.courseId, courseId), inArray(schema.liveSessions.id, ids))),
    hiddenItemIds(courseId, studentId),
  ]);
  const titles = new Map<string, { title: string; resourceKind?: string }>([
    ...res.map((r) => [r.id, { title: r.title, resourceKind: r.kind }] as const),
    ...[...asg, ...qz, ...live].map((r) => [r.id, { title: r.title }] as const),
  ]);
  for (const ref of refs) {
    const found = titles.get(ref.id);
    const hiddenFromStudent = hidden.has(ref.id);
    if (!found) {
      out.set(ref.id, { ...ref, title: null, href: null, hiddenFromStudent: false });
    } else if (side === "student" && hiddenFromStudent) {
      // Never name (or link) an item the student can't see.
      out.set(ref.id, { ...ref, title: null, href: null, hiddenFromStudent: true });
    } else {
      out.set(ref.id, { ...ref, title: found.title, href: itemHref(side, courseId, ref, found.resourceKind), hiddenFromStudent });
    }
  }
  return out;
}

function itemHref(side: DoubtSide, courseId: string, ref: { id: string; kind: PickerItem["kind"] }, resourceKind?: string): string {
  if (side === "student") {
    if (ref.kind === "assignment") return `/student/assignments/${ref.id}`;
    if (ref.kind === "quiz") return `/student/quizzes/${ref.id}`;
    // Materials, pages and folders open through eduWave (restrictions and views are checked there).
    if (ref.kind === "resource") return `/student/courses/${courseId}/open/${ref.id}`;
    return `/student/courses/${courseId}`;
  }
  if (ref.kind === "assignment") return `/instructor/assignments/${ref.id}`;
  if (ref.kind === "quiz") return `/instructor/quizzes/${ref.id}`;
  if (ref.kind === "resource" && resourceKind && resourceKind !== "material") return `/instructor/courses/${courseId}/items/${ref.id}`;
  return `/instructor/courses/${courseId}`;
}

/* ================================ messages ================================ */

export type DoubtAttachmentMeta = { id: string; name: string; mimeType: string; size: number };
export type DoubtMessageView = {
  id: string;
  authorId: string;
  authorName: string;
  /** "Student", or the author's staff role ("Instructor", "Teaching assistant", ...). */
  authorLabel: string;
  fromStudent: boolean;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
  item: ItemRef | null;
  attachments: DoubtAttachmentMeta[];
};

/** The messages of a conversation the caller has authorised (doubtForUser), oldest first. */
export async function doubtThread(access: DoubtAccess): Promise<DoubtMessageView[]> {
  const { conversation: c, side } = access;
  const [rows, staff, files] = await Promise.all([
    db
      .select({ id: msgs.id, authorId: msgs.authorId, authorName: users.name, body: msgs.body, itemId: msgs.itemId, itemKind: msgs.itemKind, createdAt: msgs.createdAt, deletedAt: msgs.deletedAt })
      .from(msgs)
      .innerJoin(users, eq(users.id, msgs.authorId))
      .where(eq(msgs.conversationId, c.id))
      .orderBy(asc(msgs.createdAt), asc(msgs.id)),
    db.select({ userId: schema.courseStaff.userId, role: schema.courseStaff.role }).from(schema.courseStaff).where(eq(schema.courseStaff.courseId, c.courseId)),
    // Metadata only: the bytes are served by /doubts/attachments/[id] after the same check.
    db.select({ id: atts.id, messageId: atts.messageId, name: atts.name, mimeType: atts.mimeType, size: atts.size }).from(atts).where(eq(atts.conversationId, c.id)).orderBy(asc(atts.position)),
  ]);
  const roles = new Map(staff.map((s) => [s.userId, s.role]));
  const refs = rows.flatMap((r) => (r.itemId && r.itemKind ? [{ id: r.itemId, kind: r.itemKind }] : []));
  const items = await resolveItemRefs(c.courseId, c.studentId, side, refs);
  return rows.map((r) => {
    const fromStudent = r.authorId === c.studentId;
    const role = roles.get(r.authorId);
    return {
      id: r.id,
      authorId: r.authorId,
      authorName: r.authorName,
      authorLabel: fromStudent ? "Student" : role ? STAFF_ROLE_LABEL[role] : "Course staff",
      fromStudent,
      body: r.body,
      createdAt: r.createdAt,
      deletedAt: r.deletedAt,
      item: r.itemId ? (items.get(r.itemId) ?? null) : null,
      attachments: files.filter((f) => f.messageId === r.id).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size })),
    };
  });
}

/** Who resolved or locked it (names for the conversation header). */
export async function doubtPeople(c: Conversation) {
  const ids = [c.studentId, c.resolvedBy, c.lockedBy].filter((x): x is string => x != null);
  const rows = await db.select({ id: users.id, name: users.name, studentId: users.studentId }).from(users).where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Polling fingerprint of a conversation: changes when a message is added or deleted, or the
 * status or lock changes. Cheap (one row plus an indexed aggregate).
 */
export async function doubtVersion(conversationId: string): Promise<string> {
  const [row] = await rowsOf<{ v: string }>(sql`
    select concat_ws('|', c.last_message_at, c.status, c.locked_at,
      (select max(m.deleted_at) from doubt_messages m where m.conversation_id = c.id)) as v
    from doubt_conversations c where c.id = ${conversationId}::uuid`);
  return row?.v ?? "";
}

/** Marks a conversation read for this user, and their notifications about it (link = the page). */
export async function markDoubtRead(conversationId: string, userId: string, link: string) {
  await db
    .insert(reads)
    .values({ conversationId, userId })
    .onConflictDoUpdate({ target: [reads.conversationId, reads.userId], set: { readAt: sql`now()` } });
  await db
    .update(schema.notifications)
    .set({ readAt: sql`now()` })
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.link, link), isNull(schema.notifications.readAt)));
}

/* ============================== attachments ============================== */

/** An attachment the user may download (participants only), with its uploader's role, or null. */
export async function getDoubtAttachmentForUser(user: CurrentUser, attachmentId: string) {
  // Authorise on the metadata first; read the bytes only if allowed.
  const [meta] = await db.select({ conversationId: atts.conversationId }).from(atts).where(eq(atts.id, attachmentId));
  if (!meta || !(await doubtForUser(user, meta.conversationId))) return null;
  const [file] = await db
    .select({ name: atts.name, mimeType: atts.mimeType, size: atts.size, data: atts.data, uploaderRole: users.role })
    .from(atts)
    .innerJoin(users, eq(users.id, atts.uploaderId))
    .where(eq(atts.id, attachmentId));
  return file ?? null;
}

/* ============================== notifications ============================== */

/**
 * Notifies these users about a conversation, batched: a user who still has an UNREAD notification
 * for the same conversation (same link) gets no new one, so a burst of messages is one
 * notification. Opening the conversation marks it read (markDoubtRead), so the next message
 * notifies again. Deactivated accounts are skipped. The text never contains the message.
 */
export async function notifyDoubt(userIds: string[], title: string, link: string) {
  if (!userIds.length) return;
  const [pending, active] = await Promise.all([
    db
      .select({ userId: schema.notifications.userId })
      .from(schema.notifications)
      .where(and(inArray(schema.notifications.userId, userIds), eq(schema.notifications.link, link), isNull(schema.notifications.readAt))),
    db.select({ id: users.id }).from(users).where(and(inArray(users.id, userIds), eq(users.active, true))),
  ]);
  const skip = new Set(pending.map((p) => p.userId));
  const targets = active.map((u) => u.id).filter((id) => !skip.has(id));
  await notifyUsers(targets, { title, link });
}

/** The course's staff who answer doubts (chat.reply), except one user (the sender). */
export async function doubtStaffIds(courseId: string, exceptUserId?: string): Promise<string[]> {
  const rows = await db.select({ userId: schema.courseStaff.userId, role: schema.courseStaff.role }).from(schema.courseStaff).where(eq(schema.courseStaff.courseId, courseId));
  return rows.filter((r) => staffCan(r.role, "chat.reply") && r.userId !== exceptUserId).map((r) => r.userId);
}

export type { DoubtStatus };
