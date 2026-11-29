/**
 * Live-class participation (5.0): storing Jitsi server events and reading the history.
 * Read helpers: callers must have authorised the user for the course.
 */
import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dedupKey, eventParticipant, type LiveEvent, type Occupant } from "@/lib/jitsi/event-sync";
import { type LiveMinimum, meetsMinimum, openIntervalEnd, type ParticipationSummary, type RawInterval, roomTimes, summarise } from "@/lib/jitsi/participation";

const { liveSessions, liveEvents, liveParticipation, users, enrollments, courseStaff } = schema;

export type LiveSession = typeof liveSessions.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The live class a Jitsi room belongs to (rooms are matched case-insensitively), or null. */
export async function liveSessionByRoom(room: string): Promise<LiveSession | null> {
  const rows = await db.select().from(liveSessions).where(sql`lower(${liveSessions.room}) = ${room.toLowerCase()}`).limit(2);
  // Two classes whose rooms differ only in case: refuse rather than guess.
  return rows.length === 1 ? rows[0] : null;
}

/** Of these token user ids, the ones that are enrolled in or teaching the course. */
async function courseMembers(courseId: string, ids: string[]): Promise<Set<string>> {
  const valid = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (valid.length === 0) return new Set();
  const [students, staff] = await Promise.all([
    db.select({ id: enrollments.userId }).from(enrollments).where(and(eq(enrollments.courseId, courseId), inArray(enrollments.userId, valid))),
    db.select({ id: courseStaff.userId }).from(courseStaff).where(and(eq(courseStaff.courseId, courseId), inArray(courseStaff.userId, valid))),
  ]);
  return new Set([...students, ...staff].map((r) => r.id));
}

export type RecordResult = { status: "recorded" | "duplicate"; intervals: number; ignored: number };

/**
 * Stores one server event (once: duplicates are recognised by their key) and updates the
 * participation intervals it implies, in one transaction. Participants who aren't members
 * of the course (or whose token carried no eduWave user id) are kept in the raw event only.
 */
export async function recordLiveEvent(live: LiveSession, event: LiveEvent, payload: unknown): Promise<RecordResult> {
  const occupants: Occupant[] =
    event.kind === "room_destroyed" ? event.occupants : event.kind === "occupant_joined" || event.kind === "occupant_left" ? [event.occupant] : [];
  const members = await courseMembers(live.courseId, occupants.map((o) => o.participantId ?? ""));
  const who = eventParticipant(event);

  return db.transaction(async (tx) => {
    const [stored] = await tx
      .insert(liveEvents)
      .values({
        liveSessionId: live.id,
        dedupKey: dedupKey(event),
        kind: event.kind,
        meetingId: event.meetingId,
        breakoutRoomId: event.breakoutRoomId,
        occupantJid: who?.jid ?? null,
        participantId: who?.participantId ?? null,
        occurredAt: event.at,
        payload: payload as object,
      })
      .onConflictDoNothing({ target: liveEvents.dedupKey })
      .returning({ id: liveEvents.id });
    if (!stored) return { status: "duplicate" as const, intervals: 0, ignored: 0 };

    let intervals = 0;
    let ignored = 0;
    for (const o of occupants) {
      const userId = o.participantId && members.has(o.participantId) ? o.participantId : null;
      if (!userId) {
        ignored += 1;
        continue;
      }
      // "left" and room-destroyed lists carry the join time too, so whichever event comes
      // first creates the interval and a later one completes it (order doesn't matter).
      const leftAt = event.kind === "occupant_joined" ? null : (o.leftAt ?? (event.kind === "room_destroyed" ? event.at : null));
      const leftSource = leftAt ? (event.kind === "room_destroyed" ? ("room_destroyed" as const) : ("event" as const)) : null;
      const row = {
        liveSessionId: live.id,
        userId,
        meetingId: event.meetingId,
        breakoutRoomId: event.breakoutRoomId ?? "",
        occupantJid: o.jid,
        joinedAt: o.joinedAt,
        // A leave time before the join time (inconsistent clocks in a room-closed list) is
        // clamped to the join time: the interval then counts as zero, never negative.
        leftAt: leftAt && leftAt < o.joinedAt ? o.joinedAt : leftAt,
        leftSource,
      };
      const q = tx.insert(liveParticipation).values(row);
      const target = [liveParticipation.liveSessionId, liveParticipation.breakoutRoomId, liveParticipation.occupantJid, liveParticipation.joinedAt];
      if (row.leftAt) {
        // Only an interval still open is completed; a leave time is set once.
        await q.onConflictDoUpdate({ target, set: { leftAt: row.leftAt, leftSource: row.leftSource }, setWhere: sql`${liveParticipation.leftAt} is null` });
      } else {
        await q.onConflictDoNothing({ target });
      }
      intervals += 1;
    }
    return { status: "recorded" as const, intervals, ignored };
  });
}

