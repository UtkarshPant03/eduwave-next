/**
 * The whiteboard relay protocol (5.1), shared by the relay (src/lib/whiteboard/relay.ts) and the
 * browser client (src/components/client/whiteboard-collab.ts).
 *
 * It follows excalidraw-room's Socket.IO protocol (MIT; github.com/excalidraw/excalidraw-room,
 * src/index.ts, last upstream commit 2023-12-15) with eduWave's changes:
 * - every connection presents a relay token (src/lib/whiteboard/token.ts) in the Socket.IO `auth`
 *   option; the socket is bound to the token's board, and an event naming another room closes it
 *   (upstream trusts the room id the client sends on every event);
 * - payloads are plain JSON over TLS, NOT encrypted with a room key as in Excalidraw's own app, so
 *   the relay can check their shape. ASSUMPTION (policy, not confirmed): that relying on TLS to the
 *   university's own relay, instead of end-to-end encryption, is acceptable for course boards;
 * - view-only sockets can't send scene updates or cursors (the relay drops them);
 * - cursor messages carry the sender's name from the token, not from the client;
 * - the client renews its token over the open socket (`refresh-token`).
 * Element versions travel inside the payload and are merged by the receiving client with
 * Excalidraw's `reconcileElements`.
 */

/** Client → relay. */
export const C2S = {
  joinRoom: "join-room",
  broadcast: "server-broadcast",
  volatileBroadcast: "server-volatile-broadcast",
  refreshToken: "refresh-token",
} as const;

/** Relay → client. */
export const S2C = {
  firstInRoom: "first-in-room",
  newUser: "new-user",
  roomUserChange: "room-user-change",
  clientBroadcast: "client-broadcast",
  relayError: "relay-error",
} as const;

export const SCENE_INIT = "SCENE_INIT";
export const SCENE_UPDATE = "SCENE_UPDATE";
export const MOUSE_LOCATION = "MOUSE_LOCATION";

/** Most elements one scene message may carry (as the save action's limit). */
export const MAX_ELEMENTS = 20_000;

export type ScenePayload = { type: typeof SCENE_INIT | typeof SCENE_UPDATE; elements: unknown[]; files?: Record<string, unknown> };
export type PointerPayload = { type: typeof MOUSE_LOCATION; pointer: { x: number; y: number; tool: "pointer" | "laser" }; button: "up" | "down" };

/** Someone on the board, as the relay reports them (no user ids: names only). */
export type RosterEntry = { socketId: string; name: string; edit: boolean };

/** What arrives on `client-broadcast`. `name` is set by the relay for cursor messages. */
export type Broadcast = { from: string; name?: string; payload: ScenePayload | PointerPayload };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function isScenePayload(v: unknown): v is ScenePayload {
  return (
    isObject(v) &&
    (v.type === SCENE_INIT || v.type === SCENE_UPDATE) &&
    Array.isArray(v.elements) &&
    v.elements.length <= MAX_ELEMENTS &&
    v.elements.every((el) => isObject(el) && typeof el.id === "string" && typeof el.version === "number") &&
    (v.files === undefined || isObject(v.files))
  );
}

/** A cursor message, reduced to the fields we forward (anything else the client sent is dropped). */
export function cleanPointer(v: unknown): PointerPayload | null {
  if (!isObject(v) || v.type !== MOUSE_LOCATION || !isObject(v.pointer)) return null;
  const { x, y, tool } = v.pointer;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { type: MOUSE_LOCATION, pointer: { x, y, tool: tool === "laser" ? "laser" : "pointer" }, button: v.button === "down" ? "down" : "up" };
}
