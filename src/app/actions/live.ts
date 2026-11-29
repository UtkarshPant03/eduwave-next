"use server";

/**
 * Live classes (5.0): taking attendance from a live class's captured participation.
 * The proposal is only a starting point: staff review the sheet and save it through the
 * existing attendance flow (saveAttendance), so the history and corrections apply.
 */
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, schema } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { firstIssue, type FormState } from "@/lib/form";

const input = z
  .object({
    liveId: z.uuid(),
    unit: z.enum(["minutes", "percent"], "Choose minutes or % of the class."),
    // No default (D3): staff choose the minimum every time.
    value: z.coerce.number({ message: "Enter the minimum." }).int("Use a whole number."),
  })
  .refine((v) => (v.unit === "minutes" ? v.value >= 1 && v.value <= 1440 : v.value >= 1 && v.value <= 100), {
    message: "The minimum must be 1–1440 minutes or 1–100% of the class.",
  });

/** Opens an attendance sheet for a live class, with marks proposed from who was there. */
export async function createAttendanceFromLive(_: FormState, formData: FormData): Promise<FormState> {
  const p = input.safeParse(Object.fromEntries(formData));
  if (!p.success) return { error: firstIssue(p.error) };
  const user = await requireInstructor();
  const live = await db.query.liveSessions.findFirst({ where: (l, { eq }) => eq(l.id, p.data.liveId) });
  if (!live) return { error: "Live class not found." };
  const course = await courseForInstructor(user, live.courseId, "attendance.mark");
  if (live.startsAt.getTime() > Date.now()) return { error: "This live class hasn't started yet." };
  const [row] = await db
    .insert(schema.attendanceSessions)
    .values({
      courseId: course.id,
      liveSessionId: live.id,
      heldAt: live.startsAt,
      topic: live.title,
      createdBy: user.id,
      liveMinMinutes: p.data.unit === "minutes" ? p.data.value : null,
      liveMinPercent: p.data.unit === "percent" ? p.data.value : null,
    })
    .returning({ id: schema.attendanceSessions.id });
  redirect(`/instructor/courses/${course.id}/attendance/${row.id}`);
}
