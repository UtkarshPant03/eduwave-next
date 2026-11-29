/**
 * Time-based views: calendar events and "what's due" lists.
 */
import "server-only";
import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { hiddenItemIds } from "./availability";
import { assignmentExtensionsFor, coursesWithOverrides, quizOverridesFor } from "./overrides";
import { effectiveAssignment } from "@/lib/overrides";

const { assignments, quizzes, liveSessions, courses, submissions, attempts } = schema;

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
  // 4.10: a student's own dates. In courses with overrides or extensions every assignment and
  // quiz is loaded (an override can move one into or out of the range), then filtered below.
  const withOverrides = studentId ? await coursesWithOverrides(courseIds) : new Set<string>();
  const inRange = (courseCol: typeof assignments.courseId | typeof quizzes.courseId, dateCol: typeof assignments.dueAt | typeof quizzes.deadline) =>
    withOverrides.size
      ? or(and(inArray(courseCol, courseIds), gte(dateCol, from), lte(dateCol, to)), inArray(courseCol, [...withOverrides]))
      : and(inArray(courseCol, courseIds), gte(dateCol, from), lte(dateCol, to));
  const [a0, q0, l] = await Promise.all([
    db
      .select({ id: assignments.id, title: assignments.title, at: assignments.dueAt, lateDays: assignments.lateDays, ...c })
      .from(assignments)
      .innerJoin(courses, eq(courses.id, assignments.courseId))
      .where(inRange(assignments.courseId, assignments.dueAt)),
    db
      .select({ id: quizzes.id, title: quizzes.title, at: quizzes.deadline, ...c })
      .from(quizzes)
      .innerJoin(courses, eq(courses.id, quizzes.courseId))
      .where(inRange(quizzes.courseId, quizzes.deadline)),
    db
      .select({ id: liveSessions.id, title: liveSessions.title, at: liveSessions.startsAt, ...c })
      .from(liveSessions)
      .innerJoin(courses, eq(courses.id, liveSessions.courseId))
      .where(and(inArray(liveSessions.courseId, courseIds), gte(liveSessions.startsAt, from), lte(liveSessions.startsAt, to))),
  ]);

  let a = a0.map((e) => ({ id: e.id, title: e.title, at: e.at, courseId: e.courseId, courseCode: e.courseCode, color: e.color }));
  let q = q0;
  if (studentId && withOverrides.size) {
    const [qo, ae] = await Promise.all([quizOverridesFor(studentId, q0.map((x) => x.id)), assignmentExtensionsFor(studentId, a0.map((x) => x.id))]);
    const within = (d: Date) => d >= from && d <= to;
    a = a0
      .map(({ lateDays, ...e }) => ({ ...e, at: effectiveAssignment({ dueAt: e.at, lateDays }, ae.get(e.id)).dueAt }))
      .filter((e) => within(e.at));
    q = q0.map((e) => ({ ...e, at: qo.get(e.id)?.deadline ?? e.at })).filter((e) => within(e.at));
  }

  let done = new Set<string>();
  let hidden = new Set<string>();
  if (studentId) {
    // Restrict access (4.7): activities hidden from this student never appear in lists.
    const courseIdsWithEvents = [...new Set([...a, ...q, ...l].map((e) => e.courseId))];
    const perCourse = await Promise.all(courseIdsWithEvents.map((id) => hiddenItemIds(id, studentId)));
    hidden = new Set(perCourse.flatMap((set) => [...set]));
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
  ]
    .filter((e) => !hidden.has(e.id))
    .sort((x, y) => x.at.getTime() - y.at.getTime());
}

