/**
 * Server side of live classes on a configured Jitsi (5.0): the active configuration, the
 * links pages show, and the tokenised meeting URL made at click time.
 */
import "server-only";
import { serverEnv } from "@/lib/env";
import { jitsiLink, joinWindowOpen } from "@/lib/live";
import { type JitsiConfig, jitsiConfigFrom } from "./config";
import { jitsiToken, tokenJoinUrl } from "./token";

let warned = false;

/** The token setup, or null when not (completely) configured: public links, no capture. */
export function jitsiConfig(): JitsiConfig | null {
  const env = serverEnv();
  const config = jitsiConfigFrom(env);
  // Production refuses to start half-configured (src/lib/env.ts); development says so once.
  if (!config && !warned && (env.JITSI_APP_ID || env.JITSI_APP_SECRET || env.JITSI_EVENTS_SECRET)) {
    warned = true;
    console.warn("Jitsi token settings are incomplete or invalid: using public links without tokens or attendance capture.");
  }
  return config;
}

/** Is live-class attendance captured on this installation? */
export const attendanceCaptureEnabled = () => jitsiConfig() !== null;

type LiveRow = { id: string; room: string; startsAt: Date; durationMinutes: number };

/**
 * Join links for a course page, keyed by live-class id, only for classes whose joining
 * window is open. Configured: eduWave's own join route (the token is made on click, never
 * embedded in a page). Not configured: the public link, exactly as before 5.0.
 * `canJoin` is false for viewers who get no token (admins: they aren't course members).
 */
export function liveLinksFor(lives: LiveRow[], userName: string, now: number, canJoin = true): Record<string, string> {
  const configured = jitsiConfig() !== null;
  const out: Record<string, string> = {};
  for (const l of lives) {
    if (configured) {
      if (canJoin && joinWindowOpen(l, now)) out[l.id] = `/live/${l.id}/join`;
    } else {
      const link = jitsiLink(l, userName, now);
      if (link) out[l.id] = link;
    }
  }
  return out;
}

/**
 * Where a member joining now is sent: a tokenised URL (configured) or the public link.
 * Null outside the joining window. The CALLER has checked that the user is an enrolled
 * student or course staff (moderator = course staff).
 */
export function joinTarget(live: LiveRow, user: { id: string; name: string }, moderator: boolean, now: number): string | null {
  if (!joinWindowOpen(live, now)) return null;
  const config = jitsiConfig();
  if (!config) return jitsiLink(live, user.name, now);
  const token = jitsiToken({ settings: config, room: live.room, user, moderator, startsAt: live.startsAt, durationMinutes: live.durationMinutes, now });
  return tokenJoinUrl(config.domain, live.room, token);
}
