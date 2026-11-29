/**
 * Activity completion, restrict access and course completion rules (4.7), as pure
 * functions so they are easy to unit-test (tests/unit/completion.test.ts). The database
 * layer that loads rules and evidence is src/lib/data/availability.ts.
 *
 * Defaults reproduce the pre-4.7 behaviour exactly: materials and live classes complete by
 * a manual tick, assignments and quizzes on submission, and nothing is restricted.
 */

export type ActivityKind = "resource" | "assignment" | "quiz" | "live";
export type CompletionCondition = "manual" | "viewed" | "submitted" | "graded" | "min_grade";
export type CompletionRule = { condition: CompletionCondition; minPercent: number | null };

export const ACTIVITY_LABEL: Record<ActivityKind, string> = { resource: "Material", assignment: "Assignment", quiz: "Quiz", live: "Live class" };

/** Conditions each kind of activity may use (the database enforces the same, 0008). */
export const CONDITIONS_FOR: Record<ActivityKind, readonly CompletionCondition[]> = {
  resource: ["manual", "viewed"],
  live: ["manual", "viewed"],
  assignment: ["submitted", "graded", "min_grade"],
  quiz: ["submitted", "graded", "min_grade"],
};

export function defaultRule(kind: ActivityKind): CompletionRule {
  return { condition: kind === "resource" || kind === "live" ? "manual" : "submitted", minPercent: null };
}

export function isDefaultRule(kind: ActivityKind, rule: CompletionRule) {
  const d = defaultRule(kind);
  return rule.condition === d.condition && rule.minPercent == null;
}

/** What the condition asks for, in a few words (staff lists and student hints). */
export function ruleLabel(kind: ActivityKind, rule: CompletionRule): string {
  switch (rule.condition) {
    case "manual":
      return "Student marks it as done";
    case "viewed":
      return kind === "live" ? "Joined through eduWave" : "Opened";
    case "submitted":
      return kind === "quiz" ? "An attempt is finished" : "Submitted";
    case "graded":
      return "Grade received (released)";
    case "min_grade":
      return `Grade of at least ${rule.minPercent}% (released)`;
  }
}

/** A released grade as it changed over time (oldest first; the last one is current). */
export type GradeStep = { at: Date; percent: number };

/** Recorded evidence for one student and one activity. */
export type CompletionEvidence = {
  tickedAt: Date | null;
  viewedAt: Date | null;
  submittedAt: Date | null;
  /** Released grades only (overrides included); empty when there is none. */
  grades: GradeStep[];
};

export const NO_EVIDENCE: CompletionEvidence = { tickedAt: null, viewedAt: null, submittedAt: null, grades: [] };

/** `at` is when the evidence that satisfies the condition was recorded. */
export type CompletionState = { complete: boolean; at: Date | null; reason: string | null };

const done = (at: Date): CompletionState => ({ complete: true, at, reason: null });
const todo = (reason: string): CompletionState => ({ complete: false, at: null, reason });
// Percentages are computed from points; tolerate float noise (59.999999 counts as 60).
const atLeast = (percent: number, min: number) => percent + 1e-9 >= min;

export function evaluateCompletion(kind: ActivityKind, rule: CompletionRule, ev: CompletionEvidence): CompletionState {
  switch (rule.condition) {
    case "manual":
      return ev.tickedAt ? done(ev.tickedAt) : todo("Mark it as done when you've finished");
    case "viewed":
      return ev.viewedAt ? done(ev.viewedAt) : todo(kind === "live" ? "Join it from here to complete it" : "Open it from here to complete it");
    case "submitted":
      return ev.submittedAt ? done(ev.submittedAt) : todo(kind === "quiz" ? "Finish an attempt to complete it" : "Submit it to complete it");
    case "graded":
      return ev.grades.length ? done(ev.grades[0].at) : todo("Needs a grade");
    case "min_grade": {
      const min = rule.minPercent ?? 0;
      const current = ev.grades.at(-1);
      if (!current || !atLeast(current.percent, min)) return todo(`Needs a grade of at least ${min}%`);
      // Complete since the start of the latest run of values at or above the minimum.
      let i = ev.grades.length - 1;
      while (i > 0 && atLeast(ev.grades[i - 1].percent, min)) i--;
      return done(ev.grades[i].at);
    }
  }
}

/* ================================ restrict access ================================ */

export type AccessCondition =
  | { kind: "from_date"; at: Date }
  | { kind: "until_date"; at: Date }
  | { kind: "completion"; itemId: string }
  | { kind: "grade"; itemId: string; minPercent: number }
  // 4.8: member of one group / of any group in a set (the name is shown in reasons).
  | { kind: "group"; groupId: string; name: string }
  | { kind: "group_set"; groupSetId: string; name: string };
export type AccessRule = { combine: "all" | "any"; display: "greyed" | "hidden"; conditions: AccessCondition[] };
export type AccessResult = { open: boolean; reason: string | null };

export type AccessContext = {
  now: number;
  /** Has the student completed this activity? */
  complete: (itemId: string) => boolean;
  /** The student's current released grade in this activity, as a percentage. */
  gradePercent: (itemId: string) => number | null;
  /** The title to show for an activity (callers hide titles of activities hidden from the student). */
  title: (itemId: string) => string;
  formatDate: (d: Date) => string;
  /** Is the student a member of this group / of a group in this set? (missing = no: fails closed) */
  inGroup?: (groupId: string) => boolean;
  inGroupSet?: (groupSetId: string) => boolean;
};

