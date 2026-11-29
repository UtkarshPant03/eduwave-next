"use server";

/**
 * Groups (4.8). Managing sets, groups and members needs `course.manage` (teaching
 * assistants can view groups but not change them); grading group submissions needs
 * `grade.edit`. Every id from the client is checked to belong to the course here, and the
 * database checks it again (composite foreign keys and triggers in drizzle/0009_groups.sql).
 */
import { refresh } from "next/cache";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireInstructor } from "@/lib/auth/dal";
import { isCheckViolation, isForeignKeyViolation, isIntegrityTrigger, isUniqueViolation } from "@/lib/db-errors";
import { firstIssue, type FormState } from "@/lib/form";
import { GROUP_NAME_MAX, MAX_GENERATED_GROUPS, numberedNames, splitRandomly, uniqueName } from "@/lib/groups";
import { notifyUsers } from "@/lib/notify";

const uuid = z.uuid();
const name = (what: string) => z.string().trim().min(1, `Enter a name for the ${what}.`).max(GROUP_NAME_MAX, `${what[0].toUpperCase()}${what.slice(1)} names are at most ${GROUP_NAME_MAX} characters.`);

async function manageCourse(courseId: unknown) {
  const user = await requireInstructor();
  const course = await courseForInstructor(user, uuid.parse(courseId), "course.manage");
  return { user, course };
}

async function setOfCourse(courseId: string, setId: unknown) {
  const id = uuid.safeParse(setId);
  if (!id.success) return null;
  return (await db.query.groupSets.findFirst({ where: (s, { and, eq }) => and(eq(s.id, id.data), eq(s.courseId, courseId)) })) ?? null;
}

async function groupOfCourse(courseId: string, groupId: unknown) {
  const id = uuid.safeParse(groupId);
  if (!id.success) return null;
  return (await db.query.courseGroups.findFirst({ where: (g, { and, eq }) => and(eq(g.id, id.data), eq(g.courseId, courseId)) })) ?? null;
}

const taken = "A group set with that name already exists in this course.";

/* ------------------------------- sets and groups ------------------------------- */

