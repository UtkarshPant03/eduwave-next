"use server";

/**
 * Rubrics, marking guides and the marking workflow (4.9).
 *
 * - Setting up a scheme or the workflow needs `course.manage`.
 * - Marking with a scheme and moving submissions up to "ready for release" needs `grade.edit`
 *   (teaching assistants included); releasing needs `course.manage`.
 * Every action re-checks on the server; the database refuses what it can (see 0010_marking.sql).
 */
import { refresh } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { courseForInstructor, courseStaffRole } from "@/lib/access";
import { audit } from "@/lib/audit";
import { staffCan } from "@/lib/auth/capabilities";
import { requireInstructor, type CurrentUser } from "@/lib/auth/dal";
import { loadSchemes } from "@/lib/data/marking";
import { firstIssue, type FormState } from "@/lib/form";
import {
  draftProblem,
  evaluateMarks,
  formatPoints,
  MARKING_STATE_LABEL,
  MARKING_STATES,
  moveProblem,
  SCHEME_LIMITS,
  type CriterionInput,
} from "@/lib/marking";
import { notifyUser } from "@/lib/notify";

const uuid = z.uuid();
const { assignments, submissions, markingSchemes, markingCriteria, markingLevels, markingResults } = schema;

class Refused extends Error {}

/** May this user release marks in this course? (`course.manage`; admins too.) */
async function canRelease(user: CurrentUser, courseId: string) {
  return user.role === "admin" || staffCan(await courseStaffRole(user.id, courseId), "course.manage");
}

/** An assignment of a course the user may act on with `capability`. */
async function staffAssignment(assignmentId: unknown, capability: "course.manage" | "grade.edit") {
  const user = await requireInstructor();
  const id = uuid.safeParse(assignmentId);
  if (!id.success) throw new Refused("Assignment not found.");
  const assignment = await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, id.data) });
  if (!assignment) throw new Refused("Assignment not found.");
  const course = await courseForInstructor(user, assignment.courseId, capability);
  return { user, course, assignment };
}

/** Runs an action body, turning a refusal into `{ error }`. */
async function guarded(run: () => Promise<FormState>): Promise<FormState> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Refused) return { error: err.message };
    throw err;
  }
}

/* ------------------------------ setting up a scheme ------------------------------ */

const points = z.coerce.number({ message: "Points are numbers." });
const schemeInput = z.object({
  assignmentId: uuid,
  kind: z.enum(["rubric", "guide"]),
  criteria: z
    .array(
      z.object({
        title: z.string().trim().max(200, "Criterion titles are at most 200 characters."),
        description: z.string().trim().max(2000, "Descriptions are at most 2000 characters.").optional(),
        maxScore: points.optional(),
        levels: z
          .array(z.object({ description: z.string().trim().max(500, "Level descriptions are at most 500 characters."), points }))
          .max(SCHEME_LIMITS.levels)
          .optional(),
      }),
    )
    .max(SCHEME_LIMITS.criteria),
});
export type SchemeInput = z.input<typeof schemeInput>;

/**
 * Saves the assignment's rubric or marking guide. A scheme nobody has been marked with is
 * replaced; one that has been used is retired and saved as the next version, so grades
 * already given keep the version they were marked with.
 */
