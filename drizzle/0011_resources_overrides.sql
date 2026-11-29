-- 0011_resources_overrides: pages, folders and labels as resource kinds, quiz review options,
-- per-student/per-group quiz overrides and assignment extensions with append-only history, and
-- students' course activity events for participation reports (Phase 4, 4.10.0).
-- Additive and safe for existing data: every existing resource becomes kind 'material' (its URL
-- or file is unchanged and materials keep the "exactly one of URL or file" rule); every existing
-- quiz gets the default review options, which reproduce the pre-4.10 behaviour; no override,
-- extension or event exists, so every deadline, timer and attempt limit is unchanged.
-- Plan and rollback: docs/DATABASE.md ("Plan for 0011_resources_overrides").
CREATE TYPE "public"."activity_event_kind" AS ENUM('course_viewed', 'resource_viewed', 'file_downloaded', 'quiz_started', 'quiz_submitted', 'assignment_submitted', 'post_created');--> statement-breakpoint
CREATE TYPE "public"."quiz_review_item" AS ENUM('score', 'responses', 'marks', 'answers', 'explanations');--> statement-breakpoint
CREATE TYPE "public"."resource_kind" AS ENUM('material', 'page', 'folder', 'label');--> statement-breakpoint
CREATE TABLE "activity_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"item_id" uuid,
	"kind" "activity_event_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignment_extensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"user_id" uuid,
	"group_id" uuid,
	"due_at" timestamp with time zone,
	"late_days" integer,
	"reason" text NOT NULL,
	"set_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_extensions_target_unique" UNIQUE NULLS NOT DISTINCT("assignment_id","user_id","group_id"),
	CONSTRAINT "assignment_extensions_target_check" CHECK (num_nonnulls("assignment_extensions"."user_id", "assignment_extensions"."group_id") = 1),
	CONSTRAINT "assignment_extensions_late_check" CHECK ("assignment_extensions"."late_days" is null or "assignment_extensions"."late_days" between 0 and 60),
	CONSTRAINT "assignment_extensions_reason_check" CHECK (length(btrim("assignment_extensions"."reason")) between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "override_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"quiz_id" uuid,
	"assignment_id" uuid,
	"user_id" uuid,
	"group_id" uuid,
	"old_values" jsonb,
	"new_values" jsonb NOT NULL,
	"reason" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "override_events_target_check" CHECK (num_nonnulls("override_events"."quiz_id", "override_events"."assignment_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "quiz_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"quiz_id" uuid NOT NULL,
	"user_id" uuid,
	"group_id" uuid,
	"time_limit_minutes" integer,
	"opens_at" timestamp with time zone,
	"deadline" timestamp with time zone,
	"max_attempts" integer,
	"reason" text NOT NULL,
	"set_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_overrides_target_unique" UNIQUE NULLS NOT DISTINCT("quiz_id","user_id","group_id"),
	CONSTRAINT "quiz_overrides_target_check" CHECK (num_nonnulls("quiz_overrides"."user_id", "quiz_overrides"."group_id") = 1),
	CONSTRAINT "quiz_overrides_time_limit_check" CHECK ("quiz_overrides"."time_limit_minutes" is null or "quiz_overrides"."time_limit_minutes" between 1 and 1440),
	CONSTRAINT "quiz_overrides_attempts_check" CHECK ("quiz_overrides"."max_attempts" is null or "quiz_overrides"."max_attempts" between 1 and 10),
	CONSTRAINT "quiz_overrides_opens_check" CHECK ("quiz_overrides"."opens_at" is null or "quiz_overrides"."deadline" is null or "quiz_overrides"."opens_at" < "quiz_overrides"."deadline"),
	CONSTRAINT "quiz_overrides_reason_check" CHECK (length(btrim("quiz_overrides"."reason")) between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "resource_files" (
	"resource_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "resource_files_resource_id_file_id_pk" PRIMARY KEY("resource_id","file_id"),
	CONSTRAINT "resource_files_fileId_unique" UNIQUE("file_id"),
	CONSTRAINT "resource_files_position_check" CHECK ("resource_files"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "resources" DROP CONSTRAINT "resources_url_xor_file_check";--> statement-breakpoint
ALTER TABLE "quizzes" ADD COLUMN "review_immediate" "quiz_review_item"[] DEFAULT '{score,responses}'::quiz_review_item[] NOT NULL;--> statement-breakpoint
ALTER TABLE "quizzes" ADD COLUMN "review_after_close" "quiz_review_item"[] DEFAULT '{score,responses,marks,answers,explanations}'::quiz_review_item[] NOT NULL;--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN "kind" "resource_kind" DEFAULT 'material' NOT NULL;--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN "body" text;--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_id_course_unique" UNIQUE("id","course_id");--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_extensions" ADD CONSTRAINT "assignment_extensions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_extensions" ADD CONSTRAINT "assignment_extensions_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_extensions" ADD CONSTRAINT "assignment_extensions_assignment_same_course_fk" FOREIGN KEY ("assignment_id","course_id") REFERENCES "public"."assignments"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_extensions" ADD CONSTRAINT "assignment_extensions_group_same_course_fk" FOREIGN KEY ("group_id","course_id") REFERENCES "public"."course_groups"("id","course_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "override_events" ADD CONSTRAINT "override_events_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_overrides" ADD CONSTRAINT "quiz_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_overrides" ADD CONSTRAINT "quiz_overrides_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_overrides" ADD CONSTRAINT "quiz_overrides_quiz_same_course_fk" FOREIGN KEY ("quiz_id","course_id") REFERENCES "public"."quizzes"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_overrides" ADD CONSTRAINT "quiz_overrides_group_same_course_fk" FOREIGN KEY ("group_id","course_id") REFERENCES "public"."course_groups"("id","course_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_files" ADD CONSTRAINT "resource_files_resource_same_course_fk" FOREIGN KEY ("resource_id","course_id") REFERENCES "public"."resources"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_files" ADD CONSTRAINT "resource_files_file_same_course_fk" FOREIGN KEY ("file_id","course_id") REFERENCES "public"."files"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_events_course_id_created_at_index" ON "activity_events" USING btree ("course_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_events_course_id_user_id_created_at_index" ON "activity_events" USING btree ("course_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_events_item_id_index" ON "activity_events" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "assignment_extensions_user_id_index" ON "assignment_extensions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "assignment_extensions_group_id_index" ON "assignment_extensions" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "assignment_extensions_course_id_index" ON "assignment_extensions" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "override_events_course_id_created_at_index" ON "override_events" USING btree ("course_id","created_at");--> statement-breakpoint
CREATE INDEX "quiz_overrides_user_id_index" ON "quiz_overrides" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "quiz_overrides_group_id_index" ON "quiz_overrides" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "quiz_overrides_course_id_index" ON "quiz_overrides" USING btree ("course_id");--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_kind_shape_check" CHECK (coalesce(case "resources"."kind"::text
        when 'material' then num_nonnulls("resources"."url", "resources"."file_id") = 1 and "resources"."body" is null
        when 'page' then "resources"."url" is null and "resources"."file_id" is null and length("resources"."body") between 1 and 100000
        else "resources"."url" is null and "resources"."file_id" is null and "resources"."body" is null
      end, false));
--> statement-breakpoint
-- ===================== cross-table rules (triggers) =====================
-- 1. A resource's kind never changes (a folder's files and a page's body depend on it).
CREATE FUNCTION eduwave_resource_kind_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'a resource''s kind can''t change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER resources_kind_fixed BEFORE UPDATE OF kind ON resources FOR EACH ROW EXECUTE FUNCTION eduwave_resource_kind_fixed();--> statement-breakpoint
-- 2. Folder files belong to a folder (the composite FKs keep folder and file in the same course),
--    and a file used elsewhere (a material, a submission, feedback) can't be linked into a folder.
CREATE FUNCTION eduwave_resource_files_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM resources WHERE id = NEW.resource_id AND kind = 'folder') THEN
    RAISE EXCEPTION 'files can only be added to a folder' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM resources WHERE file_id = NEW.file_id)
     OR EXISTS (SELECT 1 FROM submission_files WHERE file_id = NEW.file_id)
     OR EXISTS (SELECT 1 FROM feedback_files WHERE file_id = NEW.file_id)
     OR EXISTS (SELECT 1 FROM submissions WHERE file_id = NEW.file_id) THEN
    RAISE EXCEPTION 'this file is already used elsewhere' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER resource_files_rules BEFORE INSERT OR UPDATE ON resource_files FOR EACH ROW EXECUTE FUNCTION eduwave_resource_files_rules();--> statement-breakpoint
-- 3. Removing a folder file (or the whole folder, by any path) deletes the stored file, unless
--    something else still uses it.
CREATE FUNCTION eduwave_resource_file_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM files f WHERE f.id = OLD.file_id
    AND NOT EXISTS (SELECT 1 FROM resource_files rf WHERE rf.file_id = f.id)
    AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.file_id = f.id)
    AND NOT EXISTS (SELECT 1 FROM submission_files sf WHERE sf.file_id = f.id)
    AND NOT EXISTS (SELECT 1 FROM feedback_files ff WHERE ff.file_id = f.id)
    AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.file_id = f.id);
  RETURN OLD;
