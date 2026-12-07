/**
 * Course-level permissions: what each course-staff role may do.
 *
 * Authorization asks "may this user do X in this course?" (a capability), never "is
 * this user an instructor?". New roles are added here, in one place; every action names
 * the capability it needs (see courseForInstructor in src/lib/access.ts).
 *
 * Pure module (no database access): unit-tested in tests/unit/logic.test.ts.
 */
export type CourseStaffRole = "coordinator" | "instructor" | "teaching_assistant";

export type CourseCapability =
  | "course.view" // open the course as staff, see participants
  | "course.manage" // settings, sections, materials, activities, enrolment, live classes
  | "grade.view" // gradebook, analytics, exports
  | "grade.edit" // grade submissions
  | "discussion.moderate" // pin, lock, delete posts; post announcements
  | "staff.manage" // add and remove course staff (coordinators)
  | "attendance.mark" // take attendance
  | "attendance.approve" // decide students' correction requests
  | "live.moderate" // 5.0: join live classes as a moderator (configured Jitsi with tokens)
  | "board.draw" // 5.1: draw on the course's boards (creating and managing them needs course.manage)
  | "chat.reply"; // 5.2: read and answer students' private doubts (one shared inbox per course)

const TEACHING: readonly CourseCapability[] = [
  "course.view",
  "course.manage",
  "grade.view",
  "grade.edit",
  "discussion.moderate",
  "attendance.mark",
  "attendance.approve",
  "live.moderate",
  "board.draw",
  "chat.reply",
];

const CAPABILITIES: Record<CourseStaffRole, ReadonlySet<CourseCapability>> = {
  // Coordinators also decide who teaches the course.
  coordinator: new Set<CourseCapability>([...TEACHING, "staff.manage"]),
  instructor: new Set(TEACHING),
  // Teaching assistants help with marking and the forum, but can't change the course.
  // They may take attendance, but corrections are decided by the course's instructors.
  // All course staff moderate live classes (the spec: "marks course staff as moderators").
  // TAs may draw on course boards (they help in class) but not create, delete or publish them.
  // 5.2: all course staff share the course's doubt inbox (owner's decision), TAs included.
  teaching_assistant: new Set<CourseCapability>(["course.view", "grade.view", "grade.edit", "discussion.moderate", "attendance.mark", "live.moderate", "board.draw", "chat.reply"]),
};

export function staffCan(role: CourseStaffRole | null | undefined, capability: CourseCapability): boolean {
  return role != null && CAPABILITIES[role].has(capability);
}

export const STAFF_ROLE_LABEL: Record<CourseStaffRole, string> = {
  coordinator: "Course coordinator",
  instructor: "Instructor",
  teaching_assistant: "Teaching assistant",
};

/* ======================= university-level capabilities (4.10, SPEC-7 7a) ======================= */

/**
 * Capabilities that aren't about one course. University administrators hold every one of
 * them; a department role (role_assignments) holds only what is listed below, and only for
 * the students of its own department (placed in a class section of one of its programmes).
 */
export type UniversityCapability =
  | "accommodation.manage"; // set or remove a student's university-wide quiz extra time (and its staff note)

export type DepartmentRole = "department_admin" | "hod" | "dean";

/**
 * Default (owner's brief): accommodations are set by administrators only, so no department
 * role has `accommodation.manage`. To let heads of department or deans set them for their
 * own department's students, add it here (e.g. `hod: new Set(["accommodation.manage"])`):
 * the server actions already check the department; the admin pages are the only UI today.
 */
const DEPARTMENT_CAPABILITIES: Record<DepartmentRole, ReadonlySet<UniversityCapability>> = {
  department_admin: new Set(),
  hod: new Set(),
  dean: new Set(),
};

export function departmentRoleCan(role: DepartmentRole | null | undefined, capability: UniversityCapability): boolean {
  return role != null && DEPARTMENT_CAPABILITIES[role].has(capability);
}

/** Department roles holding a capability (none = only administrators). */
export function departmentRolesWith(capability: UniversityCapability): DepartmentRole[] {
  return (Object.keys(DEPARTMENT_CAPABILITIES) as DepartmentRole[]).filter((r) => DEPARTMENT_CAPABILITIES[r].has(capability));
}
