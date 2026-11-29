/**
 * Unit tests for 5.0 live classes: Jitsi token claims and signature (verified independently
 * with the `jose` library), configuration rules, event authentication, the event_sync
 * adapter, duplicate keys and participation interval maths. Run: npm run test:unit
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { staffCan } from "../../src/lib/auth/capabilities";
import { jitsiProblems } from "../../src/lib/env";
import { jitsiConfigFrom } from "../../src/lib/jitsi/config";
import { bearerMatches, dedupKey, parseEventSync } from "../../src/lib/jitsi/event-sync";
import {
  closeIntervals,
  clippedTotal,
  describeMinimum,
  meetsMinimum,
  mergeSpans,
  minimumOf,
  openIntervalEnd,
  roomTimes,
  spanTotal,
  summarise,
  wholeMinutes,
} from "../../src/lib/jitsi/participation";
import { jitsiToken, signHs256, TOKEN_GRACE_MS, tokenClaims, tokenJoinUrl } from "../../src/lib/jitsi/token";
import { joinWindowOpen } from "../../src/lib/live";

const SECRET = "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const settings = { appId: "eduwave", appSecret: SECRET, audience: "jitsi", domain: "Meet.Example.EDU", staffLobbyBypass: false };
const startsAt = new Date("2026-12-01T10:00:00Z");
const MIN = 60_000;
const key = new TextEncoder().encode(SECRET);
const request = (over: Partial<Parameters<typeof tokenClaims>[0]> = {}) => ({
  settings,
  room: "eduwave-ABC123",
  user: { id: "8a3f2c1e-0000-4000-8000-000000000001", name: "Ananya Rao" },
  moderator: false,
  startsAt,
  durationMinutes: 60,
  now: startsAt.getTime() - 5 * MIN,
  ...over,
});

describe("Jitsi token", () => {
  it("is an HS256 JWT that jose verifies with the secret, issuer and audience", async () => {
    const r = request();
    const token = jitsiToken(r);
    assert.deepEqual(decodeProtectedHeader(token), { alg: "HS256", typ: "JWT" });
    const { payload } = await jwtVerify(token, key, { issuer: "eduwave", audience: "jitsi", algorithms: ["HS256"], currentDate: new Date(r.now) });
    assert.equal(payload.sub, "meet.example.edu");
    assert.equal(payload.room, "eduwave-abc123", "room is lower case: Prosody compares lower-cased names");
    assert.equal(typeof payload.aud, "string", "aud is a single string, not an array");
  });

  it("fails verification with another secret or a tampered payload", async () => {
    const token = jitsiToken(request());
    await assert.rejects(jwtVerify(token, new TextEncoder().encode("another-secret-another-secret-0000"), { currentDate: new Date(request().now) }));
    const [h, , s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...tokenClaims(request()), room: "*" })).toString("base64url");
    await assert.rejects(jwtVerify(`${h}.${forged}.${s}`, key, { currentDate: new Date(request().now) }));
  });

  it("is valid until the scheduled end plus the grace, never longer", async () => {
    const r = request();
    const c = tokenClaims(r);
    const end = startsAt.getTime() + 60 * MIN;
    assert.equal(c.exp, Math.floor((end + TOKEN_GRACE_MS) / 1000));
    assert.ok(c.nbf < c.iat && c.iat - c.nbf <= 120, "nbf a little in the past (no clock-skew allowance in Prosody)");
    await assert.rejects(jwtVerify(jitsiToken(r), key, { currentDate: new Date(end + TOKEN_GRACE_MS + 1000) }), /exp/);
    await jwtVerify(jitsiToken(r), key, { currentDate: new Date(end + TOKEN_GRACE_MS - 5000) });
  });

  it("marks course staff as moderators (affiliation owner) and students as members", () => {
    assert.equal(tokenClaims(request({ moderator: true })).context.user.affiliation, "owner");
    assert.equal(tokenClaims(request()).context.user.affiliation, "member");
  });

  it("carries the eduWave user id and name as strings, and no email", () => {
    const u = tokenClaims(request()).context.user;
    assert.equal(u.id, "8a3f2c1e-0000-4000-8000-000000000001");
    assert.equal(u.name, "Ananya Rao");
    assert.equal("email" in u, false);
    for (const v of Object.values(u)) assert.equal(typeof v, "string");
  });

  it("adds lobby_bypass only for staff and only when enabled", () => {
    assert.equal(tokenClaims(request({ moderator: true })).context.user.lobby_bypass, undefined);
    const on = { ...settings, staffLobbyBypass: true };
    assert.equal(tokenClaims(request({ moderator: true, settings: on })).context.user.lobby_bypass, true);
    assert.equal(tokenClaims(request({ moderator: false, settings: on })).context.user.lobby_bypass, undefined);
  });

  it("builds the meeting URL with the documented ?jwt= parameter", () => {
    const url = new URL(tokenJoinUrl("Meet.Example.EDU", "eduwave-ABC", "a.b.c"));
    assert.equal(url.host, "meet.example.edu");
    assert.equal(url.pathname, "/eduwave-abc");
    assert.equal(url.searchParams.get("jwt"), "a.b.c");
  });

  it("signHs256 matches jose for arbitrary claims", async () => {
    const t = signHs256({ iss: "x", aud: "y", sub: "z", room: "r" }, SECRET);
    const { payload } = await jwtVerify(t, key, { issuer: "x", audience: "y" });
    assert.equal(payload.room, "r");
  });
});

describe("joining window", () => {
  const live = { startsAt, durationMinutes: 60 };
  it("opens 15 minutes early and closes at the scheduled end", () => {
    assert.equal(joinWindowOpen(live, startsAt.getTime() - 16 * MIN), false);
    assert.equal(joinWindowOpen(live, startsAt.getTime() - 15 * MIN), true);
    assert.equal(joinWindowOpen(live, startsAt.getTime() + 60 * MIN), true);
    assert.equal(joinWindowOpen(live, startsAt.getTime() + 60 * MIN + 1), false);
  });
});

describe("Jitsi configuration", () => {
  const full = { JITSI_DOMAIN: "meet.example.edu", JITSI_APP_ID: "eduwave", JITSI_APP_SECRET: SECRET, JITSI_EVENTS_SECRET: `${SECRET}-events` };
  it("nothing set, or only JITSI_DOMAIN: not configured, no problem (behaviour as before)", () => {
    assert.deepEqual(jitsiProblems({}), []);
    assert.equal(jitsiConfigFrom({}), null);
    assert.deepEqual(jitsiProblems({ JITSI_DOMAIN: "meet.example.edu" }), []);
    assert.equal(jitsiConfigFrom({ JITSI_DOMAIN: "meet.example.edu" }), null);
  });
  it("complete: configured, audience defaults to jitsi, lobby bypass off", () => {
    assert.deepEqual(jitsiProblems(full), []);
    const c = jitsiConfigFrom(full)!;
    assert.equal(c.audience, "jitsi");
    assert.equal(c.staffLobbyBypass, false);
    assert.equal(jitsiConfigFrom({ ...full, JITSI_STAFF_LOBBY_BYPASS: "true" })!.staffLobbyBypass, true);
  });
  it("refuses half-configured setups", () => {
    assert.equal(jitsiProblems({ ...full, JITSI_EVENTS_SECRET: undefined }).length, 1);
    assert.equal(jitsiProblems({ JITSI_APP_ID: "eduwave" }).length, 2, "partial secrets and no domain");
    assert.equal(jitsiProblems({ ...full, JITSI_DOMAIN: undefined }).length, 1);
    assert.equal(jitsiProblems({ JITSI_AUDIENCE: "jitsi" }).length, 2);
    assert.equal(jitsiConfigFrom({ ...full, JITSI_EVENTS_SECRET: undefined }), null);
  });
  it("refuses public Jitsi services and a shared secret", () => {
    assert.equal(jitsiProblems({ ...full, JITSI_DOMAIN: "meet.jit.si" }).length, 1);
    assert.equal(jitsiProblems({ ...full, JITSI_DOMAIN: "8x8.vc" }).length, 1);
    assert.equal(jitsiConfigFrom({ ...full, JITSI_DOMAIN: "meet.jit.si" }), null);
    assert.equal(jitsiProblems({ ...full, JITSI_EVENTS_SECRET: SECRET }).length, 1);
  });
});

describe("capabilities", () => {
  it("every course-staff role moderates live classes", () => {
    for (const role of ["coordinator", "instructor", "teaching_assistant"] as const) assert.equal(staffCan(role, "live.moderate"), true);
    assert.equal(staffCan(null, "live.moderate"), false);
  });
});

describe("event authentication", () => {
  it("accepts only the exact bearer secret", () => {
    assert.equal(bearerMatches(`Bearer ${SECRET}`, SECRET), true);
    assert.equal(bearerMatches(`bearer   ${SECRET}`, SECRET), true);
    assert.equal(bearerMatches(`Bearer ${SECRET}x`, SECRET), false);
    assert.equal(bearerMatches(`Bearer ${SECRET.slice(0, -1)}`, SECRET), false);
    assert.equal(bearerMatches(SECRET, SECRET), false, "scheme required");
    assert.equal(bearerMatches(`Basic ${SECRET}`, SECRET), false);
    assert.equal(bearerMatches(null, SECRET), false);
    assert.equal(bearerMatches("Bearer ", SECRET), false);
    assert.equal(bearerMatches(`Bearer ${SECRET}`, ""), false);
  });
});

// Payload shapes copied from the event_sync README (jitsi-contrib/prosody-plugins).
const occupant = { name: "Ananya Rao", email: "a@example.edu", id: "8a3f2c1e-0000-4000-8000-000000000001", occupant_jid: "14f01c40@meet.example.edu/OWhl8jSh", joined_at: 1_796_119_200 };
const base = { room_name: "eduwave-abc", room_jid: "eduwave-abc@conference.meet.example.edu", meeting_id: "378f2f94-5e2b-4a31-9ae4-2c99d424fa98", is_breakout: false };
const joined = { event_name: "muc-occupant-joined", ...base, active_occupants_count: 2, occupant };
const left = { event_name: "muc-occupant-left", ...base, active_occupants_count: 1, occupant: { ...occupant, left_at: 1_796_121_000 } };

describe("event_sync adapter", () => {
  it("parses the four documented events (epoch seconds → dates)", () => {
    const j = parseEventSync("occupant/joined", joined);
    assert.ok(j.ok && j.event.kind === "occupant_joined");
    if (j.ok && j.event.kind === "occupant_joined") {
      assert.equal(j.event.room, "eduwave-abc");
      assert.equal(j.event.occupant.participantId, occupant.id);
      assert.equal(j.event.occupant.joinedAt.getTime(), 1_796_119_200_000);
      assert.equal(j.event.breakoutRoomId, null);
    }
    const l = parseEventSync("occupant/left", left);
    assert.ok(l.ok && l.event.kind === "occupant_left" && l.event.at.getTime() === 1_796_121_000_000);
    const c = parseEventSync("room/created", { event_name: "muc-room-created", ...base, created_at: 1_796_119_100 });
    assert.ok(c.ok && c.event.kind === "room_created");
    const d = parseEventSync("room/destroyed", { event_name: "muc-room-destroyed", ...base, created_at: 1_796_119_100, destroyed_at: 1_796_122_000, all_occupants: [{ ...occupant, left_at: 1_796_121_000 }] });
    assert.ok(d.ok && d.event.kind === "room_destroyed" && d.event.occupants.length === 1);
  });

  it("accepts missing or null identity fields and older payloads without meeting_id", () => {
    const anon = { occupant_jid: occupant.occupant_jid, joined_at: occupant.joined_at };
    const r = parseEventSync("occupant/joined", { ...joined, meeting_id: undefined, occupant: { ...anon, name: null } });
    assert.ok(r.ok && r.event.kind === "occupant_joined" && r.event.occupant.participantId === null && r.event.meetingId === null);
  });

  it("falls back to the room JID's local part, lower case", () => {
    const r = parseEventSync("occupant/joined", { ...joined, room_name: undefined, room_jid: "EduWave-ABC@conference.meet.example.edu" });
    assert.ok(r.ok && r.event.room === "eduwave-abc");
  });

  it("marks breakout events but keeps the main room's name", () => {
    const r = parseEventSync("occupant/joined", { ...joined, is_breakout: true, breakout_room_id: "b1@breakout.meet.example.edu" });
    assert.ok(r.ok && r.event.room === "eduwave-abc" && r.event.breakoutRoomId === "b1@breakout.meet.example.edu");
  });

  it("refuses unknown paths, mismatched event names, milliseconds and impossible intervals", () => {
    assert.equal(parseEventSync("occupant/kicked", joined).ok, false);
    assert.equal(parseEventSync("occupant/left", joined).ok, false, "event_name must match the path");
    assert.equal(parseEventSync("occupant/joined", { ...joined, occupant: { ...occupant, joined_at: 1_796_119_200_000 } }).ok, false);
    assert.equal(parseEventSync("occupant/left", { ...left, occupant: { ...occupant } }).ok, false, "left needs left_at");
    assert.equal(parseEventSync("occupant/left", { ...left, occupant: { ...occupant, left_at: 1_796_000_000 } }).ok, false);
    assert.equal(parseEventSync("occupant/joined", null).ok, false);
    assert.equal(parseEventSync("occupant/joined", { ...joined, room_jid: undefined }).ok, false);
  });
});

describe("duplicate keys (idempotency)", () => {
  const parse = (path: string, body: unknown) => {
    const r = parseEventSync(path, body);
    assert.ok(r.ok);
    return r.event;
  };
  it("the same event twice gets the same key", () => {
    assert.equal(dedupKey(parse("occupant/joined", joined)), dedupKey(parse("occupant/joined", structuredClone(joined))));
    // Fields that don't identify the event (counts, display name) don't change the key.
    assert.equal(dedupKey(parse("occupant/joined", joined)), dedupKey(parse("occupant/joined", { ...joined, active_occupants_count: 9, occupant: { ...occupant, name: "Renamed" } })));
  });
  it("different events get different keys", () => {
    const keys = new Set([
      dedupKey(parse("occupant/joined", joined)),
      dedupKey(parse("occupant/left", left)),
      dedupKey(parse("occupant/joined", { ...joined, occupant: { ...occupant, joined_at: occupant.joined_at + 1 } })),
      dedupKey(parse("occupant/joined", { ...joined, occupant: { ...occupant, occupant_jid: "other@meet.example.edu/x" } })),
      dedupKey(parse("occupant/joined", { ...joined, meeting_id: "another-meeting" })),
      dedupKey(parse("occupant/joined", { ...joined, is_breakout: true, breakout_room_id: "b1" })),
    ]);
    assert.equal(keys.size, 6);
  });
});

describe("participation maths", () => {
  const t = (m: number) => new Date(startsAt.getTime() + m * MIN);
  const live = { startsAt, durationMinutes: 60 };

  it("merges overlapping and touching spans", () => {
    const merged = mergeSpans([{ start: 10, end: 20 }, { start: 0, end: 5 }, { start: 15, end: 30 }, { start: 30, end: 31 }]);
    assert.deepEqual(merged, [{ start: 0, end: 5 }, { start: 10, end: 31 }]);
    assert.equal(spanTotal(merged), 26);
    assert.equal(clippedTotal(merged, 3, 12), 4);
  });

  it("closes open intervals at the given end and drops empty ones", () => {
    assert.deepEqual(closeIntervals([{ joinedAt: t(0), leftAt: null }], t(10).getTime()), [{ start: t(0).getTime(), end: t(10).getTime() }]);
    assert.deepEqual(closeIntervals([{ joinedAt: t(10), leftAt: null }], t(5).getTime()), []);
  });

  it("counts reconnects and two devices once", () => {
    const s = summarise(
      [
        { joinedAt: t(0), leftAt: t(20) },
        { joinedAt: t(10), leftAt: t(30) }, // second device
        { joinedAt: t(31), leftAt: t(45) }, // reconnect after a drop
      ],
      live,
      t(120).getTime(),
    );
    assert.equal(wholeMinutes(s.totalMs), 44);
    assert.equal(wholeMinutes(s.classMs), 44);
    assert.equal(s.openEnded, false);
  });

  it("counts only time inside the scheduled class towards it", () => {
    const s = summarise([{ joinedAt: t(-10), leftAt: t(70) }], live, t(120).getTime());
    assert.equal(wholeMinutes(s.totalMs), 80);
    assert.equal(wholeMinutes(s.classMs), 60);
    assert.equal(s.classPercent, 100);
  });

  it("ends an interval without a leave time at the earliest of now, room end and scheduled end + grace", () => {
    assert.equal(openIntervalEnd(live, t(30).getTime(), null), t(30).getTime());
    assert.equal(openIntervalEnd(live, t(500).getTime(), t(50)), t(50).getTime());
    assert.equal(openIntervalEnd(live, t(500).getTime(), null), t(60).getTime() + TOKEN_GRACE_MS);
    const s = summarise([{ joinedAt: t(0), leftAt: null }], live, openIntervalEnd(live, t(30).getTime(), null));
    assert.equal(s.openEnded, true);
    assert.equal(wholeMinutes(s.classMs), 30);
  });

  it("applies a staff-chosen minimum exactly, in minutes or % (no default)", () => {
    const s = summarise([{ joinedAt: t(0), leftAt: t(45) }], live, t(120).getTime());
    assert.equal(meetsMinimum(s, live, { unit: "minutes", value: 45 }), true);
    assert.equal(meetsMinimum(s, live, { unit: "minutes", value: 46 }), false);
    assert.equal(meetsMinimum(s, live, { unit: "percent", value: 75 }), true);
    assert.equal(meetsMinimum(s, live, { unit: "percent", value: 76 }), false);
    assert.equal(meetsMinimum({ classMs: 45 * MIN - 1 }, live, { unit: "minutes", value: 45 }), false, "no rounding up");
    assert.equal(describeMinimum({ unit: "percent", value: 75 }), "at least 75% of the class");
    assert.deepEqual(minimumOf({ liveMinMinutes: null, liveMinPercent: 50 }), { unit: "percent", value: 50 });
    assert.equal(minimumOf({ liveMinMinutes: null, liveMinPercent: null }), null);
  });

  it("finds when the class started and ended from main-room events", () => {
    const ev = (kind: string, m: number, breakoutRoomId: string | null = null) => ({ kind, occurredAt: t(m), breakoutRoomId });
    assert.deepEqual(roomTimes([ev("room_created", -2), ev("room_destroyed", 61)], []), { startedAt: t(-2), endedAt: t(61) });
    assert.deepEqual(roomTimes([ev("room_created", -2), ev("room_destroyed", 30), ev("room_created", 31)], []), { startedAt: t(-2), endedAt: null }, "re-opened");
    assert.deepEqual(roomTimes([ev("room_created", -2), ev("room_destroyed", 30, "b1")], []), { startedAt: t(-2), endedAt: null }, "breakout rooms ignored");
    assert.deepEqual(roomTimes([], [{ joinedAt: t(3), leftAt: null }]), { startedAt: t(3), endedAt: null }, "room-created lost");
    assert.deepEqual(roomTimes([], []), { startedAt: null, endedAt: null });
  });
});
