/**
 * Jitsi join tokens (JWT, HS256), made by the server at click time (5.0).
 *
 * Claims follow the lib-jitsi-meet token documentation and the Prosody verifier code
 * (see docs/DEPLOYMENT.md "Self-hosted Jitsi" for the sources):
 * - iss = the application id (Prosody `app_id`, accepted via `asap_accepted_issuers`)
 * - aud = the audience (Prosody `asap_accepted_audiences`); a single string, never an array
 *   (the verifier compares with ==; ASSUMPTION inferred from the code, not tested)
 * - sub = the Jitsi base domain, lower case, and room = the one room name, lower case: together
 *   they restrict the token to that room (the verifier lower-cases room names)
 * - exp = scheduled end of the class plus a short grace. The verifier checks exp only when
 *   present and allows NO clock difference, so we always send it.
 * - nbf = a minute in the past (no clock-skew allowance exists, per the research), iat = now.
 * - context.user = { id: eduWave user id, name, affiliation }. Every field is a string, as the
 *   token documentation requires. Course staff get affiliation "owner", which both the official
 *   mod_token_affiliation and the contrib token_affiliation_legacy turn into moderator rights;
 *   students get "member".
 * - lobby_bypass: true (a BOOLEAN) only for staff and only with JITSI_STAFF_LOBBY_BYPASS=true,
 *   for the contrib token_lobby_bypass module. ASSUMPTION (unconfirmed): the token docs say
 *   context.user fields must be strings, while that plugin checks `== true`; whether a boolean
 *   breaks other modules on a given Jitsi version is not known, so it is off by default.
 *
 * Not confirmed (docs/DEPLOYMENT.md): what happens to a meeting already running when exp
 * passes; whether any clock-skew leeway exists anywhere.
 *
 * Signed with node:crypto here and verified independently with the `jose` library in
 * tests/unit/live.test.ts. Pure: no environment, no database.
 */
import { createHmac } from "node:crypto";

/** Tokens stay valid this long after the scheduled end (a class that overruns a little). */
export const TOKEN_GRACE_MS = 15 * 60_000;
/** nbf is set this far in the past, because the verifier allows no clock difference. */
export const TOKEN_NBF_SKEW_S = 60;

export type TokenSettings = { appId: string; appSecret: string; audience: string; domain: string; staffLobbyBypass: boolean };

export type JitsiClaims = {
  iss: string;
  aud: string;
  sub: string;
  room: string;
  iat: number;
  nbf: number;
  exp: number;
  context: { user: { id: string; name: string; affiliation: "owner" | "member"; lobby_bypass?: true } };
};

export type TokenRequest = {
  settings: TokenSettings;
  room: string;
  user: { id: string; name: string };
  /** Course staff: moderators in the meeting. */
  moderator: boolean;
  startsAt: Date;
  durationMinutes: number;
  now: number;
};

/** Jitsi room names are lower case (the verifier lower-cases the room claim too). */
export const jitsiRoomName = (room: string) => room.toLowerCase();

export function tokenClaims(r: TokenRequest): JitsiClaims {
  const nowS = Math.floor(r.now / 1000);
  const endMs = r.startsAt.getTime() + r.durationMinutes * 60_000;
  return {
    iss: r.settings.appId,
    aud: r.settings.audience,
    sub: r.settings.domain.toLowerCase(),
    room: jitsiRoomName(r.room),
    iat: nowS,
    nbf: nowS - TOKEN_NBF_SKEW_S,
    exp: Math.floor((endMs + TOKEN_GRACE_MS) / 1000),
    context: {
      user: {
        id: r.user.id,
        name: r.user.name,
        affiliation: r.moderator ? "owner" : "member",
        ...(r.moderator && r.settings.staffLobbyBypass ? { lobby_bypass: true as const } : {}),
      },
    },
  };
}

const b64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

/** A compact JWS (HS256) of the claims. */
export function signHs256(claims: object, secret: string): string {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

export function jitsiToken(r: TokenRequest): string {
  return signHs256(tokenClaims(r), r.settings.appSecret);
}

/** The meeting URL with the token (the documented `?jwt=` parameter). */
export function tokenJoinUrl(domain: string, room: string, token: string): string {
  return `https://${domain.toLowerCase()}/${encodeURIComponent(jitsiRoomName(room))}?jwt=${encodeURIComponent(token)}`;
}
