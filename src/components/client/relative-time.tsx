"use client";

import { useEffect, useState } from "react";
import { formatRelative } from "@/lib/format";

/**
 * "in 2 days", kept current once a minute as plain text: no countdown animation and no live
 * region (DESIGN_PLAN.md §5.3, WCAG 2.2.2). Starts from the server's clock, corrected for the
 * device's clock skew, so the first paint matches the server render.
 */
export function RelativeTime({ at, serverNow }: { at: number; serverNow: number }) {
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + skew), 60_000);
    return () => clearInterval(id);
  }, [skew]);
  return <>{formatRelative(new Date(at), now)}</>;
}
