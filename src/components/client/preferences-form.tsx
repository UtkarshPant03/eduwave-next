"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DASH_TOOLS_COOKIE, INTENSITY_COOKIE, prefCookie, type Intensity } from "@/lib/preferences";

/**
 * Display preferences (DESIGN_PLAN.md §7 Phase 5). They are written as cookies in the browser
 * and the page is re-rendered by the server, which reads them (lib/preferences.ts): no Server
 * Action and no database change. Native radios and a checkbox in a fieldset, so keyboards and
 * screen readers work as usual; the status line says what changed.
 */
export function PreferencesForm({ intensity, dashTools, showDashTools }: { intensity: Intensity; dashTools: boolean; showDashTools: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(intensity);
  const [tools, setTools] = useState(dashTools);
  const [status, setStatus] = useState("");
  const [, startRefresh] = useTransition();

  function save(name: string, v: string, message: string) {
    document.cookie = prefCookie(name, v, location.protocol === "https:");
    setStatus(message);
    startRefresh(() => router.refresh());
  }

  const option = (v: Intensity, label: string, hint: string) => (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border-input bg-surface px-3 py-2.5 has-[:checked]:border-2 has-[:checked]:border-primary has-[:checked]:bg-primary-tint has-[:checked]:px-[11px] has-[:checked]:py-[9px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:[outline-style:solid]">
      <input
        type="radio"
        name="intensity"
        value={v}
        checked={value === v}
        onChange={() => {
          setValue(v);
          save(INTENSITY_COOKIE, v, `Colour intensity set to ${label}.`);
        }}
        className="mt-0.5 size-5 shrink-0 accent-primary focus-visible:outline-none"
      />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </label>
  );

  return (
    <div className="grid gap-5">
      <fieldset className="grid gap-2.5">
        <legend className="mb-2 text-sm font-medium">Colour intensity</legend>
        {option("vibrant", "Vibrant", "Course headers in their colour with a pattern. The default.")}
        {option("calm", "Calm", "Plain course headers with a coloured top edge; no patterns or highlighter.")}
      </fieldset>
      {showDashTools && (
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={tools}
            onChange={(e) => {
              setTools(e.target.checked);
              save(DASH_TOOLS_COOKIE, e.target.checked ? "1" : "0", e.target.checked ? "The focus timer and tasks now show on your dashboard." : "The focus timer and tasks now show only on the Tools page.");
            }}
            className="mt-0.5 size-5 shrink-0 accent-primary"
          />
          <span>
            <span className="block font-medium">Show the focus timer and tasks on my dashboard</span>
            <span className="block text-xs text-muted">They are always on the Focus timer and tasks page.</span>
          </span>
        </label>
      )}
      <p role="status" className="min-h-5 text-xs text-muted">{status}</p>
      <p className="text-xs text-muted">Saved in this browser only. The light or dark theme is set with the theme button.</p>
    </div>
  );
}
