import Link from "next/link";
import { CalendarClock, CheckCircle2, Clock, Info, Lock, Play, RotateCcw, Save, Shuffle, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { startAttempt } from "@/app/actions/student";
import { QuizRunner } from "@/components/client/quiz-runner";
import { RelativeTime } from "@/components/client/relative-time";
import { Badge, Button, buttonClass, Card, CourseChip, cx, IconChip, PageHeader, Progress, Table } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { getStudentQuiz, type StudentQuizQuestion } from "@/lib/data/assessments";
import { studentCourseColors } from "@/lib/data/courses";
import { formatDateTime, requestTime } from "@/lib/format";
import { GRADING_METHOD_LABEL } from "@/lib/questions";
import { attemptEndsAt } from "@/lib/quiz-engine";
import { routeIds } from "@/lib/route-ids";

/**
 * A student's quiz (DESIGN_PLAN.md §5.3): the intro (or the locked intro before it opens),
 * the attempt runner, and the result. The result leads with the score in display type (no
 * highlighter: the sun marks finished work, never scores), a bar, the next step in words and
 * the review action; once answers are released, question chips name each result.
 */
export default async function StudentQuizPage({ params, searchParams }: PageProps<"/student/quizzes/[quizId]">) {
  const { quizId } = routeIds(await params);
  const sp = await searchParams;
  const requested = typeof sp.attempt === "string" && /^\d{1,2}$/.test(sp.attempt) ? Number(sp.attempt) : undefined;
  const user = await requireStudent();
  const [{ course, quiz, attempt, attempts, graded, released, canStart, notOpenYet, questionCount, questions, revealAnswers }, colors] = await Promise.all([
    getStudentQuiz(user, quizId, requested),
    studentCourseColors(user.id),
  ]);
  const color = colors.get(course.id) ?? course.color;
  const now = requestTime();
  const multi = quiz.maxAttempts > 1;
  const finished = attempts.filter((a) => a.submittedAt);
  const header = {
    breadcrumbs: [{ label: "My courses", href: "/student/courses" }, { label: course.code, href: `/student/courses/${course.id}` }, { label: quiz.title }],
    eyebrow: (
      <span className="inline-flex flex-wrap items-center gap-2">
        <CourseChip code={course.code} color={color} /> Quiz
      </span>
    ),
    title: quiz.title,
    subtitle: `${questionCount} questions · ${quiz.timeLimitMinutes} min · ${quiz.opensAt && notOpenYet ? `opens ${formatDateTime(quiz.opensAt)} · ` : ""}due ${formatDateTime(quiz.deadline)}`,
  };
  const minutesToDeadline = Math.floor((quiz.deadline.getTime() - now) / 60_000);
  const rule = (icon: ReactNode, text: ReactNode) => (
    <li className="flex items-start gap-3">
      <IconChip size="sm">{icon}</IconChip>
      <span className="pt-1">{text}</span>
    </li>
  );
  const rules = (
    <ul className="space-y-3 text-sm">
      {rule(<Clock />, <>You have {Math.min(quiz.timeLimitMinutes, minutesToDeadline)} minutes. The timer starts when you press Start and keeps running if you leave.</>)}
      {rule(<Save />, "Each answer is saved as you give it. When time runs out, saved answers are submitted.")}
      {rule(<Lock />, multi ? `Up to ${quiz.maxAttempts} attempts, each with its own timer. ${GRADING_METHOD_LABEL[quiz.gradingMethod]} counts.` : "One attempt only.")}
      {quiz.shuffle && rule(<Shuffle />, "Questions and options are shuffled for each student.")}
    </ul>
  );

  // 1. Not started yet
  if (!attempt) {
    const closed = quiz.deadline.getTime() <= now;
    return (
      <>
        <PageHeader {...header} />
        <Card className="mx-auto max-w-2xl">
          {closed ? (
            <p className="flex items-center gap-2 text-sm"><Lock className="size-4" aria-hidden /> The deadline has passed. This quiz can no longer be attempted.</p>
          ) : notOpenYet && quiz.opensAt ? (
            <div className="space-y-5">
              {/* Locked intro: when it opens in display type, how long until then in words
                  (updated each minute, not a countdown animation). */}
              <div className="rounded-control bg-surface-2 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold"><CalendarClock className="size-4 text-primary-ink" aria-hidden /> Not open yet</p>
                <p className="mt-2 text-h2 font-bold">Opens {formatDateTime(quiz.opensAt)}</p>
                <p className="mt-1 text-sm text-muted"><RelativeTime at={quiz.opensAt.getTime()} serverNow={now} /></p>
              </div>
              <p className="text-sm">This quiz opens {formatDateTime(quiz.opensAt)}. Come back then to start it.</p>
              {quiz.description && <p className="text-read">{quiz.description}</p>}
              {rules}
            </div>
          ) : (
            <form action={startAttempt} className="space-y-5">
              <input type="hidden" name="quizId" value={quiz.id} />
              {quiz.description && <p className="text-read">{quiz.description}</p>}
              {rules}
              <Button size="lg" className="w-full"><Play className="size-4" aria-hidden /> Start quiz</Button>
            </form>
          )}
        </Card>
      </>
    );
  }

  // 2. In progress
  if (!attempt.submittedAt) {
    const endsAt = attemptEndsAt(attempt, quiz).getTime();
    return (
      <>
        <PageHeader {...header} subtitle={multi ? `Attempt ${attempt.attemptNumber} of ${quiz.maxAttempts} · ${header.subtitle}` : header.subtitle} />
        <QuizRunner
          quizId={quiz.id}
          questions={questions.map(({ id, type, prompt, points, options, response }) => ({ id, type, prompt, points, options, response }))}
          endsAtMs={endsAt}
          serverNowMs={now}
          leaveHref={`/student/courses/${course.id}`}
        />
      </>
    );
  }

  // 3. Submitted (reviewing one finished attempt)
  const percent = ((attempt.score ?? 0) / Math.max(attempt.total, 1)) * 100;
  const message = !released
    ? "Your answers are submitted. Your score, the answers and explanations will appear when your instructors release the grades."
    : revealAnswers
      ? "Answers and explanations are shown below."
      : "Answers and explanations will be available after the quiz deadline.";
  // Per-question results exist only once answers are released (never sent before).
  const results = revealAnswers ? questions.map((q, i) => ({ n: i + 1, right: Boolean(q.key?.correct) })) : [];
  const toReview = results.filter((r) => !r.right);
  const nextStep = !revealAnswers
    ? null
    : toReview.length === 0
      ? "Every answer is correct."
      : toReview.length === 1
        ? `1 question to review: question ${toReview[0].n}.`
        : `${toReview.length} questions to review, starting with question ${toReview[0].n}.`;

  return (
    <>
      <PageHeader {...header} />
      <section aria-labelledby="score-h" data-course={color} className="mb-6 rounded-card border border-border-strong bg-surface shadow-e2">
        <div aria-hidden className="h-1.5 rounded-t-[13px] bg-course" />
        <div className="grid gap-5 p-4 sm:p-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <div className="min-w-0">
            <h2 id="score-h" className="text-sm text-muted">{multi ? `Your score (attempt ${attempt.attemptNumber})` : "Your score"}</h2>
            {/* The score alone in its own element (tests read "4 / 5"); "points" beside it.
                Unreleased grades (4.6) never reach the page: only "Not released". */}
            {released ? (
              <>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-display font-bold">
                  <span className="tabular-nums">{attempt.score} / {attempt.total}</span>
                  <span className="text-h2 font-semibold text-muted">points</span>
                </p>
                <div className="mt-3 max-w-sm"><Progress value={percent} label="Score" course={color} grow /></div>
              </>
            ) : (
              <p className="mt-1 text-h1 font-bold">Not released</p>
            )}
            <p className="mt-2 text-xs text-muted">Submitted {formatDateTime(attempt.submittedAt)}</p>
            {multi && graded && finished.length > 1 && (
              <p className="mt-2 text-sm">
                Counts towards your grade: <strong className="tabular-nums">{graded.score} / {graded.total}</strong> ({GRADING_METHOD_LABEL[quiz.gradingMethod].toLowerCase()})
              </p>
            )}
            {nextStep && <p className="mt-3 text-read">{nextStep}</p>}
            <p className="mt-2 text-sm">{message}</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row md:flex-col md:items-stretch">
            {toReview.length > 0 && (
              <a href={`#q-${toReview[0].n}`} className={buttonClass("primary", "lg")}>Review question {toReview[0].n}</a>
            )}
            {revealAnswers && <a href="#answers" className={buttonClass(toReview.length ? "secondary" : "primary")}>Review all answers</a>}
            {canStart && (
              <form action={startAttempt}>
                <input type="hidden" name="quizId" value={quiz.id} />
                <Button variant={toReview.length || revealAnswers ? "secondary" : "primary"} className="w-full"><RotateCcw className="size-4" aria-hidden /> Start attempt {finished.length + 1} of {quiz.maxAttempts}</Button>
              </form>
            )}
          </div>
        </div>
        {results.length > 0 && (
          <div className="border-t border-border px-4 py-4 sm:px-6">
            <h3 className="mb-2 text-sm font-semibold">Questions</h3>
            {/* Status pills with an icon AND words; the name says the result (R-A 9). */}
            <ul className="flex flex-wrap gap-2">
              {results.map((r) => (
                <li key={r.n}>
                  <a
                    href={`#q-${r.n}`}
                    className={cx(
                      "inline-flex min-h-11 items-center gap-1 rounded-full border px-3 text-floor font-semibold sm:min-h-8 [&>svg]:size-3.5",
                      r.right ? "border-success bg-success-tint text-success-ink" : "border-danger bg-danger-tint text-danger-ink",
                    )}
                  >
                    {r.right ? <CheckCircle2 aria-hidden /> : <XCircle aria-hidden />}
                    {r.right ? `Q${r.n}` : `Q${r.n} · Review`}
                    <span className="sr-only"> ({r.right ? "correct" : "incorrect"})</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        {released && !revealAnswers && (
          <p className="flex items-start gap-2 rounded-b-[13px] border-t border-border bg-surface-2 px-4 py-3 text-sm text-muted sm:px-6">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> Correct answers and explanations appear after the deadline ({formatDateTime(quiz.deadline)}), once everyone has finished.
          </p>
        )}
      </section>

      {multi && (
        <Card title="Your attempts" className="mb-6" description={`${finished.length} of ${quiz.maxAttempts} used. ${GRADING_METHOD_LABEL[quiz.gradingMethod]} counts towards your grade.`}>
          <Table head={["Attempt", "Score", "Finished", ""]}>
            {attempts.map((a) => (
              <tr key={a.id}>
                <td className="px-2 py-2">Attempt {a.attemptNumber}</td>
                <td className="px-2 py-2 tabular-nums">{!a.submittedAt ? <Badge tone="accent">In progress</Badge> : released ? `${a.score} / ${a.total}` : "Not released"}</td>
                <td className="px-2 py-2 text-muted">{a.submittedAt ? formatDateTime(a.submittedAt) : "–"}</td>
                <td className="px-2 py-2 text-right">
                  {a.submittedAt && a.attemptNumber !== attempt.attemptNumber && (
                    <Link href={`/student/quizzes/${quiz.id}?attempt=${a.attemptNumber}`} className="text-accent underline underline-offset-2">Review attempt {a.attemptNumber}</Link>
                  )}
                  {a.attemptNumber === attempt.attemptNumber && <span className="text-xs text-muted">Shown below</span>}
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <section id="answers" aria-labelledby="answers-h" className="scroll-mt-24">
        <h2 id="answers-h" className="mb-3 text-h2 font-bold">{multi ? `Your answers (attempt ${attempt.attemptNumber})` : "Your answers"}</h2>
        <ol className="space-y-4">
          {questions.map((q, i) => <ReviewItem key={q.id} q={q} n={i + 1} revealed={revealAnswers} />)}
        </ol>
      </section>
    </>
  );
}

/**
 * One reviewed question as a card. Once answers are released it leads with "Correct" or
 * "Incorrect" (icon plus word; "Not quite" is gone, R-S 11) and explains the right answer at
 * reading size. Low scores are never painted red as a whole: only this pill and the picked
 * option carry the status colour.
 */
function ReviewItem({ q, n, revealed }: { q: StudentQuizQuestion; n: number; revealed: boolean }) {
  const key = q.key;
  const r = q.response;
  const right = revealed && key?.correct;
  const noAnswer = r.selectedIndex == null && !r.selectedIndexes?.length && r.text == null && r.number == null;
  return (
    <li id={`q-${n}`} className="scroll-mt-24 rounded-card border border-border bg-surface p-4 text-sm shadow-e1 sm:p-5">
      <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className="font-semibold text-foreground">Question {n}</span>
        {q.points !== 1 && <span>{q.points} points</span>}
        {/* The icon names the result (tests count these images); the word beside it is the
            same text shown visually, hidden from screen readers so it isn't read twice. */}
        {revealed &&
          (right ? (
            <Badge tone="success" icon={<CheckCircle2 aria-label="Correct" />}><span aria-hidden>Correct</span></Badge>
          ) : (
            <Badge tone="danger" icon={<XCircle aria-label="Incorrect" />}><span aria-hidden>Incorrect</span></Badge>
          ))}
      </p>
      <p className="font-semibold leading-snug [overflow-wrap:anywhere]">{q.prompt}</p>
      {q.options.length > 0 ? (
        <ul className="mt-3 grid gap-1.5">
          {q.options.map((opt, k) => {
            const picked = q.type === "multiple" ? (r.selectedIndexes ?? []).includes(k) : r.selectedIndex === k;
            const correct = q.type === "multiple" ? (key?.correctIndexes ?? []).includes(k) : key?.correctIndex === k;
            return (
              <li key={k} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-control border px-3 py-2 ${correct ? "border-success bg-success-tint" : picked && revealed ? "border-danger bg-danger-tint" : picked ? "border-primary bg-primary-tint" : "border-border"}`}>
                {opt}
                <span className="flex flex-wrap gap-1">
                  {picked && <Badge tone={revealed ? (correct ? "success" : "danger") : "accent"}>Your answer</Badge>}
                  {correct && <Badge tone="success">Correct</Badge>}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="mt-3 grid gap-1.5">
          {(r.text != null || r.number != null) && (
            <p className={`rounded-control border px-3 py-2 ${revealed ? (right ? "border-success bg-success-tint" : "border-danger bg-danger-tint") : "border-primary bg-primary-tint"}`}>
              Your answer: <strong>{r.text ?? r.number}</strong>
            </p>
          )}
          {key && (
            <p className="rounded-control border border-success bg-success-tint px-3 py-2">
              {q.type === "numerical"
                ? <>Correct answer: <strong>{key.numericAnswer}</strong>{key.tolerance ? <> (± {key.tolerance} accepted)</> : null}</>
                : <>Accepted answer{(key.acceptedAnswers?.length ?? 0) > 1 ? "s" : ""}: <strong>{key.acceptedAnswers?.join(" | ")}</strong></>}
            </p>
          )}
        </div>
      )}
      {q.type === "multiple" && <p className="mt-2 text-xs text-muted">Multiple answer: all-or-nothing.</p>}
      {noAnswer && <p className="mt-2 text-muted">Not answered.</p>}
      {key?.explanation && <p className="mt-3 rounded-control bg-surface-2 p-3 text-read"><strong>Why:</strong> {key.explanation}</p>}
    </li>
  );
}
