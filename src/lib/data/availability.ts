/**
 * Activity completion and restrict access (4.7): loads a course's rules and the recorded
 * evidence (ticks, views, submissions, released grades) and evaluates them with the pure
 * rules in src/lib/completion.ts.
 *
 * Everything here is for STUDENTS. Staff always bypass restrictions, so staff pages never
 * call the access functions. Every student-facing path that can reach an activity (course
 * page, activity pages, file downloads, Server Actions, calendar, dashboard, gradebook,
 * notifications) asks this module first. Without rules (the default after the upgrade) the
 * fast paths return "open" with one small query.
 */
import "server-only";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import {
  defaultRule,
  evaluateAccess,
  evaluateCompletion,
  NO_EVIDENCE,
  type AccessCondition,
  type AccessRule,
  type ActivityKind,
  type CompletionEvidence,
  type CompletionRule,
  type CompletionState,
  type GradeStep,
} from "@/lib/completion";
import { formatDateTime } from "@/lib/format";
import { gradedResult, type GradingMethod } from "@/lib/questions";
import { GRACE_MS, quizPossible } from "@/lib/quiz-engine";
import { reviewView } from "@/lib/quiz-review";
import { quizClosesForAll } from "./overrides";

const { resources, assignments, quizzes, liveSessions, sections } = schema;

export type CourseActivity = {
  id: string;
  kind: ActivityKind;
  title: string;
  sectionId: string | null;
  /** Points possible (assignments and quizzes). */
  possible: number;
  released: boolean;
  gradingMethod: GradingMethod | null;
  /** Assignments (4.9): the marking workflow is on, so each submission is released on its own. */
  workflow?: boolean;
  /** Resources (4.10): a label is shown in the outline but never completes or counts for progress. */
  label?: boolean;
};

export type AccessState = { open: boolean; hidden: boolean; reason: string | null };
export type ItemState = { rule: CompletionRule; completion: CompletionState; access: AccessState };
export type StudentCourseState = {
  activities: CourseActivity[];
  items: Map<string, ItemState>;
  sections: Map<string, AccessState>;
};

const OPEN: AccessState = { open: true, hidden: false, reason: null };

/** Every activity of a course (the four kinds), oldest first within each kind. */
export async function courseActivities(courseId: string): Promise<CourseActivity[]> {
  const [res, asg, qz, live] = await Promise.all([
    db.select({ id: resources.id, title: resources.title, sectionId: resources.sectionId, resourceKind: resources.kind }).from(resources).where(eq(resources.courseId, courseId)).orderBy(asc(resources.createdAt)),
    db
      .select({ id: assignments.id, title: assignments.title, sectionId: assignments.sectionId, maxPoints: assignments.maxPoints, released: assignments.gradesReleased, workflow: assignments.markingWorkflow })
      .from(assignments)
      .where(eq(assignments.courseId, courseId))
      .orderBy(asc(assignments.dueAt)),
    db
      .select({
        id: quizzes.id,
        title: quizzes.title,
        sectionId: quizzes.sectionId,
        released: quizzes.gradesReleased,
        gradingMethod: quizzes.gradingMethod,
        deadline: quizzes.deadline,
        reviewImmediate: quizzes.reviewImmediate,
        reviewAfterClose: quizzes.reviewAfterClose,
      })
      .from(quizzes)
      .where(eq(quizzes.courseId, courseId))
      .orderBy(asc(quizzes.deadline)),
    db.select({ id: liveSessions.id, title: liveSessions.title, sectionId: liveSessions.sectionId }).from(liveSessions).where(eq(liveSessions.courseId, courseId)).orderBy(asc(liveSessions.startsAt)),
  ]);
  const [possible, closes] = await Promise.all([quizPossible(qz.map((q) => q.id)), quizClosesForAll(qz)]);
  // 4.10: a quiz score counts for grade conditions only once the review options show it to students.
  const now = Date.now();
  const scoreShown = (q: (typeof qz)[number]) =>
    reviewView({ reviewImmediate: q.reviewImmediate, reviewAfterClose: q.reviewAfterClose, gradesReleased: q.released }, closes.get(q.id) ?? q.deadline, now, GRACE_MS).allowed.has("score");
  return [
    ...res.map(({ resourceKind, ...r }) => ({ ...r, kind: "resource" as const, possible: 0, released: true, gradingMethod: null, label: resourceKind === "label" })),
    ...asg.map((a) => ({ id: a.id, title: a.title, sectionId: a.sectionId, kind: "assignment" as const, possible: a.maxPoints, released: a.released, gradingMethod: null, workflow: a.workflow })),
    ...qz.map((q) => ({ id: q.id, title: q.title, sectionId: q.sectionId, kind: "quiz" as const, possible: possible.get(q.id) ?? 0, released: q.released && scoreShown(q), gradingMethod: q.gradingMethod })),
    ...live.map((l) => ({ ...l, kind: "live" as const, possible: 0, released: true, gradingMethod: null })),
  ];
}

