-- 0008_completion_access: completion conditions, views, restrict access (activities and
-- sections) and course completion (Phase 3 P2, 4.7). Additive only: new enums, tables,
-- functions and triggers; no existing column or row is changed. Without a rule row an
-- activity completes as before (manual tick / submission) and nothing is restricted, so
-- every existing tick and progress number is unchanged. Plan and rollback: docs/DATABASE.md.
CREATE TYPE "public"."access_combine" AS ENUM('all', 'any');--> statement-breakpoint
CREATE TYPE "public"."access_condition_kind" AS ENUM('from_date', 'until_date', 'completion', 'grade');--> statement-breakpoint
CREATE TYPE "public"."access_display" AS ENUM('greyed', 'hidden');--> statement-breakpoint
CREATE TYPE "public"."access_target_kind" AS ENUM('section', 'resource', 'assignment', 'quiz', 'live');--> statement-breakpoint
CREATE TYPE "public"."activity_kind" AS ENUM('resource', 'assignment', 'quiz', 'live');--> statement-breakpoint
CREATE TYPE "public"."completion_condition" AS ENUM('manual', 'viewed', 'submitted', 'graded', 'min_grade');--> statement-breakpoint
CREATE TABLE "access_conditions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restriction_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"kind" "access_condition_kind" NOT NULL,
	"at" timestamp with time zone,
	"item_id" uuid,
	"min_percent" integer,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "access_conditions_shape_check" CHECK (coalesce(case "access_conditions"."kind"
        when 'from_date' then "access_conditions"."at" is not null and "access_conditions"."item_id" is null and "access_conditions"."min_percent" is null
        when 'until_date' then "access_conditions"."at" is not null and "access_conditions"."item_id" is null and "access_conditions"."min_percent" is null
        when 'completion' then "access_conditions"."at" is null and "access_conditions"."item_id" is not null and "access_conditions"."min_percent" is null
        when 'grade' then "access_conditions"."at" is null and "access_conditions"."item_id" is not null and "access_conditions"."min_percent" between 1 and 100
      end, false))
);
--> statement-breakpoint
CREATE TABLE "access_restrictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"target_kind" "access_target_kind" NOT NULL,
	"target_id" uuid NOT NULL,
	"combine" "access_combine" DEFAULT 'all' NOT NULL,
	"display" "access_display" DEFAULT 'greyed' NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_restrictions_targetId_unique" UNIQUE("target_id"),
	CONSTRAINT "access_restrictions_id_course_unique" UNIQUE("id","course_id")
);
--> statement-breakpoint
CREATE TABLE "activity_completion_rules" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"course_id" uuid NOT NULL,
	"item_kind" "activity_kind" NOT NULL,
	"condition" "completion_condition" NOT NULL,
	"min_percent" integer,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_completion_rules_condition_check" CHECK (case when "activity_completion_rules"."item_kind" in ('resource', 'live') then "activity_completion_rules"."condition" in ('manual', 'viewed')
        else "activity_completion_rules"."condition" in ('submitted', 'graded', 'min_grade') end),
	CONSTRAINT "activity_completion_rules_min_check" CHECK (("activity_completion_rules"."condition" = 'min_grade') = ("activity_completion_rules"."min_percent" is not null) and ("activity_completion_rules"."min_percent" is null or "activity_completion_rules"."min_percent" between 1 and 100))
);
--> statement-breakpoint
CREATE TABLE "activity_views" (
	"user_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_views_user_id_item_id_pk" PRIMARY KEY("user_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "course_completion_items" (
	"course_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"item_kind" "activity_kind" NOT NULL,
	CONSTRAINT "course_completion_items_course_id_item_id_pk" PRIMARY KEY("course_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "course_completion_settings" (
	"course_id" uuid PRIMARY KEY NOT NULL,
	"min_total_percent" integer,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_completion_settings_min_check" CHECK ("course_completion_settings"."min_total_percent" is null or "course_completion_settings"."min_total_percent" between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "course_completions" (
	"course_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_completions_course_id_user_id_pk" PRIMARY KEY("course_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "access_conditions" ADD CONSTRAINT "access_conditions_restriction_same_course_fk" FOREIGN KEY ("restriction_id","course_id") REFERENCES "public"."access_restrictions"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_restrictions" ADD CONSTRAINT "access_restrictions_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_restrictions" ADD CONSTRAINT "access_restrictions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_completion_rules" ADD CONSTRAINT "activity_completion_rules_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_completion_rules" ADD CONSTRAINT "activity_completion_rules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_views" ADD CONSTRAINT "activity_views_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_views" ADD CONSTRAINT "activity_views_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_completion_items" ADD CONSTRAINT "course_completion_items_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_completion_settings" ADD CONSTRAINT "course_completion_settings_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_completion_settings" ADD CONSTRAINT "course_completion_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_conditions_restriction_id_index" ON "access_conditions" USING btree ("restriction_id");--> statement-breakpoint
CREATE INDEX "access_conditions_item_id_index" ON "access_conditions" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "access_restrictions_course_id_index" ON "access_restrictions" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "activity_completion_rules_course_id_index" ON "activity_completion_rules" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "activity_views_course_id_user_id_index" ON "activity_views" USING btree ("course_id","user_id");--> statement-breakpoint
CREATE INDEX "course_completions_user_id_index" ON "course_completions" USING btree ("user_id");--> statement-breakpoint
-- The kind of an activity (or section) of a course, or NULL if the id isn't one of the course's.
CREATE FUNCTION eduwave_activity_kind(p_course uuid, p_id uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM resources WHERE id = p_id AND course_id = p_course) THEN 'resource'
    WHEN EXISTS (SELECT 1 FROM assignments WHERE id = p_id AND course_id = p_course) THEN 'assignment'
    WHEN EXISTS (SELECT 1 FROM quizzes WHERE id = p_id AND course_id = p_course) THEN 'quiz'
    WHEN EXISTS (SELECT 1 FROM live_sessions WHERE id = p_id AND course_id = p_course) THEN 'live'
    WHEN EXISTS (SELECT 1 FROM sections WHERE id = p_id AND course_id = p_course) THEN 'section'
  END
$$;--> statement-breakpoint
-- Rules, views and course-completion requirements name a real activity of the SAME course, of the stated kind.
CREATE FUNCTION eduwave_activity_ref_valid() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text := eduwave_activity_kind(NEW.course_id, NEW.item_id);
BEGIN
  IF TG_TABLE_NAME = 'activity_views' THEN
    IF k IS NULL OR k NOT IN ('resource', 'live') THEN
      RAISE EXCEPTION 'view item % is not a material or live class of course %', NEW.item_id, NEW.course_id USING ERRCODE = 'P0001';
    END IF;
  ELSIF k IS NULL OR k <> NEW.item_kind::text THEN
    RAISE EXCEPTION '% item % is not a % of course %', TG_TABLE_NAME, NEW.item_id, NEW.item_kind, NEW.course_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER activity_completion_rules_item_valid BEFORE INSERT OR UPDATE ON activity_completion_rules FOR EACH ROW EXECUTE FUNCTION eduwave_activity_ref_valid();--> statement-breakpoint
CREATE TRIGGER activity_views_item_valid BEFORE INSERT OR UPDATE ON activity_views FOR EACH ROW EXECUTE FUNCTION eduwave_activity_ref_valid();--> statement-breakpoint
CREATE TRIGGER course_completion_items_item_valid BEFORE INSERT OR UPDATE ON course_completion_items FOR EACH ROW EXECUTE FUNCTION eduwave_activity_ref_valid();--> statement-breakpoint
-- A restriction's target is an activity or section of its course, and never changes.
CREATE FUNCTION eduwave_access_target_valid() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.target_id <> OLD.target_id OR NEW.course_id <> OLD.course_id OR NEW.target_kind <> OLD.target_kind) THEN
    RAISE EXCEPTION 'a restriction''s target can''t change' USING ERRCODE = 'P0001';
  END IF;
  IF eduwave_activity_kind(NEW.course_id, NEW.target_id) IS DISTINCT FROM NEW.target_kind::text THEN
    RAISE EXCEPTION 'restriction target % is not a % of course %', NEW.target_id, NEW.target_kind, NEW.course_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER access_restrictions_target_valid BEFORE INSERT OR UPDATE ON access_restrictions FOR EACH ROW EXECUTE FUNCTION eduwave_access_target_valid();--> statement-breakpoint
-- A condition's activity belongs to the same course (grade conditions: an assignment or a
-- quiz) and isn't the restriction's own target. Takes the course's restriction lock, so two
-- concurrent saves can't each add half of a cycle.
CREATE FUNCTION eduwave_access_condition_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('eduwave_access:' || NEW.course_id::text));
  IF NEW.item_id IS NOT NULL THEN
    k := eduwave_activity_kind(NEW.course_id, NEW.item_id);
    IF k IS NULL OR k = 'section' THEN
      RAISE EXCEPTION 'access condition item % is not an activity of course %', NEW.item_id, NEW.course_id USING ERRCODE = 'P0001';
    END IF;
    IF NEW.kind = 'grade' AND k NOT IN ('assignment', 'quiz') THEN
      RAISE EXCEPTION 'a grade condition needs an assignment or a quiz' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM access_restrictions WHERE id = NEW.restriction_id AND target_id = NEW.item_id) THEN
      RAISE EXCEPTION 'an access condition can''t depend on its own target' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER access_conditions_rules BEFORE INSERT OR UPDATE ON access_conditions FOR EACH ROW EXECUTE FUNCTION eduwave_access_condition_rules();--> statement-breakpoint
