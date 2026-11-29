/**
 * "Continue where you left off" (DESIGN_PLAN.md §5.1, §5.2): the first incomplete item a
 * student can still act on, in the first section ("week") that has one. Pure and
 * client-safe, so the dashboard, the course cards and the course page agree, and
 * tests/unit/design.test.ts can check it.
 *
 * An item counts as actionable when it is not done and:
 * - a material: always (it can be read and ticked at any time);
 * - a live class: until two hours after it starts (the outline's "Ended" rule);
 * - an assignment: while its late window is open (dueAt + lateDays, as assignmentWindow());
 * - a quiz: until its deadline (one that opens later is still the next thing to prepare).
 * Missed work (closed windows, past deadlines) is left to the Grades tab, so it never pins
 * "Continue" to an old week.
 */
import type { OutlineItem, OutlineSection } from "@/lib/data/courses";

export type NextTarget = {
  item: OutlineItem;
  sectionId: string | null;
  sectionTitle: string;
};

const LIVE_ENDS_AFTER = 120 * 60_000;

export function actionable(item: OutlineItem, now: number) {
  if (item.done) return false;
  const t = item.date?.getTime();
  switch (item.kind) {
    case "resource":
      return true;
    case "live":
      return t == null || now <= t + LIVE_ENDS_AFTER;
    case "assignment": {
      const end = (item.closesAt ?? item.date)?.getTime();
      return end == null || now <= end;
    }
    case "quiz":
      return t == null || now <= t;
  }
}

export function nextItem(sections: readonly OutlineSection[], now: number): NextTarget | null {
  for (const s of sections) {
    const item = s.items.find((i) => actionable(i, now));
    if (item) return { item, sectionId: s.id, sectionTitle: s.title };
  }
  return null;
}

/** Visible label for a section in Continue buttons: "Week 4" from "Week 4 · Trees and BSTs". */
export function shortSectionTitle(title: string) {
  const head = title.split(/\s*[·:|]\s+|\s+[–-]\s+/)[0]?.trim();
  return head && head.length <= 24 ? head : title;
}
