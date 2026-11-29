"use server";

/**
 * Completion conditions, restrict access and course completion (4.7). Staff with
 * `course.manage` only; every reference is checked to belong to the course here, and again
 * by the database (triggers in drizzle/0008_completion_access.sql), which also refuses cycles.
 */
import { refresh } from "next/cache";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireInstructor } from "@/lib/auth/dal";
import { CONDITIONS_FOR, findCycle, isDefaultRule, type ActivityKind, type CompletionCondition } from "@/lib/completion";
import { courseActivities } from "@/lib/data/availability";
import { isForeignKeyViolation, isIntegrityTrigger } from "@/lib/db-errors";
import { firstIssue, type FormState } from "@/lib/form";

const uuid = z.uuid();

async function manageCourse(courseId: unknown) {
  const user = await requireInstructor();
  const course = await courseForInstructor(user, uuid.parse(courseId), "course.manage");
  return { user, course };
}

/** Serialises restriction changes of one course (with the trigger's advisory lock as backstop). */
async function lockCourse(tx: Pick<typeof db, "select">, courseId: string) {
  await tx.select({ id: schema.courses.id }).from(schema.courses).where(eq(schema.courses.id, courseId)).for("update");
}

/* --------------------------------- completion --------------------------------- */

const ruleInput = z.object({
  itemId: uuid,
  condition: z.enum(["manual", "viewed", "submitted", "graded", "min_grade"]),
  minPercent: z
    .string()
    .optional()
    .transform((s) => (s ? Number(s) : null))
    .pipe(z.number().int("Whole percentages only.").min(1, "The minimum grade is 1–100%.").max(100, "The minimum grade is 1–100%.").nullable()),
});

/** Sets an activity's completion condition (the default condition removes the rule row). */
export async function saveCompletionRule(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const parsed = ruleInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { itemId, condition } = parsed.data;
  const activity = (await courseActivities(course.id)).find((a) => a.id === itemId);
  if (!activity) return { error: "That activity isn't in this course." };
  if (activity.label) return { error: "Labels have no completion condition." };
  if (!CONDITIONS_FOR[activity.kind].includes(condition)) return { error: "That condition doesn't apply to this kind of activity." };
  const minPercent = condition === "min_grade" ? parsed.data.minPercent : null;
  if (condition === "min_grade" && minPercent == null) return { error: "Enter the minimum grade (1–100%)." };

  const rule = { condition: condition as CompletionCondition, minPercent };
  if (isDefaultRule(activity.kind, rule)) {
    await db.delete(schema.activityCompletionRules).where(and(eq(schema.activityCompletionRules.itemId, activity.id), eq(schema.activityCompletionRules.courseId, course.id)));
  } else {
    await db
      .insert(schema.activityCompletionRules)
      .values({ itemId: activity.id, courseId: course.id, itemKind: activity.kind, condition, minPercent, updatedBy: user.id })
      .onConflictDoUpdate({ target: schema.activityCompletionRules.itemId, set: { condition, minPercent, updatedBy: user.id, updatedAt: new Date() } });
  }
  await audit(user.id, "access_changed", `${course.code} ${course.term}: completion of ${activity.kind} ${activity.id} = ${condition}${minPercent ? ` ${minPercent}%` : ""}`);
  refresh();
  return { success: "Completion condition saved." };
}

/* ------------------------------- restrict access ------------------------------- */

const isoDate = z.iso.datetime({ message: "Choose a date and time." }).transform((s) => new Date(s));
const conditionInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("from_date"), at: isoDate }),
  z.object({ kind: z.literal("until_date"), at: isoDate }),
  z.object({ kind: z.literal("completion"), itemId: z.uuid("Choose an activity.") }),
  z.object({
    kind: z.literal("grade"),
    itemId: z.uuid("Choose an assignment or quiz."),
    minPercent: z.coerce.number().int("Whole percentages only.").min(1, "The minimum grade is 1–100%.").max(100, "The minimum grade is 1–100%."),
  }),
  // 4.8: member of one group, or of any group in a set.
  z.object({ kind: z.literal("group"), groupId: z.uuid("Choose a group.") }),
  z.object({ kind: z.literal("group_set"), groupSetId: z.uuid("Choose a group set.") }),
]);
const restrictionInput = z.object({
  courseId: uuid,
  targetId: uuid,
  combine: z.enum(["all", "any"]),
  display: z.enum(["greyed", "hidden"]),
  conditions: z.array(conditionInput).max(10, "At most 10 conditions."),
});
export type RestrictionInput = z.input<typeof restrictionInput>;

