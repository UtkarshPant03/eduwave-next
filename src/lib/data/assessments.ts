/**
 * Quizzes and assignments: student views (with answer-key protection) and
 * instructor views (analytics, grading queues). Callers pass an authorised user.
 */
import "server-only";
import { notFound } from "next/navigation";
import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth/dal";
import { courseForInstructor, courseForStudent } from "@/lib/access";
import { gradedResult, isCorrect, normalizeShortAnswer } from "@/lib/questions";
import { finalizeExpiredAttempts, finalizeIfExpired, givenQuestionIds, GRACE_MS } from "@/lib/quiz-engine";
import { gradeVisibleToStudent } from "@/lib/marking";
import { reviewView } from "@/lib/quiz-review";
import { assignmentForUser, quizClosesForAll, quizForUser } from "./overrides";
import { staffOf } from "./sql";
import { groupVersionsOf } from "./groups";
import { currentScheme, loadSchemes, markingHistory, resultsOf, type MarkingEvent } from "./marking";

const { users, questions, attempts, answers, assignments, submissions, files, enrollments } = schema;

/* =============================== quizzes =============================== */

/** Number of questions an attempt is given: fixed questions + each random slot's picks. */
async function questionsPerAttempt(quizId: string) {
  const [fixed, slots] = await Promise.all([
    db.$count(questions, and(eq(questions.quizId, quizId), isNull(questions.slotId))),
    db.select({ n: sql<number>`coalesce(sum(${schema.quizSlots.pickCount}), 0)`.mapWith(Number) }).from(schema.quizSlots).where(eq(schema.quizSlots.quizId, quizId)),
  ]);
  return fixed + (slots[0]?.n ?? 0);
}

/** A student's response, translated into THIS attempt's display order. */
export type StudentResponse = { selectedIndex: number | null; selectedIndexes: number[] | null; text: string | null; number: number | null };

/**
 * Everything the quiz page needs for one student, in THIS student's shuffled order.
 * Option indexes are display positions. What a FINISHED attempt shows follows the quiz's
 * review options (4.10, src/lib/quiz-review.ts): with the defaults, the answer key (correct
 * options, accepted answers, numerical values and tolerances), right/wrong marks and
 * explanations are only included once the quiz has closed for everyone (deadline incl.
 * overrides, plus grace), so the key can't be shared early. Anything not allowed is
 * removed here, before rendering. Timing uses the student's own overrides (4.10).
 *
 * `attemptNumber` picks a finished attempt to review; by default the open attempt (if any)
 * or else the latest finished one is shown.
 */
