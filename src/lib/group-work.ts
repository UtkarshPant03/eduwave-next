/**
 * Group submissions (4.8): one submission per group, any current member can hand in a new
 * version, and each version records who submitted it. Called by the student Server Action
 * `submitAssignment` after it has authorised the student (enrolled, activity open, window
 * open); this module re-checks group membership inside the transaction. The database
 * enforces the same rules (drizzle/0009_groups.sql).
 *
 * Each member gets an ordinary `submissions` row linked to the group submission: it mirrors
 * the latest version and carries the member's grade, so the gradebook, completion, grade
 * release and the student's grades page work unchanged.
 */
import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth/dal";
import type { checkUploads } from "@/lib/uploads";

type Uploads = Exclude<Awaited<ReturnType<typeof checkUploads>>, { error: string }>;
type Assignment = typeof schema.assignments.$inferSelect;

/** Thrown inside the transaction to roll back what was already written. */
class Refused extends Error {}

export async function submitForGroup(
  user: CurrentUser,
  assignment: Assignment,
  input: { text: string | null; keep: string[]; uploads: Uploads },
): Promise<{ error: string } | { first: boolean; versionNumber: number; groupName: string }> {
  const setId = assignment.groupSetId;
  if (!setId) return { error: "This isn't a group assignment." };
  const max = assignment.maxFiles;
  try {
    return await db.transaction(async (tx) => {
      // The student's current group in the assignment's set (locked: a membership change
      // can't slip in between this check and the version).
      const [membership] = await tx
        .select({ groupId: schema.groupMembers.groupId, name: schema.courseGroups.name })
        .from(schema.groupMembers)
        .innerJoin(schema.courseGroups, eq(schema.courseGroups.id, schema.groupMembers.groupId))
        .where(and(eq(schema.groupMembers.groupSetId, setId), eq(schema.groupMembers.userId, user.id)))
        .for("share", { of: schema.groupMembers });
      if (!membership) return { error: "You aren't in a group for this assignment yet, so you can't submit. Contact your course staff to be added to a group." };

      // Work already linked to another group's submission stays there (moved students).
      const [own] = await tx
        .select({ groupSubmissionId: schema.submissions.groupSubmissionId })
        .from(schema.submissions)
        .where(and(eq(schema.submissions.assignmentId, assignment.id), eq(schema.submissions.studentId, user.id)));

      // One submission per group: create it on the first version, then lock it (grading
      // takes the same lock, so no version can be added to work graded meanwhile).
      const inserted = await tx
        .insert(schema.groupSubmissions)
        .values({ assignmentId: assignment.id, groupId: membership.groupId })
        .onConflictDoNothing()
        .returning({ id: schema.groupSubmissions.id });
      const [gs] = await tx
        .select({ id: schema.groupSubmissions.id, grade: schema.groupSubmissions.grade })
        .from(schema.groupSubmissions)
        .where(and(eq(schema.groupSubmissions.assignmentId, assignment.id), eq(schema.groupSubmissions.groupId, membership.groupId)))
        .for("update");
      if (own?.groupSubmissionId && own.groupSubmissionId !== gs.id)
        throw new Refused("Your previous group already handed in this assignment, and your work and grade stay with that group. Contact your course staff if this needs to change.");
      if (gs.grade != null) throw new Refused("Your group's submission has already been graded and can't be changed.");

      // Files of the latest version: the only ones that may be kept.
      const [latest] = await tx
        .select({ id: schema.submissionVersions.id })
        .from(schema.submissionVersions)
        .where(eq(schema.submissionVersions.groupSubmissionId, gs.id))
        .orderBy(desc(schema.submissionVersions.versionNumber))
        .limit(1);
      const latestFiles = latest
        ? (await tx.select({ fileId: schema.submissionFiles.fileId }).from(schema.submissionFiles).where(eq(schema.submissionFiles.versionId, latest.id)).orderBy(asc(schema.submissionFiles.position))).map((r) => r.fileId)
        : [];
      const keep = new Set(input.keep);
      const kept = latestFiles.filter((id) => keep.has(id));
      if (kept.length + input.uploads.length > max) throw new Refused(`This assignment accepts at most ${max} file${max === 1 ? "" : "s"}. Remove some before adding more.`);
      if (!input.text && kept.length + input.uploads.length === 0) throw new Refused("Add some text or attach a file.");

      const added = input.uploads.length
        ? await tx
            .insert(schema.files)
            .values(input.uploads.map((u) => ({ courseId: assignment.courseId, uploaderId: user.id, size: u.data.length, ...u })))
            .returning({ id: schema.files.id })
        : [];
      const fileIds = [...kept, ...added.map((f) => f.id)];

      const [{ next }] = await tx
        .select({ next: sql<number>`coalesce(max(${schema.submissionVersions.versionNumber}), 0) + 1`.mapWith(Number) })
        .from(schema.submissionVersions)
        .where(eq(schema.submissionVersions.groupSubmissionId, gs.id));
      const [version] = await tx
        .insert(schema.submissionVersions)
        .values({ groupSubmissionId: gs.id, versionNumber: next, text: input.text, submittedBy: user.id })
        .returning({ id: schema.submissionVersions.id, submittedAt: schema.submissionVersions.submittedAt });
      if (fileIds.length) await tx.insert(schema.submissionFiles).values(fileIds.map((fileId, position) => ({ versionId: version.id, fileId, position })));

      // Every current member's own row mirrors the latest version. Members whose row is
      // linked to another group's submission (moved) are left alone.
      const members = await tx.select({ id: schema.groupMembers.userId }).from(schema.groupMembers).where(eq(schema.groupMembers.groupId, membership.groupId));
      const mirror = { text: input.text, fileId: fileIds[0] ?? null, submittedAt: version.submittedAt };
      await tx
        .insert(schema.submissions)
        .values(members.map((m) => ({ assignmentId: assignment.id, studentId: m.id, groupSubmissionId: gs.id, ...mirror })))
        .onConflictDoUpdate({
          target: [schema.submissions.assignmentId, schema.submissions.studentId],
          set: mirror,
          setWhere: sql`${schema.submissions.groupSubmissionId} = ${gs.id} and ${schema.submissions.grade} is null`,
        });
      return { first: inserted.length > 0, versionNumber: next, groupName: membership.name };
    });
  } catch (err) {
    if (err instanceof Refused) return { error: err.message };
    throw err;
  }
}
