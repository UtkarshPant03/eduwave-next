/**
 * Unit tests for the 4.7 completion and restrict-access rules (pure functions in
 * src/lib/completion.ts): default conditions match the pre-4.7 behaviour, each condition's
 * result, time and reason, access evaluation and reasons, cycle detection, and course
 * completion. Run: npm run test:unit
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONDITIONS_FOR,
  courseCompletionState,
  defaultRule,
  evaluateAccess,
  evaluateCompletion,
  findCycle,
  isDefaultRule,
  NO_EVIDENCE,
  type AccessContext,
  type AccessRule,
  type ActivityKind,
  type CompletionEvidence,
} from "../../src/lib/completion";

const t = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 3_600_000);
const ev = (patch: Partial<CompletionEvidence>): CompletionEvidence => ({ ...NO_EVIDENCE, grades: [], ...patch });

describe("default completion conditions = pre-4.7 behaviour", () => {
  it("materials and live classes complete by a manual tick, assignments and quizzes on submission", () => {
    assert.deepEqual(defaultRule("resource"), { condition: "manual", minPercent: null });
    assert.deepEqual(defaultRule("live"), { condition: "manual", minPercent: null });
    assert.deepEqual(defaultRule("assignment"), { condition: "submitted", minPercent: null });
    assert.deepEqual(defaultRule("quiz"), { condition: "submitted", minPercent: null });
  });

  it("the default for every kind is one of its allowed conditions", () => {
    for (const kind of ["resource", "assignment", "quiz", "live"] as ActivityKind[]) {
      assert.ok(CONDITIONS_FOR[kind].includes(defaultRule(kind).condition));
      assert.ok(isDefaultRule(kind, defaultRule(kind)));
    }
  });

  it("a tick completes a material with the tick's time; a submission completes an assignment", () => {
    assert.deepEqual(evaluateCompletion("resource", defaultRule("resource"), ev({ tickedAt: t(1) })), { complete: true, at: t(1), reason: null });
    assert.equal(evaluateCompletion("resource", defaultRule("resource"), NO_EVIDENCE).complete, false);
    assert.equal(evaluateCompletion("assignment", defaultRule("assignment"), ev({ submittedAt: t(2) })).at?.getTime(), t(2).getTime());
    // A view or a grade alone doesn't complete under the defaults.
    assert.equal(evaluateCompletion("resource", defaultRule("resource"), ev({ viewedAt: t(1) })).complete, false);
  });
});

describe("conditions", () => {
  it("viewed: needs a recorded view", () => {
    const rule = { condition: "viewed" as const, minPercent: null };
    assert.equal(evaluateCompletion("resource", rule, ev({ tickedAt: t(1) })).complete, false);
    assert.equal(evaluateCompletion("resource", rule, ev({ viewedAt: t(3) })).at?.getTime(), t(3).getTime());
  });

  it("graded: a released grade, with the time of the first one", () => {
    const rule = { condition: "graded" as const, minPercent: null };
    const r = evaluateCompletion("assignment", rule, ev({ submittedAt: t(1) }));
    assert.equal(r.complete, false);
    assert.equal(r.reason, "Needs a grade");
    assert.equal(evaluateCompletion("quiz", rule, ev({ grades: [{ at: t(4), percent: 10 }, { at: t(5), percent: 90 }] })).at?.getTime(), t(4).getTime());
  });

  it("min_grade: current grade at or above the minimum; reason names the minimum", () => {
    const rule = { condition: "min_grade" as const, minPercent: 60 };
    assert.equal(evaluateCompletion("quiz", rule, NO_EVIDENCE).reason, "Needs a grade of at least 60%");
    assert.equal(evaluateCompletion("quiz", rule, ev({ grades: [{ at: t(1), percent: 59.5 }] })).complete, false);
    // Float noise from points (e.g. 3/5 = 60.0000001 or 59.99999999) counts as 60.
    assert.equal(evaluateCompletion("quiz", rule, ev({ grades: [{ at: t(1), percent: 59.999999999999 }] })).complete, true);
  });

  it("min_grade: completion time is the start of the latest run at or above the minimum", () => {
    const rule = { condition: "min_grade" as const, minPercent: 60 };
    const grades = [
      { at: t(1), percent: 70 },
      { at: t(2), percent: 40 }, // e.g. "last attempt" counts and it was worse
      { at: t(3), percent: 65 },
      { at: t(4), percent: 80 },
    ];
    assert.equal(evaluateCompletion("quiz", rule, ev({ grades })).at?.getTime(), t(3).getTime());
    // The current value below the minimum: not complete, even though it was once met.
    assert.equal(evaluateCompletion("quiz", rule, ev({ grades: grades.slice(0, 2) })).complete, false);
  });
});

describe("restrict access", () => {
  const titles: Record<string, string> = { lab1: "Lab 1", quiz1: "Quiz 1" };
  const ctx = (patch: Partial<AccessContext> = {}): AccessContext => ({
    now: t(10).getTime(),
    complete: () => false,
    gradePercent: () => null,
    title: (id) => titles[id] ?? id,
    formatDate: (d) => d.toISOString().slice(0, 10),
    ...patch,
  });
  const rule = (conditions: AccessRule["conditions"], combine: AccessRule["combine"] = "all"): AccessRule => ({ combine, display: "greyed", conditions });

  it("no conditions = open", () => {
    assert.deepEqual(evaluateAccess(rule([]), ctx()), { open: true, reason: null });
  });

  it("completion of another activity, with the reason students see", () => {
    const r = rule([{ kind: "completion", itemId: "lab1" }]);
    assert.deepEqual(evaluateAccess(r, ctx()), { open: false, reason: "Available after you complete Lab 1" });
    assert.equal(evaluateAccess(r, ctx({ complete: (id) => id === "lab1" })).open, true);
  });

  it("dates: from (inclusive) and until (exclusive); a passed until date says it closed", () => {
    assert.equal(evaluateAccess(rule([{ kind: "from_date", at: t(10) }]), ctx()).open, true);
    assert.equal(evaluateAccess(rule([{ kind: "from_date", at: t(11) }]), ctx()).reason, `Available from ${t(11).toISOString().slice(0, 10)}`);
    assert.equal(evaluateAccess(rule([{ kind: "until_date", at: t(10) }]), ctx()).open, false);
    assert.match(evaluateAccess(rule([{ kind: "until_date", at: t(9) }]), ctx()).reason ?? "", /^No longer available/);
  });

  it("grade conditions use the released grade given by the caller", () => {
    const r = rule([{ kind: "grade", itemId: "quiz1", minPercent: 50 }]);
    assert.equal(evaluateAccess(r, ctx({ gradePercent: () => null })).reason, "Available after you get at least 50% in Quiz 1");
    assert.equal(evaluateAccess(r, ctx({ gradePercent: () => 49 })).open, false);
    assert.equal(evaluateAccess(r, ctx({ gradePercent: () => 50 })).open, true);
  });

  it("all of / any of", () => {
    const conds: AccessRule["conditions"] = [
      { kind: "completion", itemId: "lab1" },
      { kind: "from_date", at: t(20) },
    ];
    const lab1Done = ctx({ complete: (id) => id === "lab1" });
    assert.equal(evaluateAccess(rule(conds, "all"), lab1Done).open, false);
    assert.equal(evaluateAccess(rule(conds, "any"), lab1Done).open, true);
    assert.equal(evaluateAccess(rule(conds, "any"), ctx()).reason, `Available after you complete Lab 1, or from ${t(20).toISOString().slice(0, 10)}`);
    assert.equal(evaluateAccess(rule(conds, "all"), ctx()).reason, `Available after you complete Lab 1 and from ${t(20).toISOString().slice(0, 10)}`);
  });
});

describe("cycles", () => {
  it("finds A needs B, B needs A", () => {
    assert.deepEqual(findCycle([["a", "b"], ["b", "a"]]), ["a", "b", "a"]);
  });
  it("finds a section loop (section needs an activity inside it)", () => {
    // activity -> its section; section restricted on the activity
    assert.ok(findCycle([["lab1", "week2"], ["week2", "lab1"]]));
  });
  it("accepts a DAG", () => {
    assert.equal(findCycle([["a", "b"], ["b", "c"], ["a", "c"], ["d", "c"]]), null);
  });
  it("finds a self-loop", () => {
    assert.deepEqual(findCycle([["a", "a"]]), ["a", "a"]);
  });
});

describe("course completion", () => {
  const now = t(100).getTime();
  it("not configured = never complete", () => {
    const r = courseCompletionState([], null, 95, now);
    assert.equal(r.configured, false);
    assert.equal(r.complete, false);
  });
  it("all required activities: completed at the latest of their times", () => {
    const r = courseCompletionState(
      [
        { id: "a", title: "A", complete: true, at: t(5) },
        { id: "b", title: "B", complete: true, at: t(7) },
      ],
      null,
      null,
      now,
    );
    assert.equal(r.complete, true);
    assert.equal(r.at?.getTime(), t(7).getTime());
  });
  it("a missing activity or a low total blocks completion", () => {
    assert.equal(courseCompletionState([{ id: "a", title: "A", complete: false, at: null }], null, null, now).complete, false);
    assert.equal(courseCompletionState([], 50, 49.4, now).complete, false);
    assert.equal(courseCompletionState([], 50, null, now).complete, false);
    const r = courseCompletionState([], 50, 50, now);
    assert.equal(r.complete, true);
    assert.equal(r.at?.getTime(), now);
  });
});
