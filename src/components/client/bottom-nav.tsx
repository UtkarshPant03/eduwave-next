"use client";

import { BookOpen, CalendarDays, ClipboardCheck, House, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/ui";
import { NavIcon, type NavItem } from "./sidebar-nav";

// The four destinations a student uses most (DESIGN_PLAN.md §5.1); everything else is in More.
const TABS = [
  { href: "/student", label: "Home", icon: House, exact: true },
  { href: "/student/courses", label: "Courses", icon: BookOpen },
  { href: "/student/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/student/grades", label: "Grades", icon: ClipboardCheck },
] as const;

const isActive = (pathname: string | null, href: string, exact?: boolean) =>
  pathname != null && (pathname === href || (!exact && pathname.startsWith(`${href}/`)));

/**
 * Phone bottom tab bar for students, below 1024 px (the sidebar takes over from there).
 * 56 px targets with labels always visible. Active tab: a 3 px primary bar, a filled icon,
 * weight 700 and aria-current="page", with the tint pill only as reinforcement (§4.9).
 * "More" opens a bottom sheet (a native modal <dialog>: focus stays inside, Escape closes)
 * with the remaining pages, the theme and Sign out. Short viewports: the bar is static at
 * the end of the page (globals.css, §4.11).
 */
export function BottomNav({ more, extras }: { more: NavItem[]; extras: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const moreActive = more.some((m) => isActive(pathname, m.href));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    // Hidden by React <Activity> after navigation, or unmounted, while open: close it, or the
    // next page would be inert.
    return () => {
      if (d.open) d.close();
    };
  }, [open]);

  return (
    <>
      <nav aria-label="Main" className="ew-tabbar fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="mx-auto grid max-w-xl grid-cols-5 px-1">
          {TABS.map((t) => {
            const active = isActive(pathname, t.href, "exact" in t && t.exact);
            return (
              <li key={t.href}>
                <Link href={t.href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
                  {active && <span aria-hidden className="ew-active-bar absolute left-1/2 top-0 h-[3px] w-9 -translate-x-1/2 rounded-b-[3px] bg-primary" />}
                  <span aria-hidden className={cx("grid h-7 w-14 place-items-center rounded-full", active && "bg-primary-tint")}>
                    <t.icon className="size-[22px]" strokeWidth={active ? 2.4 : 2} fill={active ? "currentColor" : "none"} fillOpacity={active ? 0.2 : 0} />
                  </span>
                  {t.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className={cx(tabClass(moreActive), "w-full")}>
              {moreActive && <span aria-hidden className="ew-active-bar absolute left-1/2 top-0 h-[3px] w-9 -translate-x-1/2 rounded-b-[3px] bg-primary" />}
              <span aria-hidden className={cx("grid h-7 w-14 place-items-center rounded-full", moreActive && "bg-primary-tint")}>
                <Menu className="size-[22px]" strokeWidth={moreActive ? 2.4 : 2} />
              </span>
              More
            </button>
          </li>
        </ul>
      </nav>

      <dialog
        ref={ref}
        aria-label="More"
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === ref.current && setOpen(false)}
        className="mb-0 mt-auto w-full max-w-none rounded-t-sheet border border-b-0 border-border bg-surface p-0 text-foreground shadow-e3 backdrop:bg-black/40 sm:mx-auto sm:max-w-md lg:hidden"
      >
        <div className="flex items-center justify-between px-4 pb-1 pt-3">
          <h2 className="text-title font-semibold">More</h2>
          <button type="button" onClick={() => setOpen(false)} className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-2" aria-label="Close">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <ul className="grid gap-0.5 px-2 pb-2">
          {more.map((m) => {
            const active = isActive(pathname, m.href);
            return (
              <li key={m.href}>
                <Link
                  href={m.href}
                  onClick={() => setOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cx("flex min-h-12 items-center gap-3 rounded-control px-3 text-sm", active ? "bg-primary-tint font-bold text-primary-ink" : "hover:bg-surface-2")}
                >
                  <NavIcon icon={m.icon} className="size-5 text-muted" />
                  {m.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="grid gap-1 border-t border-border px-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2">{extras}</div>
      </dialog>
    </>
  );
}

const tabClass = (active: boolean) =>
  cx(
    "relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 pb-1.5 pt-2 text-center text-floor focus-visible:outline-offset-[-4px]",
    active ? "font-bold text-primary-ink" : "font-semibold text-muted hover:text-foreground",
  );
