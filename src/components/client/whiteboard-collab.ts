/**
 * Live collaboration on a course board (5.1): the browser side of the whiteboard relay.
 *
 * Imported only by excalidraw-canvas.tsx (which loads in the browser only). Excalidraw's own
 * collaboration glue (Collab.tsx / Portal.tsx) lives in excalidraw-app, not in the npm package, so
 * this is eduWave's small equivalent, built on what @excalidraw/excalidraw 0.18.1 exports:
 * - a remote scene message is restored (`restoreElements`) and merged with the local scene by
 *   Excalidraw's own `reconcileElements` (per element: higher version wins; equal versions: lower
 *   versionNonce), then applied with `updateScene({ captureUpdate: CaptureUpdateAction.NEVER })` so
 *   other people's strokes never enter this user's undo history;
 * - local changes are sent as the elements whose version grew since they were last sent or received
 *   (deletes travel as elements with isDeleted), plus a full scene every 20 s and to newcomers;
 * - cursors are sent as volatile messages (dropped rather than queued when the network is slow).
 * ASSUMPTION: reconcileElements/restoreElements behave in 0.18.1 as in the source we read (the
 * reconcile rule was checked in the 0.18.1 bundle; restoreElements was not read line by line).
 *
 * Saving is NOT done here: each editor's client saves its own reconciled scene through the save
 * action a moment after a LOCAL change, and the server merges saves per element. Without the relay
 * (not configured, unreachable, refused) the board still edits and saves; others just don't see the
 * changes until they reload.
 */
import { CaptureUpdateAction, isInvisiblySmallElement, reconcileElements, restoreElements } from "@excalidraw/excalidraw";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, Collaborator, ExcalidrawImperativeAPI, SocketId } from "@excalidraw/excalidraw/types";
import { io, type Socket } from "socket.io-client";
import type { RelayTicket } from "@/app/actions/boards";
import { type Broadcast, C2S, MOUSE_LOCATION, type RosterEntry, S2C, SCENE_INIT, SCENE_UPDATE } from "@/lib/whiteboard/protocol";

/** Excalidraw's own app: a full scene every 20 s (SYNC_FULL_SCENE_INTERVAL_MS), cursors every 33 ms. */
const FULL_SYNC_MS = 20_000;
const CURSOR_MS = 33;
const FLUSH_MS = 40;
/** Renew the relay token this often (it lives 5 minutes; src/lib/whiteboard/token.ts). */
const REFRESH_MS = 3.5 * 60_000;
/** After a refusal, try again this much later. */
const RETRY_MS = 20_000;
/** Keep each message below the relay's default 2.5 MB limit; images are left out above this. */
const MAX_MESSAGE_CHARS = 2_300_000;

export type CollabStatus =
  | { state: "off" }
  | { state: "connecting" }
  | { state: "live"; people: string[]; edit: boolean }
  | { state: "offline" }
  | { state: "refused"; reason: string };

export type CollabSession = {
  /** Call on every Excalidraw onChange. */
  localChange(): void;
  pointer(p: { pointer: { x: number; y: number; tool: "pointer" | "laser" }; button: "up" | "down" }): void;
  /** Scene version after the last remote update was applied (a change with this version is not local). */
  appliedVersion(): number;
  stop(): void;
};

/** Changes whenever the drawing changes (the same measure the board editor uses for saving). */
export const sceneVersion = (elements: readonly { version: number }[]) => elements.reduce((sum, el) => sum + el.version, elements.length);

const isFile = (f: unknown): f is BinaryFileData =>
  typeof f === "object" && f !== null && typeof (f as BinaryFileData).id === "string" && typeof (f as BinaryFileData).dataURL === "string" && typeof (f as BinaryFileData).mimeType === "string";

