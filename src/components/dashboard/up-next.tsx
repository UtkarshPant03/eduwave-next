import { ArrowRight, CalendarDays, ListChecks, Lock, PenLine, Play } from "lucide-react";
import Link from "next/link";
import { Badge, buttonClass, CourseChip } from "@/components/ui";
import { formatDateTime, formatRelative } from "@/lib/format";
import { shortSectionTitle } from "@/lib/next-item";
import type { UpNext } from "@/lib/up-next";

export type ContinueTarget = {
  courseId: string;
  courseCode: string;
  color: string;
  sectionTitle: string;
  itemId: string;
  itemTitle: string;
};

const continueHref = (c: ContinueTarget) => `/student/courses/${c.courseId}#item-${c.itemId}`;

/**
 * "Up next" (DESIGN_PLAN.md §5.1): ONE item with one primary button. The status is a badge
 * with the detail as a separate meta line. When the item is a deadline, a second row offers
 * "Continue where you left off" with a secondary button (resuming learning stays on the
 * phone's first screen). `colorOf` maps a course to its display colour for this student.
 */
export function UpNextCard({ upNext, resume, now, colorOf }: { upNext: UpNext; resume: ContinueTarget | null; now: number; colorOf: (courseId: string, stored: string) => string }) {
  if (!upNext) {
    return (
      <section aria-labelledby="up-next-h" className="rounded-card border border-border bg-surface p-5 shadow-e1">
        <h2 id="up-next-h" className="text-xs font-semibold">Up next</h2>
        <p className="mt-2 text-title font-semibold">Nothing is due and every activity is done.</p>
        <Link href="/student/calendar" className={`${buttonClass("secondary")} mt-4`}>
          <CalendarDays className="size-4" aria-hidden /> Open calendar
        </Link>
      </section>
    );
  }

  if (upNext.reason === "continue") {
    if (!resume) return null;
    return (
      <section aria-labelledby="up-next-h" className="relative rounded-card border border-border-strong bg-surface shadow-e2" data-course={colorOf(resume.courseId, resume.color)}>
        <span aria-hidden className="absolute inset-y-3 left-0 w-1 rounded-r bg-course" />
        <div className="p-5 sm:px-6">
          <p className="flex flex-wrap items-center gap-2 text-xs">
            <span id="up-next-h" className="font-semibold">Up next</span>
            <CourseChip code={resume.courseCode} color={colorOf(resume.courseId, resume.color)} />
            <span className="text-muted">Continue where you left off</span>
          </p>
          <h3 className="mt-2 text-h2 font-bold [overflow-wrap:anywhere]">{resume.itemTitle}</h3>
          <p className="mt-1.5 text-xs text-muted">{resume.sectionTitle}</p>
          <Link href={continueHref(resume)} className={`${buttonClass("primary", "lg")} mt-4 w-full sm:w-auto`}>
            <Play className="size-4" aria-hidden /> Continue <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </section>
    );
  }

  const { item } = upNext;
  const isQuiz = upNext.reason === "opens-soon" || upNext.item.kind === "quiz";
  const href = isQuiz ? `/student/quizzes/${item.id}` : `/student/assignments/${item.id}`;
  const color = colorOf(item.courseId, item.color);
  let badge, detail;
  if (upNext.reason === "late") {
    badge = <Badge tone="warning">Late window open</Badge>;
    detail = `Was due ${formatDateTime(upNext.item.at)}. Late submissions accepted until ${formatDateTime(upNext.item.closesAt)}.`;
  } else if (upNext.reason === "opens-soon") {
    badge = <Badge icon={<Lock aria-hidden />}>Opens {formatRelative(upNext.item.opensAt, now)}</Badge>;
    detail = `Opens ${formatDateTime(upNext.item.opensAt)}, due ${formatDateTime(upNext.item.deadline)}.`;
  } else {
    const soon = upNext.reason === "due-soon";
    badge = <Badge tone={soon ? "warning" : "neutral"}>Due {formatRelative(upNext.item.at, now)}</Badge>;
    detail = `Due ${formatDateTime(upNext.item.at)}.`;
  }
  const Icon = isQuiz ? ListChecks : PenLine;

  return (
    <section aria-labelledby="up-next-h" className="relative rounded-card border border-border-strong bg-surface shadow-e2" data-course={color}>
      <span aria-hidden className="absolute inset-y-3 left-0 w-1 rounded-r bg-course" />
      <div className="p-5 sm:px-6">
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <span id="up-next-h" className="font-semibold">Up next</span>
          <CourseChip code={item.courseCode} color={color} />
          <span className="flex items-center gap-1 text-muted"><Icon className="size-3.5" aria-hidden /> {isQuiz ? "Quiz" : "Assignment"}</span>
        </p>
        <h3 className="mt-2 text-h2 font-bold [overflow-wrap:anywhere]">{item.title}</h3>
        <div className="mt-2">{badge}</div>
        <p className="mt-1.5 text-xs text-muted">{detail}</p>
        <Link href={href} className={`${buttonClass("primary", "lg")} mt-4 w-full sm:w-auto`}>
          {isQuiz ? "Open quiz" : "Open assignment"} <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
      {resume && (
        <div className="flex flex-wrap items-center gap-3 rounded-b-card border-t border-border bg-surface-2 px-5 py-3.5 sm:px-6">
          <span aria-hidden className="hidden size-9 shrink-0 place-items-center rounded-control bg-primary-tint text-primary-ink sm:grid">
            <Play className="size-4" />
          </span>
          <div className="min-w-0 flex-[1_1_12rem]">
            <p className="text-sm font-semibold">Continue where you left off</p>
            <p className="text-xs text-muted [overflow-wrap:anywhere]">
              {resume.courseCode} · {shortSectionTitle(resume.sectionTitle)} · next: {resume.itemTitle}
            </p>
          </div>
          <Link href={continueHref(resume)} className={buttonClass("secondary")}>
            Continue<span className="sr-only"> {resume.courseCode} {shortSectionTitle(resume.sectionTitle)}</span>
          </Link>
        </div>
      )}
    </section>
  );
}
