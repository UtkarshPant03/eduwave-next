import Link from "next/link";
import { EyeOff, GraduationCap, Users } from "lucide-react";
import { courseKey } from "@/lib/course-colors";
import { Badge, CourseChip, cx, Progress } from "./ui";

/**
 * A course's identifying colour as a tinted band with the course code chip (catalogue
 * cards), or as a thin strip in the course's solid colour. Colour helps people scan a list;
 * the code and title identify the course. Colours come from `data-course` (globals.css),
 * so they follow the theme.
 */
export function CourseCover({ code, color, className, children }: { code: string; color: string; className?: string; children?: React.ReactNode }) {
  return (
    <div data-course={courseKey(color)} className={cx("relative overflow-hidden", code ? "bg-course-tint" : "bg-course", className)} aria-hidden={!children}>
      {code && (
        <span className="absolute left-4 top-4">
          <CourseChip code={code} color={color} />
        </span>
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

/**
 * Course card: code chip on its own line (with any status badges), the title, then one
 * wrapping row of facts. No term (every card on a page shares it) and no separator
 * characters, so nothing dangles when the row wraps.
 */
export function CourseCard({ course, href }: { course: CourseCardData; href: string }) {
  const progress = course.done != null && course.activities ? (course.done / course.activities) * 100 : null;
  return (
    <Link href={href} data-course={courseKey(course.color)} className="card-hover group block overflow-hidden rounded-card border border-border bg-surface shadow-e1">
      <div className="h-1 bg-course" aria-hidden />
      <div className="space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <CourseChip code={course.code} color={course.color} />
          {course.published === false && <Badge tone="warning" icon={<EyeOff aria-hidden />}>Hidden</Badge>}
          {course.toGrade ? <Badge tone="accent">{course.toGrade} to grade</Badge> : null}
        </div>
        <p className="line-clamp-2 font-semibold leading-snug group-hover:underline">{course.title}</p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>{course.credits} credits</span>
          {course.instructor && (
            <span className="flex items-center gap-1"><GraduationCap className="size-3.5" aria-hidden /> {course.instructor}</span>
          )}
          {course.students != null && (
            <span className="flex items-center gap-1"><Users className="size-3.5" aria-hidden /> {course.students} enrolled</span>
          )}
        </p>
        {progress != null && <Progress value={progress} label={`${course.code} progress`} course={course.color} />}
      </div>
    </Link>
  );
}
