import type { Metadata } from "next";
import { ArrowRight, CalendarClock, Inbox, Lock, NotebookPen, Video } from "lucide-react";
import Link from "next/link";
import { CourseCard } from "@/components/course-cover";
import { TaskList } from "@/components/task-list";
import { Badge, buttonClass, Card, CourseChip, Empty, IconChip, PageHeader } from "@/components/ui";
import { requireInstructor } from "@/lib/auth/dal";
import { calendarEvents, quizOpenings } from "@/lib/data/activity";
import { gradingQueue } from "@/lib/data/assessments";
import { listInstructorCourses } from "@/lib/data/courses";
import { taughtCourseIds } from "@/lib/data/shared";
import { managedDepartmentList } from "@/lib/data/institution";
import { DEPARTMENT_ROLE_LABEL } from "@/lib/auth/scope";
import { dayName, formatLongDay, formatRelative, formatTime, requestTime } from "@/lib/format";
import { greeting } from "@/lib/greeting";

export const metadata: Metadata = { title: "Dashboard" };

const DAY = 86_400_000;
/** Ungraded submissions read for the grouping below (the queue is oldest first). */
const QUEUE_LIMIT = 60;

/**
 * Instructor dashboard (DESIGN_PLAN.md §5.8): a greeting with a one-line summary, then
 * "Needs attention" first (ungraded submissions grouped by assignment, oldest first, with
 * the release state), what is coming up in the next 14 days (classes, quiz openings,
 * deadlines), the courses, the private task list, and the departments an HOD manages at the
 * bottom. Read-only: the same data as before plus each queue row's release state.
 */
