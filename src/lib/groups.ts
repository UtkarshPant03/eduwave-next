/**
 * Groups (4.8): pure helpers for generating groups, unit-tested in tests/unit/groups.test.ts.
 * The database layer is src/lib/data/groups.ts; the actions are src/app/actions/groups.ts.
 */

/** Longest group or set name (the database checks the same: 1–80 characters). */
export const GROUP_NAME_MAX = 80;
/** Most groups one "generate" call may create (keeps a typo like 500 from flooding a set). */
export const MAX_GENERATED_GROUPS = 200;

/** Fisher–Yates shuffle into a new array. `random` returns [0, 1) (injectable for tests). */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export type SplitMode = { by: "count"; groups: number } | { by: "size"; size: number };

/** How many groups a split makes for `n` students (0 students: none). */
export function groupCount(n: number, mode: SplitMode): number {
  if (n <= 0) return 0;
  if (mode.by === "count") return Math.max(1, Math.min(mode.groups, n));
  return Math.ceil(n / Math.max(1, mode.size));
}

/**
 * Splits students randomly into groups whose sizes differ by at most one.
 * - `count`: exactly N groups (fewer when there are fewer students than N: no empty groups).
 * - `size`: groups of at most N (as few groups as that allows, so 10 by 4 gives 4, 3, 3).
 */
export function splitRandomly<T>(items: readonly T[], mode: SplitMode, random: () => number = Math.random): T[][] {
  const k = groupCount(items.length, mode);
  const groups: T[][] = Array.from({ length: k }, () => []);
  shuffle(items, random).forEach((item, i) => groups[i % k].push(item));
  return groups;
}

/** `count` names "<prefix> 1", "<prefix> 2", ... skipping names already taken. */
export function numberedNames(prefix: string, count: number, taken: Iterable<string> = []): string[] {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  const out: string[] = [];
  for (let i = 1; out.length < count; i++) {
    const name = `${prefix} ${i}`;
    if (!used.has(name.toLowerCase())) out.push(name);
  }
  return out;
}

/** A name for a group made from a class section ("B.Tech CSE 2024 · A"), unique within `taken`. */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  const clipped = base.slice(0, GROUP_NAME_MAX);
  if (!used.has(clipped.toLowerCase())) return clipped;
  for (let i = 2; ; i++) {
    const suffix = ` (${i})`;
    const name = `${base.slice(0, GROUP_NAME_MAX - suffix.length)}${suffix}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}
