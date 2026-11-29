/**
 * Which live-class mode is active (5.0, decision D5 open: no university Jitsi server yet).
 *
 * - Not configured (default): public meet.jit.si links (or JITSI_DOMAIN without tokens),
 *   exactly as before 5.0. No tokens, no attendance capture.
 * - Configured (JITSI_DOMAIN + JITSI_APP_ID + JITSI_APP_SECRET + JITSI_EVENTS_SECRET): the
 *   join link is made by the server at click time with a signed token, and the Jitsi server's
 *   event_sync plugin reports who joined and left.
 *
 * Pure: takes the parsed environment, so it is unit-tested without process.env.
 */
import { type JitsiEnv, jitsiProblems } from "@/lib/env";

export type JitsiConfig = {
  domain: string;
  appId: string;
  appSecret: string;
  eventsSecret: string;
  audience: string;
  staffLobbyBypass: boolean;
};

/** Default token audience (aud), as in the lib-jitsi-meet token documentation's example. */
export const DEFAULT_AUDIENCE = "jitsi";

/** The complete token setup, or null (not configured, or only partly: see jitsiProblems). */
export function jitsiConfigFrom(env: JitsiEnv): JitsiConfig | null {
  if (!env.JITSI_DOMAIN || !env.JITSI_APP_ID || !env.JITSI_APP_SECRET || !env.JITSI_EVENTS_SECRET) return null;
  if (jitsiProblems(env).length > 0) return null;
  return {
    domain: env.JITSI_DOMAIN.toLowerCase(),
    appId: env.JITSI_APP_ID,
    appSecret: env.JITSI_APP_SECRET,
    eventsSecret: env.JITSI_EVENTS_SECRET,
    audience: env.JITSI_AUDIENCE ?? DEFAULT_AUDIENCE,
    staffLobbyBypass: env.JITSI_STAFF_LOBBY_BYPASS === "true",
  };
}
