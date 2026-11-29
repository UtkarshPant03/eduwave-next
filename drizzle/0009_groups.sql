-- 0009_groups: group sets, groups and members; group assignments with one submission per
-- group; individual grades with a reason; group conditions in restrict access (Phase 4, 4.8.0).
-- Additive and safe for existing data: every existing assignment stays individual
-- (group_set_id NULL), existing submissions and versions keep their rows unchanged
-- (submitted_by NULL = the submission's own student), existing grade history gets reason NULL.
-- The access_conditions shape CHECK compares kind as text because the two new enum values
-- are added in this same transaction. Plan and rollback: docs/DATABASE.md ("Plan for 0009_groups").
ALTER TYPE "public"."access_condition_kind" ADD VALUE 'group';--> statement-breakpoint
ALTER TYPE "public"."access_condition_kind" ADD VALUE 'group_set';--> statement-breakpoint
CREATE TABLE "course_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"group_set_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_groups_groupSetId_name_unique" UNIQUE("group_set_id","name"),
	CONSTRAINT "course_groups_id_set_unique" UNIQUE("id","group_set_id"),
	CONSTRAINT "course_groups_id_course_unique" UNIQUE("id","course_id"),
	CONSTRAINT "course_groups_name_check" CHECK (length(btrim("course_groups"."name")) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "group_members" (
	"group_id" uuid NOT NULL,
	"group_set_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id"),
	CONSTRAINT "group_members_one_group_per_set" UNIQUE("group_set_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "group_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_sets_courseId_name_unique" UNIQUE("course_id","name"),
	CONSTRAINT "group_sets_id_course_unique" UNIQUE("id","course_id"),
	CONSTRAINT "group_sets_name_check" CHECK (length(btrim("group_sets"."name")) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "group_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assignment_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"grade" integer,
	"feedback" text,
	"graded_at" timestamp with time zone,
	"graded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_submissions_assignmentId_groupId_unique" UNIQUE("assignment_id","group_id"),
	CONSTRAINT "group_submissions_grade_check" CHECK ("group_submissions"."grade" is null or "group_submissions"."grade" >= 0)
);
--> statement-breakpoint
ALTER TABLE "access_conditions" DROP CONSTRAINT "access_conditions_shape_check";--> statement-breakpoint
ALTER TABLE "submission_versions" ALTER COLUMN "submission_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "access_conditions" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "access_conditions" ADD COLUMN "group_set_id" uuid;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "group_set_id" uuid;--> statement-breakpoint
ALTER TABLE "grade_events" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "submission_versions" ADD COLUMN "group_submission_id" uuid;--> statement-breakpoint
ALTER TABLE "submission_versions" ADD COLUMN "submitted_by" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "group_submission_id" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "individual_grade" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "course_groups" ADD CONSTRAINT "course_groups_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_groups" ADD CONSTRAINT "course_groups_set_same_course_fk" FOREIGN KEY ("group_set_id","course_id") REFERENCES "public"."group_sets"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_same_set_fk" FOREIGN KEY ("group_id","group_set_id") REFERENCES "public"."course_groups"("id","group_set_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_set_same_course_fk" FOREIGN KEY ("group_set_id","course_id") REFERENCES "public"."group_sets"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_enrolled_fk" FOREIGN KEY ("course_id","user_id") REFERENCES "public"."enrollments"("course_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_sets" ADD CONSTRAINT "group_sets_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_submissions" ADD CONSTRAINT "group_submissions_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_submissions" ADD CONSTRAINT "group_submissions_group_id_course_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."course_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_submissions" ADD CONSTRAINT "group_submissions_graded_by_users_id_fk" FOREIGN KEY ("graded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "course_groups_course_id_index" ON "course_groups" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "group_members_user_id_index" ON "group_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "group_submissions_group_id_index" ON "group_submissions" USING btree ("group_id");--> statement-breakpoint
ALTER TABLE "access_conditions" ADD CONSTRAINT "access_conditions_group_same_course_fk" FOREIGN KEY ("group_id","course_id") REFERENCES "public"."course_groups"("id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_conditions" ADD CONSTRAINT "access_conditions_group_set_same_course_fk" FOREIGN KEY ("group_set_id","course_id") REFERENCES "public"."group_sets"("id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_group_set_same_course_fk" FOREIGN KEY ("group_set_id","course_id") REFERENCES "public"."group_sets"("id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_versions" ADD CONSTRAINT "submission_versions_group_submission_id_group_submissions_id_fk" FOREIGN KEY ("group_submission_id") REFERENCES "public"."group_submissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_versions" ADD CONSTRAINT "submission_versions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_group_submission_id_group_submissions_id_fk" FOREIGN KEY ("group_submission_id") REFERENCES "public"."group_submissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_conditions_group_id_index" ON "access_conditions" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "access_conditions_group_set_id_index" ON "access_conditions" USING btree ("group_set_id");--> statement-breakpoint
CREATE INDEX "submissions_group_submission_id_index" ON "submissions" USING btree ("group_submission_id");--> statement-breakpoint
ALTER TABLE "submission_versions" ADD CONSTRAINT "submission_versions_group_number_unique" UNIQUE("group_submission_id","version_number");--> statement-breakpoint
ALTER TABLE "access_conditions" ADD CONSTRAINT "access_conditions_shape_check" CHECK (coalesce(case "access_conditions"."kind"::text
        when 'from_date' then "access_conditions"."at" is not null and "access_conditions"."item_id" is null and "access_conditions"."min_percent" is null and "access_conditions"."group_id" is null and "access_conditions"."group_set_id" is null
        when 'until_date' then "access_conditions"."at" is not null and "access_conditions"."item_id" is null and "access_conditions"."min_percent" is null and "access_conditions"."group_id" is null and "access_conditions"."group_set_id" is null
        when 'completion' then "access_conditions"."at" is null and "access_conditions"."item_id" is not null and "access_conditions"."min_percent" is null and "access_conditions"."group_id" is null and "access_conditions"."group_set_id" is null
        when 'grade' then "access_conditions"."at" is null and "access_conditions"."item_id" is not null and "access_conditions"."min_percent" between 1 and 100 and "access_conditions"."group_id" is null and "access_conditions"."group_set_id" is null
        when 'group' then "access_conditions"."at" is null and "access_conditions"."item_id" is null and "access_conditions"."min_percent" is null and "access_conditions"."group_id" is not null and "access_conditions"."group_set_id" is null
        when 'group_set' then "access_conditions"."at" is null and "access_conditions"."item_id" is null and "access_conditions"."min_percent" is null and "access_conditions"."group_id" is null and "access_conditions"."group_set_id" is not null
      end, false));--> statement-breakpoint
ALTER TABLE "grade_events" ADD CONSTRAINT "grade_events_reason_check" CHECK ("grade_events"."reason" is null or length("grade_events"."reason") <= 1000);--> statement-breakpoint
ALTER TABLE "submission_versions" ADD CONSTRAINT "submission_versions_owner_check" CHECK (num_nonnulls("submission_versions"."submission_id", "submission_versions"."group_submission_id") = 1);--> statement-breakpoint
ALTER TABLE "submission_versions" ADD CONSTRAINT "submission_versions_submitter_check" CHECK ("submission_versions"."group_submission_id" is null or "submission_versions"."submitted_by" is not null);--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_individual_grade_check" CHECK (not "submissions"."individual_grade" or "submissions"."group_submission_id" is not null);
--> statement-breakpoint
-- ===================== cross-table rules (triggers) =====================
-- 1. An assignment can't switch between individual and group (or change its set) once
--    anyone has submitted: the work already handed in would no longer fit.
CREATE FUNCTION eduwave_assignment_group_set_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.group_set_id IS DISTINCT FROM OLD.group_set_id AND (
    EXISTS (SELECT 1 FROM submissions WHERE assignment_id = NEW.id)
    OR EXISTS (SELECT 1 FROM group_submissions WHERE assignment_id = NEW.id)
  ) THEN
    RAISE EXCEPTION 'the group setting of an assignment can''t change after work has been submitted' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER assignments_group_set_fixed BEFORE UPDATE OF group_set_id ON assignments FOR EACH ROW EXECUTE FUNCTION eduwave_assignment_group_set_fixed();--> statement-breakpoint
-- 2. A group submission belongs to a group of the assignment's set, never moves, and its
--    grade is within the assignment's maximum.
CREATE FUNCTION eduwave_group_submission_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_set uuid;
  v_max integer;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.assignment_id <> OLD.assignment_id OR NEW.group_id <> OLD.group_id) THEN
    RAISE EXCEPTION 'a group submission can''t move to another assignment or group' USING ERRCODE = 'P0001';
  END IF;
  SELECT group_set_id, max_points INTO v_set, v_max FROM assignments WHERE id = NEW.assignment_id;
  IF v_set IS NULL OR NOT EXISTS (SELECT 1 FROM course_groups WHERE id = NEW.group_id AND group_set_id = v_set) THEN
    RAISE EXCEPTION 'the group must belong to the group set of the assignment' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.grade IS NOT NULL AND NEW.grade > v_max THEN
    RAISE EXCEPTION 'grade % exceeds the maximum points of the assignment', NEW.grade USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER group_submissions_rules BEFORE INSERT OR UPDATE ON group_submissions FOR EACH ROW EXECUTE FUNCTION eduwave_group_submission_rules();--> statement-breakpoint
-- 3. The maximum can't drop below a group grade either (0001 + 0007 rules kept).
CREATE OR REPLACE FUNCTION eduwave_max_points_above_grades() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.max_points < GREATEST(
    (SELECT COALESCE(max(grade), 0) FROM submissions WHERE assignment_id = NEW.id),
    (SELECT COALESCE(max(points), 0) FROM grade_overrides WHERE assignment_id = NEW.id),
    (SELECT COALESCE(max(grade), 0) FROM group_submissions WHERE assignment_id = NEW.id)
  ) THEN
    RAISE EXCEPTION 'max points % is below a grade already awarded', NEW.max_points USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- 4. A student's own row of a group assignment is linked to a group submission of the same
--    assignment (individual assignments: never), the student was a member of that group
--    when linked, and the link never changes (moving a student never moves work or grades).
CREATE FUNCTION eduwave_submission_group_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_set uuid;
  v_group uuid;
  v_assignment uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.group_submission_id IS DISTINCT FROM OLD.group_submission_id THEN
    RAISE EXCEPTION 'a member''s link to a group submission never changes' USING ERRCODE = 'P0001';
  END IF;
  SELECT group_set_id INTO v_set FROM assignments WHERE id = NEW.assignment_id;
  IF v_set IS NULL THEN
    IF NEW.group_submission_id IS NOT NULL THEN
      RAISE EXCEPTION 'an individual assignment has no group submissions' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.group_submission_id IS NULL THEN
    RAISE EXCEPTION 'this is a group assignment: work is submitted by the group' USING ERRCODE = 'P0001';
  END IF;
  SELECT group_id, assignment_id INTO v_group, v_assignment FROM group_submissions WHERE id = NEW.group_submission_id;
  IF v_assignment IS DISTINCT FROM NEW.assignment_id THEN
    RAISE EXCEPTION 'the group submission belongs to another assignment' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = v_group AND user_id = NEW.student_id) THEN
    RAISE EXCEPTION 'only a member of the group can be linked to its submission' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER submissions_group_rules BEFORE INSERT OR UPDATE OF group_submission_id, assignment_id ON submissions FOR EACH ROW EXECUTE FUNCTION eduwave_submission_group_rules();--> statement-breakpoint
-- 5. Versions (0006 rules, extended): a group version is added by a current member of the
--    group, never after the group submission is graded, with consecutive numbers.
CREATE OR REPLACE FUNCTION eduwave_submission_version_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.group_submission_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM group_submissions WHERE id = NEW.group_submission_id AND grade IS NOT NULL) THEN
      RAISE EXCEPTION 'this submission has been graded and accepts no new versions' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM group_submissions g JOIN group_members m ON m.group_id = g.group_id
      WHERE g.id = NEW.group_submission_id AND m.user_id = NEW.submitted_by
    ) THEN
      RAISE EXCEPTION 'only a current member of the group can submit for it' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.version_number <> (SELECT COALESCE(max(version_number), 0) + 1 FROM submission_versions WHERE group_submission_id = NEW.group_submission_id) THEN
      RAISE EXCEPTION 'version numbers must be consecutive' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM submissions WHERE id = NEW.submission_id AND grade IS NOT NULL) THEN
    RAISE EXCEPTION 'this submission has been graded and accepts no new versions' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.version_number <> (SELECT COALESCE(max(version_number), 0) + 1 FROM submission_versions WHERE submission_id = NEW.submission_id) THEN
    RAISE EXCEPTION 'version numbers must be consecutive' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- 6. Files of a version (0006 rules, extended): a group version's files belong to the course
--    and were uploaded by the version's submitter or kept from an earlier version of the same
--    group submission; at most max_files per version (both kinds).
CREATE OR REPLACE FUNCTION eduwave_submission_file_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_course uuid;
  v_student uuid;
  v_max integer;
  v_group_submission uuid;
  v_by uuid;
BEGIN
  SELECT group_submission_id, submitted_by INTO v_group_submission, v_by FROM submission_versions WHERE id = NEW.version_id;
  IF v_group_submission IS NOT NULL THEN
    SELECT a.course_id, a.max_files INTO v_course, v_max
    FROM group_submissions g JOIN assignments a ON a.id = g.assignment_id
    WHERE g.id = v_group_submission;
    IF NOT EXISTS (
      SELECT 1 FROM files f
      WHERE f.id = NEW.file_id AND f.course_id = v_course AND (
        f.uploader_id = v_by
        OR EXISTS (
          SELECT 1 FROM submission_files sf JOIN submission_versions pv ON pv.id = sf.version_id
          WHERE sf.file_id = NEW.file_id AND pv.group_submission_id = v_group_submission AND pv.id <> NEW.version_id
        )
      )
    ) THEN
      RAISE EXCEPTION 'a group submission file must be uploaded by the submitting member (or kept from an earlier version) to the same course' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT a.course_id, s.student_id, a.max_files INTO v_course, v_student, v_max
    FROM submission_versions v
    JOIN submissions s ON s.id = v.submission_id
    JOIN assignments a ON a.id = s.assignment_id
    WHERE v.id = NEW.version_id;
    IF NOT EXISTS (SELECT 1 FROM files f WHERE f.id = NEW.file_id AND f.course_id = v_course AND f.uploader_id = v_student) THEN
      RAISE EXCEPTION 'a submission file must be uploaded by the student to the same course' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF (SELECT count(*) FROM submission_files WHERE version_id = NEW.version_id) >= v_max THEN
    RAISE EXCEPTION 'this assignment accepts at most % file(s) per submission', v_max USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
