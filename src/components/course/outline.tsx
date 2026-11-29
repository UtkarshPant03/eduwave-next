import { CheckCircle2, ChevronDown, CircleDashed, ClipboardList, ExternalLink, FileText, Folder, FolderOpen, Link2, Lock, NotebookPen, Pencil, Presentation, ScrollText, Video } from "lucide-react";
import Link from "next/link";
import { CompletionToggle } from "@/components/client/completion-toggle";
import { DeleteActivityButton, SectionControls } from "@/components/client/section-controls";
import { Badge, cx, Empty, IconChip } from "@/components/ui";
import type { OutlineItem, OutlineSection } from "@/lib/data/courses";
import { formatBytes, formatDateTime, formatRelative } from "@/lib/format";

const KIND = {
  resource: { icon: FileText, label: "Material", tone: "neutral" as const },
  assignment: { icon: NotebookPen, label: "Assignment", tone: "accent" as const },
  quiz: { icon: ClipboardList, label: "Quiz", tone: "warning" as const },
  live: { icon: Video, label: "Live class", tone: "success" as const },
};
// Resource kinds (4.10) shown with their own icon and name.
const RESOURCE_KIND = {
  page: { icon: ScrollText, label: "Page" },
  folder: { icon: Folder, label: "Folder" },
};

const kindOf = (item: OutlineItem) =>
  item.kind === "resource" && (item.resourceKind === "page" || item.resourceKind === "folder") ? { ...KIND.resource, ...RESOURCE_KIND[item.resourceKind] } : KIND[item.kind];
/** Pages and folders open inside eduWave (and record the view themselves). */
const insideEduwave = (item: OutlineItem) => item.kind === "resource" && (item.resourceKind === "page" || item.resourceKind === "folder");

function status(item: OutlineItem, now: number, mode: "student" | "instructor") {
  const t = item.date?.getTime();
  if (item.kind === "live" && t != null) {
    const end = t + 120 * 60_000;
    if (now >= t && now <= end) return <Badge tone="danger">● Live now</Badge>;
    if (now > end) return <Badge>Ended</Badge>;
    return <Badge tone="success">{formatRelative(item.date!, now)}</Badge>;
  }
  if (mode === "student" && item.done) return <Badge tone="success"><CheckCircle2 /> {item.kind === "assignment" ? "Submitted" : "Done"}</Badge>;
  if (t == null) return null;
  if (t < now) return <Badge tone={mode === "student" && item.kind === "assignment" ? "danger" : "neutral"}>{mode === "student" && item.kind === "assignment" ? "Overdue" : "Closed"}</Badge>;
  const soon = t - now < 2 * 86_400_000;
  return <Badge tone={soon ? "warning" : "neutral"}>Due {formatRelative(item.date!, now)}</Badge>;
}

function hrefFor(item: OutlineItem, mode: "student" | "instructor", courseId: string, liveLinks?: Record<string, string>) {
  if (item.locked) return null;
  if (item.kind === "assignment") return `/${mode}/assignments/${item.id}`;
  if (item.kind === "quiz") return `/${mode}/quizzes/${item.id}`;
  if (insideEduwave(item)) return `/${mode}/courses/${courseId}/items/${item.id}`;
  const direct = item.kind === "live" ? (liveLinks?.[item.id] ?? null) : (item.href ?? null);
  // "Viewed" completion: open through eduWave so the view is recorded (4.7).
  if (mode === "student" && item.track && direct) return `/student/courses/${courseId}/open/${item.id}`;
  return direct;
}

