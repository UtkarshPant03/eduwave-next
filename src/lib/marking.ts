/**
 * Rubrics, marking guides and the marking workflow (4.9): the pure rules.
 *
 * - A rubric: criteria, each with ordered levels (description + points). The grader picks one
 *   level per criterion. A marking guide: criteria, each with a maximum score; the grader
 *   enters a score from 0 to that maximum. Points and scores are whole or half points.
 * - Grade = the sum of the chosen levels / scores. If the scheme's maximum differs from the
 *   assignment's maximum points, the sum is scaled proportionally and rounded to the nearest
 *   whole point, halves up (grades are whole numbers, as before 4.9).
 * - Workflow states and who may move a submission between them.
 * - What a student may see: the item's grades are released (4.6) AND (the workflow is off OR
 *   their submission is released).
 *
 * No database access: unit-tested in tests/unit/marking.test.ts.
 */

export type SchemeKind = "rubric" | "guide";
export type MarkingLevel = { id: string; description: string; points: number };
export type MarkingCriterion = { id: string; title: string; description: string | null; maxScore: number | null; levels: MarkingLevel[] };
export type MarkingScheme = { id: string; kind: SchemeKind; version: number; criteria: MarkingCriterion[] };

/** What the grader sent for one criterion. */
export type CriterionInput = { levelId?: string | null; score?: number | null; comment?: string | null };
/** A validated result, ready to store. */
export type CriterionResult = { criterionId: string; levelId: string | null; score: number | null; comment: string | null };

export const MARKING_STATES = ["not_marked", "in_marking", "in_review", "ready_for_release", "released"] as const;
export type MarkingState = (typeof MARKING_STATES)[number];

export const MARKING_STATE_LABEL: Record<MarkingState, string> = {
  not_marked: "Not marked",
  in_marking: "In marking",
  in_review: "In review",
  ready_for_release: "Ready for release",
  released: "Released",
};

export const ROUNDING_RULE = "rounded to the nearest whole point (halves round up)";

/** Limits shared by the editor and the server. */
export const SCHEME_LIMITS = { criteria: 20, levels: 10, points: 1000 } as const;

/** Whole or half points (avoids floating-point surprises: 0.5 steps are exact in binary). */
export const isHalfStep = (n: number) => Number.isFinite(n) && Number.isInteger(n * 2);

/** Points a criterion can earn at most (rubric: its best level; guide: its maximum score). */
export function criterionMax(kind: SchemeKind, c: Pick<MarkingCriterion, "maxScore" | "levels">): number {
  if (kind === "guide") return c.maxScore ?? 0;
  return c.levels.reduce((m, l) => Math.max(m, l.points), 0);
}

/** The scheme's maximum: the sum of every criterion's maximum. */
export function schemeMax(scheme: Pick<MarkingScheme, "kind" | "criteria">): number {
  return scheme.criteria.reduce((s, c) => s + criterionMax(scheme.kind, c), 0);
}

/**
 * The grade for a raw sum: unchanged when the scheme's maximum equals the assignment's,
 * otherwise scaled proportionally; always a whole number, halves rounded up.
 */
export function scaledGrade(sum: number, max: number, maxPoints: number): number {
  if (max <= 0) return 0;
  const exact = max === maxPoints ? sum : (sum / max) * maxPoints;
  // Round to 6 places first so 12.4999999 (floating noise for an exact half) rounds up.
  const cleaned = Math.round(exact * 1e6) / 1e6;
  return Math.min(maxPoints, Math.max(0, Math.floor(cleaned + 0.5)));
}

/**
 * Checks a grader's marks against the scheme and computes the grade. Every criterion needs a
 * value; a level must be one of THAT criterion's levels; a score must be 0..max in half
 * points. Anything else (a crafted id of another criterion or scheme) is refused.
 */