/** Raw room events and intervals of one live class. */
async function liveRows(liveId: string, userId?: string) {
  const [events, intervals] = await Promise.all([
    db
      .select({ kind: liveEvents.kind, breakoutRoomId: liveEvents.breakoutRoomId, occurredAt: liveEvents.occurredAt })
      .from(liveEvents)
      .where(and(eq(liveEvents.liveSessionId, liveId), inArray(liveEvents.kind, ["room_created", "room_destroyed", "occupant_joined"]))),
    db
      .select({
        userId: liveParticipation.userId,
        joinedAt: liveParticipation.joinedAt,
        leftAt: liveParticipation.leftAt,
        leftSource: liveParticipation.leftSource,
        breakoutRoomId: liveParticipation.breakoutRoomId,
      })
      .from(liveParticipation)
      .where(and(eq(liveParticipation.liveSessionId, liveId), userId ? eq(liveParticipation.userId, userId) : undefined))
      .orderBy(asc(liveParticipation.joinedAt)),
  ]);
  return { events, intervals };
}

export type IntervalRow = RawInterval & { leftSource: "event" | "room_destroyed" | null; breakoutRoomId: string };
export type ParticipantHistory = {
  userId: string;
  name: string;
  universityId: string | null;
  role: "student" | "staff";
  intervals: IntervalRow[];
  summary: ParticipationSummary;
};

/**
 * Staff view of one live class: when it started and ended, and every participant with
 * their join/leave times and minutes. Students: pass `onlyUserId` to get their own row only.
 */
export async function liveHistory(live: LiveSession, now: number, onlyUserId?: string) {
  const { events, intervals } = await liveRows(live.id, onlyUserId);
  const times = roomTimes(events, intervals);
  const openEnd = openIntervalEnd(live, now, times.endedAt);
  const byUser = new Map<string, IntervalRow[]>();
  for (const i of intervals) byUser.set(i.userId, [...(byUser.get(i.userId) ?? []), i]);
  const people = byUser.size
    ? await db
        .select({ id: users.id, name: users.name, studentId: users.studentId, role: users.role })
        .from(users)
        .where(inArray(users.id, [...byUser.keys()]))
    : [];
  const rows: ParticipantHistory[] = people
    .map((p) => {
      const list = byUser.get(p.id)!;
      return {
        userId: p.id,
        name: p.name,
        universityId: p.studentId,
        role: p.role === "student" ? ("student" as const) : ("staff" as const),
        intervals: list,
        summary: summarise(list, live, openEnd),
      };
    })
    .sort((a, b) => (a.role === b.role ? (a.universityId ?? a.name).localeCompare(b.universityId ?? b.name) : a.role === "staff" ? -1 : 1));
  return { ...times, rows, captured: events.length > 0 || intervals.length > 0 };
}

/** Proposed marks for a roster from a live class: present if the minimum was reached. */
export async function liveProposals(live: LiveSession, studentIds: string[], min: LiveMinimum, now: number) {
  const history = await liveHistory(live, now);
  const byUser = new Map(history.rows.map((r) => [r.userId, r.summary]));
  return Object.fromEntries(
    studentIds.map((id) => {
      const s = byUser.get(id);
      return [id, { status: s && meetsMinimum(s, live, min) ? ("present" as const) : ("absent" as const), classMs: s?.classMs ?? 0, classPercent: s?.classPercent ?? 0 }];
    }),
  );
}

/** Live classes of a course with how many people took part (staff list). */
export async function courseLiveClasses(courseId: string) {
  return db
    .select({
      id: liveSessions.id,
      title: liveSessions.title,
      startsAt: liveSessions.startsAt,
      durationMinutes: liveSessions.durationMinutes,
      participants: sql<number>`(select count(distinct p.user_id) from ${liveParticipation} p where p.live_session_id = ${liveSessions.id})`.mapWith(Number),
      attendanceSessions: sql<number>`(select count(*) from attendance_sessions a where a.live_session_id = ${liveSessions.id})`.mapWith(Number),
    })
    .from(liveSessions)
    .where(eq(liveSessions.courseId, courseId))
    .orderBy(sql`${liveSessions.startsAt} desc`);
}

/** A student's own participation in each live class of a course that has started. */
export async function ownLiveParticipation(courseId: string, userId: string, now: number) {
  const lives = await db.query.liveSessions.findMany({ where: (l, { and, eq, lte }) => and(eq(l.courseId, courseId), lte(l.startsAt, new Date(now))), orderBy: (l, { desc }) => desc(l.startsAt) });
  return Promise.all(
    lives.map(async (live) => {
      const h = await liveHistory(live, now, userId);
      return { live, startedAt: h.startedAt, endedAt: h.endedAt, mine: h.rows[0] ?? null };
    }),
  );
}

/** Attendance sessions taken from a live class (newest first). */
export function attendanceFromLive(liveId: string) {
  return db.query.attendanceSessions.findMany({ where: (a, { eq }) => eq(a.liveSessionId, liveId), orderBy: (a, { desc }) => desc(a.createdAt) });
}
