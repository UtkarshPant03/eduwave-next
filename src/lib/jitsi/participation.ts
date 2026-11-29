/**
 * Live-class participation arithmetic (5.0): pure functions, unit-tested in
 * tests/unit/live.test.ts.
 *
 * - One user's intervals (reconnects, several devices, breakout moves) are MERGED before
 *   counting, so overlapping time is never counted twice.
 * - An interval with no known leave time (the "left" event was lost, or the user is still
 *   in the room) ends at the earliest of: now, the room's end (room destroyed), and the
 *   scheduled end plus the token grace (no token is valid after that). That end is an
 *   estimate and is shown as such.
 * - "Minutes in class" counts only time inside the scheduled class (start → start +
 *   duration); joining early or staying late doesn't add to it. "% of class" is that time
 *   over the scheduled duration.
 * - Policy is passed in, never assumed (D3): the minimum for a "present" proposal is chosen
 *   by staff each time, in minutes or in % of the class. There is no default.
 */
import { TOKEN_GRACE_MS } from "./token";

export type RawInterval = { joinedAt: Date; leftAt: Date | null };
export type Span = { start: number; end: number };
export type LiveMinimum = { unit: "minutes" | "percent"; value: number };

/** Turns stored intervals into closed spans (ms), ending open ones at `openEnd`. */
export function closeIntervals(intervals: RawInterval[], openEnd: number): Span[] {
  const spans: Span[] = [];
  for (const i of intervals) {
    const start = i.joinedAt.getTime();
    const end = i.leftAt ? i.leftAt.getTime() : Math.max(start, openEnd);
    if (end > start) spans.push({ start, end });
  }
  return spans;
}

/** Union of spans: sorted, overlapping or touching spans joined. */
export function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

export const spanTotal = (merged: Span[]) => merged.reduce((t, s) => t + (s.end - s.start), 0);

/** Time of merged spans inside [from, to]. */
export function clippedTotal(merged: Span[], from: number, to: number): number {
  let t = 0;
  for (const s of merged) t += Math.max(0, Math.min(s.end, to) - Math.max(s.start, from));
  return t;
}

export type ClassTimes = { startsAt: Date; durationMinutes: number };

/** When an interval without a leave time is taken to end (see the module comment). */
export function openIntervalEnd(live: ClassTimes, now: number, roomEndedAt: Date | null): number {
  const latest = live.startsAt.getTime() + live.durationMinutes * 60_000 + TOKEN_GRACE_MS;
  return Math.min(now, latest, roomEndedAt ? roomEndedAt.getTime() : Infinity);
}

export type ParticipationSummary = {
  firstJoin: Date | null;
  lastLeave: Date | null;
  /** Some interval has no leave time (still in the room, or the "left" event was lost). */
  openEnded: boolean;
  /** All time in the room (merged). */
  totalMs: number;
  /** Time inside the scheduled class. */
  classMs: number;
  /** classMs over the scheduled duration, 0–100. */
  classPercent: number;
};

export function summarise(intervals: RawInterval[], live: ClassTimes, openEnd: number): ParticipationSummary {
  const merged = mergeSpans(closeIntervals(intervals, openEnd));
  const from = live.startsAt.getTime();
  const to = from + live.durationMinutes * 60_000;
  const classMs = clippedTotal(merged, from, to);
  return {
    firstJoin: intervals.length ? new Date(Math.min(...intervals.map((i) => i.joinedAt.getTime()))) : null,
    lastLeave: merged.length ? new Date(merged[merged.length - 1].end) : null,
    openEnded: intervals.some((i) => !i.leftAt),
    totalMs: spanTotal(merged),
    classMs,
    classPercent: live.durationMinutes > 0 ? Math.min(100, (classMs / (live.durationMinutes * 60_000)) * 100) : 0,
  };
}

/** Whole minutes, rounded down (a display value; comparisons use exact milliseconds). */
export const wholeMinutes = (ms: number) => Math.floor(ms / 60_000);

/** Did the participation reach the staff-chosen minimum? Exact comparison in ms. */
export function meetsMinimum(s: Pick<ParticipationSummary, "classMs">, live: ClassTimes, min: LiveMinimum): boolean {
  if (min.unit === "minutes") return s.classMs >= min.value * 60_000;
  return s.classMs * 100 >= min.value * live.durationMinutes * 60_000;
}

/** "at least 30 minutes" / "at least 75% of the class". */
export const describeMinimum = (min: LiveMinimum) => (min.unit === "minutes" ? `at least ${min.value} minute${min.value === 1 ? "" : "s"}` : `at least ${min.value}% of the class`);

/** The stored minimum of an attendance session, if it was taken from a live class. */
export function minimumOf(row: { liveMinMinutes: number | null; liveMinPercent: number | null }): LiveMinimum | null {
  if (row.liveMinMinutes != null) return { unit: "minutes", value: row.liveMinMinutes };
  if (row.liveMinPercent != null) return { unit: "percent", value: row.liveMinPercent };
  return null;
}

/** When the class started and ended, from main-room events (breakout rooms ignored). */
export function roomTimes(events: { kind: string; breakoutRoomId: string | null; occurredAt: Date }[], intervals: RawInterval[]) {
  const main = events.filter((e) => !e.breakoutRoomId);
  const opened = [
    ...main.filter((e) => e.kind === "room_created" || e.kind === "occupant_joined").map((e) => e.occurredAt.getTime()),
    ...intervals.map((i) => i.joinedAt.getTime()),
  ];
  const startedAt = opened.length ? new Date(Math.min(...opened)) : null;
  // Ended: the last room-destroyed time, unless the room was opened or joined again after it.
  const destroyed = main.filter((e) => e.kind === "room_destroyed").map((e) => e.occurredAt.getTime());
  const lastDestroyed = destroyed.length ? Math.max(...destroyed) : null;
  const reopened = lastDestroyed != null && opened.some((t) => t > lastDestroyed);
  return { startedAt, endedAt: lastDestroyed != null && !reopened ? new Date(lastDestroyed) : null };
}
