import { ListChecks, Lock, PenLine, Video, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Badge, CourseChip } from "@/components/ui";
import { dayName, formatDateTime, formatRelative, formatTime } from "@/lib/format";
import type { comingUp } from "@/lib/up-next";

type Days = ReturnType<typeof comingUp>;

const HOUR = 3_600_000;

/**
 * "Coming up" (DESIGN_PLAN.md §5.1): the dashboard's only deadline list. The next 7 days,
 * grouped by day, typed rows (live class, opens, due) with the course code chip. Relative
 * times always carry a direction ("in 13 hours") and the absolute time is always on the
 * row; a warning badge appears only within 72 hours. De-duplicated against Up next.
 */
export function ComingUpCard({ days, now, colorOf }: { days: Days; now: number; colorOf: (courseId: string, stored: string) => string }) {
  return (
    <section aria-labelledby="coming-up-h" className="rounded-card border border-border bg-surface p-4 shadow-e1 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="coming-up-h" className="text-title font-semibold">Coming up</h2>
        <Link href="/student/calendar" className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">
          Open calendar
        </Link>
      </div>
      {days.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Nothing else is due in the next 7 days.</p>
      ) : (
        <div className="mt-1">
          {days.map((d) => (
            <div key={d.key}>
              <h3 className="pb-1 pt-3 text-xs font-semibold text-muted">{dayName(d.date, now)}</h3>
              <ul>
                {d.rows.map((r) => {
                  const color = colorOf(r.item.courseId, r.item.color);
                  let href: string, Icon: LucideIcon, meta: string, title: string;
                  let badge: ReactNode = null;
                  if (r.type === "live") {
                    href = `/student/courses/${r.item.courseId}`;
                    Icon = Video;
                    title = r.item.title;
                    meta = `Live class · ${formatTime(r.at)} · ${formatRelative(r.at, now)}`;
                  } else if (r.type === "opens") {
                    href = `/student/quizzes/${r.item.id}`;
                    Icon = Lock;
                    title = `${r.item.title} opens`;
                    meta = `${formatTime(r.at)} · ${formatRelative(r.at, now)} · due ${formatDateTime(r.item.deadline)}`;
                  } else {
                    const quiz = r.item.kind === "quiz";
                    href = quiz ? `/student/quizzes/${r.item.id}` : `/student/assignments/${r.item.id}`;
                    Icon = quiz ? ListChecks : PenLine;
                    title = r.item.title;
                    const within72 = r.at.getTime() - now <= 72 * HOUR;
                    meta = `${quiz ? "Quiz" : "Assignment"} due ${formatTime(r.at)}${within72 ? "" : ` · ${formatRelative(r.at, now)}`}`;
                    if (within72) badge = <Badge tone="warning">{formatRelative(r.at, now)}</Badge>;
                  }
                  return (
                    <li key={r.key} data-course={color}>
                      <Link href={href} className="group -mx-2 flex min-h-14 items-center gap-3 rounded-control px-2 py-2 hover:bg-surface-2 focus-visible:outline-offset-[-2px]">
                        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-control bg-course-tint text-course-ink">
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold [overflow-wrap:anywhere] group-hover:underline">{title}</span>
                          <span className="block text-xs text-muted">{meta}</span>
                          {badge && <span className="mt-1 block">{badge}</span>}
                        </span>
                        <CourseChip code={r.item.courseCode} color={color} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
