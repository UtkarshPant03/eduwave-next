import type { Metadata } from "next";
import { ArrowRight, BookOpen, Megaphone, MessageSquareQuote, Timer } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { StudyTimer } from "@/components/client/study-timer";
import { CourseCard } from "@/components/course-cover";
import { ComingUpCard } from "@/components/dashboard/coming-up";
import { UpNextCard, type ContinueTarget } from "@/components/dashboard/up-next";
import { plainText } from "@/components/markdown";
import { TaskList } from "@/components/task-list";
import { buttonClass, Card, CourseChip, Empty, PageHeader } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { courseKey } from "@/lib/course-colors";
import { calendarEvents, lateWindowAssignments, latestFeedback, quizOpenings } from "@/lib/data/activity";
import { recentAnnouncements } from "@/lib/data/community";
import { lastStudentActivity, listStudentCourses, studentNextItems } from "@/lib/data/courses";
import { dayKey, formatLongDay, formatRelative, requestTime } from "@/lib/format";
import { greeting } from "@/lib/greeting";
import { DASH_TOOLS_COOKIE, parseDashTools } from "@/lib/preferences";
import { comingUp, rankUpNext, upNextId, type Deadline, type Live } from "@/lib/up-next";

export const metadata: Metadata = { title: "Dashboard" };

const DAY = 86_400_000;

/**
 * Student dashboard (DESIGN_PLAN.md §5.1): a greeting with a factual summary, then at most
 * five regions: Up next (one item, ranked), Coming up (the only deadline list, 7 days),
 * Recent feedback, the latest announcement, and My courses with Continue links. The focus
 * timer and task list moved to Tools (/student/tools); a display preference shows them here
 * again, last. Read-only: no data rule changed.
 */