export async function saveMarkingScheme(input: SchemeInput): Promise<FormState> {
  return guarded(async () => {
    const parsed = schemeInput.safeParse(input);
    if (!parsed.success) return { error: firstIssue(parsed.error) };
    const { user, course, assignment } = await staffAssignment(parsed.data.assignmentId, "course.manage");
    if (assignment.groupSetId) return { error: "Rubrics and marking guides are for individual assignments (group assignments are graded per group)." };
    const draft = parsed.data;
    const problem = draftProblem(draft);
    if (problem) return { error: problem };

    const version = await db.transaction(async (tx) => {
      // Serialise with other scheme edits and with marking (markSubmission takes a share lock).
      await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, assignment.id)).for("update");
      const [current] = await tx
        .select({ id: markingSchemes.id, version: markingSchemes.version })
        .from(markingSchemes)
        .where(and(eq(markingSchemes.assignmentId, assignment.id), isNull(markingSchemes.retiredAt)));
      const [{ top }] = await tx
        .select({ top: sql<number>`coalesce(max(${markingSchemes.version}), 0)`.mapWith(Number) })
        .from(markingSchemes)
        .where(eq(markingSchemes.assignmentId, assignment.id));
      let next = top + 1;
      if (current) {
        const used = await tx.$count(submissions, eq(submissions.markingSchemeId, current.id));
        if (used > 0) {
          await tx.update(markingSchemes).set({ retiredAt: sql`now()` }).where(eq(markingSchemes.id, current.id));
        } else {
          await tx.delete(markingSchemes).where(eq(markingSchemes.id, current.id));
          next = current.version;
        }
      }
      const [scheme] = await tx
        .insert(markingSchemes)
        .values({ courseId: course.id, assignmentId: assignment.id, kind: draft.kind, version: next, createdBy: user.id })
        .returning({ id: markingSchemes.id });
      for (const [position, c] of draft.criteria.entries()) {
        const [row] = await tx
          .insert(markingCriteria)
          .values({ schemeId: scheme.id, position, title: c.title, description: c.description || null, maxScore: draft.kind === "guide" ? (c.maxScore ?? null) : null })
          .returning({ id: markingCriteria.id });
        if (draft.kind === "rubric" && c.levels?.length) {
          await tx.insert(markingLevels).values(c.levels.map((l, i) => ({ criterionId: row.id, position: i, description: l.description, points: l.points })));
        }
      }
      return next;
    });
    await audit(user.id, "marking_changed", `${course.code} ${course.term}: ${draft.kind} v${version} saved for assignment ${assignment.id}`);
    refresh();
    return { success: `${draft.kind === "rubric" ? "Rubric" : "Marking guide"} saved (version ${version}).` };
  });
}

/** Removes the current scheme: deleted if unused, otherwise retired (grades keep their version). */
export async function removeMarkingScheme(_: FormState, formData: FormData): Promise<FormState> {
  return guarded(async () => {
    const { user, course, assignment } = await staffAssignment(formData.get("assignmentId"), "course.manage");
    const removed = await db.transaction(async (tx) => {
      await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, assignment.id)).for("update");
      const [current] = await tx
        .select({ id: markingSchemes.id })
        .from(markingSchemes)
        .where(and(eq(markingSchemes.assignmentId, assignment.id), isNull(markingSchemes.retiredAt)));
      if (!current) return false;
      const used = await tx.$count(submissions, eq(submissions.markingSchemeId, current.id));
      if (used > 0) await tx.update(markingSchemes).set({ retiredAt: sql`now()` }).where(eq(markingSchemes.id, current.id));
      else await tx.delete(markingSchemes).where(eq(markingSchemes.id, current.id));
      return true;
    });
    if (!removed) return { error: "This assignment has no rubric or marking guide." };
    await audit(user.id, "marking_changed", `${course.code} ${course.term}: scheme removed from assignment ${assignment.id}`);
    refresh();
    return { success: "Removed. Grades already given keep their rubric or guide results; new marking uses points only." };
  });
}

/* ---------------------------------- workflow ---------------------------------- */

/**
 * Switches the marking workflow on or off. Switching it on keeps every grade students can
 * already see visible (those submissions are recorded as released); switching it off is
 * refused while a graded submission is unreleased.
 */