END $$;--> statement-breakpoint
CREATE TRIGGER resource_files_cleanup AFTER DELETE ON resource_files FOR EACH ROW EXECUTE FUNCTION eduwave_resource_file_cleanup();--> statement-breakpoint
-- 4. Labels never complete: no completion rule, tick, course-completion requirement or
--    completion condition may name one.
CREATE FUNCTION eduwave_not_label() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'access_conditions' THEN
    IF NEW.kind::text <> 'completion' THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.item_id IS NOT NULL AND EXISTS (SELECT 1 FROM resources WHERE id = NEW.item_id AND kind = 'label') THEN
    RAISE EXCEPTION 'a label has no completion (%)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER activity_completion_rules_not_label BEFORE INSERT OR UPDATE ON activity_completion_rules FOR EACH ROW EXECUTE FUNCTION eduwave_not_label();--> statement-breakpoint
CREATE TRIGGER completions_not_label BEFORE INSERT OR UPDATE ON completions FOR EACH ROW EXECUTE FUNCTION eduwave_not_label();--> statement-breakpoint
CREATE TRIGGER course_completion_items_not_label BEFORE INSERT OR UPDATE ON course_completion_items FOR EACH ROW EXECUTE FUNCTION eduwave_not_label();--> statement-breakpoint
CREATE TRIGGER access_conditions_not_label BEFORE INSERT OR UPDATE ON access_conditions FOR EACH ROW EXECUTE FUNCTION eduwave_not_label();--> statement-breakpoint
-- 5. What a student's overrides change (NULL = the item's own value). The student's own row
--    wins field by field; otherwise the most generous value of the groups they are in.
CREATE FUNCTION eduwave_quiz_override(p_quiz uuid, p_user uuid)
RETURNS TABLE (opens_at timestamptz, deadline timestamptz, time_limit_minutes integer, max_attempts integer)
LANGUAGE sql STABLE AS $$
  SELECT coalesce(u.opens_at, g.opens_at), coalesce(u.deadline, g.deadline),
         coalesce(u.time_limit_minutes, g.time_limit_minutes), coalesce(u.max_attempts, g.max_attempts)
  FROM (
    SELECT min(o.opens_at) AS opens_at, max(o.deadline) AS deadline, max(o.time_limit_minutes) AS time_limit_minutes, max(o.max_attempts) AS max_attempts
    FROM quiz_overrides o
    JOIN group_members m ON m.group_id = o.group_id AND m.user_id = p_user
    WHERE o.quiz_id = p_quiz
  ) g
  LEFT JOIN quiz_overrides u ON u.quiz_id = p_quiz AND u.user_id = p_user
