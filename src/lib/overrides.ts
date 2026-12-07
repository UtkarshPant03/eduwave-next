/**
 * Quiz overrides and assignment extensions (4.10): applying a student's override to an
 * item's own settings. Which override applies (the student's own, else the most generous of
 * their groups') is decided in SQL (eduwave_quiz_override / eduwave_assignment_extension,
 * drizzle/0011), so the database triggers and the app agree; this module only merges.
 *
 * 4.10 (SPEC-7 7a): a university-wide accommodation (a time multiplier set per student by
 * administrators, drizzle/0015) combines with the course override like this:
 *   1. base = the course override's time limit if there is one, else the quiz's time limit;
 *   2. effective time limit = ceil(base × multiplier) whole minutes (no accommodation = × 1);
 *   3. the attempt still ends no later than the (overridden) deadline (attemptEndsAt).
 * The multiplier never moves the opening or the deadline. The same rule is the SQL function
 * eduwave_effective_time_limit (the auto-close query), so the timer and the server agree.
 *
 * Pure module (no database access): unit-tested in tests/unit/resources.test.ts.
 */

/** A student's quiz override, field by field (null = the quiz's own value). */
export type QuizOverride = {
  opensAt: Date | null;
  deadline: Date | null;
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
};

/** A student's assignment extension (null = the assignment's own value). */
export type AssignmentExtension = { dueAt: Date | null; lateDays: number | null };

export type QuizTimingFields = { opensAt: Date | null; deadline: Date; timeLimitMinutes: number; maxAttempts: number };

/** Smallest and largest accommodation multipliers (the database CHECK says the same). */
export const MIN_TIME_MULTIPLIER = 1.01;
export const MAX_TIME_MULTIPLIER = 3;

/**
 * The time limit with an accommodation applied: ceil(minutes × multiplier). Computed in
 * hundredths with integers (the multiplier has two decimals), so 20 × 1.1 is exactly 22,
 * never 23 from a floating-point 22.000000000000004. No multiplier, or 1, changes nothing.
 */
export function effectiveTimeLimit(minutes: number, multiplier: number | null | undefined): number {
  if (multiplier == null || !(multiplier > 1)) return minutes;
  const hundredths = Math.round(multiplier * 100);
  return Math.floor((minutes * hundredths + 99) / 100);
}

/** "1.25×" for staff pages. */
export function formatMultiplier(multiplier: number): string {
  return `${Number(multiplier.toFixed(2))}×`;
}

/**
 * The quiz as this student sees it. `overridden` says whether a course override changes
 * anything; `extraTime` whether a university accommodation lengthens the time limit (the
 * only thing a student is told about it: never the multiplier's reason or the staff note).
 */
export function effectiveQuiz<Q extends QuizTimingFields>(
  quiz: Q,
  o: QuizOverride | null | undefined,
  timeMultiplier?: number | null,
): Q & { overridden: boolean; extraTime: boolean } {
  const out = {
    ...quiz,
    opensAt: o?.opensAt ?? quiz.opensAt,
    deadline: o?.deadline ?? quiz.deadline,
    timeLimitMinutes: o?.timeLimitMinutes ?? quiz.timeLimitMinutes,
    maxAttempts: o?.maxAttempts ?? quiz.maxAttempts,
  };
  const overridden =
    out.opensAt?.getTime() !== quiz.opensAt?.getTime() ||
    out.deadline.getTime() !== quiz.deadline.getTime() ||
    out.timeLimitMinutes !== quiz.timeLimitMinutes ||
    out.maxAttempts !== quiz.maxAttempts;
  const timeLimitMinutes = effectiveTimeLimit(out.timeLimitMinutes, timeMultiplier);
  return { ...out, timeLimitMinutes, overridden, extraTime: timeLimitMinutes !== out.timeLimitMinutes };
}

/**
 * The assignment as this student sees it. An extension never moves the due date earlier
 * (if the assignment's own date is later, that one applies).
 */
export function effectiveAssignment<A extends { dueAt: Date; lateDays: number }>(a: A, e: AssignmentExtension | null | undefined): A & { extended: boolean } {
  if (!e) return { ...a, extended: false };
  const dueAt = e.dueAt && e.dueAt.getTime() > a.dueAt.getTime() ? e.dueAt : a.dueAt;
  const lateDays = e.lateDays ?? a.lateDays;
  return { ...a, dueAt, lateDays, extended: dueAt.getTime() !== a.dueAt.getTime() || lateDays !== a.lateDays };
}

/** True if a stored override row has no effect left (every value removed). */
export function isEmptyQuizOverride(o: QuizOverride) {
  return o.opensAt == null && o.deadline == null && o.timeLimitMinutes == null && o.maxAttempts == null;
}

export function isEmptyExtension(e: AssignmentExtension) {
  return e.dueAt == null && e.lateDays == null;
}

/** A short description of an override's values, for staff lists and history. */
export function describeQuizOverride(o: QuizOverride, fmt: (d: Date) => string): string {
  const parts: string[] = [];
  if (o.opensAt) parts.push(`opens ${fmt(o.opensAt)}`);
  if (o.deadline) parts.push(`deadline ${fmt(o.deadline)}`);
  if (o.timeLimitMinutes != null) parts.push(`${o.timeLimitMinutes} min`);
  if (o.maxAttempts != null) parts.push(`${o.maxAttempts} attempt${o.maxAttempts === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : "removed";
}

export function describeExtension(e: AssignmentExtension, fmt: (d: Date) => string): string {
  const parts: string[] = [];
  if (e.dueAt) parts.push(`due ${fmt(e.dueAt)}`);
  if (e.lateDays != null) parts.push(`late window ${e.lateDays} day${e.lateDays === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : "removed";
}

/** History rows store values as JSON (timestamps as strings); turn them back into the types above. */
export function quizOverrideFromJson(v: Record<string, unknown> | null | undefined): QuizOverride | null {
  if (!v) return null;
  const d = (x: unknown) => (typeof x === "string" ? new Date(x) : null);
  const n = (x: unknown) => (typeof x === "number" ? x : null);
  return { opensAt: d(v.opens_at), deadline: d(v.deadline), timeLimitMinutes: n(v.time_limit_minutes), maxAttempts: n(v.max_attempts) };
}

export function extensionFromJson(v: Record<string, unknown> | null | undefined): AssignmentExtension | null {
  if (!v) return null;
  return { dueAt: typeof v.due_at === "string" ? new Date(v.due_at) : null, lateDays: typeof v.late_days === "number" ? v.late_days : null };
}
