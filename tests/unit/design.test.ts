/**
 * Redesign logic (DESIGN_PLAN.md §5.1, §5.2): which item "Continue" points to, how the
 * dashboard's "Up next" is ranked, and how "Coming up" groups and de-duplicates rows.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OutlineItem, OutlineSection } from "../../src/lib/data/courses";
import { actionable, nextItem, shortSectionTitle } from "../../src/lib/next-item";
import { comingUp, rankUpNext, upNextId, type Deadline, type LateItem, type Opening } from "../../src/lib/up-next";
import { dayName, formatRelative } from "../../src/lib/format";
import { parseDashTools, parseIntensity, parseSaveData, prefCookie } from "../../src/lib/preferences";

const NOW = Date.UTC(2026, 10, 28, 12, 0);
const H = 3_600_000;
const at = (hours: number) => new Date(NOW + hours * H);

const item = (o: Partial<OutlineItem> & Pick<OutlineItem, "id" | "kind">): OutlineItem => ({ title: o.id, ...o });
const section = (id: string, items: OutlineItem[]): OutlineSection => ({ id, title: `${id} · Topic`, summary: null, position: 0, items });

describe("Continue: nextItem()", () => {
  it("returns the first actionable incomplete item in the first section that has one", () => {
    const s = [
      section("Week 1", [item({ id: "r1", kind: "resource", done: true }), item({ id: "q1", kind: "quiz", date: at(-48) })]),
      section("Week 2", [item({ id: "a2", kind: "assignment", date: at(-24), closesAt: at(24) }), item({ id: "r2", kind: "resource" })]),
    ];
    const n = nextItem(s, NOW);
    assert.equal(n?.item.id, "a2", "a quiz past its deadline is skipped; an assignment in its late window counts");
    assert.equal(n?.sectionId, "Week 2");
  });

  it("skips closed late windows, ended live classes and done items; returns null when nothing is left", () => {
    assert.equal(actionable(item({ id: "a", kind: "assignment", date: at(-72), closesAt: at(-1) }), NOW), false);
    assert.equal(actionable(item({ id: "l", kind: "live", date: at(-3) }), NOW), false);
    assert.equal(actionable(item({ id: "l2", kind: "live", date: at(-1) }), NOW), true, "a live class is actionable for two hours");
    assert.equal(actionable(item({ id: "q", kind: "quiz", date: at(48), opensAt: at(24) }), NOW), true, "a quiz that opens later is still next");
    assert.equal(nextItem([section("W", [item({ id: "r", kind: "resource", done: true })])], NOW), null);
  });

  it("shortens 'Week 4 · Trees and BSTs' to 'Week 4' for buttons, and leaves other titles alone", () => {
    assert.equal(shortSectionTitle("Week 4 · Trees and BSTs"), "Week 4");
    assert.equal(shortSectionTitle("Unit 1: Grammar"), "Unit 1");
    assert.equal(shortSectionTitle("General"), "General");
  });
});

const d = (id: string, hours: number, o: Partial<Deadline> = {}): Deadline => ({ id, kind: "assignment", title: id, at: at(hours), courseId: "c", courseCode: "CS201", color: "indigo", ...o });
const late = (id: string, closesIn: number): LateItem => ({ ...d(id, -24), closesAt: at(closesIn) });
const opening = (id: string, hours: number): Opening => ({ id, title: id, opensAt: at(hours), deadline: at(hours + 72), courseId: "c", courseCode: "CS201", color: "indigo" });

describe("Up next: rankUpNext()", () => {
  it("ranks late window > due in 48 h > opens in 24 h > continue > next due", () => {
    const base = { late: [late("L", 30)], due: [d("D", 20), d("N", 100)], openings: [opening("O", 10)], canContinue: true, now: NOW };
    assert.deepEqual([rankUpNext(base)?.reason, upNextId(rankUpNext(base))], ["late", "L"]);
    assert.equal(upNextId(rankUpNext({ ...base, late: [] })), "D");
    assert.equal(upNextId(rankUpNext({ ...base, late: [], due: [d("N", 100)] })), "O");
    assert.equal(rankUpNext({ ...base, late: [], due: [d("N", 100)], openings: [] })?.reason, "continue");
    assert.equal(upNextId(rankUpNext({ ...base, late: [], due: [d("N", 100)], openings: [], canContinue: false })), "N");
    assert.equal(rankUpNext({ late: [], due: [], openings: [], canContinue: false, now: NOW }), null);
  });

  it("ignores done work, past deadlines and openings more than 24 h away; the soonest-closing late item wins", () => {
    assert.equal(upNextId(rankUpNext({ late: [late("A", 50), late("B", 5)], due: [], openings: [], canContinue: false, now: NOW })), "B");
    const r = rankUpNext({ late: [], due: [d("done", 5, { done: true }), d("past", -1)], openings: [opening("far", 30)], canContinue: false, now: NOW });
    assert.equal(r, null);
  });
});

describe("Coming up: comingUp()", () => {
  const dayKey = (x: Date) => x.toISOString().slice(0, 10);
  it("keeps the next 7 days, sorted and grouped by day, without the Up next item or done work", () => {
    const days = comingUp({
      due: [d("UP", 5), d("D2", 30), d("done", 6, { done: true }), d("far", 24 * 8)],
      live: [{ id: "L1", title: "Live", at: at(2), courseId: "c", courseCode: "CS201", color: "indigo" }],
      openings: [opening("Q", 26)],
      now: NOW,
      exclude: "UP",
      dayKey,
    });
    const keys = days.flatMap((g) => g.rows.map((r) => r.key));
    assert.deepEqual(keys, ["live-L1", "opens-Q", "due-D2"]);
    assert.equal(days.length, 2, "two calendar days");
    assert.ok(days.every((g) => g.rows.every((r) => dayKey(r.at) === g.key)));
  });
});

describe("Coming up: the relative time agrees with the day heading", () => {
  // Rows sit under a calendar-day heading (dayName) and carry a relative time (formatRelative).
  // Rounding 24-hour blocks with numeric: "auto" can call an event "tomorrow" while its heading
  // reads two days ahead. Times are in the app's zone (APP_TIME_ZONE, default Asia/Kolkata).
  const thursdayEvening = Date.parse("2026-12-03T21:06:00+05:30");
  it("does not call a Saturday morning event 'tomorrow' on Thursday evening", () => {
    const saturday = new Date("2026-12-05T09:00:00+05:30");
    assert.notEqual(dayName(saturday, thursdayEvening), "Tomorrow");
    assert.notEqual(formatRelative(saturday, thursdayEvening), "tomorrow", "heading says Sat, 5 Dec");
  });
  it("counts calendar days, not rounded 24-hour blocks", () => {
    const sunday = new Date("2026-12-06T08:00:00+05:30");
    assert.notEqual(formatRelative(sunday, thursdayEvening), "in 2 days", "Sunday is 3 calendar days after Thursday");
  });
});

describe("formatRelative: calendar days in the app's zone, always with a direction (dev 3, T3-B-4)", () => {
  const thursdayEvening = Date.parse("2026-12-03T21:06:00+05:30");
  const ist = (s: string) => new Date(`${s}+05:30`);
  it("names the calendar-day distance the day headings use", () => {
    assert.equal(formatRelative(ist("2026-12-05T09:00:00"), thursdayEvening), "in 2 days", "Saturday 9:00 from Thursday 21:06");
    assert.equal(formatRelative(ist("2026-12-06T08:00:00"), thursdayEvening), "in 3 days", "Sunday 8:00 from Thursday 21:06");
    assert.equal(formatRelative(ist("2026-12-04T23:30:00"), thursdayEvening), "tomorrow", "Friday 23:30 (more than 24 h ahead) is tomorrow");
    assert.equal(formatRelative(ist("2026-12-02T08:00:00"), thursdayEvening), "yesterday", "Wednesday 8:00 (more than 24 h ago) is yesterday");
  });
  it("keeps hours and minutes under a day, in both directions", () => {
    assert.equal(formatRelative(ist("2026-12-04T09:06:00"), thursdayEvening), "in 12 hours");
    assert.equal(formatRelative(ist("2026-12-03T20:36:00"), thursdayEvening), "30 minutes ago");
    assert.equal(formatRelative(ist("2026-12-03T21:06:20"), thursdayEvening), "in under a minute");
  });
  it("agrees with dayName for every hour of the next week", () => {
    for (let h = 24; h < 24 * 7; h++) {
      const when = new Date(thursdayEvening + h * 3_600_000);
      const heading = dayName(when, thursdayEvening);
      const rel = formatRelative(when, thursdayEvening);
      if (heading === "Tomorrow") assert.equal(rel, "tomorrow", `${when.toISOString()} under Tomorrow`);
      else assert.notEqual(rel, "tomorrow", `${when.toISOString()} under ${heading}`);
    }
  });
});

describe("display preferences (cookies, no migration)", () => {
  it("Vibrant is the default for everyone; only the listed values are accepted", () => {
    assert.equal(parseIntensity(undefined), "vibrant");
    assert.equal(parseIntensity("calm"), "calm");
    assert.equal(parseIntensity("vibrant"), "vibrant");
    assert.equal(parseIntensity("CALM"), "vibrant");
    assert.equal(parseIntensity('calm"><script>'), "vibrant");
  });
  it("dashboard tools are off unless the cookie says 1; Save-Data only for 'on'", () => {
    assert.equal(parseDashTools(undefined), false);
    assert.equal(parseDashTools("1"), true);
    assert.equal(parseDashTools("true"), false);
    assert.equal(parseSaveData("on"), true);
    assert.equal(parseSaveData(" On "), true);
    assert.equal(parseSaveData("off"), false);
    assert.equal(parseSaveData(null), false);
  });
  it("writes a path-wide, year-long, Lax cookie (Secure on HTTPS)", () => {
    assert.equal(prefCookie("eduwave_intensity", "calm", false), "eduwave_intensity=calm; Path=/; Max-Age=31536000; SameSite=Lax");
    assert.match(prefCookie("eduwave_intensity", "calm", true), /; Secure$/);
  });
});
