import { ChevronDown, CircleStop, Clock, ExternalLink, FileText, FolderOpen, Link2, ListChecks, Lock, PenLine, Radio, Video } from "lucide-react";
import Link from "next/link";
import { CompletionToggle } from "@/components/client/completion-toggle";
import { DeleteActivityButton, SectionControls } from "@/components/client/section-controls";
import { Badge, cx, Empty } from "@/components/ui";
import { courseKey } from "@/lib/course-colors";
import type { OutlineItem, OutlineSection } from "@/lib/data/courses";
import { formatBytes, formatDateTime, formatRelative } from "@/lib/format";

// Activity icons (DESIGN_PLAN.md §4.6): material = file, assignment = pen, quiz = list-check,
// live class = video. They sit in a chip on the course tint.
const KIND = {
  resource: { icon: FileText, label: "Material" },
  assignment: { icon: PenLine, label: "Assignment" },
  quiz: { icon: ListChecks, label: "Quiz" },
  live: { icon: Video, label: "Live class" },
};

const LIVE_MS = 120 * 60_000;

/** Status badge (short words) plus, where needed, the detail as a separate meta phrase. */
function status(item: OutlineItem, now: number, mode: "student" | "instructor"): { badge: React.ReactNode; detail?: string } {
  const t = item.date?.getTime();
  if (item.kind === "live" && t != null) {
    if (now >= t && now <= t + LIVE_MS) return { badge: <Badge tone="danger" icon={<Radio aria-hidden />}>Live now</Badge> };
    if (now > t + LIVE_MS) return { badge: <Badge icon={<CircleStop aria-hidden />}>Ended</Badge> };
    return { badge: <Badge tone="success">Starts {formatRelative(item.date!, now)}</Badge> };
  }
  if (mode === "student" && item.done) return { badge: <Badge tone="success">{item.kind === "assignment" ? "Submitted" : "Done"}</Badge> };
  if (item.kind === "quiz" && item.opensAt && item.opensAt.getTime() > now) {
    return { badge: <Badge icon={<Lock aria-hidden />}>Opens {formatRelative(item.opensAt, now)}</Badge>, detail: `opens ${formatDateTime(item.opensAt)}` };
  }
  if (t == null) return { badge: null };
  if (t < now) {
    const closes = item.kind === "assignment" ? item.closesAt?.getTime() : undefined;
    if (mode === "student" && closes != null && closes > now) {
      return { badge: <Badge tone="warning">Late window open</Badge>, detail: `late submissions until ${formatDateTime(item.closesAt!)}` };
    }
    if (mode === "student" && item.kind === "assignment") return { badge: <Badge tone="danger">Overdue</Badge> };
    return { badge: <Badge icon={<Lock aria-hidden />}>Closed</Badge> };
  }
  const soon = t - now < 2 * 86_400_000;
  return { badge: <Badge tone={soon ? "warning" : "neutral"} icon={<Clock aria-hidden />}>Due {formatRelative(item.date!, now)}</Badge> };
}

function hrefFor(item: OutlineItem, mode: "student" | "instructor") {
  if (item.kind === "assignment") return `/${mode}/assignments/${item.id}`;
  if (item.kind === "quiz") return `/${mode}/quizzes/${item.id}`;
  return item.href ?? null;
}

/**
 * Course outline (§5.2). Student view: the current week (the one holding the next
 * incomplete item) is open, raised (e2) and marked "This week" with its number chip in the
 * course colour; other weeks are collapsed to a one-line count ("1 of 2 done") with mini
 * segments. Activity rows are at least 64 px, carry a status badge with the detail on the
 * meta line, and use the inset focus ring; the card doesn't clip them (rows round their own
 * corners). Instructor view keeps the first three sections open and the editing controls.
 */
