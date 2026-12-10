/**
 * Quiz overrides and assignment extensions (4.10): loading them for students and staff.
 *
 * Which override applies to a student is decided by the SQL functions eduwave_quiz_override
 * and eduwave_assignment_extension (drizzle/0011), also used by the attempt triggers, so the
 * app and the database always agree. Every function has a fast path: without any override
 * row in scope it returns an empty map after one small query, so courses that don't use
 * overrides behave exactly as before 4.10.
 *
 * A student only ever receives their OWN effective values (the functions are called with
 * the student's id); other students' overrides never leave the server.
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema, type Db } from "@/db";
import {
  effectiveAssignment,
  effectiveQuiz,
  extensionFromJson,
  quizOverrideFromJson,
  type AssignmentExtension,
  type QuizOverride,
  type QuizTimingFields,
} from "@/lib/overrides";
import { timeMultiplierFor } from "./accommodations";
import { rowsOf, uuidList } from "./sql";

const { quizOverrides, assignmentExtensions, overrideEvents, users, courseGroups } = schema;

const date = (v: unknown) => (v == null ? null : v instanceof Date ? v : new Date(String(v)));
const int = (v: unknown) => (v == null ? null : Number(v));

type QuizRow = { item_id: string; user_id: string; opens_at: unknown; deadline: unknown; time_limit_minutes: unknown; max_attempts: unknown };
type ExtRow = { item_id: string; user_id: string; due_at: unknown; late_days: unknown };
const toQuizOverride = (r: QuizRow): QuizOverride => ({ opensAt: date(r.opens_at), deadline: date(r.deadline), timeLimitMinutes: int(r.time_limit_minutes), maxAttempts: int(r.max_attempts) });
const toExtension = (r: ExtRow): AssignmentExtension => ({ dueAt: date(r.due_at), lateDays: int(r.late_days) });

/** One student's quiz overrides, by quiz id (only quizzes where something applies). */
export async function quizOverridesFor(userId: string, quizIds: readonly string[]): Promise<Map<string, QuizOverride>> {
  if (quizIds.length === 0) return new Map();
  const rows = await rowsOf<QuizRow>(sql`
    select x.quiz_id as item_id, ${userId}::uuid as user_id, o.opens_at, o.deadline, o.time_limit_minutes, o.max_attempts
    from (
      select distinct q.quiz_id from quiz_overrides q
      where q.quiz_id in (${uuidList(quizIds)})
        and (q.user_id = ${userId}::uuid or q.group_id in (select m.group_id from group_members m where m.user_id = ${userId}::uuid))
    ) x
    cross join lateral eduwave_quiz_override(x.quiz_id, ${userId}::uuid) o`);
  return new Map(rows.map((r) => [r.item_id, toQuizOverride(r)]));
}

/** One student's assignment extensions, by assignment id. */
export async function assignmentExtensionsFor(userId: string, assignmentIds: readonly string[]): Promise<Map<string, AssignmentExtension>> {
  if (assignmentIds.length === 0) return new Map();
  const rows = await rowsOf<ExtRow>(sql`
    select x.assignment_id as item_id, ${userId}::uuid as user_id, o.due_at, o.late_days
    from (
      select distinct e.assignment_id from assignment_extensions e
      where e.assignment_id in (${uuidList(assignmentIds)})
        and (e.user_id = ${userId}::uuid or e.group_id in (select m.group_id from group_members m where m.user_id = ${userId}::uuid))
    ) x
    cross join lateral eduwave_assignment_extension(x.assignment_id, ${userId}::uuid) o`);
  return new Map(rows.map((r) => [r.item_id, toExtension(r)]));
}

/**
 * A quiz with this student's course override and university extra time (4.10, SPEC-7 7a)
 * applied. Used for starting an attempt, the timer, saving answers (deadline + grace) and
 * closing an expired attempt, so they all agree with the auto-close query.
 */
export async function quizForUser<Q extends QuizTimingFields & { id: string }>(quiz: Q, userId: string) {
  const [overrides, multiplier] = await Promise.all([quizOverridesFor(userId, [quiz.id]), timeMultiplierFor(userId)]);
  return effectiveQuiz(quiz, overrides.get(quiz.id), multiplier);
}

/** An assignment with this student's extension applied. */
export async function assignmentForUser<A extends { id: string; dueAt: Date; lateDays: number }>(a: A, userId: string) {
  return effectiveAssignment(a, (await assignmentExtensionsFor(userId, [a.id])).get(a.id));
}

