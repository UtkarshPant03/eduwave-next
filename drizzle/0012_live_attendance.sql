-- 0012_live_attendance: live classes on a self-hosted Jitsi (Phase 4a, 5.0.0): received server events
-- (deduplicated, append-only), participation intervals per live class and user, and the minimum used to
-- propose attendance from a live class. Additive: two new tables, two enums, one index, two nullable columns
-- on attendance_sessions (NULL for every existing row) and triggers; no existing row changes.
-- Plan and rollback: docs/DATABASE.md ("Plan for 0012_live_attendance").
CREATE TYPE "public"."live_event_kind" AS ENUM('room_created', 'room_destroyed', 'occupant_joined', 'occupant_left');--> statement-breakpoint
CREATE TYPE "public"."live_leave_source" AS ENUM('event', 'room_destroyed');--> statement-breakpoint
CREATE TABLE "live_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"live_session_id" uuid NOT NULL,
	"dedup_key" text NOT NULL,
	"kind" "live_event_kind" NOT NULL,
	"meeting_id" text,
	"breakout_room_id" text,
	"occupant_jid" text,
	"participant_id" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_events_dedupKey_unique" UNIQUE("dedup_key")
);
--> statement-breakpoint
CREATE TABLE "live_participation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"live_session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"meeting_id" text,
	"breakout_room_id" text DEFAULT '' NOT NULL,
	"occupant_jid" text NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"left_at" timestamp with time zone,
	"left_source" "live_leave_source",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_participation_occupancy_unique" UNIQUE("live_session_id","breakout_room_id","occupant_jid","joined_at"),
	CONSTRAINT "live_participation_left_check" CHECK (("live_participation"."left_at" is null) = ("live_participation"."left_source" is null) and ("live_participation"."left_at" is null or "live_participation"."left_at" >= "live_participation"."joined_at"))
);
--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN "live_min_minutes" integer;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN "live_min_percent" integer;--> statement-breakpoint
ALTER TABLE "live_events" ADD CONSTRAINT "live_events_live_session_id_live_sessions_id_fk" FOREIGN KEY ("live_session_id") REFERENCES "public"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_participation" ADD CONSTRAINT "live_participation_live_session_id_live_sessions_id_fk" FOREIGN KEY ("live_session_id") REFERENCES "public"."live_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_participation" ADD CONSTRAINT "live_participation_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_events_live_session_id_occurred_at_index" ON "live_events" USING btree ("live_session_id","occurred_at");--> statement-breakpoint
CREATE INDEX "live_participation_live_session_id_user_id_index" ON "live_participation" USING btree ("live_session_id","user_id");--> statement-breakpoint
CREATE INDEX "live_participation_user_id_index" ON "live_participation" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "live_sessions_room_lower_idx" ON "live_sessions" USING btree (lower("room"));--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_live_min_check" CHECK (num_nonnulls("attendance_sessions"."live_min_minutes", "attendance_sessions"."live_min_percent") <= 1 and ("attendance_sessions"."live_min_minutes" is null or "attendance_sessions"."live_min_minutes" between 1 and 1440) and ("attendance_sessions"."live_min_percent" is null or "attendance_sessions"."live_min_percent" between 1 and 100));--> statement-breakpoint
-- Received events can't be edited. Deleting is allowed (a live class is deleted with its events).
CREATE TRIGGER live_events_append_only BEFORE UPDATE ON live_events FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();--> statement-breakpoint
-- Intervals: the user belongs to the course (enrolled or course staff); identity and join time never
-- change; the leave time is set once and never moves.
CREATE FUNCTION eduwave_live_participation_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  course uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.live_session_id IS DISTINCT FROM OLD.live_session_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.breakout_room_id IS DISTINCT FROM OLD.breakout_room_id OR NEW.occupant_jid IS DISTINCT FROM OLD.occupant_jid
       OR NEW.joined_at IS DISTINCT FROM OLD.joined_at OR NEW.meeting_id IS DISTINCT FROM OLD.meeting_id THEN
      RAISE EXCEPTION 'a live participation interval can''t be moved to another class, room, user or join time' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.left_at IS NOT NULL AND (NEW.left_at IS DISTINCT FROM OLD.left_at OR NEW.left_source IS DISTINCT FROM OLD.left_source) THEN
      RAISE EXCEPTION 'the leave time of a live participation interval is set once' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  SELECT l.course_id INTO course FROM live_sessions l WHERE l.id = NEW.live_session_id;
  IF NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = course AND e.user_id = NEW.user_id)
     AND NOT EXISTS (SELECT 1 FROM course_staff s WHERE s.course_id = course AND s.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'participant is not enrolled in or teaching this course' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER live_participation_rules BEFORE INSERT OR UPDATE ON live_participation FOR EACH ROW EXECUTE FUNCTION eduwave_live_participation_rules();--> statement-breakpoint
-- An attendance session taken from a live class belongs to the same course. (The link becomes NULL when
-- the live class is deleted; a NULL link always passes.)
CREATE FUNCTION eduwave_attendance_live_course() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.live_session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM live_sessions l WHERE l.id = NEW.live_session_id AND l.course_id = NEW.course_id
  ) THEN
    RAISE EXCEPTION 'the live class belongs to another course' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER attendance_sessions_live_course BEFORE INSERT OR UPDATE OF live_session_id, course_id ON attendance_sessions FOR EACH ROW EXECUTE FUNCTION eduwave_attendance_live_course();