export function evaluateMarks(
  scheme: MarkingScheme,
  inputs: Record<string, CriterionInput | undefined>,
  maxPoints: number,
): { error: string } | { results: CriterionResult[]; sum: number; max: number; grade: number } {
  const known = new Set(scheme.criteria.map((c) => c.id));
  for (const id of Object.keys(inputs)) if (!known.has(id)) return { error: "A criterion that isn't part of this rubric or guide was sent. Reload the page." };
  const results: CriterionResult[] = [];
  let sum = 0;
  for (const c of scheme.criteria) {
    const input = inputs[c.id];
    const comment = input?.comment?.trim() ? input.comment.trim().slice(0, 2000) : null;
    if (scheme.kind === "rubric") {
      const level = input?.levelId ? c.levels.find((l) => l.id === input.levelId) : undefined;
      if (!input?.levelId) return { error: `Choose a level for "${c.title}".` };
      if (!level) return { error: `That level doesn't belong to "${c.title}". Reload the page.` };
      sum += level.points;
      results.push({ criterionId: c.id, levelId: level.id, score: null, comment });
    } else {
      const score = input?.score;
      const max = c.maxScore ?? 0;
      if (score == null || !Number.isFinite(score)) return { error: `Enter a score for "${c.title}".` };
      if (score < 0 || score > max) return { error: `The score for "${c.title}" must be between 0 and ${max}.` };
      if (!isHalfStep(score)) return { error: `Scores are whole or half points ("${c.title}").` };
      sum += score;
      results.push({ criterionId: c.id, levelId: null, score, comment });
    }
  }
  const max = schemeMax(scheme);
  return { results, sum, max, grade: scaledGrade(sum, max, maxPoints) };
}

/** A scheme definition from the editor (before it gets ids). */
export type SchemeDraft = {
  kind: SchemeKind;
  criteria: { title: string; description?: string | null; maxScore?: number | null; levels?: { description: string; points: number }[] }[];
};

/** Problems with a draft the database can't see (it checks each row, not the whole). */
export function draftProblem(d: SchemeDraft): string | null {
  if (d.criteria.length === 0) return "Add at least one criterion.";
  if (d.criteria.length > SCHEME_LIMITS.criteria) return `At most ${SCHEME_LIMITS.criteria} criteria.`;
  let total = 0;
  for (const [i, c] of d.criteria.entries()) {
    const name = c.title.trim() || `Criterion ${i + 1}`;
    if (!c.title.trim()) return `Criterion ${i + 1} needs a title.`;
    if (d.kind === "guide") {
      const max = c.maxScore ?? 0;
      if (!(max > 0) || max > SCHEME_LIMITS.points || !isHalfStep(max)) return `"${name}" needs a maximum score above 0 (whole or half points, at most ${SCHEME_LIMITS.points}).`;
      total += max;
    } else {
      const levels = c.levels ?? [];
      if (levels.length < 2) return `"${name}" needs at least two levels.`;
      if (levels.length > SCHEME_LIMITS.levels) return `"${name}" can have at most ${SCHEME_LIMITS.levels} levels.`;
      for (const l of levels) {
        if (!l.description.trim()) return `Every level of "${name}" needs a description.`;
        if (!(l.points >= 0) || l.points > SCHEME_LIMITS.points || !isHalfStep(l.points)) return `Level points in "${name}" are whole or half points from 0 to ${SCHEME_LIMITS.points}.`;
      }
      total += Math.max(...levels.map((l) => l.points));
    }
  }
  if (total <= 0) return "The rubric's maximum must be above 0: give at least one level some points.";
  return null;
}

/* ================================ workflow ================================ */

/**
 * Whether a move is allowed. Graders (`grade.edit`) move freely between the first four
 * states; ready for release (and released) need a grade; releasing needs `course.manage`
 * and starts from ready for release; released is final.
 */
export function moveProblem(from: MarkingState, to: MarkingState, opts: { graded: boolean; canRelease: boolean }): string | null {
  if (from === to) return "The submission is already in that state.";
  if (from === "released") return "This submission has been released; its state can't change.";
  if (to === "released") {
    if (!opts.canRelease) return "Releasing needs permission to manage the course.";
    if (from !== "ready_for_release") return "Only a submission that is ready for release can be released.";
  }
  if ((to === "ready_for_release" || to === "released") && !opts.graded) return "Grade the submission before marking it ready for release.";
  return null;
}

/** States a user may move a submission to from `from`. */
export function allowedMoves(from: MarkingState, opts: { graded: boolean; canRelease: boolean }): MarkingState[] {
  return MARKING_STATES.filter((to) => moveProblem(from, to, opts) === null);
}

/**
 * Whether a student may see their grade, feedback and rubric/guide results. Both switches
 * must allow it: the item's grade release (4.6) and, with the workflow on, their submission's
 * own release.
 */
export function gradeVisibleToStudent(assignment: { gradesReleased: boolean; markingWorkflow: boolean }, submission: { markingState: MarkingState } | null): boolean {
  if (!assignment.gradesReleased) return false;
  if (!assignment.markingWorkflow) return true;
  return submission?.markingState === "released";
}

/** Formats points without a trailing ".0" (12, 12.5). */
export const formatPoints = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