/**
 * Overrides for many students at once (gradebook, reports), keyed `${itemId}:${userId}`.
 * Only items of `courseId` that have override rows are evaluated.
 * `exec`: run on a transaction instead of the pool (the gradebook override actions compute
 * the calculated value inside their transaction); the queries then run one after the other,
 * because a transaction is ONE connection.
 */
export async function courseTimingOverrides(courseId: string, userIds: readonly string[], exec: Db = db) {
  const quiz = new Map<string, QuizOverride>();
  const asg = new Map<string, AssignmentExtension>();
  if (userIds.length === 0) return { quiz, asg };
  const both = async <A, B>(a: () => Promise<A>, b: () => Promise<B>): Promise<[A, B]> =>
    exec === db ? Promise.all([a(), b()]) : [await a(), await b()];
  const [anyQuiz, anyAsg] = await both(
    () => exec.select({ id: quizOverrides.id }).from(quizOverrides).where(eq(quizOverrides.courseId, courseId)).limit(1),
    () => exec.select({ id: assignmentExtensions.id }).from(assignmentExtensions).where(eq(assignmentExtensions.courseId, courseId)).limit(1),
  );
  const [qRows, aRows] = await both(
    async () =>
      anyQuiz.length
        ? rowsOf<QuizRow>(sql`
          select x.quiz_id as item_id, u.uid as user_id, o.opens_at, o.deadline, o.time_limit_minutes, o.max_attempts
          from (select distinct quiz_id from quiz_overrides where course_id = ${courseId}::uuid) x
          cross join (select unnest(array[${uuidList(userIds)}]) as uid) u
          cross join lateral eduwave_quiz_override(x.quiz_id, u.uid) o
          where num_nonnulls(o.opens_at, o.deadline, o.time_limit_minutes, o.max_attempts) > 0`, exec)
        : [],
    async () =>
      anyAsg.length
        ? rowsOf<ExtRow>(sql`
          select x.assignment_id as item_id, u.uid as user_id, o.due_at, o.late_days
          from (select distinct assignment_id from assignment_extensions where course_id = ${courseId}::uuid) x
          cross join (select unnest(array[${uuidList(userIds)}]) as uid) u
          cross join lateral eduwave_assignment_extension(x.assignment_id, u.uid) o
          where num_nonnulls(o.due_at, o.late_days) > 0`, exec)
        : [],
  );
  for (const r of qRows) quiz.set(`${r.item_id}:${r.user_id}`, toQuizOverride(r));
  for (const r of aRows) asg.set(`${r.item_id}:${r.user_id}`, toExtension(r));
  return { quiz, asg };
}

/** Courses (of these) that have any override or extension row: the slow path is needed only there. */
export async function coursesWithOverrides(courseIds: readonly string[]): Promise<Set<string>> {
  if (courseIds.length === 0) return new Set();
  const [q, a] = await Promise.all([
    db.selectDistinct({ id: quizOverrides.courseId }).from(quizOverrides).where(inArray(quizOverrides.courseId, [...courseIds])),
    db.selectDistinct({ id: assignmentExtensions.courseId }).from(assignmentExtensions).where(inArray(assignmentExtensions.courseId, [...courseIds])),
  ]);
  return new Set([...q, ...a].map((r) => r.id));
}

/**
 * When each quiz closes for EVERYONE: its deadline, or the latest override deadline if later.
 * Answer keys and "after close" review options wait for this (see src/lib/quiz-review.ts).
 */
export async function quizClosesForAll(quizzes: readonly { id: string; deadline: Date }[]): Promise<Map<string, Date>> {
  const out = new Map(quizzes.map((q) => [q.id, q.deadline]));
  if (quizzes.length === 0) return out;
  const rows = await db
    .select({ quizId: quizOverrides.quizId, latest: sql<unknown>`max(${quizOverrides.deadline})` })
    .from(quizOverrides)
    .where(and(inArray(quizOverrides.quizId, quizzes.map((q) => q.id)), isNotNull(quizOverrides.deadline)))
    .groupBy(quizOverrides.quizId);
  for (const r of rows) {
    const latest = date(r.latest);
    const own = out.get(r.quizId);
    if (latest && own && latest.getTime() > own.getTime()) out.set(r.quizId, latest);
  }
  return out;
}

/* ================================ staff views ================================ */

const target = alias(users, "target");
const setter = alias(users, "setter");

