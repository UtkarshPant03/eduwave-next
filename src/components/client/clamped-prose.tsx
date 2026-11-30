"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/**
 * Long reading text (assignment instructions) collapsed to about 12 lines behind "Show all"
 * (DESIGN_PLAN.md §5.4). `long` is decided on the server, so the first paint already has its
 * final height (no layout shift). Moving keyboard focus into the hidden part opens it, so a
 * link there is never focused out of sight (WCAG 2.4.7, 2.4.11).
 */
export function ClampedProse({ long, children }: { long: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!long) return <>{children}</>;
  return (
    <div>
      <div
        id={id}
        onFocus={() => setOpen(true)}
        // 12 lines of 1.6 line height at the reading size; a fade marks the cut.
        className={open ? undefined : "relative max-h-[19.2rem] overflow-hidden after:absolute after:inset-x-0 after:bottom-0 after:h-12 after:bg-linear-to-t after:from-surface after:content-['']"}
      >
        {children}
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0"
      >
        {open ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
        {open ? "Show less" : "Show all"}
      </button>
    </div>
  );
}
