import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, FileText, Video } from "lucide-react";
import Link from "next/link";
import { buttonClass, Card, CourseChip, cx, PageHeader } from "@/components/ui";
import { requireUser, type Role } from "@/lib/auth/dal";
import { courseKey } from "@/lib/course-colors";
import { calendarEvents, type CalendarEvent } from "@/lib/data/activity";
import { studentCourseColors } from "@/lib/data/courses";
import { taughtCourseIds, visibleCourseIds } from "@/lib/data/shared";
import { dayName, formatTime, requestTime } from "@/lib/format";

const ICON = { assignment: FileText, quiz: ClipboardList, live: Video };
const TZ = process.env.APP_TIME_ZONE ?? "Asia/Kolkata";

/** YYYY-MM-DD of a date in the app's time zone (so events land on the right day). */
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export async function CalendarPage({ role, searchParams }: { role: Exclude<Role, "admin">; searchParams: Promise<{ month?: string }> }) {
  const user = await requireUser();
  const { month } = await searchParams;
  const today = new Date(requestTime());
  const [y, m] = /^\d{4}-\d{2}$/.test(month ?? "") ? month!.split("-").map(Number) : [today.getFullYear(), today.getMonth() + 1];

  const first = new Date(Date.UTC(y, m - 1, 1));
  const gridStart = new Date(first);
  gridStart.setUTCDate(1 - ((first.getUTCDay() + 6) % 7)); // weeks start on Monday
  const days = Array.from({ length: 42 }, (_, i) => new Date(gridStart.getTime() + i * 86_400_000));

  const courseIds = role === "student" ? await visibleCourseIds(user.id) : await taughtCourseIds(user.id);
  const [raw, colors] = await Promise.all([
    calendarEvents(courseIds, new Date(gridStart.getTime() - 86_400_000), new Date(gridStart.getTime() + 43 * 86_400_000), role === "student" ? user.id : undefined),
    role === "student" ? studentCourseColors(user.id) : null,
  ]);
  // Students see the same per-student display colours as on their dashboard.
  const events = colors ? raw.map((e) => ({ ...e, color: colors.get(e.courseId) ?? e.color })) : raw;
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) byDay.set(dayKey(e.at), [...(byDay.get(dayKey(e.at)) ?? []), e]);

  const monthParam = (dy: number, dm: number) => {
    const d = new Date(Date.UTC(dy, dm - 1, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const label = first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const todayKey = dayKey(today);
  const hrefFor = (e: CalendarEvent) =>
    e.kind === "assignment" ? `/${role}/assignments/${e.id}` : e.kind === "quiz" ? `/${role}/quizzes/${e.id}` : `/${role}/courses/${e.courseId}`;
  const upcoming = events.filter((e) => e.at.getTime() >= today.getTime()).slice(0, 8);

  return (
    <>
      <PageHeader
        eyebrow="Schedule"
        title="Calendar"
        subtitle="Deadlines and live classes across your courses."
        action={
          <div className="flex items-center gap-2">
            <Link href={`?month=${monthParam(y, m - 1)}`} className={buttonClass("secondary", "sm")} aria-label="Previous month"><ChevronLeft className="size-4" /></Link>
            <Link href={`?month=${monthParam(today.getFullYear(), today.getMonth() + 1)}`} className={buttonClass("secondary", "sm")}>Today</Link>
            <Link href={`?month=${monthParam(y, m + 1)}`} className={buttonClass("secondary", "sm")} aria-label="Next month"><ChevronRight className="size-4" /></Link>
          </div>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_18rem] [&>*]:min-w-0">
        <Card title={<span className="flex items-center gap-2"><CalendarDays className="size-4 text-accent" /> {label}</span>}>
          {/* Phones: an agenda list (a 7-column grid is ~45px per day at 375px, unreadable). */}
          <MonthAgenda days={days} month={m} byDay={byDay} todayKey={todayKey} tomorrowKey={dayKey(new Date(today.getTime() + 86_400_000))} hrefFor={hrefFor} />
          <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-card border border-border bg-border text-xs sm:grid">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d} className="bg-surface-2 px-2 py-1.5 text-center font-medium text-muted">{d}</div>
            ))}
            {days.map((d) => {
              const key = d.toISOString().slice(0, 10);
              const inMonth = d.getUTCMonth() === m - 1;
              const list = byDay.get(key) ?? [];
              const isToday = key === todayKey;
              return (
                <div key={key} className={cx("min-h-24 bg-surface p-1.5", !inMonth && "bg-surface-2/50 text-muted")}>
                  {/* Today: sun fill with a sun-ink ring (7.55:1) and bold date; the fill alone is decoration. */}
                  <span className={cx("mb-1 grid size-6 place-items-center rounded-full text-floor tabular-nums", isToday && "ew-today bg-sun font-bold text-on-sun ring-2 ring-sun-ink ring-inset")}>
                    {d.getUTCDate()}
                    {isToday && <span className="sr-only"> (today)</span>}
                  </span>
                  <ul className="space-y-1">
                    {list.slice(0, 3).map((e) => {
                      const Icon = ICON[e.kind];
                      return (
                        <li key={e.id}>
                          <Link
                            href={hrefFor(e)}
                            title={`${e.courseCode}: ${e.title} · ${formatTime(e.at)}`}
                            data-course={courseKey(e.color)}
                            className={cx(
                              // min-h-6: 24 px targets (WCAG 2.5.8); course solid with its own "on" text colour.
                              "flex min-h-6 items-center gap-1 truncate rounded-md border border-transparent px-1.5 py-0.5 text-floor transition hover:brightness-110",
                              // Done items: muted but still readable (fading with opacity failed contrast checks).
                              e.done ? "border-l-[3px] border-l-course bg-surface-2 text-muted line-through" : "bg-course text-course-on",
                            )}
                          >
                            <Icon className="size-3 shrink-0" />
                            <span className="truncate">{e.title}</span>
                            {e.done && <span className="sr-only"> (done)</span>}
                          </Link>
                        </li>
                      );
                    })}
                    {list.length > 3 && <li className="px-1 text-floor text-muted">+{list.length - 3} more</li>}
                  </ul>
                </div>
              );
            })}
          </div>
        </Card>
        <Card title="Coming up">
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted">Nothing scheduled.</p>
          ) : (
            <ol className="-mx-2 space-y-1">
              {upcoming.map((e) => {
                const Icon = ICON[e.kind];
                return (
                  <li key={e.id}>
                    <Link href={hrefFor(e)} className="group flex min-h-11 items-start gap-2.5 rounded-control px-2 py-2 text-sm hover:bg-surface-2 focus-visible:outline-offset-[-2px]">
                      <CourseChip code={e.courseCode} color={e.color} className="mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 font-medium group-hover:underline"><Icon className="size-3.5 shrink-0 text-muted" aria-hidden /> <span className="[overflow-wrap:anywhere]">{e.title}</span></span>
                        <span className="block text-xs text-muted">
                          {dayName(e.at, today.getTime())} · {formatTime(e.at)}
                          {e.done && " · done"}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}

/** The month as a list of days that have events (shown below the `sm` breakpoint). */
function MonthAgenda({
  days,
  month,
  byDay,
  todayKey,
  tomorrowKey,
  hrefFor,
}: {
  days: Date[];
  month: number;
  byDay: Map<string, CalendarEvent[]>;
  todayKey: string;
  tomorrowKey: string;
  hrefFor: (e: CalendarEvent) => string;
}) {
  const withEvents = days.filter((d) => d.getUTCMonth() === month - 1 && (byDay.get(d.toISOString().slice(0, 10))?.length ?? 0) > 0);
  if (withEvents.length === 0) return <p className="text-sm text-muted sm:hidden">Nothing scheduled this month.</p>;
  // Anchored to today: in the current month the list starts at today, and earlier days sit
  // behind "Show earlier this month" (native <details>, no script). Other months list everything.
  const earlier = withEvents.filter((d) => d.toISOString().slice(0, 10) < todayKey && todayKey.slice(0, 7) === d.toISOString().slice(0, 7));
  const rest = withEvents.filter((d) => !earlier.includes(d));
  const dayList = (list: Date[]) => (
    <ol className="space-y-4">
      {list.map((d) => {
        const key = d.toISOString().slice(0, 10);
        return (
          <li key={key}>
            {/* Day headers stay under the app bar while their rows scroll (static on short
                screens, §4.11); "Today" and "Tomorrow" are words, today also a sun pill. */}
            <h3 className="ew-sticky sticky top-[3.5625rem] z-10 -mx-1 mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 bg-surface px-1 py-1.5 text-sm font-semibold">
              {key === todayKey && <span className="ew-today rounded-full border border-sun-ink bg-sun px-2 py-0.5 text-xs font-semibold text-on-sun">Today</span>}
              {key === tomorrowKey && <span>Tomorrow ·</span>}
              {d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}
            </h3>
            <ul className="divide-y divide-border rounded-control border border-border">
              {(byDay.get(key) ?? []).map((e) => {
                const Icon = ICON[e.kind];
                return (
                  <li key={e.id}>
                    <Link href={hrefFor(e)} className="flex min-h-14 items-center gap-3 px-3 py-2 text-sm hover:bg-surface-2 focus-visible:outline-offset-[-4px]">
                      <span data-course={courseKey(e.color)} className="h-8 w-1 shrink-0 rounded-full bg-course" aria-hidden />
                      <Icon className="size-4 shrink-0 text-muted" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className={cx("block font-medium [overflow-wrap:anywhere]", e.done && "text-muted line-through")}>{e.title}</span>
                        <span className="block text-xs text-muted">
                          {formatTime(e.at)}
                          {e.done && " · done"}
                        </span>
                      </span>
                      <CourseChip code={e.courseCode} color={e.color} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ol>
  );
  return (
    <div className="space-y-4 sm:hidden">
      {earlier.length > 0 && (
        <details className="group rounded-control border border-border">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-accent underline underline-offset-2">
            Show earlier this month ({earlier.length} {earlier.length === 1 ? "day" : "days"})
          </summary>
          <div className="border-t border-border p-3">{dayList(earlier)}</div>
        </details>
      )}
      {rest.length > 0 ? dayList(rest) : <p className="text-sm text-muted">Nothing else scheduled this month.</p>}
    </div>
  );
}