/** Active quiz overrides and assignment extensions of a course (staff with course.manage). */
export async function courseOverridesList(courseId: string) {
  const [q, a] = await Promise.all([
    db
      .select({
        id: quizOverrides.id,
        itemId: quizOverrides.quizId,
        itemTitle: schema.quizzes.title,
        userId: quizOverrides.userId,
        studentName: target.name,
        universityId: target.studentId,
        groupId: quizOverrides.groupId,
        groupName: courseGroups.name,
        opensAt: quizOverrides.opensAt,
        deadline: quizOverrides.deadline,
        timeLimitMinutes: quizOverrides.timeLimitMinutes,
        maxAttempts: quizOverrides.maxAttempts,
        reason: quizOverrides.reason,
        setBy: setter.name,
        updatedAt: quizOverrides.updatedAt,
      })
      .from(quizOverrides)
      .innerJoin(schema.quizzes, eq(schema.quizzes.id, quizOverrides.quizId))
      .innerJoin(setter, eq(setter.id, quizOverrides.setBy))
      .leftJoin(target, eq(target.id, quizOverrides.userId))
      .leftJoin(courseGroups, eq(courseGroups.id, quizOverrides.groupId))
      .where(
        and(
          eq(quizOverrides.courseId, courseId),
          or(isNotNull(quizOverrides.opensAt), isNotNull(quizOverrides.deadline), isNotNull(quizOverrides.timeLimitMinutes), isNotNull(quizOverrides.maxAttempts)),
        ),
      )
      .orderBy(asc(schema.quizzes.title), asc(target.name), asc(courseGroups.name)),
    db
      .select({
        id: assignmentExtensions.id,
        itemId: assignmentExtensions.assignmentId,
        itemTitle: schema.assignments.title,
        userId: assignmentExtensions.userId,
        studentName: target.name,
        universityId: target.studentId,
        groupId: assignmentExtensions.groupId,
        groupName: courseGroups.name,
        dueAt: assignmentExtensions.dueAt,
        lateDays: assignmentExtensions.lateDays,
        reason: assignmentExtensions.reason,
        setBy: setter.name,
        updatedAt: assignmentExtensions.updatedAt,
      })
      .from(assignmentExtensions)
      .innerJoin(schema.assignments, eq(schema.assignments.id, assignmentExtensions.assignmentId))
      .innerJoin(setter, eq(setter.id, assignmentExtensions.setBy))
      .leftJoin(target, eq(target.id, assignmentExtensions.userId))
      .leftJoin(courseGroups, eq(courseGroups.id, assignmentExtensions.groupId))
      .where(and(eq(assignmentExtensions.courseId, courseId), or(isNotNull(assignmentExtensions.dueAt), isNotNull(assignmentExtensions.lateDays))))
      .orderBy(asc(schema.assignments.title), asc(target.name), asc(courseGroups.name)),
  ]);
  return { quiz: q, assignment: a };
}

/** The override/extension history of a course, newest first (append-only). */
export async function courseOverrideHistory(courseId: string, limit = 100) {
  const changer = alias(users, "changer");
  const rows = await db
    .select({
      id: overrideEvents.id,
      quizId: overrideEvents.quizId,
      quizTitle: schema.quizzes.title,
      assignmentId: overrideEvents.assignmentId,
      assignmentTitle: schema.assignments.title,
      studentName: target.name,
      universityId: target.studentId,
      groupName: courseGroups.name,
      oldValues: overrideEvents.oldValues,
      newValues: overrideEvents.newValues,
      reason: overrideEvents.reason,
      changedBy: changer.name,
      createdAt: overrideEvents.createdAt,
    })
    .from(overrideEvents)
    .innerJoin(changer, eq(changer.id, overrideEvents.changedBy))
    .leftJoin(target, eq(target.id, overrideEvents.userId))
    .leftJoin(courseGroups, eq(courseGroups.id, overrideEvents.groupId))
    .leftJoin(schema.quizzes, eq(schema.quizzes.id, overrideEvents.quizId))
    .leftJoin(schema.assignments, eq(schema.assignments.id, overrideEvents.assignmentId))
    .where(eq(overrideEvents.courseId, courseId))
    .orderBy(desc(overrideEvents.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    ...r,
    oldQuiz: r.quizId ? quizOverrideFromJson(r.oldValues) : null,
    newQuiz: r.quizId ? quizOverrideFromJson(r.newValues) : null,
    oldExtension: r.assignmentId ? extensionFromJson(r.oldValues) : null,
    newExtension: r.assignmentId ? extensionFromJson(r.newValues) : null,
  }));
}
