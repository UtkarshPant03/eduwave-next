/**
 * Course listings, catalogue, outline (sections + activities) and progress.
 */
import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { displayColors } from "@/lib/course-colors";
import { nextItem } from "@/lib/next-item";
import { finalizeExpiredAttempts } from "@/lib/quiz-engine";
import { countOf, outer, staffOf } from "./sql";

const { courses, enrollments, users, sections, resources, files, assignments, quizzes, liveSessions, completions, attempts, submissions } =
  schema;

const enrolledCount = countOf(sql`select count(*) from enrollments e where e.course_id = ${outer("courses", "id")}`);

/** Total gradable/completable activities in a course (for progress). */
const activityCount = countOf(sql`
  (select count(*) from resources r where r.course_id = ${outer("courses", "id")}) +
  (select count(*) from assignments a where a.course_id = ${outer("courses", "id")}) +
  (select count(*) from quizzes q where q.course_id = ${outer("courses", "id")}) +
  (select count(*) from live_sessions l where l.course_id = ${outer("courses", "id")})`);

/** Activities a given student has completed in the outer course. */
const doneCount = (userId: string) =>
  countOf(sql`
  (select count(*) from completions c where c.course_id = ${outer("courses", "id")} and c.user_id = ${userId}
     -- only ticks whose item still exists (rows from before migration 0002 may be orphaned)
     and (exists (select 1 from resources r where r.id = c.item_id) or exists (select 1 from live_sessions l where l.id = c.item_id))) +
  -- distinct: a quiz with several attempts counts once
  (select count(distinct at.quiz_id) from attempts at join quizzes q on q.id = at.quiz_id
     where q.course_id = ${outer("courses", "id")} and at.student_id = ${userId} and at.submitted_at is not null) +
  (select count(*) from submissions s join assignments a on a.id = s.assignment_id
     where a.course_id = ${outer("courses", "id")} and s.student_id = ${userId})`);

const courseCard = {
  id: courses.id,
  code: courses.code,
  title: courses.title,
  term: courses.term,
  department: courses.department,
  credits: courses.credits,
  color: courses.color,
  published: courses.published,
};

/** Courses where the user is on the course staff (any role). */
export function listInstructorCourses(instructorId: string) {
  return db
    .select({
      ...courseCard,
      students: enrolledCount,
      activities: activityCount,
      toGrade: countOf(sql`select count(*) from submissions s join assignments a on a.id = s.assignment_id
        where a.course_id = ${outer("courses", "id")} and s.grade is null`),
    })
    .from(courses)
    .where(staffOf(instructorId))
    .orderBy(desc(courses.term), asc(courses.code));
}

/**
 * The colour key each of a student's courses is DISPLAYED with: the stored key, except that
 * a course whose colour collapses with an earlier-enrolled course under colour-vision
 * deficiency is remapped (displayColors(), DESIGN_PLAN.md §4.3). Display only; stored keys
 * are unchanged and staff see them as stored.
 */
export async function studentCourseColors(userId: string) {
  const rows = await db
    .select({ id: courses.id, color: courses.color })
    .from(courses)
    .innerJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, userId)))
    .where(eq(courses.published, true))
    .orderBy(asc(enrollments.enrolledAt), asc(courses.code));
  return displayColors(rows);
}

export async function listStudentCourses(userId: string) {
  const [rows, colors] = await Promise.all([
    db
      .select({ ...courseCard, instructor: users.name, activities: activityCount, done: doneCount(userId) })
      .from(courses)
      .innerJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, userId)))
      .innerJoin(users, eq(users.id, courses.instructorId))
      .where(eq(courses.published, true))
      .orderBy(asc(courses.code)),
    studentCourseColors(userId),
  ]);
  return rows.map((r) => ({ ...r, color: colors.get(r.id) ?? r.color }));
}

/** Published courses with whether the student is already enrolled. Keys are never returned. */
export function courseCatalog(userId: string) {
  return db
    .select({
      ...courseCard,
      description: courses.description,
      instructor: users.name,
      students: enrolledCount,
      selfEnrol: sql<boolean>`${courses.enrollmentKey} is not null`,
      enrolled: sql<boolean>`exists (select 1 from enrollments e where e.course_id = ${outer("courses", "id")} and e.user_id = ${userId})`,
    })
    .from(courses)
    .innerJoin(users, eq(users.id, courses.instructorId))
    .where(eq(courses.published, true))
    .orderBy(asc(courses.department), asc(courses.code));
}

