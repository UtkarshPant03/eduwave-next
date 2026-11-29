import Link from "next/link";
import { cx } from "./ui";

/** Logo mark: the wave in the on-primary colour on a solid primary tile (no gradients, so it renders identically everywhere). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-on-primary", className)} aria-hidden>
      <svg viewBox="0 0 32 32" className="size-full">
        <path d="M6 18c3-5 6-5 9 0s6 5 11-2" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M6 23c3-3 6-3 9 0s6 3 11-1" fill="none" stroke="currentColor" strokeOpacity=".55" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/**
 * `compact`: below 400 px only the mark shows (the wordmark stays as the link's accessible
 * name), so the phone app bar fits on one row at 320-360 px.
 */
export function Logo({ href = "/", subtitle, compact }: { href?: string; subtitle?: string; compact?: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-2.5">
      <LogoMark />
      <span className={cx("leading-tight", compact && "sr-only min-[400px]:not-sr-only")}>
        <span className="block text-base font-semibold tracking-tight">eduWave</span>
        {subtitle && <span className="block text-xs text-muted">{subtitle}</span>}
      </span>
    </Link>
  );
}
