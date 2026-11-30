import { BookOpen, ClipboardList, EyeOff, FileText, Link2, Lock, NotebookPen, ShieldCheck, Video } from "lucide-react";
import Link from "next/link";
import { DeleteDoubtMessage, DoubtComposer, DoubtLiveUpdates, LockDoubtControls, ResolveDoubtButton, ScrollToLatest } from "@/components/client/doubt-chat";
import { Markdown } from "@/components/markdown";
import { Avatar, Badge, cx, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/dal";
import { type DoubtMessageView, type DoubtSide, doubtPeople, doubtPickerItems, doubtThread, doubtVersion, markDoubtRead, requireDoubt } from "@/lib/data/doubts";
import { DOUBT_DELETE_WINDOW_MS, DOUBT_STATUS_LABEL, type DoubtStatus, staffDoubtPath, studentDoubtPath } from "@/lib/doubts";
import { formatBytes, formatDateTime, requestTime } from "@/lib/format";

const ITEM_ICON = { resource: BookOpen, assignment: NotebookPen, quiz: ClipboardList, live: Video };
const ITEM_KIND = { resource: "Material", assignment: "Assignment", quiz: "Quiz", live: "Live class" };

export function DoubtStatusBadge({ status, locked }: { status: DoubtStatus; locked?: boolean }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={status === "open" ? "warning" : status === "answered" ? "accent" : "success"}>{DOUBT_STATUS_LABEL[status]}</Badge>
      {locked && (
        <Badge>
          <Lock aria-hidden /> Locked
        </Badge>
      )}
    </span>
  );
}

/** One private doubt conversation, for its student or the course's staff (shared by both routes). */
export async function DoubtPage({ side, courseId, conversationId }: { side: DoubtSide; courseId: string; conversationId: string }) {
  const user = await requireUser();
  const access = await requireDoubt(user, courseId, conversationId, side);
  const { conversation: c, course } = access;
  const path = side === "student" ? studentDoubtPath(course.id, c.id) : staffDoubtPath(course.id, c.id);
  // Opening the conversation reads it (unread badges) and its notifications.
  await markDoubtRead(c.id, user.id, path);
  const [messages, people, items, version] = await Promise.all([
    doubtThread(access),
    doubtPeople(c),
    c.lockedAt ? Promise.resolve([]) : doubtPickerItems(course.id, c.studentId),
    doubtVersion(c.id),
  ]);
  const now = requestTime();
  const student = people.get(c.studentId);
  const base = side === "student" ? "/student" : "/instructor";

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "My courses", href: `${base}/courses` },
          { label: course.code, href: `${base}/courses/${course.id}` },
          { label: "Doubts", href: side === "student" ? `/student/doubts?course=${course.id}` : `/instructor/courses/${course.id}/doubts` },
          { label: c.subject },
        ]}
        eyebrow={side === "student" ? `${course.code} doubt` : `${course.code} doubt from ${student?.name ?? "a student"}${student?.studentId ? ` (${student.studentId})` : ""}`}
        title={c.subject}
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
            {side === "student" ? `Private: only you and the ${course.code} course staff can read this.` : "Private between this student and the course staff."}
          </span>
        }
        action={
          <>
            <DoubtStatusBadge status={c.status} locked={c.lockedAt != null} />
            {!c.lockedAt && c.status !== "resolved" && <ResolveDoubtButton conversationId={c.id} />}
            {side === "staff" && <LockDoubtControls conversationId={c.id} locked={c.lockedAt != null} />}
          </>
        }
      />

      <div className="mx-auto max-w-3xl">
        {c.status === "resolved" && c.resolvedBy && (
          <p className="mb-4 text-sm text-muted">
            Marked as resolved by {c.resolvedBy === user.id ? "you" : (people.get(c.resolvedBy)?.name ?? "course staff")}
            {c.resolvedAt ? ` on ${formatDateTime(c.resolvedAt)}` : ""}. A new message reopens it.
          </p>
        )}

        <div role="log" aria-live="polite" aria-relevant="additions" aria-label="Messages">
          <ol className="space-y-3">
            {messages.map((m) => (
              <MessageItem key={m.id} m={m} mine={m.authorId === user.id} conversationId={c.id} locked={c.lockedAt != null} now={now} />
            ))}
          </ol>
        </div>
        <ScrollToLatest />

        {c.lockedAt ? (
          <p className="mt-4 flex items-start gap-2 rounded-xl border border-border bg-surface-2 p-3 text-sm">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Locked by {c.lockedBy ? (people.get(c.lockedBy)?.name ?? "course staff") : "course staff"} on {formatDateTime(c.lockedAt)}: {c.lockReason}. This doubt is read-only.
            </span>
          </p>
        ) : (
          <DoubtComposer mode="reply" courseId={course.id} conversationId={c.id} items={items} />
        )}
        <DoubtLiveUpdates conversationId={c.id} version={version} />
      </div>
    </>
  );
}