/** Enrolled users of a course; pass `onlyUserId` to fetch one (filtered in SQL). */
export function courseParticipants(courseId: string, onlyUserId?: string) {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      studentId: users.studentId,
      program: users.program,
      enrolledAt: enrollments.enrolledAt,
      lastLoginAt: users.lastLoginAt,
      active: users.active,
    })
    .from(enrollments)
    .innerJoin(users, eq(users.id, enrollments.userId))
    .where(and(eq(enrollments.courseId, courseId), onlyUserId ? eq(enrollments.userId, onlyUserId) : undefined))
    .orderBy(asc(users.name));
}

export type OutlineItem = {
  kind: "resource" | "assignment" | "quiz" | "live";
  id: string;
  title: string;
  description?: string | null;
  date?: Date | null; // due date / deadline / start time
  href?: string | null; // external link or file download
  meta?: string | null;
  file?: { name: string; size: number; mimeType: string } | null;
  done?: boolean;
  /** Assignments: when the late window closes (dueAt + lateDays, as assignmentWindow()). */
  closesAt?: Date | null;
  /** Quizzes: the opening time, if the quiz opens later. */
  opensAt?: Date | null;
};
export type OutlineSection = { id: string | null; title: string; summary: string | null; position: number; items: OutlineItem[] };

/**
 * Course page structure. Pass `studentId` to include that student's completion state.
 * `finalize: false` skips closing the student's expired quiz attempts first (for read-only
 * summaries such as the dashboard, which call this once per course).
 */
export async function courseOutline(courseId: string, studentId?: string, opts: { finalize?: boolean } = {}): Promise<OutlineSection[]> {
  if (studentId && opts.finalize !== false) await finalizeExpiredAttempts({ studentId });
  const [secs, res, asg, qz, live] = await Promise.all([
    db.select().from(sections).where(eq(sections.courseId, courseId)).orderBy(asc(sections.position)),
    db
      .select({ r: resources, fileName: files.name, fileSize: files.size, mimeType: files.mimeType })
      .from(resources)
      .leftJoin(files, eq(files.id, resources.fileId))
      .where(eq(resources.courseId, courseId))
      .orderBy(asc(resources.createdAt)),
    db.select().from(assignments).where(eq(assignments.courseId, courseId)).orderBy(asc(assignments.dueAt)),
    db.select().from(quizzes).where(eq(quizzes.courseId, courseId)).orderBy(asc(quizzes.deadline)),
    db.select().from(liveSessions).where(eq(liveSessions.courseId, courseId)).orderBy(asc(liveSessions.startsAt)),
  ]);

  let done = new Set<string>();
  if (studentId) {
    const [c, a, s] = await Promise.all([
      db.select({ id: completions.itemId }).from(completions).where(and(eq(completions.userId, studentId), eq(completions.courseId, courseId))),
      qz.length
        ? db
            .select({ id: attempts.quizId })
            .from(attempts)
            .where(and(eq(attempts.studentId, studentId), inArray(attempts.quizId, qz.map((q) => q.id)), sql`${attempts.submittedAt} is not null`))
        : [],
      asg.length
        ? db
            .select({ id: submissions.assignmentId })
            .from(submissions)
            .where(and(eq(submissions.studentId, studentId), inArray(submissions.assignmentId, asg.map((x) => x.id))))
        : [],
    ]);
    done = new Set([...c, ...a, ...s].map((x) => x.id));
  }

  const items: (OutlineItem & { sectionId: string | null })[] = [
    ...res.map(({ r, fileName, fileSize, mimeType }) => ({
      kind: "resource" as const,
      id: r.id,
      sectionId: r.sectionId,
      title: r.title,
      description: r.description,
      href: r.fileId ? `/files/${r.fileId}` : r.url,
      meta: r.url ? new URL(r.url).hostname : null,
      file: r.fileId && fileName ? { name: fileName, size: fileSize ?? 0, mimeType: mimeType ?? "" } : null,
    })),
    ...asg.map((a) => ({ kind: "assignment" as const, id: a.id, sectionId: a.sectionId, title: a.title, date: a.dueAt, meta: `${a.maxPoints} pts`, closesAt: new Date(a.dueAt.getTime() + a.lateDays * 86_400_000) })),
    ...qz.map((q) => ({ kind: "quiz" as const, id: q.id, sectionId: q.sectionId, title: q.title, date: q.deadline, meta: `${q.timeLimitMinutes} min`, opensAt: q.opensAt })),
    ...live.map((l) => ({ kind: "live" as const, id: l.id, sectionId: l.sectionId, title: l.title, date: l.startsAt, meta: `${l.durationMinutes} min` })),
  ].map((i) => ({ ...i, done: studentId ? done.has(i.id) : undefined }));

  const general: OutlineSection = { id: null, title: "General", summary: null, position: -1, items: items.filter((i) => !i.sectionId) };
  const result = secs.map((s) => ({ id: s.id, title: s.title, summary: s.summary, position: s.position, items: items.filter((i) => i.sectionId === s.id) }));
  return general.items.length ? [general, ...result] : result;
}