export async function getStudentQuiz(user: CurrentUser, quizId: string, attemptNumber?: number) {
  const row = await db.query.quizzes.findFirst({ where: (q, { eq }) => eq(q.id, quizId) });
  if (!row) notFound();
  const course = await courseForStudent(user, row.courseId);
  // 4.10: this student's own opening, deadline, time limit and attempts. Other students'
  // overrides never reach the page (only the latest close for everyone is used, below).
  const [quiz, closesForAll] = await Promise.all([quizForUser(row, user.id), quizClosesForAll([row])]);
  const closesAt = closesForAll.get(row.id) ?? row.deadline;

  const load = () => db.query.attempts.findMany({ where: (a, { and, eq }) => and(eq(a.quizId, quizId), eq(a.studentId, user.id)), orderBy: (a, { asc }) => asc(a.attemptNumber) });
  let mine = await load();
  const open = mine.find((a) => !a.submittedAt);
  if (open && (await finalizeIfExpired(open, quiz))) mine = await load();

  const current = mine.find((a) => !a.submittedAt) ?? null;
  const finished = mine.filter((a) => a.submittedAt);
  const picked = current ?? (attemptNumber ? finished.find((a) => a.attemptNumber === attemptNumber) : undefined) ?? finished.at(-1) ?? null;
  const now = Date.now();
  // Review options (4.10). Unreleased grades (4.6) remove score, marks, answers and
  // explanations whatever the options say. "After close" waits for the latest deadline of
  // anyone plus the grace period: otherwise a student who has finished could pass the key
  // to someone still saving their last answers (or working under an extension).
  const released = quiz.gradesReleased;
  const review = reviewView(quiz, closesAt, now, GRACE_MS);
  const show = {
    score: review.allowed.has("score"),
    responses: review.allowed.has("responses"),
    marks: review.allowed.has("marks"),
    answers: review.allowed.has("answers"),
    explanations: review.allowed.has("explanations"),
  };
  const attempt = picked && !show.score ? { ...picked, score: null } : picked;
  const graded = show.score ? gradedResult(finished.map((a) => ({ attemptNumber: a.attemptNumber, score: a.score ?? 0, total: a.total })), quiz.gradingMethod) : null;

  const notOpenYet = quiz.opensAt != null && quiz.opensAt.getTime() > now;
  const canStart = !current && finished.length < quiz.maxAttempts && quiz.deadline.getTime() > now && !notOpenYet;

  const reviewing = Boolean(attempt?.submittedAt);
  // Kept for the page: right/wrong marks are shown.
  const revealAnswers = reviewing && show.marks;
  // What becomes visible only after the quiz closes (for the page's hint).
  const later = review.phase === "immediate" ? quiz.reviewAfterClose.filter((i) => !review.allowed.has(i) && (released || i === "responses")) : [];
  // Never reveal that someone else has a later deadline: the date is shown only if it is this student's own.
  const closesAtShown = closesAt.getTime() === quiz.deadline.getTime() ? closesAt : null;
  const questionRows = await db.query.questions.findMany({
    where: (q, { eq }) => eq(q.quizId, quizId),
    orderBy: (q, { asc }) => asc(q.position),
  });
  const saved = attempt ? await db.query.answers.findMany({ where: (a, { eq }) => eq(a.attemptId, attempt.id) }) : [];
  const savedBy = new Map(saved.map((a) => [a.questionId, a]));

  const layout = attempt?.layout;
  const byId = new Map(questionRows.map((q) => [q.id, q]));
  const ordered = attempt ? givenQuestionIds(layout, questionRows).map((id) => byId.get(id)!).filter(Boolean) : [];

  return {
    course,
    quiz,
    attempt,
    attempts: mine.map((a) => ({ id: a.id, attemptNumber: a.attemptNumber, score: show.score ? a.score : null, total: a.total, startedAt: a.startedAt, submittedAt: a.submittedAt })),
    graded,
    released,
    show,
    later,
    phase: review.phase,
    closesAtShown,
    canStart,
    notOpenYet,
    questionCount: await questionsPerAttempt(quiz.id),
    revealAnswers,
    questions: ordered.map((q) => {
      const order = layout?.optionOrders[q.id] ?? q.options.map((_, i) => i); // display -> original
      const toDisplay = (orig: number) => order.indexOf(orig);
      // A finished attempt's responses are shown only when the review options allow it
      // (an open attempt always gets its own saved answers back, for the runner).
      const s = !reviewing || show.responses ? savedBy.get(q.id) : undefined;
      const response: StudentResponse = {
        selectedIndex: s?.selectedIndex == null ? null : toDisplay(s.selectedIndex),
        selectedIndexes: s?.selectedIndexes ? s.selectedIndexes.map(toDisplay).sort((a, b) => a - b) : null,
        text: s?.textAnswer ?? null,
        number: s?.numberAnswer ?? null,
      };
      return {
        id: q.id,
        type: q.type,
        prompt: q.prompt,
        points: q.points,
        options: order.map((orig) => q.options[orig]),
        response,
        // Explicitly null unless allowed now: the answer key never reaches the browser early.
        key: reviewing && (show.marks || show.answers || show.explanations)
          ? (() => {
              const own = savedBy.get(q.id);
              return {
                correct: show.marks ? isCorrect(q, own ? { selectedIndex: own.selectedIndex, selectedIndexes: own.selectedIndexes, textAnswer: own.textAnswer, numberAnswer: own.numberAnswer } : null) : null,
                correctIndex: show.answers && q.correctIndex != null ? toDisplay(q.correctIndex) : null,
                correctIndexes: show.answers && q.correctIndexes ? q.correctIndexes.map(toDisplay).sort((a, b) => a - b) : null,
                acceptedAnswers: show.answers ? q.acceptedAnswers : null,
                numericAnswer: show.answers ? q.numericAnswer : null,
                tolerance: show.answers ? q.tolerance : null,
                explanation: show.explanations ? q.explanation : null,
              };
            })()
          : null,
      };
    }),
  };
}

export type StudentQuizQuestion = Awaited<ReturnType<typeof getStudentQuiz>>["questions"][number];

/**
 * Instructor analytics. Results are per student and use the quiz's grading method (the
 * same value as the gradebook); question statistics count every finished attempt.
 */
