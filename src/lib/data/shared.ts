/**
 * Per-user data used across roles: tasks, notifications, whiteboards, audit, files.
 */
import "server-only";
import { notFound } from "next/navigation";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AuditAction } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth/dal";
import { canAccessCourse, courseStaffRole } from "@/lib/access";
import { staffCan } from "@/lib/auth/capabilities";
import { type BoardViewer, courseBoardAccess } from "@/lib/whiteboard/permissions";
import { studentItemAccess } from "./availability";

const { tasks, notifications, boards, users, auditLog, files, enrollments } = schema;

export function listTasks(userId: string) {
  return db
    .select({ id: tasks.id, text: tasks.text, done: tasks.done, dueDate: tasks.dueDate })
    .from(tasks)
    .where(eq(tasks.userId, userId))
    .orderBy(asc(tasks.done), sql`${tasks.dueDate} asc nulls last`, desc(tasks.createdAt));
}

export function listNotifications(userId: string, limit = 20) {
  return db
    .select({ id: notifications.id, title: notifications.title, body: notifications.body, link: notifications.link, readAt: notifications.readAt, createdAt: notifications.createdAt })
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export async function unreadCount(userId: string) {
  const [row] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return row.n;
}

/**
 * Courses a student can currently SEE: enrolled AND published. Everything shown to
 * students outside a course page (calendar, boards) must use this, not raw enrolments:
 * an instructor may be preparing a draft course that students are already enrolled in.
 */
export async function visibleCourseIds(userId: string) {
  const rows = await db
    .select({ id: enrollments.courseId })
    .from(enrollments)
    .innerJoin(schema.courses, eq(schema.courses.id, enrollments.courseId))
    .where(and(eq(enrollments.userId, userId), eq(schema.courses.published, true)));
  return rows.map((r) => r.id);
}

/** Ids of the courses a user is on the staff of (cheap: no per-course statistics). */
export async function taughtCourseIds(userId: string) {
  const rows = await db.select({ id: schema.courseStaff.courseId }).from(schema.courseStaff).where(eq(schema.courseStaff.userId, userId));
  return rows.map((r) => r.id);
}

/** Personal boards the user owns, plus boards shared with any course they're enrolled in. */
export async function listBoards(user: CurrentUser) {
  const courseIds = user.role === "student" ? await visibleCourseIds(user.id) : [];
  return db
    .select({ id: boards.id, title: boards.title, updatedAt: boards.updatedAt, ownerId: boards.ownerId, ownerName: users.name, sharedCourseId: boards.sharedCourseId })
    .from(boards)
    .innerJoin(users, eq(boards.ownerId, users.id))
    .where(
      and(
        // Course boards (5.1) are listed separately (listCourseBoards): they belong to the course.
        isNull(boards.courseId),
        courseIds.length ? or(eq(boards.ownerId, user.id), inArray(boards.sharedCourseId, courseIds)) : eq(boards.ownerId, user.id),
      ),
    )
    .orderBy(desc(boards.updatedAt));
}

/**
 * The course boards (5.1) of every course the user is on the staff of (instructors) or enrolled
 * in and can see (students: published courses only). Admins: none (not course members).
 */
export async function listCourseBoards(user: CurrentUser) {
  const courseIds = user.role === "student" ? await visibleCourseIds(user.id) : user.role === "instructor" ? await taughtCourseIds(user.id) : [];
  if (!courseIds.length) return [];
  return db
    .select({
      id: boards.id,
      title: boards.title,
      updatedAt: boards.updatedAt,
      courseId: schema.courses.id,
      courseCode: schema.courses.code,
      studentAccess: boards.studentAccess,
    })
    .from(boards)
    .innerJoin(schema.courses, eq(schema.courses.id, boards.courseId))
    .where(inArray(boards.courseId, courseIds))
    .orderBy(asc(schema.courses.code), desc(boards.updatedAt));
}

/** Courses in which the user may create course boards (staff with course.manage). */
export async function boardCourseChoices(userId: string) {
  const rows = await db
    .select({ id: schema.courses.id, code: schema.courses.code, title: schema.courses.title, role: schema.courseStaff.role })
    .from(schema.courseStaff)
    .innerJoin(schema.courses, eq(schema.courses.id, schema.courseStaff.courseId))
    .where(eq(schema.courseStaff.userId, userId))
    .orderBy(asc(schema.courses.code));
  return rows.filter((r) => staffCan(r.role, "course.manage"));
}

/** The course boards of one course, for choosing a live class's whiteboard (staff pages). */
export function courseBoardChoices(courseId: string) {
  return db.select({ id: boards.id, title: boards.title }).from(boards).where(eq(boards.courseId, courseId)).orderBy(asc(boards.title));
}

/**
 * How the user relates to a course, for course boards (5.1): course staff (with their role),
 * a student enrolled in the PUBLISHED course, or neither (admins included: not course members).
 */
export async function boardViewer(user: CurrentUser, courseId: string): Promise<BoardViewer> {
  if (user.role === "instructor") {
    const role = await courseStaffRole(user.id, courseId);
    return role ? { kind: "staff", role } : { kind: "none" };
  }
  if (user.role === "student") {
    const [row] = await db
      .select({ id: enrollments.courseId })
      .from(enrollments)
      .innerJoin(schema.courses, eq(schema.courses.id, enrollments.courseId))
      .where(and(eq(enrollments.userId, user.id), eq(enrollments.courseId, courseId), eq(schema.courses.published, true)));
    return row ? { kind: "student" } : { kind: "none" };
  }
  return { kind: "none" };
}

export type BoardForUser = {
  board: typeof boards.$inferSelect;
  /** May not draw or save. */
  readOnly: boolean;
  /** Personal board: the owner. Course board: staff with course.manage. */
  canManage: boolean;
  /** Set for course boards (5.1). */
  course: { id: string; code: string; title: string } | null;
};

/** A board the user may open (else 404), and what they may do with it. */
export async function getBoardForUser(user: CurrentUser, boardId: string): Promise<BoardForUser> {
  const board = await db.query.boards.findFirst({ where: (b, { eq }) => eq(b.id, boardId) });
  if (!board) notFound();
  if (board.courseId) {
    const access = courseBoardAccess(await boardViewer(user, board.courseId), board.studentAccess ?? "view");
    if (!access.open) notFound();
    const course = await db.query.courses.findFirst({ where: (c, { eq }) => eq(c.id, board.courseId!), columns: { id: true, code: true, title: true } });
    if (!course) notFound();
    return { board, readOnly: !access.edit, canManage: access.manage, course };
  }
  const isOwner = board.ownerId === user.id;
  if (!isOwner && !(board.sharedCourseId && user.role === "student" && (await canAccessCourse(user, board.sharedCourseId)))) notFound();
  return { board, readOnly: !isOwner, canManage: isOwner, course: null };
}

/**
 * The audit actions a user sees in their own "Recent activity": sign-ins and changes to
 * their account. Other rows about the user (e.g. a grade override or an enrolment change
 * made by staff) stay in the audit log for administrators but are not shown to the user:
 * they could reveal unreleased grades, and they carry the staff member's request IP.
 */
export const ACCOUNT_ACTIVITY_ACTIONS = [
  "login",
  "login_failed",
  "login_locked",
  "logout",
  "password_changed",
  "password_reset",
  "sessions_revoked",
  "user_created",
  "course_created",
  "user_deactivated",
  "user_reactivated",
] as const satisfies readonly AuditAction[];

export function listAuditLog(userId: string) {
  return db
    .select({ action: auditLog.action, detail: auditLog.detail, ip: auditLog.ip, createdAt: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.userId, userId), inArray(auditLog.action, [...ACCOUNT_ACTIVITY_ACTIONS])))
    .orderBy(desc(auditLog.createdAt))
    .limit(25);
}

