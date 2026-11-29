/**
 * Whiteboard relay tokens (5.1): short-lived JWTs (HS256) that the app signs for ONE board and ONE
 * user, and that the relay (scripts/whiteboard-relay.ts) requires on every connection.
 *
 * Claims:
 * - iss = "eduwave", aud = "eduwave-whiteboard" (a token made for anything else is refused)
 * - sub = the eduWave user id, board = the board id (the socket is bound to this one board)
 * - edit = may this user draw (send scene updates)? false = view only: the relay drops their updates
 * - name = the display name shown to the others on the board (the relay stamps it on cursors, so a
 *   client can't pretend to be someone else)
 * - iat, nbf (a little in the past, for clock differences between the app and the relay), exp
 *
 * The token lives TOKEN_TTL_S seconds; the client asks for a new one before it runs out and the
 * relay disconnects a socket whose token expired without a refresh. That is how a changed
 * permission (a board made view-only, a student unenrolled) reaches a connected client.
 *
 * Pure (no environment, no database, no Next.js): used by the app, the relay process and the unit
 * tests (tests/unit/whiteboard.test.ts, which also verifies tokens independently with `jose`).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { signHs256 } from "../jitsi/token";

export const RELAY_ISSUER = "eduwave";
export const RELAY_AUDIENCE = "eduwave-whiteboard";
/** Lifetime of one token. */
export const TOKEN_TTL_S = 5 * 60;
/** The client asks for a fresh token this often (well before TOKEN_TTL_S). */
export const TOKEN_REFRESH_MS = 3.5 * 60_000;
/** nbf is set this far in the past; the relay also accepts this much clock difference on nbf/iat. */
export const CLOCK_SKEW_S = 30;
/** A token claiming a longer life than this is refused even with a valid signature. */
const MAX_TTL_S = 15 * 60;

export type RelayClaims = {
  iss: typeof RELAY_ISSUER;
  aud: typeof RELAY_AUDIENCE;
  sub: string;
  board: string;
  edit: boolean;
  name: string;
  iat: number;
  nbf: number;
  exp: number;
};

export function relayClaims(r: { userId: string; userName: string; boardId: string; edit: boolean; now: number }): RelayClaims {
  const iat = Math.floor(r.now / 1000);
  return {
    iss: RELAY_ISSUER,
    aud: RELAY_AUDIENCE,
    sub: r.userId,
    board: r.boardId,
    edit: r.edit,
    // Display names are capped: the relay forwards this to everyone on the board.
    name: r.userName.slice(0, 80),
    iat,
    nbf: iat - CLOCK_SKEW_S,
    exp: iat + TOKEN_TTL_S,
  };
}

export function signRelayToken(claims: RelayClaims, secret: string): string {
  return signHs256(claims, secret);
}

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const claimsSchema = z.object({
  iss: z.literal(RELAY_ISSUER),
  aud: z.literal(RELAY_AUDIENCE),
  sub: uuid,
  board: uuid,
  edit: z.boolean(),
  name: z.string().max(80),
  iat: z.number().int(),
  nbf: z.number().int(),
  exp: z.number().int(),
});

export type VerifyResult = { ok: true; claims: RelayClaims } | { ok: false; reason: "malformed" | "signature" | "claims" | "expired" | "not-yet-valid" };

/**
 * Checks a token: structure, algorithm (HS256 only: "none" and anything else are refused),
 * signature (constant-time), issuer, audience, claim types and the time window.
 */
export function verifyRelayToken(token: unknown, secret: string, now: number): VerifyResult {
  if (typeof token !== "string" || token.length > 4096) return { ok: false, reason: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return { ok: false, reason: "malformed" };
  const [head, body, sig] = parts;
  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(Buffer.from(head, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!header || typeof header !== "object" || (header as { alg?: unknown }).alg !== "HS256") return { ok: false, reason: "malformed" };
  const expected = createHmac("sha256", secret).update(`${head}.${body}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "signature" };
  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) return { ok: false, reason: "claims" };
  const c = claims.data;
  const nowS = Math.floor(now / 1000);
  if (c.exp - c.iat > MAX_TTL_S || c.exp <= c.iat) return { ok: false, reason: "claims" };
  if (nowS >= c.exp) return { ok: false, reason: "expired" };
  if (nowS + CLOCK_SKEW_S < c.nbf || nowS + CLOCK_SKEW_S < c.iat) return { ok: false, reason: "not-yet-valid" };
  return { ok: true, claims: c as RelayClaims };
}
