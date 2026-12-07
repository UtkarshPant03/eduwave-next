/**
 * University-wide quiz extra time per student (4.10, SPEC-7 7a; drizzle/0015).
 *
 * Who receives what:
 * - the student: only `extraTime` on their own quizzes (src/lib/overrides.ts effectiveQuiz),
 *   never the multiplier's reason, the staff note or the history;
 * - course staff: the multipliers of the students enrolled in their course
 *   (`courseAccommodations`), with the note only when the caller asks for it, which the
 *   pages do only for staff holding `course.manage` (never teaching assistants);
 * - people with `accommodation.manage` (administrators by default): everything, including
 *   the reason and the history (`studentAccommodation`, `accommodationHistory`).
 * Authorization is checked by the callers (pages and actions) before these run.
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";

const { studentAccommodations: acc, accommodationEvents: events, users, enrollments } = schema;

/** One student's multiplier, or null without an accommodation. */
export async function timeMultiplierFor(userId: string): Promise<number | null> {
  const [row] = await db.select({ m: acc.timeMultiplier }).from(acc).where(eq(acc.userId, userId));
  return row?.m ?? null;
}

/** Multipliers of these users (only those with an active accommodation). */
export async function timeMultipliersFor(userIds: readonly string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({ userId: acc.userId, m: acc.timeMultiplier })
    .from(acc)
    .where(and(inArray(acc.userId, [...userIds]), isNotNull(acc.timeMultiplier)));
  return new Map(rows.map((r) => [r.userId, r.m!]));
}

/**
 * Students of a course with university extra time, by name. The note is included only with
 * `withNote` (staff with `course.manage`); teaching assistants see the multiplier only.
 */
export async function courseAccommodations(courseId: string, opts: { withNote: boolean }) {
  const rows = await db
    .select({ userId: users.id, name: users.name, universityId: users.studentId, timeMultiplier: acc.timeMultiplier, note: acc.note })
    .from(acc)
    .innerJoin(users, eq(users.id, acc.userId))
    .innerJoin(enrollments, and(eq(enrollments.userId, acc.userId), eq(enrollments.courseId, courseId)))
    .where(isNotNull(acc.timeMultiplier))
    .orderBy(asc(users.name));
  return rows.map((r) => ({ userId: r.userId, name: r.name, universityId: r.universityId, timeMultiplier: r.timeMultiplier!, note: opts.withNote ? r.note : null }));
}

const setter = alias(users, "setter");

/** The current accommodation of a student, for people with `accommodation.manage`. */
export async function studentAccommodation(userId: string) {
  const [row] = await db
    .select({ timeMultiplier: acc.timeMultiplier, note: acc.note, reason: acc.reason, setBy: setter.name, updatedAt: acc.updatedAt })
    .from(acc)
    .innerJoin(setter, eq(setter.id, acc.setBy))
    .where(eq(acc.userId, userId));
  return row ?? null;
}

/** The append-only history of a student's accommodation, newest first. */
export async function accommodationHistory(userId: string, limit = 50) {
  return db
    .select({
      id: events.id,
      oldTimeMultiplier: events.oldTimeMultiplier,
      newTimeMultiplier: events.newTimeMultiplier,
      noteChanged: events.noteChanged,
      reason: events.reason,
      changedBy: setter.name,
      createdAt: events.createdAt,
    })
    .from(events)
    .innerJoin(setter, eq(setter.id, events.changedBy))
    .where(eq(events.userId, userId))
    .orderBy(desc(events.createdAt))
    .limit(limit);
}
