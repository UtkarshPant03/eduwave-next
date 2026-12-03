/**
 * Unit tests for 5.1 whiteboard collaboration: relay tokens (verified independently with `jose`),
 * course-board permissions, the per-element merge of saves, the token bucket, relay and app
 * configuration rules, and the relay itself run in-process with real Socket.IO clients (token
 * required, view-only updates dropped, other rooms refused, expiry). Run: npm run test:unit
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, describe, it } from "node:test";
import { jwtVerify } from "jose";
import { io as connectClient, type Socket } from "socket.io-client";
import { staffCan } from "../../src/lib/auth/capabilities";
import { whiteboardProblems } from "../../src/lib/env";
import { signHs256 } from "../../src/lib/jitsi/token";
import { withoutCdnFallback } from "../../src/lib/whiteboard/fonts";
import { mergeElements, mergeFiles, type SceneElement, TOMBSTONE_MS, wins } from "../../src/lib/whiteboard/merge";
import { courseBoardAccess } from "../../src/lib/whiteboard/permissions";
import { cleanPointer, isScenePayload } from "../../src/lib/whiteboard/protocol";
import { TokenBucket } from "../../src/lib/whiteboard/rate";
import { createRelay, type Relay } from "../../src/lib/whiteboard/relay";
import { relayConfigFrom } from "../../src/lib/whiteboard/relay-config";
import { RELAY_AUDIENCE, RELAY_ISSUER, relayClaims, signRelayToken, TOKEN_TTL_S, verifyRelayToken } from "../../src/lib/whiteboard/token";

const SECRET = "relay-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const BOARD = "5d2c9a7e-1111-4000-8000-000000000001";
const OTHER_BOARD = "5d2c9a7e-2222-4000-8000-000000000002";
const USER = "8a3f2c1e-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-01T10:00:00Z");
const token = (over: { board?: string; edit?: boolean; user?: string; now?: number; secret?: string } = {}) =>
  signRelayToken(relayClaims({ userId: over.user ?? USER, userName: "Ananya Rao", boardId: over.board ?? BOARD, edit: over.edit ?? true, now: over.now ?? NOW }), over.secret ?? SECRET);

describe("relay tokens", () => {
  it("are HS256 JWTs that jose verifies, scoped to one board and user, valid 5 minutes", async () => {
    const t = token();
    const { payload, protectedHeader } = await jwtVerify(t, new TextEncoder().encode(SECRET), {
      issuer: RELAY_ISSUER,
      audience: RELAY_AUDIENCE,
      currentDate: new Date(NOW),
    });
    assert.equal(protectedHeader.alg, "HS256");
    assert.equal(payload.sub, USER);
    assert.equal(payload.board, BOARD);
    assert.equal(payload.edit, true);
    assert.equal(payload.exp! - payload.iat!, TOKEN_TTL_S);
    assert.equal("email" in payload, false);
  });

  it("verify accepts a valid token and refuses tampering, other secrets, expiry and alg none", () => {
    assert.equal(verifyRelayToken(token(), SECRET, NOW).ok, true);
    assert.deepEqual(verifyRelayToken(token({ secret: "another-secret-0123456789-abcdefghijklmnop" }), SECRET, NOW), { ok: false, reason: "signature" });
    assert.deepEqual(verifyRelayToken(token(), SECRET, NOW + TOKEN_TTL_S * 1000), { ok: false, reason: "expired" });
    assert.deepEqual(verifyRelayToken(token({ now: NOW + 10 * 60_000 }), SECRET, NOW), { ok: false, reason: "not-yet-valid" });
    // Flip "edit": false to true without re-signing.
    const [h, , s] = token({ edit: false }).split(".");
    const forged = Buffer.from(JSON.stringify({ ...relayClaims({ userId: USER, userName: "x", boardId: BOARD, edit: true, now: NOW }) })).toString("base64url");
    assert.deepEqual(verifyRelayToken(`${h}.${forged}.${s}`, SECRET, NOW), { ok: false, reason: "signature" });
    const none = `${Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url")}.${forged}.x`;
    assert.equal(verifyRelayToken(none, SECRET, NOW).ok, false);
    for (const bad of [undefined, 42, "", "a.b", "a.b.c.d", "x".repeat(5000)]) assert.equal(verifyRelayToken(bad, SECRET, NOW).ok, false);
  });

  it("refuses tokens for another audience or with a long life", () => {
    const claims = relayClaims({ userId: USER, userName: "A", boardId: BOARD, edit: true, now: NOW });
    assert.deepEqual(verifyRelayToken(signHs256({ ...claims, aud: "jitsi" }, SECRET), SECRET, NOW), { ok: false, reason: "claims" });
    assert.deepEqual(verifyRelayToken(signHs256({ ...claims, exp: claims.iat + 24 * 3600 }, SECRET), SECRET, NOW), { ok: false, reason: "claims" });
    assert.deepEqual(verifyRelayToken(signHs256({ ...claims, board: "../etc" }, SECRET), SECRET, NOW), { ok: false, reason: "claims" });
  });
});

describe("course board permissions", () => {
  it("staff open and draw; only course.manage manages; TAs draw but don't manage", () => {
    assert.deepEqual(courseBoardAccess({ kind: "staff", role: "instructor" }, "view"), { open: true, edit: true, manage: true });
    assert.deepEqual(courseBoardAccess({ kind: "staff", role: "coordinator" }, "edit"), { open: true, edit: true, manage: true });
    assert.deepEqual(courseBoardAccess({ kind: "staff", role: "teaching_assistant" }, "view"), { open: true, edit: true, manage: false });
    for (const role of ["coordinator", "instructor", "teaching_assistant"] as const) assert.equal(staffCan(role, "board.draw"), true);
    assert.equal(staffCan("teaching_assistant", "course.manage"), false);
  });

  it("students draw only on collaborative boards; outsiders can't open", () => {
    assert.deepEqual(courseBoardAccess({ kind: "student" }, "view"), { open: true, edit: false, manage: false });
    assert.deepEqual(courseBoardAccess({ kind: "student" }, "edit"), { open: true, edit: true, manage: false });
    assert.deepEqual(courseBoardAccess({ kind: "none" }, "edit"), { open: false, edit: false, manage: false });
  });
});

describe("merging saves of a course board", () => {
  const el = (id: string, version: number, extra: Partial<SceneElement> = {}): SceneElement => ({ id, version, versionNonce: 10, updated: NOW, ...extra });

  it("keeps the higher version per element and adds elements from both sides", () => {
    const merged = mergeElements([el("a", 3), el("b", 1)], [el("a", 2), el("c", 1)], NOW);
    assert.deepEqual(merged.map((e) => [e.id, e.version]), [["a", 3], ["b", 1], ["c", 1]]);
  });

  it("breaks version ties like Excalidraw: the lower versionNonce wins, from either side", () => {
    assert.equal(wins(el("a", 2, { versionNonce: 1 }), el("a", 2, { versionNonce: 9 })), true);
    assert.equal(mergeElements([el("a", 2, { versionNonce: 1 })], [el("a", 2, { versionNonce: 9 })], NOW)[0].versionNonce, 1);
    assert.equal(mergeElements([el("a", 2, { versionNonce: 9 })], [el("a", 2, { versionNonce: 1 })], NOW)[0].versionNonce, 1);
  });

  it("a client that missed an element doesn't erase it; a delete (tombstone) does", () => {
    const stored = [el("mine", 1), el("theirs", 4)];
    assert.deepEqual(mergeElements(stored, [el("mine", 2)], NOW).map((e) => e.id), ["mine", "theirs"]);
    const afterDelete = mergeElements(stored, [el("theirs", 5, { isDeleted: true })], NOW);
    assert.equal(afterDelete.find((e) => e.id === "theirs")?.isDeleted, true);
    // A stale client (older version) can't bring it back.
    assert.equal(mergeElements(afterDelete, [el("theirs", 4)], NOW).find((e) => e.id === "theirs")?.isDeleted, true);
  });

  it("drops tombstones older than a day (and those without a time)", () => {
    const old = el("x", 5, { isDeleted: true, updated: NOW - TOMBSTONE_MS - 1 });
    const noTime: SceneElement = { id: "y", version: 2, isDeleted: true };
    assert.deepEqual(mergeElements([old, noTime], [], NOW), []);
  });

  it("orders by fractional index when every element has one", () => {
    const merged = mergeElements([el("b", 1, { index: "a2" })], [el("a", 1, { index: "a1" }), el("c", 1, { index: "a3" })], NOW);
    assert.deepEqual(merged.map((e) => e.id), ["a", "b", "c"]);
  });

  it("keeps only files that a live image element uses", () => {
    const elements = [el("i1", 1, { type: "image", fileId: "f1" }), el("i2", 2, { type: "image", fileId: "f2", isDeleted: true })];
    assert.deepEqual(Object.keys(mergeFiles({ f1: {}, f2: {} }, { f3: {} }, elements)), ["f1"]);
  });
});

describe("relay message checks and limits", () => {
  it("accepts scene messages with element ids and versions only", () => {
    assert.equal(isScenePayload({ type: "SCENE_UPDATE", elements: [{ id: "a", version: 1 }] }), true);
    assert.equal(isScenePayload({ type: "SCENE_UPDATE", elements: [{ id: "a" }] }), false);
    assert.equal(isScenePayload({ type: "EVIL", elements: [] }), false);
    assert.equal(isScenePayload({ type: "SCENE_INIT", elements: "x" }), false);
  });

  it("reduces cursor messages to coordinates and button", () => {
    assert.deepEqual(cleanPointer({ type: "MOUSE_LOCATION", pointer: { x: 1, y: 2, tool: "pen" }, button: "down", username: "Fake" }), {
      type: "MOUSE_LOCATION",
      pointer: { x: 1, y: 2, tool: "pointer" },
      button: "down",
    });
    assert.equal(cleanPointer({ type: "MOUSE_LOCATION", pointer: { x: Infinity, y: 0 } }), null);
  });

  it("token bucket allows bursts and refills over time", () => {
    const b = new TokenBucket(3, 1, 0);
    assert.deepEqual([b.take(0), b.take(0), b.take(0), b.take(0)], [true, true, true, false]);
    assert.equal(b.take(1000), true);
    assert.equal(b.take(1000, 2), false);
  });
});

describe("configuration", () => {
  it("app: the relay address and secret go together and differ from the Jitsi secrets", () => {
    assert.deepEqual(whiteboardProblems({}), []);
    assert.equal(whiteboardProblems({ WHITEBOARD_RELAY_URL: "https://board.example.edu" }).length, 1);
    assert.equal(whiteboardProblems({ WHITEBOARD_RELAY_URL: "https://board.example.edu", WHITEBOARD_RELAY_SECRET: SECRET, JITSI_APP_SECRET: SECRET }).length, 1);
    assert.deepEqual(whiteboardProblems({ WHITEBOARD_RELAY_URL: "https://board.example.edu", WHITEBOARD_RELAY_SECRET: SECRET }), []);
  });

  it("relay: requires the secret, defaults to localhost, needs https origins in production", () => {
    assert.ok("problems" in relayConfigFrom({}));
    assert.ok("problems" in relayConfigFrom({ WHITEBOARD_RELAY_SECRET: "short" }));
    const dev = relayConfigFrom({ WHITEBOARD_RELAY_SECRET: SECRET });
    assert.ok("config" in dev && dev.config.host === "127.0.0.1" && dev.config.port === 3010 && dev.config.allowedOrigins[0] === "http://localhost:3000");
    assert.ok("problems" in relayConfigFrom({ WHITEBOARD_RELAY_SECRET: SECRET, NODE_ENV: "production" }));
    assert.ok("problems" in relayConfigFrom({ WHITEBOARD_RELAY_SECRET: SECRET, NODE_ENV: "production", APP_URL: "http://lms.example.edu" }));
    const prod = relayConfigFrom({ WHITEBOARD_RELAY_SECRET: SECRET, NODE_ENV: "production", APP_URL: "https://lms.example.edu/path" });
    assert.ok("config" in prod && prod.config.allowedOrigins[0] === "https://lms.example.edu");
  });
});

describe("self-hosted whiteboard fonts", () => {
  // The exact shape Excalidraw 0.18.1 builds: self-hosted source first, esm.sh fallback second.
  const local = "url(http://localhost:3204/excalidraw-assets/fonts/Excalifont/Excalifont-Regular-a88b.woff2) format('woff2')";
  const cdn = "url(https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/Excalifont/Excalifont-Regular-a88b.woff2) format('woff2')";
  it("drops Excalidraw's esm.sh fallback and keeps the self-hosted source", () => {
    assert.equal(withoutCdnFallback(`${local}, ${cdn}`), local);
    assert.equal(withoutCdnFallback(`${local},${cdn}`), local);
  });
  it("leaves the src alone when the CDN is the only source (a missing asset path still fails visibly)", () => {
    assert.equal(withoutCdnFallback(cdn), cdn);
  });
  it("leaves other sources alone: other hosts, data: URLs with commas, local()", () => {
    const other = "url(https://fonts.example.org/a.woff2) format('woff2')";
    const data = "url(data:font/woff2;base64,AAAA,BBBB) format('woff2')";
    assert.equal(withoutCdnFallback(`${local}, ${other}`), `${local}, ${other}`);
    assert.equal(withoutCdnFallback(`${data}, ${cdn}`), data);
    assert.equal(withoutCdnFallback(`local("Excalifont"), ${cdn}`), 'local("Excalifont")');
    assert.equal(withoutCdnFallback("url(https://esm.sh/other-package/a.woff2)"), "url(https://esm.sh/other-package/a.woff2)");
  });
});

describe("relay (in-process, real Socket.IO clients)", () => {
  let relay: Relay;
  let url: string;
  const clients: Socket[] = [];
  const logs: string[] = [];

  before(async () => {
    relay = createRelay(
      { secret: SECRET, host: "127.0.0.1", port: 0, allowedOrigins: ["http://localhost:3000"], maxMessageBytes: 200_000, maxConnections: 50, maxPerBoard: 3 },
      { log: (m) => logs.push(m) },
    );
    await relay.listen();
    url = `http://127.0.0.1:${(relay.http.address() as AddressInfo).port}`;
  });
  after(async () => {
    for (const c of clients) c.disconnect();
    await relay.close();
  });
  // Every test starts with an empty board (the per-board cap is 3).
  afterEach(async () => {
    for (const c of clients.splice(0)) c.disconnect();
    await new Promise((r) => setTimeout(r, 100));
  });

  const open = (auth: Record<string, unknown>) => {
    const c = connectClient(url, { transports: ["websocket"], auth, reconnection: false, forceNew: true });
    clients.push(c);
    return c;
  };
  const connected = (c: Socket) =>
    new Promise<void>((resolve, reject) => {
      c.once("connect", () => resolve());
      c.once("connect_error", (e) => reject(e));
    });
  const refused = (c: Socket) =>
    new Promise<string>((resolve, reject) => {
      c.once("connect", () => reject(new Error("connected")));
      c.once("connect_error", (e) => resolve(e.message));
    });
  const next = <T>(c: Socket, event: string, ms = 1500) =>
    new Promise<T | null>((resolve) => {
      const t = setTimeout(() => resolve(null), ms);
      c.once(event, (v: T) => {
        clearTimeout(t);
        resolve(v);
      });
    });
  const live = (edit: boolean, user = USER) => token({ edit, user, now: Date.now() });

  it("refuses a connection without a token, with a bad token or an expired one", async () => {
    assert.equal(await refused(open({})), "unauthorized");
    assert.equal(await refused(open({ token: "nonsense" })), "unauthorized");
    assert.equal(await refused(open({ token: token({ now: Date.now() - 10 * 60_000 }) })), "unauthorized");
    assert.equal(await refused(open({ token: token({ now: Date.now(), secret: "wrong-secret-0123456789-abcdefghijklmnop" }) })), "unauthorized");
    // Logs say why, without the token or ids.
    assert.ok(logs.some((l) => l.includes("expired")));
    assert.ok(logs.every((l) => !l.includes(BOARD) && !l.includes(USER) && !l.includes("eyJ")));
  });

  it("relays an editor's stroke to the others on the board; drops a view-only client's", async () => {
    const staff = open({ token: live(true) });
    await connected(staff);
    const firstIn = next(staff, "first-in-room");
    staff.emit("join-room", BOARD);
    assert.notEqual(await firstIn, null);

    const viewer = open({ token: live(false, "8a3f2c1e-0000-4000-8000-000000000002") });
    await connected(viewer);
    const newUser = next<string>(staff, "new-user");
    viewer.emit("join-room", BOARD);
    assert.equal(await newUser, viewer.id);

    const stroke = { type: "SCENE_UPDATE", elements: [{ id: "line-1", version: 3, type: "freedraw" }] };
    const gotByViewer = next<{ from: string; payload: unknown }>(viewer, "client-broadcast");
    staff.emit("server-broadcast", BOARD, stroke);
    const msg = await gotByViewer;
    assert.ok(msg);
    assert.equal(msg.from, staff.id);
    assert.deepEqual(msg.payload, stroke);

    // The view-only client's update (crafted, the UI wouldn't send it) never reaches staff.
    const gotByStaff = next(staff, "client-broadcast", 600);
    viewer.emit("server-broadcast", BOARD, { type: "SCENE_UPDATE", elements: [{ id: "graffiti", version: 9 }] });
    assert.equal(await gotByStaff, null);
  });

  it("stamps cursors with the token's name, not the client's", async () => {
    const a = open({ token: token({ now: Date.now(), user: "8a3f2c1e-0000-4000-8000-00000000000a" }) });
    const b2 = open({ token: token({ now: Date.now(), user: "8a3f2c1e-0000-4000-8000-00000000000b" }) });
    await Promise.all([connected(a), connected(b2)]);
    a.emit("join-room", BOARD);
    b2.emit("join-room", BOARD);
    await next(a, "room-user-change", 500);
    const got = next<{ name?: string; payload: unknown }>(b2, "client-broadcast");
    a.emit("server-volatile-broadcast", BOARD, { type: "MOUSE_LOCATION", pointer: { x: 5, y: 6, tool: "pointer" }, button: "up", username: "Principal" });
    const msg = await got;
    assert.equal(msg?.name, "Ananya Rao");
    assert.deepEqual(msg?.payload, { type: "MOUSE_LOCATION", pointer: { x: 5, y: 6, tool: "pointer" }, button: "up" });
  });

  it("closes a socket that names another board", async () => {
    const c = open({ token: live(true) });
    await connected(c);
    const gone = next<string>(c, "disconnect");
    c.emit("join-room", OTHER_BOARD);
    assert.equal(await gone, "io server disconnect");
  });

  it("refuses connections beyond the per-board cap", async () => {
    for (let i = 0; i < 3; i++) {
      const c = open({ token: live(false, `8a3f2c1e-0000-4000-8000-00000000010${i}`) });
      await connected(c);
      c.emit("join-room", BOARD);
    }
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await refused(open({ token: live(false, "8a3f2c1e-0000-4000-8000-000000000199") })), "board-full");
  });

  it("renews a token over the socket, and refuses a token for another board", async () => {
    const c = open({ token: live(false) });
    await connected(c);
    const ok = await new Promise<{ ok: boolean; edit?: boolean }>((resolve) => c.emit("refresh-token", live(true), resolve));
    assert.deepEqual(ok, { ok: true, edit: true });
    const gone = next<string>(c, "disconnect");
    c.emit("refresh-token", token({ now: Date.now(), board: OTHER_BOARD }), () => {});
    assert.equal(await gone, "io server disconnect");
  });

  it("serves a health check and nothing else over plain HTTP", async () => {
    assert.equal((await fetch(`${url}/healthz`)).status, 200);
    assert.equal((await fetch(`${url}/`)).status, 404);
  });
});
