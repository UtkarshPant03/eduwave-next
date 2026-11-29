-- 0010_marking: rubrics and marking guides (versioned, frozen once used), per-criterion
-- results, and the optional marking workflow with an append-only state history (Phase 4, 4.9.0).
-- Additive and safe for existing data: every existing assignment gets marking_workflow = false
-- and no scheme; every existing submission gets marking_state = 'not_marked' (ignored while the
-- workflow is off) and marking_scheme_id = NULL. Grades, visibility and history are unchanged.
-- Plan and rollback: docs/DATABASE.md ("Plan for 0010_marking").
CREATE TYPE "public"."marking_scheme_kind" AS ENUM('rubric', 'guide');--> statement-breakpoint
CREATE TYPE "public"."marking_state" AS ENUM('not_marked', 'in_marking', 'in_review', 'ready_for_release', 'released');--> statement-breakpoint
CREATE TABLE "marking_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scheme_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"max_score" double precision,
	CONSTRAINT "marking_criteria_id_scheme_unique" UNIQUE("id","scheme_id"),
	CONSTRAINT "marking_criteria_position_check" CHECK ("marking_criteria"."position" >= 0),
	CONSTRAINT "marking_criteria_title_check" CHECK (length(btrim("marking_criteria"."title")) between 1 and 200),
	CONSTRAINT "marking_criteria_description_check" CHECK ("marking_criteria"."description" is null or length("marking_criteria"."description") <= 2000),
	CONSTRAINT "marking_criteria_max_check" CHECK ("marking_criteria"."max_score" is null or ("marking_criteria"."max_score" > 0 and "marking_criteria"."max_score" <= 1000 and "marking_criteria"."max_score" * 2 = floor("marking_criteria"."max_score" * 2)))
);
--> statement-breakpoint
CREATE TABLE "marking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"from_state" "marking_state" NOT NULL,
	"to_state" "marking_state" NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marking_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"criterion_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text NOT NULL,
	"points" double precision NOT NULL,
	CONSTRAINT "marking_levels_id_criterion_unique" UNIQUE("id","criterion_id"),
	CONSTRAINT "marking_levels_position_check" CHECK ("marking_levels"."position" >= 0),
	CONSTRAINT "marking_levels_description_check" CHECK (length(btrim("marking_levels"."description")) between 1 and 500),
	CONSTRAINT "marking_levels_points_check" CHECK ("marking_levels"."points" >= 0 and "marking_levels"."points" <= 1000 and "marking_levels"."points" * 2 = floor("marking_levels"."points" * 2))
);
--> statement-breakpoint
CREATE TABLE "marking_results" (
	"submission_id" uuid NOT NULL,
	"scheme_id" uuid NOT NULL,
	"criterion_id" uuid NOT NULL,
	"level_id" uuid,
	"score" double precision,
	"comment" text,
	CONSTRAINT "marking_results_submission_id_criterion_id_pk" PRIMARY KEY("submission_id","criterion_id"),
	CONSTRAINT "marking_results_one_value_check" CHECK (num_nonnulls("marking_results"."level_id", "marking_results"."score") = 1),
	CONSTRAINT "marking_results_score_check" CHECK ("marking_results"."score" is null or ("marking_results"."score" >= 0 and "marking_results"."score" * 2 = floor("marking_results"."score" * 2))),
	CONSTRAINT "marking_results_comment_check" CHECK ("marking_results"."comment" is null or length("marking_results"."comment") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "marking_schemes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"kind" "marking_scheme_kind" NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "marking_schemes_assignment_version_unique" UNIQUE("assignment_id","version"),
	CONSTRAINT "marking_schemes_id_assignment_unique" UNIQUE("id","assignment_id"),
	CONSTRAINT "marking_schemes_version_check" CHECK ("marking_schemes"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "marking_workflow" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "marking_scheme_id" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "marking_state" "marking_state" DEFAULT 'not_marked' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "marking_state_by" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "marking_state_at" timestamp with time zone;--> statement-breakpoint
-- Target of marking_results_submission_scheme_fk: created before that FK.
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_id_scheme_unique" UNIQUE("id","marking_scheme_id");--> statement-breakpoint
ALTER TABLE "marking_criteria" ADD CONSTRAINT "marking_criteria_scheme_id_marking_schemes_id_fk" FOREIGN KEY ("scheme_id") REFERENCES "public"."marking_schemes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_events" ADD CONSTRAINT "marking_events_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_events" ADD CONSTRAINT "marking_events_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_levels" ADD CONSTRAINT "marking_levels_criterion_id_marking_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "public"."marking_criteria"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_results" ADD CONSTRAINT "marking_results_submission_scheme_fk" FOREIGN KEY ("submission_id","scheme_id") REFERENCES "public"."submissions"("id","marking_scheme_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_results" ADD CONSTRAINT "marking_results_criterion_scheme_fk" FOREIGN KEY ("criterion_id","scheme_id") REFERENCES "public"."marking_criteria"("id","scheme_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_results" ADD CONSTRAINT "marking_results_level_criterion_fk" FOREIGN KEY ("level_id","criterion_id") REFERENCES "public"."marking_levels"("id","criterion_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_schemes" ADD CONSTRAINT "marking_schemes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marking_schemes" ADD CONSTRAINT "marking_schemes_assignment_same_course_fk" FOREIGN KEY ("assignment_id","course_id") REFERENCES "public"."assignments"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marking_criteria_scheme_id_index" ON "marking_criteria" USING btree ("scheme_id");--> statement-breakpoint
CREATE INDEX "marking_events_submission_id_created_at_index" ON "marking_events" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "marking_events_changed_by_index" ON "marking_events" USING btree ("changed_by");--> statement-breakpoint
CREATE INDEX "marking_levels_criterion_id_index" ON "marking_levels" USING btree ("criterion_id");--> statement-breakpoint
CREATE INDEX "marking_results_scheme_id_index" ON "marking_results" USING btree ("scheme_id");--> statement-breakpoint
CREATE INDEX "marking_results_level_id_index" ON "marking_results" USING btree ("level_id");--> statement-breakpoint
CREATE UNIQUE INDEX "marking_schemes_one_current_idx" ON "marking_schemes" USING btree ("assignment_id") WHERE "marking_schemes"."retired_at" is null;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_marking_state_by_users_id_fk" FOREIGN KEY ("marking_state_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_marking_scheme_fk" FOREIGN KEY ("marking_scheme_id","assignment_id") REFERENCES "public"."marking_schemes"("id","assignment_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submissions_marking_scheme_id_index" ON "submissions" USING btree ("marking_scheme_id");--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_marking_workflow_check" CHECK (not "assignments"."marking_workflow" or "assignments"."group_set_id" is null);--> statement-breakpoint
-- ===================== cross-table rules (triggers) =====================
-- 1. A scheme is for an individual assignment; once created its identity never changes, and
--    it can only be retired (once).
CREATE FUNCTION eduwave_marking_scheme_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM assignments WHERE id = NEW.assignment_id AND group_set_id IS NOT NULL) THEN
      RAISE EXCEPTION 'rubrics and marking guides are for individual assignments only' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.course_id <> OLD.course_id OR NEW.assignment_id <> OLD.assignment_id OR NEW.kind <> OLD.kind
     OR NEW.version <> OLD.version OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a marking scheme is never changed: save a new version instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at THEN
    RAISE EXCEPTION 'a retired marking scheme stays retired' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER marking_schemes_rules BEFORE INSERT OR UPDATE ON marking_schemes FOR EACH ROW EXECUTE FUNCTION eduwave_marking_scheme_rules();--> statement-breakpoint
-- 2. A scheme is "used" once any submission has been marked with it.
CREATE FUNCTION eduwave_marking_scheme_used(p_scheme uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM submissions WHERE marking_scheme_id = p_scheme)
      OR EXISTS (SELECT 1 FROM marking_results WHERE scheme_id = p_scheme)
$$;--> statement-breakpoint
-- 3. Criteria are never updated, and none is added to or deleted from a retired or used
--    scheme. A guide criterion has a maximum score; a rubric criterion has none (levels instead).
CREATE FUNCTION eduwave_marking_criteria_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_kind marking_scheme_kind;
  v_retired timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'criteria of a marking scheme are never changed: save a new version instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF eduwave_marking_scheme_used(OLD.scheme_id) THEN
      RAISE EXCEPTION 'this marking scheme has been used to mark work, so it is frozen' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  SELECT kind, retired_at INTO v_kind, v_retired FROM marking_schemes WHERE id = NEW.scheme_id;
  IF v_retired IS NOT NULL OR eduwave_marking_scheme_used(NEW.scheme_id) THEN
    RAISE EXCEPTION 'this marking scheme has been used to mark work (or retired), so it is frozen' USING ERRCODE = 'P0001';
  END IF;
  IF (v_kind = 'guide') <> (NEW.max_score IS NOT NULL) THEN
    RAISE EXCEPTION 'a marking guide criterion has a maximum score; a rubric criterion has levels instead' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER marking_criteria_frozen BEFORE INSERT OR UPDATE OR DELETE ON marking_criteria FOR EACH ROW EXECUTE FUNCTION eduwave_marking_criteria_frozen();--> statement-breakpoint
-- 4. Levels likewise; only rubric criteria have levels. (While a whole unused scheme is being
--    deleted, its criteria may already be gone when a level's turn comes: then it is allowed.)
CREATE FUNCTION eduwave_marking_levels_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_scheme uuid;
  v_kind marking_scheme_kind;
  v_retired timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'levels of a rubric are never changed: save a new version instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    SELECT scheme_id INTO v_scheme FROM marking_criteria WHERE id = OLD.criterion_id;
    IF v_scheme IS NOT NULL AND eduwave_marking_scheme_used(v_scheme) THEN
      RAISE EXCEPTION 'this rubric has been used to mark work, so it is frozen' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  SELECT c.scheme_id, s.kind, s.retired_at INTO v_scheme, v_kind, v_retired
  FROM marking_criteria c JOIN marking_schemes s ON s.id = c.scheme_id WHERE c.id = NEW.criterion_id;
  IF v_retired IS NOT NULL OR eduwave_marking_scheme_used(v_scheme) THEN
    RAISE EXCEPTION 'this rubric has been used to mark work (or retired), so it is frozen' USING ERRCODE = 'P0001';
  END IF;
  IF v_kind IS DISTINCT FROM 'rubric' THEN
    RAISE EXCEPTION 'only rubric criteria have levels' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER marking_levels_frozen BEFORE INSERT OR UPDATE OR DELETE ON marking_levels FOR EACH ROW EXECUTE FUNCTION eduwave_marking_levels_frozen();--> statement-breakpoint
-- 5. A rubric result names a level (and no score); a guide result a score between 0 and the
--    criterion's maximum (and no level). Which scheme, criterion and level: composite FKs.
CREATE FUNCTION eduwave_marking_result_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_kind marking_scheme_kind;
  v_max double precision;
BEGIN
  SELECT s.kind, c.max_score INTO v_kind, v_max
  FROM marking_criteria c JOIN marking_schemes s ON s.id = c.scheme_id
  WHERE c.id = NEW.criterion_id AND c.scheme_id = NEW.scheme_id;
  IF v_kind = 'rubric' AND (NEW.level_id IS NULL OR NEW.score IS NOT NULL) THEN
    RAISE EXCEPTION 'a rubric result names one level of the criterion' USING ERRCODE = 'P0001';
  END IF;
  IF v_kind = 'guide' AND (NEW.level_id IS NOT NULL OR NEW.score IS NULL OR NEW.score < 0 OR NEW.score > v_max) THEN
    RAISE EXCEPTION 'a marking guide score is between 0 and the criterion''s maximum' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER marking_results_rules BEFORE INSERT OR UPDATE ON marking_results FOR EACH ROW EXECUTE FUNCTION eduwave_marking_result_rules();--> statement-breakpoint
-- 6. Marking states: a new submission starts not marked; a change needs the workflow on and
--    names who made it; ready/released need a grade; released only from ready; released is final.
CREATE FUNCTION eduwave_marking_state_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.marking_state <> 'not_marked' THEN
      RAISE EXCEPTION 'a new submission starts as not marked' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.marking_state = OLD.marking_state THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM assignments WHERE id = NEW.assignment_id AND marking_workflow) THEN
    RAISE EXCEPTION 'the marking workflow is off for this assignment' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.marking_state_by IS NULL THEN
    RAISE EXCEPTION 'a marking state change must name who made it' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.marking_state = 'released' THEN
    RAISE EXCEPTION 'a released submission stays released' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.marking_state = 'released' AND OLD.marking_state <> 'ready_for_release' THEN
    RAISE EXCEPTION 'only a submission that is ready for release can be released' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.marking_state IN ('ready_for_release', 'released') AND NEW.grade IS NULL THEN
    RAISE EXCEPTION 'a submission needs a grade before it is ready for release' USING ERRCODE = 'P0001';
  END IF;
  NEW.marking_state_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER submissions_marking_state_rules BEFORE INSERT OR UPDATE OF marking_state ON submissions FOR EACH ROW EXECUTE FUNCTION eduwave_marking_state_rules();--> statement-breakpoint
-- 7. Every state change is kept (who, from, to, when): no code path can skip the history.
CREATE FUNCTION eduwave_marking_state_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.marking_state IS DISTINCT FROM OLD.marking_state THEN
    INSERT INTO marking_events (submission_id, from_state, to_state, changed_by)
    VALUES (NEW.id, OLD.marking_state, NEW.marking_state, NEW.marking_state_by);
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER submissions_marking_state_log AFTER UPDATE OF marking_state ON submissions FOR EACH ROW EXECUTE FUNCTION eduwave_marking_state_log();--> statement-breakpoint
CREATE TRIGGER marking_events_append_only BEFORE UPDATE OR DELETE ON marking_events FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();--> statement-breakpoint
-- 8. The workflow can't be switched off while a graded submission is unreleased (students
--    would suddenly see marks nobody released).
CREATE FUNCTION eduwave_marking_workflow_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.marking_workflow AND NOT NEW.marking_workflow AND EXISTS (
    SELECT 1 FROM submissions WHERE assignment_id = NEW.id AND grade IS NOT NULL AND marking_state <> 'released'
  ) THEN
    RAISE EXCEPTION 'the marking workflow can''t be switched off while graded submissions are unreleased' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER assignments_marking_workflow_rules BEFORE UPDATE OF marking_workflow ON assignments FOR EACH ROW EXECUTE FUNCTION eduwave_marking_workflow_rules();--> statement-breakpoint
-- 9. An assignment with a current rubric or guide can't become a group assignment.
CREATE FUNCTION eduwave_assignment_group_set_no_scheme() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.group_set_id IS NOT NULL AND EXISTS (SELECT 1 FROM marking_schemes WHERE assignment_id = NEW.id AND retired_at IS NULL) THEN
    RAISE EXCEPTION 'an assignment with a rubric or marking guide can''t become a group assignment' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER assignments_group_set_no_scheme BEFORE UPDATE OF group_set_id ON assignments FOR EACH ROW EXECUTE FUNCTION eduwave_assignment_group_set_no_scheme();
