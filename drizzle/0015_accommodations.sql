-- 0015_accommodations: university-wide quiz extra time per student (SPEC-7 criterion 7a, owner
-- decision of 29 Nov 2026), with append-only history. The multiplier applies to the time limit of
-- every quiz the student takes, after any course override of the time limit:
--   effective time limit = ceil((course override time limit ?? quiz time limit) * multiplier),
-- and an attempt still ends no later than the student's (overridden) deadline.
-- Additive and safe for existing data: two new tables, functions and triggers; no existing row
-- changes, and without any accommodation every multiplier is 1.00, so every timer is unchanged.
-- Plan and rollback: docs/DATABASE.md ("Plan for 0015_accommodations").
CREATE TABLE "accommodation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"old_time_multiplier" numeric(3, 2),
	"new_time_multiplier" numeric(3, 2),
	"note_changed" boolean NOT NULL,
	"reason" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_accommodations" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"time_multiplier" numeric(3, 2),
	"note" text,
	"reason" text NOT NULL,
	"set_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_accommodations_multiplier_check" CHECK ("student_accommodations"."time_multiplier" is null or "student_accommodations"."time_multiplier" between 1.01 and 3.00),
	CONSTRAINT "student_accommodations_note_check" CHECK ("student_accommodations"."note" is null or ("student_accommodations"."time_multiplier" is not null and length(btrim("student_accommodations"."note")) between 1 and 500)),
	CONSTRAINT "student_accommodations_reason_check" CHECK (length(btrim("student_accommodations"."reason")) between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "accommodation_events" ADD CONSTRAINT "accommodation_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_events" ADD CONSTRAINT "accommodation_events_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_accommodations" ADD CONSTRAINT "student_accommodations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_accommodations" ADD CONSTRAINT "student_accommodations_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accommodation_events_user_id_created_at_index" ON "accommodation_events" USING btree ("user_id","created_at");
--> statement-breakpoint
-- ===================== rules (triggers) and the combination rule (functions) =====================
-- 1. An accommodation names a student; its student never changes; changes are stamped.
CREATE FUNCTION eduwave_accommodation_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'an accommodation''s student can''t change' USING ERRCODE = 'P0001';
    END IF;
    NEW.updated_at := now();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.role = 'student') THEN
    RAISE EXCEPTION 'an accommodation needs a student account' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER student_accommodations_rules BEFORE INSERT OR UPDATE ON student_accommodations FOR EACH ROW EXECUTE FUNCTION eduwave_accommodation_rules();--> statement-breakpoint
-- 2. Removing means setting the multiplier to NULL with a reason: rows are never deleted
--    (eduwave_append_only refuses DELETE outside a deliberate maintenance transaction).
CREATE TRIGGER student_accommodations_no_delete BEFORE DELETE ON student_accommodations FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();--> statement-breakpoint
-- 3. Every insert and change is copied into accommodation_events (who, before, after, reason,
--    when). The note itself is not copied (only whether it changed).
CREATE FUNCTION eduwave_accommodation_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO accommodation_events (user_id, old_time_multiplier, new_time_multiplier, note_changed, reason, changed_by)
  VALUES (
    NEW.user_id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.time_multiplier END,
    NEW.time_multiplier,
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.note IS DISTINCT FROM OLD.note ELSE NEW.note IS NOT NULL END,
    NEW.reason,
    NEW.set_by
  );
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER student_accommodations_history AFTER INSERT OR UPDATE ON student_accommodations FOR EACH ROW EXECUTE FUNCTION eduwave_accommodation_history();--> statement-breakpoint
CREATE TRIGGER accommodation_events_append_only BEFORE UPDATE OR DELETE ON accommodation_events FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();--> statement-breakpoint
-- 4. The combination rule. The student's multiplier (1.00 without an accommodation), and the
--    effective time limit from a base (the course override's time limit, else the quiz's).
--    Same rule as effectiveTimeLimit() in src/lib/overrides.ts (unit-tested, and compared with
--    this function in tests/db-integrity.ts).
CREATE FUNCTION eduwave_time_multiplier(p_user uuid) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT a.time_multiplier FROM student_accommodations a WHERE a.user_id = p_user), 1.00)
$$;--> statement-breakpoint
CREATE FUNCTION eduwave_effective_time_limit(p_base integer, p_user uuid) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT ceil(p_base * eduwave_time_multiplier(p_user))::integer
$$;