export async function getQuizAnalytics(user: CurrentUser, quizId: string) {
  const quiz = await db.query.quizzes.findFirst({ where: (q, { eq }) => eq(q.id, quizId) });
  if (!quiz) notFound();
  const course = await courseForInstructor(user, quiz.courseId, "grade.view");
  await finalizeExpiredAttempts({ quizId: quiz.id });

  const [questionRows, slots, attemptRows, answerRows] = await Promise.all([
    db.select().from(questions).where(eq(questions.quizId, quizId)).orderBy(asc(questions.position), asc(questions.id)),
    db.select().from(schema.quizSlots).where(eq(schema.quizSlots.quizId, quizId)).orderBy(asc(schema.quizSlots.position)),
    db
      .select({
        studentUserId: attempts.studentId,
        name: users.name,
        studentId: users.studentId,
        attemptNumber: attempts.attemptNumber,
        score: attempts.score,
        total: attempts.total,
        startedAt: attempts.startedAt,
        submittedAt: attempts.submittedAt,
      })
      .from(attempts)
      .innerJoin(users, eq(attempts.studentId, users.id))
      .where(eq(attempts.quizId, quizId))
      .orderBy(asc(users.name), asc(attempts.attemptNumber)),
    db
      .select({ questionId: answers.questionId, selectedIndex: answers.selectedIndex, selectedIndexes: answers.selectedIndexes, textAnswer: answers.textAnswer, numberAnswer: answers.numberAnswer })
      .from(answers)
      .innerJoin(attempts, eq(attempts.id, answers.attemptId))
      .where(and(eq(answers.quizId, quizId), isNotNull(attempts.submittedAt))),
  ]);

  // Per student: every attempt, plus the value that counts under the grading method.
  const byStudent = new Map<string, typeof attemptRows>();
  for (const a of attemptRows) byStudent.set(a.studentUserId, [...(byStudent.get(a.studentUserId) ?? []), a]);
  const results = [...byStudent.values()].map((list) => {
    const done = list.filter((a) => a.submittedAt);
    const graded = gradedResult(done.map((a) => ({ attemptNumber: a.attemptNumber, score: a.score ?? 0, total: a.total })), quiz.gradingMethod);
    const last = list[list.length - 1];
    return {
      name: last.name,
      studentId: last.studentId,
      attempts: list,
      finishedCount: done.length,
      inProgress: list.some((a) => !a.submittedAt),
      score: graded?.score ?? null,
      total: graded?.total ?? last.total,
      // Time of the latest finished attempt (for the duration column).
      startedAt: (done.at(-1) ?? last).startedAt,
      submittedAt: done.at(-1)?.submittedAt ?? null,
    };
  });
  results.sort((a, b) => (b.score ?? -1) / Math.max(b.total, 1) - (a.score ?? -1) / Math.max(a.total, 1));

  const answersBy = new Map<string, typeof answerRows>();
  for (const a of answerRows) answersBy.set(a.questionId, [...(answersBy.get(a.questionId) ?? []), a]);
  const slotName = new Map(slots.map((s) => [s.id, s.categoryName]));
  const questionStats = questionRows.map((q) => {
    const given = answersBy.get(q.id) ?? [];
    const correct = given.filter((a) => isCorrect(q, a)).length;
    const optionCounts = q.options.map((_, i) => given.filter((a) => a.selectedIndex === i || (a.selectedIndexes ?? []).includes(i)).length);
    // Most common typed answers (short answer / numerical), to spot misconceptions.
    const typed = new Map<string, number>();
    for (const a of given) {
      const v = a.textAnswer != null ? normalizeShortAnswer(a.textAnswer) : a.numberAnswer != null ? String(a.numberAnswer) : null;
      if (v != null) typed.set(v, (typed.get(v) ?? 0) + 1);
    }
    return {
      id: q.id,
      type: q.type,
      position: q.position,
      prompt: q.prompt,
      points: q.points,
      options: q.options,
      correctIndex: q.correctIndex,
      correctIndexes: q.correctIndexes,
      acceptedAnswers: q.acceptedAnswers,
      numericAnswer: q.numericAnswer,
      tolerance: q.tolerance,
      pool: q.slotId ? (slotName.get(q.slotId) ?? "Random") : null,
      answered: given.length,
      correct,
      optionCounts,
      topTyped: [...typed.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    };
  });

  const [{ n: classSize }] = await db.select({ n: count() }).from(enrollments).where(eq(enrollments.courseId, quiz.courseId));

  return { course, quiz, slots, questionStats, results, classSize, questionCount: await questionsPerAttempt(quiz.id) };
}

/* ============================= assignments ============================= */

export type SubmissionFile = { id: string; name: string; size: number; mimeType: string };
export type SubmissionVersion = { id: string | null; versionNumber: number; text: string | null; submittedAt: Date; files: SubmissionFile[] };
type SubmissionRow = { id: string; text: string | null; fileId: string | null; submittedAt: Date };

/**
 * Every version of each submission (oldest first) with its files. A submission written
 * before versions existed and not back-filled shows as one version built from the row.
 */
async function versionsOf(subs: SubmissionRow[]) {
  const out = new Map<string, SubmissionVersion[]>();
  if (subs.length === 0) return out;
  const ids = subs.map((s) => s.id);
  const [versions, fileRows] = await Promise.all([
    db
      .select({ id: schema.submissionVersions.id, submissionId: schema.submissionVersions.submissionId, versionNumber: schema.submissionVersions.versionNumber, text: schema.submissionVersions.text, submittedAt: schema.submissionVersions.submittedAt })
      .from(schema.submissionVersions)
      .where(inArray(schema.submissionVersions.submissionId, ids))
      .orderBy(asc(schema.submissionVersions.versionNumber)),
    db
      .select({ versionId: schema.submissionFiles.versionId, id: files.id, name: files.name, size: files.size, mimeType: files.mimeType })
      .from(schema.submissionFiles)
      .innerJoin(schema.submissionVersions, eq(schema.submissionVersions.id, schema.submissionFiles.versionId))
      .innerJoin(files, eq(files.id, schema.submissionFiles.fileId))
      .where(inArray(schema.submissionVersions.submissionId, ids))
      .orderBy(asc(schema.submissionFiles.position)),
  ]);
  const filesBy = new Map<string, SubmissionFile[]>();
  for (const { versionId, ...f } of fileRows) filesBy.set(versionId, [...(filesBy.get(versionId) ?? []), f]);
  for (const v of versions) if (v.submissionId) out.set(v.submissionId, [...(out.get(v.submissionId) ?? []), { id: v.id, versionNumber: v.versionNumber, text: v.text, submittedAt: v.submittedAt, files: filesBy.get(v.id) ?? [] }]);

  const legacy = subs.filter((s) => !out.has(s.id));
  if (legacy.length) {
    const legacyFiles = legacy.some((s) => s.fileId)
      ? await db.select({ id: files.id, name: files.name, size: files.size, mimeType: files.mimeType }).from(files).where(inArray(files.id, legacy.flatMap((s) => (s.fileId ? [s.fileId] : []))))
      : [];
    for (const s of legacy) out.set(s.id, [{ id: null, versionNumber: 1, text: s.text, submittedAt: s.submittedAt, files: legacyFiles.filter((f) => f.id === s.fileId) }]);
  }
  return out;
}

/** Feedback files per submission (newest last). */
async function feedbackFilesOf(submissionIds: string[]) {
  const out = new Map<string, (SubmissionFile & { feedbackFileId: string; createdAt: Date })[]>();
  if (submissionIds.length === 0) return out;
  const rows = await db
    .select({ feedbackFileId: schema.feedbackFiles.id, submissionId: schema.feedbackFiles.submissionId, createdAt: schema.feedbackFiles.createdAt, id: files.id, name: files.name, size: files.size, mimeType: files.mimeType })
    .from(schema.feedbackFiles)
    .innerJoin(files, eq(files.id, schema.feedbackFiles.fileId))
    .where(inArray(schema.feedbackFiles.submissionId, submissionIds))
    .orderBy(asc(schema.feedbackFiles.createdAt));
  for (const { submissionId, ...f } of rows) out.set(submissionId, [...(out.get(submissionId) ?? []), f]);
  return out;
}

export async function getAssignmentForStudent(user: CurrentUser, assignmentId: string) {
  const stored = await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, assignmentId) });
  if (!stored) notFound();
  const course = await courseForStudent(user, stored.courseId);
  // 4.10: this student's own due date and late window (extensions); never anyone else's.
  const assignment = await assignmentForUser(stored, user.id);
  const row = (await db.query.submissions.findFirst({ where: (s, { and, eq }) => and(eq(s.assignmentId, assignmentId), eq(s.studentId, user.id)) })) ?? null;
  // Unreleased grades (4.6 item release; 4.9 marking workflow: this submission's own release)
  // never leave the server: the grade, feedback, grader, rubric/guide results and feedback
  // files are removed here, before anything is rendered. `locked` still tells the page that
  // the work can't be changed any more (it has been graded).
  const released = gradeVisibleToStudent(assignment, row);
  const submission = row && !released ? { ...row, grade: null, feedback: null, gradedAt: null, gradedBy: null, markingSchemeId: null, markingState: "not_marked" as const, markingStateBy: null, markingStateAt: null } : row;
  const locked = row?.grade != null;
  const versions = row ? ((await versionsOf([row])).get(row.id) ?? []) : [];
  // Feedback files reach the student only with the grade (like the feedback text).
  const feedbackFiles = released && row?.grade != null ? ((await feedbackFilesOf([row.id])).get(row.id) ?? []) : [];
  // 4.9: the rubric or guide students see before submitting (no results), and the results of
  // their own marking once released (with the scheme version it was marked with).
  const scheme = await currentScheme(assignment.id);
  const marked = released && row?.grade != null && row.markingSchemeId ? row.markingSchemeId : null;
  const marking = marked
    ? { scheme: (await loadSchemes([marked])).get(marked) ?? null, results: (await resultsOf([row!.id])).get(row!.id) ?? new Map() }
    : null;
  return { course, assignment, submission, versions, feedbackFiles, released, locked, scheme, marking };
}