$$;--> statement-breakpoint
CREATE FUNCTION eduwave_assignment_extension(p_assignment uuid, p_user uuid)
RETURNS TABLE (due_at timestamptz, late_days integer)
LANGUAGE sql STABLE AS $$
  SELECT coalesce(u.due_at, g.due_at), coalesce(u.late_days, g.late_days)
  FROM (
    SELECT max(e.due_at) AS due_at, max(e.late_days) AS late_days
    FROM assignment_extensions e
    JOIN group_members m ON m.group_id = e.group_id AND m.user_id = p_user
    WHERE e.assignment_id = p_assignment
  ) g
  LEFT JOIN assignment_extensions u ON u.assignment_id = p_assignment AND u.user_id = p_user
$$;--> statement-breakpoint
-- 6. Starting an attempt uses the student's overridden opening, deadline and attempt limit.
--    (Replaces the 0005 version; new: an attempt can't start after the (overridden) deadline.)
CREATE OR REPLACE FUNCTION eduwave_attempt_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  q record;
  o record;
  v_max integer;
BEGIN
  SELECT max_attempts, opens_at, deadline INTO q FROM quizzes WHERE id = NEW.quiz_id;
  SELECT * INTO o FROM eduwave_quiz_override(NEW.quiz_id, NEW.student_id);
  v_max := coalesce(o.max_attempts, q.max_attempts);
  IF NEW.attempt_number > v_max THEN
    RAISE EXCEPTION 'attempt % exceeds the maximum of % attempts for this quiz', NEW.attempt_number, v_max USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.attempt_number IS DISTINCT FROM OLD.attempt_number OR NEW.quiz_id IS DISTINCT FROM OLD.quiz_id THEN
      RAISE EXCEPTION 'an attempt''s number and quiz can''t be changed' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF coalesce(o.opens_at, q.opens_at) IS NOT NULL AND NEW.started_at < coalesce(o.opens_at, q.opens_at) THEN
    RAISE EXCEPTION 'this quiz has not opened yet' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.started_at > coalesce(o.deadline, q.deadline) THEN
    RAISE EXCEPTION 'the deadline of this quiz has passed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- 7. A quiz's limit can't drop below an attempt a student made (students with their own
--    higher limit are measured against that). Replaces the 0005 version.
CREATE OR REPLACE FUNCTION eduwave_max_attempts_used() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM attempts a
    WHERE a.quiz_id = NEW.id
      AND a.attempt_number > coalesce((SELECT o.max_attempts FROM eduwave_quiz_override(NEW.id, a.student_id) o), NEW.max_attempts)
  ) THEN
    RAISE EXCEPTION 'max attempts % is below an attempt a student has already made', NEW.max_attempts USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- 8. An override or extension names a student enrolled in the course (or a group of the course,
--    by FK); its target never changes; changes are stamped with the time.
CREATE FUNCTION eduwave_override_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.course_id IS DISTINCT FROM OLD.course_id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.group_id IS DISTINCT FROM OLD.group_id THEN
      RAISE EXCEPTION 'an override''s target can''t change' USING ERRCODE = 'P0001';
    END IF;
    IF TG_TABLE_NAME = 'quiz_overrides' THEN
      IF NEW.quiz_id IS DISTINCT FROM OLD.quiz_id THEN
        RAISE EXCEPTION 'an override''s target can''t change' USING ERRCODE = 'P0001';
      END IF;
    ELSIF NEW.assignment_id IS DISTINCT FROM OLD.assignment_id THEN
      RAISE EXCEPTION 'an override''s target can''t change' USING ERRCODE = 'P0001';
    END IF;
    NEW.updated_at := now();
  END IF;
  IF NEW.user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM enrollments e JOIN users u ON u.id = e.user_id
    WHERE e.course_id = NEW.course_id AND e.user_id = NEW.user_id AND u.role = 'student'
  ) THEN
    RAISE EXCEPTION 'an override needs a student enrolled in the course' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER quiz_overrides_rules BEFORE INSERT OR UPDATE ON quiz_overrides FOR EACH ROW EXECUTE FUNCTION eduwave_override_rules();--> statement-breakpoint
