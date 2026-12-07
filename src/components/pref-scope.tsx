import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";
import { INTENSITY_COOKIE, parseIntensity, parseSaveData } from "@/lib/preferences";

/**
 * Wraps a signed-in page in its display preferences, rendered on the server so there is no
 * flash: `data-intensity` from the intensity cookie (Vibrant unless the user chose Calm) and
 * `data-save-data` from the Save-Data request header. `display: contents`, so the wrapper
 * adds no box. It sits inside the layout's Suspense boundary (cookies and headers are
 * request data), so the static shell still prerenders.
 */
export async function PrefScope({ children }: { children: ReactNode }) {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  const intensity = parseIntensity(jar.get(INTENSITY_COOKIE)?.value);
  const saveData = parseSaveData(h.get("save-data"));
  return (
    <div data-intensity={intensity} data-save-data={saveData ? "on" : undefined} className="contents">
      {children}
    </div>
  );
}
