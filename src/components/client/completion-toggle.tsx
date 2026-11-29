"use client";

import { useOptimistic, useTransition } from "react";
import { setCompletion } from "@/app/actions/student";

/**
 * "Mark as done" checkbox with an optimistic tick (DESIGN_PLAN.md §5.9, moment 1). A 24 px
 * box inside a 44 px hit area; when ticked it fills with the course colour (from the
 * nearest `data-course`, else the primary) and the check draws in 160 ms (ends at once
 * under reduced motion). The week's "1 of 2" count updates when the server action's
 * refresh() arrives. No sun chip and no celebration for ticking a material.
 */
export function CompletionToggle({ courseId, itemId, done }: { courseId: string; itemId: string; done: boolean }) {
  const [optimistic, setOptimistic] = useOptimistic(done);
  const [, start] = useTransition();
  return (
    <button
      onClick={() =>
        start(async () => {
          setOptimistic(!optimistic);
          await setCompletion(courseId, itemId, !optimistic);
        })
      }
      role="checkbox"
      aria-checked={optimistic}
      aria-label={optimistic ? "Mark as not done" : "Mark as done"}
      title={optimistic ? "Done" : "Mark as done"}
      className="group/tick grid size-11 shrink-0 place-items-center rounded-control"
    >
      <span
        aria-hidden
        className={`grid size-6 place-items-center rounded-[7px] border-2 transition-colors duration-100 ${
          optimistic
            ? "border-transparent bg-[var(--c-solid,var(--primary))] text-[var(--c-on,var(--on-primary))]"
            : "border-border-input bg-surface group-hover/tick:border-foreground"
        }`}
      >
        {optimistic && (
          <svg viewBox="0 0 16 16" className="ew-check-draw size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
          </svg>
        )}
      </span>
    </button>
  );
}
