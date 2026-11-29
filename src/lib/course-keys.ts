/**
 * The eight stored course-colour keys. Kept apart from course-colors.ts (which reads the
 * token JSON) so client components can use them without bundling the token file.
 */
export const COURSE_COLORS = ["indigo", "teal", "violet", "amber", "rose", "sky", "emerald", "slate"] as const;
export type CourseColor = (typeof COURSE_COLORS)[number];

export const isCourseColor = (c: string): c is CourseColor => (COURSE_COLORS as readonly string[]).includes(c);

/** A stored colour as a known key (unknown values fall back to indigo, as before). */
export const courseKey = (color: string): CourseColor => (isCourseColor(color) ? color : "indigo");
