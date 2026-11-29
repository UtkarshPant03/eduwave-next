import { ClipboardList, NotebookPen } from "lucide-react";
import { Avatar, Badge, Empty, cx } from "@/components/ui";
import type { gradebook } from "@/lib/data/gradebook";
import { formatPercent } from "@/lib/format";

type Book = Awaited<ReturnType<typeof gradebook>>;

/** Students × items matrix. Sticky first column so names stay visible while scrolling. */
export function GradebookTable({ book }: { book: Book }) {
  if (book.rows.length === 0) return <Empty>No students enrolled yet.</Empty>;
  if (book.items.length === 0) return <Empty>No graded activities yet. Create an assignment or quiz.</Empty>;
  return (
    <div className="overflow-x-auto rounded-card border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-surface-2 text-xs text-muted">
          <tr>
            <th className="sticky left-0 z-10 bg-surface-2 px-3 py-2.5 align-bottom font-semibold">Student</th>
            {book.items.map((it) => (
              // Titles wrap onto two lines (then clip, with the full title in `title`) instead of
              // being cut to one line, so "Lab 4: Binary search trees" stays recognisable (P7).
              <th key={it.id} className="min-w-28 px-3 py-2.5 align-bottom font-semibold" title={it.title}>
                <span className="flex items-start gap-1">
                  {it.kind === "assignment" ? <NotebookPen className="mt-0.5 size-3 shrink-0" aria-hidden /> : <ClipboardList className="mt-0.5 size-3 shrink-0" aria-hidden />}
                  <span className="line-clamp-2 max-w-36 break-words">{it.title}</span>
                </span>
                <span className="font-normal tabular-nums">/{it.possible}</span>
              </th>
            ))}
            <th className="px-3 py-2.5 align-bottom font-semibold">Total</th>
            <th className="px-3 py-2.5 align-bottom font-semibold">Grade</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {book.rows.map((r) => (
            <tr key={r.student.id} className="hover:bg-surface-2/50">
              <td className="sticky left-0 z-10 bg-surface px-3 py-2">
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <Avatar name={r.student.name} size="sm" />
                  <span>
                    {r.student.name}
                    <span className="block font-mono text-floor text-muted">{r.student.studentId}</span>
                  </span>
                </span>
              </td>
              {book.items.map((it) => {
                const c = r.cells[it.id];
                return (
                  <td key={it.id} className="px-3 py-2 tabular-nums">
                    {c.status === "graded" && c.earned}
                    {c.status === "submitted" && <Badge tone="accent">To grade</Badge>}
                    {c.status === "missing" && <span className="text-danger">0 <span className="text-floor">missing</span></span>}
                    {c.status === "upcoming" && <span className="text-muted">–</span>}
                  </td>
                );
              })}
              <td className="px-3 py-2 tabular-nums">
                {r.total.possible ? `${r.total.earned}/${r.total.possible}` : "–"}
                <span className="block text-floor text-muted">{formatPercent(r.total.percent)}</span>
              </td>
              <td className="px-3 py-2">
                {r.total.letter ? (
                  <span className={cx("inline-grid min-w-9 place-items-center rounded-control border border-transparent px-2 py-1 text-xs font-semibold", r.total.letter.letter === "F" ? "bg-danger-tint text-danger-ink" : "bg-primary-tint text-primary-ink")}>
                    {r.total.letter.letter}
                  </span>
                ) : (
                  "–"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
