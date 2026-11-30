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
