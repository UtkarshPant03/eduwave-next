/**
 * ADAPTER for the Jitsi server's participant events (5.0). Everything that depends on the
 * webhook format lives in this one module, so a different plugin (or a format change) is
 * handled here and nowhere else.
 *
 * Format: the jitsi-contrib `event_sync` Prosody plugin (mod_event_sync_component.lua),
 * read from its README and source code; NOT tested against a running Jitsi server.
 * It POSTs JSON to `${api_prefix}/events/room/created`, `/events/room/destroyed`,
 * `/events/occupant/joined` and `/events/occupant/left`, with fixed headers from
 * `api_headers` (we expect `Authorization: Bearer <JITSI_EVENTS_SECRET>`).
 *
 * What the plugin does NOT give us, and how this module copes:
 * - No signature, timestamp header or nonce: only the static bearer secret. Compared in
 *   constant time; replays are absorbed by the duplicate key below.
 * - No event id and no ordering: we build `dedupKey` from the fields that identify one
 *   event; "left" carries the join time too, so intervals don't depend on arrival order.
 * - Retries only on connection failure or HTTP 5xx; timeouts are dropped. A lost "left"
 *   is filled from the room-destroyed event's `all_occupants` list.
 *
 * ASSUMPTIONS (marked, unconfirmed; see docs/DEPLOYMENT.md):
 * - Timestamps are Lua os.time() values, taken to be Unix epoch SECONDS.
 * - occupant.id is the token's context.user.id (our user id); missing name/email/id may be
 *   omitted or null, so both are accepted.
 * - occupant_jid may change when a user reconnects: intervals are merged per user id, never
 *   per JID.
 * - Breakout rooms: room_name / meeting_id still name the MAIN room; is_breakout and
 *   breakout_room_id say which breakout room. Moves are left/joined pairs.
 * - Older plugin copies send no meeting_id: the room JID is used instead.
 *
 * Pure (node:crypto only): unit-tested in tests/unit/live.test.ts.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export type LiveEventKind = "room_created" | "room_destroyed" | "occupant_joined" | "occupant_left";

/** URL path after `/events/` → event kind, and the event_name the payload must carry. */
export const EVENT_PATHS: Record<string, { kind: LiveEventKind; eventName: string }> = {
  "room/created": { kind: "room_created", eventName: "muc-room-created" },
  "room/destroyed": { kind: "room_destroyed", eventName: "muc-room-destroyed" },
  "occupant/joined": { kind: "occupant_joined", eventName: "muc-occupant-joined" },
  "occupant/left": { kind: "occupant_left", eventName: "muc-occupant-left" },
};

export type Occupant = {
  /** The token's context.user.id, if any (our user id for tokens we issued). */
  participantId: string | null;
  name: string | null;
  jid: string;
  joinedAt: Date;
  leftAt: Date | null;
};

type Base = {
  /** Room name, lower case (the live class's `room`, lower-cased). */
  room: string;
  roomJid: string;
  meetingId: string | null;
  /** Set for breakout-room events; null for the main room. */
  breakoutRoomId: string | null;
};

export type LiveEvent =
  | (Base & { kind: "room_created"; at: Date })
  | (Base & { kind: "room_destroyed"; at: Date; createdAt: Date | null; occupants: Occupant[] })
  | (Base & { kind: "occupant_joined" | "occupant_left"; at: Date; occupant: Occupant });

// Lua os.time(): whole seconds since the epoch (ASSUMPTION). Bounds reject milliseconds
// and nonsense (2001-09-09 … 2286-11-20).
const epochSeconds = z.number().int().min(1_000_000_000).max(9_999_999_999);
const optText = z.string().max(500).nullish();

const occupantSchema = z.object({
  id: optText,
  name: optText,
  email: optText,
  occupant_jid: z.string().min(1).max(500),
  joined_at: epochSeconds,
  left_at: epochSeconds.nullish(),
});

const baseSchema = z.object({
  event_name: z.string(),
  room_name: z.string().min(1).max(200).nullish(),
  room_jid: z.string().min(3).max(500),
  meeting_id: optText,
  is_breakout: z.boolean().nullish(),
  breakout_room_id: optText,
});

