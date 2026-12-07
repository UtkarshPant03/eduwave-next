import Link from "next/link";
import { ArrowRight, EyeOff, GraduationCap, Users } from "lucide-react";
import { courseKey } from "@/lib/course-colors";
import { shortSectionTitle } from "@/lib/next-item";
import { Badge, CourseChip, cx, Progress } from "./ui";

/**
 * A course's identifying colour as a tinted band with the course code chip and the
 * course's pattern (catalogue cards), or as a solid swatch/strip in the course colour.
 * Colour helps people scan a list; the code and title identify the course, and the pattern
 * is a second, non-colour cue (DESIGN_PLAN.md §4.3). Colours come from `data-course`
 * (globals.css), so they follow the theme.
 */
export function CourseCover({ code, color, className, children }: { code: string; color: string; className?: string; children?: React.ReactNode }) {
  return (
    <div data-course={courseKey(color)} className={cx("relative", code ? "ew-course-head bg-course-tint" : "bg-course", className)} aria-hidden={!children}>
      {code && (
        <>
          <span className="ew-pattern" aria-hidden />
          <span className="absolute left-4 top-4">
            <CourseChip code={code} color={color} />
          </span>
        </>
      )}
      {children}
    </div>
  );
}

export type CourseCardData = {
  id: string;
  code: string;
  title: string;
  term: string;
  department: string;
  credits: number;
  color: string;
  published?: boolean;
  instructor?: string;
  students?: number;
  activities?: number;
  done?: number;
  toGrade?: number;
};

/** Where a student's Continue / Start link on the card goes (the first incomplete item). */
export type CourseNext = { href: string; sectionTitle: string } | null;

/**
 * Course card (§5.1): a tinted header with the code chip, credits and the course pattern
 * (min-height, never a fixed height), then the title and facts. For students, a bar in the
 * course colour with an honest label ("3 of 11 activities done", "Not started") and a
 * separate "Continue · Week 4" / "Start · Week 1" link to the first incomplete item. The
 * card link and the Continue link are siblings (links can't nest).
 */
export function CourseCard({ course, href, next }: { course: CourseCardData; href: string; next?: CourseNext }) {
  const total = course.activities ?? 0;
  const done = course.done ?? null;
  const progressLabel = done == null ? null : total === 0 ? "No activities yet" : done === 0 ? "Not started" : done >= total ? `All ${total} activities done` : `${done} of ${total} activities done`;
  return (
    <div data-course={courseKey(course.color)} className="card-hover flex flex-col rounded-card border border-border bg-surface shadow-e1">
      <Link href={href} className="group flex flex-1 flex-col rounded-card">
        <div className="ew-course-head relative min-h-[4.75rem] rounded-t-[13px] bg-course-tint px-4 py-3.5">
          <span className="ew-pattern w-[34%] rounded-tr-[13px]" aria-hidden />
          <div className="relative flex flex-wrap items-center gap-2">
            <CourseChip code={course.code} color={course.color} />
            {course.published === false && <Badge tone="warning" icon={<EyeOff aria-hidden />}>Hidden</Badge>}
            {course.toGrade ? <Badge tone="accent">{course.toGrade} to grade</Badge> : null}
          </div>
          <p className="relative mt-2 text-xs font-semibold text-course-ink">{course.credits} credits</p>
        </div>
        <div className="flex flex-1 flex-col gap-2 px-4 pb-3 pt-3.5">
          <p className="line-clamp-2 text-title font-semibold group-hover:underline">{course.title}</p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {course.instructor && (
              <span className="flex items-center gap-1"><GraduationCap className="size-3.5" aria-hidden /> {course.instructor}</span>
            )}
            {course.students != null && (
              <span className="flex items-center gap-1"><Users className="size-3.5" aria-hidden /> {course.students} enrolled</span>
            )}
          </p>
          {progressLabel && (
            <div className="mt-auto space-y-1.5 pt-1">
              <Progress value={total ? ((done ?? 0) / total) * 100 : 0} label={`${course.code} progress`} course={course.color} showValue={false} />
              <p className="text-xs text-foreground">{progressLabel}</p>
            </div>
          )}
        </div>
      </Link>
      {next && (
        <div className="px-4 pb-3">
          <Link href={next.href} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent underline underline-offset-4 hover:text-primary-hover sm:min-h-9">
            {done ? "Continue" : "Start"} · {shortSectionTitle(next.sectionTitle)} <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      )}
    </div>
  );
}
