/**
 * Time-based views: calendar events and "what's due" lists.
 */
import "server-only";
import { and, desc, eq, gt, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { assignmentWindow } from "@/lib/grading";

const { assignments, quizzes, liveSessions, courses, submissions, attempts, users } = schema;

export type CalendarEvent = {
  id: string;
  kind: "assignment" | "quiz" | "live";
  title: string;
  at: Date;
  courseId: string;
  courseCode: string;
  color: string;
  done?: boolean;
};

/** Deadlines and live sessions for a set of courses within [from, to]. */
export async function calendarEvents(courseIds: string[], from: Date, to: Date, studentId?: string): Promise<CalendarEvent[]> {
  if (!courseIds.length) return [];
  const c = { courseId: courses.id, courseCode: courses.code, color: courses.color };
  const [a, q, l] = await Promise.all([
    db
      .select({ id: assignments.id, title: assignments.title, at: assignments.dueAt, ...c })
      .from(assignments)
      .innerJoin(courses, eq(courses.id, assignments.courseId))
      .where(and(inArray(assignments.courseId, courseIds), gte(assignments.dueAt, from), lte(assignments.dueAt, to))),
    db
      .select({ id: quizzes.id, title: quizzes.title, at: quizzes.deadline, ...c })
      .from(quizzes)
      .innerJoin(courses, eq(courses.id, quizzes.courseId))
      .where(and(inArray(quizzes.courseId, courseIds), gte(quizzes.deadline, from), lte(quizzes.deadline, to))),
    db
      .select({ id: liveSessions.id, title: liveSessions.title, at: liveSessions.startsAt, ...c })
      .from(liveSessions)
      .innerJoin(courses, eq(courses.id, liveSessions.courseId))
      .where(and(inArray(liveSessions.courseId, courseIds), gte(liveSessions.startsAt, from), lte(liveSessions.startsAt, to))),
  ]);

  let done = new Set<string>();
  if (studentId) {
    const [subs, atts] = await Promise.all([
      a.length ? db.select({ id: submissions.assignmentId }).from(submissions).where(and(eq(submissions.studentId, studentId), inArray(submissions.assignmentId, a.map((x) => x.id)))) : [],
      q.length ? db.select({ id: attempts.quizId }).from(attempts).where(and(eq(attempts.studentId, studentId), inArray(attempts.quizId, q.map((x) => x.id)))) : [],
    ]);
    done = new Set([...subs, ...atts].map((x) => x.id));
  }

  return [
    ...a.map((e) => ({ ...e, kind: "assignment" as const, done: done.has(e.id) })),
    ...q.map((e) => ({ ...e, kind: "quiz" as const, done: done.has(e.id) })),
    ...l.map((e) => ({ ...e, kind: "live" as const })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime());
}

/**
 * Assignments whose deadline passed before `before` but whose late window (dueAt + lateDays,
 * the same rule as assignmentWindow() in lib/grading.ts) is still open at `now`, and that the
 * student hasn't submitted. Read-only; the submission rules themselves are unchanged.
 */
export async function lateWindowAssignments(courseIds: string[], before: Date, now: Date, studentId: string): Promise<(CalendarEvent & { kind: "assignment"; closesAt: Date })[]> {
  if (!courseIds.length) return [];
  // No lower bound on dueAt: the database only requires lateDays >= 0 (the 30-day cap is the
  // form's), so the window itself (assignmentWindow) decides what is still open.
  const candidates = await db
    .select({ id: assignments.id, title: assignments.title, at: assignments.dueAt, lateDays: assignments.lateDays, courseId: courses.id, courseCode: courses.code, color: courses.color })
    .from(assignments)
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .where(and(inArray(assignments.courseId, courseIds), lt(assignments.dueAt, before), gt(assignments.lateDays, 0)));
  const rows = candidates.filter((r) => assignmentWindow({ dueAt: r.at, lateDays: r.lateDays }, now.getTime()).open);
  if (!rows.length) return [];
  const subs = await db
    .select({ id: submissions.assignmentId })
    .from(submissions)
    .where(and(eq(submissions.studentId, studentId), inArray(submissions.assignmentId, rows.map((r) => r.id))));
  const submitted = new Set(subs.map((s) => s.id));
  return rows
    .filter((r) => !submitted.has(r.id))
    .map(({ lateDays, ...r }) => ({ ...r, kind: "assignment" as const, done: false, closesAt: new Date(r.at.getTime() + lateDays * 86_400_000) }))
    .sort((x, y) => x.closesAt.getTime() - y.closesAt.getTime());
}


/** Quizzes that open (opensAt) within [from, to]: the "opens" rows on the dashboard. */
export async function quizOpenings(courseIds: string[], from: Date, to: Date) {
  if (!courseIds.length) return [];
  return db
    .select({ id: quizzes.id, title: quizzes.title, opensAt: quizzes.opensAt, deadline: quizzes.deadline, courseId: courses.id, courseCode: courses.code, color: courses.color })
    .from(quizzes)
    .innerJoin(courses, eq(courses.id, quizzes.courseId))
    .where(and(inArray(quizzes.courseId, courseIds), gte(quizzes.opensAt, from), lte(quizzes.opensAt, to)))
    .then((rows) => rows.flatMap((r) => (r.opensAt ? [{ ...r, opensAt: r.opensAt }] : [])));
}

/**
 * The student's most recently graded assignment (the dashboard's "Recent feedback"): the
 * same grade and comment the assignment page already shows the student once it is graded.
 */
export async function latestFeedback(courseIds: string[], studentId: string) {
  return (await gradedWork(courseIds, studentId, 1, false))[0] ?? null;
}

/**
 * The student's most recently graded assignments that carry a written comment (the Grades
 * page's "Recent feedback", DESIGN_PLAN.md §5.5). Read-only; the same data the assignment page
 * shows the student. There is no "read" flag (that would need a migration), so it lists the
 * latest ones rather than unread ones.
 */
export function recentFeedback(courseIds: string[], studentId: string, limit = 3) {
  return gradedWork(courseIds, studentId, limit, true);
}

async function gradedWork(courseIds: string[], studentId: string, limit: number, withComment: boolean) {
  if (!courseIds.length) return [];
  return db
    .select({
      assignmentId: assignments.id,
      title: assignments.title,
      maxPoints: assignments.maxPoints,
      grade: submissions.grade,
      feedback: submissions.feedback,
      gradedAt: submissions.gradedAt,
      grader: users.name,
      courseId: courses.id,
      courseCode: courses.code,
      color: courses.color,
    })
    .from(submissions)
    .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .leftJoin(users, eq(users.id, submissions.gradedBy))
    .where(
      and(
        eq(submissions.studentId, studentId),
        inArray(assignments.courseId, courseIds),
        isNotNull(submissions.grade),
        // Unreleased grades (4.6) never leave the server: not here either.
        eq(assignments.gradesReleased, true),
        withComment ? sql`nullif(trim(${submissions.feedback}), '') is not null` : undefined,
      ),
    )
    .orderBy(sql`${submissions.gradedAt} desc nulls last`, desc(submissions.submittedAt))
    .limit(limit);
}
