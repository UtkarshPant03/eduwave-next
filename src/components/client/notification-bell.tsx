"use client";

import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { markAllNotificationsRead, markNotificationRead } from "@/app/actions/notifications";

type Item = { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string };

const POLL_MS = 30_000;

/**
 * Polls a cheap summary (unread count + newest id) every 30 s while the tab is visible, and
 * downloads the list only when that summary changed or the panel is opened. Polling is
 * simple and works on any host; WebSockets/SSE are the upgrade path.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ unread: number; items: Item[] }>({ unread: 0, items: [] });
  const seen = useRef<Set<string> | null>(null);
  // What the last full load saw, compared against each cheap poll.
  const latestRef = useRef<{ unread: number; latest: string | null }>({ unread: -1, latest: null });
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const next: { unread: number; items: Item[] } = await res.json();
      // Toast only for notifications that arrived after the first load.
      if (seen.current) {
        for (const n of next.items) if (!seen.current.has(n.id) && !n.readAt) toast(n.title, { description: n.body ?? undefined });
      }
      seen.current = new Set(next.items.map((n) => n.id));
      latestRef.current = { unread: next.unread, latest: next.items[0]?.id ?? null };
      setData(next);
    } catch {}
  }, []);

  // Full list only if something changed since the last load.
  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications?summary=1", { cache: "no-store" });
      if (!res.ok) return;
      const s: { unread: number; latest: string | null } = await res.json();
      const current = latestRef.current;
      if (s.latest !== current.latest || s.unread !== current.unread) await load();
    } catch {}
  }, [load]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch from an external API
    load();
    const id = setInterval(() => document.visibilityState === "visible" && poll(), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, poll]);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !panelRef.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // What the badge shows; capped so it fits the icon.
  const badge = data.unread > 9 ? "9+" : data.unread > 0 ? String(data.unread) : "";

  async function readAll() {
    setData((d) => ({ unread: 0, items: d.items.map((i) => ({ ...i, readAt: i.readAt ?? new Date().toISOString() })) }));
    await markAllNotificationsRead();
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={() => {
          if (!open) load(); // fresh list whenever the panel opens
          setOpen((o) => !o);
        }}
        className="relative grid size-9 place-items-center rounded-control text-muted hover:bg-surface-2 hover:text-foreground"
        // The name contains the badge's visible text ("9+" too), so speech-input users can say
        // what they see (WCAG 2.5.3); the open panel's header gives the exact count.
        aria-label={`Notifications${badge ? `, ${badge} unread` : ""}`}
        aria-expanded={open}
      >
        <Bell className="size-4" />
        {data.unread > 0 && (
          // Count badge in the primary, not red: red is kept for overdue and incorrect (DESIGN_PLAN.md §5.10).
          <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full border border-transparent bg-primary px-1 text-floor font-bold leading-none text-on-primary animate-pop">
            {badge}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] animate-pop rounded-card border border-border bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-sm font-semibold">
              Notifications{data.unread > 0 && <span className="font-normal text-muted"> · {data.unread} unread</span>}
            </p>
            {data.unread > 0 && (
              <button onClick={readAll} className="flex items-center gap-1 text-xs text-accent hover:underline">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {data.items.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">You&apos;re all caught up.</li>}
            {data.items.map((n) => {
              const markRead = () => {
                setOpen(false);
                if (!n.readAt) {
                  setData((d) => ({ unread: Math.max(0, d.unread - 1), items: d.items.map((i) => (i.id === n.id ? { ...i, readAt: "now" } : i)) }));
                  markNotificationRead(n.id);
                }
              };
              const content = (
                <>
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-accent"}`} aria-hidden />
                  <span className="min-w-0">
                    <span className={`block text-sm ${n.readAt ? "text-muted" : "font-medium"}`}>{n.title}</span>
                    {n.body && <span className="block truncate text-xs text-muted">{n.body}</span>}
                    <span className="block text-xs text-muted">{new Date(n.createdAt).toLocaleString()}</span>
                  </span>
                </>
              );
              const rowClass = "flex w-full gap-3 px-4 py-3 text-left hover:bg-surface-2";
              return (
                <li key={n.id} className="border-b border-border last:border-0">
                  {/* No link: a plain button that marks it read (never a dead href="#"). */}
                  {n.link ? (
                    <Link href={n.link} onClick={markRead} className={rowClass}>{content}</Link>
                  ) : (
                    <button type="button" onClick={markRead} className={rowClass}>{content}</button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