export async function setMarkingWorkflow(_: FormState, formData: FormData): Promise<FormState> {
  return guarded(async () => {
    const { user, course, assignment } = await staffAssignment(formData.get("assignmentId"), "course.manage");
    const enable = formData.get("enabled") === "on";
    if (enable === assignment.markingWorkflow) return { success: enable ? "The marking workflow is already on." : "The marking workflow is already off." };
    if (enable && assignment.groupSetId) return { error: "The marking workflow is for individual assignments (not group assignments) in this version." };

    const kept = await db.transaction(async (tx) => {
      await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, assignment.id)).for("update");
      if (!enable) {
        const hidden = await tx.$count(
          submissions,
          and(eq(submissions.assignmentId, assignment.id), sql`${submissions.grade} is not null`, sql`${submissions.markingState} <> 'released'`),
        );
        if (hidden > 0)
          throw new Refused(`${hidden} graded submission${hidden === 1 ? " is" : "s are"} not released yet. Release ${hidden === 1 ? "it" : "them"} (or wait) before switching the workflow off: otherwise students would see marks nobody released.`);
        await tx.update(assignments).set({ markingWorkflow: false }).where(eq(assignments.id, assignment.id));
        return 0;
      }
      await tx.update(assignments).set({ markingWorkflow: true }).where(eq(assignments.id, assignment.id));
      // Grades given before the workflow was on stay visible: record them as released
      // (two steps, as the database only releases from "ready for release"; both are logged).
      const graded = and(eq(submissions.assignmentId, assignment.id), sql`${submissions.grade} is not null`);
      await tx
        .update(submissions)
        .set({ markingState: "ready_for_release", markingStateBy: user.id })
        .where(and(graded, inArray(submissions.markingState, ["not_marked", "in_marking", "in_review"])));
      const released = await tx
        .update(submissions)
        .set({ markingState: "released", markingStateBy: user.id })
        .where(and(graded, eq(submissions.markingState, "ready_for_release")))
        .returning({ id: submissions.id });
      return released.length;
    });
    await audit(user.id, "marking_changed", `${course.code} ${course.term}: marking workflow ${enable ? "on" : "off"} for assignment ${assignment.id}`);
    refresh();
    if (!enable) return { success: "Marking workflow switched off: grades show to students as soon as they are saved (if the item's grades are released)." };
    return {
      success: kept
        ? `Marking workflow on. ${kept} grade${kept === 1 ? " students could already see was" : "s students could already see were"} kept visible (recorded as released).`
        : "Marking workflow on: students see marks only once their submission is released.",
    };
  });
}

/* ----------------------------------- marking ----------------------------------- */

const markInput = z.object({
  submissionId: uuid,
  schemeId: uuid,
  feedback: z.string().trim().max(5000, "Feedback is at most 5000 characters.").optional(),
  version: z.iso.datetime().optional(),
});

/** Reads `level:<criterionId>`, `score:<criterionId>` and `comment:<criterionId>` fields. */
function criterionInputs(formData: FormData): Record<string, CriterionInput> | { error: string } {
  const out: Record<string, CriterionInput> = {};
  for (const [key, raw] of formData.entries()) {
    const m = /^(level|score|comment):(.+)$/.exec(key);
    if (!m) continue;
    const [, field, id] = m;
    if (!uuid.safeParse(id).success) return { error: "Invalid criterion." };
    const value = typeof raw === "string" ? raw : "";
    const entry = (out[id] ??= {});
    if (field === "level") {
      if (value && !uuid.safeParse(value).success) return { error: "Invalid level." };
      entry.levelId = value || null;
    } else if (field === "score") {
      entry.score = value.trim() === "" ? null : Number(value);
    } else {
      if (value.length > 2000) return { error: "Criterion comments are at most 2000 characters." };
      entry.comment = value;
    }
  }
  return out;
}

/**
 * Marks a submission with the assignment's current rubric or guide: per-criterion results,
 * the (scaled) grade and the overall feedback, with a grade_events row, in one transaction.
 */
