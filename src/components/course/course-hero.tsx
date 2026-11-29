import { ArrowRight, CalendarRange, GraduationCap, Users } from "lucide-react";
import type { ReactNode } from "react";
import { ContinueLink } from "@/components/client/continue-link";
import { Breadcrumbs, CourseChip, Progress } from "@/components/ui";
import { courseKey } from "@/lib/course-colors";
import { shortSectionTitle } from "@/lib/next-item";

/**
 * Course hero (DESIGN_PLAN.md §5.2): the course tint with its pattern on the right, the
 * code chip, credits and department, the title as the page H1, then staff and term. For
 * students a white progress card states progress as a count ("3 of 11 activities done",
 * the percentage as small secondary text) and offers the one primary action, Continue,
 * which jumps to the first incomplete item. The header has no fixed height (text wraps).
 */
export function CourseHero({
  course,
  instructor,
  students,
  progress,
  next,
  actions,
  breadcrumbs,
}: {
  course: { code: string; title: string; term: string; credits: number; department: string; color: string };
  instructor?: string;
  students?: number;
  /** Students: activities done and in total. */
  progress?: { done: number; total: number } | null;
  /** Students: the first incomplete item ("Continue · Week 4"). */
  next?: { itemId: string; sectionTitle: string } | null;
  actions?: ReactNode;
  breadcrumbs: { label: string; href?: string }[];
}) {
  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="mb-6">
      <Breadcrumbs items={breadcrumbs} />
      <header data-course={courseKey(course.color)} className="relative rounded-card border border-border bg-course-tint shadow-e1">
        <span className="ew-pattern rounded-r-[13px]" aria-hidden />
        <div className="relative flex flex-wrap items-center gap-x-8 gap-y-5 p-5 sm:p-7">
          <div className="min-w-0 flex-[1_1_22rem]">
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold text-course-ink">
              <CourseChip code={course.code} color={course.color} />
              <span>{course.credits} credits</span>
              <span>{course.department}</span>
            </p>
            <h1 className="mt-2.5 text-h1 font-bold [overflow-wrap:anywhere]">{course.title}</h1>
            <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-course-ink [&_svg]:shrink-0">
              {instructor && <span className="flex items-center gap-1.5"><GraduationCap className="size-4" aria-hidden /> {instructor}</span>}
              <span className="flex items-center gap-1.5"><CalendarRange className="size-4" aria-hidden /> {course.term}</span>
              {students != null && <span className="flex items-center gap-1.5"><Users className="size-4" aria-hidden /> {students} enrolled</span>}
            </div>
          </div>
          {progress && (
            <div className="w-full rounded-card border border-border bg-surface p-4 shadow-e1 sm:w-80">
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold">
                  {progress.total === 0 ? "No activities yet" : progress.done >= progress.total ? `All ${progress.total} activities done` : `${progress.done} of ${progress.total} activities done`}
                </span>
                <span className="text-xs tabular-nums text-muted">{pct}%</span>
              </p>
              <div className="mt-2.5">
                <Progress value={pct} label="Course progress" course={course.color} showValue={false} />
              </div>
              {next && (
                <ContinueLink itemId={next.itemId} className="mt-3 w-full">
                  {progress.done ? "Continue" : "Start"} · {shortSectionTitle(next.sectionTitle)} <ArrowRight className="size-4" aria-hidden />
                </ContinueLink>
              )}
            </div>
          )}
          {actions && <div className="relative flex flex-wrap gap-2">{actions}</div>}
        </div>
      </header>
    </div>
  );
}
