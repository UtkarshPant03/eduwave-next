import { ClipboardList, EyeOff, NotebookPen } from "lucide-react";
import { Avatar, Badge, Empty, cx } from "@/components/ui";
import type { Gradebook } from "@/lib/data/gradebook";
import { formatPercent } from "@/lib/format";

/** A small visible marker for a value staff set by hand (the text is part of the cell's name). */
function OverrideMark({ title }: { title: string }) {
  return (
    <span className="ml-1 rounded-full border border-warning bg-warning-tint px-1.5 text-floor font-semibold text-warning-ink" title={title}>
      override
    </span>
  );
}

/**
 * Students × items matrix, the staff view (DESIGN_PLAN.md §5.8). The first column (name and
 * the student ID in mono) and the header row stay in view while the table scrolls inside its
 * own frame; item titles wrap onto two lines with the full title in `title` (P7); numbers
 * are tabular; a row is tinted on hover, the sticky cell with it. Each item shows its
 * category and release state; overrides are marked in words; per-category percentages
 * appear when the course has categories; the total (points or weighted) and the letter come
 * from the course's own scale. The student cell stays a <td> (the suites index cells by the
 * header's column).
 */
export function GradebookTable({ book }: { book: Gradebook }) {
  if (book.rows.length === 0) return <Empty>No students enrolled yet. Students appear here once they are enrolled.</Empty>;
  if (book.items.length === 0) return <Empty>No graded activities yet. Create an assignment or quiz and it appears here.</Empty>;
  const categoryName = new Map(book.categories.map((c) => [c.id, c.name]));
  const weighted = book.method === "weighted";
  const lowest = book.scale.at(-1)?.letter;
  const th = "border-b border-border-strong bg-surface-2 px-3 py-2.5 text-left align-bottom font-semibold";
  const td = "border-b border-border px-3 py-2 group-hover:bg-surface-2";
  return (
    // The frame scrolls both ways (with a maximum height), so the header row and the first
    // column have something to stick to; it is focusable so keyboard users can scroll it.
    <div tabIndex={0} role="region" aria-label="Gradebook" className="max-h-[75vh] overflow-auto rounded-card border border-border focus-visible:outline-offset-[-4px]">
      <table className="w-full border-separate border-spacing-0 text-left text-sm">
        <thead className="sticky top-0 z-20 text-xs text-muted">
          <tr>
            <th scope="col" className={cx(th, "sticky left-0 z-10")}>Student</th>
            {book.items.map((it) => (
              <th key={it.id} scope="col" className={cx(th, "min-w-36")} title={it.title}>
                <span className="flex items-start gap-1">
                  {it.kind === "assignment" ? <NotebookPen className="mt-0.5 size-3 shrink-0" aria-hidden /> : <ClipboardList className="mt-0.5 size-3 shrink-0" aria-hidden />}
                  <span className="line-clamp-2 max-w-44 break-words text-foreground">{it.title}</span>
                </span>
                <span className="font-normal tabular-nums">/{it.possible}</span>
                {(it.categoryId || !it.released) && (
                  <span className="mt-0.5 flex flex-wrap gap-1 font-normal">
                    {it.categoryId && <span className="text-floor">{categoryName.get(it.categoryId)}</span>}
                    {!it.released && (
                      <span className="inline-flex items-center gap-0.5 text-floor font-semibold text-foreground">
                        <EyeOff className="size-3" aria-hidden /> Not released
                      </span>
                    )}
                  </span>
                )}
              </th>
            ))}
            {book.categories.map((c) => (
              <th key={c.id} scope="col" className={cx(th, "min-w-24")}>
                <span className="text-foreground">{c.name}</span>
                {weighted && <span className="block font-normal">{c.weight}%</span>}
              </th>
            ))}
            <th scope="col" className={th}>{weighted ? "Weighted total" : "Total"}</th>
            <th scope="col" className={th}>Grade</th>
          </tr>
        </thead>
        <tbody>
          {book.rows.map((r) => (
            <tr key={r.student.id} className="group">
              <td className={cx(td, "sticky left-0 z-10 bg-surface")}>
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
                  <td key={it.id} className={cx(td, "tabular-nums")}>
                    {c.overridden ? (
                      <>
                        {c.earned}
                        <OverrideMark title={`Calculated value: ${c.calculated ?? "none"}`} />
                      </>
                    ) : (
                      <>
                        {c.status === "graded" && c.earned}
                        {c.status === "submitted" && <Badge tone="accent">To grade</Badge>}
                        {c.status === "missing" && <span className="text-danger-ink">0 <span className="text-floor">missing</span></span>}
                        {c.status === "upcoming" && <span className="text-muted">–</span>}
                      </>
                    )}
                  </td>
                );
              })}
              {r.total.categories.map((c) => (
                <td key={c.id} className={cx(td, "tabular-nums text-muted")}>{c.percent == null ? "–" : formatPercent(c.percent)}</td>
              ))}
              <td className={cx(td, "tabular-nums")}>
                {weighted ? formatPercent(r.total.percent) : r.total.possible ? `${r.total.earned}/${r.total.possible}` : "–"}
                {!weighted && <span className="block text-floor text-muted">{formatPercent(r.total.percent)}</span>}
                {r.total.uncategorised > 0 && <span className="block text-floor text-danger-ink">{r.total.uncategorised} uncategorised not counted</span>}
              </td>
              <td className={td}>
                {r.total.letter ? (
                  <span className={cx("inline-grid min-w-9 place-items-center rounded-control border border-transparent px-2 py-1 text-xs font-semibold", r.total.letter.letter === lowest ? "bg-danger-tint text-danger-ink" : "bg-primary-tint text-primary-ink")}>
                    {r.total.letter.letter}
                  </span>
                ) : (
                  "–"
                )}
                {r.total.overridden && (
                  <OverrideMark
                    title={`Calculated: ${formatPercent(r.total.calculatedPercent)}${r.total.calculatedLetter ? ` (${r.total.calculatedLetter.letter})` : ""}`}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
