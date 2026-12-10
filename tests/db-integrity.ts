/**
 * Database integrity tests: each check tries to break an academic-data rule directly
 * against the database (bypassing the app) and expects the database itself to refuse.
 * Also tests that quiz finalisation and a concurrent answer save can't interleave.
 *
 * Runs against whatever the app would use: DATABASE_URL (PostgreSQL) or PGLITE_DIR.
 * Use a THROWAWAY, migrated database: it inserts its own fixtures.
 *
 *   PGLITE_DIR=./.pglite-test npm run db:migrate && PGLITE_DIR=./.pglite-test npm run test:db
 *   DATABASE_URL=postgres://... npm run test:db
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../src/db";
import { finalizeAttempt } from "../src/lib/quiz-engine";
import { listDepartments } from "../src/lib/data/institution";
import { isForeignKeyViolation } from "../src/lib/db-errors";

const results: { name: string; ok: boolean }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
/** Runs `fn` in a transaction that is always rolled back; returns the error, if any. */
async function rejected(fn: (tx: typeof db) => Promise<unknown>): Promise<string | null> {
  try {
    await db.transaction(async (tx) => {
      await fn(tx as unknown as typeof db);
      throw new Error("__no_error__");
    });
  } catch (err) {
    const msg = String((err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message);
    return msg === "__no_error__" ? null : msg;
  }
  return null;
}
const expectReject = async (name: string, fn: (tx: typeof db) => Promise<unknown>, pattern: RegExp) => {
  const err = await rejected(fn);
  check(name, err !== null && pattern.test(err), err ?? "was ACCEPTED");
};

async function main() {
  const tag = randomUUID().slice(0, 8);
  // ---- fixtures -------------------------------------------------------------
  const [instructor, student] = await db
    .insert(schema.users)
    .values([
      { role: "instructor", name: "T Instructor", email: `ins-${tag}@test.local`, passwordHash: "x" },
      { role: "student", name: "T Student", email: `stu-${tag}@test.local`, studentId: `T${tag}`.toUpperCase(), passwordHash: "x" },
    ])
    .returning();
  const [courseA, courseB] = await db
    .insert(schema.courses)
    .values([
      { code: `A${tag}`, title: "A", department: "D", term: "T", instructorId: instructor.id },
      { code: `B${tag}`, title: "B", department: "D", term: "T", instructorId: instructor.id },
    ])
    .returning();
  const [secA] = await db.insert(schema.sections).values({ courseId: courseA.id, position: 0, title: "W1" }).returning();
  const [secB] = await db.insert(schema.sections).values({ courseId: courseB.id, position: 0, title: "W1" }).returning();
  const [asg] = await db
    .insert(schema.assignments)
    .values({ courseId: courseA.id, sectionId: secA.id, title: "Lab", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxPoints: 10 })
    .returning();
  const [sub] = await db.insert(schema.submissions).values({ assignmentId: asg.id, studentId: student.id, text: "work" }).returning();
  const [quiz1, quiz2] = await db
    .insert(schema.quizzes)
    .values([
      { courseId: courseA.id, title: "Q1", timeLimitMinutes: 10, deadline: new Date(Date.now() + 86_400_000) },
      { courseId: courseA.id, title: "Q2", timeLimitMinutes: 10, deadline: new Date(Date.now() + 86_400_000) },
    ])
    .returning();
  const [q1a, q1b] = await db
    .insert(schema.questions)
    .values([
      { quizId: quiz1.id, position: 0, prompt: "1+1", options: ["2", "3"], correctIndex: 0 },
      { quizId: quiz1.id, position: 1, prompt: "2+2", options: ["4", "5"], correctIndex: 0 },
    ])
    .returning();
  const [q2a] = await db.insert(schema.questions).values({ quizId: quiz2.id, position: 0, prompt: "x", options: ["a", "b"], correctIndex: 1 }).returning();

  // ---- cross-entity integrity ------------------------------------------------
  await expectReject(
    "assignment can't use a section of ANOTHER course",
    (tx) => tx.insert(schema.assignments).values({ courseId: courseA.id, sectionId: secB.id, title: "x", instructions: "x", dueAt: new Date() }),
    /foreign key|same_course/i,
  );
  const [attempt] = await db.insert(schema.attempts).values({ quizId: quiz1.id, studentId: student.id, total: 2 }).returning();
  await expectReject(
    "answer can't point at a question of ANOTHER quiz",
    (tx) => tx.insert(schema.answers).values({ attemptId: attempt.id, quizId: quiz1.id, questionId: q2a.id, selectedIndex: 0 }),
    /foreign key|same_quiz/i,
  );
  await expectReject(
    "answer's quiz must match its attempt's quiz",
    (tx) => tx.insert(schema.answers).values({ attemptId: attempt.id, quizId: quiz2.id, questionId: q2a.id, selectedIndex: 0 }),
    /foreign key|same_quiz/i,
  );
  await expectReject(
    "resource needs exactly one of url / file",
    (tx) => tx.insert(schema.resources).values({ courseId: courseA.id, title: "x" }),
    /check|url_xor_file/i,
  );

  // ---- value ranges ------------------------------------------------------------
  await expectReject("negative grade refused", (tx) => tx.update(schema.submissions).set({ grade: -1 }).where(eq(schema.submissions.id, sub.id)), /check|grade/i);
  await expectReject("grade above max points refused", (tx) => tx.update(schema.submissions).set({ grade: 11 }).where(eq(schema.submissions.id, sub.id)), /exceeds/i);
  await expectReject(
    "question with an out-of-range correct answer refused",
    (tx) => tx.insert(schema.questions).values({ quizId: quiz2.id, position: 1, prompt: "x", options: ["a", "b"], correctIndex: 2 }),
    /check|options/i,
  );
  await expectReject(
    "finished attempt without a score refused",
    (tx) => tx.update(schema.attempts).set({ submittedAt: new Date() }).where(eq(schema.attempts.id, attempt.id)),
    /check|finished/i,
  );

  // ---- grades ------------------------------------------------------------------
  await db.update(schema.submissions).set({ grade: 8 }).where(eq(schema.submissions.id, sub.id));
  await expectReject(
    "max points can't drop below an awarded grade",
    (tx) => tx.update(schema.assignments).set({ maxPoints: 5 }).where(eq(schema.assignments.id, asg.id)),
    /below a grade/i,
  );
  await expectReject("assignment with submissions can't be deleted", (tx) => tx.delete(schema.assignments).where(eq(schema.assignments.id, asg.id)), /foreign key|violates/i);

  // ---- quiz lifecycle ------------------------------------------------------------
  await expectReject(
    "questions frozen once a student has started",
    (tx) => tx.update(schema.questions).set({ correctIndex: 1 }).where(eq(schema.questions.id, q1a.id)),
    /cannot change after students/i,
  );
  await expectReject("quiz with attempts can't be deleted", (tx) => tx.delete(schema.quizzes).where(eq(schema.quizzes.id, quiz1.id)), /foreign key|violates|cannot change/i);

  // Concurrency: an answer save holding the attempt lock vs finalisation.
  // The save inserts a CORRECT answer and commits after a delay; finalizeAttempt must wait
  // for it (same row lock) and count it. Without locking, the score would be 0 or 1.
  await db.insert(schema.answers).values({ attemptId: attempt.id, quizId: quiz1.id, questionId: q1a.id, selectedIndex: 0 });
  const slowSave = db.transaction(async (tx) => {
    await tx.select({ id: schema.attempts.id }).from(schema.attempts).where(eq(schema.attempts.id, attempt.id)).for("update");
    await tx.execute(sql`select pg_sleep(0.5)`);
    await tx.insert(schema.answers).values({ attemptId: attempt.id, quizId: quiz1.id, questionId: q1b.id, selectedIndex: 0 });
  });
  await new Promise((r) => setTimeout(r, 100)); // let the save take the lock first
  await Promise.all([slowSave, finalizeAttempt(attempt.id), finalizeAttempt(attempt.id)]);
  const [done] = await db.select().from(schema.attempts).where(eq(schema.attempts.id, attempt.id));
  check("finalisation waits for an in-flight answer and scores it (2/2)", done.score === 2 && done.submittedAt !== null, `score ${done.score}`);
  await expectReject(
    "answers frozen once the attempt is scored",
    (tx) => tx.update(schema.answers).set({ selectedIndex: 1 }).where(eq(schema.answers.attemptId, attempt.id)),
    /cannot change/i,
  );
  await expectReject(
    "second attempt for the same quiz refused",
    (tx) => tx.insert(schema.attempts).values({ quizId: quiz1.id, studentId: student.id, total: 2 }),
    /unique|duplicate/i,
  );

  // ---- completion ticks (migration 0002) ---------------------------------------------
  const [resA] = await db.insert(schema.resources).values({ courseId: courseA.id, title: "Notes", url: "https://example.edu/notes" }).returning();
  await expectReject(
    "completion tick can't name another course's item",
    (tx) => tx.insert(schema.completions).values({ userId: student.id, itemId: resA.id, courseId: courseB.id }),
    /not a resource or live session/i,
  );
  await expectReject(
    "completion tick can't name a non-existent item",
    (tx) => tx.insert(schema.completions).values({ userId: student.id, itemId: randomUUID(), courseId: courseA.id }),
    /not a resource or live session/i,
  );
  await db.insert(schema.completions).values({ userId: student.id, itemId: resA.id, courseId: courseA.id });
  await db.delete(schema.resources).where(eq(schema.resources.id, resA.id));
  const ghosts = await db.$count(schema.completions, eq(schema.completions.itemId, resA.id));
  check("deleting an item removes its completion ticks", ghosts === 0, `${ghosts} left`);

  // ---- institution and course staff (migration 0003) -----------------------------------
  const [staffRow] = await db.select().from(schema.courseStaff).where(eq(schema.courseStaff.courseId, courseA.id));
  check("a course's primary instructor is listed as staff automatically", staffRow?.userId === instructor.id && staffRow?.role === "instructor");
  await expectReject(
    "the primary instructor can't be removed from the staff",
    (tx) => tx.delete(schema.courseStaff).where(eq(schema.courseStaff.courseId, courseA.id)),
    /primary instructor/i,
  );
  await expectReject(
    "a student account can't be course staff",
    (tx) => tx.insert(schema.courseStaff).values({ courseId: courseA.id, userId: student.id, role: "teaching_assistant" }),
    /different kind of account/i,
  );
  const [dept] = await db.insert(schema.departments).values({ name: `Dept ${tag}` }).returning();
  const [prog] = await db.insert(schema.programmes).values({ departmentId: dept.id, name: "Prog", semesters: 8 }).returning();
  const [sess] = await db.insert(schema.academicSessions).values({ name: `S ${tag}`, startsOn: "2026-07-01", endsOn: "2027-06-30" }).returning();
  const [term1] = await db.insert(schema.terms).values({ sessionId: sess.id, name: "Odd", startsOn: "2026-07-15", endsOn: "2026-12-20" }).returning();
  const [bat] = await db.insert(schema.batches).values({ programmeId: prog.id, intakeYear: 2024, name: "B 2024" }).returning();
  const [secX, secY] = await db.insert(schema.classSections).values([{ batchId: bat.id, name: "A" }, { batchId: bat.id, name: "B" }]).returning();
  await expectReject(
    "a term must end after it starts",
    (tx) => tx.insert(schema.terms).values({ sessionId: sess.id, name: "Bad", startsOn: "2026-12-20", endsOn: "2026-07-15" }),
    /check|dates/i,
  );
  await expectReject(
    "an instructor account can't be placed in a class section",
    (tx) => tx.insert(schema.studentSections).values({ studentId: instructor.id, termId: term1.id, sectionId: secX.id }),
    /different kind of account/i,
  );
  await expectReject(
    "a student account can't hold a department role",
    (tx) => tx.insert(schema.roleAssignments).values({ userId: student.id, role: "department_admin", departmentId: dept.id }),
    /different kind of account/i,
  );
  await db.insert(schema.studentSections).values({ studentId: student.id, termId: term1.id, sectionId: secX.id });
  await expectReject(
    "a student has one section per term",
    (tx) => tx.insert(schema.studentSections).values({ studentId: student.id, termId: term1.id, sectionId: secY.id }),
    /duplicate|unique/i,
  );
  await expectReject(
    "structure in use can't be deleted (sections have students)",
    (tx) => tx.delete(schema.classSections).where(eq(schema.classSections.id, secX.id)),
    /foreign key|violates/i,
  );

  // ---- attendance (migration 0004) --------------------------------------------------
  const [klass] = await db.insert(schema.attendanceSessions).values({ courseId: courseA.id, heldAt: new Date(), createdBy: instructor.id }).returning();
  await expectReject(
    "only enrolled students can be marked",
    (tx) => tx.insert(schema.attendanceRecords).values({ sessionId: klass.id, studentId: student.id, status: "present", markedBy: instructor.id }),
    /not enrolled/i,
  );
  await db.insert(schema.enrollments).values({ courseId: courseA.id, userId: student.id });
  await db.insert(schema.attendanceRecords).values({ sessionId: klass.id, studentId: student.id, status: "absent", markedBy: instructor.id, note: "marked" });
  await db
    .update(schema.attendanceRecords)
    .set({ status: "present", note: "correction approved" })
    .where(eq(schema.attendanceRecords.sessionId, klass.id));
  const history = await db.select().from(schema.attendanceEvents).where(eq(schema.attendanceEvents.sessionId, klass.id));
  check(
    "every mark and change is written to the attendance history automatically",
    history.length === 2 && history.some((h) => h.oldStatus === "absent" && h.newStatus === "present" && h.reason === "correction approved"),
    `${history.length} events`,
  );
  await expectReject("attendance history can't be edited", (tx) => tx.update(schema.attendanceEvents).set({ reason: "x" }).where(eq(schema.attendanceEvents.sessionId, klass.id)), /append-only/i);
  await expectReject("a class with attendance can't be deleted", (tx) => tx.delete(schema.attendanceSessions).where(eq(schema.attendanceSessions.id, klass.id)), /foreign key|violates/i);
  await expectReject("a minimum above 100% is refused", (tx) => tx.insert(schema.attendanceSettings).values({ courseId: courseA.id, thresholdPercent: 120 }), /check|threshold/i);
  await db.insert(schema.attendanceCorrections).values({ sessionId: klass.id, studentId: student.id, requestedStatus: "late", reason: "train was late" });
  await expectReject(
    "only one open correction request per student per class",
    (tx) => tx.insert(schema.attendanceCorrections).values({ sessionId: klass.id, studentId: student.id, requestedStatus: "excused", reason: "again" }),
    /duplicate|unique/i,
  );

  // ---- question bank, question types, attempts (migration 0005) ------------------------
  const [catA] = await db.insert(schema.questionCategories).values({ courseId: courseA.id, name: "Trees" }).returning();
  const [catB] = await db.insert(schema.questionCategories).values({ courseId: courseB.id, name: "Trees" }).returning();
  const bankBase = { courseId: courseA.id, categoryId: catA.id, prompt: "p", createdBy: instructor.id };
  await expectReject(
    "a bank question can't use a category of ANOTHER course",
    (tx) => tx.insert(schema.bankQuestions).values({ ...bankBase, categoryId: catB.id, type: "single", options: ["a", "b"], correctIndex: 0 }),
    /foreign key|same_course/i,
  );
  await expectReject("category names are unique per course", (tx) => tx.insert(schema.questionCategories).values({ courseId: courseA.id, name: "Trees" }), /duplicate|unique/i);
  const badShapes: [string, Partial<typeof schema.bankQuestions.$inferInsert>][] = [
    ["single choice with the answer out of range", { type: "single", options: ["a", "b"], correctIndex: 2 }],
    ["single choice with 7 options", { type: "single", options: ["a", "b", "c", "d", "e", "f", "g"], correctIndex: 0 }],
    ["true/false with 3 options", { type: "true_false", options: ["T", "F", "?"], correctIndex: 0 }],
    ["multiple answer with no correct option", { type: "multiple", options: ["a", "b"], correctIndexes: [] }],
    ["multiple answer with an option out of range", { type: "multiple", options: ["a", "b"], correctIndexes: [0, 2] }],
    ["short answer without accepted answers", { type: "short_answer", options: [], acceptedAnswers: [] }],
    ["short answer with options", { type: "short_answer", options: ["a"], acceptedAnswers: ["a"] }],
    ["numerical without a value", { type: "numerical", options: [], tolerance: 0 }],
    ["numerical with a negative tolerance", { type: "numerical", options: [], numericAnswer: 1, tolerance: -1 }],
    ["zero points", { type: "single", options: ["a", "b"], correctIndex: 0, points: 0 }],
  ];
  for (const [label, shape] of badShapes) {
    await expectReject(`bank question refused: ${label}`, (tx) => tx.insert(schema.bankQuestions).values({ ...bankBase, options: [], ...shape }), /check/i);
  }
  const [bq1] = await db.insert(schema.bankQuestions).values({ ...bankBase, type: "numerical", options: [], numericAnswer: 2, tolerance: 0.5 }).returning();
  check("a valid numerical bank question is accepted", Boolean(bq1));
  await expectReject("a category holding questions can't be deleted", (tx) => tx.delete(schema.questionCategories).where(eq(schema.questionCategories.id, catA.id)), /foreign key|violates/i);

  const soon = new Date(Date.now() + 3_600_000);
  const later = new Date(Date.now() + 86_400_000);
  await expectReject(
    "a quiz can't open after its deadline",
    (tx) => tx.insert(schema.quizzes).values({ courseId: courseA.id, title: "x", timeLimitMinutes: 5, deadline: soon, opensAt: later }),
    /check|opens/i,
  );
  await expectReject(
    "more than 10 attempts refused",
    (tx) => tx.insert(schema.quizzes).values({ courseId: courseA.id, title: "x", timeLimitMinutes: 5, deadline: later, maxAttempts: 11 }),
    /check|attempts/i,
  );
  const [multi, notYet] = await db
    .insert(schema.quizzes)
    .values([
      { courseId: courseA.id, title: "Multi", timeLimitMinutes: 10, deadline: later, maxAttempts: 2 },
      { courseId: courseA.id, title: "Later", timeLimitMinutes: 10, deadline: later, opensAt: soon },
    ])
    .returning();
  const [slotM] = await db.insert(schema.quizSlots).values({ quizId: multi.id, position: 1, categoryId: catA.id, categoryName: "Trees", pickCount: 1, points: 2 }).returning();
  const [mq1, mq2, mqText, mqPool, mqOut] = await db
    .insert(schema.questions)
    .values([
      { quizId: multi.id, position: 0, type: "multiple", prompt: "m", options: ["a", "b", "c"], correctIndexes: [0, 2], points: 2 },
      { quizId: multi.id, position: 2, type: "true_false", prompt: "tf", options: ["True", "False"], correctIndex: 1 },
      { quizId: multi.id, position: 3, type: "short_answer", prompt: "s", options: [], acceptedAnswers: ["Stack"] },
      { quizId: multi.id, position: 1, slotId: slotM.id, type: "numerical", prompt: "n", options: [], numericAnswer: 2, tolerance: 0.5, points: 2 },
      // A second pool question that this student's attempts are NOT given.
      { quizId: multi.id, position: 1, slotId: slotM.id, type: "numerical", prompt: "n2", options: [], numericAnswer: 3, tolerance: 0, points: 2 },
    ])
    .returning();
  await expectReject(
    "a question can't belong to a random slot of ANOTHER quiz",
    (tx) => tx.insert(schema.questions).values({ quizId: quiz2.id, position: 9, slotId: slotM.id, type: "true_false", prompt: "x", options: ["True", "False"], correctIndex: 0 }),
    /foreign key|same_quiz/i,
  );
  await expectReject(
    "a student can't start before the quiz opens",
    (tx) => tx.insert(schema.attempts).values({ quizId: notYet.id, studentId: student.id, total: 1 }),
    /not opened/i,
  );
  const layout = { questionOrder: [mq1.id, mqPool.id, mq2.id, mqText.id], optionOrders: { [mq1.id]: [2, 0, 1], [mqPool.id]: [], [mq2.id]: [0, 1], [mqText.id]: [] } };
  const [m1] = await db.insert(schema.attempts).values({ quizId: multi.id, studentId: student.id, attemptNumber: 1, total: 6, layout }).returning();
  await expectReject(
    "only one open attempt per student per quiz",
    (tx) => tx.insert(schema.attempts).values({ quizId: multi.id, studentId: student.id, attemptNumber: 2, total: 6, layout }),
    /duplicate|unique/i,
  );
  await expectReject(
    "random slots are frozen once a student has started",
    (tx) => tx.update(schema.quizSlots).set({ pickCount: 2 }).where(eq(schema.quizSlots.id, slotM.id)),
    /cannot change after students/i,
  );
  await expectReject(
    "an answer needs exactly one kind of response",
    (tx) => tx.insert(schema.answers).values({ attemptId: m1.id, quizId: multi.id, questionId: mq2.id, selectedIndex: 0, textAnswer: "True" }),
    /check|one_response/i,
  );
  await expectReject(
    "an empty answer row is refused",
    (tx) => tx.insert(schema.answers).values({ attemptId: m1.id, quizId: multi.id, questionId: mq2.id }),
    /check|one_response/i,
  );
  await expectReject(
    "multiple-answer picks out of range refused",
    (tx) => tx.insert(schema.answers).values({ attemptId: m1.id, quizId: multi.id, questionId: mq1.id, selectedIndexes: [0, 6] }),
    /check|selected_indexes/i,
  );
  await expectReject(
    "an over-long text answer is refused",
    (tx) => tx.insert(schema.answers).values({ attemptId: m1.id, quizId: multi.id, questionId: mqText.id, textAnswer: "x".repeat(501) }),
    /check|text_length/i,
  );
  await expectReject(
    "an answer's kind must match its question's type (text for a true/false question)",
    (tx) => tx.insert(schema.answers).values({ attemptId: m1.id, quizId: multi.id, questionId: mq2.id, textAnswer: "False" }),
    /check|type|kind/i,
  );
  // Correct answers on every given question, then grading on the server: 2 + 2 + 1 + 1 = 6.
  await db.insert(schema.answers).values([
    { attemptId: m1.id, quizId: multi.id, questionId: mq1.id, selectedIndexes: [0, 2] },
    { attemptId: m1.id, quizId: multi.id, questionId: mqPool.id, numberAnswer: 2.5 },
    { attemptId: m1.id, quizId: multi.id, questionId: mq2.id, selectedIndex: 1 },
    { attemptId: m1.id, quizId: multi.id, questionId: mqText.id, textAnswer: "  stack " },
  ]);
  await Promise.all([finalizeAttempt(m1.id), finalizeAttempt(m1.id)]);
  const [m1done] = await db.select().from(schema.attempts).where(eq(schema.attempts.id, m1.id));
  check("server grading of every type with points: 6 / 6 (double finalise is idempotent)", m1done.score === 6 && m1done.total === 6, `score ${m1done.score}/${m1done.total}`);
  // Two concurrent starts of attempt 2: exactly one row.
  const start2 = () =>
    db
      .insert(schema.attempts)
      .values({ quizId: multi.id, studentId: student.id, attemptNumber: 2, total: 6, layout })
      .onConflictDoNothing()
      .returning();
  const starts = await Promise.all([start2(), start2(), start2()]);
  check("concurrent starts of the same attempt create exactly one", starts.flat().length === 1, `${starts.flat().length} created`);
  const [m2] = starts.flat();
  await expectReject(
    "an answer to a question the attempt wasn't given is refused",
    (tx) => tx.insert(schema.answers).values({ attemptId: m2.id, quizId: multi.id, questionId: mqOut.id, numberAnswer: 3 }),
    /not part of the attempt/i,
  );
  const otherLayout = { questionOrder: [mq1.id, mqOut.id, mq2.id, mqText.id], optionOrders: {} };
  await db.update(schema.attempts).set({ submittedAt: new Date(), score: 0 }).where(eq(schema.attempts.id, m2.id));
  await expectReject(
    "attempt number above the quiz's maximum refused",
    (tx) => tx.insert(schema.attempts).values({ quizId: multi.id, studentId: student.id, attemptNumber: 3, total: 5, layout: otherLayout }),
    /exceeds the maximum/i,
  );
  await expectReject(
    "an attempt can't be renumbered above the maximum afterwards",
    (tx) => tx.update(schema.attempts).set({ attemptNumber: 5 }).where(eq(schema.attempts.id, m2.id)),
    /exceeds the maximum|check/i,
  );
  await expectReject(
    "max attempts can't drop below an attempt already made",
    (tx) => tx.update(schema.quizzes).set({ maxAttempts: 1 }).where(eq(schema.quizzes.id, multi.id)),
    /below an attempt/i,
  );
  // Renumbering is refused even within the maximum (it would change which attempt is "first"/"last").
  await db.update(schema.quizzes).set({ maxAttempts: 3 }).where(eq(schema.quizzes.id, multi.id));
  await expectReject(
    "an attempt can't be renumbered even within the maximum",
    (tx) => tx.update(schema.attempts).set({ attemptNumber: 3 }).where(eq(schema.attempts.id, m2.id)),
    /can't be changed/i,
  );
  // An open attempt 3 (the quiz now allows 3) to try wrong-kind answers on.
  const [m3] = await db.insert(schema.attempts).values({ quizId: multi.id, studentId: student.id, attemptNumber: 3, total: 6, layout }).returning();
  await expectReject(
    "an answer's kind must match its question's type (a number for a short-answer question)",
    (tx) => tx.insert(schema.answers).values({ attemptId: m3.id, quizId: multi.id, questionId: mqText.id, numberAnswer: 1 }),
    /type|kind/i,
  );
  await db.insert(schema.answers).values({ attemptId: m3.id, quizId: multi.id, questionId: mqText.id, textAnswer: "queue" });
  await expectReject(
    "an answer can't be changed to the wrong kind afterwards",
    (tx) => tx.update(schema.answers).set({ textAnswer: null, numberAnswer: 1 }).where(and(eq(schema.answers.attemptId, m3.id), eq(schema.answers.questionId, mqText.id))),
    /type|kind/i,
  );
  // The app maps ON DELETE RESTRICT refusals (SQLSTATE 23001, not 23503) to a message.
  const restrictErr = await db.delete(schema.questionCategories).where(eq(schema.questionCategories.id, catA.id)).then(() => null, (e: unknown) => e);
  check("a RESTRICT refusal (category with questions) is recognised as a foreign key violation", restrictErr !== null && isForeignKeyViolation(restrictErr), String((restrictErr as Error | null)?.message ?? "was ACCEPTED").slice(0, 120));

  // Correlated counts must bind to the OUTER row (single-table selects render a bare "id").
  const bankDept = (await db.insert(schema.departments).values({ name: `Bank dept ${tag}` }).returning())[0];
  await db.insert(schema.programmes).values({ departmentId: bankDept.id, name: `Prog ${tag}`, semesters: 8 });
  await db.update(schema.courses).set({ departmentId: bankDept.id }).where(inArray(schema.courses.id, [courseA.id, courseB.id]));
  const [deptRow] = await listDepartments([bankDept.id]);
  check("departments count their programmes and courses", deptRow?.programmes === 1 && deptRow?.courses === 2, JSON.stringify(deptRow));
  const [pool2] = await db.select().from(schema.questions).where(eq(schema.questions.id, mqPool.id));
  check("pool question is still the snapshot after the bank changes", pool2.numericAnswer === 2);
  await db.update(schema.bankQuestions).set({ numericAnswer: 99 }).where(eq(schema.bankQuestions.id, bq1.id));
  const [pool3] = await db.select().from(schema.questions).where(eq(schema.questions.id, mqPool.id));
  check("editing a bank question never changes a quiz copy", pool3.numericAnswer === 2);

  // ---- assignment versions, version files, feedback files (0006, spec 2) ---------------
  const [asgMulti] = await db
    .insert(schema.assignments)
    .values({ courseId: courseA.id, sectionId: secA.id, title: "Multi", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxPoints: 10, maxFiles: 2 })
    .returning();
  check("an assignment's maximum files defaults to 1", (await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, asg.id) }))?.maxFiles === 1);
  await expectReject("maximum files above 20 refused", (tx) => tx.update(schema.assignments).set({ maxFiles: 21 }).where(eq(schema.assignments.id, asgMulti.id)), /max_files|check/i);
  await expectReject("maximum files of 0 refused", (tx) => tx.update(schema.assignments).set({ maxFiles: 0 }).where(eq(schema.assignments.id, asgMulti.id)), /max_files|check/i);
  const [subM] = await db.insert(schema.submissions).values({ assignmentId: asgMulti.id, studentId: student.id, text: "v1" }).returning();
  const blob = (name: string, courseId: string, uploaderId: string) => ({ courseId, uploaderId, name, mimeType: "text/plain", size: 1, data: Buffer.from("x") });
  const [fm1, fm2, fm3, fmB, fmI] = await db
    .insert(schema.files)
    .values([blob("1.txt", courseA.id, student.id), blob("2.txt", courseA.id, student.id), blob("3.txt", courseA.id, student.id), blob("b.txt", courseB.id, student.id), blob("i.txt", courseA.id, instructor.id)])
    .returning();
  await expectReject("a version must start at 1", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: subM.id, versionNumber: 2, text: "x" }), /consecutive/i);
  const [vm1] = await db.insert(schema.submissionVersions).values({ submissionId: subM.id, versionNumber: 1, text: "v1" }).returning();
  await expectReject("version numbers can't repeat", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: subM.id, versionNumber: 1, text: "again" }), /consecutive|unique|duplicate/i);
  await expectReject("version numbers can't skip", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: subM.id, versionNumber: 3, text: "skip" }), /consecutive/i);
  await db.insert(schema.submissionFiles).values([{ versionId: vm1.id, fileId: fm1.id, position: 0 }, { versionId: vm1.id, fileId: fm2.id, position: 1 }]);
  await expectReject("a version holds at most the assignment's maximum files", (tx) => tx.insert(schema.submissionFiles).values({ versionId: vm1.id, fileId: fm3.id, position: 2 }), /at most 2/i);
  const [vm2] = await db.insert(schema.submissionVersions).values({ submissionId: subM.id, versionNumber: 2, text: "v2" }).returning();
  await expectReject("a version file must come from the same course", (tx) => tx.insert(schema.submissionFiles).values({ versionId: vm2.id, fileId: fmB.id }), /same course/i);
  await expectReject("a version file must be uploaded by the submitting student", (tx) => tx.insert(schema.submissionFiles).values({ versionId: vm2.id, fileId: fmI.id }), /uploaded by the student/i);
  await db.insert(schema.submissionFiles).values({ versionId: vm2.id, fileId: fm1.id, position: 0 }); // a kept file is linked again, not copied
  check("a file kept from the previous version is shared by both versions", (await db.$count(schema.submissionFiles, eq(schema.submissionFiles.fileId, fm1.id))) === 2);
  await expectReject("a version's text can't be edited", (tx) => tx.update(schema.submissionVersions).set({ text: "rewritten" }).where(eq(schema.submissionVersions.id, vm1.id)), /append-only/i);
  await expectReject("a version can't be deleted", (tx) => tx.delete(schema.submissionVersions).where(eq(schema.submissionVersions.id, vm1.id)), /append-only|foreign key|violates/i);
  await expectReject("a version's file list can't be changed", (tx) => tx.delete(schema.submissionFiles).where(eq(schema.submissionFiles.versionId, vm1.id)), /append-only/i);
  await expectReject("a file in a version can't be deleted (RESTRICT)", (tx) => tx.delete(schema.files).where(eq(schema.files.id, fm2.id)), /foreign key|violates/i);
  await expectReject("a submission with versions can't be deleted (RESTRICT)", (tx) => tx.delete(schema.submissions).where(eq(schema.submissions.id, subM.id)), /foreign key|violates/i);
  await expectReject("an assignment with versioned submissions can't be deleted", (tx) => tx.delete(schema.assignments).where(eq(schema.assignments.id, asgMulti.id)), /foreign key|violates/i);
  await expectReject("lowering the maximum later never removes files", async (tx) => {
    await tx.update(schema.assignments).set({ maxFiles: 1 }).where(eq(schema.assignments.id, asgMulti.id));
    const n = await tx.$count(schema.submissionFiles, eq(schema.submissionFiles.versionId, vm1.id));
    if (n !== 2) throw new Error(`files left: ${n}`);
    throw new Error("kept");
  }, /^kept$/);
  await expectReject("a feedback file must belong to the submission's course", (tx) => tx.insert(schema.feedbackFiles).values({ submissionId: subM.id, fileId: fmB.id, uploadedBy: instructor.id }), /course/i);
  const [fbRow] = await db.insert(schema.feedbackFiles).values({ submissionId: subM.id, fileId: fmI.id, uploadedBy: instructor.id }).returning();
  await expectReject("a feedback file can't be moved to another course's file", (tx) => tx.update(schema.feedbackFiles).set({ fileId: fmB.id }).where(eq(schema.feedbackFiles.id, fbRow.id)), /course|unique/i);
  await expectReject("a file used as feedback can't be deleted on its own (RESTRICT)", (tx) => tx.delete(schema.files).where(eq(schema.files.id, fmI.id)), /foreign key|violates/i);
  await db.update(schema.submissions).set({ grade: 7 }).where(eq(schema.submissions.id, subM.id));
  await expectReject("a graded submission accepts no new version", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: subM.id, versionNumber: 3, text: "after grading" }), /graded/i);

  // ---- submission versions, submission files, feedback files (0006) ----------------
  const [stu2, stu3] = await db
    .insert(schema.users)
    .values([
      { role: "student", name: "V Student", email: `v2-${tag}@test.local`, studentId: `V2${tag}`.toUpperCase(), passwordHash: "x" },
      { role: "student", name: "W Student", email: `v3-${tag}@test.local`, studentId: `V3${tag}`.toUpperCase(), passwordHash: "x" },
    ])
    .returning();
  await expectReject(
    "an assignment's max files can't be 0",
    (tx) => tx.insert(schema.assignments).values({ courseId: courseA.id, sectionId: secA.id, title: "M0", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxFiles: 0 }),
    /max_files|check/i,
  );
  await expectReject(
    "an assignment's max files can't exceed 20",
    (tx) => tx.insert(schema.assignments).values({ courseId: courseA.id, sectionId: secA.id, title: "M21", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxFiles: 21 }),
    /max_files|check/i,
  );
  const [asg2] = await db
    .insert(schema.assignments)
    .values({ courseId: courseA.id, sectionId: secA.id, title: "Multi", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxPoints: 10, maxFiles: 2 })
    .returning();
  const [vs2, vs3] = await db
    .insert(schema.submissions)
    .values([
      { assignmentId: asg2.id, studentId: stu2.id, text: "v1" },
      { assignmentId: asg2.id, studentId: stu3.id, text: "other" },
    ])
    .returning();
  const fileOf = (courseId: string, uploaderId: string, name: string) => ({ courseId, uploaderId, name, mimeType: "text/plain", size: 1, data: Buffer.from("x") });
  const [f1, f2, f3, fOther, fCourseB, fStaff, fFb] = await db
    .insert(schema.files)
    .values([
      fileOf(courseA.id, stu2.id, "a.txt"),
      fileOf(courseA.id, stu2.id, "b.txt"),
      fileOf(courseA.id, stu2.id, "c.txt"),
      fileOf(courseA.id, stu3.id, "theirs.txt"),
      fileOf(courseB.id, stu2.id, "elsewhere.txt"),
      fileOf(courseA.id, instructor.id, "staff.txt"),
      fileOf(courseA.id, instructor.id, "feedback.txt"),
    ])
    .returning();
  const [v1] = await db.insert(schema.submissionVersions).values({ submissionId: vs2.id, versionNumber: 1, text: "v1" }).returning();
  await expectReject("version numbers must be consecutive (no gap)", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: vs2.id, versionNumber: 3 }), /consecutive/i);
  await expectReject("a version number can't be reused", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: vs2.id, versionNumber: 1 }), /consecutive|unique|duplicate/i);
  await expectReject("version numbers start at 1", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: vs3.id, versionNumber: 0 }), /consecutive|check/i);
  await expectReject("a version can't be edited", (tx) => tx.update(schema.submissionVersions).set({ text: "rewritten" }).where(eq(schema.submissionVersions.id, v1.id)), /append-only/i);
  await expectReject("a version can't be deleted", (tx) => tx.delete(schema.submissionVersions).where(eq(schema.submissionVersions.id, v1.id)), /append-only/i);
  await expectReject("a version can't link another student's file", (tx) => tx.insert(schema.submissionFiles).values({ versionId: v1.id, fileId: fOther.id }), /uploaded by the student/i);
  await expectReject("a version can't link a file from another course", (tx) => tx.insert(schema.submissionFiles).values({ versionId: v1.id, fileId: fCourseB.id }), /uploaded by the student/i);
  await expectReject("a version can't link a staff member's file", (tx) => tx.insert(schema.submissionFiles).values({ versionId: v1.id, fileId: fStaff.id }), /uploaded by the student/i);
  await expectReject(
    "a version can't hold more files than max_files (one multi-row insert)",
    (tx) => tx.insert(schema.submissionFiles).values([f1, f2, f3].map((f, position) => ({ versionId: v1.id, fileId: f.id, position }))),
    /at most 2/i,
  );
  await db.insert(schema.submissionFiles).values([f1, f2].map((f, position) => ({ versionId: v1.id, fileId: f.id, position })));
  await expectReject("a version can't hold more files than max_files (one more row)", (tx) => tx.insert(schema.submissionFiles).values({ versionId: v1.id, fileId: f3.id, position: 2 }), /at most 2/i);
  await expectReject("a version's file link can't be changed", (tx) => tx.update(schema.submissionFiles).set({ position: 5 }).where(eq(schema.submissionFiles.versionId, v1.id)), /append-only/i);
  await expectReject("a version's file link can't be deleted", (tx) => tx.delete(schema.submissionFiles).where(eq(schema.submissionFiles.versionId, v1.id)), /append-only/i);
  await expectReject("a file used by a version can't be deleted", (tx) => tx.delete(schema.files).where(eq(schema.files.id, f1.id)), /foreign key|violates|restrict/i);
  await expectReject("a submission with versions can't be deleted", (tx) => tx.delete(schema.submissions).where(eq(schema.submissions.id, vs2.id)), /foreign key|violates|restrict/i);
  // Two writers racing for the next version number: both succeed only one after the other.
  await Promise.all(
    [0, 1].map(() =>
      db.transaction(async (tx) => {
        await tx.select({ id: schema.submissions.id }).from(schema.submissions).where(eq(schema.submissions.id, vs2.id)).for("update");
        const [{ next }] = await tx
          .select({ next: sql<number>`coalesce(max(${schema.submissionVersions.versionNumber}), 0) + 1`.mapWith(Number) })
          .from(schema.submissionVersions)
          .where(eq(schema.submissionVersions.submissionId, vs2.id));
        await tx.insert(schema.submissionVersions).values({ submissionId: vs2.id, versionNumber: next });
      }),
    ),
  );
  const nums = (await db.select({ n: schema.submissionVersions.versionNumber }).from(schema.submissionVersions).where(eq(schema.submissionVersions.submissionId, vs2.id))).map((r) => r.n).sort();
  check("concurrent resubmissions get consecutive version numbers", nums.join() === "1,2,3", nums.join());
  // Graded: no new version.
  await db.update(schema.submissions).set({ grade: 7 }).where(eq(schema.submissions.id, vs2.id));
  await expectReject("a graded submission accepts no new version", (tx) => tx.insert(schema.submissionVersions).values({ submissionId: vs2.id, versionNumber: 4 }), /graded/i);
  // Feedback files.
  const [fb] = await db.insert(schema.feedbackFiles).values({ submissionId: vs2.id, fileId: fFb.id, uploadedBy: instructor.id }).returning();
  const [fbB] = await db.insert(schema.files).values(fileOf(courseB.id, instructor.id, "fbB.txt")).returning();
  await expectReject("a feedback file must belong to the submission's course", (tx) => tx.insert(schema.feedbackFiles).values({ submissionId: vs2.id, fileId: fbB.id, uploadedBy: instructor.id }), /course/i);
  await expectReject("a file can be the feedback of one submission only", (tx) => tx.insert(schema.feedbackFiles).values({ submissionId: vs3.id, fileId: fFb.id, uploadedBy: instructor.id }), /unique|duplicate/i);
  await expectReject("a feedback file's stored file can't be deleted while attached", (tx) => tx.delete(schema.files).where(eq(schema.files.id, fFb.id)), /foreign key|violates|restrict/i);
  const [bSub] = await db
    .insert(schema.assignments)
    .values({ courseId: courseB.id, sectionId: secB.id, title: "B", instructions: "x", dueAt: new Date(Date.now() + 86_400_000) })
    .returning()
    .then(([a]) => db.insert(schema.submissions).values({ assignmentId: a.id, studentId: stu2.id, text: "b" }).returning());
  await expectReject("a feedback file can't be moved to another course's submission", (tx) => tx.update(schema.feedbackFiles).set({ submissionId: bSub.id }).where(eq(schema.feedbackFiles.id, fb.id)), /course/i);

  // ---- university extra time (0015, SPEC-7 7a) ------------------------------------------
  const [acc1, acc2] = await db
    .insert(schema.users)
    .values([
      { role: "student", name: "X Student", email: `x1-${tag}@test.local`, studentId: `X1${tag}`.toUpperCase(), passwordHash: "x" },
      { role: "student", name: "Y Student", email: `x2-${tag}@test.local`, studentId: `X2${tag}`.toUpperCase(), passwordHash: "x" },
    ])
    .returning();
  const accRow = (over: Partial<typeof schema.studentAccommodations.$inferInsert> = {}) => ({ userId: acc1.id, timeMultiplier: 1.25, reason: "Letter (test)", setBy: instructor.id, ...over });
  await expectReject("extra time needs a student account (not an instructor)", (tx) => tx.insert(schema.studentAccommodations).values(accRow({ userId: instructor.id })), /student account/i);
  await expectReject("extra time of 1.00 (no extra time) is refused", (tx) => tx.insert(schema.studentAccommodations).values(accRow({ timeMultiplier: 1 })), /check/i);
  await expectReject("extra time above 3.00 is refused", (tx) => tx.insert(schema.studentAccommodations).values(accRow({ timeMultiplier: 3.5 })), /check|overflow|out of range/i);
  await expectReject("a note without a multiplier is refused", (tx) => tx.insert(schema.studentAccommodations).values(accRow({ timeMultiplier: null, note: "x" })), /check/i);
  await expectReject("extra time needs a reason", (tx) => tx.insert(schema.studentAccommodations).values(accRow({ reason: "  " })), /check/i);
  await db.insert(schema.studentAccommodations).values(accRow({ note: "Front row (test)" }));
  const accEvents = () => db.select().from(schema.accommodationEvents).where(eq(schema.accommodationEvents.userId, acc1.id));
  const accEv1 = await accEvents();
  check("setting extra time writes its history (who, after, note changed, reason)", accEv1.length === 1 && accEv1[0].newTimeMultiplier === 1.25 && accEv1[0].oldTimeMultiplier == null && accEv1[0].noteChanged && accEv1[0].changedBy === instructor.id && accEv1[0].reason === "Letter (test)", JSON.stringify(accEv1));
  check("the history doesn't copy the staff note", !JSON.stringify(accEv1).includes("Front row"));
  await expectReject("an accommodation's student can't change", (tx) => tx.update(schema.studentAccommodations).set({ userId: acc2.id }).where(eq(schema.studentAccommodations.userId, acc1.id)), /can't change/i);
  await expectReject("an accommodation can't be deleted", (tx) => tx.delete(schema.studentAccommodations).where(eq(schema.studentAccommodations.userId, acc1.id)), /append-only/i);
  await expectReject("extra time history can't be edited", (tx) => tx.update(schema.accommodationEvents).set({ reason: "x" }).where(eq(schema.accommodationEvents.userId, acc1.id)), /append-only/i);
  await expectReject("extra time history can't be deleted", (tx) => tx.delete(schema.accommodationEvents).where(eq(schema.accommodationEvents.userId, acc1.id)), /append-only/i);
  // The SQL combination rule equals the app's (effectiveTimeLimit, unit-tested): ceil(base × m).
  const { effectiveTimeLimit } = await import("../src/lib/overrides");
  /** The value of a one-column query (node-postgres and PGlite wrap rows differently). */
  const valueOf = async (exec: typeof db, q: ReturnType<typeof sql>) => {
    const r = (await exec.execute(q)) as unknown;
    const rows = (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as { v: unknown }[];
    return Number(rows[0]?.v);
  };
  const mismatches: string[] = [];
  const loopError = await rejected(async (tx) => {
    for (const m of [1.01, 1.1, 1.25, 1.33, 1.5, 1.75, 2, 2.99, 3]) {
      await tx.update(schema.studentAccommodations).set({ timeMultiplier: m, reason: "rule check" }).where(eq(schema.studentAccommodations.userId, acc1.id));
      for (const base of [1, 7, 10, 15, 20, 30, 45, 299, 1440]) {
        const v = await valueOf(tx, sql`select eduwave_effective_time_limit(${base}::integer, ${acc1.id}::uuid) as v`);
        if (v !== effectiveTimeLimit(base, m)) mismatches.push(`${base}×${m}: sql ${v}, app ${effectiveTimeLimit(base, m)}`);
      }
    }
  });
  check("SQL eduwave_effective_time_limit equals the app's effectiveTimeLimit (81 cases)", loopError === null && mismatches.length === 0, loopError ?? mismatches.slice(0, 3).join("; "));
  const noAcc = await valueOf(db, sql`select eduwave_effective_time_limit(20, ${acc2.id}::uuid) as v`);
  check("without extra time the time limit is unchanged", noAcc === 20, String(noAcc));
  // Auto-close uses it: 10-minute quiz, both students started 11 minutes ago; 1.25× = 13 minutes.
  await db.insert(schema.enrollments).values([acc1, acc2].map((s) => ({ courseId: courseA.id, userId: s.id }))).onConflictDoNothing();
  const [tq] = await db.insert(schema.quizzes).values({ courseId: courseA.id, title: "Timed", timeLimitMinutes: 10, deadline: new Date(Date.now() + 86_400_000) }).returning();
  await db.insert(schema.questions).values({ quizId: tq.id, position: 0, prompt: "t", options: ["a", "b"], correctIndex: 0 });
  const started = new Date(Date.now() - 11 * 60_000);
  const [ta1, ta2] = await db
    .insert(schema.attempts)
    .values([acc1, acc2].map((s) => ({ quizId: tq.id, studentId: s.id, total: 1, startedAt: started })))
    .returning();
  const { finalizeExpiredAttempts } = await import("../src/lib/quiz-engine");
  await finalizeExpiredAttempts({ quizId: tq.id });
  const closed = new Map((await db.select().from(schema.attempts).where(inArray(schema.attempts.id, [ta1.id, ta2.id]))).map((a) => [a.id, a.submittedAt]));
  check("auto-close: the student without extra time is closed after 10 minutes", closed.get(ta2.id) != null && Math.abs(closed.get(ta2.id)!.getTime() - (started.getTime() + 10 * 60_000)) < 1000, String(closed.get(ta2.id)));
  check("auto-close: the student with 1.25× (13 minutes) is still open after 11", closed.get(ta1.id) == null, String(closed.get(ta1.id)));
  // Removing: multiplier and note to NULL with a reason; the row stays and the history grows.
  await db.update(schema.studentAccommodations).set({ timeMultiplier: null, note: null, reason: "Removed (test)" }).where(eq(schema.studentAccommodations.userId, acc1.id));
  const accEv2 = await accEvents();
  check("removing extra time keeps the row and writes the history", accEv2.length === 2 && accEv2.some((e) => e.oldTimeMultiplier === 1.25 && e.newTimeMultiplier == null && e.noteChanged && e.reason === "Removed (test)"), JSON.stringify(accEv2.map((e) => [e.oldTimeMultiplier, e.newTimeMultiplier])));
  const afterRemove = await valueOf(db, sql`select eduwave_effective_time_limit(20, ${acc1.id}::uuid) as v`);
  check("after removal the time limit is unchanged again", afterRemove === 20, String(afterRemove));

  // ---- gradebook: categories, scale, overrides, release (0007, spec 3) ----------------------
  {
    const bandsA = await db.select().from(schema.gradeBands).where(eq(schema.gradeBands.courseId, courseA.id));
    check("a new course gets the default 10-point scale as data (8 bands, F from 0)", bandsA.length === 8 && bandsA.some((b) => b.letter === "F" && b.minPercent === 0) && bandsA.some((b) => b.letter === "O" && b.minPercent === 90 && b.points === 10));
    const [courseRow] = await db.select({ m: schema.courses.gradeTotalMethod }).from(schema.courses).where(eq(schema.courses.id, courseA.id));
    const [asgRow] = await db.select({ r: schema.assignments.gradesReleased }).from(schema.assignments).where(eq(schema.assignments.id, asg.id));
    check("new courses default to the points method and items to released", courseRow.m === "points" && asgRow.r === true);
    await expectReject("a band's minimum can't be above 100", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseA.id, letter: "X", label: "", minPercent: 101, points: 1 }), /check|min/i);
    await expectReject("a band's grade points can't be negative", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseA.id, letter: "X", label: "", minPercent: 5, points: -1 }), /check|points/i);
    await expectReject("a blank band letter is refused", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseA.id, letter: "   ", label: "", minPercent: 5, points: 1 }), /check|letter/i);
    await expectReject("a duplicate letter in one course's scale is refused", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseA.id, letter: "O", label: "", minPercent: 5, points: 1 }), /duplicate|unique|pkey/i);
    await expectReject("a category weight can't be above 100", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "W", weight: 100.5 }), /check|weight/i);
    await expectReject("a category weight can't be negative", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "W", weight: -0.01 }), /check|weight/i);
    await expectReject("a blank category name is refused", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "  ", weight: 10 }), /check|name/i);
    const [catA, catA2] = await db.insert(schema.gradeCategories).values([{ courseId: courseA.id, name: "Labs", weight: 50 }, { courseId: courseA.id, name: "Quizzes", weight: 50 }]).returning();
    const [catB] = await db.insert(schema.gradeCategories).values({ courseId: courseB.id, name: "Labs", weight: 100 }).returning();
    await expectReject("two categories of one course can't share a name", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "Labs", weight: 1 }), /duplicate|unique/i);
    await expectReject("an assignment can't use ANOTHER course's category", (tx) => tx.update(schema.assignments).set({ gradeCategoryId: catB.id }).where(eq(schema.assignments.id, asg.id)), /foreign key|same_course/i);
    await expectReject("a quiz can't use ANOTHER course's category", (tx) => tx.update(schema.quizzes).set({ gradeCategoryId: catB.id }).where(eq(schema.quizzes.id, quiz2.id)), /foreign key|same_course/i);
    await db.update(schema.quizzes).set({ gradeCategoryId: catA2.id }).where(eq(schema.quizzes.id, quiz2.id));
    await db.delete(schema.gradeCategories).where(eq(schema.gradeCategories.id, catA2.id));
    const [q2Row] = await db.select({ c: schema.quizzes.gradeCategoryId }).from(schema.quizzes).where(eq(schema.quizzes.id, quiz2.id));
    check("deleting a category leaves its items uncategorised (the items are kept)", q2Row != null && q2Row.c === null);

    // Overrides.
    const reason = "integrity test";
    const ov = (v: Partial<typeof schema.gradeOverrides.$inferInsert>) => ({ courseId: courseA.id, studentId: student.id, reason, setBy: instructor.id, ...v });
    await expectReject("an override for a student NOT enrolled in the course is refused", (tx) => tx.insert(schema.gradeOverrides).values(ov({ courseId: courseB.id, assignmentId: null, percent: 50 })), /enrolled/i);
    const [bAsg] = await db.insert(schema.assignments).values({ courseId: courseB.id, sectionId: secB.id, title: "B2", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxPoints: 10 }).returning();
    await expectReject("an item override can't name ANOTHER course's assignment", (tx) => tx.insert(schema.gradeOverrides).values(ov({ assignmentId: bAsg.id, points: 1 })), /foreign key|same_course/i);
    await expectReject("an override can't target an assignment AND a quiz", (tx) => tx.insert(schema.gradeOverrides).values(ov({ assignmentId: asg.id, quizId: quiz1.id, points: 1 })), /check|target/i);
    await expectReject("an assignment override above the maximum points is refused", (tx) => tx.insert(schema.gradeOverrides).values(ov({ assignmentId: asg.id, points: 10.5 })), /maximum/i);
    await expectReject("an item override can't carry a course percentage or letter", (tx) => tx.insert(schema.gradeOverrides).values(ov({ assignmentId: asg.id, points: 5, letter: "O" })), /check|value/i);
    await expectReject("a course-total override can't carry item points", (tx) => tx.insert(schema.gradeOverrides).values(ov({ points: 5 })), /check|value/i);
    await expectReject("a course-total percentage above 100 is refused", (tx) => tx.insert(schema.gradeOverrides).values(ov({ percent: 100.01 })), /check|value/i);
    await expectReject("a course-total letter must be in the course's scale", (tx) => tx.insert(schema.gradeOverrides).values(ov({ letter: "Z" })), /foreign key|letter/i);
    await expectReject("an override needs a non-blank reason", (tx) => tx.insert(schema.gradeOverrides).values(ov({ percent: 50, reason: "   " })), /check|reason/i);
    // The quiz's maximum: quiz1 has 2 one-point questions, so 2 is the most it can count.
    const quizOver = await rejected((tx) => tx.insert(schema.gradeOverrides).values(ov({ quizId: quiz1.id, points: 999 })));
    check("a quiz override above the quiz's maximum points is refused by the database (as for assignments)", quizOver !== null, quizOver ?? "999 of 2 points was ACCEPTED");
    // Changing a quiz's content can't leave it worth less than an override (checked at commit,
    // because an edit deletes and re-inserts the content in one transaction). A fresh quiz with
    // no attempts: two 1-point questions, overridden to 2 of 2.
    {
      const [q3] = await db.insert(schema.quizzes).values({ courseId: courseA.id, title: "Q3", timeLimitMinutes: 10, deadline: new Date(Date.now() + 86_400_000) }).returning();
      const [q3a] = await db
        .insert(schema.questions)
        .values([
          { quizId: q3.id, position: 0, prompt: "a", options: ["a", "b"], correctIndex: 0 },
          { quizId: q3.id, position: 1, prompt: "b", options: ["a", "b"], correctIndex: 0 },
        ])
        .returning();
      const okFull = await rejected(async (tx) => {
        await tx.insert(schema.gradeOverrides).values(ov({ quizId: q3.id, points: 2 }));
      });
      check("a quiz override up to the quiz's possible points (2 of 2) is accepted", okFull === null, okFull ?? "");
      await db.insert(schema.gradeOverrides).values(ov({ quizId: q3.id, points: 2 }));
      const immediate = (tx: typeof db) => tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      await expectReject(
        "deleting a quiz question that would leave the quiz worth less than an override is refused",
        async (tx) => {
          await tx.delete(schema.questions).where(eq(schema.questions.id, q3a.id));
          await immediate(tx);
        },
        /less than an override/i,
      );
      let autocommit: string | null = null;
      try {
        await db.delete(schema.questions).where(eq(schema.questions.id, q3a.id));
      } catch (err) {
        autocommit = String((err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message);
      }
      check("…also when the statement commits on its own (deferred check at COMMIT)", autocommit !== null && /less than an override/i.test(autocommit), autocommit ?? "was ACCEPTED");
      // Replacing the content in one transaction with content worth as much is allowed.
      let replaced: string | null = null;
      try {
        await db.transaction(async (tx) => {
          await tx.delete(schema.questions).where(eq(schema.questions.quizId, q3.id));
          await tx.insert(schema.questions).values({ quizId: q3.id, position: 0, prompt: "c", options: ["a", "b"], correctIndex: 0, points: 2 });
        });
      } catch (err) {
        replaced = String((err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message);
      }
      check("replacing a quiz's content in one transaction with content worth at least the override is allowed", replaced === null, replaced ?? "");
      await expectReject(
        "lowering a question's points below an override is refused",
        async (tx) => {
          await tx.update(schema.questions).set({ points: 1 }).where(eq(schema.questions.quizId, q3.id));
          await immediate(tx);
        },
        /less than an override/i,
      );
      await expectReject("an override can't be raised above a quiz's possible points by UPDATE", (tx) => tx.update(schema.gradeOverrides).set({ points: 2.5 }).where(eq(schema.gradeOverrides.quizId, q3.id)), /possible points/i);
    }

    const [o1] = await db.insert(schema.gradeOverrides).values(ov({ assignmentId: asg.id, points: 7 })).returning();
    const [oc] = await db.insert(schema.gradeOverrides).values(ov({ percent: 81, letter: "A+" })).returning();
    await expectReject("a second override for the same student and item is refused (one row per target)", (tx) => tx.insert(schema.gradeOverrides).values(ov({ assignmentId: asg.id, points: 3 })), /duplicate|unique/i);
    await expectReject("a second course-total override for the same student is refused (NULLS NOT DISTINCT)", (tx) => tx.insert(schema.gradeOverrides).values(ov({ percent: 20 })), /duplicate|unique/i);
    await expectReject("an override's item can't be changed afterwards", (tx) => tx.update(schema.gradeOverrides).set({ assignmentId: null, quizId: quiz1.id, points: 1 }).where(eq(schema.gradeOverrides.id, o1.id)), /can't change/i);
    await expectReject("an override's student can't be changed afterwards", (tx) => tx.update(schema.gradeOverrides).set({ studentId: instructor.id }).where(eq(schema.gradeOverrides.id, o1.id)), /can't change/i);
    await expectReject("an override can't be raised above the maximum by UPDATE", (tx) => tx.update(schema.gradeOverrides).set({ points: 11 }).where(eq(schema.gradeOverrides.id, o1.id)), /maximum/i);
    await expectReject("an assignment's maximum can't drop below an override already given", (tx) => tx.update(schema.assignments).set({ maxPoints: 6 }).where(eq(schema.assignments.id, asg.id)), /below/i);
    await expectReject("a scale letter used by a course-total override can't be deleted", (tx) => tx.delete(schema.gradeBands).where(and(eq(schema.gradeBands.courseId, courseA.id), eq(schema.gradeBands.letter, "A+"))), /foreign key|violates/i);
    await db.update(schema.gradeOverrides).set({ points: 8, reason: "re-marked" }).where(eq(schema.gradeOverrides.id, o1.id));
    await db.update(schema.gradeOverrides).set({ points: 8, reason: "re-marked" }).where(eq(schema.gradeOverrides.id, o1.id)); // no-op
    await db.update(schema.gradeOverrides).set({ points: null, reason: "removed" }).where(eq(schema.gradeOverrides.id, o1.id));
    const evs = await db.select().from(schema.gradeOverrideEvents).where(eq(schema.gradeOverrideEvents.overrideId, o1.id)).orderBy(schema.gradeOverrideEvents.createdAt);
    check(
      "override history: create, change and removal each write ONE event with old/new value and reason (a no-op writes none)",
      evs.length === 3 &&
        evs.some((e) => e.oldPoints === null && e.newPoints === 7 && e.reason === reason) &&
        evs.some((e) => e.oldPoints === 7 && e.newPoints === 8 && e.reason === "re-marked") &&
        evs.some((e) => e.oldPoints === 8 && e.newPoints === null && e.reason === "removed") &&
        evs.every((e) => e.changedBy === instructor.id),
      JSON.stringify(evs.map((e) => [e.oldPoints, e.newPoints, e.reason])),
    );
    const [evc] = await db.select().from(schema.gradeOverrideEvents).where(eq(schema.gradeOverrideEvents.overrideId, oc.id));
    check("course-total override history keeps percent and letter", evc?.newPercent === 81 && evc?.newLetter === "A+");
    await expectReject("override history can't be edited", (tx) => tx.update(schema.gradeOverrideEvents).set({ reason: "forged" }).where(eq(schema.gradeOverrideEvents.id, evs[0].id)), /append-only/i);
    await expectReject("override history can't be deleted", (tx) => tx.delete(schema.gradeOverrideEvents).where(eq(schema.gradeOverrideEvents.id, evs[0].id)), /append-only/i);
    await expectReject("an override with history can't be deleted (its history would be orphaned)", (tx) => tx.delete(schema.gradeOverrides).where(eq(schema.gradeOverrides.id, o1.id)), /foreign key|violates|restrict/i);
    // Deleting an assignment that never had a submission but has override history.
    const [asgNoWork] = await db.insert(schema.assignments).values({ courseId: courseA.id, sectionId: secA.id, title: "No work", instructions: "x", dueAt: new Date(Date.now() + 86_400_000), maxPoints: 10 }).returning();
    await db.insert(schema.gradeOverrides).values(ov({ assignmentId: asgNoWork.id, points: 4 }));
    const delErr = await rejected((tx) => tx.delete(schema.assignments).where(eq(schema.assignments.id, asgNoWork.id)));
    check("an assignment with override history can't be deleted (RESTRICT keeps the history)", delErr !== null, delErr ?? "deleted");

    // 0016 (T1-gradebook-6): the history keeps the calculated value the actions pass through the
    // transaction-local setting eduwave.override_calculated; without it the value is NULL, as before.
    const ovEvents = (overrideId: string) => db.select().from(schema.gradeOverrideEvents).where(eq(schema.gradeOverrideEvents.overrideId, overrideId)).orderBy(schema.gradeOverrideEvents.createdAt);
    const [noWorkOv] = await db.select().from(schema.gradeOverrides).where(eq(schema.gradeOverrides.assignmentId, asgNoWork.id));
    const withCalculated = (value: string, fn: (tx: typeof db) => Promise<unknown>) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('eduwave.override_calculated', ${value}, true)`);
        await fn(tx);
      });
    await withCalculated("6.5", (tx) => tx.update(schema.gradeOverrides).set({ points: 5, reason: "calc test" }).where(eq(schema.gradeOverrides.id, noWorkOv.id)));
    // The setting ended with that transaction: PostgreSQL now reads it back as '' (not NULL) in
    // this session, which the trigger must store as NULL instead of failing on ''::double precision.
    const staleErr = await rejected(async (tx) => {
      await tx.update(schema.gradeOverrides).set({ points: 3, reason: "no setting" }).where(eq(schema.gradeOverrides.id, noWorkOv.id));
      throw new Error("rollback");
    });
    await db.update(schema.gradeOverrides).set({ points: 3, reason: "no setting" }).where(eq(schema.gradeOverrides.id, noWorkOv.id));
    const calcEvs = await ovEvents(noWorkOv.id);
    check(
      "override history (0016): an item row keeps the calculated points passed in its transaction; none passed = NULL (also after an earlier transaction set it)",
      calcEvs.length === 3 &&
        calcEvs[0].calculatedPoints === null &&
        calcEvs[1].calculatedPoints === 6.5 && calcEvs[1].calculatedPercent === null && calcEvs[1].oldPoints === 4 && calcEvs[1].newPoints === 5 &&
        calcEvs[2].calculatedPoints === null &&
        staleErr === "rollback",
      `${JSON.stringify(calcEvs.map((e) => [e.oldPoints, e.newPoints, e.calculatedPoints, e.calculatedPercent]))}; stale setting: ${staleErr}`,
    );
    await withCalculated("72.25", (tx) => tx.update(schema.gradeOverrides).set({ percent: 82, reason: "course calc test" }).where(eq(schema.gradeOverrides.id, oc.id)));
    const courseCalc = (await ovEvents(oc.id)).find((e) => e.reason === "course calc test");
    check("override history (0016): a course-total row keeps the calculated percent (not as points)", courseCalc?.calculatedPercent === 72.25 && courseCalc?.calculatedPoints === null, JSON.stringify(courseCalc && [courseCalc.calculatedPoints, courseCalc.calculatedPercent]));
    await expectReject("override history (0016): the recorded calculated value can't be edited", (tx) => tx.update(schema.gradeOverrideEvents).set({ calculatedPoints: 10 }).where(eq(schema.gradeOverrideEvents.id, calcEvs[1].id)), /append-only/i);
    await expectReject("override history (0016): a calculated value that isn't a number is refused (the change is rolled back)", async (tx) => {
      await tx.execute(sql`select set_config('eduwave.override_calculated', ${"not a number"}, true)`);
      await tx.update(schema.gradeOverrides).set({ points: 2, reason: "bad calc" }).where(eq(schema.gradeOverrides.id, noWorkOv.id));
    }, /invalid input syntax|double precision/i);
    void catA;
  }

  // ---- history ---------------------------------------------------------------------
  const [ev] =await db.insert(schema.auditLog).values({ userId: student.id, action: "login" }).returning();
  await expectReject("audit log rows can't be edited", (tx) => tx.update(schema.auditLog).set({ action: "x" }).where(eq(schema.auditLog.id, ev.id)), /append-only/i);
  await expectReject("audit log rows can't be deleted", (tx) => tx.delete(schema.auditLog).where(eq(schema.auditLog.id, ev.id)), /append-only/i);
  await expectReject("users with academic records can't be deleted", (tx) => tx.delete(schema.users).where(eq(schema.users.id, student.id)), /foreign key|violates|append-only/i);
  const maintenance = await rejected(async (tx) => {
    await tx.execute(sql`set local eduwave.allow_history_maintenance = 'on'`);
    await tx.delete(schema.auditLog).where(eq(schema.auditLog.id, ev.id));
  });
  check("deliberate history maintenance is possible for a DBA", maintenance === null, maintenance ?? "");

  // ---- 4.6 gradebook: categories, scale, overrides and their append-only history ------------------
  // (QA round 1, tester 1.) The student is enrolled in course A (above); course B is a different course.
  const eventsOf = (overrideId: string) => db.select().from(schema.gradeOverrideEvents).where(eq(schema.gradeOverrideEvents.overrideId, overrideId));
  const [courseC] = await db.insert(schema.courses).values({ code: `C${tag}`, title: "C", department: "D", term: "T", instructorId: instructor.id }).returning();
  const bandsC = await db.select().from(schema.gradeBands).where(eq(schema.gradeBands.courseId, courseC.id));
  check(
    "a new course gets the default 10-point scale as data (trigger)",
    bandsC.length === 8 && bandsC.find((b) => b.letter === "O")?.minPercent === 90 && bandsC.find((b) => b.letter === "F")?.minPercent === 0 && bandsC.find((b) => b.letter === "A+")?.points === 9,
    JSON.stringify(bandsC.map((b) => b.letter)),
  );
  check("a new course uses the points total method", (await db.select({ m: schema.courses.gradeTotalMethod }).from(schema.courses).where(eq(schema.courses.id, courseC.id)))[0].m === "points");
  await expectReject("a scale can't list a letter twice", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseC.id, letter: "O", label: "x", minPercent: 95, points: 10 }), /duplicate|unique|primary/i);
  await expectReject("a band minimum above 100 refused", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseC.id, letter: "Z", label: "x", minPercent: 101, points: 1 }), /check|min/i);
  await expectReject("negative grade points refused", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseC.id, letter: "Z", label: "x", minPercent: 10, points: -1 }), /check|points/i);
  await expectReject("a 9-character letter refused", (tx) => tx.insert(schema.gradeBands).values({ courseId: courseC.id, letter: "ABCDEFGHI", label: "x", minPercent: 10, points: 1 }), /check|letter/i);

  const [gcatA, gcatA2, gcatB] = await db
    .insert(schema.gradeCategories)
    .values([
      { courseId: courseA.id, name: "Internal", weight: 60 },
      { courseId: courseA.id, name: "External", weight: 40 },
      { courseId: courseB.id, name: "Internal", weight: 100 },
    ])
    .returning();
  check("the same category name is allowed in two courses", Boolean(gcatB));
  await expectReject("a category name is unique within a course", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "Internal", weight: 0 }), /duplicate|unique/i);
  await expectReject("a category weight above 100 refused", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "Big", weight: 100.5 }), /check|weight/i);
  await expectReject("a negative category weight refused", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "Neg", weight: -1 }), /check|weight/i);
  await expectReject("a blank category name refused", (tx) => tx.insert(schema.gradeCategories).values({ courseId: courseA.id, name: "   ", weight: 1 }), /check|name/i);
  await expectReject("an assignment can't be put into ANOTHER course's category", (tx) => tx.update(schema.assignments).set({ gradeCategoryId: gcatB.id }).where(eq(schema.assignments.id, asg.id)), /foreign key|same_course/i);
  await expectReject("a quiz can't be put into ANOTHER course's category", (tx) => tx.update(schema.quizzes).set({ gradeCategoryId: gcatB.id }).where(eq(schema.quizzes.id, quiz1.id)), /foreign key|same_course/i);
  await db.update(schema.assignments).set({ gradeCategoryId: gcatA.id }).where(eq(schema.assignments.id, asg.id));
  await db.delete(schema.gradeCategories).where(eq(schema.gradeCategories.id, gcatA.id));
  const [asgAfter] = await db.select({ c: schema.assignments.gradeCategoryId, r: schema.assignments.gradesReleased }).from(schema.assignments).where(eq(schema.assignments.id, asg.id));
  check("deleting a category leaves its items (uncategorised, still released)", asgAfter.c === null && asgAfter.r === true);

  // Overrides.
  const ov = schema.gradeOverrides;
  // Its own enrolled student: the gradebook block above already holds overrides for `student`
  // in course A (one row per student and target), which would collide with the rows made here.
  const [gStudent] = await db
    .insert(schema.users)
    .values({ role: "student", name: "T Student G", email: `stu-g-${tag}@test.local`, studentId: `G${tag}`.toUpperCase(), passwordHash: "x" })
    .returning();
  await db.insert(schema.enrollments).values({ courseId: courseA.id, userId: gStudent.id });
  const base = { courseId: courseA.id, studentId: gStudent.id, setBy: instructor.id };
  await expectReject("an override can't target a student who isn't enrolled", (tx) => tx.insert(ov).values({ courseId: courseB.id, studentId: student.id, assignmentId: null, quizId: null, percent: 50, reason: "x", setBy: instructor.id }), /not enrolled/i);
  await expectReject("an item override above the assignment's maximum refused", (tx) => tx.insert(ov).values({ ...base, assignmentId: asg.id, points: 11, reason: "too much" }), /above the assignment|maximum/i);
  await expectReject("a negative item override refused", (tx) => tx.insert(ov).values({ ...base, assignmentId: asg.id, points: -1, reason: "neg" }), /check|points/i);
  await expectReject("an override can't name an assignment AND a quiz", (tx) => tx.insert(ov).values({ ...base, assignmentId: asg.id, quizId: quiz1.id, points: 1, reason: "both" }), /check|target/i);
  await expectReject("an item override can't carry a percentage or letter", (tx) => tx.insert(ov).values({ ...base, assignmentId: asg.id, points: 1, percent: 50, reason: "mixed" }), /check|value/i);
  await expectReject("a course-total override can't carry item points", (tx) => tx.insert(ov).values({ ...base, points: 5, reason: "mixed" }), /check|value/i);
  await expectReject("a course-total percentage above 100 refused", (tx) => tx.insert(ov).values({ ...base, percent: 101, reason: "high" }), /check|value/i);
  await expectReject("an override needs a reason", (tx) => tx.insert(ov).values({ ...base, assignmentId: asg.id, points: 1, reason: "   " }), /check|reason/i);
  await expectReject("an override's letter must exist in the course's scale", (tx) => tx.insert(ov).values({ ...base, letter: "Z", reason: "no such letter" }), /foreign key|letter/i);
  await expectReject("an override can't name another course's assignment", (tx) => tx.insert(ov).values({ courseId: courseB.id, studentId: student.id, assignmentId: asg.id, points: 1, reason: "cross", setBy: instructor.id }), /foreign key|same_course|not enrolled/i);

  const [o1] = await db.insert(ov).values({ ...base, assignmentId: asg.id, points: 7, reason: "first reason" }).returning();
  await expectReject("one override per student and item", (tx) => tx.insert(ov).values({ ...base, assignmentId: asg.id, points: 8, reason: "dup" }), /duplicate|unique/i);
  const ev1 = await eventsOf(o1.id);
  check(
    "creating an override writes a history row (new value, reason, who) by trigger",
    ev1.length === 1 && ev1[0].newPoints === 7 && ev1[0].oldPoints === null && ev1[0].reason === "first reason" && ev1[0].changedBy === instructor.id,
    JSON.stringify(ev1.map((e) => [e.oldPoints, e.newPoints])),
  );
  await db.update(ov).set({ points: 9, reason: "second reason" }).where(eq(ov.id, o1.id));
  const ev2 = (await eventsOf(o1.id)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  check("changing it writes another row with old and new points", ev2.length === 2 && ev2.some((e) => e.oldPoints === 7 && e.newPoints === 9 && e.reason === "second reason"), JSON.stringify(ev2.map((e) => [e.oldPoints, e.newPoints])));
  await db.update(ov).set({ points: 9, reason: "second reason" }).where(eq(ov.id, o1.id));
  check("an update that changes nothing writes no history", (await eventsOf(o1.id)).length === 2);
  await db.update(ov).set({ reason: "same points, new reason" }).where(eq(ov.id, o1.id));
  check("a changed reason alone is recorded", (await eventsOf(o1.id)).length === 3);
  await db.update(ov).set({ points: null, reason: "removed: decision reversed" }).where(eq(ov.id, o1.id));
  const ev4 = await eventsOf(o1.id);
  check("a removal (values cleared) is recorded with its reason", ev4.length === 4 && ev4.some((e) => e.newPoints === null && e.oldPoints === 9 && e.reason === "removed: decision reversed"));
  await expectReject("an override's student can't be changed", (tx) => tx.update(ov).set({ studentId: instructor.id }).where(eq(ov.id, o1.id)), /can't change|foreign key/i);
  await expectReject("an override's item can't be changed", (tx) => tx.update(ov).set({ assignmentId: null, quizId: quiz1.id }).where(eq(ov.id, o1.id)), /can't change/i);
  await expectReject("override history can't be edited", (tx) => tx.update(schema.gradeOverrideEvents).set({ reason: "rewritten" }).where(eq(schema.gradeOverrideEvents.overrideId, o1.id)), /append-only/i);
  await expectReject("override history can't be deleted", (tx) => tx.delete(schema.gradeOverrideEvents).where(eq(schema.gradeOverrideEvents.overrideId, o1.id)), /append-only/i);
  await expectReject("an override with history can't be deleted", (tx) => tx.delete(ov).where(eq(ov.id, o1.id)), /foreign key|violates|restrict/i);
  await expectReject("a user who made or received an override can't be deleted", (tx) => tx.delete(schema.users).where(eq(schema.users.id, instructor.id)), /foreign key|violates|restrict/i);
  await db.update(ov).set({ points: 9, reason: "back again" }).where(eq(ov.id, o1.id));
  await expectReject("an assignment's maximum can't drop below an override already given", (tx) => tx.update(schema.assignments).set({ maxPoints: 8 }).where(eq(schema.assignments.id, asg.id)), /below a grade/i);
  const [oc] = await db.insert(ov).values({ ...base, percent: 72, letter: "A", reason: "course total" }).returning();
  check("a course-total override with a percentage and a letter from the scale is accepted", Boolean(oc));
  await expectReject("a scale letter used by an override can't be deleted", (tx) => tx.delete(schema.gradeBands).where(and(eq(schema.gradeBands.courseId, courseA.id), eq(schema.gradeBands.letter, "A"))), /foreign key|violates|restrict/i);
  void gcatA2;

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("FAIL  unexpected error:", err);
  process.exit(1);
});