/**
 * A file may be downloaded by members of its course. Assignment submission files are
 * additionally private: only the uploader and the course's staff may read them. Feedback
 * files: course staff, and the student whose submission they belong to once it is graded.
 */
export async function getFileForUser(user: CurrentUser, fileId: string) {
  // Authorise on the metadata first; read the (possibly large) contents only if allowed.
  const [meta] = await db
    .select({ id: files.id, courseId: files.courseId, uploaderId: files.uploaderId, uploaderRole: users.role })
    .from(files)
    .innerJoin(users, eq(users.id, files.uploaderId))
    .where(eq(files.id, fileId));
  if (!meta || !(await canAccessCourse(user, meta.courseId))) return null;
  // The material or folder (4.10) the file belongs to, if any (for access and activity reports).
  const [asResource, asFolder] = await Promise.all([
    db.query.resources.findMany({ where: (r, { eq }) => eq(r.fileId, fileId), columns: { id: true, courseId: true, sectionId: true } }),
    db
      .select({ id: schema.resources.id, courseId: schema.resources.courseId, sectionId: schema.resources.sectionId })
      .from(schema.resourceFiles)
      .innerJoin(schema.resources, eq(schema.resources.id, schema.resourceFiles.resourceId))
      .where(eq(schema.resourceFiles.fileId, fileId)),
  ]);
  const containers = [...asResource, ...asFolder];
  if (user.role === "student" && meta.uploaderId !== user.id) {
    // Students may only read files that instructors attached to resources (materials and
    // folders), and the feedback files of their own graded submissions.
    if (containers.length) {
      // A material or folder restricted for this student (4.7) can't be downloaded either.
      const access = await Promise.all(containers.map((r) => studentItemAccess(r.courseId, user.id, r)));
      if (!access.some((a) => a.open)) return null;
    } else if (await groupFileVisible(user.id, fileId)) {
      // A file of their own group's submission (4.8), handed in by a fellow member.
    } else {
      const [ownFeedback] = await db
        .select({ id: schema.feedbackFiles.id })
        .from(schema.feedbackFiles)
        .innerJoin(schema.submissions, eq(schema.submissions.id, schema.feedbackFiles.submissionId))
        // Only once the assignment's grades are released (4.6), like the grade itself.
        .innerJoin(schema.assignments, eq(schema.assignments.id, schema.submissions.assignmentId))
        .where(
          and(
            eq(schema.feedbackFiles.fileId, fileId),
            eq(schema.submissions.studentId, user.id),
            isNotNull(schema.submissions.grade),
            eq(schema.assignments.gradesReleased, true),
            // 4.9 marking workflow: only once this submission is released.
            or(eq(schema.assignments.markingWorkflow, false), eq(schema.submissions.markingState, "released")),
          ),
        );
      if (!ownFeedback) return null;
    }
  }
  const file = await db.query.files.findFirst({ where: (f, { eq }) => eq(f.id, fileId) });
  return file ? { ...file, uploaderRole: meta.uploaderRole, resourceId: containers[0]?.id ?? null } : null;
}