/** Grading view: every enrolled student with their submission (if any), its versions and feedback files. */
export async function getAssignmentForInstructor(user: CurrentUser, assignmentId: string) {
  const assignment = await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, assignmentId) });
  if (!assignment) notFound();
  const course = await courseForInstructor(user, assignment.courseId, "grade.edit");
  const rows = await db
    .select({
      studentId: users.id,
      name: users.name,
      universityId: users.studentId,
      submissionId: submissions.id,
      text: submissions.text,
      fileId: submissions.fileId,
      submittedAt: submissions.submittedAt,
      grade: submissions.grade,
      feedback: submissions.feedback,
      gradedAt: submissions.gradedAt,
      markingSchemeId: submissions.markingSchemeId,
      markingState: submissions.markingState,
    })
    .from(enrollments)
    .innerJoin(users, eq(users.id, enrollments.userId))
    .leftJoin(submissions, and(eq(submissions.studentId, users.id), eq(submissions.assignmentId, assignmentId)))
    .where(eq(enrollments.courseId, assignment.courseId))
    .orderBy(sql`${submissions.submittedAt} is null`, asc(users.name));
  const subs = rows.flatMap((r) => (r.submissionId && r.submittedAt ? [{ id: r.submissionId, text: r.text, fileId: r.fileId, submittedAt: r.submittedAt }] : []));
  const subIds = subs.map((s) => s.id);
  // 4.9: the current rubric/guide, older versions some submissions were marked with, results, workflow history.
  const [versions, feedback, scheme, results, history] = await Promise.all([
    versionsOf(subs),
    feedbackFilesOf(subIds),
    currentScheme(assignment.id),
    resultsOf(subIds),
    assignment.markingWorkflow ? markingHistory(subIds) : new Map<string, MarkingEvent[]>(),
  ]);
  const older = await loadSchemes(rows.flatMap((r) => (r.markingSchemeId && r.markingSchemeId !== scheme?.id ? [r.markingSchemeId] : [])));
  return {
    course,
    assignment,
    scheme,
    rows: rows.map((r) => ({
      ...r,
      versions: r.submissionId ? (versions.get(r.submissionId) ?? []) : [],
      feedbackFiles: r.submissionId ? (feedback.get(r.submissionId) ?? []) : [],
      markedWith: r.markingSchemeId ? (r.markingSchemeId === scheme?.id ? scheme : (older.get(r.markingSchemeId) ?? null)) : null,
      results: r.submissionId ? (results.get(r.submissionId) ?? null) : null,
      history: r.submissionId ? (history.get(r.submissionId) ?? []) : [],
    })),
  };
}

