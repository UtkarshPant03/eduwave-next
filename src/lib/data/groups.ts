/**
 * Groups and group assignments (4.8): queries. Callers authorise first (staff: course.view
 * to see groups, grade.edit to grade; students: courseForStudent). Students only ever get
 * their OWN groups and fellow members' names, never other groups' membership.
 */
import "server-only";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { SubmissionFile, SubmissionVersion } from "./assessments";

const { groupSets, courseGroups, groupMembers, groupSubmissions, submissions, submissionVersions, submissionFiles, files, users, enrollments } = schema;

export type GroupMember = { id: string; name: string; universityId: string | null };
export type GroupView = { id: string; name: string; members: GroupMember[]; submissions: number };
export type GroupSetView = { id: string; name: string; groups: GroupView[]; assignments: { id: string; title: string }[]; ungrouped: GroupMember[] };

/** Every group set of a course with its groups, members, and the assignments that use it (staff). */
export async function courseGroupSets(courseId: string): Promise<GroupSetView[]> {
  const [sets, groups, members, students, used, worked] = await Promise.all([
    db.select({ id: groupSets.id, name: groupSets.name }).from(groupSets).where(eq(groupSets.courseId, courseId)).orderBy(asc(groupSets.name)),
    db.select({ id: courseGroups.id, name: courseGroups.name, setId: courseGroups.groupSetId }).from(courseGroups).where(eq(courseGroups.courseId, courseId)).orderBy(asc(courseGroups.name)),
    db
      .select({ groupId: groupMembers.groupId, id: users.id, name: users.name, universityId: users.studentId })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .where(eq(groupMembers.courseId, courseId))
      .orderBy(asc(users.name)),
    courseStudents(courseId),
    db
      .select({ id: schema.assignments.id, title: schema.assignments.title, setId: schema.assignments.groupSetId })
      .from(schema.assignments)
      .where(and(eq(schema.assignments.courseId, courseId), isNotNull(schema.assignments.groupSetId)))
      .orderBy(asc(schema.assignments.dueAt)),
    db
      .select({ groupId: groupSubmissions.groupId, n: sql<number>`count(*)`.mapWith(Number) })
      .from(groupSubmissions)
      .innerJoin(courseGroups, eq(courseGroups.id, groupSubmissions.groupId))
      .where(eq(courseGroups.courseId, courseId))
      .groupBy(groupSubmissions.groupId),
  ]);
  const membersOf = new Map<string, GroupMember[]>();
  for (const { groupId, ...m } of members) membersOf.set(groupId, [...(membersOf.get(groupId) ?? []), m]);
  const workOf = new Map(worked.map((w) => [w.groupId, w.n]));
  return sets.map((s) => {
    const own = groups.filter((g) => g.setId === s.id).map((g) => ({ id: g.id, name: g.name, members: membersOf.get(g.id) ?? [], submissions: workOf.get(g.id) ?? 0 }));
    const grouped = new Set(own.flatMap((g) => g.members.map((m) => m.id)));
    return {
      id: s.id,
      name: s.name,
      groups: own,
      assignments: used.filter((a) => a.setId === s.id).map(({ id, title }) => ({ id, title })),
      ungrouped: students.filter((st) => !grouped.has(st.id)),
    };
  });
}

/** Students enrolled in a course (id, name, university id), by name. */
export function courseStudents(courseId: string): Promise<GroupMember[]> {
  return db
    .select({ id: users.id, name: users.name, universityId: users.studentId })
    .from(enrollments)
    .innerJoin(users, eq(users.id, enrollments.userId))
    .where(and(eq(enrollments.courseId, courseId), eq(users.role, "student")))
    .orderBy(asc(users.name));
}

/** Sets and groups of a course, for selects (assignment builder, restrictions, filters). */
export async function groupChoices(courseId: string) {
  const [sets, groups] = await Promise.all([
    db.select({ id: groupSets.id, name: groupSets.name }).from(groupSets).where(eq(groupSets.courseId, courseId)).orderBy(asc(groupSets.name)),
    db
      .select({ id: courseGroups.id, name: courseGroups.name, setId: courseGroups.groupSetId, setName: groupSets.name })
      .from(courseGroups)
      .innerJoin(groupSets, eq(groupSets.id, courseGroups.groupSetId))
      .where(eq(courseGroups.courseId, courseId))
      .orderBy(asc(groupSets.name), asc(courseGroups.name)),
  ]);
  return { sets, groups };
}