export default async function StudentHome() {
  const user = await requireStudent();
  const courses = await listStudentCourses(user.id);
  const ids = courses.map((c) => c.id);
  const now = requestTime();
  const weekEnd = new Date(now + 7 * DAY);
  const [events, late, openings, announcements, feedback, nextByCourse, lastActive, jar] = await Promise.all([
    calendarEvents(ids, new Date(now), new Date(now + 14 * DAY), user.id),
    // Overdue but still accepted (late window open, not submitted): the most urgent work.
    lateWindowAssignments(ids, new Date(now), new Date(now), user.id),
    quizOpenings(ids, new Date(now), weekEnd),
    recentAnnouncements(ids, 1),
    latestFeedback(ids, user.id),
    studentNextItems(user.id, ids, now),
    lastStudentActivity(user.id),
    cookies(),
  ]);
  // Display preference (Profile & security > Display): the focus timer and tasks back on the
  // dashboard, below everything else (DESIGN_PLAN.md §5.1, §7 Phase 5). Off by default.
  const showTools = parseDashTools(jar.get(DASH_TOOLS_COOKIE)?.value);

  // Per-student display colours (listStudentCourses applies the colour-vision remapping).
  const display = new Map(courses.map((c) => [c.id, c.color]));
  const colorOf = (courseId: string, stored: string) => courseKey(display.get(courseId) ?? stored);

  const due: Deadline[] = events.flatMap((e) => (e.kind === "live" ? [] : [{ ...e, kind: e.kind }]));
  const live: Live[] = events.filter((e) => e.kind === "live");

  // Continue where you left off: the course the student last worked in (ticks, submissions,
  // quiz attempts), else the first course that has something left to do.
  const withNext = courses.filter((c) => nextByCourse.get(c.id));
  const resumeCourse =
    [...withNext].sort((a, b) => (lastActive.get(b.id)?.getTime() ?? 0) - (lastActive.get(a.id)?.getTime() ?? 0))[0] ?? null;
  const resumeNext = resumeCourse ? nextByCourse.get(resumeCourse.id)! : null;
  const resume: ContinueTarget | null =
    resumeCourse && resumeNext
      ? { courseId: resumeCourse.id, courseCode: resumeCourse.code, color: resumeCourse.color, sectionTitle: resumeNext.sectionTitle, itemId: resumeNext.item.id, itemTitle: resumeNext.item.title }
      : null;

  const upNext = rankUpNext({ late, due, openings, canContinue: Boolean(resume), now });
  const days = comingUp({ due, live, openings, now, exclude: upNextId(upNext), dayKey });
  const dueThisWeek = due.filter((d) => !d.done && d.at.getTime() <= weekEnd.getTime()).length;
  const summary = [
    late.length === 1 ? "One assignment is still open for late submission" : late.length > 1 ? `${late.length} assignments are still open for late submission` : null,
    dueThisWeek === 0 ? "nothing is due in the next 7 days" : `${dueThisWeek} deadline${dueThisWeek === 1 ? " falls" : "s fall"} in the next 7 days`,
  ].filter(Boolean);
  const sentence = summary.join(", and ");
  const terms = [...new Set(courses.map((c) => c.term))];
  const announcement = announcements[0];

  return (
    <>
      <PageHeader
        eyebrow={`${formatLongDay(new Date(now))}${terms.length === 1 ? ` · ${terms[0]}` : ""}`}
        title={`${greeting(now)}, ${user.name.split(/\s+/)[0]}`}
        subtitle={courses.length ? `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.` : undefined}
      />

      {courses.length === 0 ? (
        <Empty icon={<BookOpen />} action={<Link href="/student/catalog" className={buttonClass()}>Find courses <ArrowRight className="size-4" aria-hidden /></Link>}>
          You&apos;re not enrolled in any courses yet.
        </Empty>
      ) : (
        <>
          <div className="ew-dash">
            <div data-area="up">
              <UpNextCard upNext={upNext} resume={resume} now={now} colorOf={colorOf} />
            </div>
            <div data-area="coming">
              <ComingUpCard days={days} now={now} colorOf={colorOf} />
            </div>
            {feedback && (
              <section data-area="fb" aria-labelledby="feedback-h" className="rounded-card border border-border bg-surface p-4 shadow-e1 sm:p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="feedback-h" className="flex items-center gap-2 text-title font-semibold">
                    <MessageSquareQuote className="size-4 text-muted" aria-hidden /> Recent feedback
                  </h2>
                  {feedback.gradedAt && <span className="text-xs text-muted">{formatRelative(feedback.gradedAt, now)}</span>}
                </div>
                <p className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <CourseChip code={feedback.courseCode} color={colorOf(feedback.courseId, feedback.color)} />
                  <span className="font-semibold">{feedback.title}</span>
                  <span className="font-bold tabular-nums">{feedback.grade} / {feedback.maxPoints}</span>
                </p>
                {feedback.feedback ? (
                  <blockquote className="mt-3 line-clamp-4 text-read">
                    {plainText(feedback.feedback)}
                    {feedback.grader && <span className="text-muted"> · {feedback.grader}</span>}
                  </blockquote>
                ) : (
                  <p className="mt-3 text-sm text-muted">No written comment.</p>
                )}
                <Link href={`/student/assignments/${feedback.assignmentId}`} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">
                  Read feedback<span className="sr-only">: {feedback.title}</span>
                </Link>
              </section>
            )}
            {announcement && (
              <section data-area="ann" aria-labelledby="ann-h" className="rounded-card border border-border bg-surface p-4 shadow-e1 sm:p-5">
                <h2 id="ann-h" className="flex items-center gap-2 text-title font-semibold">
                  <Megaphone className="size-4 text-muted" aria-hidden /> Announcement
                </h2>
                <Link href={`/student/courses/${announcement.courseId}/discussions/${announcement.id}`} className="group mt-2 block rounded-control text-sm">
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <CourseChip code={announcement.courseCode} color={colorOf(announcement.courseId, announcement.color)} /> {formatRelative(announcement.createdAt, now)}
                  </span>
                  <span className="mt-1.5 block font-semibold group-hover:underline">{announcement.title}</span>
                  <span className="mt-0.5 line-clamp-3 text-muted">{plainText(announcement.body)}</span>
                </Link>
              </section>
            )}
          </div>

          <section aria-labelledby="courses-h" className="mt-8">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="courses-h" className="text-h2 font-bold">My courses</h2>
              <Link href="/student/catalog" className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">Browse catalogue</Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {courses.map((c) => {
                const n = nextByCourse.get(c.id);
                return (
                  <CourseCard
                    key={c.id}
                    course={c}
                    href={`/student/courses/${c.id}`}
                    next={n ? { href: `/student/courses/${c.id}#item-${n.item.id}`, sectionTitle: n.sectionTitle } : null}
                  />
                );
              })}
            </div>
          </section>
        </>
      )}

      {showTools && (
        <section aria-labelledby="tools-h" className="mt-8">
          <h2 id="tools-h" className="mb-3 text-h2 font-bold">Focus timer and tasks</h2>
          <div className="grid items-start gap-6 lg:grid-cols-2 [&>*]:min-w-0">
            <Card title="Study timer" icon={<Timer />}>
              <StudyTimer />
            </Card>
            <TaskList userId={user.id} />
          </div>
        </section>
      )}
    </>
  );
}