/**
 * Replaces the restriction of one activity or section. No conditions = no restriction.
 * Refused: activities of another course, a condition on the target itself, a grade
 * condition on something that has no grade, an "all of" date window that never opens,
 * and any cycle (A needs B, B needs A; an activity also needs its own section).
 */
export async function saveRestriction(input: RestrictionInput): Promise<FormState> {
  const parsed = restrictionInput.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { user, course } = await manageCourse(parsed.data.courseId);
  const { targetId, combine, display, conditions } = parsed.data;

  const [activities, secs] = await Promise.all([
    courseActivities(course.id),
    db.select({ id: schema.sections.id, title: schema.sections.title }).from(schema.sections).where(eq(schema.sections.courseId, course.id)),
  ]);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const section = secs.find((s) => s.id === targetId);
  const target = byId.get(targetId);
  if (!target && !section) return { error: "That activity or section isn't in this course." };
  const targetKind: "section" | ActivityKind = section ? "section" : target!.kind;

  for (const c of conditions) {
    if (c.kind === "completion" || c.kind === "grade") {
      const item = byId.get(c.itemId);
      if (!item) return { error: "A condition names an activity that isn't in this course." };
      if (item.id === targetId) return { error: "An activity can't be restricted by itself." };
      if (item.label) return { error: "A label never completes, so it can't be a condition." };
      if (c.kind === "grade" && item.kind !== "assignment" && item.kind !== "quiz") return { error: "Grade conditions need an assignment or a quiz." };
    }
  }
  // Groups and sets must be this course's own (the database checks the same).
  const groupIds = conditions.flatMap((c) => (c.kind === "group" ? [c.groupId] : []));
  const setIds = conditions.flatMap((c) => (c.kind === "group_set" ? [c.groupSetId] : []));
  if (groupIds.length) {
    const found = await db.select({ id: schema.courseGroups.id }).from(schema.courseGroups).where(and(eq(schema.courseGroups.courseId, course.id), inArray(schema.courseGroups.id, groupIds)));
    if (found.length !== new Set(groupIds).size) return { error: "A condition names a group that isn't in this course." };
  }
  if (setIds.length) {
    const found = await db.select({ id: schema.groupSets.id }).from(schema.groupSets).where(and(eq(schema.groupSets.courseId, course.id), inArray(schema.groupSets.id, setIds)));
    if (found.length !== new Set(setIds).size) return { error: "A condition names a group set that isn't in this course." };
  }
  if (combine === "all") {
    const from = Math.max(...conditions.filter((c) => c.kind === "from_date").map((c) => c.at.getTime()), -Infinity);
    const until = Math.min(...conditions.filter((c) => c.kind === "until_date").map((c) => c.at.getTime()), Infinity);
    if (from >= until) return { error: "The \"available until\" date is before the \"available from\" date, so it would never be available." };
  }

  // Friendly cycle check (the database refuses cycles too): conditions of the other targets,
  // these new ones, and "an activity needs its section".
  if (conditions.some((c) => c.kind === "completion" || c.kind === "grade")) {
    const others = await db
      .select({ targetId: schema.accessRestrictions.targetId, itemId: schema.accessConditions.itemId })
      .from(schema.accessConditions)
      .innerJoin(schema.accessRestrictions, eq(schema.accessRestrictions.id, schema.accessConditions.restrictionId))
      .where(and(eq(schema.accessRestrictions.courseId, course.id), ne(schema.accessRestrictions.targetId, targetId)));
    const edges: [string, string][] = [
      ...others.flatMap((o) => (o.itemId ? [[o.targetId, o.itemId] as [string, string]] : [])),
      ...conditions.flatMap((c) => (c.kind === "completion" || c.kind === "grade" ? [[targetId, c.itemId] as [string, string]] : [])),
      ...activities.flatMap((a) => (a.sectionId ? [[a.id, a.sectionId] as [string, string]] : [])),
    ];
    const cycle = findCycle(edges);
    if (cycle) {
      const name = (id: string) => byId.get(id)?.title ?? secs.find((s) => s.id === id)?.title ?? "?";
      return { error: `That would make a loop that can never open: ${cycle.map(name).join(" → ")}.` };
    }
  }

  try {
    await db.transaction(async (tx) => {
      await lockCourse(tx, course.id);
      await tx.delete(schema.accessRestrictions).where(and(eq(schema.accessRestrictions.targetId, targetId), eq(schema.accessRestrictions.courseId, course.id)));
      if (conditions.length === 0) return;
      const [r] = await tx
        .insert(schema.accessRestrictions)
        .values({ courseId: course.id, targetKind, targetId, combine, display, updatedBy: user.id })
        .returning({ id: schema.accessRestrictions.id });
      await tx.insert(schema.accessConditions).values(
        conditions.map((c, position) => ({
          restrictionId: r.id,
          courseId: course.id,
          kind: c.kind,
          at: c.kind === "from_date" || c.kind === "until_date" ? c.at : null,
          itemId: c.kind === "completion" || c.kind === "grade" ? c.itemId : null,
          minPercent: c.kind === "grade" ? c.minPercent : null,
          groupId: c.kind === "group" ? c.groupId : null,
          groupSetId: c.kind === "group_set" ? c.groupSetId : null,
          position,
        })),
      );
    });
  } catch (err) {
    // The database's own checks (same course, kinds, cycles): a change made meanwhile by someone else.
    // A group or set deleted meanwhile (composite FK).
    if (isForeignKeyViolation(err)) return { error: "A group or group set in a condition no longer exists. Reload the page and try again." };
    if (isIntegrityTrigger(err)) return { error: "The restriction couldn't be saved: it would point outside this course or make a loop. Reload the page and try again." };
    throw err;
  }
  await audit(user.id, "access_changed", `${course.code} ${course.term}: restriction on ${targetKind} ${targetId}: ${conditions.length ? `${combine}, ${display}, ${conditions.length} condition(s)` : "removed"}`);
  refresh();
  return { success: conditions.length ? "Restriction saved." : "Restriction removed: available to every student." };
}

