/**
 * Display preferences kept in cookies (DESIGN_PLAN.md §7 Phase 5, adapted to the owner's
 * decisions in §11): no database column, so no migration. They only change how pages look,
 * never what a user may see or do, so the server reads them without any permission check
 * and accepts only the listed values (anything else falls back to the default).
 *
 * - `eduwave_intensity`: "vibrant" (default for every role, §11) or "calm".
 * - `eduwave_dash_tools`: "1" shows the focus timer and task list on the student dashboard
 *   (they live on the Tools page by default, §5.1).
 *
 * The cookies are set in the browser (components/client/preferences-form.tsx) and read by the
 * signed-in layouts on the server, so the first paint already has the right look.
 */
export const INTENSITY_COOKIE = "eduwave_intensity";
export const DASH_TOOLS_COOKIE = "eduwave_dash_tools";
/** A year: the choice is a lasting preference, not a session setting. */
export const PREF_MAX_AGE = 60 * 60 * 24 * 365;

export const INTENSITIES = ["vibrant", "calm"] as const;
export type Intensity = (typeof INTENSITIES)[number];
export const DEFAULT_INTENSITY: Intensity = "vibrant";

export function parseIntensity(value: string | undefined | null): Intensity {
  return value === "calm" ? "calm" : DEFAULT_INTENSITY;
}

export function parseDashTools(value: string | undefined | null): boolean {
  return value === "1";
}

/** The `Save-Data` request header (Client Hints): "on" means the user asked for less data. */
export function parseSaveData(value: string | undefined | null): boolean {
  return (value ?? "").trim().toLowerCase() === "on";
}

/** The Set-Cookie string the browser writes (path-wide, a year, Lax; nothing secret in it). */
export function prefCookie(name: string, value: string, secure: boolean) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${PREF_MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
