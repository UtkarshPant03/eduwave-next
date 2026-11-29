/**
 * Quiz review options (4.10): what a student sees of a finished attempt, separately for
 * "right after the attempt" and "after the quiz closes".
 *
 * Defaults reproduce the pre-4.10 behaviour exactly: right after an attempt the student
 * sees their score and their responses; once the quiz has closed (plus the grace period)
 * also right/wrong marks, the correct answers and the explanations.
 *
 * "Closes" is the latest deadline of anyone (the quiz deadline or any student's or group's
 * override), so a student with an extension can't be handed the key by someone who has
 * already finished. Unreleased grades (4.6) remove score, marks, answers and explanations
 * whatever the options say (they would give the score away).
 *
 * Pure module (no database access): unit-tested in tests/unit/resources.test.ts.
 */

export const REVIEW_ITEMS = ["score", "responses", "marks", "answers", "explanations"] as const;
export type ReviewItem = (typeof REVIEW_ITEMS)[number];

export const REVIEW_LABEL: Record<ReviewItem, string> = {
  score: "Score",
  responses: "Their responses",
  marks: "Right/wrong marks",
  answers: "Correct answers",
  explanations: "Explanations",
};

export const DEFAULT_REVIEW_IMMEDIATE: readonly ReviewItem[] = ["score", "responses"];
export const DEFAULT_REVIEW_AFTER_CLOSE: readonly ReviewItem[] = ["score", "responses", "marks", "answers", "explanations"];

/** Items that depend on the grade being released (4.6). */
const NEEDS_RELEASE: ReadonlySet<ReviewItem> = new Set(["score", "marks", "answers", "explanations"]);

export type ReviewSettings = {
  reviewImmediate: readonly ReviewItem[];
  reviewAfterClose: readonly ReviewItem[];
  gradesReleased: boolean;
};

export type ReviewView = {
  /** Which phase applies now. */
  phase: "immediate" | "after_close";
  allowed: ReadonlySet<ReviewItem>;
};

/**
 * What a student may see of a FINISHED attempt at `now`. `closesAt` is the quiz's close for
 * everyone (latest deadline incl. overrides); `graceMs` is added before "after close" applies.
 */
export function reviewView(quiz: ReviewSettings, closesAt: Date, now: number, graceMs: number): ReviewView {
  const phase = now > closesAt.getTime() + graceMs ? "after_close" : "immediate";
  const chosen = phase === "after_close" ? quiz.reviewAfterClose : quiz.reviewImmediate;
  const allowed = new Set<ReviewItem>(chosen.filter((i) => quiz.gradesReleased || !NEEDS_RELEASE.has(i)));
  return { phase, allowed };
}

/** Normalises a list from a form (unknown values dropped, duplicates removed, canonical order). */
export function cleanReviewItems(values: readonly string[]): ReviewItem[] {
  const set = new Set(values);
  return REVIEW_ITEMS.filter((i) => set.has(i));
}

export function isDefaultReview(immediate: readonly ReviewItem[], afterClose: readonly ReviewItem[]) {
  const same = (a: readonly ReviewItem[], b: readonly ReviewItem[]) => cleanReviewItems(a).join() === cleanReviewItems(b).join();
  return same(immediate, DEFAULT_REVIEW_IMMEDIATE) && same(afterClose, DEFAULT_REVIEW_AFTER_CLOSE);
}
