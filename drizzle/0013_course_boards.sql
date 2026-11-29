-- 0013_course_boards: course whiteboards (Phase 4b, 5.1.0). A board can belong to a course, view-only or
-- collaborative for its enrolled students, and a live class can link one board of its own course as the
-- class whiteboard. Additive: one enum, two nullable columns on boards and one on live_sessions (NULL for
-- every existing row, so every existing board stays a personal board), a CHECK, two indexes and triggers;
-- no existing row changes.
-- Plan and rollback: docs/DATABASE.md ("Plan for 0013_course_boards").
CREATE TYPE "public"."board_student_access" AS ENUM('view', 'edit');--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "course_id" uuid;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "student_access" "board_student_access";--> statement-breakpoint
ALTER TABLE "live_sessions" ADD COLUMN "board_id" uuid;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "boards_course_id_index" ON "boards" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "live_sessions_board_id_index" ON "live_sessions" USING btree ("board_id");--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_course_shape_check" CHECK (("boards"."course_id" is null) = ("boards"."student_access" is null) and ("boards"."course_id" is null or "boards"."shared_course_id" is null));--> statement-breakpoint
-- A board never changes kind or course; a course board is created by a member of that course's staff.
CREATE FUNCTION eduwave_boards_course_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.course_id IS DISTINCT FROM OLD.course_id THEN
      RAISE EXCEPTION 'a board can''t be moved to or from a course' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.course_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM course_staff s WHERE s.course_id = NEW.course_id AND s.user_id = NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'a course board is created by the course''s staff' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER boards_course_rules BEFORE INSERT OR UPDATE OF course_id ON boards FOR EACH ROW EXECUTE FUNCTION eduwave_boards_course_rules();--> statement-breakpoint
-- A live class links only a course board of its own course. (The link becomes NULL when the board is
-- deleted; a NULL link always passes.)
CREATE FUNCTION eduwave_live_session_board_course() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.board_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM boards b WHERE b.id = NEW.board_id AND b.course_id = NEW.course_id
  ) THEN
    RAISE EXCEPTION 'the class whiteboard must be a board of the same course' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER live_sessions_board_course BEFORE INSERT OR UPDATE OF board_id, course_id ON live_sessions FOR EACH ROW EXECUTE FUNCTION eduwave_live_session_board_course();
