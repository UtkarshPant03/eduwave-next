/**
 * Course colours ("Bright Notebook", docs/DESIGN_SYSTEM.md). Each course stores one of eight
 * keys; the colours themselves live in CSS (`[data-course="<key>"]` blocks in globals.css,
 * one per theme) so they follow light/dark without inline styles. Components set only
 * `data-course={courseKey(color)}` and use the `bg-course`, `text-course-on`, `bg-course-tint`
 * and `text-course-ink` utilities. Kept outside "use server" files so server and client code
 * can import it.
 *
 * The values come from src/lib/tokens.json (copied from p3-team/design/tokens), which
 * tests/unit/tokens.test.ts checks for contrast, colour-vision distance and CSS sync.
 */
import { courseKey, type CourseColor } from "./course-keys";
import tokens from "./tokens.json";

export { COURSE_COLORS, courseKey, type CourseColor } from "./course-keys";

type Role = { solid: string; on: string; tint: string; ink: string };
type Palette = { label: string; pattern: string; light: Role; dark: Role };
const PALETTES = tokens.courses as unknown as Record<CourseColor, Palette>;

/** Display name for pickers ("violet" is shown as Magenta since the redesign). */
export const courseColorLabel = (color: string) => PALETTES[courseKey(color)].label;

/** Light and dark role values for a key (for places that can't use CSS, such as charts). */
export const coursePalette = (color: string) => PALETTES[courseKey(color)];

/**
 * Course pairs that are closer than 10 (CIEDE2000) under protan or deutan vision in at least
 * one theme. tests/unit/tokens.test.ts recomputes this list from the token file.
 */
export const CVD_CONFLICTS: readonly (readonly [CourseColor, CourseColor])[] = [["violet", "sky"]];

/** Fixed order in which a remapped course picks its replacement key. */
const REMAP_ORDER: readonly CourseColor[] = ["indigo", "teal", "amber", "emerald", "rose", "slate", "violet", "sky"];

/**
 * Per-student display keys (DESIGN_PLAN.md §4.3). Courses keep their stored key unless it
 * collides under colour-vision deficiency with a course already shown to this student; the
 * later course (in the given order, normally enrolment order) then gets the first unused key
 * in REMAP_ORDER that doesn't collide either. Deterministic and server-side; instructors and
 * admins see stored keys.
 */
export function displayColors<T extends { id: string; color: string }>(courses: readonly T[]): Map<string, CourseColor> {
  const stored = new Set(courses.map((c) => courseKey(c.color)));
  const shown: CourseColor[] = [];
  const out = new Map<string, CourseColor>();
  const clashes = (a: CourseColor, b: CourseColor) => CVD_CONFLICTS.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const ok = (k: CourseColor) => !shown.includes(k) && !shown.some((s) => clashes(s, k));
  for (const c of courses) {
    let key = courseKey(c.color);
    if (shown.some((s) => clashes(s, key))) {
      // Prefer a key none of this student's courses uses, so the remap never creates a duplicate.
      key = REMAP_ORDER.find((k) => ok(k) && !stored.has(k)) ?? REMAP_ORDER.find(ok) ?? key;
    }
    shown.push(key);
    out.set(c.id, key);
  }
  return out;
}

/** @deprecated Hex values for the old inline-style covers; use `data-course` and the course utilities. */
export const coverFor = (color: string) => {
  const p = coursePalette(color).light;
  return { from: p.solid, to: p.solid, accent: p.tint };
};
