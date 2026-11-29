/**
 * Styled primitives. Deliberately plain Tailwind (no component library) so students
 * can read every class. Server-safe: no hooks here (see components/client/* for those).
 */
import Link from "next/link";
import { AlertCircle, CheckCircle2, ChevronRight, Clock } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { courseKey } from "@/lib/course-keys";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "danger" | "ghost";
type Size = "sm" | "md" | "lg";

/**
 * Buttons (docs/DESIGN_SYSTEM.md). md is 44 px tall on touch screens and 40 px from the
 * sm breakpoint; lg is 48 px for the one main action on a phone screen. Every variant has a
 * border (transparent on primary) so Windows Contrast themes draw its edge. Focus uses the
 * global ring (globals.css).
 */
export const buttonClass = (variant: Variant = "primary", size: Size = "md") =>
  cx(
    // Labels may wrap on phones (at 320 px with text spacing or a longer translation a
    // one-line label would push the page sideways, WCAG 1.4.10); one line from `sm` up.
    "inline-flex items-center justify-center gap-2 rounded-lg border text-center font-medium transition-colors sm:whitespace-nowrap",
    "disabled:opacity-60 disabled:cursor-not-allowed",
    size === "md" && "min-h-11 px-4 py-2 text-sm sm:min-h-10",
    size === "sm" && "min-h-8 px-2.5 py-1.5 text-xs",
    size === "lg" && "min-h-12 px-5 py-2.5 text-base",
    variant === "primary" && "border-transparent bg-primary text-on-primary hover:bg-primary-hover",
    variant === "secondary" && "border-border-input bg-surface text-foreground hover:bg-surface-2",
    variant === "danger" && "border-border-input bg-surface text-danger hover:border-danger hover:bg-danger-tint hover:text-danger-ink",
    variant === "ghost" && "border-transparent text-muted hover:bg-surface-2 hover:text-foreground",
  );

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return <button className={cx(buttonClass(variant, size), className)} {...props} />;
}

// Full width by default; a caller's own width class (w-40, w-60, ...) wins instead of
// competing with w-full (cx() concatenates, it doesn't merge conflicting utilities).
const width = (className?: string) => (/(^|\s)w-/.test(className ?? "") ? "" : "w-full");

// --border-input is 3:1 against every surface (WCAG 1.4.11); fields never sit directly on a status tint.
const fieldClass =
  "rounded-lg border border-border-input bg-surface px-3 py-2 text-sm placeholder:text-muted transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cx(fieldClass, width(className), className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cx(fieldClass, width(className), "min-h-24", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cx(fieldClass, width(className), className)} {...props} />;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Card({
  title,
  action,
  children,
  className,
  description,
  icon,
}: {
  title?: ReactNode;
  action?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("rounded-xl border border-border bg-surface p-5 shadow-e1", className)}>
      {(title || action) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            {icon && <span aria-hidden className="mt-0.5 text-muted [&>svg]:size-4">{icon}</span>}
            <div>
              {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
              {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
            </div>
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Small tinted square holding an icon. */
export function IconChip({ children, tone = "accent", size = "md" }: { children: ReactNode; tone?: "accent" | "brand" | "success" | "warning" | "danger" | "neutral"; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center rounded-lg",
        size === "sm" && "size-7 [&>svg]:size-3.5",
        size === "md" && "size-9 [&>svg]:size-4",
        size === "lg" && "size-11 [&>svg]:size-5",
        tone === "accent" && "bg-primary-tint text-primary-ink",
        tone === "brand" && "bg-primary text-on-primary",
        tone === "success" && "bg-success-tint text-success-ink",
        tone === "warning" && "bg-warning-tint text-warning-ink",
        tone === "danger" && "bg-danger-tint text-danger-ink",
        tone === "neutral" && "bg-surface-2 text-muted",
      )}
    >
      {children}
    </span>
  );
}

export function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center gap-1 text-xs text-muted">
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="size-3 opacity-60" aria-hidden />}
          {it.href ? (
            <Link href={it.href} className="hover:text-foreground">{it.label}</Link>
          ) : (
            <span aria-current="page" className="text-foreground">{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
  eyebrow,
  breadcrumbs,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  eyebrow?: ReactNode;
  breadcrumbs?: { label: string; href?: string }[];
}) {
  return (
    <div className="mb-6">
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-sm text-muted">{eyebrow}</p>}
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function Empty({ children, icon, action }: { children: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border-strong px-4 py-8 text-center text-sm text-muted">
      {icon && <IconChip size="lg" tone="neutral">{icon}</IconChip>}
      <div>{children}</div>
      {action}
    </div>
  );
}

export function FormMessage({ state }: { state?: { error?: string; success?: string } }) {
  if (!state?.error && !state?.success) return null;
  return (
    <p role="status" aria-live="polite" className={cx("text-sm", state.error ? "text-danger" : "text-success")}>
      {state.error ?? state.success}
    </p>
  );
}

type Tone = "neutral" | "accent" | "success" | "danger" | "warning";
const STATUS_ICON = { success: CheckCircle2, warning: Clock, danger: AlertCircle } as const;

/**
 * Status pill (shape rule, DESIGN_PLAN.md §4.3): tint fill, ink text, a 1 px border in the
 * status colour, and an icon, so status never relies on colour alone and never looks like
 * a course chip (square). Success, warning and danger get a default icon; pass `icon` to
 * choose another, or `icon={false}` where the text alone is the status.
 */
export function Badge({ tone = "neutral", icon, children }: { tone?: Tone; icon?: ReactNode | false; children: ReactNode }) {
  const Default = tone in STATUS_ICON ? STATUS_ICON[tone as keyof typeof STATUS_ICON] : null;
  const glyph = icon === false ? null : (icon ?? (Default && <Default aria-hidden />));
  return (
    <span
      className={cx(
        // Wraps (no nowrap): long badge text must reflow at 320 px and with text spacing (WCAG 1.4.10, 1.4.12).
        "inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-start text-xs font-semibold leading-tight [&>svg]:size-3.5 [&>svg]:shrink-0",
        tone === "neutral" && "border-border-strong bg-surface-2 text-foreground",
        tone === "accent" && "border-primary bg-primary-tint text-primary-ink",
        tone === "success" && "border-success bg-success-tint text-success-ink",
        tone === "danger" && "border-danger bg-danger-tint text-danger-ink",
        tone === "warning" && "border-warning bg-warning-tint text-warning-ink",
      )}
    >
      {glyph}
      {children}
    </span>
  );
}

/**
 * Course identity: a square mono code chip in the course's solid colour (never a pill, so it
 * can't be mistaken for a status). `color` is the stored or display key. nowrap is fine:
 * the code is a short token.
 */
export function CourseChip({ code, color, className }: { code: string; color: string; className?: string }) {
  return (
    <span
      data-course={courseKey(color)}
      className={cx("inline-flex shrink-0 items-center whitespace-nowrap rounded-chip border border-transparent bg-course px-1.5 py-0.5 font-mono text-xs font-semibold leading-tight text-course-on", className)}
    >
      {code}
    </span>
  );
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border-strong text-xs text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-3 py-2.5 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border [&>tr:hover]:bg-surface-2/60 [&_td]:px-3">{children}</tbody>
      </table>
    </div>
  );
}

/**
 * Headline number with an icon. Not a chart: one value doesn't need axes. `tone` colours the
 * icon chip (warning when something needs attention, success for done, neutral for counts);
 * the label and value carry the meaning.
 */
export function StatTile({ label, value, hint, icon, tone = "accent" }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: "accent" | "success" | "warning" | "danger" | "neutral" }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-e1" data-tone={tone}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted">{label}</p>
        {icon && <IconChip size="sm" tone={tone}>{icon}</IconChip>}
      </div>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">{hint}</p>}
    </div>
  );
}

