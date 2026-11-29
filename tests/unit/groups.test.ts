/**
 * Unit tests for the 4.8 group helpers (pure functions in src/lib/groups.ts) and the
 * group conditions of restrict access (src/lib/completion.ts). Run: npm run test:unit
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeRestriction, evaluateAccess, type AccessContext, type AccessRule } from "../../src/lib/completion";
import { groupCount, numberedNames, shuffle, splitRandomly, uniqueName } from "../../src/lib/groups";

/** Deterministic pseudo-random numbers in [0, 1). */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i + 1}`);

describe("splitting students into groups", () => {
  it("keeps every student exactly once", () => {
    const out = shuffle(ids(12), seeded(1));
    assert.deepEqual([...out].sort(), [...ids(12)].sort());
    const groups = splitRandomly(ids(12), { by: "count", groups: 5 }, seeded(2));
    assert.deepEqual(groups.flat().sort(), [...ids(12)].sort());
  });

  it("makes exactly N groups whose sizes differ by at most one", () => {
    const sizes = splitRandomly(ids(10), { by: "count", groups: 3 }, seeded(3)).map((g) => g.length).sort();
    assert.deepEqual(sizes, [3, 3, 4]);
  });

  it("never makes empty groups when there are fewer students than groups", () => {
    const groups = splitRandomly(ids(2), { by: "count", groups: 5 }, seeded(4));
    assert.equal(groups.length, 2);
    assert.ok(groups.every((g) => g.length === 1));
  });

  it("groups of size N: as few groups as possible, none larger than N", () => {
    assert.equal(groupCount(10, { by: "size", size: 4 }), 3);
    const sizes = splitRandomly(ids(10), { by: "size", size: 4 }, seeded(5)).map((g) => g.length).sort();
    assert.deepEqual(sizes, [3, 3, 4]);
    assert.equal(groupCount(12, { by: "size", size: 3 }), 4);
    assert.equal(groupCount(0, { by: "size", size: 3 }), 0);
  });
});

describe("group names", () => {
  it("numbers names and skips ones already taken (case-insensitive)", () => {
    assert.deepEqual(numberedNames("Group", 3, ["group 2"]), ["Group 1", "Group 3", "Group 4"]);
  });
  it("makes a unique name of at most 80 characters", () => {
    assert.equal(uniqueName("Section A", []), "Section A");
    assert.equal(uniqueName("Section A", ["section a"]), "Section A (2)");
    const long = "x".repeat(100);
    assert.equal(uniqueName(long, []).length, 80);
    assert.ok(uniqueName(long, ["x".repeat(80)]).endsWith(" (2)"));
  });
});

describe("restrict access: group conditions", () => {
  const ctx = (groups: string[] = [], sets: string[] = []): AccessContext => ({
    now: 0,
    complete: () => false,
    gradePercent: () => null,
    title: (id) => id,
    formatDate: (d) => d.toISOString(),
    inGroup: (id) => groups.includes(id),
    inGroupSet: (id) => sets.includes(id),
  });
  const rule = (conditions: AccessRule["conditions"], combine: "all" | "any" = "all"): AccessRule => ({ combine, display: "greyed", conditions });

  it("opens for members of the group only", () => {
    const r = rule([{ kind: "group", groupId: "g1", name: "Lab team 1" }]);
    assert.equal(evaluateAccess(r, ctx(["g1"])).open, true);
    assert.deepEqual(evaluateAccess(r, ctx(["g2"])), { open: false, reason: "Available to members of Lab team 1" });
  });

  it("opens for members of any group in the set", () => {
    const r = rule([{ kind: "group_set", groupSetId: "set1", name: "Lab teams" }]);
    assert.equal(evaluateAccess(r, ctx([], ["set1"])).open, true);
    assert.equal(evaluateAccess(r, ctx()).reason, "Available to members of a group in Lab teams");
  });

  it("fails closed when membership isn't known", () => {
    const r = rule([{ kind: "group", groupId: "g1", name: "Lab team 1" }]);
    const noGroups: AccessContext = { now: 0, complete: () => false, gradePercent: () => null, title: (id) => id, formatDate: (d) => d.toISOString() };
    assert.equal(evaluateAccess(r, noGroups).open, false);
  });

  it("describes group conditions for staff", () => {
    const r = rule([{ kind: "group", groupId: "g1", name: "Lab team 1" }, { kind: "group_set", groupSetId: "s", name: "Lab teams" }], "any");
    assert.equal(describeRestriction(r, (id) => id, (d) => d.toISOString()), "Any of: member of Lab team 1; member of a group in Lab teams");
  });
});
