/**
 * Who may set a student's university-wide quiz extra time (4.10, SPEC-7 7a).
 *
 * University administrators always may. A department role (department administrator, HOD,
 * dean) may only if `accommodation.manage` is granted to that role in
 * src/lib/auth/capabilities.ts (none is, by default: owner's brief), and then only for a
 * student placed in a class section of a programme of that department (any term).
 * Everyone else (course staff, teaching assistants, students) is refused. Fails closed.
 */
import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { departmentRolesWith } from "./capabilities";
import type { CurrentUser } from "./dal";

export async function canManageAccommodation(user: CurrentUser, studentId: string): Promise<boolean> {
  if (user.role === "admin") return true;
  if (user.role !== "instructor") return false;
  const roles = departmentRolesWith("accommodation.manage");
  if (roles.length === 0) return false;
  const { roleAssignments, studentSections, classSections, batches, programmes } = schema;
  const depts = await db
    .select({ id: roleAssignments.departmentId })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.userId, user.id), inArray(roleAssignments.role, roles)));
  if (depts.length === 0) return false;
  const [placed] = await db
    .select({ id: studentSections.studentId })
    .from(studentSections)
    .innerJoin(classSections, eq(classSections.id, studentSections.sectionId))
    .innerJoin(batches, eq(batches.id, classSections.batchId))
    .innerJoin(programmes, eq(programmes.id, batches.programmeId))
    .where(and(eq(studentSections.studentId, studentId), inArray(programmes.departmentId, depts.map((d) => d.id))))
    .limit(1);
  return placed != null;
}