export function CourseOutline({
  courseId,
  sections,
  mode,
  now,
  liveLinks,
  canManage = true,
  currentSectionId,
  color,
}: {
  courseId: string;
  sections: OutlineSection[];
  mode: "student" | "instructor";
  /** Staff without course.manage (e.g. teaching assistants) see no editing controls. */
  canManage?: boolean;
  now: number;
  /** Jitsi URLs keyed by live-session id (built on the server with the user's name). */
  liveLinks?: Record<string, string>;
  /** Student view: the section holding the next incomplete item (`undefined`: none). */
  currentSectionId?: string | null;
  /** Course colour key, for the week chip, icon chips and completion ticks. */
  color?: string;
}) {
  if (sections.length === 0) {
    return <Empty icon={<FolderOpen />}>{mode === "instructor" ? "Add your first section to start building the course." : "Your instructor hasn't published any content yet."}</Empty>;
  }
  const student = mode === "student";
  const hasCurrent = student && currentSectionId !== undefined;
  return (
    <div className="min-w-0 space-y-3" data-course={color ? courseKey(color) : undefined}>
      {sections.map((s, idx) => {
        const done = s.items.filter((i) => i.done).length;
        const current = hasCurrent && s.id === currentSectionId;
        // Students: the current week is open; with no incomplete work left, the first is.
        const open = student ? (hasCurrent ? current : idx === 0) : idx < 3;
        const number = s.id ? idx + (sections[0].id ? 1 : 0) : null;
        return (
          <div key={s.id ?? "general"} className="relative">
            {/* Controls sit beside the summary, not inside it: buttons nested in a <summary> are
                nested interactive controls, which screen readers announce confusingly. */}
            {mode === "instructor" && canManage && s.id && (
              <div className="absolute right-12 top-5 z-10">
                <SectionControls courseId={courseId} sectionId={s.id} title={s.title} summary={s.summary ?? ""} />
              </div>
            )}
            <details open={open} className={cx("group rounded-card border bg-surface", current ? "border-border-strong shadow-e2" : "border-border shadow-e1")}>
              <summary
                className={cx(
                  "grid min-h-16 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-card px-4 py-3 focus-visible:outline-offset-[-4px] group-open:rounded-b-none sm:flex sm:gap-4 sm:px-5 [&::-webkit-details-marker]:hidden",
                  mode === "instructor" && canManage && s.id && "pr-5 [&>div]:mr-32",
                )}
              >
                <span
                  className={cx(
                    "col-start-1 row-start-1 grid size-9 shrink-0 place-items-center rounded-control border text-sm font-bold tabular-nums",
                    current && color ? "border-transparent bg-course text-course-on" : "border-border bg-surface-2 text-foreground",
                  )}
                  aria-hidden={number == null}
                >
                  {number ?? "·"}
                </span>
                <div className="col-start-2 row-start-1 min-w-0 flex-1">
                  <h3 className="text-title font-semibold">{s.title}</h3>
                  {s.summary && <p className="truncate text-sm text-muted">{s.summary}</p>}
                </div>
                {(current || (student && s.items.length > 0)) && (
                  <span className="col-start-2 row-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 sm:shrink-0 sm:flex-nowrap">
                {current && <Badge tone="accent" icon={false}>This week</Badge>}
                {student && s.items.length > 0 && (
                  <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted">
                    {!current && s.items.length <= 10 && (
                      <span className="hidden gap-0.5 sm:flex" aria-hidden>
                        {s.items.map((i) => (
                          <i key={i.id} className={cx("ew-mini h-2 w-3.5 rounded-[3px] border", i.done ? "ew-mini-done border-transparent bg-course" : "border-border-input bg-surface")} />
                        ))}
                      </span>
                    )}
                    <span className="whitespace-nowrap">{done} of {s.items.length}{current ? " done" : ""}</span>
                  </span>
                )}
                  </span>
                )}
                <ChevronDown className="col-start-3 row-start-1 size-4 shrink-0 text-muted transition group-open:rotate-180" aria-hidden />
              </summary>
              <ul className="border-t border-border">
                {s.items.length === 0 && <li className="px-5 py-4 text-sm text-muted">No activities in this section yet.</li>}
                {s.items.map((item, i) => {
                  const k = KIND[item.kind];
                  const href = item.kind === "live" ? liveLinks?.[item.id] ?? null : hrefFor(item, mode);
                  const external = item.kind === "resource" || item.kind === "live";
                  const st = status(item, now, mode);
                  const meta = [
                    k.label,
                    item.file && `${item.file.name} · ${formatBytes(item.file.size)}`,
                    item.meta,
                    item.date && (item.kind === "live" ? formatDateTime(item.date) : `${st.detail?.startsWith("late") ? "was due" : "due"} ${formatDateTime(item.date)}`),
                    st.detail,
                  ].filter(Boolean);
                  const body = (
                    <>
                      <span aria-hidden className={cx("grid size-9 shrink-0 place-items-center rounded-control [&>svg]:size-4", color ? "bg-course-tint text-course-ink" : "bg-surface-2 text-muted")}>
                        <k.icon />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cx("flex items-center gap-1.5 font-medium", href && "group-hover/item:underline")}>
                          <span className="[overflow-wrap:anywhere]">{item.title}</span>
                          {external && href && (item.kind === "resource" && !item.file ? <Link2 className="size-3.5 shrink-0 text-muted" aria-hidden /> : <ExternalLink className="size-3.5 shrink-0 text-muted" aria-hidden />)}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">{meta.join(" · ")}</span>
                      </span>
                    </>
                  );
                  const last = i === s.items.length - 1;
                  return (
                    <li
                      key={item.id}
                      id={`item-${item.id}`}
                      tabIndex={-1}
                      className={cx("group/item grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-t border-border px-4 py-2.5 text-sm transition-colors first:border-t-0 hover:bg-surface-2 focus:outline-none sm:flex sm:gap-x-3 sm:px-5", last && "rounded-b-card")}
                    >
                      {href ? (
                        <Link
                          href={href}
                          target={external ? "_blank" : undefined}
                          rel={external ? "noopener noreferrer" : undefined}
                          className="col-start-1 row-start-1 flex min-w-0 flex-1 items-center gap-3 rounded-control py-1 focus-visible:outline-offset-[-2px]"
                        >
                          {body}
                        </Link>
                      ) : (
                        <div className="col-start-1 row-start-1 flex min-w-0 flex-1 items-center gap-3 py-1">{body}</div>
                      )}
                      {st.badge && <span className="col-start-1 row-start-2 ml-12 flex shrink-0 sm:ml-0">{st.badge}</span>}
                      {student && (item.kind === "resource" || item.kind === "live") && (
                        <span className="col-start-2 row-span-2 row-start-1 flex">
                          <CompletionToggle courseId={courseId} itemId={item.id} done={Boolean(item.done)} />
                        </span>
                      )}
                      {mode === "instructor" && canManage && (
                        <span className="col-start-2 row-span-2 row-start-1 flex">
                          <DeleteActivityButton courseId={courseId} kind={item.kind} id={item.id} title={item.title} />
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          </div>
        );
      })}
    </div>
  );
}