/** Completion rules that differ from the default, by activity id. */
export async function completionRules(courseId: string): Promise<Map<string, CompletionRule>> {
  const rows = await db
    .select({ itemId: schema.activityCompletionRules.itemId, condition: schema.activityCompletionRules.condition, minPercent: schema.activityCompletionRules.minPercent })
    .from(schema.activityCompletionRules)
    .where(eq(schema.activityCompletionRules.courseId, courseId));
  return new Map(rows.map((r) => [r.itemId, { condition: r.condition, minPercent: r.minPercent }]));
}

export type StoredRestriction = AccessRule & { id: string; targetId: string; targetKind: "section" | ActivityKind };

/** Restrictions of a course, by target id (activity or section). */
export async function accessRules(courseId: string): Promise<Map<string, StoredRestriction>> {
  const r = schema.accessRestrictions;
  const c = schema.accessConditions;
  const [rows, conds, groups, sets] = await Promise.all([
    db.select().from(r).where(eq(r.courseId, courseId)),
    db.select().from(c).where(eq(c.courseId, courseId)).orderBy(asc(c.position)),
    // Names for group conditions (4.8).
    db.select({ id: schema.courseGroups.id, name: schema.courseGroups.name }).from(schema.courseGroups).where(eq(schema.courseGroups.courseId, courseId)),
    db.select({ id: schema.groupSets.id, name: schema.groupSets.name }).from(schema.groupSets).where(eq(schema.groupSets.courseId, courseId)),
  ]);
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const setName = new Map(sets.map((g) => [g.id, g.name]));
  const byRestriction = new Map<string, AccessCondition[]>();
  for (const x of conds) {
    const cond: AccessCondition | null =
      x.kind === "from_date" || x.kind === "until_date"
        ? x.at
          ? { kind: x.kind, at: x.at }
          : null
        : x.kind === "completion"
          ? x.itemId
            ? { kind: "completion", itemId: x.itemId }
            : null
          : x.kind === "group"
            ? x.groupId
              ? { kind: "group", groupId: x.groupId, name: groupName.get(x.groupId) ?? "a group" }
              : null
            : x.kind === "group_set"
              ? x.groupSetId
                ? { kind: "group_set", groupSetId: x.groupSetId, name: setName.get(x.groupSetId) ?? "a group set" }
                : null
              : x.itemId && x.minPercent != null
                ? { kind: "grade", itemId: x.itemId, minPercent: x.minPercent }
                : null;
    if (cond) byRestriction.set(x.restrictionId, [...(byRestriction.get(x.restrictionId) ?? []), cond]);
  }
  return new Map(
    rows.map((x) => [x.targetId, { id: x.id, targetId: x.targetId, targetKind: x.targetKind, combine: x.combine, display: x.display, conditions: byRestriction.get(x.id) ?? [] }]),
  );
}

