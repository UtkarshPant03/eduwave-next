// Fixed locale + time zone so server-rendered dates match what users expect.
// Change APP_TIME_ZONE for a different region.
const TIME_ZONE = process.env.APP_TIME_ZONE ?? "Asia/Kolkata";

const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE });
const dateOnly = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: TIME_ZONE });
const timeOnly = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: TIME_ZONE });

export const formatDateTime = (d: Date) => dateTime.format(d);
export const formatDate = (d: Date) => dateOnly.format(d);
export const formatTime = (d: Date) => timeOnly.format(d);

export const formatPercent = (n: number | null | undefined) =>
  n == null || Number.isNaN(n) ? "–" : `${Math.round(n)}%`;

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * "in 3 days", "2 hours ago", "tomorrow" relative to `now`, always with a direction.
 * Under a day apart it counts hours or minutes. From a day apart it counts **calendar days in
 * the app's time zone** (the same days `dayName()` and the agenda headings use), not rounded
 * 24-hour blocks, so a Saturday 9:00 event seen on Thursday evening reads "in 2 days" under
 * the "Sat, 5 Dec" heading, never "tomorrow" (T3-B-4).
 */
export function formatRelative(d: Date, now: number) {
  const diff = d.getTime() - now;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs >= 86_400_000) {
    // Whole days between the two calendar dates (keys are YYYY-MM-DD in the app's zone).
    const days = Math.round((Date.parse(dayKey(d)) - Date.parse(dayKey(new Date(now)))) / 86_400_000);
    return rtf.format(days === 0 ? Math.sign(diff) : days, "day");
  }
  if (abs >= 3_600_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  if (abs >= 60_000) return rtf.format(Math.round(diff / 60_000), "minute");
  return diff >= 0 ? "in under a minute" : "just now";
}

/**
 * Current time for Server Components. Server Components render once per request
 * (they never re-render in the browser), so reading the clock here is stable for
 * that response. Client Components should use state/effects instead.
 */
export const requestTime = () => Date.now();

const dayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: TIME_ZONE });
const longDay = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: TIME_ZONE });
const ymd = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TIME_ZONE });

/** "2026-11-29": the calendar day in the app's time zone (for grouping). */
export const dayKey = (d: Date) => ymd.format(d);
/** "Sun, 29 Nov". */
export const formatDay = (d: Date) => dayLabel.format(d);
/** "Sunday, 29 November" (greeting row). */
export const formatLongDay = (d: Date) => longDay.format(d);

/** "Today", "Tomorrow" or "Sun, 29 Nov" relative to `now`, in the app's time zone. */
export function dayName(d: Date, now: number) {
  const k = dayKey(d);
  if (k === dayKey(new Date(now))) return "Today";
  if (k === dayKey(new Date(now + 86_400_000))) return "Tomorrow";
  return formatDay(d);
}
