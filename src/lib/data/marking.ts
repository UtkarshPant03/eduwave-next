/**
 * Rubrics, marking guides and the marking workflow (4.9): queries. Callers authorise first;
 * student callers must only pass schemes and results they may see (see gradeVisibleToStudent).
 */
import "server-only";
import { notFound } from "next/navigation";
import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth/dal";
import { courseForInstructor } from "@/lib/access";
import type { MarkingScheme, MarkingState } from "@/lib/marking";

const { markingSchemes, markingCriteria, markingLevels, markingResults, markingEvents, submissions, users } = schema;

/** Full schemes (criteria and levels in order), by id. */
export async function loadSchemes(ids: string[]): Promise<Map<string, MarkingScheme>> {
  const out = new Map<string, MarkingScheme>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  const [schemes, criteria, levels] = await Promise.all([
    db.select({ id: markingSchemes.id, kind: markingSchemes.kind, version: markingSchemes.version }).from(markingSchemes).where(inArray(markingSchemes.id, unique)),
    db.select().from(markingCriteria).where(inArray(markingCriteria.schemeId, unique)).orderBy(asc(markingCriteria.position)),
    db
      .select({ id: markingLevels.id, criterionId: markingLevels.criterionId, description: markingLevels.description, points: markingLevels.points })
      .from(markingLevels)
      .innerJoin(markingCriteria, eq(markingCriteria.id, markingLevels.criterionId))
      .where(inArray(markingCriteria.schemeId, unique))
      .orderBy(asc(markingLevels.position)),
  ]);
  for (const s of schemes) out.set(s.id, { ...s, criteria: [] });
  const levelsBy = new Map<string, { id: string; description: string; points: number }[]>();
  for (const { criterionId, ...l } of levels) levelsBy.set(criterionId, [...(levelsBy.get(criterionId) ?? []), l]);
  for (const c of criteria) {
    out.get(c.schemeId)?.criteria.push({ id: c.id, title: c.title, description: c.description, maxScore: c.maxScore, levels: levelsBy.get(c.id) ?? [] });
  }
  return out;
}

/** The assignment's current rubric or guide (null = marked with points only). */
export async function currentScheme(assignmentId: string): Promise<MarkingScheme | null> {
  const [row] = await db
    .select({ id: markingSchemes.id })
    .from(markingSchemes)
    .where(and(eq(markingSchemes.assignmentId, assignmentId), isNull(markingSchemes.retiredAt)));
  return row ? ((await loadSchemes([row.id])).get(row.id) ?? null) : null;
}

export type StoredResult = { levelId: string | null; score: number | null; comment: string | null };

/** Per-criterion results of each submission (of the scheme it is marked with), by submission id. */
export async function resultsOf(submissionIds: string[]): Promise<Map<string, Map<string, StoredResult>>> {
  const out = new Map<string, Map<string, StoredResult>>();
  if (submissionIds.length === 0) return out;
  const rows = await db.select().from(markingResults).where(inArray(markingResults.submissionId, submissionIds));
  for (const r of rows) {
    const m = out.get(r.submissionId) ?? new Map<string, StoredResult>();
    m.set(r.criterionId, { levelId: r.levelId, score: r.score, comment: r.comment });
    out.set(r.submissionId, m);
  }
  return out;
}

export type MarkingEvent = { submissionId: string; fromState: MarkingState; toState: MarkingState; by: string; at: Date };

/** Workflow history per submission (oldest first). Staff only. */
export async function markingHistory(submissionIds: string[]): Promise<Map<string, MarkingEvent[]>> {
  const out = new Map<string, MarkingEvent[]>();
  if (submissionIds.length === 0) return out;
  const rows = await db
    .select({ submissionId: markingEvents.submissionId, fromState: markingEvents.fromState, toState: markingEvents.toState, by: users.name, at: markingEvents.createdAt })
    .from(markingEvents)
    .innerJoin(users, eq(users.id, markingEvents.changedBy))
    .where(inArray(markingEvents.submissionId, submissionIds))
    .orderBy(asc(markingEvents.createdAt));
  for (const r of rows) out.set(r.submissionId, [...(out.get(r.submissionId) ?? []), r]);
  return out;
}

/** Everything the marking setup page shows (staff with course.manage). */
export async function markingSetup(user: CurrentUser, assignmentId: string) {
  const assignment = await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, assignmentId) });
  if (!assignment) notFound();
  const course = await courseForInstructor(user, assignment.courseId, "course.manage");
  const [versions, states] = await Promise.all([
    db
      .select({
        id: markingSchemes.id,
        kind: markingSchemes.kind,
        version: markingSchemes.version,
        createdAt: markingSchemes.createdAt,
        retiredAt: markingSchemes.retiredAt,
        author: users.name,
      })
      .from(markingSchemes)
      .innerJoin(users, eq(users.id, markingSchemes.createdBy))
      .where(eq(markingSchemes.assignmentId, assignment.id))
      .orderBy(desc(markingSchemes.version)),
    db
      .select({ state: submissions.markingState, graded: submissions.grade, n: count() })
      .from(submissions)
      .where(eq(submissions.assignmentId, assignment.id))
      .groupBy(submissions.markingState, submissions.grade),
  ]);
  const usage = versions.length
    ? await db
        .select({ schemeId: submissions.markingSchemeId, n: count() })
        .from(submissions)
        .where(inArray(submissions.markingSchemeId, versions.map((v) => v.id)))
        .groupBy(submissions.markingSchemeId)
    : [];
  const usedBy = new Map(usage.map((u) => [u.schemeId, u.n]));
  const current = versions.find((v) => !v.retiredAt) ?? null;
  const scheme = current ? ((await loadSchemes([current.id])).get(current.id) ?? null) : null;
  const submitted = states.reduce((s, r) => s + r.n, 0);
  const gradedUnreleased = states.filter((r) => r.graded != null && r.state !== "released").reduce((s, r) => s + r.n, 0);
  return {
    course,
    assignment,
    scheme,
    currentUsedBy: current ? (usedBy.get(current.id) ?? 0) : 0,
    versions: versions.map((v) => ({ ...v, usedBy: usedBy.get(v.id) ?? 0 })),
    submitted,
    gradedUnreleased,
  };
}
