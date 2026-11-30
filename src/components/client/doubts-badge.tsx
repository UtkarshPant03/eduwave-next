"use client";

import { useSyncExternalStore } from "react";

/**
 * Unread doubts (5.2) for the navigation badge. One shared poll for every place the badge is
 * shown (desktop sidebar, phone menu): every 60 s while the tab is visible, and again when the
 * tab becomes visible. The endpoint returns a count only.
 */
const POLL_MS = 60_000;
let count = 0;
let started = false;
const listeners = new Set<() => void>();

async function load() {
  try {
    const res = await fetch("/api/doubts/unread", { cache: "no-store" });
    if (!res.ok) return;
    const { unread } = (await res.json()) as { unread: number };
    if (typeof unread === "number" && unread !== count) {
      count = unread;
      listeners.forEach((l) => l());
    }
  } catch {}
}

function start() {
  if (started) return;
  started = true;
  load();
  setInterval(() => document.visibilityState === "visible" && load(), POLL_MS);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && load());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  start();
  return () => listeners.delete(listener);
}

export function DoubtsNavBadge() {
  const n = useSyncExternalStore(subscribe, () => count, () => 0);
  if (n <= 0) return null;
  return (
    <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-accent-foreground tabular-nums">
      {n > 99 ? "99+" : n}
      <span className="sr-only"> unread</span>
    </span>
  );
}
