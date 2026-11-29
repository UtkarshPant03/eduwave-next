/**
 * Participation and activity reports (4.10), for course staff with `grade.view`.
 * Callers must have authorised the user for the course. Students have no route to these.
 *
 * Sources: views, downloads and last access come from activity_events (recorded from 4.10
 * on, so older activity isn't in them); submissions, finished attempts and posts are counted
 * from the records themselves (complete history).
 */
import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ACTIVITY_LABEL } from "@/lib/completion";
import { courseActivities, courseStates } from "./availability";
import { courseStudents, groupChoices, groupMemberIds } from "./groups";
import { countOf } from "./sql";

const { users, enrollments, studentSections, classSections, batches, courseSections } = schema;

export type ReportFilter = { sectionId: string | null; groupId: string | null };

/** Class sections linked to the course (for the filter) and the course's groups. */
export async function reportFilters(courseId: string) {
  const [sections, groups] = await Promise.all([
    db
      .select({ id: classSections.id, name: sql<string>`${batches.name} || ' – ' || ${classSections.name}` })
      .from(courseSections)
      .innerJoin(classSections, eq(classSections.id, courseSections.sectionId))
      .innerJoin(batches, eq(batches.id, classSections.batchId))
      .where(eq(courseSections.courseId, courseId))
      .orderBy(asc(batches.name), asc(classSections.name)),
    groupChoices(courseId),
  ]);
  return { sections, groups: groups.groups };
}

/** The course's students, each with their class section for the course's term, narrowed by the filter. */
async function filteredStudents(courseId: string, filter: ReportFilter) {
  const course = await db.query.courses.findFirst({ where: (c, { eq }) => eq(c.id, courseId), columns: { termId: true } });
  const [students, sectionRows, members] = await Promise.all([
    courseStudents(courseId),
    course?.termId
      ? db
          .select({ userId: studentSections.studentId, sectionId: studentSections.sectionId, name: sql<string>`${batches.name} || ' – ' || ${classSections.name}` })
          .from(studentSections)
          .innerJoin(classSections, eq(classSections.id, studentSections.sectionId))
          .innerJoin(batches, eq(batches.id, classSections.batchId))
          .innerJoin(enrollments, and(eq(enrollments.userId, studentSections.studentId), eq(enrollments.courseId, courseId)))
          .where(eq(studentSections.termId, course.termId))
      : [],
    filter.groupId ? groupMemberIds(courseId, filter.groupId) : null,
  ]);
  const sectionOf = new Map(sectionRows.map((r) => [r.userId, r]));
  return students
    .filter((s) => !filter.sectionId || sectionOf.get(s.id)?.sectionId === filter.sectionId)
    .filter((s) => !members || members.has(s.id))
    .map((s) => ({ ...s, section: sectionOf.get(s.id)?.name ?? null }));
}

/** Per student: last course access, materials viewed, downloads, submissions, finished attempts, posts. */
export async function participationByStudent(courseId: string, filter: ReportFilter) {
  const students = await filteredStudents(courseId, filter);
  if (students.length === 0) return [];
  const ev = (kind: string, distinct = false) =>
    countOf(sql`select count(${sql.raw(distinct ? "distinct e.item_id" : "*")}) from activity_events e
      where e.course_id = ${courseId}::uuid and e.user_id = "users"."id" and e.kind = ${kind}::activity_event_kind`);
  const rows = await db
    .select({
      id: users.id,
      lastAccess: sql<Date | null>`(select max(e.created_at) from activity_events e where e.course_id = ${courseId}::uuid and e.user_id = "users"."id")`.mapWith((v: string | Date | null) =>
        v == null ? null : new Date(v),
      ),
      itemsViewed: ev("resource_viewed", true),
      downloads: ev("file_downloaded"),
      submissions: countOf(sql`select count(*) from submissions s join assignments a on a.id = s.assignment_id where a.course_id = ${courseId}::uuid and s.student_id = "users"."id"`),
      attempts: countOf(
        sql`select count(*) from attempts t join quizzes q on q.id = t.quiz_id where q.course_id = ${courseId}::uuid and t.student_id = "users"."id" and t.submitted_at is not null`,
      ),
      posts: countOf(sql`(select count(*) from threads th where th.course_id = ${courseId}::uuid and th.author_id = "users"."id")
        + (select count(*) from posts p join threads th on th.id = p.thread_id where th.course_id = ${courseId}::uuid and p.author_id = "users"."id")`),
    })
    .from(users)
    .where(sql`${users.id} in (${sql.join(students.map((s) => sql`${s.id}::uuid`), sql`, `)})`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return students.map((s) => {
    const r = byId.get(s.id);
    return {
      student: s,
      lastAccess: r?.lastAccess ?? null,
      itemsViewed: r?.itemsViewed ?? 0,
      downloads: r?.downloads ?? 0,
      submissions: r?.submissions ?? 0,
      attempts: r?.attempts ?? 0,
      posts: r?.posts ?? 0,
    };
  });
}

/** Activities a report can be about (labels never are: they can't be viewed or completed). */
export async function reportActivities(courseId: string) {
  return (await courseActivities(courseId)).filter((a) => !a.label).map((a) => ({ id: a.id, title: a.title, kind: a.kind, kindLabel: ACTIVITY_LABEL[a.kind] }));
}

/**
 * One activity: for each student, whether (and when) they opened or took part in it, and
 * whether it is complete for them (the same completion rules as everywhere, 4.7).
 */
export async function participationForActivity(courseId: string, activityId: string, filter: ReportFilter) {
  const activity = (await reportActivities(courseId)).find((a) => a.id === activityId);
  if (!activity) return null;
  const students = await filteredStudents(courseId, filter);
  if (students.length === 0) return { activity, rows: [] };
  const ids = students.map((s) => s.id);
  const inIds = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const [events, states] = await Promise.all([
    db
      .select({
        userId: schema.activityEvents.userId,
        n: sql<number>`count(*)`.mapWith(Number),
        first: sql<Date>`min(${schema.activityEvents.createdAt})`.mapWith((v: string | Date) => new Date(v)),
        last: sql<Date>`max(${schema.activityEvents.createdAt})`.mapWith((v: string | Date) => new Date(v)),
      })
      .from(schema.activityEvents)
      .where(and(eq(schema.activityEvents.courseId, courseId), eq(schema.activityEvents.itemId, activityId), sql`${schema.activityEvents.userId} in (${inIds})`))
      .groupBy(schema.activityEvents.userId),
    courseStates(courseId, ids),
  ]);
  const evBy = new Map(events.map((e) => [e.userId, e]));
  return {
    activity,
    rows: students.map((s) => {
      const e = evBy.get(s.id);
      const item = states.get(s.id)?.items.get(activityId);
      return {
        student: s,
        events: e?.n ?? 0,
        firstAt: e?.first ?? null,
        lastAt: e?.last ?? null,
        complete: item?.completion.complete ?? false,
        completedAt: item?.completion.at ?? null,
        hidden: item?.access.hidden ?? false,
      };
    }),
  };
}

/** Parses the filter from search params (invalid ids are ignored). */
export function reportFilterFrom(sp: Record<string, string | string[] | undefined>): ReportFilter {
  const id = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  return { sectionId: id(sp.section), groupId: id(sp.group) };
}