/** Current members (user ids) of one group of a course; null if the group isn't in the course. */
export async function groupMemberIds(courseId: string, groupId: string): Promise<Set<string> | null> {
  const group = await db.query.courseGroups.findFirst({ where: (g, { and, eq }) => and(eq(g.id, groupId), eq(g.courseId, courseId)), columns: { id: true } });
  if (!group) return null;
  const rows = await db.select({ id: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, group.id));
  return new Set(rows.map((r) => r.id));
}

/** A student's own groups in a course with their fellow members' names (nothing about other groups). */
export async function studentGroups(courseId: string, userId: string) {
  const mine = await db
    .select({ groupId: groupMembers.groupId, groupName: courseGroups.name, setName: groupSets.name })
    .from(groupMembers)
    .innerJoin(courseGroups, eq(courseGroups.id, groupMembers.groupId))
    .innerJoin(groupSets, eq(groupSets.id, groupMembers.groupSetId))
    .where(and(eq(groupMembers.courseId, courseId), eq(groupMembers.userId, userId)))
    .orderBy(asc(groupSets.name));
  if (mine.length === 0) return [];
  const members = await db
    .select({ groupId: groupMembers.groupId, id: users.id, name: users.name })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(inArray(groupMembers.groupId, mine.map((g) => g.groupId)))
    .orderBy(asc(users.name));
  return mine.map((g) => ({ ...g, members: members.filter((m) => m.groupId === g.groupId).map(({ id, name }) => ({ id, name, you: id === userId })) }));
}

/* =========================== group submissions =========================== */

export type GroupVersion = SubmissionVersion & { submittedBy: string | null };

/** Versions (oldest first) of group submissions, with files and who handed each one in. */
export async function groupVersionsOf(groupSubmissionIds: string[]): Promise<Map<string, GroupVersion[]>> {
  const out = new Map<string, GroupVersion[]>();
  if (groupSubmissionIds.length === 0) return out;
  const [versions, fileRows] = await Promise.all([
    db
      .select({
        id: submissionVersions.id,
        groupSubmissionId: submissionVersions.groupSubmissionId,
        versionNumber: submissionVersions.versionNumber,
        text: submissionVersions.text,
        submittedAt: submissionVersions.submittedAt,
        submittedBy: users.name,
      })
      .from(submissionVersions)
      .leftJoin(users, eq(users.id, submissionVersions.submittedBy))
      .where(inArray(submissionVersions.groupSubmissionId, groupSubmissionIds))
      .orderBy(asc(submissionVersions.versionNumber)),
    db
      .select({ versionId: submissionFiles.versionId, id: files.id, name: files.name, size: files.size, mimeType: files.mimeType })
      .from(submissionFiles)
      .innerJoin(submissionVersions, eq(submissionVersions.id, submissionFiles.versionId))
      .innerJoin(files, eq(files.id, submissionFiles.fileId))
      .where(inArray(submissionVersions.groupSubmissionId, groupSubmissionIds))
      .orderBy(asc(submissionFiles.position)),
  ]);
  const filesBy = new Map<string, SubmissionFile[]>();
  for (const { versionId, ...f } of fileRows) filesBy.set(versionId, [...(filesBy.get(versionId) ?? []), f]);
  for (const v of versions) {
    if (!v.groupSubmissionId) continue;
    out.set(v.groupSubmissionId, [
      ...(out.get(v.groupSubmissionId) ?? []),
      { id: v.id, versionNumber: v.versionNumber, text: v.text, submittedAt: v.submittedAt, files: filesBy.get(v.id) ?? [], submittedBy: v.submittedBy },
    ]);
  }
  return out;
}

/**
 * Which group submission a student sees for a group assignment:
 * 1. the one their own row is linked to (fixed forever, even if they moved groups since);
 * 2. otherwise that of the group they are in now (null until the group submits);
 * 3. no group in the set: nothing (they can't submit).
 */
