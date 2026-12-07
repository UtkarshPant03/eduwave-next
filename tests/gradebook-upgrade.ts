/**
 * Spec 3, criterion 7: "After the upgrade every existing course is in points mode with the
 * default scale and all items released: every gradebook number, letter and GPA is identical
 * to before." This script proves it on seeded data by comparing a snapshot taken with the
 * code BEFORE migration 0007 against a snapshot taken AFTER it, on the same database.
 *
 *   1. Check out the previous release (e.g. c4811573) in a scratch folder, link node_modules,
 *      then on a THROWAWAY database (PGLITE_DIR outside the repo):
 *        PGLITE_DIR=<dir> npm run db:migrate && PGLITE_DIR=<dir> npm run db:seed
 *        PGLITE_DIR=<dir> GRADEBOOK_SNAPSHOT=before.json GRADEBOOK_OLD=1 \
 *          npx tsx --conditions=react-server tests/gradebook-upgrade.ts dump
 *      (copy this file into the old tree's tests/ folder first; it uses the old API when
 *      GRADEBOOK_OLD=1.)
 *   2. In this tree, on the SAME database (no reseed): migrate, then compare:
 *        PGLITE_DIR=<dir> npm run db:migrate
 *        PGLITE_DIR=<dir> GRADEBOOK_SNAPSHOT=before.json \
 *          npx tsx --conditions=react-server tests/gradebook-upgrade.ts compare
 *
 * The snapshot holds, for every course and student: each item's earned/possible/status, the
 * course total (earned, possible, percent), the letter and grade points, and each student's
 * credit-weighted GPA as the grades page computes it. `compare` also checks that every course
 * is in points mode, has the default 10-point scale, and that every item is released and
 * uncategorised, and that the student-facing view equals the staff view.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { db, schema } from "../src/db";
import { gradebook } from "../src/lib/data/gradebook";

const OLD = process.env.GRADEBOOK_OLD === "1";
const FILE = process.env.GRADEBOOK_SNAPSHOT ?? "gradebook-snapshot.json";
const mode = process.argv[2];

type Snapshot = Record<string, { cells: Record<string, unknown>; total: unknown }>; // "course|student" → values
type Gpa = Record<string, number | null>;

// The old signature is gradebook(courseId, onlyStudentId?); the new one takes an audience.
type AnyBook = { items: { id: string; kind: string; title: string; possible: number }[]; rows: { student: { id: string; studentId: string | null }; cells: Record<string, { earned: number | null; possible: number; counted: boolean; status: string }>; total: { earned: number; possible: number; percent: number | null; letter: { letter: string; points: number } | null } }[] };
async function book(courseId: string, studentId: string | null, audience: "staff" | "student"): Promise<AnyBook> {
  const call = gradebook as unknown as (c: string, a: unknown, b?: unknown) => Promise<AnyBook>;
  if (OLD) return call(courseId, studentId ?? undefined);
  return call(courseId, studentId ? { audience, studentId } : { audience });
}

async function snapshot(audience: "staff" | "student") {
  const courses = await db.select({ id: schema.courses.id, code: schema.courses.code, credits: schema.courses.credits }).from(schema.courses);
  const snap: Snapshot = {};
  const perStudent = new Map<string, { credits: number; points: number }[]>();
  for (const c of courses.sort((a, b) => a.code.localeCompare(b.code))) {
    const enrolled = await db.select({ id: schema.enrollments.userId }).from(schema.enrollments).where(eqCourse(c.id));
    const ids = audience === "staff" ? [null] : enrolled.map((e) => e.id);
    for (const sid of ids) {
      const b = await book(c.id, sid, audience);
      const title = new Map(b.items.map((i) => [i.id, `${i.kind}:${i.title}`]));
      for (const r of b.rows) {
        snap[`${c.code}|${r.student.studentId}`] = {
          cells: Object.fromEntries(
            Object.entries(r.cells)
              .map(([id, x]) => [title.get(id) ?? id, { earned: x.earned, possible: x.possible, counted: x.counted, status: x.status }] as const)
              .sort(([a], [b2]) => a.localeCompare(b2)),
          ),
          total: { earned: r.total.earned, possible: r.total.possible, percent: r.total.percent, letter: r.total.letter?.letter ?? null, points: r.total.letter?.points ?? null },
        };
        if (r.total.letter) perStudent.set(r.student.studentId ?? r.student.id, [...(perStudent.get(r.student.studentId ?? r.student.id) ?? []), { credits: c.credits, points: r.total.letter.points }]);
      }
    }
  }
  // GPA exactly as the grades page computes it: credit-weighted over courses with a letter.
  const gpa: Gpa = {};
  for (const [student, list] of perStudent) {
    const credits = list.reduce((s, x) => s + x.credits, 0);
    gpa[student] = credits ? list.reduce((s, x) => s + x.points * x.credits, 0) / credits : null;
  }
  return { snap, gpa };
}

import { eq } from "drizzle-orm";
const eqCourse = (id: string) => eq(schema.enrollments.courseId, id);

async function main() {
  if (mode === "dump") {
    const { snap, gpa } = await snapshot(OLD ? "student" : "student");
    writeFileSync(FILE, JSON.stringify({ snap, gpa }, null, 1));
    console.log(`dumped ${Object.keys(snap).length} course/student rows and ${Object.keys(gpa).length} GPAs to ${FILE}`);
    process.exit(0);
  }
  if (mode !== "compare") throw new Error("usage: gradebook-upgrade.ts dump|compare");
  const before = JSON.parse(readFileSync(FILE, "utf8")) as { snap: Snapshot; gpa: Gpa };
  const results: { name: string; ok: boolean }[] = [];
  const check = (name: string, ok: boolean, detail = "") => {
    results.push({ name, ok });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
  };

  const courses = await db.query.courses.findMany({ columns: { id: true, code: true, gradeTotalMethod: true } });
  check("every existing course is in points mode", courses.every((c) => c.gradeTotalMethod === "points"), courses.filter((c) => c.gradeTotalMethod !== "points").map((c) => c.code).join());
  const bands = await db.select().from(schema.gradeBands);
  const defaults = ["O:90:10", "A+:80:9", "A:70:8", "B+:60:7", "B:50:6", "C:45:5", "P:40:4", "F:0:0"].join();
  const badScale = courses.filter((c) => bands.filter((b) => b.courseId === c.id).sort((a, b2) => b2.minPercent - a.minPercent).map((b) => `${b.letter}:${b.minPercent}:${b.points}`).join() !== defaults);
  check("every existing course has the default 10-point scale", badScale.length === 0, badScale.map((c) => c.code).join());
  const [asg, qz] = await Promise.all([db.select().from(schema.assignments), db.select().from(schema.quizzes)]);
  check("every assignment and quiz is released and uncategorised", [...asg, ...qz].every((x) => x.gradesReleased && x.gradeCategoryId === null), `${asg.length} assignments, ${qz.length} quizzes`);
  check("no category, override or override history exists after the upgrade", (await db.$count(schema.gradeCategories)) === 0 && (await db.$count(schema.gradeOverrides)) === 0 && (await db.$count(schema.gradeOverrideEvents)) === 0);

  for (const audience of ["student", "staff"] as const) {
    const after = await snapshot(audience);
    const wanted = audience === "student" ? Object.keys(before.snap) : [];
    if (audience === "student") {
      const diffs = wanted.filter((k) => JSON.stringify(after.snap[k]) !== JSON.stringify(before.snap[k]));
      check(`student view: ${wanted.length} course/student gradebooks (cells, totals, letters, points) identical to before`, wanted.length > 20 && diffs.length === 0, diffs.slice(0, 3).map((k) => `${k}: ${JSON.stringify(before.snap[k])} -> ${JSON.stringify(after.snap[k])}`).join("\n"));
      const gpaDiff = Object.keys(before.gpa).filter((s) => after.gpa[s] !== before.gpa[s]);
      check(`GPA of all ${Object.keys(before.gpa).length} students identical to before (exact)`, Object.keys(before.gpa).length > 5 && gpaDiff.length === 0, gpaDiff.map((s) => `${s}: ${before.gpa[s]} -> ${after.gpa[s]}`).join("; "));
    } else {
      // Staff view: same numbers as the per-student view (only the student keys matter here).
      const studentSide = (await snapshot("student")).snap;
      const diffs = Object.keys(after.snap).filter((k) => JSON.stringify(after.snap[k]) !== JSON.stringify(studentSide[k]));
      check("staff view equals each student's own view (nothing is hidden by default)", Object.keys(after.snap).length > 20 && diffs.length === 0, diffs.slice(0, 3).join("; "));
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("FAIL  unexpected error:", err);
  process.exit(1);
});
