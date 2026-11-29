/**
 * Design-system guard (docs/DESIGN_SYSTEM.md), run in CI next to lint: npm run lint:design
 *
 *  1. No `text-white` (or `#fff`-style white text) in components. Text on a filled colour
 *     uses its "on" token (text-on-primary, text-on-success, text-on-danger, text-course-on):
 *     the dark theme's fills are light, so white text on them fails contrast
 *     (white on the dark primary is 2.36:1).
 *  2. No inline course colours (`coverFor(` or `style={{ background: ... }}` with a course
 *     helper). Course colour comes from `data-course` so it follows the theme.
 *  3. Shape rule: a CourseChip is square; it never gets `rounded-full` (pills mean status).
 *  4. Phase 1b: semantic radius only, no text under 12.5 px, no negative tracking, no
 *     alpha status fills (tint/ink pairs instead).
 *
 * Exit code 1 with file:line for every violation.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx?|jsx?)$/.test(e.name)) files.push(p);
  }
})(root);

const rules = [
  { id: "on-colour", test: (l) => /\btext-white\b/.test(l), why: "use text-on-primary / text-on-success / text-on-danger / text-course-on instead of text-white" },
  { id: "white-text-hex", test: (l) => /\b(color|text)-\[#fff(fff)?\]/i.test(l), why: "use an on-* token instead of a literal white text colour" },
  { id: "inline-course-colour", test: (l, f) => !f.endsWith("course-colors.ts") && /\bcoverFor\(/.test(l), why: "set data-course={courseKey(color)} and use bg-course / bg-course-tint instead" },
  { id: "chip-shape", test: (l) => /<CourseChip\b[^>]*rounded-full/.test(l), why: "course chips are square (rounded-chip); pills are for status" },
  // Phase 1b migrations: keep them from coming back.
  { id: "radius", test: (l) => /(?<![\w-])(?:[a-z-]+:)*rounded(?:-[trbl]{1,2})?-(?:lg|xl|2xl|3xl)\b/.test(l), why: "use the semantic radius: rounded-chip, rounded-control, rounded-card or rounded-sheet" },
  { id: "tiny-text", test: (l) => /\btext-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]/.test(l), why: "text under 12.5 px: use text-floor (badges, chips, counts) or text-xs (13 px meta)" },
  { id: "tracking", test: (l) => /\btracking-(?:tight|tighter)\b/.test(l), why: "no negative letter-spacing (DESIGN_PLAN.md §4.4)" },
  { id: "alpha-tint", test: (l) => /\b(?:bg|border|ring)-(?:success|warning|danger|accent|primary|brand)\/\d+\b/.test(l), why: "use the tint/ink pairs (bg-success-tint text-success-ink, ...) instead of alpha fills" },
];

const problems = [];
for (const f of files) {
  const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
  lines.forEach((l, i) => {
    for (const r of rules) if (r.test(l, f)) problems.push(`${path.relative(path.dirname(root), f)}:${i + 1}  [${r.id}] ${r.why}`);
  });
}
if (problems.length) {
  console.error(`Design-system check failed (${problems.length}):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Design-system check passed (${files.length} files).`);
