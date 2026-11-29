/**
 * Deletes course activity events (4.10, participation reports) older than N days.
 *
 *   npm run db:purge-activity -- 365        # or set ACTIVITY_RETENTION_DAYS=365
 *
 * How long to keep them is open decision D7 (no university policy is assumed): nothing is
 * purged unless someone runs this, for example from a scheduled job. Events are append-only
 * for edits, but deleting old ones is allowed. Stop the dev server first with PGlite.
 */
import { lt } from "drizzle-orm";
import { db, schema } from "../src/db";

async function main() {
  const raw = process.argv[2] ?? process.env.ACTIVITY_RETENTION_DAYS;
  const days = Number(raw);
  if (!raw || !Number.isInteger(days) || days < 1) {
    console.error("Usage: npm run db:purge-activity -- <days>   (or set ACTIVITY_RETENTION_DAYS); days must be a whole number >= 1.");
    process.exit(1);
  }
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const removed = await db.delete(schema.activityEvents).where(lt(schema.activityEvents.createdAt, cutoff)).returning({ id: schema.activityEvents.id });
  console.log(`Deleted ${removed.length} activity event(s) older than ${days} day(s) (before ${cutoff.toISOString()}).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => process.exit(0));