function MessageItem({ m, mine, conversationId, locked, now }: { m: DoubtMessageView; mine: boolean; conversationId: string; locked: boolean; now: number }) {
  const msLeft = m.createdAt.getTime() + DOUBT_DELETE_WINDOW_MS - now;
  const ItemIcon = m.item ? ITEM_ICON[m.item.kind] : Link2;
  return (
    <li className={cx("flex gap-2", mine && "flex-row-reverse")}>
      <Avatar name={m.authorName} size="sm" />
      <article className={cx("min-w-0 max-w-[85%] rounded-2xl border p-3 sm:max-w-[75%]", mine ? "border-accent/30 bg-accent/5" : "border-border bg-surface")}>
        <header className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-semibold">{mine ? `${m.authorName} (you)` : m.authorName}</span>
          <Badge tone={m.fromStudent ? "neutral" : "accent"}>{m.authorLabel}</Badge>
          <time dateTime={m.createdAt.toISOString()} className="text-muted">{formatDateTime(m.createdAt)}</time>
          {mine && !m.deletedAt && !locked && msLeft > 0 && <DeleteDoubtMessage conversationId={conversationId} messageId={m.id} msLeft={msLeft} />}
        </header>
        {m.deletedAt ? (
          <p className="text-sm italic text-muted">Message deleted</p>
        ) : (
          <>
            {m.body && <Markdown text={m.body} className="prose-chat text-sm [overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]" />}
            {m.item && (
              <div className="mt-2">
                {m.item.href && m.item.title ? (
                  <Link href={m.item.href} prefetch={false} className="flex items-center gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm hover:border-border-strong">
                    <ItemIcon className="size-4 shrink-0 text-accent" aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-xs text-muted">{ITEM_KIND[m.item.kind]}</span>
                      <span className="block truncate font-medium">{m.item.title}</span>
                    </span>
                    {m.item.hiddenFromStudent && (
                      <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-muted">
                        <EyeOff className="size-3.5" aria-hidden /> Hidden from this student now
                      </span>
                    )}
                  </Link>
                ) : (
                  <p className="flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2 text-sm text-muted">
                    <Link2 className="size-4 shrink-0" aria-hidden /> {m.item.hiddenFromStudent ? "An item that isn't available" : "A course item that no longer exists"}
                  </p>
                )}
              </div>
            )}
            {m.attachments.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2" aria-label="Attachments">
                {m.attachments.map((a) =>
                  a.mimeType.startsWith("image/") ? (
                    <li key={a.id}>
                      <a href={`/doubts/attachments/${a.id}`} target="_blank" rel="noopener" className="block overflow-hidden rounded-lg border border-border hover:border-border-strong" aria-label={`Open image ${a.name}`}>
                        {/* Private attachment served with its own checks: not optimised by next/image. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/doubts/attachments/${a.id}`} alt={a.name} loading="lazy" className="h-28 w-auto max-w-56 object-cover" />
                      </a>
                    </li>
                  ) : (
                    <li key={a.id}>
                      <a href={`/doubts/attachments/${a.id}`} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:border-border-strong">
                        <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                        <span className="max-w-48 truncate font-medium">{a.name}</span>
                        <span className="text-muted tabular-nums">PDF · {formatBytes(a.size)}</span>
                      </a>
                    </li>
                  ),
                )}
              </ul>
            )}
          </>
        )}
      </article>
    </li>
  );
}