/**
 * Completion bar with a text value beside it (the bar is never the only signal). 8 px track
 * in --track; the fill is a scaleX transform (animatable without layout) in the primary or,
 * with `course`, in that course's solid colour. Both pass 3:1 against the track.
 */
export function Progress({ value, label, showValue = true, course }: { value: number; label: string; showValue?: boolean; course?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="flex items-center gap-2" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="ew-track h-2 min-w-10 flex-1 overflow-hidden rounded-full bg-track" data-course={course ? courseKey(course) : undefined}>
        <div
          className={cx("ew-fill h-full w-full origin-left rounded-full transition-transform duration-[320ms] ease-out", course ? "bg-course" : "bg-primary")}
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      {showValue && <span className="w-9 text-right text-xs tabular-nums text-muted">{Math.round(pct)}%</span>}
    </div>
  );
}

/** Circular progress with the value in the middle. */
export function ProgressRing({ value, size = 56, label }: { value: number; size?: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  const r = 15.5;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${Math.round(pct)}%`}>
      <svg viewBox="0 0 36 36" className="size-full -rotate-90" aria-hidden>
        <circle cx="18" cy="18" r={r} fill="none" stroke="var(--track)" strokeWidth="3.5" />
        <circle cx="18" cy="18" r={r} fill="none" stroke="var(--primary)" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[11px] font-semibold tabular-nums">{Math.round(pct)}%</span>
    </div>
  );
}

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
  // Neutral initials: identity comes from the name next to it, not from colour.
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center rounded-full border border-border-strong bg-surface-2 font-semibold text-foreground",
        size === "sm" && "size-7 text-[11px]",
        size === "md" && "size-9 text-xs",
        size === "lg" && "size-14 text-lg",
      )}
    >
      {initials}
    </span>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-4 w-32 rounded" />
      <div className="skeleton h-8 w-72 rounded-lg" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24 rounded-xl" />)}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="skeleton h-64 rounded-xl lg:col-span-2" />
        <div className="skeleton h-64 rounded-xl" />
      </div>
    </div>
  );
}

export const PAGE_SIZE = 50;

/** Reads a 1-based ?page= value safely. */
export function pageParam(v: unknown) {
  const n = Number(typeof v === "string" ? v : 1);
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}

/**
 * Previous / next pagination as plain links (no JavaScript needed; the page lives in the URL).
 * `params` are the other query parameters to keep (filters).
 */
export function Pager({ path, page, total, params = {} }: { path: string; page: number; total: number; params?: Record<string, string | undefined> }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])));
    if (p > 1) q.set("page", String(p));
    const qs = q.toString();
    return qs ? `${path}?${qs}` : path;
  };
  const first = (page - 1) * PAGE_SIZE + 1;
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted">
        {first}–{Math.min(page * PAGE_SIZE, total)} of {total}
      </p>
      <div className="flex gap-2">
        {page > 1 ? <Link href={href(page - 1)} className={buttonClass("secondary", "sm")} rel="prev">Previous</Link> : <span className={cx(buttonClass("secondary", "sm"), "opacity-50")} aria-disabled="true">Previous</span>}
        <span className="self-center text-muted">Page {page} of {pages}</span>
        {page < pages ? <Link href={href(page + 1)} className={buttonClass("secondary", "sm")} rel="next">Next</Link> : <span className={cx(buttonClass("secondary", "sm"), "opacity-50")} aria-disabled="true">Next</span>}
      </div>
    </nav>
  );
}