export async function markSubmission(_: FormState, formData: FormData): Promise<FormState> {
  return guarded(async () => {
    const user = await requireInstructor();
    const parsed = markInput.safeParse(Object.fromEntries([...formData.entries()].filter(([k]) => !k.includes(":"))));
    if (!parsed.success) return { error: firstIssue(parsed.error) };
    const inputs = criterionInputs(formData);
    if ("error" in inputs) return inputs;
    const [row] = await db
      .select({ s: submissions, a: assignments })
      .from(submissions)
      .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
      .where(eq(submissions.id, parsed.data.submissionId));
    if (!row) return { error: "Submission not found." };
    const course = await courseForInstructor(user, row.a.courseId, "grade.edit");
    if (row.s.groupSubmissionId) return { error: "This is a group submission: grade the group." };
    // The scheme must be THIS assignment's (a crafted id of another assignment's scheme is refused).
    const [own] = await db
      .select({ id: markingSchemes.id })
      .from(markingSchemes)
      .where(and(eq(markingSchemes.id, parsed.data.schemeId), eq(markingSchemes.assignmentId, row.a.id)));
    if (!own) return { error: "That rubric or guide doesn't belong to this assignment." };
    const scheme = (await loadSchemes([own.id])).get(own.id);
    if (!scheme) return { error: "That rubric or guide doesn't belong to this assignment." };
    const feedback = parsed.data.feedback || null;

    const outcome = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ grade: submissions.grade, feedback: submissions.feedback, submittedAt: submissions.submittedAt, schemeId: submissions.markingSchemeId, state: submissions.markingState })
        .from(submissions)
        .where(eq(submissions.id, row.s.id))
        .for("update");
      const [assignment] = await tx
        .select({ maxPoints: assignments.maxPoints, workflow: assignments.markingWorkflow, released: assignments.gradesReleased })
        .from(assignments)
        .where(eq(assignments.id, row.a.id))
        .for("share");
      if (!current || !assignment) throw new Refused("Submission not found.");
      const [stillCurrent] = await tx
        .select({ id: markingSchemes.id })
        .from(markingSchemes)
        .where(and(eq(markingSchemes.assignmentId, row.a.id), isNull(markingSchemes.retiredAt)));
      if (stillCurrent?.id !== scheme.id) throw new Refused("The rubric or guide was changed while you were marking. Reload the page to mark with the current version.");
      if (parsed.data.version && new Date(parsed.data.version).getTime() !== current.submittedAt.getTime())
        throw new Refused("The student resubmitted while you were marking. Reload to see the latest version.");

      const marks = evaluateMarks(scheme, inputs, assignment.maxPoints);
      if ("error" in marks) throw new Refused(marks.error);

      const before = await tx.select().from(markingResults).where(eq(markingResults.submissionId, row.s.id));
      const beforeBy = new Map(before.map((r) => [r.criterionId, r]));
      const resultsSame =
        current.schemeId === scheme.id &&
        before.length === marks.results.length &&
        marks.results.every((r) => {
          const b = beforeBy.get(r.criterionId);
          return b && b.levelId === r.levelId && b.score === r.score && b.comment === r.comment;
        });
      const commentsChanged = marks.results.some((r) => (beforeBy.get(r.criterionId)?.comment ?? null) !== r.comment);
      if (resultsSame && current.grade === marks.grade && current.feedback === feedback) return { changed: false as const, marks, workflow: assignment.workflow, released: assignment.released };

      // Old results first: the submission can't switch scheme while results of the old one exist.
      await tx.delete(markingResults).where(eq(markingResults.submissionId, row.s.id));
      await tx
        .update(submissions)
        .set({
          grade: marks.grade,
          feedback,
          gradedAt: sql`now()`,
          gradedBy: user.id,
          markingSchemeId: scheme.id,
          // With the workflow on, marking starts it ("in marking"); later states are kept.
          ...(assignment.workflow && current.state === "not_marked" ? { markingState: "in_marking" as const, markingStateBy: user.id } : {}),
        })
        .where(eq(submissions.id, row.s.id));
      await tx.insert(markingResults).values(marks.results.map((r) => ({ submissionId: row.s.id, schemeId: scheme.id, ...r })));
      await tx.insert(schema.gradeEvents).values({
        submissionId: row.s.id,
        graderId: user.id,
        oldGrade: current.grade,
        newGrade: marks.grade,
        feedbackChanged: current.feedback !== feedback || commentsChanged,
      });
      return { changed: true as const, marks, workflow: assignment.workflow, released: assignment.released, state: current.state };
    });

    const scaled = outcome.marks.max !== row.a.maxPoints ? ` (${formatPoints(outcome.marks.sum)} of ${formatPoints(outcome.marks.max)}, scaled)` : "";
    if (!outcome.changed) return { success: "Nothing changed." };
    refresh();
    if (outcome.workflow) {
      const visible = outcome.state === "released" && outcome.released;
      if (visible) {
        await notifyUser(row.s.studentId, { title: `${course.code}: "${row.a.title}" grade updated`, body: `${outcome.marks.grade} / ${row.a.maxPoints}`, link: `/student/assignments/${row.a.id}` });
        return { success: `Saved: ${outcome.marks.grade} / ${row.a.maxPoints}${scaled}. This submission was already released, so the student sees the change.` };
      }
      return { success: `Saved: ${outcome.marks.grade} / ${row.a.maxPoints}${scaled}. The student sees it once the submission is released.` };
    }
    if (!outcome.released) return { success: `Saved: ${outcome.marks.grade} / ${row.a.maxPoints}${scaled}. Grades for this assignment aren't released yet, so the student hasn't been notified.` };
    await notifyUser(row.s.studentId, { title: `${course.code}: "${row.a.title}" graded`, body: `${outcome.marks.grade} / ${row.a.maxPoints}`, link: `/student/assignments/${row.a.id}` });
    return { success: `Saved: ${outcome.marks.grade} / ${row.a.maxPoints}${scaled}. Student notified.` };
  });
}