/** Recorded evidence per student per activity (released grades only, overrides included). */
async function loadEvidence(courseId: string, activities: CourseActivity[], studentIds: string[]) {
  const out = new Map<string, Map<string, CompletionEvidence>>(studentIds.map((id) => [id, new Map()]));
  if (studentIds.length === 0 || activities.length === 0) return out;
  const byId = new Map(activities.map((a) => [a.id, a]));
  const asgIds = activities.filter((a) => a.kind === "assignment").map((a) => a.id);
  const quizIds = activities.filter((a) => a.kind === "quiz").map((a) => a.id);
  const s = schema.submissions;
  const at = schema.attempts;
  const o = schema.gradeOverrides;
  const [ticks, views, subs, atts, overrides] = await Promise.all([
    db
      .select({ userId: schema.completions.userId, itemId: schema.completions.itemId, at: schema.completions.completedAt })
      .from(schema.completions)
      .where(and(eq(schema.completions.courseId, courseId), inArray(schema.completions.userId, studentIds))),
    db
      .select({ userId: schema.activityViews.userId, itemId: schema.activityViews.itemId, at: schema.activityViews.viewedAt })
      .from(schema.activityViews)
      .where(and(eq(schema.activityViews.courseId, courseId), inArray(schema.activityViews.userId, studentIds))),
    asgIds.length
      ? db
          .select({
            itemId: s.assignmentId,
            userId: s.studentId,
            grade: s.grade,
            gradedAt: s.gradedAt,
            state: s.markingState,
            // The first version is when the work was first handed in (resubmitting doesn't move it).
            // Group members (4.8): the group submission's first version.
            firstAt: sql<Date>`coalesce((select min(v.submitted_at) from submission_versions v where v.submission_id = ${s.id} or (${s.groupSubmissionId} is not null and v.group_submission_id = ${s.groupSubmissionId})), ${s.submittedAt})`.mapWith(
              (v: string | Date) => new Date(v),
            ),
          })
          .from(s)
          .where(and(inArray(s.assignmentId, asgIds), inArray(s.studentId, studentIds)))
      : [],
    quizIds.length
      ? db
          .select({ itemId: at.quizId, userId: at.studentId, attemptNumber: at.attemptNumber, score: at.score, total: at.total, submittedAt: at.submittedAt })
          .from(at)
          .where(and(inArray(at.quizId, quizIds), inArray(at.studentId, studentIds), isNotNull(at.submittedAt)))
          .orderBy(asc(at.submittedAt))
      : [],
    asgIds.length || quizIds.length
      ? db
          .select({ assignmentId: o.assignmentId, quizId: o.quizId, userId: o.studentId, points: o.points, at: o.updatedAt })
          .from(o)
          .where(and(eq(o.courseId, courseId), inArray(o.studentId, studentIds), isNotNull(o.points), or(isNotNull(o.assignmentId), isNotNull(o.quizId))))
      : [],
  ]);

  const get = (userId: string, itemId: string) => {
    const m = out.get(userId);
    if (!m) return null;
    let e = m.get(itemId);
    if (!e) m.set(itemId, (e = { ...NO_EVIDENCE, grades: [] }));
    return e;
  };
  const pct = (points: number, possible: number) => (possible > 0 ? (points / possible) * 100 : 0);

  for (const t of ticks) {
    const kind = byId.get(t.itemId)?.kind;
    if (kind === "resource" || kind === "live") {
      const e = get(t.userId, t.itemId);
      if (e) e.tickedAt = t.at;
    }
  }
  for (const v of views) {
    const e = get(v.userId, v.itemId);
    if (e) e.viewedAt = v.at;
  }
  const unreleased = new Set<string>();
  for (const x of subs) {
    const item = byId.get(x.itemId);
    const e = get(x.userId, x.itemId);
    if (!item || !e) continue;
    e.submittedAt = x.firstAt;
    // 4.9: with the marking workflow on, an unreleased submission's grade (and override) doesn't count yet.
    if (item.workflow && x.state !== "released") {
      unreleased.add(`${x.itemId}:${x.userId}`);
      continue;
    }
    if (item.released && x.grade != null) e.grades = [{ at: x.gradedAt ?? x.firstAt, percent: pct(x.grade, item.possible) }];
  }
  // Quizzes: replay finished attempts in order, so the grading method's value is known at each step.
  const attemptsBy = new Map<string, typeof atts>();
  for (const x of atts) attemptsBy.set(`${x.itemId}:${x.userId}`, [...(attemptsBy.get(`${x.itemId}:${x.userId}`) ?? []), x]);
  for (const [key, list] of attemptsBy) {
    const [itemId, userId] = key.split(":");
    const item = byId.get(itemId);
    const e = get(userId, itemId);
    if (!item || !e) continue;
    e.submittedAt = list[0].submittedAt;
    if (!item.released) continue;
    const steps: GradeStep[] = [];
    for (let i = 1; i <= list.length; i++) {
      const r = gradedResult(list.slice(0, i).map((a) => ({ attemptNumber: a.attemptNumber, score: a.score ?? 0, total: a.total })), item.gradingMethod ?? "highest");
      if (r) steps.push({ at: list[i - 1].submittedAt!, percent: pct(r.score, item.possible || r.total) });
    }
    e.grades = steps;
  }
  // An override replaces the value the gradebook counts (released items only).
  for (const x of overrides) {
    const itemId = x.assignmentId ?? x.quizId;
    const item = itemId ? byId.get(itemId) : undefined;
    const e = itemId ? get(x.userId, itemId) : null;
    if (!item || !e || !item.released || x.points == null || unreleased.has(`${itemId}:${x.userId}`)) continue;
    e.grades = [{ at: x.at, percent: pct(x.points, item.possible) }];
  }
  return out;
}