export async function createGroupSet(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const parsed = name("group set").safeParse(formData.get("name"));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    await db.insert(schema.groupSets).values({ courseId: course.id, name: parsed.data });
  } catch (err) {
    if (isUniqueViolation(err)) return { error: "A group set with that name already exists in this course." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group set "${parsed.data}" created`);
  refresh();
  return { success: `Group set "${parsed.data}" created. Add groups to it, or generate them.` };
}

export async function renameGroupSet(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const set = await setOfCourse(course.id, formData.get("setId"));
  if (!set) return { error: "That group set no longer exists." };
  const parsed = name("group set").safeParse(formData.get("name"));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    await db.update(schema.groupSets).set({ name: parsed.data }).where(eq(schema.groupSets.id, set.id));
  } catch (err) {
    if (isUniqueViolation(err)) return { error: taken };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group set "${set.name}" renamed to "${parsed.data}"`);
  refresh();
  return { success: "Group set renamed." };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Removed quiz overrides and assignment extensions (4.10: every value NULL) of these groups
 * no longer do anything; they are deleted so the group can go (their history stays in
 * override_events). Active ones still block the delete (FK RESTRICT).
 */
async function dropRemovedOverrides(tx: Tx, groupIds: string[]) {
  if (groupIds.length === 0) return;
  const qo = schema.quizOverrides;
  const ae = schema.assignmentExtensions;
  await tx.delete(qo).where(and(inArray(qo.groupId, groupIds), sql`num_nonnulls(${qo.opensAt}, ${qo.deadline}, ${qo.timeLimitMinutes}, ${qo.maxAttempts}) = 0`));
  await tx.delete(ae).where(and(inArray(ae.groupId, groupIds), sql`num_nonnulls(${ae.dueAt}, ${ae.lateDays}) = 0`));
}

/** Deletes a set and its groups. Refused while an assignment or a restriction uses it. */
export async function deleteGroupSet(courseId: string, setId: string): Promise<{ error?: string }> {
  const { user, course } = await manageCourse(courseId);
  const set = await setOfCourse(course.id, setId);
  if (!set) return { error: "That group set no longer exists." };
  const used = await db.$count(schema.assignments, eq(schema.assignments.groupSetId, set.id));
  if (used > 0) return { error: `${used} assignment${used === 1 ? " uses" : "s use"} this group set, so it can't be deleted.` };
  try {
    await db.transaction(async (tx) => {
      const groups = await tx.select({ id: schema.courseGroups.id }).from(schema.courseGroups).where(eq(schema.courseGroups.groupSetId, set.id));
      await dropRemovedOverrides(tx, groups.map((g) => g.id));
      await tx.delete(schema.groupSets).where(eq(schema.groupSets.id, set.id));
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: "An access restriction, a quiz override or an assignment extension uses this group set or one of its groups. Remove it first." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group set "${set.name}" deleted`);
  refresh();
  return {};
}

export async function createGroup(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const set = await setOfCourse(course.id, formData.get("setId"));
  if (!set) return { error: "That group set no longer exists." };
  const parsed = name("group").safeParse(formData.get("name"));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    await db.insert(schema.courseGroups).values({ courseId: course.id, groupSetId: set.id, name: parsed.data });
  } catch (err) {
    if (isUniqueViolation(err)) return { error: "A group with that name already exists in this set." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group "${parsed.data}" created in "${set.name}"`);
  refresh();
  return { success: `Group "${parsed.data}" created.` };
}

export async function renameGroup(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const group = await groupOfCourse(course.id, formData.get("groupId"));
  if (!group) return { error: "That group no longer exists." };
  const parsed = name("group").safeParse(formData.get("name"));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    await db.update(schema.courseGroups).set({ name: parsed.data }).where(eq(schema.courseGroups.id, group.id));
  } catch (err) {
    if (isUniqueViolation(err)) return { error: "A group with that name already exists in this set." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group "${group.name}" renamed to "${parsed.data}"`);
  refresh();
  return { success: "Group renamed." };
}

/** Deletes a group (its memberships go with it). Refused once it has submitted work or a restriction uses it. */
export async function deleteGroup(courseId: string, groupId: string): Promise<{ error?: string }> {
  const { user, course } = await manageCourse(courseId);
  const group = await groupOfCourse(course.id, groupId);
  if (!group) return { error: "That group no longer exists." };
  const work = await db.$count(schema.groupSubmissions, eq(schema.groupSubmissions.groupId, group.id));
  if (work > 0) return { error: "This group has submitted work, so it can't be deleted: that would erase its submissions and grades. You can still move its members." };
  try {
    await db.transaction(async (tx) => {
      await dropRemovedOverrides(tx, [group.id]);
      await tx.delete(schema.courseGroups).where(eq(schema.courseGroups.id, group.id));
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: "An access restriction, a quiz override or an assignment extension uses this group, or it has submitted work. Remove that first." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group "${group.name}" deleted`);
  refresh();
  return {};
}

/* ----------------------------------- members ----------------------------------- */

/**
 * Adds enrolled students to a group. A student already in another group of the same set
 * is moved (a student is in at most one group per set). Their submitted work and grades
 * stay where they are (see docs/FEATURES.md, "Groups").
 */
export async function addGroupMembers(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const group = await groupOfCourse(course.id, formData.get("groupId"));
  if (!group) return { error: "That group no longer exists." };
  const ids = z.array(uuid).min(1, "Choose at least one student.").max(500).safeParse(formData.getAll("userId").filter(Boolean));
  if (!ids.success) return { error: firstIssue(ids.error) };
  const wanted = [...new Set(ids.data)];
  const enrolled = await db
    .select({ id: schema.users.id })
    .from(schema.enrollments)
    .innerJoin(schema.users, eq(schema.users.id, schema.enrollments.userId))
    .where(and(eq(schema.enrollments.courseId, course.id), eq(schema.users.role, "student"), inArray(schema.enrollments.userId, wanted)));
  if (enrolled.length !== wanted.length) return { error: "Only students enrolled in this course can be group members." };

  let moved = 0;
  try {
    moved = await db.transaction(async (tx) => {
      const removed = await tx
        .delete(schema.groupMembers)
        .where(and(eq(schema.groupMembers.groupSetId, group.groupSetId), inArray(schema.groupMembers.userId, wanted), ne(schema.groupMembers.groupId, group.id)))
        .returning({ id: schema.groupMembers.userId });
      await tx
        .insert(schema.groupMembers)
        .values(wanted.map((userId) => ({ groupId: group.id, groupSetId: group.groupSetId, courseId: course.id, userId })))
        .onConflictDoNothing();
      return removed.length;
    });
  } catch (err) {
    // Unenrolled meanwhile (composite FK to enrolments).
    if (isForeignKeyViolation(err)) return { error: "A student is no longer enrolled in this course. Reload the page and try again." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: ${wanted.length} member(s) added to group "${group.name}"${moved ? ` (${moved} moved from another group)` : ""}`);
  refresh();
  return { success: moved ? `Added. ${moved} student${moved === 1 ? " was" : "s were"} moved from another group of this set.` : "Added to the group." };
}

export async function removeGroupMember(courseId: string, groupId: string, userId: string): Promise<{ error?: string }> {
  const { user, course } = await manageCourse(courseId);
  const group = await groupOfCourse(course.id, groupId);
  const member = uuid.safeParse(userId);
  if (!group || !member.success) return { error: "That group no longer exists." };
  await db.delete(schema.groupMembers).where(and(eq(schema.groupMembers.groupId, group.id), eq(schema.groupMembers.userId, member.data)));
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: member ${member.data} removed from group "${group.name}"`);
  refresh();
  return {};
}

/* ---------------------------------- generating ---------------------------------- */

const generateInput = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("sections"), setName: name("group set") }),
  z.object({
    mode: z.literal("count"),
    setName: name("group set"),
    n: z.coerce.number().int("Whole numbers only.").min(1, "Make at least 1 group.").max(MAX_GENERATED_GROUPS, `At most ${MAX_GENERATED_GROUPS} groups.`),
    prefix: z.string().trim().max(60).optional(),
  }),
  z.object({
    mode: z.literal("size"),
    setName: name("group set"),
    n: z.coerce.number().int("Whole numbers only.").min(1, "Groups need at least 1 student.").max(500),
    prefix: z.string().trim().max(60).optional(),
  }),
]);

