/**
 * The whiteboard relay (5.1): a small Socket.IO server that forwards whiteboard messages between
 * the people on one board. It keeps NO board content: the app's database stays the source of
 * truth through the save action, so restarting the relay loses nothing but open connections.
 *
 * Why this design (docs/ARCHITECTURE.md "Whiteboard collaboration"): it follows the protocol of
 * Excalidraw's own room server, excalidraw-room (MIT, about 150 lines, unmaintained upstream since
 * 2023-12-15), rewritten here with what upstream lacks:
 * - authentication: `io.use` accepts only a valid relay token (src/lib/whiteboard/token.ts) for one
 *   board and one user, signed by the app; everything else gets `connect_error` "unauthorized";
 * - the socket is bound to the token's board: joining or broadcasting to any other room closes it;
 * - view-only tokens: scene updates and cursors from that socket are dropped;
 * - limits: one message at most `maxMessageBytes` (Socket.IO closes the socket above it), a message
 *   rate and byte budget per socket (token buckets; persistent flooding closes the socket), a
 *   connection cap overall and per board;
 * - the token expires (5 minutes) unless the client renews it over the socket, so permission
 *   changes reach connected clients;
 * - CORS and the WebSocket Origin header limited to the app's origin; Engine.IO v3 clients refused;
 * - logs: counts and refusal reasons only (no tokens, user ids, names, board ids or content).
 * ASSUMPTION (not measured): memory and CPU per connection. Socket.IO's docs say memory grows
 * linearly with connected clients but publish no per-connection figure; size the relay by testing.
 *
 * The process entry point is scripts/whiteboard-relay.ts (`npm run relay`). This module is
 * importable without starting anything, so a test can run a relay in-process.
 */
import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { type Broadcast, C2S, cleanPointer, isScenePayload, type RosterEntry, S2C } from "./protocol";
import { TokenBucket } from "./rate";
import type { RelayConfig } from "./relay-config";
import { verifyRelayToken } from "./token";

type SocketData = { board: string; user: string; name: string; edit: boolean; exp: number };
type ClientEvents = {
  [C2S.joinRoom]: (roomID: unknown) => void;
  [C2S.broadcast]: (roomID: unknown, payload: unknown) => void;
  [C2S.volatileBroadcast]: (roomID: unknown, payload: unknown) => void;
  [C2S.refreshToken]: (token: unknown, ack: unknown) => void;
};
type ServerEvents = {
  [S2C.firstInRoom]: () => void;
  [S2C.newUser]: (socketId: string) => void;
  [S2C.roomUserChange]: (roster: RosterEntry[]) => void;
  [S2C.clientBroadcast]: (message: Broadcast) => void;
  [S2C.relayError]: (reason: string) => void;
};
type RelayServer = Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>;
type RelaySocket = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>;

export type Relay = { http: HttpServer; io: RelayServer; listen(): Promise<void>; close(): Promise<void>; stats(): { connections: number; boards: number } };

/** Scene messages: 20 per second sustained, bursts of 40. Cursors: 40 per second, bursts of 80. */
const SCENE_RATE = { capacity: 40, perSecond: 20 };
const POINTER_RATE = { capacity: 80, perSecond: 40 };
/** Bytes of scene messages per socket: bursts of 3 full-size messages, about one per 2 s sustained. */
const BYTE_BURST_MESSAGES = 3;
/** Consecutive dropped messages before the socket is closed as flooding. */
const MAX_CONSECUTIVE_DROPS = 200;

const roomOf = (board: string) => `board:${board}`;

function refusal(code: string) {
  const err = new Error(code) as Error & { data?: unknown };
  err.data = { code };
  return err;
}