/**
 * For each course, where the student's "Continue" goes (nextItem(), lib/next-item.ts): the
 * first incomplete item in the first section that still has one. Read-only (no attempt
 * finalisation); one outline query set per course.
 */
export async function studentNextItems(userId: string, courseIds: string[], now: number) {
  const outlines = await Promise.all(courseIds.map((id) => courseOutline(id, userId, { finalize: false })));
  return new Map(courseIds.map((id, i) => [id, nextItem(outlines[i], now)] as const));
}

/**
 * When the student last did something in each course (ticked an item, submitted work or
 * started a quiz attempt): decides which course "Continue where you left off" points to.
 */
export async function lastStudentActivity(userId: string) {
  const [c, s, a] = await Promise.all([
    db.select({ courseId: completions.courseId, at: sql<Date>`max(${completions.completedAt})`.mapWith(completions.completedAt) }).from(completions).where(eq(completions.userId, userId)).groupBy(completions.courseId),
    db
      .select({ courseId: assignments.courseId, at: sql<Date>`max(${submissions.submittedAt})`.mapWith(submissions.submittedAt) })
      .from(submissions)
      .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
      .where(eq(submissions.studentId, userId))
      .groupBy(assignments.courseId),
    db
      .select({ courseId: quizzes.courseId, at: sql<Date>`max(${attempts.startedAt})`.mapWith(attempts.startedAt) })
      .from(attempts)
      .innerJoin(quizzes, eq(quizzes.id, attempts.quizId))
      .where(eq(attempts.studentId, userId))
      .groupBy(quizzes.courseId),
  ]);
  const last = new Map<string, Date>();
  for (const r of [...c, ...s, ...a]) {
    const prev = last.get(r.courseId);
    if (r.at && (!prev || r.at > prev)) last.set(r.courseId, r.at);
  }
  return last;
}

export function listSections(courseId: string) {
  return db.select({ id: sections.id, title: sections.title, position: sections.position }).from(sections).where(eq(sections.courseId, courseId)).orderBy(asc(sections.position));
}

/**
 * Lightweight course list for the command palette: just what a search entry needs
 * (no per-course statistics), scoped to what the user may open, capped at 100.
 */
export function paletteCourses(user: { id: string; role: "admin" | "instructor" | "student" }) {
  const cols = { id: courses.id, code: courses.code, title: courses.title, term: courses.term };
  const base = db.select(cols).from(courses);
  const q =
    user.role === "student"
      ? base
          .innerJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, user.id)))
          .where(eq(courses.published, true))
      : user.role === "instructor"
        ? base.where(staffOf(user.id))
        : base;
  return q.orderBy(desc(courses.term), asc(courses.code)).limit(100);
}

/** Course staff with names and roles (primary instructor first, then by role and name). */
export function courseStaffList(courseId: string) {
  const cs = schema.courseStaff;
  return db
    .select({ userId: cs.userId, role: cs.role, name: users.name, email: users.email, primary: sql<boolean>`${users.id} = ${courses.instructorId}` })
    .from(cs)
    .innerJoin(users, eq(users.id, cs.userId))
    .innerJoin(courses, eq(courses.id, cs.courseId))
    .where(eq(cs.courseId, courseId))
    .orderBy(desc(sql`${users.id} = ${courses.instructorId}`), asc(cs.role), asc(users.name));
}