/**
 * Creates a NEW group set and fills it: one group per class section linked to the course
 * (students placed in that section for the course's term), or a random split of the
 * enrolled students into N groups / groups of at most N. Existing sets are never changed.
 */
export async function generateGroups(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manageCourse(formData.get("courseId"));
  const parsed = generateInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const input = parsed.data;

  const students = await db
    .select({ id: schema.users.id })
    .from(schema.enrollments)
    .innerJoin(schema.users, eq(schema.users.id, schema.enrollments.userId))
    .where(and(eq(schema.enrollments.courseId, course.id), eq(schema.users.role, "student")))
    .orderBy(asc(schema.users.name));
  if (students.length === 0) return { error: "No students are enrolled in this course yet." };

  let plan: { name: string; members: string[] }[];
  let left = 0;
  if (input.mode === "sections") {
    const linked = await db
      .select({ id: schema.classSections.id, section: schema.classSections.name, batch: schema.batches.name })
      .from(schema.courseSections)
      .innerJoin(schema.classSections, eq(schema.classSections.id, schema.courseSections.sectionId))
      .innerJoin(schema.batches, eq(schema.batches.id, schema.classSections.batchId))
      .where(eq(schema.courseSections.courseId, course.id))
      .orderBy(asc(schema.batches.name), asc(schema.classSections.name));
    if (linked.length === 0) return { error: "No class sections are linked to this course. Link them in the academic structure, or split students randomly instead." };
    // Students' section for the course's term (any term if the course has none; the latest placement wins).
    const placements = await db
      .select({ studentId: schema.studentSections.studentId, sectionId: schema.studentSections.sectionId })
      .from(schema.studentSections)
      .where(
        and(
          inArray(schema.studentSections.studentId, students.map((s) => s.id)),
          inArray(schema.studentSections.sectionId, linked.map((l) => l.id)),
          course.termId ? eq(schema.studentSections.termId, course.termId) : sql`true`,
        ),
      )
      .orderBy(asc(schema.studentSections.assignedAt));
    const sectionOf = new Map(placements.map((p) => [p.studentId, p.sectionId]));
    const names: string[] = [];
    plan = linked
      .map((l) => {
        const groupName = uniqueName(`${l.batch} · ${l.section}`, names);
        names.push(groupName);
        return { name: groupName, members: students.filter((s) => sectionOf.get(s.id) === l.id).map((s) => s.id) };
      })
      .filter((g) => g.members.length > 0);
    left = students.length - plan.reduce((n, g) => n + g.members.length, 0);
    if (plan.length === 0) return { error: "None of the enrolled students is placed in a linked class section for this course's term." };
  } else {
    const split = splitRandomly(
      students.map((s) => s.id),
      input.mode === "count" ? { by: "count", groups: input.n } : { by: "size", size: input.n },
    );
    if (split.length > MAX_GENERATED_GROUPS) return { error: `That would make ${split.length} groups; at most ${MAX_GENERATED_GROUPS} can be generated at once.` };
    const names = numberedNames(input.prefix || "Group", split.length);
    plan = split.map((members, i) => ({ name: names[i], members }));
  }

  try {
    await db.transaction(async (tx) => {
      const [set] = await tx.insert(schema.groupSets).values({ courseId: course.id, name: input.setName }).returning({ id: schema.groupSets.id });
      const groups = await tx
        .insert(schema.courseGroups)
        .values(plan.map((g) => ({ courseId: course.id, groupSetId: set.id, name: g.name })))
        .returning({ id: schema.courseGroups.id, name: schema.courseGroups.name });
      const idOf = new Map(groups.map((g) => [g.name, g.id]));
      const rows = plan.flatMap((g) => g.members.map((userId) => ({ groupId: idOf.get(g.name)!, groupSetId: set.id, courseId: course.id, userId })));
      if (rows.length) await tx.insert(schema.groupMembers).values(rows);
    });
  } catch (err) {
    if (isUniqueViolation(err)) return { error: "A group set with that name already exists in this course." };
    if (isForeignKeyViolation(err)) return { error: "The class list changed meanwhile. Reload the page and try again." };
    throw err;
  }
  await audit(user.id, "groups_changed", `${course.code} ${course.term}: group set "${input.setName}" generated (${input.mode}, ${plan.length} groups)`);
  refresh();
  return {
    success: `Created "${input.setName}" with ${plan.length} group${plan.length === 1 ? "" : "s"}.${left ? ` ${left} student${left === 1 ? " isn't" : "s aren't"} in a linked section and ${left === 1 ? "was" : "were"} left out: add ${left === 1 ? "them" : "them"} by hand.` : ""}`,
  };
}

