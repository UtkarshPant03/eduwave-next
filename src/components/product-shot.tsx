import { cx } from "./ui";

/** Screenshot size on disk (both themes): 1120 x 700, WebP, each under 60 KB (DESIGN_PLAN.md §4.7). */
const W = 1120;
const H = 700;

/**
 * A real, theme-matched screenshot of the student dashboard (sample data from the seed, no
 * real person). Both images are in the page and the theme CSS shows one (.ew-light-only /
 * .ew-dark-only); `loading="lazy"` plus `display: none` means the hidden one, and both on
 * phones where the frame is hidden, are never downloaded. Under Save-Data the frame is not
 * shown at all (.ew-media). Width and height are set, so nothing shifts when it loads.
 */
export function ProductShot({ className }: { className?: string }) {
  const alt = "The eduWave student dashboard: Up next, Coming up and course cards (sample data)";
  return (
    <figure className={cx("ew-media overflow-clip rounded-card border border-border-strong bg-surface shadow-e2 [overflow-clip-margin:4px]", className)}>
      {/* Plain <img>: the files are pre-sized WebP under 60 KB, and the theme pair relies on
          display: none plus lazy loading; the image optimizer would add a request route. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/screenshots/dashboard-light.webp" alt={alt} width={W} height={H} loading="lazy" decoding="async" className="ew-light-only h-auto w-full" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/screenshots/dashboard-dark.webp" alt={alt} width={W} height={H} loading="lazy" decoding="async" className="ew-dark-only h-auto w-full" />
    </figure>
  );
}

/** The university lockup's viewBox is 258.7 x 79.1; drawn 160 px wide (the minimum is 140 px). */
const LOGO_W = 160;
const LOGO_H = 49;

/**
 * The university's logo beside eduWave (DESIGN_PLAN.md §5.7 and §11; p3-team/design/brand/
 * SOURCE.md). Sign-in and landing only, never the app bar or the favicon. Static files under
 * public/brand/ in <img> (never inlined SVG), unaltered: the light theme shows geu-logo.svg and
 * the dark theme the approved white-wordmark variant, picked by the theme CSS (.ew-light-only /
 * .ew-dark-only), because the theme can come from data-theme, not only the OS setting. Both
 * have width and height (no layout shift); `loading="lazy"` with display: none keeps the
 * hidden one from downloading. The clear space around the mark is the padding.
 * `alt=""` only where a visible heading beside it already names the university.
 */
export function UniversityLogo({ className, decorative = false }: { className?: string; decorative?: boolean }) {
  const alt = decorative ? "" : "Graphic Era (Deemed to be University), Dehradun";
  return (
    <span className={cx("inline-block shrink-0 py-1.5 pr-3", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/geu-logo.svg" alt={alt} width={LOGO_W} height={LOGO_H} loading="lazy" decoding="async" className="ew-light-only block h-auto w-[10rem] max-w-none" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/geu-logo-dark.svg" alt={alt} width={LOGO_W} height={LOGO_H} loading="lazy" decoding="async" className="ew-dark-only h-auto w-[10rem] max-w-none" />
    </span>
  );
}
