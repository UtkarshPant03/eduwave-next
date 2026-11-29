"use client";

import { useEffect, useState, type ReactNode } from "react";
import { scrollBehavior } from "@/lib/motion";

/**
 * Tabs whose panels are rendered on the server and passed in. Switching tabs is
 * instant (no request); the active tab is mirrored in the URL hash so links and
 * reloads keep it. Implements the WAI-ARIA tabs pattern (arrow keys move between tabs).
 */
export function Tabs({ tabs }: { tabs: { id: string; label: ReactNode; content: ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0]?.id);

  // Tab ids as a stable string: `tabs` itself is a new array on every server refresh,
  // and re-reading the hash then would yank the user to another tab after an action.
  const ids = tabs.map((t) => t.id).join(",");
  useEffect(() => {
    const valid = ids.split(",");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return;
      if (valid.includes(id)) return setActive(id);
      // A link to something inside a panel (Continue: #item-<id>): open that tab and the
      // item's <details>, then scroll to it, focus it and outline it briefly (§5.9).
      const el = document.getElementById(id);
      const tab = el?.closest('[role="tabpanel"]')?.id.replace(/^panel-/, "");
      if (!el || !tab || !valid.includes(tab)) return;
      setActive(tab);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const details = el.closest("details");
        if (details) details.open = true;
        el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        el.focus({ preventScroll: true });
        el.classList.add("ew-flash");
        timer = setTimeout(() => el.classList.remove("ew-flash"), 1600);
      }, 50);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", fromHash);
    };
  }, [ids]);

  function select(id: string) {
    setActive(id);
    history.replaceState(null, "", `#${id}`);
  }

  // Below 640 px the tabs are a segmented control that wraps into rows, so every tab stays
  // visible at 320-360 px (no sideways scrolling to find "Grades"); from `sm` up they are
  // underline tabs. The ARIA tabs pattern and the full labels are the same at every width.
  return (
    <div>
      <div
        role="tablist"
        className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-1 rounded-card border border-border-strong bg-surface-2 p-1 sm:flex sm:gap-1 sm:overflow-x-auto sm:rounded-none sm:border-x-0 sm:border-t-0 sm:border-b sm:border-border sm:bg-transparent sm:p-0"
      >
        {tabs.map((t, i) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={active === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={active === t.id ? 0 : -1}
            onClick={() => select(t.id)}
            onKeyDown={(e) => {
              const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!dir) return;
              const next = tabs[(i + dir + tabs.length) % tabs.length];
              select(next.id);
              document.getElementById(`tab-${next.id}`)?.focus();
            }}
            // Inset focus ring: the tab list scrolls sideways on wide screens, which clips anything drawn outside a tab.
            // Active: surface fill + primary border + weight 700 (phone); 3 px primary underline + weight 700 (sm and up).
            className={`flex min-h-11 flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 rounded-control border px-2 py-1.5 text-center text-[0.8125rem] leading-tight transition focus-visible:outline-offset-[-4px] sm:-mb-px sm:min-h-0 sm:flex-nowrap sm:gap-2 sm:whitespace-nowrap sm:rounded-none sm:border-x-0 sm:border-t-0 sm:border-b-[3px] sm:px-3 sm:py-2 sm:text-sm ${
              active === t.id
                ? "border-primary bg-surface font-bold text-foreground shadow-e1 sm:border-primary sm:bg-transparent sm:shadow-none"
                : "border-transparent text-muted hover:text-foreground sm:border-transparent"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={active !== t.id}>
          {t.content}
        </div>
      ))}
    </div>
  );
}