export function conditionMet(c: AccessCondition, ctx: AccessContext): boolean {
  switch (c.kind) {
    case "from_date":
      return ctx.now >= c.at.getTime();
    case "until_date":
      return ctx.now < c.at.getTime();
    case "completion":
      return ctx.complete(c.itemId);
    case "grade": {
      const p = ctx.gradePercent(c.itemId);
      return p != null && atLeast(p, c.minPercent);
    }
    case "group":
      return ctx.inGroup?.(c.groupId) ?? false;
    case "group_set":
      return ctx.inGroupSet?.(c.groupSetId) ?? false;
  }
}

/** "from 3 Dec 2026", "after you complete Lab 1", ... (the part after "Available "). */
function requirementText(c: AccessCondition, ctx: AccessContext): string {
  switch (c.kind) {
    case "from_date":
      return `from ${ctx.formatDate(c.at)}`;
    case "until_date":
      return `until ${ctx.formatDate(c.at)}`;
    case "completion":
      return `after you complete ${ctx.title(c.itemId)}`;
    case "grade":
      return `after you get at least ${c.minPercent}% in ${ctx.title(c.itemId)}`;
    case "group":
      return `to members of ${c.name}`;
    case "group_set":
      return `to members of a group in ${c.name}`;
  }
}

/**
 * Whether the student may use the target now and, if not, why ("Available after you
 * complete Lab 1"). No conditions = open.
 */
export function evaluateAccess(rule: AccessRule, ctx: AccessContext): AccessResult {
  if (rule.conditions.length === 0) return { open: true, reason: null };
  const unmet = rule.conditions.filter((c) => !conditionMet(c, ctx));
  if (rule.combine === "all" ? unmet.length === 0 : unmet.length < rule.conditions.length) return { open: true, reason: null };
  // An "until" date that has passed can never be met again.
  const closed = unmet.filter((c) => c.kind === "until_date");
  const pending = unmet.filter((c) => c.kind !== "until_date");
  if (rule.combine === "all" ? closed.length > 0 : pending.length === 0) {
    const last = closed.map((c) => c.at).sort((a, b) => b.getTime() - a.getTime())[0];
    return { open: false, reason: last ? `No longer available (closed ${ctx.formatDate(last)})` : "Not available" };
  }
  return { open: false, reason: `Available ${pending.map((c) => requirementText(c, ctx)).join(rule.combine === "all" ? " and " : ", or ")}` };
}

/** Staff summary of a restriction ("All of: from 3 Dec 2026; after completing Lab 1"). */
export function describeRestriction(rule: AccessRule, title: (id: string) => string, formatDate: (d: Date) => string): string {
  const parts = rule.conditions.map((c) => {
    switch (c.kind) {
      case "from_date":
        return `from ${formatDate(c.at)}`;
      case "until_date":
        return `until ${formatDate(c.at)}`;
      case "completion":
        return `after completing ${title(c.itemId)}`;
      case "grade":
        return `at least ${c.minPercent}% in ${title(c.itemId)}`;
      case "group":
        return `member of ${c.name}`;
      case "group_set":
        return `member of a group in ${c.name}`;
    }
  });
  if (parts.length === 0) return "No conditions";
  const prefix = parts.length === 1 ? "" : rule.combine === "all" ? "All of: " : "Any of: ";
  return `${prefix}${parts.join("; ")}${rule.display === "hidden" ? " (hidden until then)" : ""}`;
}

/**
 * A cycle in a dependency graph ("src needs dst"), as the list of nodes on it, or null.
 * Used to explain a refused save; the database refuses cycles as well (0008).
 */
export function findCycle(edges: readonly (readonly [string, string])[]): string[] | null {
  const next = new Map<string, string[]>();
  for (const [a, b] of edges) next.set(a, [...(next.get(a) ?? []), b]);
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (n: string): string[] | null => {
    if (state.get(n) === "done") return null;
    if (state.get(n) === "visiting") return [...stack.slice(stack.indexOf(n)), n];
    state.set(n, "visiting");
    stack.push(n);
    for (const m of next.get(n) ?? []) {
      const found = visit(m);
      if (found) return found;
    }
    stack.pop();
    state.set(n, "done");
    return null;
  };
  for (const n of next.keys()) {
    const found = visit(n);
    if (found) return found;
  }
  return null;
}

/* ================================ course completion ================================ */

export type RequiredActivity = { id: string; title: string; complete: boolean; at: Date | null };

/**
 * Whether a student meets the course's completion criteria. Not configured (no required
 * activity and no minimum total) = never complete. The completion time is the latest time
 * among the required activities; with a minimum total it is `now` (the time the server
 * found the total met: totals have no recorded time of their own).
 */
export function courseCompletionState(required: readonly RequiredActivity[], minTotalPercent: number | null, totalPercent: number | null, now: number) {
  const configured = required.length > 0 || minTotalPercent != null;
  const missing = required.filter((r) => !r.complete);
  const totalMet = minTotalPercent == null || (totalPercent != null && atLeast(totalPercent, minTotalPercent));
  const complete = configured && missing.length === 0 && totalMet;
  let at: Date | null = null;
  if (complete) {
    const times = required.map((r) => r.at?.getTime() ?? now);
    at = new Date(minTotalPercent != null || times.length === 0 ? now : Math.max(...times));
  }
  return { configured, complete, at, missing, totalMet };
}
