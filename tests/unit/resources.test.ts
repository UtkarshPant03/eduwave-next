/**
 * Unit tests for 4.10: quiz review options (src/lib/quiz-review.ts) and applying quiz
 * overrides and assignment extensions (src/lib/overrides.ts). Run: npm run test:unit
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assignmentWindow } from "../../src/lib/grading";
import {
  describeExtension,
  describeQuizOverride,
  effectiveAssignment,
  effectiveQuiz,
  effectiveTimeLimit,
  extensionFromJson,
  formatMultiplier,
  isEmptyExtension,
  isEmptyQuizOverride,
  quizOverrideFromJson,
} from "../../src/lib/overrides";
import { attemptEndsAt, isAttemptOpen } from "../../src/lib/quiz-engine";
import {
  cleanReviewItems,
  DEFAULT_REVIEW_AFTER_CLOSE,
  DEFAULT_REVIEW_IMMEDIATE,
  isDefaultReview,
  REVIEW_ITEMS,
  reviewView,
  type ReviewItem,
} from "../../src/lib/quiz-review";

const GRACE = 10_000;
const closes = new Date("2026-12-01T10:00:00Z");
const before = closes.getTime() - 60_000;
const after = closes.getTime() + GRACE + 1;
const defaults = { reviewImmediate: DEFAULT_REVIEW_IMMEDIATE, reviewAfterClose: DEFAULT_REVIEW_AFTER_CLOSE, gradesReleased: true };
const sorted = (s: ReadonlySet<ReviewItem>) => [...s].sort();

describe("quiz review options", () => {
  it("defaults reproduce the pre-4.10 behaviour: score and responses first, everything after close", () => {
    assert.deepEqual(sorted(reviewView(defaults, closes, before, GRACE).allowed), ["responses", "score"]);
    assert.equal(reviewView(defaults, closes, before, GRACE).phase, "immediate");
    assert.deepEqual(sorted(reviewView(defaults, closes, after, GRACE).allowed), [...REVIEW_ITEMS].sort());
    assert.equal(reviewView(defaults, closes, after, GRACE).phase, "after_close");
  });

  it("waits for the grace period after the close", () => {
    assert.equal(reviewView(defaults, closes, closes.getTime() + GRACE, GRACE).phase, "immediate");
    assert.equal(reviewView(defaults, closes, closes.getTime() + GRACE + 1, GRACE).phase, "after_close");
  });

  it("unreleased grades remove score, marks, answers and explanations whatever the options say", () => {
    const all = { reviewImmediate: REVIEW_ITEMS, reviewAfterClose: REVIEW_ITEMS, gradesReleased: false };
    assert.deepEqual(sorted(reviewView(all, closes, before, GRACE).allowed), ["responses"]);
    assert.deepEqual(sorted(reviewView(all, closes, after, GRACE).allowed), ["responses"]);
  });

  it("staff can show more right away and less after close", () => {
    const q = { reviewImmediate: ["marks", "explanations"] as ReviewItem[], reviewAfterClose: ["score"] as ReviewItem[], gradesReleased: true };
    assert.deepEqual(sorted(reviewView(q, closes, before, GRACE).allowed), ["explanations", "marks"]);
    assert.deepEqual(sorted(reviewView(q, closes, after, GRACE).allowed), ["score"]);
  });

  it("cleans form input and recognises the defaults", () => {
    assert.deepEqual(cleanReviewItems(["answers", "bogus", "score", "score"]), ["score", "answers"]);
    assert.equal(isDefaultReview(["responses", "score"], [...DEFAULT_REVIEW_AFTER_CLOSE].reverse()), true);
    assert.equal(isDefaultReview(["score"], DEFAULT_REVIEW_AFTER_CLOSE), false);
  });
});

const quiz = { id: "q", opensAt: null as Date | null, deadline: new Date("2026-12-01T10:00:00Z"), timeLimitMinutes: 30, maxAttempts: 1 };

describe("quiz overrides", () => {
  it("no override changes nothing", () => {
    const e = effectiveQuiz(quiz, undefined);
    assert.equal(e.overridden, false);
    assert.equal(e.extraTime, false);
    // 7a added the extraTime flag; every quiz field is still the quiz's own.
    assert.deepEqual({ ...e, overridden: undefined, extraTime: undefined }, { ...quiz, overridden: undefined, extraTime: undefined });
  });

  it("each value replaces the quiz's own, field by field", () => {
    const later = new Date("2026-12-03T10:00:00Z");
    const e = effectiveQuiz(quiz, { opensAt: null, deadline: later, timeLimitMinutes: null, maxAttempts: 3 });
    assert.equal(e.deadline, later);
    assert.equal(e.timeLimitMinutes, 30);
    assert.equal(e.maxAttempts, 3);
    assert.equal(e.overridden, true);
  });

  it("the timer uses the overridden time limit and deadline", () => {
    const started = { startedAt: new Date("2026-12-01T09:50:00Z") };
    // Quiz: 30 minutes but the deadline cuts it to 10.
    assert.equal(attemptEndsAt(started, quiz).toISOString(), "2026-12-01T10:00:00.000Z");
    const e = effectiveQuiz(quiz, { opensAt: null, deadline: new Date("2026-12-01T12:00:00Z"), timeLimitMinutes: 45, maxAttempts: null });
    assert.equal(attemptEndsAt(started, e).toISOString(), "2026-12-01T10:35:00.000Z");
    assert.equal(isAttemptOpen(started, e, Date.parse("2026-12-01T10:20:00Z")), true);
    assert.equal(isAttemptOpen(started, quiz, Date.parse("2026-12-01T10:20:00Z")), false);
  });

  it("an override with every value removed has no effect", () => {
    const removed = { opensAt: null, deadline: null, timeLimitMinutes: null, maxAttempts: null };
    assert.equal(isEmptyQuizOverride(removed), true);
    assert.equal(effectiveQuiz(quiz, removed).overridden, false);
    assert.equal(describeQuizOverride(removed, (d) => d.toISOString()), "removed");
  });

  it("history JSON round-trips", () => {
    const o = quizOverrideFromJson({ opens_at: null, deadline: "2026-12-03T10:00:00+00:00", time_limit_minutes: 25, max_attempts: null });
    assert.deepEqual(o, { opensAt: null, deadline: new Date("2026-12-03T10:00:00Z"), timeLimitMinutes: 25, maxAttempts: null });
    assert.equal(quizOverrideFromJson(null), null);
  });
});

describe("two-level extra time (SPEC-7 7a): course override, then the university multiplier", () => {
  it("rounds up to whole minutes, with exact decimal arithmetic", () => {
    assert.equal(effectiveTimeLimit(10, 1.25), 13); // 12.5 -> 13
    assert.equal(effectiveTimeLimit(20, 1.1), 22); // not 23 (20 * 1.1 = 22.000000000000004 in floating point)
    assert.equal(effectiveTimeLimit(30, 1.5), 45);
    assert.equal(effectiveTimeLimit(7, 1.33), 10); // 9.31 -> 10
    assert.equal(effectiveTimeLimit(1, 3), 3);
    assert.equal(effectiveTimeLimit(15, 1.01), 16); // 15.15 -> 16
  });

  it("no accommodation, or a multiplier of 1 or less, changes nothing", () => {
    for (const m of [undefined, null, 1, 0.5, 0, Number.NaN]) assert.equal(effectiveTimeLimit(30, m), 30, String(m));
    const e = effectiveQuiz(quiz, undefined, null);
    assert.equal(e.timeLimitMinutes, 30);
    assert.equal(e.extraTime, false);
  });

  it("the multiplier applies to the quiz's own time limit when there is no course override", () => {
    const e = effectiveQuiz(quiz, undefined, 1.25);
    assert.equal(e.timeLimitMinutes, 38); // 37.5 -> 38
    assert.equal(e.extraTime, true);
    assert.equal(e.overridden, false); // the course override flag stays about course overrides
  });

  it("a course override of the time limit replaces the base, then the multiplier applies", () => {
    const o = { opensAt: null, deadline: null, timeLimitMinutes: 20, maxAttempts: null };
    const e = effectiveQuiz(quiz, o, 1.25);
    assert.equal(e.timeLimitMinutes, 25);
    assert.equal(e.overridden, true);
    assert.equal(e.extraTime, true);
  });

  it("a course override without a time limit keeps the quiz's limit as the base", () => {
    const later = new Date("2026-12-02T10:00:00Z");
    const e = effectiveQuiz(quiz, { opensAt: null, deadline: later, timeLimitMinutes: null, maxAttempts: 2 }, 1.5);
    assert.equal(e.timeLimitMinutes, 45);
    assert.equal(e.deadline, later);
    assert.equal(e.maxAttempts, 2);
  });

  it("the multiplier never moves the opening, the deadline or the attempts", () => {
    const opens = new Date("2026-12-01T08:00:00Z");
    const q = { ...quiz, opensAt: opens, maxAttempts: 2 };
    const e = effectiveQuiz(q, undefined, 2);
    assert.equal(e.opensAt, opens);
    assert.equal(e.deadline, q.deadline);
    assert.equal(e.maxAttempts, 2);
  });

  it("the attempt still ends at the deadline, and the timer, grace and auto-close use the extended limit", () => {
    const early = { startedAt: new Date("2026-12-01T09:00:00Z") };
    const e = effectiveQuiz(quiz, undefined, 1.5); // 45 minutes
    assert.equal(attemptEndsAt(early, e).toISOString(), "2026-12-01T09:45:00.000Z");
    // Open until the end plus the 10-second grace, closed after it.
    assert.equal(isAttemptOpen(early, e, Date.parse("2026-12-01T09:45:09Z")), true);
    assert.equal(isAttemptOpen(early, e, Date.parse("2026-12-01T09:45:11Z")), false);
    // Without the multiplier the same attempt closed at 09:30.
    assert.equal(isAttemptOpen(early, quiz, Date.parse("2026-12-01T09:40:00Z")), false);
    // Started 20 minutes before the deadline: 45 minutes are capped by the deadline.
    const late = { startedAt: new Date("2026-12-01T09:40:00Z") };
    assert.equal(attemptEndsAt(late, e).toISOString(), "2026-12-01T10:00:00.000Z");
  });

  it("formats the multiplier for staff", () => {
    assert.equal(formatMultiplier(1.25), "1.25×");
    assert.equal(formatMultiplier(1.5), "1.5×");
    assert.equal(formatMultiplier(2), "2×");
  });
});

describe("assignment extensions", () => {
  const a = { dueAt: new Date("2026-12-01T18:00:00Z"), lateDays: 2 };

  it("a later due date moves the submission window", () => {
    const e = effectiveAssignment(a, { dueAt: new Date("2026-12-05T18:00:00Z"), lateDays: null });
    assert.equal(e.extended, true);
    const w = assignmentWindow(e, Date.parse("2026-12-06T18:00:00Z"));
    assert.equal(w.open, true);
    assert.equal(w.late, true);
    assert.equal(assignmentWindow(a, Date.parse("2026-12-06T18:00:00Z")).open, false);
  });

  it("never moves the due date earlier", () => {
    const e = effectiveAssignment(a, { dueAt: new Date("2026-11-30T18:00:00Z"), lateDays: null });
    assert.equal(e.dueAt, a.dueAt);
    assert.equal(e.extended, false);
  });

  it("can change only the late window", () => {
    const e = effectiveAssignment(a, { dueAt: null, lateDays: 7 });
    assert.equal(e.lateDays, 7);
    assert.equal(e.extended, true);
    assert.equal(describeExtension({ dueAt: null, lateDays: 7 }, (d) => d.toISOString()), "late window 7 days");
  });

  it("removed extensions and JSON history", () => {
    assert.equal(isEmptyExtension({ dueAt: null, lateDays: null }), true);
    assert.deepEqual(extensionFromJson({ due_at: "2026-12-05T18:00:00+00:00", late_days: 1 }), { dueAt: new Date("2026-12-05T18:00:00Z"), lateDays: 1 });
  });
});
