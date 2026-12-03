/**
 * Upgrade-safety snapshot for 0007 (gradebook). Run against a database migrated and seeded
 * at the OLD commit, then again after checking out the new commit and migrating the SAME
 * directory. Writes every gradebook number, letter and GPA plus table row counts and grade
 * checksums to a JSON file; `--compare <old.json>` exits non-zero on any difference.
 *
 *   PGLITE_DIR=<dir> tsx --conditions=react-server tests/gradebook-upgrade-snapshot.ts out.json
 *   PGLITE_DIR=<dir> tsx --conditions=react-server tests/gradebook-upgrade-snapshot.ts new.json --compare out.json
 *
 * Works with both signatures of gradebook(): (courseId, studentId?) before 4.6 and
 * (courseId, { audience }) from 4.6 on.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import * as gb from "../src/lib/data/gradebook";

type Anything = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const TABLES = ["users", "courses", "enrollments", "assignments", "submissions", "submission_versions", "quizzes", "questions", "attempts", "answers", "grade_events", "notifications", "audit_log", "files"];

async function rows(q: ReturnType<typeof sql>) {
  const r = (await db.execute(q)) as Anything;
  return (r.rows ?? r) as Record<string, unknown>[];
}

async function book(courseId: string, studentId?: string): Promise<Anything> {
  const fn = (gb as Anything).gradebook as (...a: unknown[]) => Promise<Anything>;
  const isNew = "courseScale" in gb; // added in 4.6
  if (!isNew) return fn(courseId, studentId);
  return fn(courseId, studentId ? { audience: "student", studentId } : { audience: "staff" });
}

async function main() {
  const out: Record<string, unknown> = {};
  const counts: Record<string, number> = {};
  for (const t of TABLES) {
    try {
      const [r] = await rows(sql.raw(`select count(*)::int as n from "${t}"`));
      counts[t] = Number(r.n);
    } catch {
      counts[t] = -1;
    }
  }
  out.counts = counts;
  out.submissionGrades = await rows(sql`select id, grade, feedback, graded_at from submissions order by id`);
  out.attemptScores = await rows(sql`select id, score, total, submitted_at from attempts order by id`);
  out.gradeEvents = await rows(sql`select id, old_grade, new_grade from grade_events order by id`);

  const courses = await rows(sql`select id, code, credits from courses order by code, id`);
  const staff: Record<string, unknown> = {};
  const student: Record<string, unknown> = {};
  const gpa: Record<string, unknown> = {};
  for (const c of courses) {
    const b = await book(String(c.id));
    staff[String(c.code)] = b.rows.map((r: Anything) => ({
      student: r.student.email,
      cells: Object.fromEntries(Object.entries(r.cells).map(([k, v]: [string, Anything]) => [k, [v.earned, v.possible, v.counted, v.status]])),
      earned: r.total.earned,
      possible: r.total.possible,
      percent: r.total.percent == null ? null : Math.round(r.total.percent * 1e6) / 1e6,
      letter: r.total.letter?.letter ?? null,
      points: r.total.letter?.points ?? null,
    }));
  }
  // Each student's own view and GPA (as /student/grades computes it).
  const students = await rows(sql`select u.id, u.email from users u where u.role = 'student' order by u.email`);
  for (const s of students) {
    const mine = await rows(sql`select c.id, c.code, c.credits from enrollments e join courses c on c.id = e.course_id where e.user_id = ${s.id} order by c.code`);
    let credits = 0;
    let weighted = 0;
    const per: Record<string, unknown> = {};
    for (const c of mine) {
      const b = await book(String(c.id), String(s.id));
      const r = b.rows[0];
      per[String(c.code)] = r ? [r.total.percent == null ? null : Math.round(r.total.percent * 1e6) / 1e6, r.total.letter?.letter ?? null] : null;
      if (r?.total.letter) {
        credits += Number(c.credits);
        weighted += r.total.letter.points * Number(c.credits);
      }
    }
    student[String(s.email)] = per;
    gpa[String(s.email)] = credits ? Math.round((weighted / credits) * 1e6) / 1e6 : null;
  }
  out.staff = staff;
  out.student = student;
  out.gpa = gpa;

  const file = process.argv[2];
  writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`wrote ${file}: ${courses.length} courses, ${students.length} students`, counts);

  const cmpIdx = process.argv.indexOf("--compare");
  if (cmpIdx > 0) {
    const before = JSON.parse(readFileSync(process.argv[cmpIdx + 1], "utf8"));
    const after = JSON.parse(JSON.stringify(out));
    let bad = 0;
    for (const key of Object.keys(before)) {
      const a = JSON.stringify(before[key]);
      const b = JSON.stringify(after[key]);
      if (a !== b) {
        bad++;
        console.log(`DIFF  ${key}`);
        if (key === "counts") console.log("  before", before[key], "\n  after ", after[key]);
      } else console.log(`SAME  ${key}`);
    }
    console.log(bad ? `FAIL  ${bad} section(s) differ` : "PASS  every value is unchanged");
    process.exit(bad ? 1 : 0);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