export function CourseOutline({
  courseId,
  sections,
  mode,
  now,
  liveLinks,
  boardLinks,
  canManage = true,
}: {
  courseId: string;
  sections: OutlineSection[];
  mode: "student" | "instructor";
  /** Staff without course.manage (e.g. teaching assistants) see no editing controls. */
  canManage?: boolean;
  now: number;
  /** Join links keyed by live-session id (built on the server: a public Jitsi URL, or eduWave's join route when tokens are configured). */
  liveLinks?: Record<string, string>;
  /** 5.1: "Open class whiteboard" links keyed by live-session id (only for viewers who may open the board). */
  boardLinks?: Record<string, string>;
}) {
  if (sections.length === 0) {
    return <Empty icon={<FolderOpen />}>{mode === "instructor" ? "Add your first section to start building the course." : "Your instructor hasn't published any content yet."}</Empty>;
  }
  return (
    <div className="stagger min-w-0 space-y-4">
      {sections.map((s, idx) => {
        // Labels (4.10) are headings in the outline, not activities: they don't count.
        const countable = s.items.filter((i) => i.resourceKind !== "label");
        const done = countable.filter((i) => i.done).length;
        return (
          <div key={s.id ?? "general"} className="relative">
            {/* Controls sit beside the summary, not inside it: buttons nested in a <summary> are
                nested interactive controls, which screen readers announce confusingly. */}
            {mode === "instructor" && canManage && s.id && (
              <div className="absolute right-12 top-5 z-10">
                <SectionControls courseId={courseId} sectionId={s.id} title={s.title} summary={s.summary ?? ""} />
              </div>
            )}
            <details open={idx < 3} className="group rounded-2xl border border-border bg-surface shadow-card">
              <summary className={cx("flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden", mode === "instructor" && canManage && s.id && "pr-5 [&>div]:mr-32")}>
                <span className="grid size-8 place-items-center rounded-lg bg-surface-2 text-xs font-semibold tabular-nums text-muted">{s.id ? idx + (sections[0].id ? 1 : 0) : "·"}</span>
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">{s.title}</h3>
                  {s.summary && <p className="truncate text-sm text-muted">{s.summary}</p>}
                  {s.locked && <p className="flex items-center gap-1.5 text-xs text-muted"><Lock className="size-3.5 shrink-0" aria-hidden /> {s.locked}</p>}
                  {mode === "instructor" && s.restriction && (
                    <p className="flex items-center gap-1.5 text-xs text-muted"><Lock className="size-3.5 shrink-0" aria-hidden /> Restricted: {s.restriction}</p>
                  )}
                </div>
                {mode === "student" && countable.length > 0 && (
                  <span className="text-xs tabular-nums text-muted">{done}/{countable.length}</span>
                )}
                <ChevronDown className="size-4 text-muted transition group-open:rotate-180" />
              </summary>
              <ul className="divide-y divide-border border-t border-border">
                {s.items.length === 0 && <li className="px-5 py-4 text-sm text-muted">No activities in this section yet.</li>}
                {s.items.map((item) => {
                  if (item.resourceKind === "label") {
                    // A label: a short heading or text inline in the outline (no link, no completion).
                    return (
                      <li key={item.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className={cx("font-semibold", item.locked && "text-muted")}>{item.title}</p>
                          {item.description && <p className="text-muted">{item.description}</p>}
                          {item.locked && <p className="flex items-center gap-1 text-xs text-muted"><Lock className="size-3 shrink-0" aria-hidden /> {item.locked}</p>}
                          {mode === "instructor" && item.restriction && (
                            <p className="flex items-center gap-1 text-xs text-muted"><Lock className="size-3 shrink-0" aria-hidden /> Restricted: {item.restriction}</p>
                          )}
                        </div>
                        {mode === "instructor" && canManage && (
                          <Link href={`/instructor/courses/${courseId}/items/${item.id}`} className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-foreground" aria-label={`Edit label: ${item.title}`}>
                            <Pencil className="size-4" aria-hidden />
                          </Link>
                        )}
                        {mode === "instructor" && canManage && <DeleteActivityButton courseId={courseId} kind={item.kind} id={item.id} title={item.title} />}
                      </li>
                    );
                  }
                  const k = kindOf(item);
                  const href = hrefFor(item, mode, courseId, liveLinks);
                  const external = (item.kind === "resource" && !insideEduwave(item)) || item.kind === "live";
                  const body = (
                    <>
                      <IconChip tone={item.locked ? "neutral" : k.tone}>{item.locked ? <Lock /> : <k.icon />}</IconChip>
                      <span className="min-w-0 flex-1">
                        <span className={cx("flex items-center gap-1.5 font-medium", href && "group-hover/item:text-accent", item.locked && "text-muted")}>
                          <span className="truncate">{item.title}</span>
                          {external && href && (item.kind === "resource" && !item.file ? <Link2 className="size-3.5 shrink-0 text-muted" /> : <ExternalLink className="size-3.5 shrink-0 text-muted" />)}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {k.label}
                          {item.file && ` · ${item.file.name} · ${formatBytes(item.file.size)}`}
                          {item.meta && ` · ${item.meta}`}
                          {item.date && ` · ${formatDateTime(item.date)}`}
                        </span>
                        {item.locked && <span className="block text-xs text-muted">{item.locked}</span>}
                        {item.hint && <span className="flex items-center gap-1 text-xs text-muted"><CircleDashed className="size-3 shrink-0" aria-hidden /> {item.hint}</span>}
                        {mode === "instructor" && item.restriction && (
                          <span className="flex items-center gap-1 text-xs text-muted"><Lock className="size-3 shrink-0" aria-hidden /> Restricted: {item.restriction}</span>
                        )}
                        {mode === "instructor" && item.completionRule && (
                          <span className="flex items-center gap-1 text-xs text-muted"><CheckCircle2 className="size-3 shrink-0" aria-hidden /> Complete when: {item.completionRule}</span>
                        )}
                      </span>
                    </>
                  );
                  return (
                    <li key={item.id} className="group/item flex items-center gap-3 px-5 py-3 text-sm transition hover:bg-surface-2/50">
                      {href ? (
                        <Link href={href} prefetch={item.track || insideEduwave(item) || item.kind === "live" ? false : undefined} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined} className="flex min-w-0 flex-1 items-center gap-3">
                          {body}
                        </Link>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
                      )}
                      {item.kind === "live" && !item.locked && boardLinks?.[item.id] && (
                        <Link href={boardLinks[item.id]} prefetch={false} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-accent hover:bg-surface-2">
                          <Presentation className="size-3.5" aria-hidden /> Open class whiteboard
                        </Link>
                      )}
                      {item.locked ? <Badge><Lock /> Not available yet</Badge> : status(item, now, mode)}
                      {mode === "student" && item.manual && (item.kind === "resource" || item.kind === "live") && (
                        <CompletionToggle courseId={courseId} itemId={item.id} done={Boolean(item.done)} />
                      )}
                      {mode === "instructor" && canManage && <DeleteActivityButton courseId={courseId} kind={item.kind} id={item.id} title={item.title} />}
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
