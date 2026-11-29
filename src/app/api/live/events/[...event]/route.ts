import { liveSessionByRoom, recordLiveEvent } from "@/lib/data/live";
import { bearerMatches, parseEventSync } from "@/lib/jitsi/event-sync";
import { jitsiConfig } from "@/lib/jitsi/server";

/**
 * Participant events from the university's Jitsi server (5.0): the jitsi-contrib
 * `event_sync` Prosody plugin with `api_prefix = "<APP_URL>/api/live"` posts to
 * /api/live/events/{room/created, room/destroyed, occupant/joined, occupant/left}.
 *
 * - Off (404) unless the Jitsi token settings are complete.
 * - Authenticated with `Authorization: Bearer <JITSI_EVENTS_SECRET>` (constant-time).
 * - Accepted only for a known live class's room; anything else is refused with a 4xx,
 *   which the plugin does not retry.
 * - Idempotent: a repeated event (retry or replay) is recognised and stored once.
 * - Answers quickly with 200: the plugin re-sends on 5xx or connection failure only.
 * Nothing a browser sends is ever used for attendance: only this endpoint writes it.
 */
const MAX_BODY = 1_000_000;

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request, ctx: RouteContext<"/api/live/events/[...event]">) {
  const config = jitsiConfig();
  if (!config) return json(404, { error: "not configured" });
  if (!bearerMatches(request.headers.get("authorization"), config.eventsSecret)) return json(401, { error: "unauthorized" });

  const { event: segments } = await ctx.params;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return json(413, { error: "too large" });
  const text = await request.text();
  if (text.length > MAX_BODY) return json(413, { error: "too large" });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "invalid JSON" });
  }
  const parsed = parseEventSync(segments.join("/"), body);
  if (!parsed.ok) return json(400, { error: parsed.error });

  const live = await liveSessionByRoom(parsed.event.room);
  if (!live) return json(404, { error: "unknown room" });
  const result = await recordLiveEvent(live, parsed.event, body);
  return json(200, result);
}
