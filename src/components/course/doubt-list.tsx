import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { DoubtStatusBadge } from "@/components/pages/doubt-page";
import { Badge } from "@/components/ui";
import type { DoubtStatus } from "@/lib/doubts";
import { formatRelative } from "@/lib/format";

export type DoubtRow = {
  id: string;
  href: string;
  subject: string;
  status: DoubtStatus;
  locked: boolean;
  lastMessageAt: Date;
  unread: boolean;
  /** Student view: the course code. Staff view: the student's name and university ID. */
  context: string;
};

/** Doubt conversations, newest activity first (a list, readable at phone width). */
export function DoubtList({ rows, now, unreadLabel }: { rows: DoubtRow[]; now: number; unreadLabel: string }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={r.href} className="group flex items-center gap-3 py-3 text-sm">
            <span className={`size-2 shrink-0 rounded-full ${r.unread ? "bg-accent" : "bg-transparent"}`} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className={`block truncate group-hover:text-accent ${r.unread ? "font-semibold" : "font-medium"}`}>{r.subject}</span>
              <span className="block truncate text-xs text-muted">
                {r.context} · {formatRelative(r.lastMessageAt, now)}
              </span>
            </span>
            <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              {r.unread && <Badge tone="accent">{unreadLabel}</Badge>}
              <DoubtStatusBadge status={r.status} locked={r.locked} />
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
