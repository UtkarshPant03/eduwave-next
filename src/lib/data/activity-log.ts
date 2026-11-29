/**
 * Course activity events (4.10) for participation reports: students only, and only what
 * the reports need (user, course, item, kind, time). Recording is best effort: a failure is
 * logged and never blocks the page or action that triggered it.
 *
 * Retention is open decision D7: nothing is purged automatically. `npm run
 * db:purge-activity -- <days>` (or ACTIVITY_RETENTION_DAYS) deletes older events.
 */
import "server-only";
import { sql } from "drizzle-orm";
import { db, schema } from "@/db";

export type ActivityEventKind = (typeof schema.activityEventKindEnum.enumValues)[number];

/** Views repeated within this window count once (a reload or a back-and-forth isn't a new visit). */
const VIEW_DEDUPE_MINUTES = 10;
const DEDUPED: ReadonlySet<ActivityEventKind> = new Set(["course_viewed", "resource_viewed"]);

export async function recordActivity(user: { id: string; role: string }, courseId: string, kind: ActivityEventKind, itemId: string | null = null) {
  if (user.role !== "student") return;
  try {
    if (DEDUPED.has(kind)) {
      await db.execute(sql`
        insert into activity_events (course_id, user_id, item_id, kind)
        select ${courseId}::uuid, ${user.id}::uuid, ${itemId}::uuid, ${kind}::activity_event_kind
        where not exists (
          select 1 from activity_events e
          where e.course_id = ${courseId}::uuid and e.user_id = ${user.id}::uuid and e.kind = ${kind}::activity_event_kind
            and e.item_id is not distinct from ${itemId}::uuid
            and e.created_at > now() - ${`${VIEW_DEDUPE_MINUTES} minutes`}::interval
        )`);
    } else {
      await db.insert(schema.activityEvents).values({ courseId, userId: user.id, itemId, kind });
    }
  } catch (err) {
    console.error("activity event not recorded", kind, err);
  }
}