/* ------------------------------ states and release ------------------------------ */

const stateInput = z.object({ submissionId: uuid, state: z.enum(MARKING_STATES) });

/** Notifies students that their marks were released (only if the item's grades are released). */
async function notifyReleased(course: { code: string }, a: { id: string; title: string; maxPoints: number; gradesReleased: boolean }, rows: { studentId: string; grade: number | null }[]) {
  if (!a.gradesReleased) return;
  for (const r of rows) {
    await notifyUser(r.studentId, { title: `${course.code}: "${a.title}" marks released`, body: r.grade != null ? `${r.grade} / ${a.maxPoints}` : undefined, link: `/student/assignments/${a.id}` });
  }
}

/**
 * Moves one submission to another workflow state. Graders (`grade.edit`) move it up to
 * "ready for release"; releasing needs `course.manage`. The database keeps the history.
 */
export async function setMarkingState(_: FormState, formData: FormData): Promise<FormState> {
  return guarded(async () => {
    const user = await requireInstructor();
    const parsed = stateInput.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: "Choose a state." };
    const [row] = await db
      .select({ s: submissions, a: assignments })
      .from(submissions)
      .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
      .where(eq(submissions.id, parsed.data.submissionId));
    if (!row) return { error: "Submission not found." };
    const course = await courseForInstructor(user, row.a.courseId, "grade.edit");
    if (!row.a.markingWorkflow) return { error: "The marking workflow is off for this assignment." };
    const release = await canRelease(user, course.id);
    const to = parsed.data.state;

    const moved = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ state: submissions.markingState, grade: submissions.grade })
        .from(submissions)
        .where(eq(submissions.id, row.s.id))
        .for("update");
      if (!current) throw new Refused("Submission not found.");
      const problem = moveProblem(current.state, to, { graded: current.grade != null, canRelease: release });
      if (problem) throw new Refused(problem);
      await tx.update(submissions).set({ markingState: to, markingStateBy: user.id }).where(eq(submissions.id, row.s.id));
      return current;
    });
    if (to === "released") await notifyReleased(course, row.a, [{ studentId: row.s.studentId, grade: moved.grade }]);
    refresh();
    const hiddenItem = to === "released" && !row.a.gradesReleased ? " Grades for this assignment are still hidden in the gradebook setup, so the student sees them when the item is released." : "";
    return { success: `Moved to "${MARKING_STATE_LABEL[to]}".${hiddenItem}` };
  });
}

/** Releases every "ready for release" submission of an assignment (`course.manage`). */
export async function releaseReadySubmissions(_: FormState, formData: FormData): Promise<FormState> {
  return guarded(async () => {
    const { user, course, assignment } = await staffAssignment(formData.get("assignmentId"), "course.manage");
    if (!assignment.markingWorkflow) return { error: "The marking workflow is off for this assignment." };
    const released = await db
      .update(submissions)
      .set({ markingState: "released", markingStateBy: user.id })
      .where(and(eq(submissions.assignmentId, assignment.id), eq(submissions.markingState, "ready_for_release"), sql`${submissions.grade} is not null`))
      .returning({ studentId: submissions.studentId, grade: submissions.grade });
    if (released.length === 0) return { error: "No submissions are ready for release." };
    await audit(user.id, "marking_changed", `${course.code} ${course.term}: ${released.length} submission(s) released for assignment ${assignment.id}`);
    await notifyReleased(course, assignment, released);
    refresh();
    const n = released.length;
    return {
      success: assignment.gradesReleased
        ? `Released ${n} submission${n === 1 ? "" : "s"}; ${n === 1 ? "the student was" : "the students were"} notified.`
        : `Released ${n} submission${n === 1 ? "" : "s"}. Grades for this assignment are still hidden in the gradebook setup, so students see them when the item is released.`,
    };
  });
}
