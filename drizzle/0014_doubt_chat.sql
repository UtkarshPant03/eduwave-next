-- 0014_doubt_chat: course doubt chat (Phase 4c, 5.2.0). Private conversations between one student and the
-- staff of one course, messages with safe Markdown, image/PDF attachments and links to course items, per-user
-- read state, and an append-only history of deleted messages, resolving and locking.
-- Additive: two enums, five new tables, helper functions and triggers; no existing table or row changes.
-- Plan and rollback: docs/DATABASE.md ("Plan for 0014_doubt_chat").
CREATE TYPE "public"."doubt_event_kind" AS ENUM('resolved', 'locked', 'unlocked', 'message_deleted');--> statement-breakpoint
CREATE TYPE "public"."doubt_status" AS ENUM('open', 'answered', 'resolved');--> statement-breakpoint
CREATE TABLE "doubt_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"uploader_id" uuid NOT NULL,
	"name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doubt_attachments_position_unique" UNIQUE("message_id","position"),
	CONSTRAINT "doubt_attachments_type_check" CHECK ("doubt_attachments"."mime_type" in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
	CONSTRAINT "doubt_attachments_size_check" CHECK ("doubt_attachments"."size" between 1 and 8388608 and "doubt_attachments"."size" = octet_length("doubt_attachments"."data")),
	CONSTRAINT "doubt_attachments_name_check" CHECK (char_length("doubt_attachments"."name") between 1 and 120),
	CONSTRAINT "doubt_attachments_position_check" CHECK ("doubt_attachments"."position" between 0 and 2)
);
--> statement-breakpoint
CREATE TABLE "doubt_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"status" "doubt_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_student_message_at" timestamp with time zone,
	"last_staff_message_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"locked_at" timestamp with time zone,
	"locked_by" uuid,
	"lock_reason" text,
	"changed_by" uuid,
	CONSTRAINT "doubt_conversations_id_course_unique" UNIQUE("id","course_id"),
	CONSTRAINT "doubt_conversations_subject_check" CHECK (char_length("doubt_conversations"."subject") between 3 and 150),
	CONSTRAINT "doubt_conversations_resolved_check" CHECK (("doubt_conversations"."status" = 'resolved') = ("doubt_conversations"."resolved_at" is not null) and ("doubt_conversations"."resolved_at" is null) = ("doubt_conversations"."resolved_by" is null)),
	CONSTRAINT "doubt_conversations_lock_check" CHECK (num_nonnulls("doubt_conversations"."locked_at", "doubt_conversations"."locked_by", "doubt_conversations"."lock_reason") in (0, 3) and ("doubt_conversations"."lock_reason" is null or char_length("doubt_conversations"."lock_reason") between 3 and 500))
);
--> statement-breakpoint
CREATE TABLE "doubt_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid,
	"kind" "doubt_event_kind" NOT NULL,
	"actor_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doubt_events_message_check" CHECK (("doubt_events"."kind" = 'message_deleted') = ("doubt_events"."message_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "doubt_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"item_id" uuid,
	"item_kind" "activity_kind",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "doubt_messages_id_conversation_unique" UNIQUE("id","conversation_id"),
	CONSTRAINT "doubt_messages_body_check" CHECK (char_length("doubt_messages"."body") <= 4000),
	CONSTRAINT "doubt_messages_item_check" CHECK (("doubt_messages"."item_id" is null) = ("doubt_messages"."item_kind" is null)),
	CONSTRAINT "doubt_messages_deleted_check" CHECK ("doubt_messages"."deleted_at" is null or ("doubt_messages"."body" = '' and "doubt_messages"."item_id" is null))
);
--> statement-breakpoint
CREATE TABLE "doubt_reads" (
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doubt_reads_conversation_id_user_id_pk" PRIMARY KEY("conversation_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "doubt_attachments" ADD CONSTRAINT "doubt_attachments_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_attachments" ADD CONSTRAINT "doubt_attachments_message_fk" FOREIGN KEY ("message_id","conversation_id") REFERENCES "public"."doubt_messages"("id","conversation_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_conversations" ADD CONSTRAINT "doubt_conversations_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_conversations" ADD CONSTRAINT "doubt_conversations_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_conversations" ADD CONSTRAINT "doubt_conversations_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_conversations" ADD CONSTRAINT "doubt_conversations_locked_by_users_id_fk" FOREIGN KEY ("locked_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_conversations" ADD CONSTRAINT "doubt_conversations_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_events" ADD CONSTRAINT "doubt_events_conversation_id_doubt_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."doubt_conversations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_events" ADD CONSTRAINT "doubt_events_message_id_doubt_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."doubt_messages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_events" ADD CONSTRAINT "doubt_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_messages" ADD CONSTRAINT "doubt_messages_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_messages" ADD CONSTRAINT "doubt_messages_conversation_fk" FOREIGN KEY ("conversation_id","course_id") REFERENCES "public"."doubt_conversations"("id","course_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_reads" ADD CONSTRAINT "doubt_reads_conversation_id_doubt_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."doubt_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doubt_reads" ADD CONSTRAINT "doubt_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "doubt_attachments_conversation_id_index" ON "doubt_attachments" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "doubt_conversations_course_id_last_message_at_index" ON "doubt_conversations" USING btree ("course_id","last_message_at");--> statement-breakpoint
CREATE INDEX "doubt_conversations_student_id_last_message_at_index" ON "doubt_conversations" USING btree ("student_id","last_message_at");--> statement-breakpoint
CREATE INDEX "doubt_events_conversation_id_created_at_index" ON "doubt_events" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "doubt_events_message_id_index" ON "doubt_events" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "doubt_messages_conversation_id_created_at_index" ON "doubt_messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "doubt_messages_author_id_index" ON "doubt_messages" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "doubt_reads_user_id_index" ON "doubt_reads" USING btree ("user_id");
--> statement-breakpoint
-- Is this user on the staff of this course? (Every staff role has chat.reply in src/lib/auth/capabilities.ts.)
CREATE FUNCTION eduwave_is_course_staff(p_course uuid, p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM course_staff s WHERE s.course_id = p_course AND s.user_id = p_user)
$$;--> statement-breakpoint
-- Conversations: started by an enrolled student, open and empty; course, student, subject and start time
-- never change; open/answered follow the last student and staff message; a locked one is read-only;
-- resolving, locking and unlocking name who did it and are written to doubt_events.
CREATE FUNCTION eduwave_doubt_conversation_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('eduwave.allow_history_maintenance', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'doubt conversations are kept (retention: maintenance only)' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = NEW.course_id AND e.user_id = NEW.student_id) THEN
      RAISE EXCEPTION 'a doubt is started by a student enrolled in the course' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.status <> 'open' OR NEW.resolved_at IS NOT NULL OR NEW.locked_at IS NOT NULL
      OR NEW.last_student_message_at IS NOT NULL OR NEW.last_staff_message_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new doubt starts open, unlocked and without messages' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF current_setting('eduwave.allow_history_maintenance', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.course_id <> OLD.course_id OR NEW.student_id <> OLD.student_id OR NEW.subject <> OLD.subject OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a doubt''s course, student, subject and start time never change' USING ERRCODE = 'P0001';
  END IF;
  -- Derived status: anything but "resolved" follows who wrote last.
  IF NEW.status <> 'resolved' THEN
    NEW.status := CASE
      WHEN NEW.last_staff_message_at IS NOT NULL
        AND (NEW.last_student_message_at IS NULL OR NEW.last_staff_message_at >= NEW.last_student_message_at) THEN 'answered'
      ELSE 'open' END;
    NEW.resolved_at := NULL;
    NEW.resolved_by := NULL;
  END IF;
  IF OLD.locked_at IS NOT NULL AND NEW.locked_at IS NOT NULL
    AND (NEW.status <> OLD.status OR NEW.locked_at <> OLD.locked_at OR NEW.locked_by <> OLD.locked_by OR NEW.lock_reason <> OLD.lock_reason
      OR NEW.last_message_at <> OLD.last_message_at) THEN
    RAISE EXCEPTION 'a locked doubt is read-only' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status = 'resolved' AND OLD.status <> 'resolved' THEN
    IF NEW.resolved_by IS DISTINCT FROM NEW.changed_by
      OR NOT (NEW.resolved_by = NEW.student_id OR eduwave_is_course_staff(NEW.course_id, NEW.resolved_by)) THEN
      RAISE EXCEPTION 'a doubt is resolved by its student or the course''s staff' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO doubt_events (conversation_id, kind, actor_id) VALUES (NEW.id, 'resolved', NEW.resolved_by);
  ELSIF NEW.status = 'resolved' AND (NEW.resolved_at <> OLD.resolved_at OR NEW.resolved_by <> OLD.resolved_by) THEN
    RAISE EXCEPTION 'a resolved doubt keeps who resolved it' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.locked_at IS NULL AND NEW.locked_at IS NOT NULL THEN
    IF NEW.locked_by IS DISTINCT FROM NEW.changed_by OR NOT eduwave_is_course_staff(NEW.course_id, NEW.locked_by) THEN
      RAISE EXCEPTION 'a doubt is locked by the course''s staff' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO doubt_events (conversation_id, kind, actor_id, note) VALUES (NEW.id, 'locked', NEW.locked_by, NEW.lock_reason);
  ELSIF OLD.locked_at IS NOT NULL AND NEW.locked_at IS NULL THEN
    IF NEW.changed_by IS NULL OR NOT eduwave_is_course_staff(NEW.course_id, NEW.changed_by) THEN
      RAISE EXCEPTION 'a doubt is unlocked by the course''s staff' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO doubt_events (conversation_id, kind, actor_id) VALUES (NEW.id, 'unlocked', NEW.changed_by);
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER doubt_conversations_rules BEFORE INSERT OR UPDATE OR DELETE ON doubt_conversations FOR EACH ROW EXECUTE FUNCTION eduwave_doubt_conversation_rules();--> statement-breakpoint
-- Messages: by the conversation's (enrolled) student or the course's staff, never into a locked doubt; an
-- item link names an item of the same course. Never edited: the only change is the author's deletion
-- within 5 minutes, which empties the message. Not deletable (retention: maintenance only).
CREATE FUNCTION eduwave_doubt_message_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  c doubt_conversations%ROWTYPE;
BEGIN
  IF current_setting('eduwave.allow_history_maintenance', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'doubt messages are kept: delete one by emptying it within 5 minutes' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Row lock: a message and a lock (or a resolve) on the same doubt can't interleave.
    SELECT * INTO c FROM doubt_conversations WHERE id = NEW.conversation_id FOR UPDATE;
    IF c.locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'this doubt is locked' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.author_id = c.student_id THEN
      IF NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = c.course_id AND e.user_id = NEW.author_id) THEN
        RAISE EXCEPTION 'the student is no longer enrolled in the course' USING ERRCODE = 'P0001';
      END IF;
    ELSIF NOT eduwave_is_course_staff(c.course_id, NEW.author_id) THEN
      RAISE EXCEPTION 'a doubt message is written by its student or the course''s staff' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new message can''t be deleted already' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.item_id IS NOT NULL AND eduwave_activity_kind(NEW.course_id, NEW.item_id) IS DISTINCT FROM NEW.item_kind::text THEN
      RAISE EXCEPTION 'linked item % is not a % of the course', NEW.item_id, NEW.item_kind USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL
    OR NEW.id <> OLD.id OR NEW.conversation_id <> OLD.conversation_id OR NEW.course_id <> OLD.course_id
    OR NEW.author_id <> OLD.author_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'doubt messages are never edited (only deleted by their author)' USING ERRCODE = 'P0001';
  END IF;
  IF now() > OLD.created_at + interval '5 minutes' THEN
    RAISE EXCEPTION 'a message can only be deleted within 5 minutes of sending it' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM doubt_conversations WHERE id = OLD.conversation_id AND locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'this doubt is locked' USING ERRCODE = 'P0001';
  END IF;
  NEW.deleted_at := now();
  NEW.body := '';
  NEW.item_id := NULL;
  NEW.item_kind := NULL;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER doubt_messages_rules BEFORE INSERT OR UPDATE OR DELETE ON doubt_messages FOR EACH ROW EXECUTE FUNCTION eduwave_doubt_message_rules();--> statement-breakpoint
-- After a message: the conversation's times (and so its derived status; a resolved doubt reopens).
-- After a deletion: its attachments are removed and the deletion is written to the history.
CREATE FUNCTION eduwave_doubt_message_after() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  staff boolean;
BEGIN
  IF current_setting('eduwave.allow_history_maintenance', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    staff := NOT EXISTS (SELECT 1 FROM doubt_conversations WHERE id = NEW.conversation_id AND student_id = NEW.author_id);
    UPDATE doubt_conversations SET
      last_message_at = GREATEST(last_message_at, NEW.created_at),
      last_student_message_at = CASE WHEN staff THEN last_student_message_at ELSE GREATEST(last_student_message_at, NEW.created_at) END,
      last_staff_message_at = CASE WHEN staff THEN GREATEST(last_staff_message_at, NEW.created_at) ELSE last_staff_message_at END,
      status = 'open'
    WHERE id = NEW.conversation_id;
    RETURN NULL;
  END IF;
  DELETE FROM doubt_attachments WHERE message_id = NEW.id;
  INSERT INTO doubt_events (conversation_id, message_id, kind, actor_id, created_at) VALUES (NEW.conversation_id, NEW.id, 'message_deleted', NEW.author_id, NEW.deleted_at);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER doubt_messages_after AFTER INSERT OR UPDATE ON doubt_messages FOR EACH ROW EXECUTE FUNCTION eduwave_doubt_message_after();--> statement-breakpoint
-- Attachments: uploaded by the message's author to a live message; never edited; removed only with a
-- deleted message (or in maintenance).
CREATE FUNCTION eduwave_doubt_attachment_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('eduwave.allow_history_maintenance', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'doubt attachments are never edited' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM doubt_messages m WHERE m.id = OLD.message_id AND m.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'an attachment is removed only with its deleted message' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM doubt_messages m WHERE m.id = NEW.message_id AND m.author_id = NEW.uploader_id AND m.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'an attachment is added by its message''s author to a message that isn''t deleted' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER doubt_attachments_rules BEFORE INSERT OR UPDATE OR DELETE ON doubt_attachments FOR EACH ROW EXECUTE FUNCTION eduwave_doubt_attachment_rules();--> statement-breakpoint
CREATE TRIGGER doubt_events_append_only BEFORE UPDATE OR DELETE ON doubt_events FOR EACH ROW EXECUTE FUNCTION eduwave_append_only();