/** Group memberships (4.8) of a student in a course: the groups and the sets they are in. */
export type Membership = { groups: Set<string>; sets: Set<string> };
const NO_MEMBERSHIP: Membership = { groups: new Set(), sets: new Set() };

async function loadMemberships(courseId: string, studentIds: string[]): Promise<Map<string, Membership>> {
  const out = new Map<string, Membership>();
  if (studentIds.length === 0) return out;
  const m = schema.groupMembers;
  const rows = await db
    .select({ userId: m.userId, groupId: m.groupId, groupSetId: m.groupSetId })
    .from(m)
    .where(and(eq(m.courseId, courseId), inArray(m.userId, studentIds)));
  for (const x of rows) {
    const e = out.get(x.userId) ?? { groups: new Set<string>(), sets: new Set<string>() };
    e.groups.add(x.groupId);
    e.sets.add(x.groupSetId);
    out.set(x.userId, e);
  }
  return out;
}

/** Evaluates completion and access of every activity and section for one student. */
function evaluateStudent(
  activities: CourseActivity[],
  sectionIds: string[],
  rules: Map<string, CompletionRule>,
  restrictions: Map<string, StoredRestriction>,
  evidence: Map<string, CompletionEvidence>,
  now: number,
  membership: Membership = NO_MEMBERSHIP,
): StudentCourseState {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const items = new Map<string, ItemState>();
  const completion = new Map<string, { rule: CompletionRule; state: CompletionState }>();
  for (const a of activities) {
    const rule = rules.get(a.id) ?? defaultRule(a.kind);
    completion.set(a.id, { rule, state: evaluateCompletion(a.kind, rule, evidence.get(a.id) ?? NO_EVIDENCE) });
  }
  const gradeOf = (id: string) => evidence.get(id)?.grades.at(-1)?.percent ?? null;

  const own = new Map<string, AccessState>();
  const visiting = new Set<string>();
  const ownAccess = (targetId: string): AccessState => {
    const rule = restrictions.get(targetId);
    if (!rule) return OPEN;
    const cached = own.get(targetId);
    if (cached) return cached;
    // A cycle (only possible if an activity was moved into a section later) fails closed.
    if (visiting.has(targetId)) return { open: false, hidden: false, reason: "Not available yet" };
    visiting.add(targetId);
    const result = evaluateAccess(rule, {
      now,
      complete: (id) => completion.get(id)?.state.complete ?? false,
      gradePercent: gradeOf,
      // Never name an activity the student can't see.
      title: (id) => {
        const a = byId.get(id);
        return a && !itemAccess(a).hidden ? a.title : "another activity";
      },
      formatDate: formatDateTime,
      inGroup: (id) => membership.groups.has(id),
      inGroupSet: (id) => membership.sets.has(id),
    });
    visiting.delete(targetId);
    const state = { open: result.open, hidden: !result.open && rule.display === "hidden", reason: result.reason };
    own.set(targetId, state);
    return state;
  };
  const itemAccess = (a: CourseActivity): AccessState => {
    const sec = a.sectionId ? ownAccess(a.sectionId) : OPEN;
    const mine = ownAccess(a.id);
    return {
      open: sec.open && mine.open,
      hidden: sec.hidden || mine.hidden,
      reason: !sec.open ? sec.reason : mine.reason,
    };
  };

  for (const a of activities) {
    const c = completion.get(a.id)!;
    items.set(a.id, { rule: c.rule, completion: c.state, access: restrictions.size ? itemAccess(a) : OPEN });
  }
  const secs = new Map(sectionIds.map((id) => [id, restrictions.size ? ownAccess(id) : OPEN]));
  return { activities, items, sections: secs };
}

/** Completion and access of everything in a course, for several students at once. */
export async function courseStates(courseId: string, studentIds: string[], now = Date.now()): Promise<Map<string, StudentCourseState>> {
  const [activities, rules, restrictions, secs] = await Promise.all([
    courseActivities(courseId),
    completionRules(courseId),
    accessRules(courseId),
    db.select({ id: sections.id }).from(sections).where(eq(sections.courseId, courseId)),
  ]);
  const [evidence, memberships] = await Promise.all([
    loadEvidence(courseId, activities, studentIds),
    // Only needed when a restriction names a group or a set (4.8).
    [...restrictions.values()].some((r) => r.conditions.some((c) => c.kind === "group" || c.kind === "group_set"))
      ? loadMemberships(courseId, studentIds)
      : new Map<string, Membership>(),
  ]);
  return new Map(
    studentIds.map((id) => [id, evaluateStudent(activities, secs.map((s) => s.id), rules, restrictions, evidence.get(id) ?? new Map(), now, memberships.get(id))]),
  );
}