/**
 * What "download all" packs: the LATEST version of every submission of the assignment
 * (text and file metadata; file contents are read one at a time while the ZIP streams).
 * Callers must have authorised `grade.edit` on the assignment's course.
 */
export async function latestSubmissionsForDownload(assignmentId: string) {
  const rows = await db
    .select({ id: submissions.id, text: submissions.text, fileId: submissions.fileId, submittedAt: submissions.submittedAt, groupSubmissionId: submissions.groupSubmissionId, userId: users.id, name: users.name, universityId: users.studentId })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.studentId))
    .where(eq(submissions.assignmentId, assignmentId))
    .orderBy(asc(users.studentId), asc(users.name));
  // Group assignments (4.8): each member's folder holds their group's latest version.
  const own = rows.filter((r) => !r.groupSubmissionId);
  const groupIds = [...new Set(rows.flatMap((r) => (r.groupSubmissionId ? [r.groupSubmissionId] : [])))];
  const [versions, groupVersions] = await Promise.all([versionsOf(own), groupVersionsOf(groupIds)]);
  return rows.map((r) => ({ ...r, latest: (r.groupSubmissionId ? groupVersions.get(r.groupSubmissionId) : versions.get(r.id))?.at(-1) ?? null }));
}

/** Contents of one file (used while streaming an archive). */
export async function fileData(fileId: string) {
  const [row] = await db.select({ data: files.data }).from(files).where(eq(files.id, fileId));
  return row?.data ?? Buffer.alloc(0);
}

