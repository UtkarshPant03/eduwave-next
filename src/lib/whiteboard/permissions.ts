/**
 * Who may do what on a course board (5.1). Pure: the caller looks up the viewer's relation to the
 * board's course (src/lib/data/shared.ts getBoardForUser) and this decides. The SAME decision is
 * used for the page, the save action and the relay token, so they can't disagree.
 *
 * - Open (see the board, get a view token): the course's staff (any staff role) and students
 *   enrolled in the PUBLISHED course. Nobody else, admins included (they are not course members;
 *   the spec: "only the course's staff and enrolled students can open a course board").
 * - Draw (edit token, saves accepted): staff with `board.draw` (all staff roles, TAs included);
 *   students only on a collaborative board (`student_access = 'edit'`).
 * - Manage (rename, change student access, delete, link to a live class, publish a snapshot):
 *   staff with `course.manage` (not TAs).
 */
import { type CourseStaffRole, staffCan } from "../auth/capabilities";

export type StudentAccess = "view" | "edit";

export type BoardViewer =
  | { kind: "staff"; role: CourseStaffRole }
  | { kind: "student" } // enrolled in the published course
  | { kind: "none" };

export type BoardAccess = { open: boolean; edit: boolean; manage: boolean };

export function courseBoardAccess(viewer: BoardViewer, studentAccess: StudentAccess): BoardAccess {
  if (viewer.kind === "staff") return { open: true, edit: staffCan(viewer.role, "board.draw"), manage: staffCan(viewer.role, "course.manage") };
  if (viewer.kind === "student") return { open: true, edit: studentAccess === "edit", manage: false };
  return { open: false, edit: false, manage: false };
}

export const STUDENT_ACCESS_LABEL: Record<StudentAccess, string> = {
  view: "View only for students",
  edit: "Collaborative: students can draw",
};