-- True if the course's dependency graph has a cycle. Edges: "target needs item" (conditions)
-- and "activity needs its section". Every cycle passes through a restriction target, so the
-- walk starts there.
CREATE FUNCTION eduwave_access_cycle(p_course uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH RECURSIVE edges(src, dst) AS (
    SELECT r.target_id, c.item_id FROM access_restrictions r JOIN access_conditions c ON c.restriction_id = r.id
      WHERE r.course_id = p_course AND c.item_id IS NOT NULL
    UNION SELECT id, section_id FROM resources WHERE course_id = p_course AND section_id IS NOT NULL
    UNION SELECT id, section_id FROM assignments WHERE course_id = p_course AND section_id IS NOT NULL
    UNION SELECT id, section_id FROM quizzes WHERE course_id = p_course AND section_id IS NOT NULL
    UNION SELECT id, section_id FROM live_sessions WHERE course_id = p_course AND section_id IS NOT NULL
  ), walk(node, path, cycle) AS (
    SELECT e.dst, ARRAY[e.src, e.dst], e.src = e.dst FROM edges e
      WHERE e.src IN (SELECT target_id FROM access_restrictions WHERE course_id = p_course)
    UNION ALL
    SELECT e.dst, w.path || e.dst, e.dst = ANY(w.path) FROM walk w JOIN edges e ON e.src = w.node WHERE NOT w.cycle
  )
  SELECT EXISTS (SELECT 1 FROM walk WHERE cycle)
$$;--> statement-breakpoint
CREATE FUNCTION eduwave_access_no_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF eduwave_access_cycle(NEW.course_id) THEN
    RAISE EXCEPTION 'access restrictions of course % would form a cycle', NEW.course_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER access_conditions_no_cycle AFTER INSERT OR UPDATE ON access_conditions FOR EACH ROW EXECUTE FUNCTION eduwave_access_no_cycle();--> statement-breakpoint
-- A course completion is recorded once: never changed or deleted (same maintenance switch as the audit log).
CREATE TRIGGER course_completions_append_only BEFORE UPDATE OR DELETE ON course_completions FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();--> statement-breakpoint
-- Deleting an activity or a section (by any path) removes what points at it.
CREATE FUNCTION eduwave_delete_access_refs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM access_conditions WHERE item_id = OLD.id;
  DELETE FROM access_restrictions WHERE target_id = OLD.id;
  DELETE FROM activity_completion_rules WHERE item_id = OLD.id;
  DELETE FROM activity_views WHERE item_id = OLD.id;
  DELETE FROM course_completion_items WHERE item_id = OLD.id;
  RETURN OLD;
END $$;--> statement-breakpoint
CREATE TRIGGER resources_access_cleanup AFTER DELETE ON resources FOR EACH ROW EXECUTE FUNCTION eduwave_delete_access_refs();--> statement-breakpoint
CREATE TRIGGER assignments_access_cleanup AFTER DELETE ON assignments FOR EACH ROW EXECUTE FUNCTION eduwave_delete_access_refs();--> statement-breakpoint
CREATE TRIGGER quizzes_access_cleanup AFTER DELETE ON quizzes FOR EACH ROW EXECUTE FUNCTION eduwave_delete_access_refs();--> statement-breakpoint
CREATE TRIGGER live_sessions_access_cleanup AFTER DELETE ON live_sessions FOR EACH ROW EXECUTE FUNCTION eduwave_delete_access_refs();--> statement-breakpoint
CREATE TRIGGER sections_access_cleanup AFTER DELETE ON sections FOR EACH ROW EXECUTE FUNCTION eduwave_delete_access_refs();
