/**
 * App side of the whiteboard relay (5.1): is live collaboration configured, and the relay token
 * for one user on one board. The caller has decided what the user may do (permissions.ts).
 */
import "server-only";
import { serverEnv, whiteboardProblems } from "@/lib/env";
import { relayClaims, signRelayToken } from "./token";

export type RelaySettings = { url: string; secret: string };

let warned = false;

/** The relay settings, or null: not configured (or only partly), so boards work as before. */
export function relaySettings(): RelaySettings | null {
  const env = serverEnv();
  if (!env.WHITEBOARD_RELAY_URL || !env.WHITEBOARD_RELAY_SECRET || whiteboardProblems(env).length > 0) {
    // Production refuses to start half-configured (src/lib/env.ts); development says so once.
    if (!warned && (env.WHITEBOARD_RELAY_URL || env.WHITEBOARD_RELAY_SECRET)) {
      warned = true;
      console.warn("Whiteboard relay settings are incomplete or invalid: live collaboration is off.");
    }
    return null;
  }
  return { url: env.WHITEBOARD_RELAY_URL, secret: env.WHITEBOARD_RELAY_SECRET };
}

export const collaborationEnabled = () => relaySettings() !== null;

export function relayToken(settings: RelaySettings, r: { userId: string; userName: string; boardId: string; edit: boolean }): string {
  return signRelayToken(relayClaims({ ...r, now: Date.now() }), settings.secret);
}