export default async function InstructorHome() {
  const user = await requireInstructor();
  const now = requestTime();
  const ids = await taughtCourseIds(user.id);
  const [courses, queue, events, openings, departments] = await Promise.all([
    listInstructorCourses(user.id),
    gradingQueue(user.id, QUEUE_LIMIT),
    calendarEvents(ids, new Date(now), new Date(now + 14 * DAY)),
    quizOpenings(ids, new Date(now), new Date(now + 14 * DAY)),
    managedDepartmentList(user.id),
  ]);
  const toGrade = courses.reduce((s, c) => s + c.toGrade, 0);

  // Group the queue by assignment, keeping the oldest-first order of first appearance.
  const groups: { assignmentId: string; title: string; courseCode: string; color: string; released: boolean; count: number; late: number; oldest: Date }[] = [];
  for (const q of queue) {
    const g = groups.find((x) => x.assignmentId === q.assignmentId);
    if (g) {
      g.count++;
      if (q.late) g.late++;
    } else groups.push({ assignmentId: q.assignmentId, title: q.title, courseCode: q.courseCode, color: q.courseColor, released: q.released, count: 1, late: q.late ? 1 : 0, oldest: q.submittedAt });
  }

  type Row = { key: string; at: Date; kind: "live" | "opens" | "due"; title: string; courseCode: string; color: string };
  const rows: Row[] = [
    ...events.map((e): Row => ({ key: `${e.kind}-${e.id}`, at: e.at, kind: e.kind === "live" ? "live" : "due", title: e.title, courseCode: e.courseCode, color: e.color })),
    ...openings.map((o): Row => ({ key: `opens-${o.id}`, at: o.opensAt, kind: "opens", title: o.title, courseCode: o.courseCode, color: o.color })),
  ]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, 6);
  const nextClass = events.find((e) => e.kind === "live");
  const nextClassDay = nextClass ? dayName(nextClass.at, now) : null;
  const terms = [...new Set(courses.map((c) => c.term))];
  const summary = [
    courses.length === 1 ? "1 course" : `${courses.length} courses`,
    toGrade === 0 ? "nothing to grade" : toGrade === 1 ? "1 submission to grade" : `${toGrade} submissions to grade`,
    nextClassDay ? `next class ${nextClassDay === "Today" || nextClassDay === "Tomorrow" ? nextClassDay.toLowerCase() : `on ${nextClassDay}`}` : "no classes in the next 14 days",
  ].join(" · ");
  const oldest = groups[0];

  return (
    <>
      <PageHeader
        eyebrow={`${formatLongDay(new Date(now))}${terms.length === 1 ? ` · ${terms[0]}` : ""}`}
        title={`${greeting(now)}, ${user.name}`}
        subtitle={summary}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Card title="Needs attention" icon={<Inbox />} emphasis>
            {groups.length === 0 ? (
              <p className="text-sm text-muted">Nothing to grade. New submissions appear here, oldest first.</p>
            ) : (
              <>
                <p className="text-h2 font-bold">{toGrade === 1 ? "1 submission to grade" : `${toGrade} submissions to grade`}</p>
                <ul className="mt-3 divide-y divide-border">
                  {groups.map((g) => (
                    <li key={g.assignmentId}>
                      <Link href={`/instructor/assignments/${g.assignmentId}`} className="group flex min-h-14 items-start gap-3 rounded-control py-2.5 focus-visible:outline-offset-[-4px]">
                        <CourseChip code={g.courseCode} color={g.color} className="mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold group-hover:underline [overflow-wrap:anywhere]">{g.title}</span>
                          <span className="block text-xs text-muted">
                            {g.count === 1 ? "1 submitted" : `${g.count} submitted`}
                            {g.late ? ` · ${g.late} late` : ""} · oldest {formatRelative(g.oldest, now)}
                            {g.released ? "" : " · grades not released"}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {queue.length >= QUEUE_LIMIT && <p className="mt-2 text-xs text-muted">Showing the oldest {QUEUE_LIMIT} submissions.</p>}
                {oldest && (
                  <Link href={`/instructor/assignments/${oldest.assignmentId}`} className={`${buttonClass("primary")} mt-4`}>
                    Grade the oldest first<span className="sr-only">: {oldest.title}</span> <ArrowRight className="size-4" aria-hidden />
                  </Link>
                )}
              </>
            )}
          </Card>

          <section aria-labelledby="courses-h">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="courses-h" className="text-h2 font-bold">My courses</h2>
              <Link href="/instructor/courses" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">All courses</Link>
            </div>
            {courses.length === 0 ? (
              <Empty>No courses assigned yet. An administrator creates courses and assigns them to you.</Empty>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {courses.slice(0, 6).map((c) => <CourseCard key={c.id} course={c} href={`/instructor/courses/${c.id}`} />)}
              </div>
            )}
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Coming up" icon={<CalendarClock />} description="Classes, quiz openings and deadlines in the next 14 days.">
            {rows.length === 0 ? (
              <p className="text-sm text-muted">Nothing in the next 14 days.</p>
            ) : (
              <ul className="divide-y divide-border">
                {rows.map((r) => (
                  <li key={r.key} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0 text-sm">
                    <IconChip size="sm" tone="neutral">{r.kind === "live" ? <Video /> : r.kind === "opens" ? <Lock /> : <NotebookPen />}</IconChip>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold [overflow-wrap:anywhere]">{r.kind === "opens" ? `${r.title} opens` : r.kind === "due" ? `${r.title} due` : r.title}</p>
                      <p className="text-xs text-muted">
                        {r.kind === "live" ? "Live class · " : ""}{dayName(r.at, now)}, {formatTime(r.at)}
                      </p>
                    </div>
                    <CourseChip code={r.courseCode} color={r.color} />
                  </li>
                ))}
              </ul>
            )}
            <Link href="/instructor/calendar" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">Open calendar</Link>
          </Card>
          <TaskList userId={user.id} />
        </div>
      </div>

      {departments.length > 0 && (
        <Card title="Departments you manage" className="mt-6">
          <ul className="flex flex-wrap gap-3">
            {departments.map((d) => (
              <li key={`${d.id}-${d.role}`}>
                <Link href={`/instructor/department/${d.id}`} className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border-input px-3 py-2 text-sm hover:bg-surface-2">
                  {d.name} <Badge>{DEPARTMENT_ROLE_LABEL[d.role]}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
