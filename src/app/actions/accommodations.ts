"use server";

/**
 * University-wide quiz extra time per student (4.10, SPEC-7 7a).
 *
 * Needs `accommodation.manage`: administrators, and a department role only if it is granted
 * in src/lib/auth/capabilities.ts (none by default). Checked here on every call
 * (canManageAccommodation); a caller without it gets the same answer as for an unknown
 * student, so student ids can't be probed. Every change takes a reason; the database copies
 * it into `accommodation_events` (trigger, append-only). Removing sets the multiplier and the
 * note to NULL (the row stays, so its history does).
 *
 * The audit log records only the multiplier, never the note or the reason (they can describe
 * a disability or a medical condition; they stay in the accommodation tables).
 */
import { refresh } from "next/cache";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { canManageAccommodation } from "@/lib/auth/accommodations";
import { requireUser } from "@/lib/auth/dal";
import { isCheckViolation, isIntegrityTrigger } from "@/lib/db-errors";
import { firstIssue, type FormState } from "@/lib/form";
import { formatMultiplier, MAX_TIME_MULTIPLIER, MIN_TIME_MULTIPLIER } from "@/lib/overrides";

const NOT_FOUND = "Student not found.";
const reason = z.string().trim().min(1, "Give a reason (it is kept in the history).").max(1000, "The reason is at most 1,000 characters.");
const multiplierMsg = `The multiplier is a number from ${MIN_TIME_MULTIPLIER} to ${MAX_TIME_MULTIPLIER}, with at most two decimals (for example 1.25).`;
const multiplier = z
  .string()
  .trim()
  .regex(/^\d(\.\d{1,2})?$/, multiplierMsg)
  .transform(Number)
  .pipe(z.number().min(MIN_TIME_MULTIPLIER, multiplierMsg).max(MAX_TIME_MULTIPLIER, multiplierMsg));

const saveInput = z.object({
  studentId: z.uuid(NOT_FOUND),
  timeMultiplier: multiplier,
  note: z
    .string()
    .trim()
    .max(500, "The note is at most 500 characters.")
    .optional()
    .transform((s) => s || null),
  reason,
});

/** The student, if the caller may manage their accommodation; otherwise null (same answer for both). */
async function managedStudent(studentId: string) {
  const user = await requireUser();
  const student = await db.query.users.findFirst({ where: (u, { eq }) => eq(u.id, studentId), columns: { id: true, role: true, name: true } });
  if (!student || student.role !== "student" || !(await canManageAccommodation(user, student.id))) return { user, student: null };
  return { user, student };
}

/** Sets or changes a student's extra time (and the optional note for staff). */
export async function saveAccommodation(_: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const parsed = saveInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const a = parsed.data;
  const { user, student } = await managedStudent(a.studentId);
  if (!student) return { error: NOT_FOUND };
  const values = { timeMultiplier: a.timeMultiplier, note: a.note, reason: a.reason, setBy: user.id };
  try {
    await db
      .insert(schema.studentAccommodations)
      .values({ userId: student.id, ...values })
      .onConflictDoUpdate({ target: schema.studentAccommodations.userId, set: values });
  } catch (err) {
    if (isIntegrityTrigger(err) || isCheckViolation(err)) return { error: "The database refused this change (values out of range)." };
    throw err;
  }
  await audit(student.id, "accommodation_changed", `quiz extra time ${formatMultiplier(a.timeMultiplier)}`, user.id);
  refresh();
  return { success: `Extra time saved: ${formatMultiplier(a.timeMultiplier)} the time limit of every timed quiz.` };
}

const removeInput = z.object({ studentId: z.uuid(NOT_FOUND), reason });

/** Removes a student's extra time (the row and its history stay). */
export async function removeAccommodation(_: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const parsed = removeInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { user, student } = await managedStudent(parsed.data.studentId);
  if (!student) return { error: NOT_FOUND };
  const removed = await db
    .update(schema.studentAccommodations)
    .set({ timeMultiplier: null, note: null, reason: parsed.data.reason, setBy: user.id })
    .where(and(eq(schema.studentAccommodations.userId, student.id), isNotNull(schema.studentAccommodations.timeMultiplier)))
    .returning({ id: schema.studentAccommodations.userId });
  if (removed.length === 0) return { error: "This student has no extra time to remove." };
  await audit(student.id, "accommodation_changed", "quiz extra time removed", user.id);
  refresh();
  return { success: "Extra time removed." };
}