export function createRelay(config: RelayConfig, opts: { log?: (msg: string) => void; now?: () => number } = {}): Relay {
  const log = opts.log ?? ((msg: string) => console.log(`[relay] ${msg}`));
  const now = opts.now ?? Date.now;
  const allowed = new Set(config.allowedOrigins);
  const originOk = (origin: string | undefined) => origin === undefined || allowed.has(origin);

  const http = createServer((req, res) => {
    // Health check for the reverse proxy / process manager; nothing else is served.
    if (req.url === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("ok");
      return;
    }
    res.writeHead(404).end();
  });

  const io: RelayServer = new Server(http, {
    serveClient: false,
    allowEIO3: false,
    maxHttpBufferSize: config.maxMessageBytes,
    transports: ["websocket", "polling"],
    cors: { origin: config.allowedOrigins, methods: ["GET", "POST"], credentials: false },
    // CORS doesn't apply to WebSockets: check the Origin header of every handshake ourselves.
    // Browsers always send it; non-browser clients (tests, tools) may omit it, and they still need a token.
    allowRequest: (req: IncomingMessage, callback) => callback(null, originOk(req.headers.origin)),
  });

  // Socket.IO's memory-usage guide: drop the reference to the first HTTP request.
  io.engine.on("connection", (raw: { request: unknown }) => {
    raw.request = null;
  });

  const roster = (room: string): RosterEntry[] => {
    const ids = io.sockets.adapter.rooms.get(room) ?? new Set<string>();
    const out: RosterEntry[] = [];
    for (const id of ids) {
      const s = io.sockets.sockets.get(id) as RelaySocket | undefined;
      if (s) out.push({ socketId: id, name: s.data.name, edit: s.data.edit });
    }
    return out;
  };

  io.use((socket, next) => {
    if (io.engine.clientsCount > config.maxConnections) {
      log("refused a connection: relay full");
      return next(refusal("busy"));
    }
    const result = verifyRelayToken((socket.handshake.auth as { token?: unknown } | undefined)?.token, config.secret, now());
    if (!result.ok) {
      log(`refused a connection: ${result.reason} token`);
      return next(refusal("unauthorized"));
    }
    const c = result.claims;
    if ((io.sockets.adapter.rooms.get(roomOf(c.board))?.size ?? 0) >= config.maxPerBoard) {
      log("refused a connection: board full");
      return next(refusal("board-full"));
    }
    socket.data = { board: c.board, user: c.sub, name: c.name, edit: c.edit, exp: c.exp } satisfies SocketData;
    next();
  });

  io.on("connection", (socket: RelaySocket) => {
    const room = roomOf(socket.data.board);
    let joined = false;
    let drops = 0;
    const t0 = now();
    const scene = new TokenBucket(SCENE_RATE.capacity, SCENE_RATE.perSecond, t0);
    const pointer = new TokenBucket(POINTER_RATE.capacity, POINTER_RATE.perSecond, t0);
    const bytes = new TokenBucket(config.maxMessageBytes * BYTE_BURST_MESSAGES, config.maxMessageBytes / 2, t0);

    const kick = (reason: string) => {
      log(`closed a socket: ${reason}`);
      socket.emit(S2C.relayError, reason);
      socket.disconnect(true);
    };
    const drop = () => {
      if (++drops > MAX_CONSECUTIVE_DROPS) kick("rate-limited");
    };

    // The token expires unless renewed over the socket.
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const armExpiry = () => {
      if (expiry) clearTimeout(expiry);
      expiry = setTimeout(() => kick("token-expired"), Math.min(2 ** 31 - 1, Math.max(0, socket.data.exp * 1000 - now())));
    };
    armExpiry();

    // Every event must name this socket's own board.
    const sameRoom = (roomID: unknown) => {
      if (roomID === socket.data.board) return true;
      kick("wrong-room");
      return false;
    };

    socket.on(C2S.joinRoom, (roomID: unknown) => {
      if (!sameRoom(roomID) || joined) return;
      joined = true;
      void socket.join(room);
      const size = io.sockets.adapter.rooms.get(room)?.size ?? 0;
      if (size <= 1) socket.emit(S2C.firstInRoom);
      else socket.to(room).emit(S2C.newUser, socket.id);
      io.to(room).emit(S2C.roomUserChange, roster(room));
    });

    socket.on(C2S.broadcast, (roomID: unknown, payload: unknown) => {
      if (!sameRoom(roomID) || !joined) return;
      if (!socket.data.edit) return drop(); // view only
      if (!scene.take(now())) return drop();
      if (!isScenePayload(payload)) return drop();
      if (!bytes.take(now(), Buffer.byteLength(JSON.stringify(payload)))) return drop();
      drops = 0;
      socket.to(room).emit(S2C.clientBroadcast, { from: socket.id, payload });
    });

    socket.on(C2S.volatileBroadcast, (roomID: unknown, payload: unknown) => {
      if (!sameRoom(roomID) || !joined) return;
      if (!socket.data.edit) return drop();
      if (!pointer.take(now())) return drop();
      const clean = cleanPointer(payload);
      if (!clean) return drop();
      drops = 0;
      socket.volatile.to(room).emit(S2C.clientBroadcast, { from: socket.id, name: socket.data.name, payload: clean });
    });

    socket.on(C2S.refreshToken, (token: unknown, ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (r: { ok: boolean; edit?: boolean }) => void) : () => {};
      const result = verifyRelayToken(token, config.secret, now());
      if (!result.ok || result.claims.board !== socket.data.board || result.claims.sub !== socket.data.user) {
        reply({ ok: false });
        return kick("refresh-refused");
      }
      const changed = result.claims.edit !== socket.data.edit || result.claims.name !== socket.data.name;
      socket.data = { ...socket.data, edit: result.claims.edit, name: result.claims.name, exp: result.claims.exp };
      armExpiry();
      reply({ ok: true, edit: socket.data.edit });
      if (changed && joined) io.to(room).emit(S2C.roomUserChange, roster(room));
    });

    socket.on("disconnect", () => {
      if (expiry) clearTimeout(expiry);
      if (joined) io.to(room).emit(S2C.roomUserChange, roster(room));
    });
  });

  return {
    http,
    io,
    listen: () => new Promise((resolve) => http.listen(config.port, config.host, () => resolve())),
    close: () => new Promise((resolve) => io.close(() => resolve())),
    stats: () => ({ connections: io.engine.clientsCount, boards: [...io.sockets.adapter.rooms.keys()].filter((r) => r.startsWith("board:")).length }),
  };
}