const roomCreated = baseSchema.extend({ created_at: epochSeconds });
const roomDestroyed = baseSchema.extend({ created_at: epochSeconds.nullish(), destroyed_at: epochSeconds, all_occupants: z.array(occupantSchema).max(5000).nullish() });
const occupantEvent = baseSchema.extend({ occupant: occupantSchema });

const at = (s: number) => new Date(s * 1000);

function toOccupant(o: z.infer<typeof occupantSchema>): Occupant {
  return { participantId: o.id ?? null, name: o.name ?? null, jid: o.occupant_jid, joinedAt: at(o.joined_at), leftAt: o.left_at == null ? null : at(o.left_at) };
}

function toBase(b: z.infer<typeof baseSchema>): Base {
  // room_name is the main room's name; fall back to the local part of the room JID.
  const room = (b.room_name ?? b.room_jid.split("@")[0]).toLowerCase();
  return { room, roomJid: b.room_jid.toLowerCase(), meetingId: b.meeting_id ?? null, breakoutRoomId: b.is_breakout ? (b.breakout_room_id ?? b.room_jid) : null };
}

export type ParseResult = { ok: true; event: LiveEvent } | { ok: false; error: string };

/** Validates one webhook request body for the given path (e.g. "occupant/joined"). */
export function parseEventSync(path: string, body: unknown): ParseResult {
  const route = EVENT_PATHS[path];
  if (!route) return { ok: false, error: "unknown event path" };
  const name = (body as { event_name?: unknown } | null)?.event_name;
  if (name !== route.eventName) return { ok: false, error: `event_name must be ${route.eventName}` };
  if (route.kind === "room_created") {
    const p = roomCreated.safeParse(body);
    return p.success ? { ok: true, event: { ...toBase(p.data), kind: "room_created", at: at(p.data.created_at) } } : { ok: false, error: p.error.issues[0]?.message ?? "invalid" };
  }
  if (route.kind === "room_destroyed") {
    const p = roomDestroyed.safeParse(body);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "invalid" };
    return {
      ok: true,
      event: {
        ...toBase(p.data),
        kind: "room_destroyed",
        at: at(p.data.destroyed_at),
        createdAt: p.data.created_at == null ? null : at(p.data.created_at),
        occupants: (p.data.all_occupants ?? []).map(toOccupant),
      },
    };
  }
  const p = occupantEvent.safeParse(body);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "invalid" };
  const occupant = toOccupant(p.data.occupant);
  if (route.kind === "occupant_left" && !occupant.leftAt) return { ok: false, error: "occupant.left_at is required" };
  if (occupant.leftAt && occupant.leftAt < occupant.joinedAt) return { ok: false, error: "occupant left before joining" };
  return { ok: true, event: { ...toBase(p.data), kind: route.kind, at: route.kind === "occupant_left" ? occupant.leftAt! : occupant.joinedAt, occupant } };
}

/**
 * The plugin sends no event id, so one is built from the fields that identify an event:
 * kind, meeting (or room JID), breakout room, occupant JID and the event's own times.
 * The same event sent twice (retry, replay) gets the same key; the database stores it once.
 */
export function dedupKey(e: LiveEvent): string {
  const parts: (string | number | null)[] = [e.kind, e.meetingId ?? e.roomJid, e.breakoutRoomId ?? ""];
  if (e.kind === "occupant_joined" || e.kind === "occupant_left") parts.push(e.occupant.jid, e.occupant.joinedAt.getTime(), e.occupant.leftAt?.getTime() ?? null);
  else if (e.kind === "room_destroyed") parts.push(e.createdAt?.getTime() ?? null, e.at.getTime());
  else parts.push(e.at.getTime());
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Who the event is about, for the raw event row. */
export const eventParticipant = (e: LiveEvent) => (e.kind === "occupant_joined" || e.kind === "occupant_left" ? e.occupant : null);

/**
 * Constant-time check of `Authorization: Bearer <secret>` (the only authentication the
 * plugin offers). Both sides are hashed first, so lengths never leak through timing.
 */
export function bearerMatches(header: string | null | undefined, secret: string): boolean {
  if (!header || !secret) return false;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m) return false;
  const a = createHash("sha256").update(m[1]).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