/* ------------------------------- course completion ------------------------------- */

/** The activities required for course completion and an optional minimum course total. */
export async function saveCourseCompletion(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const required = z.array(uuid).max(500).safeParse(formData.getAll("required"));
  if (!required.success) return { error: "Invalid activity selection." };
  const min = z
    .string()
    .optional()
    .transform((s) => (s ? Number(s) : null))
    .pipe(z.number().int("Whole percentages only.").min(1, "The minimum course total is 1–100%.").max(100, "The minimum course total is 1–100%.").nullable())
    .safeParse(formData.get("minTotalPercent") ?? undefined);
  if (!min.success) return { error: firstIssue(min.error) };

  const activities = await courseActivities(course.id);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const chosen = [...new Set(required.data)].map((id) => byId.get(id));
  if (chosen.some((a) => !a)) return { error: "An activity was removed meanwhile. Reload the page and try again." };
  if (chosen.some((a) => a?.label)) return { error: "Labels never complete, so they can't be required for course completion." };

  await db.transaction(async (tx) => {
    await lockCourse(tx, course.id);
    await tx
      .insert(schema.courseCompletionSettings)
      .values({ courseId: course.id, minTotalPercent: min.data, updatedBy: user.id })
      .onConflictDoUpdate({ target: schema.courseCompletionSettings.courseId, set: { minTotalPercent: min.data, updatedBy: user.id, updatedAt: new Date() } });
    await tx.delete(schema.courseCompletionItems).where(eq(schema.courseCompletionItems.courseId, course.id));
    if (chosen.length) await tx.insert(schema.courseCompletionItems).values(chosen.map((a) => ({ courseId: course.id, itemId: a!.id, itemKind: a!.kind })));
  });
  await audit(user.id, "access_changed", `${course.code} ${course.term}: course completion = ${chosen.length} activit${chosen.length === 1 ? "y" : "ies"}${min.data ? `, total >= ${min.data}%` : ""}`);
  refresh();
  return {
    success:
      chosen.length || min.data != null
        ? "Course completion criteria saved. Completions already recorded are kept."
        : "Course completion turned off (no criteria). Completions already recorded are kept.",
  };
}