CREATE TRIGGER assignment_extensions_rules BEFORE INSERT OR UPDATE ON assignment_extensions FOR EACH ROW EXECUTE FUNCTION eduwave_override_rules();--> statement-breakpoint
-- 9. Every insert and change is copied into override_events (who, old, new, reason, when).
CREATE FUNCTION eduwave_override_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_TABLE_NAME = 'quiz_overrides' THEN
    v_new := jsonb_build_object('time_limit_minutes', NEW.time_limit_minutes, 'opens_at', NEW.opens_at, 'deadline', NEW.deadline, 'max_attempts', NEW.max_attempts);
    IF TG_OP = 'UPDATE' THEN
      v_old := jsonb_build_object('time_limit_minutes', OLD.time_limit_minutes, 'opens_at', OLD.opens_at, 'deadline', OLD.deadline, 'max_attempts', OLD.max_attempts);
    END IF;
    INSERT INTO override_events (course_id, quiz_id, user_id, group_id, old_values, new_values, reason, changed_by)
    VALUES (NEW.course_id, NEW.quiz_id, NEW.user_id, NEW.group_id, v_old, v_new, NEW.reason, NEW.set_by);
  ELSE
    v_new := jsonb_build_object('due_at', NEW.due_at, 'late_days', NEW.late_days);
    IF TG_OP = 'UPDATE' THEN
      v_old := jsonb_build_object('due_at', OLD.due_at, 'late_days', OLD.late_days);
    END IF;
    INSERT INTO override_events (course_id, assignment_id, user_id, group_id, old_values, new_values, reason, changed_by)
    VALUES (NEW.course_id, NEW.assignment_id, NEW.user_id, NEW.group_id, v_old, v_new, NEW.reason, NEW.set_by);
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER quiz_overrides_history AFTER INSERT OR UPDATE ON quiz_overrides FOR EACH ROW EXECUTE FUNCTION eduwave_override_history();--> statement-breakpoint
CREATE TRIGGER assignment_extensions_history AFTER INSERT OR UPDATE ON assignment_extensions FOR EACH ROW EXECUTE FUNCTION eduwave_override_history();--> statement-breakpoint
CREATE TRIGGER override_events_append_only BEFORE UPDATE OR DELETE ON override_events FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();--> statement-breakpoint
-- 10. An override can't leave a student with fewer attempts than they have already made.
CREATE FUNCTION eduwave_quiz_override_attempts_used() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM attempts a JOIN quizzes q ON q.id = a.quiz_id
    WHERE a.quiz_id = NEW.quiz_id
      AND (a.student_id = NEW.user_id OR a.student_id IN (SELECT m.user_id FROM group_members m WHERE m.group_id = NEW.group_id))
      AND a.attempt_number > coalesce((SELECT o.max_attempts FROM eduwave_quiz_override(NEW.quiz_id, a.student_id) o), q.max_attempts)
  ) THEN
    RAISE EXCEPTION 'a student has already made more attempts than this would allow' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER quiz_overrides_attempts_used AFTER INSERT OR UPDATE ON quiz_overrides FOR EACH ROW EXECUTE FUNCTION eduwave_quiz_override_attempts_used();--> statement-breakpoint
-- 11. Activity events are never edited (old ones may be deleted: retention, open decision D7).
CREATE TRIGGER activity_events_append_only BEFORE UPDATE ON activity_events FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();
