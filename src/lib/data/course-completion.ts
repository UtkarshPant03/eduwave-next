/**
 * Course completion (4.7): the activities a course requires and an optional minimum course
 * total. The first time the server finds that a student meets the criteria, the completion
 * is written to `course_completions` (once; the row can't be changed or deleted). Changing
 * the criteria later doesn't remove a completion already recorded.
 */
import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { courseCompletionState, type ActivityKind } from "@/lib/completion";
import { finalizeExpiredAttempts } from "@/lib/quiz-engine";
import { courseActivities, courseStates, type StudentCourseState } from "./availability";
import { courseParticipants } from "./courses";
import { gradebook } from "./gradebook";

export type CompletionCriteria = {
  minTotalPercent: number | null;
  items: { id: string; kind: ActivityKind; title: string }[];
  configured: boolean;
};

export async function completionCriteria(courseId: string): Promise<CompletionCriteria> {
  const [settings, rows, activities] = await Promise.all([
    db.query.courseCompletionSettings.findFirst({ where: (s, { eq }) => eq(s.courseId, courseId) }),
    db.select().from(schema.courseCompletionItems).where(eq(schema.courseCompletionItems.courseId, courseId)),
    courseActivities(courseId),
  ]);
  const required = new Set(rows.map((r) => r.itemId));
  const items = activities.filter((a) => required.has(a.id)).map((a) => ({ id: a.id, kind: a.kind, title: a.title }));
  const minTotalPercent = settings?.minTotalPercent ?? null;
  return { minTotalPercent, items, configured: items.length > 0 || minTotalPercent != null };
}

/** The student's course total as THEY see it (released items only), for the minimum-total criterion. */
async function studentTotal(courseId: string, studentId: string) {
  const book = await gradebook(courseId, { audience: "student", studentId });
  return book.rows[0]?.total.percent ?? null;
}

export type StudentCompletion = {
  configured: boolean;
  complete: boolean;
  completedAt: Date | null;
  minTotalPercent: number | null;
  totalPercent: number | null;
  totalMet: boolean;
  items: { id: string; kind: ActivityKind; title: string; complete: boolean; at: Date | null; reason: string | null }[];
};

/**
 * One student's course completion. `state` (from courseStates) can be passed to avoid
 * loading it again. Records the completion the first time it is met.
 */
export async function studentCourseCompletion(
  courseId: string,
  studentId: string,
  opts: { state?: StudentCourseState; criteria?: CompletionCriteria; recorded?: Date | null } = {},
): Promise<StudentCompletion> {
  const criteria = opts.criteria ?? (await completionCriteria(courseId));
  const state = opts.state ?? (await courseStates(courseId, [studentId])).get(studentId)!;
  const items = criteria.items.map((it) => {
    const s = state.items.get(it.id);
    return { ...it, complete: s?.completion.complete ?? false, at: s?.completion.at ?? null, reason: s?.completion.reason ?? null };
  });
  const totalPercent = criteria.minTotalPercent != null ? await studentTotal(courseId, studentId) : null;
  const now = Date.now();
  const result = courseCompletionState(items, criteria.minTotalPercent, totalPercent, now);

  let recorded =
    opts.recorded !== undefined
      ? opts.recorded
      : ((await db.query.courseCompletions.findFirst({ where: (c, { and, eq }) => and(eq(c.courseId, courseId), eq(c.userId, studentId)) }))?.completedAt ?? null);
  if (!recorded && result.complete && result.at) {
    // Recorded once: a concurrent request that wrote it first wins (same row either way).
    await db.insert(schema.courseCompletions).values({ courseId, userId: studentId, completedAt: result.at }).onConflictDoNothing();
    const row = await db.query.courseCompletions.findFirst({ where: (c, { and, eq }) => and(eq(c.courseId, courseId), eq(c.userId, studentId)) });
    recorded = row?.completedAt ?? result.at;
  }
  return {
    configured: criteria.configured,
    complete: recorded != null,
    completedAt: recorded,
    minTotalPercent: criteria.minTotalPercent,
    totalPercent,
    totalMet: result.totalMet,
    items,
  };
}

/** Staff report: every enrolled student's progress towards course completion (records new completions). */
export async function completionReport(courseId: string) {
  await finalizeExpiredAttempts({ courseId });
  const [criteria, students] = await Promise.all([completionCriteria(courseId), courseParticipants(courseId)]);
  const ids = students.map((s) => s.id);
  const [states, records] = await Promise.all([
    courseStates(courseId, ids),
    ids.length
      ? db
          .select({ userId: schema.courseCompletions.userId, completedAt: schema.courseCompletions.completedAt })
          .from(schema.courseCompletions)
          .where(and(eq(schema.courseCompletions.courseId, courseId), inArray(schema.courseCompletions.userId, ids)))
      : [],
  ]);
  const recordedBy = new Map(records.map((r) => [r.userId, r.completedAt]));
  const rows = [];
  // One student at a time: the minimum-total criterion reads each student's own gradebook view.
  for (const s of students) {
    const c = criteria.configured
      ? await studentCourseCompletion(courseId, s.id, { state: states.get(s.id), criteria, recorded: recordedBy.get(s.id) ?? null })
      : null;
    const state = states.get(s.id)!;
    // Labels (4.10) never complete, so they don't count.
    const visible = state.activities.filter((a) => !a.label && !state.items.get(a.id)?.access.hidden);
    rows.push({
      student: s,
      activitiesDone: visible.filter((a) => state.items.get(a.id)?.completion.complete).length,
      activitiesTotal: visible.length,
      requiredDone: c ? c.items.filter((i) => i.complete).length : 0,
      totalPercent: c?.totalPercent ?? null,
      completedAt: c?.completedAt ?? recordedBy.get(s.id) ?? null,
    });
  }
  return { criteria, rows };
}