export function startCollab(opts: { boardId: string; api: ExcalidrawImperativeAPI; getTicket: () => Promise<RelayTicket>; onStatus: (s: CollabStatus) => void }): CollabSession {
  const { boardId, api, getTicket, onStatus } = opts;
  let socket: Socket | null = null;
  let stopped = false;
  let edit = false;
  let applied = -1;
  let roster: RosterEntry[] = [];
  const sent = new Map<string, number>(); // element id -> version last sent or received
  const sentFiles = new Set<string>();
  const collaborators = new Map<SocketId, Collaborator>();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let lastCursor = 0;

  const connected = () => Boolean(socket?.connected) && !stopped;
  const status = (s: CollabStatus) => {
    if (!stopped) onStatus(s);
  };
  const showRoster = () => {
    if (!socket) return;
    const others = roster.filter((r) => r.socketId !== socket!.id);
    for (const id of [...collaborators.keys()]) if (!others.some((r) => r.socketId === id)) collaborators.delete(id);
    for (const r of others) collaborators.set(r.socketId as SocketId, { ...collaborators.get(r.socketId as SocketId), username: r.name, socketId: r.socketId as SocketId });
    api.updateScene({ collaborators: new Map(collaborators) });
    status({ state: "live", people: roster.map((r) => (r.socketId === socket!.id ? "You" : r.name)), edit });
  };

  /** Elements worth sending: not invisibly small (as Excalidraw's own app). */
  const syncable = (elements: readonly ExcalidrawElement[]) => elements.filter((el) => el.isDeleted || !isInvisiblySmallElement(el));

  function send(type: typeof SCENE_INIT | typeof SCENE_UPDATE, elements: readonly ExcalidrawElement[]) {
    if (!connected() || !edit || elements.length === 0) return;
    const all = api.getFiles();
    const files: Record<string, BinaryFileData> = {};
    for (const el of elements) {
      if (el.type !== "image" || el.isDeleted || !el.fileId) continue;
      if (type === SCENE_INIT || !sentFiles.has(el.fileId)) if (all[el.fileId]) files[el.fileId] = all[el.fileId];
    }
    let payload: { type: string; elements: readonly ExcalidrawElement[]; files?: Record<string, BinaryFileData> } = { type, elements, files };
    if (JSON.stringify(payload).length > MAX_MESSAGE_CHARS) payload = { type, elements }; // too big with images: shapes only
    if (JSON.stringify(payload).length > MAX_MESSAGE_CHARS) return; // the board itself is too big to relay
    for (const el of elements) sent.set(el.id, Math.max(sent.get(el.id) ?? -1, el.version));
    for (const id of Object.keys(payload.files ?? {})) sentFiles.add(id);
    socket!.emit(C2S.broadcast, boardId, payload);
  }

  function flush() {
    flushTimer = null;
    const changed = syncable(api.getSceneElementsIncludingDeleted()).filter((el) => (sent.get(el.id) ?? -1) < el.version);
    send(SCENE_UPDATE, changed);
  }

  function receive(msg: Broadcast) {
    const { payload } = msg;
    if (payload.type === MOUSE_LOCATION) {
      const id = msg.from as SocketId;
      collaborators.set(id, { ...collaborators.get(id), pointer: payload.pointer, button: payload.button, username: msg.name ?? null, socketId: id });
      api.updateScene({ collaborators: new Map(collaborators) });
      return;
    }
    if (payload.type !== SCENE_INIT && payload.type !== SCENE_UPDATE) return;
    const files = Object.values(payload.files ?? {}).filter(isFile);
    if (files.length) api.addFiles(files);
    const remote = restoreElements(payload.elements as never, null) as unknown as RemoteExcalidrawElement[];
    for (const el of remote) sent.set(el.id, Math.max(sent.get(el.id) ?? -1, el.version));
    const reconciled = reconcileElements(api.getSceneElementsIncludingDeleted(), remote, api.getAppState());
    applied = sceneVersion(reconciled);
    api.updateScene({ elements: reconciled, captureUpdate: CaptureUpdateAction.NEVER });
  }

  async function renew() {
    const ticket = await getTicket().catch(() => null);
    if (stopped || !ticket) return;
    if ("off" in ticket || "error" in ticket) {
      // No longer allowed (unenrolled, board deleted) or collaboration switched off: stop syncing.
      stopSession("error" in ticket ? ticket.error : "Live collaboration is off.");
      return;
    }
    socket?.emit(C2S.refreshToken, ticket.token, (r: { ok: boolean; edit?: boolean }) => {
      if (r?.ok && typeof r.edit === "boolean" && r.edit !== edit) {
        edit = r.edit;
        showRoster();
      }
    });
  }

  function stopSession(reason?: string) {
    if (reason) status({ state: "refused", reason });
    stopped = true;
    for (const t of timers) clearInterval(t);
    if (flushTimer) clearTimeout(flushTimer);
    socket?.disconnect();
    socket = null;
    collaborators.clear();
    try {
      api.updateScene({ collaborators: new Map() });
    } catch {
      // the editor may already be gone
    }
  }

  async function connect() {
    status({ state: "connecting" });
    const first = await getTicket().catch(() => ({ error: "Couldn't reach eduWave." }) as RelayTicket);
    if (stopped) return;
    if ("off" in first) return status({ state: "off" });
    if ("error" in first) return status({ state: "refused", reason: first.error });
    edit = first.edit;
    let fresh: string | null = first.token;
    socket = io(first.url, {
      transports: ["websocket", "polling"],
      reconnectionDelayMax: 10_000,
      // A fresh token for every (re)connection, made by the server at that moment.
      auth: (cb) => {
        if (fresh) {
          const token = fresh;
          fresh = null;
          return cb({ token });
        }
        void getTicket()
          .then((t) => {
            if ("token" in t) {
              edit = t.edit;
              cb({ token: t.token });
            } else {
              // No longer allowed, or collaboration switched off: stop instead of retrying forever.
              cb({});
              stopSession("error" in t ? t.error : "Live collaboration is off.");
            }
          })
          .catch(() => cb({}));
      },
    });
    socket.on("connect", () => {
      sent.clear();
      sentFiles.clear();
      socket!.emit(C2S.joinRoom, boardId);
    });
    socket.on(S2C.firstInRoom, () => showRoster());
    socket.on(S2C.newUser, () => send(SCENE_INIT, syncable(api.getSceneElementsIncludingDeleted())));
    socket.on(S2C.roomUserChange, (r: RosterEntry[]) => {
      roster = Array.isArray(r) ? r : [];
      showRoster();
    });
    socket.on(S2C.clientBroadcast, (msg: Broadcast) => {
      if (msg && typeof msg === "object" && msg.payload) receive(msg);
    });
    socket.on("connect_error", () => {
      if (stopped) return;
      // `active` is false when the relay refused us (bad or expired token, board full): retry later.
      if (!socket?.active) {
        status({ state: "offline" });
        timers.push(setTimeout(() => !stopped && socket?.connect(), RETRY_MS));
      } else status({ state: "offline" });
    });
    socket.on("disconnect", (reason) => {
      if (stopped) return;
      status({ state: "offline" });
      collaborators.clear();
      api.updateScene({ collaborators: new Map() });
      // Closed by the relay (token expired, limits): reconnect with a fresh token.
      if (reason === "io server disconnect") timers.push(setTimeout(() => !stopped && socket?.connect(), 2000));
    });
    timers.push(setInterval(() => void renew(), REFRESH_MS));
    timers.push(setInterval(() => send(SCENE_UPDATE, syncable(api.getSceneElementsIncludingDeleted())), FULL_SYNC_MS));
  }

  void connect();

  return {
    localChange() {
      if (!edit || !connected() || flushTimer) return;
      flushTimer = setTimeout(flush, FLUSH_MS);
    },
    pointer(p) {
      if (!edit || !connected()) return;
      const t = Date.now();
      if (t - lastCursor < CURSOR_MS) return;
      lastCursor = t;
      socket!.volatile.emit(C2S.volatileBroadcast, boardId, { type: MOUSE_LOCATION, pointer: p.pointer, button: p.button });
    },
    appliedVersion: () => applied,
    stop: () => stopSession(),
  };
}
