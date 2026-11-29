/**
 * Unit tests for the 4.9 rubric / marking guide / workflow rules (pure functions in
 * src/lib/marking.ts). Run: npm run test:unit
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allowedMoves,
  draftProblem,
  evaluateMarks,
  gradeVisibleToStudent,
  moveProblem,
  scaledGrade,
  schemeMax,
  type MarkingScheme,
} from "../../src/lib/marking";

const rubric: MarkingScheme = {
  id: "s1",
  kind: "rubric",
  version: 1,
  criteria: [
    { id: "c1", title: "Correctness", description: null, maxScore: null, levels: [{ id: "l10", description: "No", points: 0 }, { id: "l11", description: "Yes", points: 6 }] },
    { id: "c2", title: "Reasoning", description: null, maxScore: null, levels: [{ id: "l20", description: "No", points: 0 }, { id: "l21", description: "Some", points: 2 }, { id: "l22", description: "All", points: 4 }] },
    { id: "c3", title: "Presentation", description: null, maxScore: null, levels: [{ id: "l30", description: "No", points: 0 }, { id: "l31", description: "Yes", points: 2 }] },
  ],
};
const guide: MarkingScheme = {
  id: "g1",
  kind: "guide",
  version: 1,
  criteria: [
    { id: "d1", title: "Design", description: null, maxScore: 5, levels: [] },
    { id: "d2", title: "Tests", description: null, maxScore: 5, levels: [] },
  ],
};

describe("scheme maximum and scaling", () => {
  it("adds each criterion's best level (rubric) or maximum (guide)", () => {
    assert.equal(schemeMax(rubric), 12);
    assert.equal(schemeMax(guide), 10);
  });
  it("keeps the sum when the maxima match", () => {
    assert.equal(scaledGrade(7, 10, 10), 7);
  });
  it("scales proportionally, rounding to the nearest whole point with halves up", () => {
    assert.equal(scaledGrade(9, 12, 20), 15);
    assert.equal(scaledGrade(7, 12, 20), 12); // 11.67
    assert.equal(scaledGrade(3, 12, 10), 3); // 2.5 rounds up
    assert.equal(scaledGrade(1, 8, 20), 3); // 2.5 rounds up
    assert.equal(scaledGrade(12, 12, 20), 20);
    assert.equal(scaledGrade(0, 12, 20), 0);
  });
});

describe("evaluating marks", () => {
  it("computes the scaled grade from chosen levels", () => {
    const r = evaluateMarks(rubric, { c1: { levelId: "l11" }, c2: { levelId: "l21" }, c3: { levelId: "l31", comment: " tidy " } }, 20);
    assert.ok("grade" in r);
    assert.equal(r.sum, 10);
    assert.equal(r.grade, 17); // 16.67
    assert.equal(r.results[2].comment, "tidy");
  });
  it("refuses a level of another criterion (crafted call)", () => {
    const r = evaluateMarks(rubric, { c1: { levelId: "l22" }, c2: { levelId: "l21" }, c3: { levelId: "l31" } }, 20);
    assert.ok("error" in r);
  });
  it("refuses a criterion that isn't in the scheme", () => {
    const r = evaluateMarks(rubric, { c1: { levelId: "l11" }, c2: { levelId: "l21" }, c3: { levelId: "l31" }, x9: { levelId: "l11" } }, 20);
    assert.ok("error" in r);
  });
  it("requires every criterion", () => {
    assert.ok("error" in evaluateMarks(rubric, { c1: { levelId: "l11" } }, 20));
  });
  it("checks guide scores: 0..max in half points", () => {
    assert.ok("grade" in evaluateMarks(guide, { d1: { score: 4.5 }, d2: { score: 5 } }, 10));
    assert.ok("error" in evaluateMarks(guide, { d1: { score: 6 }, d2: { score: 5 } }, 10));
    assert.ok("error" in evaluateMarks(guide, { d1: { score: -1 }, d2: { score: 5 } }, 10));
    assert.ok("error" in evaluateMarks(guide, { d1: { score: 2.3 }, d2: { score: 5 } }, 10));
    assert.ok("error" in evaluateMarks(guide, { d1: { score: null }, d2: { score: 5 } }, 10));
  });
});

describe("scheme drafts", () => {
  it("needs criteria, titles, two levels and a positive maximum", () => {
    assert.ok(draftProblem({ kind: "rubric", criteria: [] }));
    assert.ok(draftProblem({ kind: "rubric", criteria: [{ title: "", levels: [{ description: "a", points: 0 }, { description: "b", points: 1 }] }] }));
    assert.ok(draftProblem({ kind: "rubric", criteria: [{ title: "A", levels: [{ description: "a", points: 1 }] }] }));
    assert.ok(draftProblem({ kind: "rubric", criteria: [{ title: "A", levels: [{ description: "a", points: 0 }, { description: "b", points: 0 }] }] }));
    assert.ok(draftProblem({ kind: "guide", criteria: [{ title: "A", maxScore: 0 }] }));
    assert.equal(draftProblem({ kind: "guide", criteria: [{ title: "A", maxScore: 2.5 }] }), null);
    assert.equal(draftProblem({ kind: "rubric", criteria: [{ title: "A", levels: [{ description: "a", points: 0 }, { description: "b", points: 1.5 }] }] }), null);
  });
});

describe("workflow moves and visibility", () => {
  it("lets graders move up to ready for release, and only course managers release", () => {
    assert.equal(moveProblem("not_marked", "in_marking", { graded: false, canRelease: false }), null);
    assert.ok(moveProblem("in_review", "ready_for_release", { graded: false, canRelease: true }));
    assert.equal(moveProblem("in_review", "ready_for_release", { graded: true, canRelease: false }), null);
    assert.ok(moveProblem("ready_for_release", "released", { graded: true, canRelease: false }));
    assert.equal(moveProblem("ready_for_release", "released", { graded: true, canRelease: true }), null);
    assert.ok(moveProblem("in_review", "released", { graded: true, canRelease: true }));
    assert.ok(moveProblem("released", "in_review", { graded: true, canRelease: true }));
    assert.deepEqual(allowedMoves("in_marking", { graded: false, canRelease: true }), ["not_marked", "in_review"]);
  });
  it("shows grades only when the item is released and (no workflow or the submission is released)", () => {
    assert.equal(gradeVisibleToStudent({ gradesReleased: true, markingWorkflow: false }, { markingState: "not_marked" }), true);
    assert.equal(gradeVisibleToStudent({ gradesReleased: false, markingWorkflow: false }, { markingState: "released" }), false);
    assert.equal(gradeVisibleToStudent({ gradesReleased: true, markingWorkflow: true }, { markingState: "ready_for_release" }), false);
    assert.equal(gradeVisibleToStudent({ gradesReleased: true, markingWorkflow: true }, { markingState: "released" }), true);
    assert.equal(gradeVisibleToStudent({ gradesReleased: false, markingWorkflow: true }, { markingState: "released" }), false);
    assert.equal(gradeVisibleToStudent({ gradesReleased: true, markingWorkflow: true }, null), false);
  });
});
