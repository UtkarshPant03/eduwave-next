/**
 * Student dashboard ranking (DESIGN_PLAN.md §5.1). Pure, so tests/unit/design.test.ts can
 * check the order. "Up next" shows ONE item, chosen in this order:
 *   1. overdue work whose late window is still open (soonest to close first);
 *   2. work due within 48 hours;
 *   3. a quiz that opens within 24 hours;
 *   4. "Continue where you left off", when nothing above applies;
 *   5. the next deadline.
 * "Coming up" is the only deadline list: the next 7 days (deadlines, live classes and quiz
 * openings), grouped by day and de-duplicated against Up next.
 */
export type Deadline = {
  id: string;
  kind: "assignment" | "quiz";
  title: string;
  at: Date;
  courseId: string;
  courseCode: string;
  color: string;
  done?: boolean;
};
export type LateItem = Deadline & { closesAt: Date };
export type Opening = { id: string; title: string; opensAt: Date; deadline: Date; courseId: string; courseCode: string; color: string };
export type Live = { id: string; title: string; at: Date; courseId: string; courseCode: string; color: string };

export type UpNext =
  | { reason: "late"; item: LateItem }
  | { reason: "due-soon"; item: Deadline }
  | { reason: "opens-soon"; item: Opening }
  | { reason: "continue" }
  | { reason: "next-due"; item: Deadline }
  | null;

const HOUR = 3_600_000;

export function rankUpNext({ late, due, openings, canContinue, now }: { late: LateItem[]; due: Deadline[]; openings: Opening[]; canContinue: boolean; now: number }): UpNext {
  const open = due.filter((d) => !d.done && d.at.getTime() >= now).sort((a, b) => a.at.getTime() - b.at.getTime());
  const lateOpen = late.filter((l) => !l.done && l.closesAt.getTime() >= now).sort((a, b) => a.closesAt.getTime() - b.closesAt.getTime());
  if (lateOpen[0]) return { reason: "late", item: lateOpen[0] };
  const soon = open.find((d) => d.at.getTime() - now <= 48 * HOUR);
  if (soon) return { reason: "due-soon", item: soon };
  const opening = openings
    .filter((o) => o.opensAt.getTime() >= now && o.opensAt.getTime() - now <= 24 * HOUR)
    .sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime())[0];
  if (opening) return { reason: "opens-soon", item: opening };
  if (canContinue) return { reason: "continue" };
  return open[0] ? { reason: "next-due", item: open[0] } : null;
}

/** The id Up next shows, so Coming up can leave it out. */
export const upNextId = (u: UpNext) => (u && "item" in u ? u.item.id : null);

export type ComingRow =
  | { type: "due"; key: string; at: Date; item: Deadline }
  | { type: "live"; key: string; at: Date; item: Live }
  | { type: "opens"; key: string; at: Date; item: Opening };

/**
 * Coming up: rows in [now, now + 7 days], sorted by time, without the Up next item (for a
 * quiz that opens and is due in the window, both rows stay unless Up next shows it).
 * `dayKey` groups rows by calendar day in the app's time zone.
 */
export function comingUp({ due, live, openings, now, exclude, dayKey }: { due: Deadline[]; live: Live[]; openings: Opening[]; now: number; exclude: string | null; dayKey: (d: Date) => string }) {
  const end = now + 7 * 24 * HOUR;
  const inWindow = (d: Date) => d.getTime() >= now && d.getTime() <= end;
  const rows: ComingRow[] = [
    ...due.filter((d) => !d.done && d.id !== exclude && inWindow(d.at)).map((item) => ({ type: "due" as const, key: `due-${item.id}`, at: item.at, item })),
    ...live.filter((l) => inWindow(l.at)).map((item) => ({ type: "live" as const, key: `live-${item.id}`, at: item.at, item })),
    ...openings.filter((o) => o.id !== exclude && inWindow(o.opensAt)).map((item) => ({ type: "opens" as const, key: `opens-${item.id}`, at: item.opensAt, item })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const days: { key: string; date: Date; rows: ComingRow[] }[] = [];
  for (const r of rows) {
    const k = dayKey(r.at);
    const last = days.at(-1);
    if (last?.key === k) last.rows.push(r);
    else days.push({ key: k, date: r.at, rows: [r] });
  }
  return days;
}