/* ---------------------------------- grading ---------------------------------- */

const gradeInput = z.object({
  groupSubmissionId: uuid,
  grade: z.coerce.number().int("Whole points only.").min(0, "Grade can't be negative."),
  feedback: z.string().trim().max(5000).optional(),
  // The latest version's time the grader was looking at (optimistic concurrency).
  version: z.iso.datetime().optional(),
});

/** Loads a group submission with its assignment, authorised for grading (grade.edit). */
async function gradable(groupSubmissionId: string) {
  const user = await requireInstructor();
  const [row] = await db
    .select({ gs: schema.groupSubmissions, a: schema.assignments, groupName: schema.courseGroups.name })
    .from(schema.groupSubmissions)
    .innerJoin(schema.assignments, eq(schema.assignments.id, schema.groupSubmissions.assignmentId))
    .innerJoin(schema.courseGroups, eq(schema.courseGroups.id, schema.groupSubmissions.groupId))
    .where(eq(schema.groupSubmissions.id, groupSubmissionId));
  if (!row) return null;
  const course = await courseForInstructor(user, row.a.courseId, "grade.edit");
  return { user, course, ...row };
}

/**
 * Grades a group submission: the group's grade and feedback, copied to every member whose
 * grade wasn't set individually, each with a grade-history row (same transaction). Current
 * members who haven't got a row for this assignment yet (joined after the last version)
 * are linked now, so they get the grade too.
 */