export async function studentGroupWork(assignment: { id: string; groupSetId: string | null }, userId: string) {
  if (!assignment.groupSetId) return null;
  const own = await db.query.submissions.findFirst({ where: (s, { and, eq }) => and(eq(s.assignmentId, assignment.id), eq(s.studentId, userId)) });
  const current = await db
    .select({ id: courseGroups.id, name: courseGroups.name })
    .from(groupMembers)
    .innerJoin(courseGroups, eq(courseGroups.id, groupMembers.groupId))
    .where(and(eq(groupMembers.groupSetId, assignment.groupSetId), eq(groupMembers.userId, userId)));
  const currentGroup = current[0] ?? null;

  let groupSubmission: typeof groupSubmissions.$inferSelect | null = null;
  if (own?.groupSubmissionId) groupSubmission = (await db.query.groupSubmissions.findFirst({ where: (g, { eq }) => eq(g.id, own.groupSubmissionId!) })) ?? null;
  else if (currentGroup)
    groupSubmission = (await db.query.groupSubmissions.findFirst({ where: (g, { and, eq }) => and(eq(g.assignmentId, assignment.id), eq(g.groupId, currentGroup.id)) })) ?? null;

  const groupId = groupSubmission?.groupId ?? currentGroup?.id ?? null;
  const group = groupId ? ((await db.query.courseGroups.findFirst({ where: (g, { eq }) => eq(g.id, groupId), columns: { id: true, name: true } })) ?? null) : null;
  const members = groupId
    ? await db
        .select({ id: users.id, name: users.name })
        .from(groupMembers)
        .innerJoin(users, eq(users.id, groupMembers.userId))
        .where(eq(groupMembers.groupId, groupId))
        .orderBy(asc(users.name))
    : [];
  // Moved: their work for this assignment stays with the group they were in when it was handed in.
  const moved = Boolean(own?.groupSubmissionId && groupSubmission && groupSubmission.groupId !== currentGroup?.id);
  const versions = groupSubmission ? ((await groupVersionsOf([groupSubmission.id])).get(groupSubmission.id) ?? []) : [];
  return { own: own ?? null, group, currentGroup, members, groupSubmission, versions, moved, canSubmit: Boolean(currentGroup) && !moved };
}

/**
 * Staff grading view of a group assignment: each group of the set with its current members,
 * its submission (versions, grade, feedback) and every member row linked to it (each
 * student's resulting grade, individual or not), plus enrolled students in no group.
 */
export async function groupGradingView(assignment: { id: string; courseId: string; groupSetId: string }) {
  const [groups, members, subs, linked, students] = await Promise.all([
    db.select({ id: courseGroups.id, name: courseGroups.name }).from(courseGroups).where(eq(courseGroups.groupSetId, assignment.groupSetId)).orderBy(asc(courseGroups.name)),
    db
      .select({ groupId: groupMembers.groupId, id: users.id, name: users.name, universityId: users.studentId })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .where(eq(groupMembers.groupSetId, assignment.groupSetId))
      .orderBy(asc(users.name)),
    db.select().from(groupSubmissions).where(eq(groupSubmissions.assignmentId, assignment.id)),
    db
      .select({
        submissionId: submissions.id,
        groupSubmissionId: submissions.groupSubmissionId,
        studentId: users.id,
        name: users.name,
        universityId: users.studentId,
        grade: submissions.grade,
        feedback: submissions.feedback,
        individual: submissions.individualGrade,
      })
      .from(submissions)
      .innerJoin(users, eq(users.id, submissions.studentId))
      .where(and(eq(submissions.assignmentId, assignment.id), isNotNull(submissions.groupSubmissionId)))
      .orderBy(asc(users.name)),
    courseStudents(assignment.courseId),
  ]);
  const versions = await groupVersionsOf(subs.map((s) => s.id));
  // Reasons of individual grade changes (newest last), per member row.
  const events = linked.length
    ? await db
        .select({ submissionId: schema.gradeEvents.submissionId, reason: schema.gradeEvents.reason, newGrade: schema.gradeEvents.newGrade, createdAt: schema.gradeEvents.createdAt, grader: users.name })
        .from(schema.gradeEvents)
        .innerJoin(users, eq(users.id, schema.gradeEvents.graderId))
        .where(and(inArray(schema.gradeEvents.submissionId, linked.map((l) => l.submissionId)), isNotNull(schema.gradeEvents.reason)))
        .orderBy(asc(schema.gradeEvents.createdAt))
    : [];
  const grouped = new Set(members.map((m) => m.id));
  return {
    groups: groups.map((g) => {
      const sub = subs.find((s) => s.groupId === g.id) ?? null;
      const current = members.filter((m) => m.groupId === g.id).map((m) => ({ id: m.id, name: m.name, universityId: m.universityId }));
      const currentIds = new Set(current.map((m) => m.id));
      return {
        ...g,
        members: current,
        submission: sub,
        versions: sub ? (versions.get(sub.id) ?? []) : [],
        // Rows linked to this group's submission; `moved` = no longer in this group.
        memberGrades: sub
          ? linked
              .filter((l) => l.groupSubmissionId === sub.id)
              .map((l) => ({ ...l, moved: !currentIds.has(l.studentId), reasons: events.filter((e) => e.submissionId === l.submissionId) }))
          : [],
      };
    }),
    ungrouped: students.filter((s) => !grouped.has(s.id)),
  };
}
