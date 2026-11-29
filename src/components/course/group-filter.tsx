import Link from "next/link";
import { Filter } from "lucide-react";
import { cx } from "@/components/ui";

type GroupOption = { id: string; name: string; setName: string };

/**
 * "Show: all students / one group" links (4.8), for the grading queue and the gradebook.
 * `href(null)` is the unfiltered view. Renders nothing when the course has no groups.
 */
export function GroupFilter({ groups, current, href, label = "Filter by group" }: { groups: GroupOption[]; current: string | null; href: (groupId: string | null) => string; label?: string }) {
  if (groups.length === 0) return null;
  const sets = [...new Set(groups.map((g) => g.setName))];
  const chip = (active: boolean) =>
    cx("rounded-full border px-2.5 py-1 text-xs transition", active ? "border-accent bg-accent/10 font-medium text-foreground" : "border-border text-muted hover:border-accent hover:text-foreground");
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <Filter className="size-4 text-muted" aria-hidden />
      <Link href={href(null)} className={chip(current == null)} aria-current={current == null ? "page" : undefined}>
        All students
      </Link>
      {sets.map((set) => (
        <span key={set} className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted">{set}:</span>
          {groups
            .filter((g) => g.setName === set)
            .map((g) => (
              <Link key={g.id} href={href(g.id)} className={chip(current === g.id)} aria-current={current === g.id ? "page" : undefined}>
                {g.name}
              </Link>
            ))}
        </span>
      ))}
    </nav>
  );
}