export async function gradeGroupSubmission(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = gradeInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const found = await gradable(parsed.data.groupSubmissionId);
  if (!found) return { error: "Group submission not found." };
  const { user, course, a, groupName } = found;
  const { grade } = parsed.data;
  const feedback = parsed.data.feedback || null;

  let changed: string[] = [];
  try {
    const result = await db.transaction(async (tx) => {
      const [gs] = await tx.select().from(schema.groupSubmissions).where(eq(schema.groupSubmissions.id, found.gs.id)).for("update");
      const [assignment] = await tx.select({ maxPoints: schema.assignments.maxPoints }).from(schema.assignments).where(eq(schema.assignments.id, a.id)).for("share");
      if (!gs || !assignment) return "Group submission not found.";
      if (grade > assignment.maxPoints) return `Maximum is ${assignment.maxPoints} points.`;
      const [latest] = await tx
        .select({ at: schema.submissionVersions.submittedAt })
        .from(schema.submissionVersions)
        .where(eq(schema.submissionVersions.groupSubmissionId, gs.id))
        .orderBy(sql`${schema.submissionVersions.versionNumber} desc`)
        .limit(1);
      if (parsed.data.version && latest && new Date(parsed.data.version).getTime() !== latest.at.getTime())
        return "The group submitted a new version while you were grading. Reload to see the latest version.";

      await tx.update(schema.groupSubmissions).set({ grade, feedback, gradedAt: sql`now()`, gradedBy: user.id }).where(eq(schema.groupSubmissions.id, gs.id));

      // Link current members without a row for this assignment (joined after the last version).
      const members = await tx.select({ id: schema.groupMembers.userId }).from(schema.groupMembers).where(eq(schema.groupMembers.groupId, gs.groupId));
      const [mirror] = await tx
        .select({ text: schema.submissions.text, fileId: schema.submissions.fileId, submittedAt: schema.submissions.submittedAt })
        .from(schema.submissions)
        .where(eq(schema.submissions.groupSubmissionId, gs.id))
        .limit(1);
      if (members.length && mirror) {
        await tx
          .insert(schema.submissions)
          .values(members.map((m) => ({ assignmentId: a.id, studentId: m.id, groupSubmissionId: gs.id, ...mirror })))
          .onConflictDoNothing();
      }

      // Every linked member whose grade isn't individual gets the group's grade and feedback.
      const rows = await tx
        .select({ id: schema.submissions.id, studentId: schema.submissions.studentId, grade: schema.submissions.grade, feedback: schema.submissions.feedback })
        .from(schema.submissions)
        .where(and(eq(schema.submissions.groupSubmissionId, gs.id), eq(schema.submissions.individualGrade, false)))
        .for("update");
      const ids: string[] = [];
      for (const r of rows) {
        if (r.grade === grade && r.feedback === feedback) continue;
        await tx.update(schema.submissions).set({ grade, feedback, gradedAt: sql`now()`, gradedBy: user.id }).where(eq(schema.submissions.id, r.id));
        await tx.insert(schema.gradeEvents).values({ submissionId: r.id, graderId: user.id, oldGrade: r.grade, newGrade: grade, feedbackChanged: r.feedback !== feedback });
        ids.push(r.studentId);
      }
      return ids;
    });
    if (typeof result === "string") return { error: result };
    changed = result;
  } catch (err) {
    if (isIntegrityTrigger(err)) return { error: "The grade couldn't be saved (it may exceed the maximum, or the group changed meanwhile). Reload and try again." };
    throw err;
  }
  await audit(user.id, "grade_changed", `${course.code} ${course.term}: group "${groupName}" graded ${grade}/${a.maxPoints} on assignment ${a.id}`);

  const [released] = await db.select({ released: schema.assignments.gradesReleased }).from(schema.assignments).where(eq(schema.assignments.id, a.id));
  refresh();
  if (!released?.released) return { success: "Group grade saved. Grades for this assignment aren't released yet, so the members haven't been notified." };
  await notifyUsers(changed, { title: `${course.code}: "${a.title}" graded`, body: `${groupName}: ${grade} / ${a.maxPoints}`, link: `/student/assignments/${a.id}` });
  return { success: changed.length ? `Group grade saved and ${changed.length} member${changed.length === 1 ? "" : "s"} notified.` : "Group grade saved." };
}

const memberGradeInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("individual"),
    submissionId: uuid,
    grade: z.coerce.number().int("Whole points only.").min(0, "Grade can't be negative."),
    feedback: z.string().trim().max(5000).optional(),
    reason: z.string().trim().min(1, "Give a reason for the individual grade.").max(1000, "Keep the reason under 1000 characters."),
  }),
  z.object({
    mode: z.literal("group"),
    submissionId: uuid,
    reason: z.string().trim().min(1, "Give a reason for going back to the group's grade.").max(1000, "Keep the reason under 1000 characters."),
  }),
]);

/**
 * Sets one member's grade individually (with a reason, kept in the grade history), or
 * returns them to the group's grade. Only after the group has been graded.
 */
export async function setMemberGrade(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = memberGradeInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const input = parsed.data;
  const user = await requireInstructor();
  const [row] = await db
    .select({ s: schema.submissions, a: schema.assignments })
    .from(schema.submissions)
    .innerJoin(schema.assignments, eq(schema.assignments.id, schema.submissions.assignmentId))
    .where(eq(schema.submissions.id, input.submissionId));
  if (!row?.s.groupSubmissionId) return { error: "Group member not found." };
  const course = await courseForInstructor(user, row.a.courseId, "grade.edit");

  let after: { grade: number; changed: boolean } | string;
  try {
    after = await db.transaction(async (tx) => {
      const [gs] = await tx.select().from(schema.groupSubmissions).where(eq(schema.groupSubmissions.id, row.s.groupSubmissionId!)).for("update");
      const [current] = await tx.select().from(schema.submissions).where(eq(schema.submissions.id, row.s.id)).for("update");
      const [assignment] = await tx.select({ maxPoints: schema.assignments.maxPoints }).from(schema.assignments).where(eq(schema.assignments.id, row.a.id)).for("share");
      if (!gs || !current || !assignment) return "Group member not found.";
      if (gs.grade == null) return "Grade the group first; then you can set an individual grade for a member.";
      const next =
        input.mode === "individual"
          ? { grade: input.grade, feedback: input.feedback || null, individualGrade: true }
          : { grade: gs.grade, feedback: gs.feedback, individualGrade: false };
      if (next.grade > assignment.maxPoints) return `Maximum is ${assignment.maxPoints} points.`;
      if (current.grade === next.grade && current.feedback === next.feedback && current.individualGrade === next.individualGrade) return { grade: next.grade, changed: false };
      await tx.update(schema.submissions).set({ ...next, gradedAt: sql`now()`, gradedBy: user.id }).where(eq(schema.submissions.id, current.id));
      await tx.insert(schema.gradeEvents).values({
        submissionId: current.id,
        graderId: user.id,
        oldGrade: current.grade,
        newGrade: next.grade,
        feedbackChanged: current.feedback !== next.feedback,
        reason: input.mode === "individual" ? input.reason : `Back to the group's grade: ${input.reason}`,
      });
      return { grade: next.grade, changed: true };
    });
  } catch (err) {
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "The grade couldn't be saved. Reload and try again." };
    throw err;
  }
  if (typeof after === "string") return { error: after };
  if (!after.changed) return { success: "Nothing changed." };
  await audit(row.s.studentId, "grade_changed", `${course.code} ${course.term}: ${input.mode === "individual" ? "individual" : "group"} grade ${after.grade}/${row.a.maxPoints} on group assignment ${row.a.id}`, user.id);
  refresh();
  if (row.a.gradesReleased) {
    await notifyUsers([row.s.studentId], { title: `${course.code}: "${row.a.title}" grade updated`, body: `${after.grade} / ${row.a.maxPoints}`, link: `/student/assignments/${row.a.id}` });
  }
  return { success: input.mode === "individual" ? "Individual grade saved (reason kept in the grade history)." : "Back to the group's grade." };
}
