/**
 * Page gate for student activity pages (4.7), kept apart from availability.ts so that
 * module has no Next.js imports (scripts and tests can load it).
 */
import "server-only";
import { notFound } from "next/navigation";
import { courseForStudent } from "@/lib/access";
import type { CurrentUser } from "@/lib/auth/dal";
import { findActivity, studentItemAccess } from "./availability";

/**
 * For a student activity page: the activity (of the expected kind) in a course the student
 * is enrolled in, and whether they may use it. Hidden = 404, exactly like a missing id.
 */
export async function studentActivityGate(user: CurrentUser, kind: "assignment" | "quiz", id: string) {
  const activity = await findActivity(id);
  if (!activity || activity.kind !== kind) notFound();
  const course = await courseForStudent(user, activity.courseId);
  const access = await studentItemAccess(course.id, user.id, activity);
  if (access.hidden) notFound();
  return { course, activity, access };
}