/** Ungraded submissions across an instructor's courses (the "to grade" queue). */
export function gradingQueue(instructorId: string, limit = 8) {
  return db
    .select({
      assignmentId: assignments.id,
      title: assignments.title,
      courseCode: schema.courses.code,
      student: users.name,
      submittedAt: submissions.submittedAt,
      late: sql<boolean>`${submissions.submittedAt} > ${assignments.dueAt}`,
    })
    .from(submissions)
    .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
    .innerJoin(schema.courses, eq(schema.courses.id, assignments.courseId))
    .innerJoin(users, eq(users.id, submissions.studentId))
    .where(and(staffOf(instructorId), isNull(submissions.grade)))
    .orderBy(asc(submissions.submittedAt))
    .limit(limit);
}

/* ================================ editing ================================ */

/** An assignment plus what limits editing it (the highest grade already given). */
export async function getAssignmentForEdit(user: CurrentUser, assignmentId: string) {
  const assignment = await db.query.assignments.findFirst({ where: (a, { eq }) => eq(a.id, assignmentId) });
  if (!assignment) notFound();
  const course = await courseForInstructor(user, assignment.courseId);
  const [[{ topGrade, submitted }], [{ topGroup }]] = await Promise.all([
    db
      .select({ topGrade: sql<string | null>`max(${submissions.grade})`, submitted: count() })
      .from(submissions)
      .where(eq(submissions.assignmentId, assignment.id)),
    // Group grades (4.8) limit the maximum too.
    db
      .select({ topGroup: sql<string | null>`max(${schema.groupSubmissions.grade})` })
      .from(schema.groupSubmissions)
      .where(eq(schema.groupSubmissions.assignmentId, assignment.id)),
  ]);
  const top = topGrade == null && topGroup == null ? null : Math.max(Number(topGrade ?? 0), Number(topGroup ?? 0));
  return { course, assignment, topGrade: top, submitted };
}

/**
 * A quiz with its fixed questions and random slots (answer key included: instructors
 * only), how many students have started, and the highest attempt number used.
 */
export async function getQuizForEdit(user: CurrentUser, quizId: string) {
  const quiz = await db.query.quizzes.findFirst({ where: (q, { eq }) => eq(q.id, quizId) });
  if (!quiz) notFound();
  const course = await courseForInstructor(user, quiz.courseId);
  const [qs, slots, [{ started, used }]] = await Promise.all([
    db.select().from(questions).where(and(eq(questions.quizId, quiz.id), isNull(questions.slotId))).orderBy(asc(questions.position)),
    db.select().from(schema.quizSlots).where(eq(schema.quizSlots.quizId, quiz.id)).orderBy(asc(schema.quizSlots.position)),
    db
      .select({ started: sql<number>`count(distinct ${attempts.studentId})`.mapWith(Number), used: sql<number>`coalesce(max(${attempts.attemptNumber}), 0)`.mapWith(Number) })
      .from(attempts)
      .where(eq(attempts.quizId, quiz.id)),
  ]);
  return { course, quiz, questions: qs, slots, attemptCount: started, attemptsUsed: used, questionCount: await questionsPerAttempt(quiz.id) };
}
