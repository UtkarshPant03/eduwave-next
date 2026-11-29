/**
 * Sends FAKE Jitsi participant events to a running eduWave, in the format of the
 * jitsi-contrib event_sync plugin, so live-class attendance can be tested end to end
 * without a Jitsi server (5.0). For tests and demos only: it needs the same
 * JITSI_EVENTS_SECRET the server was started with.
 *
 *   npm run live:fake-events -- --room <jitsi room> --join <userId>@<from>-<to> [...]
 *
 * Options (minutes are relative to --start):
 *   --base <url>        eduWave address (default: $BASE_URL, else http://localhost:3000)
 *   --room <name>       the live class's Jitsi room (shown on its history page)
 *   --start <iso>       the moment "minute 0" stands for (default: now)
 *   --join <id>@a-b     user <id> (the eduWave user id the token would carry) is in the room
 *                       from minute a to minute b; repeat for more people or reconnects;
 *                       "b" may be "open" (never leaves)
 *   --breakout          the --join that follows happens in a breakout room
 *   --destroy <m>       send room-destroyed at minute m with every occupant (fills lost leaves)
 *   --no-left           don't send "left" events (only the room-destroyed list has them)
 *   --duplicate         send every event twice (idempotency)
 *   --shuffle           send events in random order (arrival order must not matter)
 *   --secret <s>        override $JITSI_EVENTS_SECRET
 *
 * Example: npm run live:fake-events -- --room eduwave-0123abcd --join 1b2c...@0-45 --join 3d4e...@5-20 --destroy 60
 */
import { randomUUID } from "node:crypto";

type Occ = { id: string; from: number; to: number | null; breakout: boolean; jid: string };

function parseArgs(argv: string[]) {
  const o = { base: process.env.BASE_URL ?? "http://localhost:3000", room: "", start: Date.now(), joins: [] as Occ[], destroy: null as number | null, noLeft: false, duplicate: false, shuffle: false, secret: process.env.JITSI_EVENTS_SECRET ?? "" };
  let breakout = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v == null) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--base") o.base = next();
    else if (a === "--room") o.room = next().toLowerCase();
    else if (a === "--start") o.start = new Date(next()).getTime();
    else if (a === "--breakout") breakout = true;
    else if (a === "--join") {
      const m = /^([^@]+)@(-?\d+)-(open|-?\d+)$/.exec(next());
      if (!m) throw new Error("--join must look like <userId>@<from>-<to> (minutes) or <userId>@<from>-open");
      o.joins.push({ id: m[1], from: Number(m[2]), to: m[3] === "open" ? null : Number(m[3]), breakout, jid: `${randomUUID()}@fake.jitsi/${Math.random().toString(36).slice(2, 10)}` });
      breakout = false;
    } else if (a === "--destroy") o.destroy = Number(next());
    else if (a === "--no-left") o.noLeft = true;
    else if (a === "--duplicate") o.duplicate = true;
    else if (a === "--shuffle") o.shuffle = true;
    else if (a === "--secret") o.secret = next();
    else throw new Error(`Unknown option ${a}`);
  }
  if (!o.room) throw new Error("--room is required");
  if (!o.secret) throw new Error("Set JITSI_EVENTS_SECRET (the same value the server uses) or pass --secret");
  if (Number.isNaN(o.start)) throw new Error("--start must be an ISO date");
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const sec = (minute: number) => Math.floor((o.start + minute * 60_000) / 1000);
  const meetingId = randomUUID();
  const roomJid = `${o.room}@conference.fake.jitsi`;
  const base = (breakout: boolean) => ({
    room_name: o.room,
    room_jid: roomJid,
    meeting_id: meetingId,
    is_breakout: breakout,
    ...(breakout ? { breakout_room_id: `${o.room}-b1@breakout.fake.jitsi`, breakout_meeting_id: randomUUID() } : {}),
  });
  const occupant = (j: Occ) => ({ id: j.id, name: `Fake ${j.id.slice(0, 8)}`, occupant_jid: j.jid, joined_at: sec(j.from) });

  const events: { path: string; body: object }[] = [];
  const first = Math.min(0, ...o.joins.map((j) => j.from));
  events.push({ path: "room/created", body: { event_name: "muc-room-created", ...base(false), created_at: sec(first) } });
  for (const j of o.joins) {
    events.push({ path: "occupant/joined", body: { event_name: "muc-occupant-joined", ...base(j.breakout), active_occupants_count: 1, occupant: occupant(j) } });
    if (!o.noLeft && j.to != null)
      events.push({ path: "occupant/left", body: { event_name: "muc-occupant-left", ...base(j.breakout), active_occupants_count: 0, occupant: { ...occupant(j), left_at: sec(j.to) } } });
  }
  if (o.destroy != null) {
    const main = o.joins.filter((j) => !j.breakout);
    events.push({
      path: "room/destroyed",
      body: {
        event_name: "muc-room-destroyed",
        ...base(false),
        created_at: sec(first),
        destroyed_at: sec(o.destroy),
        all_occupants: main.map((j) => ({ ...occupant(j), left_at: sec(j.to ?? o.destroy!) })),
      },
    });
  }
  let queue = o.duplicate ? events.flatMap((e) => [e, e]) : events;
  if (o.shuffle) queue = queue.map((e) => ({ e, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.e);

  for (const e of queue) {
    const res = await fetch(`${o.base.replace(/\/$/, "")}/api/live/events/${e.path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.secret}`, "User-Agent": "eduWave fake event_sync" },
      body: JSON.stringify(e.body),
    });
    console.log(`${e.path.padEnd(16)} ${res.status} ${await res.text()}`);
    if (res.status >= 400) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