/**
 * Group submission files (4.8): a student may read the files of the group submission they
 * see on the assignment page (src/lib/data/groups.ts, studentGroupWork): the one their own
 * row is linked to, or, without a row yet, that of the group they are in now. Never another
 * group's files, and not while the assignment is restricted for them.
 */
async function groupFileVisible(userId: string, fileId: string): Promise<boolean> {
  const rows = await db
    .select({ assignmentId: schema.groupSubmissions.assignmentId, courseId: schema.assignments.courseId, sectionId: schema.assignments.sectionId })
    .from(schema.submissionFiles)
    .innerJoin(schema.submissionVersions, eq(schema.submissionVersions.id, schema.submissionFiles.versionId))
    .innerJoin(schema.groupSubmissions, eq(schema.groupSubmissions.id, schema.submissionVersions.groupSubmissionId))
    .innerJoin(schema.assignments, eq(schema.assignments.id, schema.groupSubmissions.assignmentId))
    .where(
      and(
        eq(schema.submissionFiles.fileId, fileId),
        or(
          sql`exists (select 1 from submissions s where s.group_submission_id = ${schema.groupSubmissions.id} and s.student_id = ${userId})`,
          sql`(exists (select 1 from group_members m where m.group_id = ${schema.groupSubmissions.groupId} and m.user_id = ${userId})
            and not exists (select 1 from submissions s where s.assignment_id = ${schema.groupSubmissions.assignmentId} and s.student_id = ${userId}))`,
        ),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return false;
  return (await studentItemAccess(row.courseId, userId, { id: row.assignmentId, sectionId: row.sectionId })).open;
}

export const fileMeta ={ id: files.id, name: files.name, size: files.size, mimeType: files.mimeType };