export async function studentCourseState(courseId: string, studentId: string, now = Date.now()) {
  return (await courseStates(courseId, [studentId], now)).get(studentId)!;
}

/* ================================== fast paths ================================== */

/** Ids of the activities hidden from this student (empty without hidden restrictions). */
export async function hiddenItemIds(courseId: string, studentId: string): Promise<Set<string>> {
  const any = await db
    .select({ id: schema.accessRestrictions.id })
    .from(schema.accessRestrictions)
    .where(and(eq(schema.accessRestrictions.courseId, courseId), eq(schema.accessRestrictions.display, "hidden")))
    .limit(1);
  if (any.length === 0) return new Set();
  const state = await studentCourseState(courseId, studentId);
  return new Set([...state.items].filter(([, s]) => s.access.hidden).map(([id]) => id));
}

/**
 * Whether a student may use one activity now. Only the activity's own restriction and its
 * section's count, so without either the answer is "open" after one query.
 */
export async function studentItemAccess(courseId: string, studentId: string, item: { id: string; sectionId: string | null }): Promise<AccessState> {
  const targets = item.sectionId ? [item.id, item.sectionId] : [item.id];
  const rows = await db
    .select({ id: schema.accessRestrictions.id })
    .from(schema.accessRestrictions)
    .where(and(eq(schema.accessRestrictions.courseId, courseId), inArray(schema.accessRestrictions.targetId, targets)))
    .limit(1);
  if (rows.length === 0) return OPEN;
  const state = await studentCourseState(courseId, studentId);
  return state.items.get(item.id)?.access ?? { open: false, hidden: true, reason: null };
}

/** Looks up an activity of any kind (id, course, section, title). */
export async function findActivity(id: string): Promise<{ id: string; kind: ActivityKind; courseId: string; sectionId: string | null; title: string } | null> {
  const cols = (t: typeof resources | typeof assignments | typeof quizzes | typeof liveSessions) => ({ id: t.id, courseId: t.courseId, sectionId: t.sectionId, title: t.title });
  const [r, a, q, l] = await Promise.all([
    db.select(cols(resources)).from(resources).where(eq(resources.id, id)),
    db.select(cols(assignments)).from(assignments).where(eq(assignments.id, id)),
    db.select(cols(quizzes)).from(quizzes).where(eq(quizzes.id, id)),
    db.select(cols(liveSessions)).from(liveSessions).where(eq(liveSessions.id, id)),
  ]);
  if (r[0]) return { ...r[0], kind: "resource" };
  if (a[0]) return { ...a[0], kind: "assignment" };
  if (q[0]) return { ...q[0], kind: "quiz" };
  if (l[0]) return { ...l[0], kind: "live" };
  return null;
}

/**
 * Of these students, the ones who can SEE an activity (it isn't hidden from them). Used
 * to send notifications about an activity only to students who may know it exists.
 */
export async function studentsWhoSee(courseId: string, item: { id: string; sectionId: string | null }, studentIds: string[]): Promise<string[]> {
  if (studentIds.length === 0) return [];
  const targets = item.sectionId ? [item.id, item.sectionId] : [item.id];
  const rows = await db
    .select({ id: schema.accessRestrictions.id })
    .from(schema.accessRestrictions)
    .where(and(eq(schema.accessRestrictions.courseId, courseId), inArray(schema.accessRestrictions.targetId, targets), eq(schema.accessRestrictions.display, "hidden")))
    .limit(1);
  if (rows.length === 0) return studentIds;
  const states = await courseStates(courseId, studentIds);
  return studentIds.filter((id) => !(states.get(id)?.items.get(item.id)?.access.hidden ?? true));
}

/** Activities with a hidden restriction on themselves or their section (static: for course-wide messages). */
export async function itemsWithHiddenRestriction(courseId: string): Promise<Set<string>> {
  const rows = await db
    .select({ targetId: schema.accessRestrictions.targetId })
    .from(schema.accessRestrictions)
    .where(and(eq(schema.accessRestrictions.courseId, courseId), eq(schema.accessRestrictions.display, "hidden")));
  if (rows.length === 0) return new Set();
  const targets = new Set(rows.map((r) => r.targetId));
  const activities = await courseActivities(courseId);
  return new Set(activities.filter((a) => targets.has(a.id) || (a.sectionId != null && targets.has(a.sectionId))).map((a) => a.id));
}
