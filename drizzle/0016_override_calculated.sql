-- 0016_override_calculated: the override history keeps the calculated value the gradebook
-- used at the moment of each change (4.6 QA fix T1-gradebook-6). Additive: two nullable
-- columns; existing history rows keep NULL (not known, not guessed). Idempotent, so it can be
-- applied by hand to a database that skipped it. Numbered after Dev 1's unreleased 0008-0015;
-- its journal "when" is just after 0007's on purpose (see docs/DATABASE.md, plan for 0016).
-- Plan and rollback: docs/DATABASE.md.
ALTER TABLE "grade_override_events" ADD COLUMN IF NOT EXISTS "calculated_points" double precision;--> statement-breakpoint
ALTER TABLE "grade_override_events" ADD COLUMN IF NOT EXISTS "calculated_percent" double precision;--> statement-breakpoint
-- The Server Actions compute the calculated value inside their transaction (the same code
-- as the gradebook) and pass it with set_config('eduwave.override_calculated', $1, true).
-- NULLIF: a custom setting set earlier in the same session reads back as '' (not NULL)
-- after its transaction ended. A change written without the setting stores NULL, as before.
-- Item rows fill calculated_points, course-total rows calculated_percent. The columns are
-- covered by the existing append-only trigger (grade_override_events_append_only).
CREATE OR REPLACE FUNCTION eduwave_grade_override_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  calculated double precision := NULLIF(current_setting('eduwave.override_calculated', true), '')::double precision;
  is_item boolean := NEW.assignment_id IS NOT NULL OR NEW.quiz_id IS NOT NULL;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.points IS NOT DISTINCT FROM OLD.points AND NEW.percent IS NOT DISTINCT FROM OLD.percent
     AND NEW.letter IS NOT DISTINCT FROM OLD.letter AND NEW.reason IS NOT DISTINCT FROM OLD.reason THEN
    RETURN NEW;
  END IF;
  INSERT INTO grade_override_events (override_id, course_id, student_id, assignment_id, quiz_id,
    old_points, new_points, old_percent, new_percent, old_letter, new_letter,
    calculated_points, calculated_percent, reason, changed_by)
  VALUES (NEW.id, NEW.course_id, NEW.student_id, NEW.assignment_id, NEW.quiz_id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.points END, NEW.points,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.percent END, NEW.percent,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.letter END, NEW.letter,
    CASE WHEN is_item THEN calculated END, CASE WHEN NOT is_item THEN calculated END,
    NEW.reason, NEW.set_by);
  RETURN NEW;
END $$;
