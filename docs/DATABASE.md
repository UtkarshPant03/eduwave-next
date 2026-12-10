# Database

eduWave uses PostgreSQL through Drizzle ORM. The schema is in `src/db/schema.ts`; the versioned SQL migrations are in `drizzle/`.

| Environment | Database |
|---|---|
| `development` and `local` | PGlite (PostgreSQL 17 compiled to WebAssembly), stored in `./.pglite`. No install needed. |
| `production` | PostgreSQL 15 or newer, set with `DATABASE_URL`. Required: the app refuses to start without it. |

## Migrations

| File | Contents |
|---|---|
| `0000_lms.sql` | Base schema: users, sessions, courses, enrolments, sections, content, assessments, community. |
| `0001_integrity.sql` | Database-level integrity (below). Adds columns, constraints, indexes and triggers; deletes no rows. |
| `0002_completions_integrity.sql` | Completion ticks must reference a real item of the same course. |
| `0003_institution.sql` | Academic structure, course staff and department roles (Phase 2; plan below). |
| `0004_attendance.sql` | Attendance: settings, sessions, records, append-only history and correction requests (Phase 3; plan below). |
| `0005_question_bank.sql` | Question bank, question types and points, random slots, open date, multiple attempts (Phase 3; plan below). |
| `0006_assignment_versions.sql` | Assignments: several files per submission, submission versions, feedback files (Phase 3; plan below). |
| `0007_gradebook.sql` | Gradebook: total method, weighted categories, grade scale as data, overrides with append-only history, grade release (Phase 3; plan below). |
| `0008_completion_access.sql` | Completion conditions, views, restrict access (activities and sections), course completion with a once-only completion record (Phase 3 P2; plan below). |
| `0009_groups.sql` | Groups: group sets, groups, members (enrolled students only, one group per set), group assignments with one submission per group, individual grades with a reason, group restrictions (Phase 4; plan below). |
| `0010_marking.sql` | Rubrics and marking guides (versioned, frozen once used), per-criterion results, the optional marking workflow with append-only state history (Phase 4; plan below). |
| `0011_resources_overrides.sql` | Pages, folders and labels as resource kinds, quiz review options, per-student/per-group quiz overrides and assignment extensions with append-only history, students' course activity events (Phase 4; plan below). |
| `0012_live_attendance.sql` | Live classes on a self-hosted Jitsi: received server events (deduplicated, append-only), participation intervals per live class and user, the minimum used to propose attendance from a live class (Phase 4a; plan below). |
| `0013_course_boards.sql` | Course whiteboards: a board can belong to a course (view-only or collaborative for students), and a live class can link one of its course's boards (Phase 4b; plan below). |
| `0014_doubt_chat.sql` | Course doubt chat: private conversations between a student and a course's staff, messages with attachments and course item links, read state, append-only history of deletions, resolving and locking (Phase 4c; plan below). |
| `0015_accommodations.sql` | University-wide quiz extra time per student (a time multiplier with a staff note), append-only history; combined with course overrides (SPEC-7 7a, 4.10.0; plan below). |
| `0016_override_calculated.sql` | Override history keeps the calculated value the gradebook used at the moment of each change (4.6 QA fix; plan below). |

```bash
npm run db:migrate        # applies pending migrations; running it again is a no-op
```

### Plan for `0016_override_calculated` (4.6 QA fix T1-gradebook-6, written before the change)

**Why.** The override history recorded only the previous *override* value, so a first override read "– → 27": staff could not see what the student had before the change. Spec 3 keeps who, old, new, reason and when; for a first override the natural "old" is the grade the gradebook was using.

**Change.** Additive only: two nullable columns on `grade_override_events` and a new version of the history trigger function. No table, row or constraint is removed.

| Object | Change |
|---|---|
| `grade_override_events.calculated_points` | New, `double precision NULL`. Item rows: the value the gradebook used for that item **without any override** at the moment of the change (submission grade, or the quiz attempts through the quiz's grading method; 0 for missing work after the item closed; NULL when nothing counts yet, e.g. not submitted, not graded, still open) |
| `grade_override_events.calculated_percent` | New, `double precision NULL`. Course-total rows: the calculated course percentage (item overrides included, the course-total override not) at the moment of the change; NULL when nothing counts yet |
| `eduwave_grade_override_history()` | `CREATE OR REPLACE`: also writes the new columns, from the transaction-local setting `eduwave.override_calculated` |

**How the value gets there.** `setItemOverride`, `setCourseOverride` and `removeOverride` compute the calculated value inside their own transaction, with the same code the gradebook uses (`gradebook(courseId, { audience: "staff", studentId, exec: tx })`), and pass it to the trigger with `select set_config('eduwave.override_calculated', $1, true)` (transaction-local: it ends with the transaction, so it can't leak into a later one). The trigger reads `NULLIF(current_setting('eduwave.override_calculated', true), '')::double precision`; the `NULLIF` matters because PostgreSQL returns `''`, not NULL, for a custom setting that was set earlier in the same session. A change written without the setting (seed, `psql`, old code) stores NULL, exactly as before. Item rows fill `calculated_points`, course-total rows `calculated_percent`; the other stays NULL.

**Rules enforced by the database.** The new columns are covered by the existing append-only trigger (`grade_override_events_append_only` → `eduwave_append_only()`), so they can't be edited or deleted afterwards. The calculated value is informational (shown in the History table); it does not change any total, and no rule depends on it, so a NULL is always valid.

**Existing data.** Existing history rows keep NULL in both columns (the calculated value at that time is not known and is not guessed). The History table shows "calculated x → 27" for a first override when the value is known, and "– → 27" as before when it is NULL.

**Numbering.** Numbered `0016` so it comes after Dev 1's unreleased `0008`–`0015` (on `p3-dev1`). Its journal `when` is deliberately set just after `0007`'s (`1795879256878`), below Dev 1's `0008` (`1795881139460`). Drizzle's migrator applies only migrations whose `when` is later than the newest one already applied, so with this value a database that gets `0016` from `p3-integration`/`master` first still applies Dev 1's `0008`–`0015` after the merge. (A throwaway database already migrated to Dev 1's `0015` before the merge would skip `0016`; recreate it, or apply this file by hand: it is idempotent: `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`.) Dev 1 keeps it as `0016` and its journal entry last when merging.

**Merged into `p3-dev1` (2026-12-10).** The SQL file is unchanged. Its journal entry is the last one (`idx` 16, after `0015_accommodations`) with the `when` above unchanged, so the order of application differs by history but the result is the same: a fresh database applies `0000`–`0015` then `0016`; a database that already has `0016` from `p3-integration`/`master` applies `0008`–`0015` afterwards (no `0008`–`0015` object depends on `0016` or redefines `eduwave_grade_override_history()`). The snapshot chain is linear by file name: `0016_snapshot.json` now follows `0015` (`prevId` = `0015`'s id) and holds the full schema, so `npm run db:generate` reports no pending changes. **Caveat (as above):** a database migrated to `p3-dev1`'s `0015` *before* this merge (for example an old `wt-dev1/.pglite` or a tester's throwaway copy) skips `0016` because its newest applied `when` is later; recreate it or apply `0016` by hand (idempotent).

**Rollback.**

```sql
-- restore the 0007 version of eduwave_grade_override_history() (without the two columns), then:
ALTER TABLE grade_override_events DROP COLUMN calculated_points, DROP COLUMN calculated_percent;
-- then remove 0016 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

Rollback discards only the recorded calculated values; overrides and the rest of their history are unchanged.

### Upgrade and PostgreSQL checks of 0008–0014 (pre-QA hardening, 2026-12-03)

Checked on `p3-dev1` after merging `p3-integration` `6f16f32` (Windows 11, Node 22; PostgreSQL 18.6 in a throwaway cluster on port 5434, never the installed service).

| Check | PGlite | PostgreSQL 18.6 |
|---|---|---|
| Fresh database: `db:migrate`, `db:migrate` again (no-op), `db:seed` | pass | pass |
| `test:db` on a fresh throwaway database | 117/117 | 117/117 |
| Upgrade: database migrated (0000–0007) and seeded with the code of `p3-integration` `6f16f32` (exported with `git archive`), then `db:migrate` of this branch (0008–0014) on the same database | pass, 15 migrations recorded | pass, 15 migrations recorded |
| Every table that existed before the upgrade (48): same row count and same md5 over all its original columns | 48/48 identical | 48/48 identical |
| Key figures before = after: users 17, courses 4, enrolments 45, quiz attempts 15 (15 submitted, scores summing to 57 of 75), answers 69, submissions 19 (12 graded, grades summing to 192), submission versions 20, gradebook overrides 1, attendance records 36 | identical | identical |
| The app starts on the upgraded database: sign-in, student dashboard, grades and course page, instructor dashboard, course page and gradebook setup (HTTP 200, no error page) | pass | pass |

What this does and doesn't show: the new columns are additive and the back-fills change no value of an existing column (the md5 covers every original column of every pre-existing table). The upgrade was tested in one step from the 4.6 seed to 0014, not from the intermediate seeded states (for example a 4.9 database with rubric data upgraded by 0011). `test:db` has no checks yet for the rules added by 0008–0014; they were checked by Dev 1's scripted checks when each migration was written (CHANGELOG), and need `test:db` checks in QA.

### Plan for `0015_accommodations` (SPEC-7 criterion 7a, 4.10.0, written before the change)

**Status.** Implemented in 4.10.0 on 2026-12-07 (owner decision of 29 Nov 2026: quiz extra time comes from two levels; in QA). Verified on PGlite as a fresh install (migrate + seed; `drizzle-kit generate` reports no pending change) and by 17 `test:db` checks: a non-student, 1.00, 3.50, a note without a multiplier and a blank reason are refused; setting writes one history row (who, after, note changed, reason) without the note's text; changing the student, deleting the row, and editing or deleting the history are refused; `eduwave_effective_time_limit` equals the app's `effectiveTimeLimit` on 81 cases (9 multipliers × 9 time limits) and returns the base without an accommodation; the auto-close query closes a 10-minute attempt of a student without extra time after 10 minutes but not the 1.25× student's after 11; removing keeps the row and writes the history. **Not yet verified as an upgrade of a seeded 0014 database, and not on PostgreSQL** (QA).

**Design choices.**
- **University-wide extra time is a property of the student, not of a course.** `student_accommodations` holds at most one row per student: a time multiplier (for example 1.25) that applies to every timed quiz of every course the student takes, an optional note for staff (for example "Separate room if possible"), the reason, who set it and when. Removing it sets the multiplier and the note to NULL with a reason; the row stays (like `quiz_overrides`), so the history stays complete. The app never deletes it and the database refuses a DELETE.
- **How the two levels combine (one rule, in one SQL function and one TypeScript function):**
  1. base = the student's course override of the time limit if there is one (their own row, else the most generous of their groups', as in 4.10), otherwise the quiz's time limit;
  2. effective time limit = `ceil(base × multiplier)` whole minutes (no accommodation = × 1.00, so nothing changes);
  3. an attempt ends at `min(started + effective time limit, the student's (overridden) deadline)`, plus the 10-second network grace for the last save, as before.
  The multiplier extends the **time limit only**: it never moves the opening or the deadline, and never changes attempts. A student who starts late still stops at the deadline (staff can extend the deadline with a course override, which the multiplier then doesn't touch). Example: a 20-minute quiz, a course override of 30 minutes and 1.25× give 38 minutes (37.5 rounded up). The multiplier is read when the deadline of an attempt is computed, so a change also applies to an attempt in progress (as course overrides already do).
- **Range.** 1.01–3.00 (two decimals): an accommodation only ever adds time; anything larger is a course decision (a course override of the time limit, up to 1440 minutes).
- **Who sets it.** University administrators, through the capability `accommodation.manage` (src/lib/auth/capabilities.ts). Department roles (department administrator, HOD, dean) don't have it by default; granting it to one of them is one line in that file and then covers only students placed in a class section of a programme of their department. Course staff can't set it; they keep their course overrides.
- **Who sees what.** The student sees only that extra time applies (and the resulting minutes), never the multiplier's reason, the note or the history. Course staff of a course the student is enrolled in see the multiplier on the quiz results and overrides pages; the note only on the overrides page (needs `course.manage`, so not teaching assistants). The reason and the history are seen only by people with `accommodation.manage`.
- **History** (`accommodation_events`, append-only, written by a trigger): the multiplier before and after, whether the note changed (not the note itself, so a note removed for privacy isn't kept forever), the reason, who and when.

**Change.** Additive: two new tables, three functions, triggers. No existing row changes. Without any accommodation row, `eduwave_time_multiplier()` returns 1.00 and every time limit, timer and auto-close is computed exactly as before.

| Object | Change |
|---|---|
| `student_accommodations` (new) | `user_id` PK (FK users, RESTRICT), `time_multiplier numeric(3,2)` (NULL = removed; CHECK 1.01–3.00), `note text` (1–500 characters; NULL when the multiplier is NULL), `reason text` (1–1000), `set_by` (FK users, RESTRICT), `updated_at` |
| `accommodation_events` (new) | `user_id`, `old_time_multiplier`, `new_time_multiplier`, `note_changed boolean`, `reason`, `changed_by`, `created_at`; index `(user_id, created_at)`; append-only |
| `eduwave_time_multiplier(user)` (new) | the student's multiplier, or 1.00 |
| `eduwave_effective_time_limit(base, user)` (new) | `ceil(base × multiplier)`; used by the app's auto-close query |

**Rules enforced by the database:**
- An accommodation names a student (role `student`), never changes its student, is in range, has a reason, and has no note without a multiplier (CHECKs, trigger `student_accommodations_rules`); it can't be deleted (trigger).
- Every insert and change is written to `accommodation_events` (trigger, append-only like every other history table).

**Not enforced by the database (server):** who may set an accommodation (`accommodation.manage`); the time limit of an open attempt and saving answers before it (as before, the server computes the end of an attempt, now including the multiplier, in `quizForUser` and in the auto-close query); hiding the note and the reason from students and teaching assistants.

**Rollback.** Discards every accommodation and its history (take a backup first); every timer is again the course value.

```sql
DROP TRIGGER student_accommodations_rules ON student_accommodations;
DROP TRIGGER student_accommodations_history ON student_accommodations;
DROP TRIGGER student_accommodations_no_delete ON student_accommodations;
DROP TRIGGER accommodation_events_append_only ON accommodation_events;
DROP FUNCTION eduwave_effective_time_limit(integer, uuid), eduwave_time_multiplier(uuid), eduwave_accommodation_rules(), eduwave_accommodation_history();
DROP TABLE accommodation_events, student_accommodations;
-- then remove 0015 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0014_doubt_chat` (Phase 4c, written before the change)

**Status.** Implemented in 5.2.0 (in QA). Verified on PGlite as a fresh install (migrate + seed, `drizzle-kit generate` reports no pending change) and by a scripted check of the rules below on the seeded data (34 cases: a doubt by a non-enrolled student, one starting resolved, a short subject, changing the student or subject, messages by another student, another course's staff or an admin, a message filed under another course, an item of another course, a 4,001-character body, editing a message, deleting one after 5 minutes, hard-deleting a message, conversation or live attachment, editing an attachment, a wrong attachment type, another uploader, a 4th attachment, a size that doesn't match the data, editing history, locking by a student or without a reason, resolving by another student or another course's staff, a message into or resolving of a locked doubt, deleting the course: all refused; a staff reply makes it answered, resolving then a message reopens it, lock and unlock are written to the history, a fresh message deleted within 5 minutes is emptied with its attachments removed and an event written, and a maintenance-transaction purge works). **Not yet verified as an upgrade of a seeded 0013 database, and not on PostgreSQL** (QA).

**Design choices.**
- **A doubt is a private conversation between one student and the staff of one course.** It has a short subject, belongs to one course and one student, and a student may open several per course (one per doubt). All course staff (coordinators, instructors, teaching assistants) share one inbox per course; every message records its author, so each reply shows who wrote it.
- **Nobody else can read it.** Not other students, not staff of other courses, not department managers and not administrators. This is enforced on the server (pages, Server Actions, the attachment route, the polling endpoints, notifications); the database stores no access list because course staff and enrolments already say who belongs to a course.
- **Status is derived by the database.** `open` = new, or the student wrote last; `answered` = staff wrote last; `resolved` = marked by the student or staff (who and when are stored). A new message reopens a resolved doubt. The database recomputes `open`/`answered` from the last student and staff message times on every change, so the status can never disagree with the messages.
- **Locking.** Staff can lock a doubt with a reason; a locked doubt accepts no message and no status change until it is unlocked.
- **Messages are kept** (they may matter academically). The author can delete their own message within 5 minutes of sending it: its text, item link and attachments are removed, the row stays as "Message deleted", and the deletion is written to an append-only history (`doubt_events`). Messages are never edited.
- **Attachments live in their own table** (`doubt_attachments`), not in `files`: the general file route (`/files/...`) lets members of a course read course files and lets administrators read all of them, which would break the privacy rule. Attachments are served only by `/doubts/attachments/...`, which checks the conversation.
- **A course item link** stores the item's id and kind; the database checks it is an item of the same course (reusing `eduwave_activity_kind()` from 0008). The title is looked up when the message is shown, so an item that is later hidden from the student is shown as "An item that isn't available" and is never named.
- **Unread state** is a per-user read time per conversation (`doubt_reads`): a student has unread staff messages, a staff member has unread student messages.
- **Retention is open decision D7.** Nothing is purged. Every history table accepts deletes only inside a maintenance transaction (`eduwave.allow_history_maintenance`, as for the audit log), so a purge job is a few SQL statements (see *Retention*).

**Change.** Additive. Five new tables, two new enums, helper functions and triggers. No existing table or row changes.

| Object | Change |
|---|---|
| `doubt_status` (new enum) | `open`, `answered`, `resolved` |
| `doubt_event_kind` (new enum) | `resolved`, `locked`, `unlocked`, `message_deleted` |
| `doubt_conversations` (new) | `course_id` (FK courses, RESTRICT), `student_id` (FK users, RESTRICT), `subject` (3–150 characters), `status`, `created_at`, `last_message_at`, `last_student_message_at`, `last_staff_message_at`, `resolved_at`/`resolved_by`, `locked_at`/`locked_by`/`lock_reason`, `changed_by` (who made the last manual change); UNIQUE `(id, course_id)`; indexes `(course_id, last_message_at)`, `(student_id, last_message_at)` |
| `doubt_messages` (new) | `conversation_id` + `course_id` (composite FK to the conversation, RESTRICT), `author_id` (FK users, RESTRICT), `body` (≤ 4,000 characters), `item_id` + `item_kind` (`activity_kind`, both or neither), `created_at`, `deleted_at`; UNIQUE `(id, conversation_id)`; a deleted message has no text and no item |
| `doubt_attachments` (new) | `message_id` + `conversation_id` (composite FK to the message, RESTRICT), `uploader_id` (FK users, RESTRICT), `name`, `mime_type` (PNG, JPEG, WebP or PDF only), `size` (1 byte–8 MB, equal to the stored data), `data` bytea, `position` 0–2 (UNIQUE per message: at most 3 per message) |
| `doubt_reads` (new) | `(conversation_id, user_id)` PK, `read_at` (CASCADE: read state is not a record) |
| `doubt_events` (new) | `conversation_id` (FK, RESTRICT), `message_id` (only for `message_deleted`), `kind`, `actor_id` (FK users, RESTRICT), `note` (the lock reason), `created_at`; append-only |

**Rules enforced by the database:**
- A doubt is started by a student enrolled in the course, and starts open, unlocked and without messages; its course, student, subject and start time never change (trigger `doubt_conversations_rules`).
- Messages belong to their conversation's course and attachments to their message's conversation (composite FKs); at most 3 attachments per message, only images (PNG, JPEG, WebP) and PDFs up to 8 MB (UNIQUE position 0–2, CHECKs).
- A message is written by the conversation's student (still enrolled) or by a member of the course's staff, never into a locked conversation; a linked item is an item of the same course of the stated kind (trigger `doubt_messages_rules`). An attachment is uploaded by its message's author, to a message that isn't deleted.
- Messages are never edited. The only change allowed is the author's deletion within 5 minutes of sending, which empties the text and item, removes the attachments and writes a `message_deleted` event (triggers). Messages, attachments of live messages, conversations and events can't be deleted except in a maintenance transaction.
- Status `open`/`answered` always follows the last student and staff message; a new message reopens a resolved doubt; resolving names the student or a staff member; locking needs a reason and a staff member; a locked doubt is read-only; resolving, locking and unlocking are written to `doubt_events` (trigger).
- Deleting a course or a user never deletes conversations (RESTRICT; accounts are deactivated, never deleted).

**Not enforced by the database (server):** who may read a conversation (the student and the course's staff with `chat.reply`; never administrators), rate limits (20 messages per minute and 10 new doubts per hour per user), the file checks of `src/lib/uploads.ts` (magic bytes) and the removal of image metadata, that a linked item is visible to the student (restrict access, 4.7), notification batching, and that attachments are added in the same transaction as their message.

**Rollback.** Discards every doubt conversation, message and attachment (take a backup first). Nothing else changes.

```sql
DROP TABLE doubt_events, doubt_reads, doubt_attachments, doubt_messages, doubt_conversations;
DROP FUNCTION eduwave_doubt_conversation_rules(), eduwave_doubt_message_rules(), eduwave_doubt_message_after(),
  eduwave_doubt_attachment_rules(), eduwave_is_course_staff(uuid, uuid);
DROP TYPE doubt_event_kind, doubt_status;
-- then remove 0014 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0013_course_boards` (Phase 4b, written before the change)

**Status.** Implemented in 5.1.0 (in QA). Verified on PGlite as a fresh install (migrate + seed, `drizzle-kit generate` reports no pending change) and by a scripted check of the rules below on the seeded data (moving a course board to another course or out of its course, moving a personal board into a course, a course board created by a student, a course board without an access mode, a personal board with one, a shared course board, a live class linking another course's board or a personal board: all refused; deleting a linked board unlinks the class). **Not yet verified as an upgrade of a seeded 0012 database, and not on PostgreSQL** (QA).

**Design choices.**
- **Personal boards don't change.** Today a board belongs to its owner and can be shared read-only with one course (`shared_course_id`). Every existing row stays a personal board (`course_id` NULL) and behaves exactly as before.
- **A course board belongs to a course**, not to a person: `course_id` is set and `student_access` says whether enrolled students may only view it (`view`) or draw on it (`edit`). `owner_id` records who created it (one of the course's staff at the time); it grants nothing on a course board. Who may open, draw on and manage a course board is decided from the course's staff and enrolments (src/lib/whiteboard/permissions.ts), checked by the save action and by the token the relay requires.
- **A board never changes kind.** A personal board can't become a course board (or move to another course) by an update: the trigger refuses any change of `course_id`. Course boards can't also be "shared" (CHECK).
- **A live class can link one board of its own course** (`live_sessions.board_id`), shown to the class as "Open class whiteboard". Deleting the board unlinks it (SET NULL); deleting the live class leaves the board.
- **Saved state of a course board** is the merge of what editors save: the save action merges the stored and the incoming elements per element (higher `version` wins; equal versions: the lower `versionNonce`, as Excalidraw's own `reconcileElements`), inside a transaction that locks the row, and keeps deleted elements as tombstones for 24 hours so a delete isn't undone by a client that hadn't seen it. This is application logic (the scene is one `jsonb` value); the database only stores the result.

**Change.** Additive. One enum, two nullable columns on `boards` (NULL for every existing row), one nullable column on `live_sessions` (NULL for every existing row), a CHECK, two indexes and triggers. No existing row changes.

| Object | Change |
|---|---|
| `board_student_access` (new enum) | `view`, `edit` |
| `boards` | + `course_id uuid` (FK courses, CASCADE: a course's boards go with the course), + `student_access board_student_access`; CHECK: both set or both NULL, and a course board has no `shared_course_id`; index on `course_id` |
| `live_sessions` | + `board_id uuid` (FK boards, SET NULL); index on `board_id` |

**Rules enforced by the database:**
- A course board has an access mode, a personal board has none, and a course board isn't also shared read-only with a course (CHECK `boards_course_shape_check`).
- A board's course never changes once created (trigger `boards_course_rules`), and a course board is created only by a member of that course's staff (same trigger, on INSERT).
- A live class links only a course board of its own course (trigger `live_sessions_board_course`).

**Not enforced by the database (server):** who may open, draw on, save and manage a course board (course staff and enrolled students of the published course; students draw only on `edit` boards; managing needs `course.manage`), the relay token (signed by the app, checked by the relay), the scene size limit (2 MB) and the per-element merge of saves.

**Rollback.** Deletes every course board (take a backup first); personal boards are kept.

```sql
DROP TRIGGER live_sessions_board_course ON live_sessions;
DROP TRIGGER boards_course_rules ON boards;
DROP FUNCTION eduwave_live_session_board_course(), eduwave_boards_course_rules();
ALTER TABLE live_sessions DROP COLUMN board_id;
DELETE FROM boards WHERE course_id IS NOT NULL;
ALTER TABLE boards DROP CONSTRAINT boards_course_shape_check, DROP COLUMN course_id, DROP COLUMN student_access;
DROP TYPE board_student_access;
-- then remove 0013 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0012_live_attendance` (Phase 4a, written before the change)

**Status.** Implemented in 5.0.0 (in QA). Verified on PGlite as a fresh install (migrate + seed, `drizzle-kit generate` reports no pending change) and by a scripted check of the rules below on the seeded data (editing an event, moving an interval, setting a second leave time, an interval for a non-member, a live class of another course on an attendance session and two minimums all refused; deleting a live class with participation works). **Not yet verified as an upgrade of a seeded 0011 database, and not on PostgreSQL** (QA).

**Design choices.**
- **Nothing changes until a university Jitsi server is configured (D5).** With no Jitsi JWT settings, no event is ever accepted, so the new tables stay empty and live classes behave exactly as before.
- **Raw events are kept as received** (`live_events`), one row per distinct event. The Jitsi `event_sync` plugin sends no event id, so eduWave builds its own duplicate-detection key (`dedup_key`, a SHA-256 of event kind, meeting id or room, breakout room, occupant JID and the event's own timestamps) and the database refuses a second row with the same key. A retried or replayed event is therefore stored once.
- **Participation intervals** (`live_participation`): one row per time a user entered the room (or a breakout room) of a live class, keyed by `(live class, breakout room, occupant JID, joined at)`. Both the "joined" and the "left" event carry the join time, so whichever arrives first creates the row and the other completes it: arrival order doesn't matter. A missing "left" is filled from the room-destroyed event's list of all occupants (`left_source = 'room_destroyed'`). The user is the eduWave user id the token carried (`context.user.id`), never the display name.
- **Minutes and the attendance proposal are computed, not stored** (src/lib/jitsi/participation.ts): intervals of one user are merged (reconnects and breakout moves overlap), and only time inside the scheduled class counts towards the class.
- **The minimum used for a proposal is stored on the attendance session** it produced (`live_min_minutes` or `live_min_percent`, at most one; no default: D3), so the sheet shows the same proposal when it is reopened and a reviewer can see which rule was used.
- **Deleting a live class** still works as before: its events and intervals are deleted with it (CASCADE), and an attendance session taken from it keeps its marks (the link becomes NULL, as in 0004).

**Change.** Additive. Two new tables, two enums, one index, two columns on `attendance_sessions` (NULL for every existing row: no existing session had a live-class proposal) and triggers. No existing row changes.

| Object | Change |
|---|---|
| `live_event_kind` (new enum) | `room_created`, `room_destroyed`, `occupant_joined`, `occupant_left` |
| `live_leave_source` (new enum) | `event` (an "occupant left" event), `room_destroyed` (filled in from the room-destroyed occupant list) |
| `live_events` (new) | `live_session_id` (FK, CASCADE), `dedup_key` UNIQUE, `kind`, `meeting_id`, `breakout_room_id`, `occupant_jid`, `participant_id` (the token's user id as sent), `occurred_at`, `payload` jsonb, `received_at`; index `(live_session_id, occurred_at)`; rows can't be edited |
| `live_participation` (new) | `live_session_id` (FK, CASCADE), `user_id` (FK users, RESTRICT), `meeting_id`, `breakout_room_id` (`''` = main room), `occupant_jid`, `joined_at`, `left_at`, `left_source`, `created_at`; UNIQUE `(live_session_id, breakout_room_id, occupant_jid, joined_at)`; index `(live_session_id, user_id)` |
| `live_sessions` | + index on `lower(room)` (Jitsi lower-cases room names; events are matched to a live class case-insensitively) |
| `attendance_sessions` | + `live_min_minutes integer` (1–1440), + `live_min_percent integer` (1–100); at most one is set |

**Rules enforced by the database:**
- A received event is stored once (UNIQUE `dedup_key`) and can't be edited (append-only trigger on UPDATE; deleting is allowed so that deleting a live class still works).
- An interval's user is enrolled in, or on the staff of, the live class's course (trigger). Its live class, room, occupant, user and join time never change; its leave time can only be set once, never before the join time, and only together with how it was learned (CHECKs + trigger).
- An attendance session linked to a live class must be of the same course (trigger); its proposal minimum is in range, and at most one kind is set (CHECK).

**Not enforced by the database (server):** that the request really came from the Jitsi server (bearer secret, checked in the endpoint), that the room is a known live class (checked before anything is stored), that tokens are issued only inside the join window and only to enrolled students and course staff (join route), and which students are proposed as present (computed on the server; staff review and save through the existing attendance flow, which writes the history).

**Rollback.** Discards all captured live-class participation (take a backup first). Attendance marks already saved are kept.

```sql
DROP TRIGGER live_events_append_only ON live_events;
DROP TRIGGER live_participation_rules ON live_participation;
DROP TRIGGER attendance_sessions_live_course ON attendance_sessions;
DROP FUNCTION eduwave_live_participation_rules(), eduwave_attendance_live_course();
DROP TABLE live_participation, live_events;
DROP INDEX live_sessions_room_lower_idx;
ALTER TABLE attendance_sessions DROP CONSTRAINT attendance_sessions_live_min_check, DROP COLUMN live_min_minutes, DROP COLUMN live_min_percent;
DROP TYPE live_leave_source, live_event_kind;
-- then remove 0012 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0011_resources_overrides` (Phase 4, written before the change)

**Status.** Implemented in 4.10.0 (in QA). Verified on PGlite as a fresh install (migrate + seed, `drizzle-kit generate` reports no pending change) and by a scripted check of the rules below on the seeded data (25 checks: label completion/tick/requirement refused, kind fixed, page/material shapes, folder-only files, stored files deleted with the folder, enrolled-only overrides, reasons, append-only history and events, attempt 3 refused without and accepted with an override, quiz limit and override removal refused below attempts made, attempt after the deadline refused, both precedence functions). **Not yet verified as an upgrade of a seeded 0010 database, and not on PostgreSQL** (QA).

**Design choices.**
- **Pages, folders and labels are resources.** A new `resources.kind` (`material` = the existing link/file materials, `page`, `folder`, `label`) keeps them inside the 4.7 machinery unchanged: completion rules, views, restrictions, the cycle check and the delete cleanup all already work on resources. A page stores its Markdown in `resources.body`; a folder's files are rows of `resource_files`; a label is its title (and optional description) shown inline in the outline. Labels never complete: the database refuses completion rules, ticks, course-completion requirements and completion conditions that name a label, and progress counts leave labels out.
- **Quiz review options are two arrays on `quizzes`**: what a student sees right after an attempt (`review_immediate`) and after the quiz closes (`review_after_close`), each a set of `score`, `responses`, `marks` (right/wrong), `answers` (correct answers), `explanations`. The defaults reproduce the pre-4.10 behaviour: immediately = score and responses; after close = everything. "Closes" means the latest deadline of anyone (the quiz deadline or any override's deadline) plus the 10-second grace, so a student with an extension can't be sent the key by someone who already finished. Unreleased grades (4.6) still remove score, marks, answers and explanations whatever the options say.
- **Overrides and extensions are rows that are never deleted by the app.** `quiz_overrides` (time limit, opening, deadline, attempts) and `assignment_extensions` (due date, late window) target one student or one group (4.8). A NULL value keeps the quiz's or assignment's own value; removing an override sets every value to NULL with a reason (the row stays, like `grade_overrides`). A trigger copies every insert and change into `override_events` (append-only: who, old values, new values, reason, when).
- **Precedence, in one SQL function per kind** (`eduwave_quiz_override(quiz, student)`, `eduwave_assignment_extension(assignment, student)`), used by the triggers and by the app: a student's own override wins field by field; otherwise the most generous value of the groups they are in (earliest opening, latest deadline, longest time limit, most attempts, latest due date, longest late window); otherwise the item's own value. An extension's due date never moves the due date earlier (`greatest(extension, assignment due)`).
- **Activity events** (`activity_events`): course opened, material/page/folder viewed, file downloaded, quiz started, quiz submitted (by the student), assignment submitted, post written. Only students' events are recorded, with only user, course, item, kind and time. Retention is open decision D7: rows are append-only for updates but may be deleted, so `npm run db:purge-activity -- <days>` (or `ACTIVITY_RETENTION_DAYS`) removes old events; nothing is purged automatically.

**Change.** Additive. Every existing resource gets `kind = 'material'`, `body = NULL` (its URL or file is unchanged, and the existing "exactly one of URL or file" rule still applies to materials). Every existing quiz gets the default review options (today's behaviour). No override, extension or event exists after the upgrade, so every deadline, timer and attempt limit is unchanged.

| Object | Change |
|---|---|
| `resource_kind` (new enum) | `material`, `page`, `folder`, `label` |
| `quiz_review_item` (new enum) | `score`, `responses`, `marks`, `answers`, `explanations` |
| `activity_event_kind` (new enum) | `course_viewed`, `resource_viewed`, `file_downloaded`, `quiz_started`, `quiz_submitted`, `assignment_submitted`, `post_created` |
| `resources` | + `kind resource_kind NOT NULL DEFAULT 'material'`, + `body text`; CHECK `resources_url_xor_file_check` replaced by `resources_kind_shape_check` (material: exactly one of URL/file, no body; page: body of 1–100,000 characters, no URL/file; folder and label: no URL, file or body); `UNIQUE (id, course_id)` |
| `resource_files` (new) | PK `(resource_id, file_id)`, `course_id`, `position ≥ 0`; composite FKs `(resource_id, course_id)` → `resources` and `(file_id, course_id)` → `files`, both `ON DELETE CASCADE`; `UNIQUE (file_id)` |
| `quizzes` | + `review_immediate quiz_review_item[] NOT NULL DEFAULT '{score,responses}'`, + `review_after_close quiz_review_item[] NOT NULL DEFAULT '{score,responses,marks,answers,explanations}'` |
| `quiz_overrides` (new) | `course_id`, `quiz_id` (composite FK → `quizzes (id, course_id)`, CASCADE), `user_id` (FK users, RESTRICT) or `group_id` (composite FK → `course_groups (id, course_id)`, RESTRICT): exactly one; `time_limit_minutes` 1–1440, `opens_at`, `deadline` (opens < deadline when both are set), `max_attempts` 1–10, `reason` (1–1000), `set_by`, `updated_at`; UNIQUE `(quiz_id, user_id, group_id)` NULLS NOT DISTINCT |
| `assignment_extensions` (new) | same shape for assignments: `due_at`, `late_days` 0–60 |
| `override_events` (new) | `course_id`, `quiz_id` or `assignment_id`, `user_id` or `group_id`, `old_values`/`new_values` (jsonb), `reason`, `changed_by`, `created_at`; append-only |
| `activity_events` (new) | `course_id` (CASCADE), `user_id` (RESTRICT), `item_id` (no FK: a material, quiz, assignment or thread), `kind`, `created_at`; indexes `(course_id, created_at)`, `(course_id, user_id, created_at)`, `(item_id)`; append-only for updates |

**Rules enforced by the database:**
- A resource's shape matches its kind (CHECK); a resource's kind never changes (trigger); a folder file belongs to a folder of the same course (composite FKs + trigger); deleting a folder or one of its file rows deletes the stored file unless something else uses it (trigger).
- A label can't have a completion rule, a completion tick, be a course-completion requirement, or be named by a completion condition (triggers).
- An override or extension names a student enrolled in the course or a group of the course, never both; its target never changes; values are in range; a reason is given (CHECKs, composite FK, trigger). Every insert and change is written to `override_events` (trigger, append-only).
- Starting an attempt uses the student's overridden values: not before the (overridden) opening, not after the (overridden) deadline (new), and within the (overridden) number of attempts (trigger on `attempts`, replaced). A quiz's or an override's attempt limit can't drop below an attempt a student already made under it (triggers on `quizzes`, replaced, and on `quiz_overrides`).
- Activity events can't be edited (append-only trigger on UPDATE); deleting them (retention) is allowed.

**Not enforced by the database (server):** the time limit of an open attempt and saving answers before the (overridden) deadline (as before 4.10, the server checks them); an assignment's (extended) submission window (as before, the server checks it); review options (applied on the server before rendering); recording an event for every view (best effort: a failed insert never blocks the page).

**Rollback.** Discards pages, folders (and their stored files), labels, review options, overrides, extensions, their history and activity events (take a backup first).

```sql
-- First, while the cleanup trigger still exists (it deletes each folder's stored files):
DELETE FROM resources WHERE kind <> 'material';
DROP TRIGGER resource_files_rules ON resource_files;
DROP TRIGGER resource_files_cleanup ON resource_files;
DROP TRIGGER resources_kind_fixed ON resources;
DROP TRIGGER activity_completion_rules_not_label ON activity_completion_rules;
DROP TRIGGER completions_not_label ON completions;
DROP TRIGGER course_completion_items_not_label ON course_completion_items;
DROP TRIGGER access_conditions_not_label ON access_conditions;
DROP TRIGGER quiz_overrides_rules ON quiz_overrides;
DROP TRIGGER quiz_overrides_history ON quiz_overrides;
DROP TRIGGER quiz_overrides_attempts_used ON quiz_overrides;
DROP TRIGGER assignment_extensions_rules ON assignment_extensions;
DROP TRIGGER assignment_extensions_history ON assignment_extensions;
DROP TRIGGER override_events_append_only ON override_events;
DROP TRIGGER activity_events_append_only ON activity_events;
DROP FUNCTION eduwave_resource_files_rules(), eduwave_resource_file_cleanup(), eduwave_resource_kind_fixed(), eduwave_not_label(),
  eduwave_override_rules(), eduwave_override_history(), eduwave_quiz_override_attempts_used();
-- restore the 0005 versions of eduwave_attempt_rules() and eduwave_max_attempts_used() (drizzle/0005_question_bank.sql), then:
DROP FUNCTION eduwave_quiz_override(uuid, uuid), eduwave_assignment_extension(uuid, uuid);
DROP TABLE activity_events, override_events, assignment_extensions, quiz_overrides;
DROP TABLE resource_files;
ALTER TABLE resources DROP CONSTRAINT resources_kind_shape_check, DROP CONSTRAINT resources_id_course_unique, DROP COLUMN kind, DROP COLUMN body,
  ADD CONSTRAINT resources_url_xor_file_check CHECK (num_nonnulls(url, file_id) = 1);
ALTER TABLE quizzes DROP COLUMN review_immediate, DROP COLUMN review_after_close;
DROP TYPE activity_event_kind, quiz_review_item, resource_kind;
-- then remove 0011 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0010_marking` (Phase 4, written before the change)

**Status.** Implemented in 4.9.0 (in QA). Verified on PGlite as a fresh install (migrate + seed, `drizzle-kit generate` reports no pending change) and by a scripted check of the rules below on the seeded data (24 checks: frozen criteria and levels, foreign levels and scores refused, one current scheme, group assignments refused, every state rule, append-only history, workflow switch-off refused). **Not yet verified as an upgrade of a seeded 0009 database, and not on PostgreSQL** (QA).

**Design choices.**
- **One marking scheme per assignment at a time, versioned.** A scheme (`marking_schemes`) is either a rubric (criteria with ordered levels, each level with a description and points) or a marking guide (criteria with a maximum score). At most one scheme per assignment is *current* (`retired_at IS NULL`). Criteria and levels are never updated in place. Saving a scheme that no submission has been marked with replaces it; saving one that has been used retires it and inserts version N+1, so every grade keeps the version it was marked with (`submissions.marking_scheme_id`). Removing a used scheme retires it; an unused one is deleted.
- **Per-criterion results.** `marking_results` holds one row per (submission, criterion) of the scheme the submission was last marked with: the chosen level (rubric) or the score (guide), and an optional comment. Re-marking with the same version updates the rows; marking with a newer version deletes the old rows first. The resulting grade is written to `submissions.grade` with a `grade_events` row in the same transaction, exactly as `gradeSubmission` does.
- **Grade calculation (app).** Grade = sum of the chosen levels' points (rubric) or of the scores (guide). If the scheme's maximum (rubric: the sum of each criterion's highest level; guide: the sum of the maximum scores) differs from the assignment's maximum points, the sum is scaled: `sum / scheme maximum × assignment maximum`, rounded to the nearest whole point, halves up (grades stay whole numbers as today). Points and scores may be whole or half points.
- **Marking workflow (optional per assignment, default off).** `assignments.marking_workflow`; each submission has `marking_state` (`not_marked` → `in_marking` → `in_review` → `ready_for_release` → `released`), with who moved it last (`marking_state_by`). Every change is copied by a trigger into `marking_events` (append-only: who, from, to, when). Graders (`grade.edit`, TAs included) move submissions between the first four states; `released` needs `course.manage` (app check).
- **How the workflow combines with 4.6's per-item release.** A student sees a grade, its rubric/guide results, feedback and feedback files only when the item's grades are released (`assignments.grades_released`) **and** either the workflow is off or their submission is `released`. Both switches must be "on"; each hides on its own.
- **Group assignments are out of this release.** A scheme or the workflow can't be used on a group assignment (4.8): enforced by the database (below). Group grading is unchanged.

**Change.** Additive only. Every existing assignment gets `marking_workflow = false` and no scheme; every existing submission gets `marking_state = 'not_marked'` (ignored while the workflow is off) and `marking_scheme_id = NULL`. Grades, visibility and history are unchanged.

| Object | Change |
|---|---|
| `marking_scheme_kind` (new enum) | `rubric`, `guide` |
| `marking_state` (new enum) | `not_marked`, `in_marking`, `in_review`, `ready_for_release`, `released` |
| `marking_schemes` (new) | `course_id`, `assignment_id` (composite FK `(assignment_id, course_id)` → `assignments`, `ON DELETE CASCADE`), `kind`, `version` (≥ 1, UNIQUE per assignment), `created_by`, `created_at`, `retired_at`; partial UNIQUE index: one current scheme per assignment; `UNIQUE (id, assignment_id)` |
| `marking_criteria` (new) | `scheme_id` (`ON DELETE CASCADE`), `position`, `title` (1–200 chars), `description` (≤ 2000), `max_score` (guides only, > 0, whole or half); `UNIQUE (id, scheme_id)` |
| `marking_levels` (new) | `criterion_id` (`ON DELETE CASCADE`), `position`, `description` (1–500 chars), `points` (≥ 0, whole or half); `UNIQUE (id, criterion_id)` |
| `marking_results` (new) | PK `(submission_id, criterion_id)`; `scheme_id`; `level_id` or `score` (exactly one); `comment` (≤ 2000). Composite FKs: `(criterion_id, scheme_id)` → criteria, `(level_id, criterion_id)` → levels, `(submission_id, scheme_id)` → `submissions (id, marking_scheme_id)`; all RESTRICT |
| `marking_events` (new) | `submission_id` (RESTRICT), `from_state`, `to_state`, `changed_by` (RESTRICT), `created_at`; append-only |
| `assignments` | + `marking_workflow boolean NOT NULL DEFAULT false`; CHECK: not together with `group_set_id` |
| `submissions` | + `marking_scheme_id` (composite FK `(marking_scheme_id, assignment_id)` → `marking_schemes (id, assignment_id)`, RESTRICT), + `marking_state NOT NULL DEFAULT 'not_marked'`, + `marking_state_by` (FK users), + `marking_state_at`; `UNIQUE (id, marking_scheme_id)` (target of the results FK) |

**Rules enforced by the database:**
- A scheme belongs to an assignment of the same course; a submission's scheme belongs to the submission's own assignment; a result's criterion belongs to the result's scheme, its level to its criterion, and its scheme is the one the submission is marked with (composite FKs). A submission can't switch scheme while it still has results of the old one.
- Rubric results name a level and no score; guide results name a score between 0 and the criterion's maximum and no level (trigger).
- Criteria and levels are never updated; none can be added to or deleted from a scheme that is retired or that any submission has been marked with; a scheme's identity (assignment, kind, version, author) never changes and it can only be retired once (triggers). A used scheme, criterion or level can't be deleted (FKs RESTRICT).
- A scheme or the workflow can't be put on a group assignment, and an assignment with a current scheme can't become a group assignment (CHECK + triggers).
- A new submission starts `not_marked`. The state changes only while the assignment's workflow is on and the change names who made it; `ready_for_release` and `released` need a grade; `released` is reached only from `ready_for_release`; a released submission stays released. Every change is written to `marking_events` by a trigger (append-only).
- The workflow can't be switched off while a graded submission is unreleased (that would show students marks nobody released).

**Not enforced by the database (server):** that the grade equals the (scaled) sum of the results (written together in one transaction by the app); that every criterion of the scheme has a result; that `released` is set only by staff with `course.manage`; that a scheme has at least one criterion and a rubric criterion at least one level.

**Rollback.** Discards every scheme, per-criterion result and workflow history; grades stay (take a backup first).

```sql
DROP TRIGGER marking_events_append_only ON marking_events;
DROP TRIGGER submissions_marking_state_log ON submissions;
DROP TRIGGER submissions_marking_state_rules ON submissions;
DROP TRIGGER assignments_marking_workflow_rules ON assignments;
DROP TRIGGER assignments_group_set_no_scheme ON assignments;
DROP TRIGGER marking_results_rules ON marking_results;
DROP TRIGGER marking_levels_frozen ON marking_levels;
DROP TRIGGER marking_criteria_frozen ON marking_criteria;
DROP TRIGGER marking_schemes_rules ON marking_schemes;
DROP FUNCTION eduwave_marking_scheme_rules(), eduwave_marking_criteria_frozen(), eduwave_marking_levels_frozen(),
  eduwave_marking_result_rules(), eduwave_marking_state_rules(), eduwave_marking_state_log(), eduwave_marking_workflow_rules(),
  eduwave_assignment_group_set_no_scheme(), eduwave_marking_scheme_used(uuid);
DROP TABLE marking_events, marking_results;
ALTER TABLE submissions DROP CONSTRAINT submissions_marking_scheme_fk, DROP CONSTRAINT submissions_id_scheme_unique,
  DROP COLUMN marking_scheme_id, DROP COLUMN marking_state, DROP COLUMN marking_state_by, DROP COLUMN marking_state_at;
ALTER TABLE assignments DROP CONSTRAINT assignments_marking_workflow_check, DROP COLUMN marking_workflow;
DROP TABLE marking_levels, marking_criteria, marking_schemes;
DROP TYPE marking_state, marking_scheme_kind;
-- then remove 0010 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0009_groups` (Phase 4, written before the change)

**Status.** Implemented in 4.8.0 (in QA). Verified on PGlite as a fresh install (migrate + seed, `drizzle-kit generate` reports no pending change) and by a scripted check of the rules below on the seeded data. **Not yet verified as an upgrade of a seeded 0008 database, and not on PostgreSQL** (QA).

**Design choices.**
- **Groups are data of a course.** A course has group sets (`group_sets`, e.g. "Lab teams"); a set has groups (`course_groups`); `group_members` lists who is in each. Generating groups (from linked class sections, or a random split) only writes these rows: nothing is derived later.
- **One submission per group, one grade row per member.** A group assignment (`assignments.group_set_id` set) gets one `group_submissions` row per group (UNIQUE assignment + group). Its versions are ordinary `submission_versions` rows with `group_submission_id` set instead of `submission_id`, and `submitted_by` records which member handed each one in. Every member also gets an ordinary `submissions` row linked to the group submission (`submissions.group_submission_id`). That row carries the member's grade and mirrors the latest version (text, first file, time), so the gradebook, completion, grade release, the student's grades page and the "graded" notifications keep reading `submissions` exactly as before.
- **Same grade by default, individual grade with a reason.** Grading the group writes the group's grade and feedback to `group_submissions` and copies them to every linked member row whose `individual_grade` is false, with a `grade_events` row per member (same transaction). An individual grade sets `individual_grade = true` on one member's row and records the reason in `grade_events.reason` (new column). Reverting to the group's grade is another grade change with a reason.
- **Membership changes never move work.** A member row's `group_submission_id` never changes (trigger), and no row is deleted. A student moved to another group after their old group submitted keeps the old group's submission and grade for that assignment (read-only for them); their new group's submission doesn't include them for that assignment. Students who join a group are linked to its submission at the group's next version or when it is graded.

**Change.** Additive only.

| Object | Change |
|---|---|
| `group_sets` (new) | `course_id`, `name` (1–80 chars, UNIQUE per course), `UNIQUE (id, course_id)` |
| `course_groups` (new) | `course_id`, `group_set_id` (composite FK to the set of the same course, `ON DELETE CASCADE`), `name` (UNIQUE per set) |
| `group_members` (new) | `(group_id, user_id)` primary key; `group_set_id` + `course_id` denormalised so the database can check them; `UNIQUE (group_set_id, user_id)`; composite FK `(course_id, user_id) → enrollments` `ON DELETE CASCADE` |
| `group_submissions` (new) | `assignment_id` (RESTRICT), `group_id` (RESTRICT), `grade`, `feedback`, `graded_at`, `graded_by`; UNIQUE `(assignment_id, group_id)` |
| `assignments` | + `group_set_id` (nullable; composite FK to a set of the same course). NULL = individual, so every existing assignment stays individual. |
| `submissions` | + `group_submission_id` (nullable, RESTRICT), + `individual_grade boolean NOT NULL DEFAULT false` (CHECK: only on group rows) |
| `submission_versions` | `submission_id` becomes nullable; + `group_submission_id` (RESTRICT), + `submitted_by` (RESTRICT); CHECK exactly one owner; group versions must name the submitter; UNIQUE `(group_submission_id, version_number)`. Existing rows keep `submission_id` and get `submitted_by` = NULL (meaning "the submission's student"). |
| `grade_events` | + `reason` (nullable, ≤ 1000 chars). Existing rows: NULL. |
| `access_condition_kind` | + values `group`, `group_set`; `access_conditions` + `group_id`, `group_set_id` (composite FKs to the same course, no cascade), shape CHECK extended |

**Rules enforced by the database:**
- A group and its set belong to the same course; a member is enrolled in the course (composite FKs); a student is in at most one group per set (UNIQUE).
- A group assignment's set belongs to the assignment's course; the set (or a group with a submission) can't be deleted while used (FKs). An assignment can't switch between individual and group (or change set) once anyone has submitted (trigger).
- A group submission's group belongs to the assignment's set; its grade is between 0 and the assignment's maximum, and the maximum can't drop below it (triggers).
- A member's row is linked to a group submission exactly when the assignment is a group assignment, to a submission of the same assignment, and the link never changes (trigger).
- A group version is added only by a current member of the group, never after the group submission is graded, with consecutive numbers (trigger). Its files belong to the course and were uploaded by the version's submitter or are kept from an earlier version of the same group submission; at most `max_files` (trigger). Versions stay append-only (existing trigger).
- A restriction condition on a group or a set names one of the same course and can't be left dangling: the group or set can't be deleted while a condition uses it (composite FKs).

**Not enforced by the database (server):** that non-individual member grades equal the group's grade (written together in one transaction by the app); that an individual grade has a reason (the app requires one; the column is nullable because older history has none); group membership changes are not logged in a history table (only in the audit log).

**Rollback.** Discards every group, group submission (with its versions) and group restriction (take a backup first).

```sql
DELETE FROM access_conditions WHERE kind::text IN ('group', 'group_set');
DELETE FROM submission_files WHERE version_id IN (SELECT id FROM submission_versions WHERE group_submission_id IS NOT NULL); -- needs the append-only maintenance switch
DELETE FROM submission_versions WHERE group_submission_id IS NOT NULL;                                               -- idem
-- member rows of group submissions are student grades: export them first, then delete (grade_events restrict) or keep as individual rows:
UPDATE submissions SET group_submission_id = NULL, individual_grade = false;
DROP TRIGGER ... (the 0009 triggers listed in drizzle/0009_groups.sql);
ALTER TABLE access_conditions DROP COLUMN group_id, DROP COLUMN group_set_id;  -- and restore the 0008 shape CHECK
ALTER TABLE grade_events DROP COLUMN reason;
ALTER TABLE submission_versions DROP COLUMN group_submission_id, DROP COLUMN submitted_by, ALTER COLUMN submission_id SET NOT NULL;
ALTER TABLE submissions DROP COLUMN group_submission_id, DROP COLUMN individual_grade;
ALTER TABLE assignments DROP COLUMN group_set_id;
DROP TABLE group_submissions, group_members, course_groups, group_sets;
-- restore the 0006/0007 versions of eduwave_submission_version_rules(), eduwave_submission_file_rules(),
-- eduwave_max_points_above_grades(); enum values can't be dropped in PostgreSQL (unused values are harmless)
-- then remove 0009 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0008_completion_access` (Phase 3 P2, written before the change)

**Status.** Implemented in 4.7.0 (in QA). Verified on PGlite as a fresh install (migrate + seed). **Not yet verified as an upgrade of a seeded 0007 database, and not on PostgreSQL** (QA).

**Design choices.**
- **Default = today.** A rule row exists only where staff changed something. With no row: materials and live classes complete by a manual tick, assignments and quizzes on submission (exactly today's progress), and nothing is restricted. So after the upgrade every existing tick is kept, no item is restricted and every progress number is unchanged.
- **Activity completion is computed on the server** from recorded evidence, each with its own time: a manual tick (`completions.completed_at`), a first view (`activity_views.viewed_at`, new), a submission (first version time), a released grade (`graded_at`, the attempt's finish time, or the override's time). Released grades only, overrides included (the gradebook's value). The completion time is the time of the evidence that satisfies the condition. Activity completion is not stored as its own row: it can change (a tick removed, a grade changed or unreleased), and deriving it avoids a second copy that could drift.
- **Course completion is recorded once** (`course_completions`, primary key course + student, no updates or deletes): the first time the server finds that a student meets the criteria, the row is written. Later changes to the criteria or grades don't remove it.
- **Restrictions** are rows per target (an activity or a section) with conditions (`from_date`, `until_date`, `completion` of another activity, `grade` ≥ X% in an assignment or quiz), combined with `all` or `any`, shown `greyed` (with the reason) or `hidden`. An activity in a restricted section is restricted by the section too. Evaluated on the server for students only; staff bypass.
- **Cycles are refused when saved**, by the database: the graph "target needs item" (conditions) plus "activity needs its section" must stay acyclic.

**Change.** Additive only: new enums, seven new tables, functions and triggers. No existing column or row changes.

| Object | Change |
|---|---|
| enums | `activity_kind` (`resource`, `assignment`, `quiz`, `live`), `completion_condition` (`manual`, `viewed`, `submitted`, `graded`, `min_grade`), `access_target_kind` (activity kinds + `section`), `access_combine` (`all`, `any`), `access_display` (`greyed`, `hidden`), `access_condition_kind` (`from_date`, `until_date`, `completion`, `grade`) |
| `activity_completion_rules` (new) | Per activity (primary key `item_id`): `course_id`, `item_kind`, `condition`, `min_percent` (1–100, only for `min_grade`), `updated_by`, `updated_at` |
| `activity_views` (new) | First time a student opened a material or joined a live class through eduWave: `(user_id, item_id)` primary key, `course_id`, `viewed_at` |
| `access_restrictions` (new) | One per target (`target_id` UNIQUE): `course_id`, `target_kind`, `combine`, `display`, `updated_by`, `updated_at`; `UNIQUE (id, course_id)` |
| `access_conditions` (new) | `restriction_id` + `course_id` (composite FK to the restriction, `ON DELETE CASCADE`), `kind`, `at`, `item_id`, `min_percent`, `position` |
| `course_completion_settings` (new) | Per course: `min_total_percent` (nullable, 1–100), `updated_by`, `updated_at` |
| `course_completion_items` (new) | `(course_id, item_id)` primary key, `item_kind`: the activities required for course completion |
| `course_completions` (new) | `(course_id, user_id)` primary key, `completed_at`, `recorded_at`; append-only |

**Rules enforced by the database:**
- Every rule, view, required item and restriction names a real activity (or section) **of the same course** and of the kind it says (trigger, `eduwave_activity_kind()`). Views only for materials and live classes.
- A completion condition fits the activity: materials and live classes `manual` or `viewed`; assignments and quizzes `submitted`, `graded` or `min_grade`; `min_percent` is set exactly for `min_grade` (CHECKs).
- A condition's shape matches its kind: dates have `at` only; `completion` has an activity; `grade` has an assignment or quiz and `min_percent` 1–100 (CHECK + trigger). A condition can't point at its own target.
- **No cycles**: after any condition is saved, the course's dependency graph (conditions + "activity in section") must be acyclic, checked under a per-course advisory lock (trigger, `eduwave_access_cycle()`).
- A course completion record can't be changed or deleted (`eduwave_append_only()`); the course can't be deleted while it has one (`ON DELETE RESTRICT`).
- Deleting an activity or section (by any path) removes its rules, views, restrictions, conditions that name it, and its course-completion requirement (trigger), so nothing points at a ghost. The app refuses to delete an activity that another activity's restriction depends on (so access is never opened as a side effect).

**Not enforced by the database (server):** whether a student meets a restriction or a completion condition (needs the clock, released grades and the gradebook's calculation); that an activity moved into another section later doesn't create a cycle (evaluation treats a cycle as "not available").

**Rollback.** Discards every completion condition, view, restriction and course-completion record (take a backup first).

```sql
DROP TRIGGER resources_access_cleanup ON resources;  DROP TRIGGER assignments_access_cleanup ON assignments;
DROP TRIGGER quizzes_access_cleanup ON quizzes;  DROP TRIGGER live_sessions_access_cleanup ON live_sessions;
DROP TRIGGER sections_access_cleanup ON sections;
DROP TABLE course_completions, course_completion_items, course_completion_settings, access_conditions, access_restrictions,
  activity_views, activity_completion_rules;
DROP FUNCTION eduwave_delete_access_refs(), eduwave_access_no_cycle(), eduwave_access_condition_rules(), eduwave_access_target_valid(),
  eduwave_activity_ref_valid(), eduwave_access_cycle(uuid), eduwave_activity_kind(uuid, uuid);
DROP TYPE access_condition_kind, access_display, access_combine, access_target_kind, completion_condition, activity_kind;
-- then remove 0008 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0007_gradebook` (Phase 3, written before the change)

**Status.** Implemented in 4.6.0 (in QA). Verified on PGlite as a fresh install (migrate + seed). **Not yet verified as an upgrade of a seeded 0006 database, and not on PostgreSQL** (QA).

**Design choices.**
- **Default = today.** Every existing course becomes `points` mode (sum of earned ÷ sum of possible, exactly today's calculation), gets today's 10-point scale as data, and every assignment and quiz stays **released**. So every number, letter and GPA is unchanged after the upgrade.
- **Weighted mode** = Σ(category weight × category percentage) ÷ Σ(weights of categories that have counted items). A category with nothing counted yet doesn't pull the total down (its weight is re-normalised away). Uncategorised items are **not allowed** in weighted mode: switching is refused until every assignment and quiz has a category, and while a course is weighted, new or edited items must name one. (Checked on the server; a multi-row rule like this isn't a good fit for a trigger.)
- **Overrides are rows, never edits of student work.** An override replaces the value the gradebook uses for one item (or the course total/letter); the submission, attempt and its score stay as they were. Removing an override sets its value to NULL with a reason: the row stays so the history keeps pointing at it.
- **Release** hides an item from students only. Staff views, exports and calculations are unchanged.

**Change.** Additive: one enum, new columns with defaults that keep today's behaviour, four new tables, triggers.

| Object | Change |
|---|---|
| enum `grade_total_method` | `points`, `weighted` |
| `courses.grade_total_method` | New, `NOT NULL DEFAULT 'points'` |
| `grade_categories` (new) | Per course: `name` (unique per course), `weight` (0–100, CHECK), `position`. `UNIQUE (id, course_id)` for composite FKs |
| `assignments`, `quizzes` | New `grade_category_id` (nullable; single FK `ON DELETE SET NULL` plus composite FK `(grade_category_id, course_id)` so the category is of the same course: same pattern as `section_id`), `grades_released boolean NOT NULL DEFAULT true`, `UNIQUE (id, course_id)` |
| `grade_bands` (new) | The course's scale: `(course_id, letter)` primary key, `label`, `min_percent` (integer 0–100), `points` (≥ 0). Letters 1–8 characters |
| `grade_overrides` (new) | One row per student per target: an assignment, a quiz, or neither (= the course total). `points` (item), `percent` and `letter` (course total), mandatory `reason`, `set_by`, `updated_at`. UNIQUE `NULLS NOT DISTINCT (course_id, student_id, assignment_id, quiz_id)` (PostgreSQL 15+, already the minimum) |
| `grade_override_events` (new) | **Append-only history** of every override and removal: old and new values, reason, who, when. Written by a trigger |

**Back-fill.** Every existing course gets the eight bands of today's `GRADE_SCALE` (O 90 10, A+ 80 9, A 70 8, B+ 60 7, B 50 6, C 45 5, P 40 4, F 0 0). Column defaults do the rest (`points` mode, released, uncategorised).

**Rules enforced by the database:**
- A category's weight is 0–100; an item's category belongs to the item's course (composite FK).
- Each new course gets the default scale (trigger `AFTER INSERT ON courses`), so every course has its scale as data. Band letters are unique per course, minimums 0–100, points ≥ 0. Strictly descending minimums and a band starting at 0 are checked by the server when the scale is saved (a whole-scale rule, saved in one transaction).
- An override targets at most one item; item overrides carry points (≥ 0, and ≤ the assignment's maximum), course overrides a percent (0–100) and/or a letter; the reason is non-empty. The item belongs to the override's course (composite FKs) and the student is enrolled (trigger). A course override's letter must exist in the course's scale (composite FK to `grade_bands`), so a letter in use can't be removed from the scale.
- An override's course, student and target can't be changed after creation (trigger); overrides with history can't be deleted (`ON DELETE RESTRICT` from the history). So an assignment or quiz that ever had an override (even one later removed) can't be deleted either; `deleteActivity` checks for this and says so.
- Every insert or change of an override writes a `grade_override_events` row (trigger), which is append-only (`eduwave_append_only()`). Its "old" value is the previous override value; NULL means no override was in force (the calculated grade counted). Since `0016` the row also keeps that calculated grade (`calculated_points` / `calculated_percent`, see the `0016` plan).
- A quiz override is ≤ the quiz's possible points (`eduwave_quiz_possible(quiz)`: fixed questions' points + each random slot's picks × points, as `quizPossible` computes them), and a quiz's questions or random slots can't be changed so that it is worth less than an override already given: deferred constraint triggers on `questions` and `quiz_slots`, checked at COMMIT because an edit replaces the content by delete + insert inside one transaction (added in QA round 1, 4.6.0). An assignment's `max_points` can't drop below an override (`eduwave_max_points_above_grades()`).

**Rollback.** Discards categories, custom scales, overrides and their history, and the release flags (take a backup first).

```sql
DROP TRIGGER courses_default_grade_scale ON courses;
DROP TRIGGER grade_overrides_rules ON grade_overrides;  DROP TRIGGER grade_overrides_history ON grade_overrides;
DROP TRIGGER grade_override_events_append_only ON grade_override_events;
DROP TRIGGER questions_possible_above_overrides ON questions;  DROP TRIGGER quiz_slots_possible_above_overrides ON quiz_slots;
DROP FUNCTION eduwave_default_grade_scale(), eduwave_grade_override_rules(), eduwave_grade_override_history(),
  eduwave_quiz_possible_above_overrides(), eduwave_quiz_possible(uuid);
DROP TABLE grade_override_events, grade_overrides, grade_bands;
ALTER TABLE assignments DROP CONSTRAINT assignments_grade_category_same_course_fk, DROP CONSTRAINT assignments_id_course_unique,
  DROP COLUMN grade_category_id, DROP COLUMN grades_released;
ALTER TABLE quizzes DROP CONSTRAINT quizzes_grade_category_same_course_fk, DROP CONSTRAINT quizzes_id_course_unique,
  DROP COLUMN grade_category_id, DROP COLUMN grades_released;
DROP TABLE grade_categories;
ALTER TABLE courses DROP COLUMN grade_total_method;
DROP TYPE grade_total_method;
-- restore the 0001 version of eduwave_max_points_above_grades() (submissions only), then
-- remove 0007 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0006_assignment_versions` (Phase 3, written before the change)

**Status.** Implemented in 4.5.0 (in QA). Verified on PGlite: fresh install (migrate + seed) and an upgrade of a 0005 database holding a graded submission with a file and an ungraded text-only one (submissions and grade history unchanged; two version-1 rows and one version file created; the new triggers refused a version on the graded submission, a gap in version numbers, edits/deletes of versions, deleting a version's file and another student's file). **Not yet verified on PostgreSQL.**

**Design choice: `submissions` stays the graded row; versions hang off it.** One `submissions` row per student per assignment remains (grade, feedback, grader, grade history and the grading queue are untouched). Every (re)submission adds a read-only **version** under it. `submissions.submitted_at` and `submissions.text` keep mirroring the **latest** version, and `submissions.file_id` its first file, so every existing query (gradebook, queue, progress, late flags) keeps working unchanged. Files of earlier versions are no longer deleted on resubmission; a file kept from one version to the next is referenced again, not copied.

**Change.** Additive: one new column with a default that keeps today's behaviour, three new tables, triggers.

| Object | Change |
|---|---|
| `assignments.max_files` | New, `integer NOT NULL DEFAULT 1`, CHECK 1–20. 1 = today's behaviour (one file) |
| `submission_versions` (new) | `submission_id` (RESTRICT), `version_number` (≥ 1, UNIQUE per submission), `text`, `submitted_at`. Late is derived as today (`submitted_at > due_at`) |
| `submission_files` (new) | `(version_id, file_id)` primary key, `position`. Both FKs RESTRICT |
| `feedback_files` (new) | `submission_id` (RESTRICT), `file_id` (UNIQUE, RESTRICT), `uploaded_by`, `created_at` |

**Back-fill.** Every existing submission becomes **version 1** with its text and `submitted_at`; its `file_id` (if any) becomes that version's only file. Grades, feedback, `grade_events`, the grading queue and the gradebook read `submissions` and are therefore unchanged.

**Rules enforced by the database:**
- Versions and their file links are **append-only** (the existing `eduwave_append_only()` trigger), and RESTRICT foreign keys mean a submission, version or file that is part of student work can't be deleted as a side effect.
- A version can't be added to a graded submission; version numbers are consecutive per submission (trigger).
- A version's files belong to the assignment's course and were uploaded by the submitting student; a version holds at most the assignment's `max_files` files at the time it is written (trigger; lowering `max_files` later never touches older versions).
- A feedback file belongs to the submission's course (trigger).

**Rollback.** Discards versions before the latest one and all feedback files (take a backup first).

```sql
DROP TRIGGER submission_versions_append_only ON submission_versions;  DROP TRIGGER submission_files_append_only ON submission_files;
DROP TRIGGER submission_versions_rules ON submission_versions;  DROP TRIGGER submission_files_rules ON submission_files;
DROP TRIGGER feedback_files_rules ON feedback_files;
DROP FUNCTION eduwave_submission_version_rules(), eduwave_submission_file_rules(), eduwave_feedback_file_rules();
DROP TABLE feedback_files, submission_files, submission_versions;
ALTER TABLE assignments DROP CONSTRAINT assignments_max_files_check, DROP COLUMN max_files;
-- files that only older versions or feedback used stay in `files` (delete them by hand if wanted)
-- then remove 0006 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0005_question_bank` (Phase 3, written before the change)

**Status.** Implemented in 4.4.0 (in QA). Verified on PGlite: fresh install (migrate + seed, `test:db` 36/36) and an upgrade of a 0004 database holding a scored attempt (score, total, answers unchanged; the attempt became attempt 1; a second attempt is still refused). **Not yet verified on PostgreSQL.**

**Design choice: snapshots, not live links.** A quiz never points at a bank question. Adding a bank question to a quiz **copies** it into `questions` (with `bank_question_id` kept only as provenance, without a foreign key). A random slot copies **every** question of its category into the quiz as that slot's pool when the quiz is saved; each attempt picks N of them when it starts and records the picks in `attempts.layout`. Consequences:
- Editing or deleting a bank question never changes a quiz, a started attempt or a score (spec criterion 3). The existing "questions are frozen once a student has started" trigger keeps protecting what attempts were given, including random pools.
- To pick up bank edits, staff re-save the quiz **before** anyone starts (the pool is re-copied on save). After the first attempt the pool is frozen with the rest of the quiz.

**Change.** Additive. Two new enums, three new tables, new nullable or defaulted columns, and replaced CHECK constraints that accept every existing row.

| Object | Change |
|---|---|
| enum `question_type` | `single`, `multiple`, `true_false`, `short_answer`, `numerical` |
| enum `grading_method` | `highest`, `average`, `first`, `last` |
| `question_categories` (new) | Per course: `name` (unique per course). A category with questions can't be deleted (RESTRICT) |
| `bank_questions` (new) | Per course: category (composite FK keeps it in the same course), type, prompt, options, answer key columns, points, explanation, free-text `tags`, author, timestamps |
| `quiz_slots` (new) | "Random N questions from category X": `quiz_id`, `position`, `category_id` and `category_name` (snapshot; no FK, so deleting a category never touches a quiz), `pick_count`, `points` per picked question |
| `questions` | New `type` (default `single`), `points` (default 1), `correct_indexes int[]`, `accepted_answers text[]`, `numeric_answer`, `tolerance`, `slot_id` (composite FK to `quiz_slots(id, quiz_id)`: pool questions belong to a slot of the same quiz), `bank_question_id` (provenance only). `correct_index` becomes nullable (short answer and numerical have no options) |
| `quizzes` | New `opens_at` (nullable), `max_attempts` (default 1), `grading_method` (default `highest`) |
| `attempts` | New `attempt_number` (default 1). UNIQUE `(quiz_id, student_id)` is replaced by UNIQUE `(quiz_id, student_id, attempt_number)` plus a partial unique index allowing **one open attempt** per student per quiz |
| `answers` | `selected_index` becomes nullable; new `selected_indexes int[]` (multiple answer), `text_answer` (short answer), `number_answer` (numerical). Exactly one of the four is set |

**Back-fill.** None needed beyond column defaults: existing questions become `single` worth 1 point, existing quizzes allow 1 attempt graded by `highest`, existing attempts become attempt 1, existing answers keep `selected_index`. Scores already stored are not recomputed; new scoring gives the same result for single-choice questions worth 1 point (1 point when `selected_index = correct_index`).

**Rules enforced by the database:**
- Question shape per type (CHECK on both `questions` and `bank_questions`): single choice 2–6 options with a valid `correct_index`; true/false exactly 2 options and index 0 or 1; multiple answer 2–6 options and 1..n valid `correct_indexes`; short answer no options and 1–20 accepted answers; numerical no options, a value and `tolerance >= 0`. Points > 0.
- Exactly one response column per answer; `selected_indexes` within 0–5. The response is the right kind for the question's type: an option index for single choice and true/false, option indexes for multiple answer, text for short answer, a number for numerical (trigger `answers_kind`, added in QA round 1).
- An answer's question must be one this attempt was given (trigger on `answers`, using `attempts.layout`; attempts without a layout, from before 4.0, are exempt).
- Attempt numbers are ≥ 1 and ≤ the quiz's `max_attempts`; an attempt can't start before `opens_at`; an attempt's number and quiz never change after insert, so the maximum and "first"/"last attempt" can't be bypassed by renumbering (trigger on `attempts`, insert and update since QA round 1).
- `max_attempts` between 1 and 10 and can't be lowered below an attempt number already used (trigger on `quizzes`); `opens_at` < `deadline`.
- `quiz_slots`: `pick_count` and `points` > 0; slots are frozen once anyone has started (same trigger function as questions).
- Slot pools stay in their quiz (composite FK).

**Rollback.** Only safe before any multi-attempt, non-single-choice or random-slot data exists (otherwise it discards that data; take a backup first).

```sql
DROP TRIGGER answers_in_attempt ON answers;  DROP TRIGGER answers_kind ON answers;  DROP TRIGGER attempts_rules ON attempts;
DROP TRIGGER quizzes_max_attempts_used ON quizzes;  DROP TRIGGER quiz_slots_frozen ON quiz_slots;
DROP FUNCTION eduwave_answer_in_attempt(), eduwave_answer_kind(), eduwave_attempt_rules(), eduwave_max_attempts_used();
DELETE FROM answers WHERE selected_index IS NULL;                 -- non-choice answers
DELETE FROM attempts WHERE attempt_number > 1;                    -- extra attempts (their answers cascade)
ALTER TABLE answers DROP CONSTRAINT answers_one_response_check, DROP CONSTRAINT answers_selected_indexes_check,
  DROP COLUMN selected_indexes, DROP COLUMN text_answer, DROP COLUMN number_answer, ALTER COLUMN selected_index SET NOT NULL;
DROP INDEX attempts_one_open_idx;
ALTER TABLE attempts DROP CONSTRAINT attempts_quiz_student_number_unique, DROP CONSTRAINT attempts_number_check, DROP COLUMN attempt_number,
  ADD CONSTRAINT "attempts_quizId_studentId_unique" UNIQUE (quiz_id, student_id);
-- questions of other types and random pools must be removed (only possible on quizzes nobody started) before:
ALTER TABLE questions DROP CONSTRAINT questions_shape_check, DROP CONSTRAINT questions_points_check, DROP CONSTRAINT questions_slot_same_quiz_fk,
  DROP COLUMN type, DROP COLUMN points, DROP COLUMN correct_indexes, DROP COLUMN accepted_answers, DROP COLUMN numeric_answer,
  DROP COLUMN tolerance, DROP COLUMN slot_id, DROP COLUMN bank_question_id, ALTER COLUMN correct_index SET NOT NULL,
  ADD CONSTRAINT questions_options_check CHECK (cardinality(options) between 2 and 6 and correct_index >= 0 and correct_index < cardinality(options));
ALTER TABLE quizzes DROP CONSTRAINT quizzes_attempts_check, DROP CONSTRAINT quizzes_opens_check,
  DROP COLUMN opens_at, DROP COLUMN max_attempts, DROP COLUMN grading_method;
DROP TABLE quiz_slots, bank_questions, question_categories;
DROP TYPE question_type, grading_method;
-- then remove 0005 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

### Plan for `0004_attendance` (Phase 3, written before the change)

**Status.** Implemented in 4.3 as planned. Verified on PGlite and PostgreSQL 18, both as an upgrade from a 0003 database (existing rows unchanged) and as a fresh install (`test:db`, 36 checks).

**Change.** Additive only: five new tables, two enums (`attendance_status`, `correction_status`) and three triggers; no existing table altered.

| Table | Contents |
|---|---|
| `attendance_settings` | One row per course: `threshold_percent` (nullable: no hard-coded university threshold, D3) and `late_credit_percent` (how much a "late" counts: 100 = as present, 0 = as absent) |
| `attendance_sessions` | A class meeting of a course: date and time, topic, optional class section, optional linked live class, who created it |
| `attendance_records` | One per student per session: present, absent, late or excused, plus who marked it and when |
| `attendance_events` | **Append-only history** written by a trigger on every insert or update of a record: old status, new status, actor, reason, time. No code path can skip it |
| `attendance_corrections` | Student requests (requested status + reason) and staff decisions (approved/rejected, decided by, note). One pending request per student per session |

**Rules enforced by the database:**
- A student can only be marked in a session of a course they are enrolled in.
- Percentages stay within 0–100.
- History rows can't be edited or deleted (the same append-only trigger as the audit log).
- A session can't be deleted once it has records.

**Rollback.**

```sql
DROP TABLE attendance_events, attendance_corrections, attendance_records, attendance_sessions, attendance_settings;
DROP FUNCTION eduwave_attendance_enrolled(), eduwave_attendance_history();
DROP TYPE attendance_status, correction_status;
-- then remove 0004 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

Rollback discards only attendance data.

### Plan for `0003_institution` (Phase 2, written before the change)

**Change.** Additive only:
- **New tables:** departments, programmes, academic sessions, terms, batches, class sections, `student_sections` (one class section per student per term), `course_sections`, `course_staff` (coordinator, instructor or teaching assistant) and `role_assignments` (department admin, HOD or dean).
- **Courses:** two new nullable columns, `courses.department_id` and `courses.term_id`.
- **Triggers:**
  - account-type checks: course staff must be instructors, section members must be students, and scoped roles go only to staff or admins;
  - the primary instructor (`courses.instructor_id`) is always on the course staff and can't be removed from it.

**Back-fill.**
1. A department is created for each distinct `courses.department` text, and courses are linked to it.
2. Each course's primary instructor is copied into `course_staff`.

Terms are **not** guessed from the free-text `courses.term`: an admin links them. No existing column is changed or dropped.

**Verified on 2026-11-27.**
- **PostgreSQL 18 upgrade** from 0002, using a real seeded database: 8 courses became 4 departments, all 8 courses were linked, and every course got its primary instructor as staff.
- **Fresh installs:** PGlite and PostgreSQL 18, with the integrity suite passing 29/29.
- **Re-running the migration** is a no-op.

**Rollback.**
```sql
DROP TRIGGER courses_primary_instructor_staff ON courses;
DROP TRIGGER course_staff_keep_primary ON course_staff;
DROP TRIGGER student_sections_persona ON student_sections;
DROP TRIGGER course_staff_persona ON course_staff;
DROP TRIGGER role_assignments_persona ON role_assignments;
DROP FUNCTION eduwave_require_persona(), eduwave_sync_primary_instructor(), eduwave_keep_primary_instructor();
ALTER TABLE courses DROP COLUMN department_id, DROP COLUMN term_id;
DROP TABLE role_assignments, course_staff, course_sections, student_sections, class_sections, batches, terms, academic_sessions, programmes, departments;
DROP TYPE course_staff_role, scoped_role;
-- then remove 0003 from drizzle.__drizzle_migrations and drizzle/meta/_journal.json
```

Rollback discards only the Phase 2 data (structure, staff assignments, placements). Courses, enrolments and all academic records are untouched.

### Plan for `0002_completions_integrity` (written before the change)

**Problem.** `completions.item_id` points at either a resource or a live session, so it has no foreign key. Two consequences:
- When an item is deleted through any path other than `deleteActivity`, its completion ticks stay behind, and progress counts them, so it can exceed 100%.
- A tick could also name an item from another course.

**Change.** Additive only: two trigger functions and three triggers. No column changes, and no existing row is modified or deleted.
1. `BEFORE INSERT OR UPDATE ON completions`: the item must be a resource or live session **of the same course**. Otherwise the statement is rejected (`P0001`).
2. `AFTER DELETE ON resources` and `ON live_sessions`: delete that item's completion ticks. A tick for a deleted item has no meaning.
3. **App:** progress counts only ticks whose item still exists, so orphans left over from before 0002 no longer inflate it. They can be removed with the optional SQL below.

**Pre-check.** None needed: existing rows aren't re-validated by a BEFORE trigger.

**Rollback.**
```sql
DROP TRIGGER completions_item_valid ON completions;
DROP TRIGGER resources_completions_cleanup ON resources;
DROP TRIGGER live_sessions_completions_cleanup ON live_sessions;
DROP FUNCTION eduwave_completion_item_valid(), eduwave_delete_item_completions();
DELETE FROM drizzle.__drizzle_migrations WHERE hash = '<hash of 0002>';   -- PostgreSQL; then remove 0002 from drizzle/meta/_journal.json
```

**Optional one-off cleanup of pre-existing orphans** (only after a backup):
```sql
DELETE FROM completions c WHERE NOT EXISTS (SELECT 1 FROM resources r WHERE r.id = c.item_id)
                            AND NOT EXISTS (SELECT 1 FROM live_sessions l WHERE l.id = c.item_id);
```

**Section positions (no schema change).** Every section change takes a lock on the course row and runs in one transaction, so concurrent adds can't produce duplicate positions. `moveSection` renumbers positions to 0..n-1 before swapping, which also repairs duplicates created before this fix. A `UNIQUE (course_id, position)` constraint was considered and rejected for now: swapping two positions would need it `DEFERRABLE`, which Drizzle's schema DSL can't express, and existing duplicates would make the migration fail.

**Changing the schema:** edit `src/db/schema.ts`, run `npm run db:generate`, then **read the generated SQL**. Hand-edit it where Drizzle can't express what's needed. Examples from `0001`:
- A NOT NULL column added to existing rows must be added nullable, back-filled, then made NOT NULL.
- UNIQUE constraints must be created before the composite foreign keys that reference them.

**Upgrading an existing database:** take a backup first. If existing rows violate a new constraint, the migration stops and names the constraint, and **nothing is applied**. Fix the data and run it again. Before relying on 0001, check for rows that would violate its constraints:

```sql
SELECT id FROM resources WHERE num_nonnulls(url, file_id) <> 1;              -- needs url XOR file
SELECT id FROM submissions s WHERE grade < 0 OR grade > (SELECT max_points FROM assignments a WHERE a.id = s.assignment_id);
SELECT id FROM attempts WHERE (submitted_at IS NULL) <> (score IS NULL);
```

**Verified migration paths (2026-11-27):** in each case the old code seeded a database, then the new migration upgraded it.
- PGlite: upgrade succeeded.
- PostgreSQL 18: upgrade succeeded.
- Fresh install on PostgreSQL 18: succeeded.
- Integrity tests: 19 of 19 passed on both engines (`npm run test:db`).

## Integrity rules enforced by the database

These hold even if application code has a bug, or someone edits the database by hand. Each one has a test in `tests/db-integrity.ts`.

| Rule | Mechanism |
|---|---|
| An activity's section belongs to the same course | Composite FK `(section_id, course_id) → sections(id, course_id)` |
| A resource's file belongs to the same course | Composite FK `(file_id, course_id) → files(id, course_id)` |
| An answer's question belongs to the attempt's quiz | `answers.quiz_id` + composite FKs to `attempts(id, quiz_id)` and `questions(id, quiz_id)` |
| One submission per student per assignment; each attempt number once per student per quiz, and at most one open attempt | UNIQUE constraints; partial unique index |
| Attempts stay within the quiz's maximum (default 1) and can't start before its opening time or (4.10) after its deadline, each as overridden for the student; the maximum (quiz or override) can't drop below an attempt already made | Triggers on `attempts`, `quizzes` and `quiz_overrides` (`eduwave_quiz_override()`) |
| Every question's answer key matches its type (options, correct option(s), accepted answers, value and tolerance); points > 0 | CHECK on `questions` and `bank_questions` |
| An answer is for a question its attempt was given (random picks included), with exactly one response column set | Trigger on `answers`; CHECK |
| Random slots can't change once anyone has started; a slot's pool belongs to the same quiz | Trigger on `quiz_slots`; composite FK |
| A bank question's category belongs to the same course; a category with questions can't be deleted | Composite FK, `ON DELETE RESTRICT` |
| Grades ≥ 0; valid answer indexes; score between 0 and total; positive points, time limits and durations; a material has exactly one of URL or file, a page has content, folders and labels neither (4.10) | CHECK constraints |
| A finished attempt always has a score, and only a finished one does | CHECK constraint |
| Grade ≤ the assignment's maximum points; the maximum can't drop below an awarded grade | Triggers on `submissions` and `assignments` |
| Answers can't change once an attempt is scored | Trigger on `answers` |
| Questions can't change once any student has started the quiz | Trigger on `questions` |
| Student work is never deleted as a side effect (deleting an assignment, a quiz or a user) | `ON DELETE RESTRICT` |
| The audit log and grade history are append-only | Trigger (see *Retention* below) |
| Attendance is only recorded for students enrolled in the session's course | Trigger on `attendance_records` |
| Every attendance mark and change is written to an append-only history (old, new, who, reason) | Trigger on `attendance_records` → `attendance_events` |
| One open correction request per student per session; a request is decided exactly when it has a decision time | Partial unique index; CHECK constraint |
| An attendance session with records can't be deleted | `ON DELETE RESTRICT` |
| Submission versions and their file links can't be edited or deleted; a graded submission accepts no new version; version numbers are consecutive | Append-only trigger; trigger on `submission_versions` |
| A version's files belong to the assignment's course, were uploaded by the submitting student, and number at most `max_files` | Trigger on `submission_files` |
| A feedback file belongs to the submission's course; files used by versions or feedback can't be deleted | Trigger on `feedback_files`; `ON DELETE RESTRICT` |
| An item's grade category belongs to the item's course; weights are 0–100 | Composite FK; CHECK |
| Every course has a grade scale; band letters unique per course, minimums 0–100, points ≥ 0 | Trigger on `courses` (default scale); PK; CHECK |
| An override targets at most one item of its own course, for an enrolled student; its target can't change; values in range (item points ≤ the assignment's maximum); a course letter exists in the course's scale; a reason is given | CHECKs, composite FKs, trigger on `grade_overrides` |
| Every override and removal is written to an append-only history; overrides with history can't be deleted; an assignment's maximum can't drop below an override | Trigger → `grade_override_events`; append-only trigger; `ON DELETE RESTRICT`; trigger on `assignments` |
| Completion rules, views, restrictions, conditions and course-completion requirements name an activity (or section) of the same course and of the stated kind; conditions fit the activity kind and their shape matches their kind (4.7) | Triggers (`eduwave_activity_kind()`); CHECKs; composite FK condition → restriction |
| Restrictions can't form a cycle (conditions + "activity needs its section"); a course completion is recorded once and can't change; deleting an activity or section removes what points at it (4.7) | Triggers on `access_conditions` (advisory lock), append-only trigger, cleanup triggers |
| A rubric or marking guide belongs to an assignment of the same course; at most one current scheme per assignment; criteria and levels are never updated and a used or retired scheme can't gain or lose any; a result's criterion, level and scheme match each other and the scheme the submission is marked with; rubric results name a level, guide scores are 0..max in half points; no scheme or workflow on a group assignment (4.9) | Composite FKs, partial unique index, CHECKs, triggers on `marking_schemes`, `marking_criteria`, `marking_levels`, `marking_results`, `assignments` |
| A resource's kind never changes; files go only into folders of the same course and are deleted with them; labels never have a completion rule, tick, course-completion requirement or completion condition (4.10) | Trigger on `resources`; composite FKs and triggers on `resource_files`; triggers on the completion tables |
| Quiz overrides and assignment extensions name an enrolled student or a group of the course (one of them), never change target, give a reason, and are copied to an append-only history on every change; a group with an active one can't be deleted (4.10) | CHECKs, composite FKs (RESTRICT), triggers → `override_events`; append-only trigger |
| Activity events can't be edited (deleting old ones for retention is allowed) (4.10) | Append-only trigger on UPDATE |
| Marking workflow: a new submission starts not marked; states change only with the workflow on and name who made the change; ready/released need a grade; released only from ready and final; every change is written to an append-only history; the workflow can't be switched off while a graded submission is unreleased (4.9) | Triggers on `submissions` → `marking_events`; append-only trigger; trigger on `assignments` |
| A course board has a student access mode and isn't also shared; a board never moves to or from a course; a course board is created by the course's staff; a live class links only a board of its own course (5.1) | CHECK on `boards`; triggers on `boards` and `live_sessions` |
| Doubt chat (5.2): a doubt is started by an enrolled student and its course, student and subject never change; messages belong to their conversation's course and attachments to their message; authors are the student (still enrolled) or the course's staff; a locked doubt is read-only; open/answered follow who wrote last; linked items belong to the course; at most 3 image/PDF attachments up to 8 MB; messages never edited, only emptied by their author within 5 minutes; deletions, resolving, locking and unlocking go to an append-only history; nothing is deleted except in maintenance; courses and users with doubts can't be deleted | Composite FKs, CHECKs, UNIQUE (message, position 0–2), triggers on `doubt_conversations`, `doubt_messages`, `doubt_attachments`; append-only trigger on `doubt_events`; `ON DELETE RESTRICT` |

## Transactions and locking

| Operation | Protection |
|---|---|
| Saving a quiz answer | Locks the attempt row (`FOR UPDATE`) and checks it is still open, in the same transaction. |
| Saving a course board (5.1) | Locks the board row (`FOR UPDATE`), merges the stored and incoming elements per element and writes the result in the same transaction, so concurrent saves by several editors can't overwrite each other's elements. |
| Finalising an attempt | Same lock, then grades the answers to the questions the attempt was given (by type, in `src/lib/questions.ts`) and records the score. A save and a finalisation can't interleave. Tested with real concurrency on PostgreSQL (before 4.4) and PGlite. |
| Starting a quiz vs. editing its questions | The quiz row is locked `FOR SHARE` / `FOR UPDATE`, so no attempt snapshots questions (or random picks) that are about to change. A further attempt starts only after the previous one is closed; the attempt number is checked under the same lock and by UNIQUE constraints. |
| Submitting vs. grading an assignment | Both lock the submission row. A submission adds its version (numbered under that lock) in the same transaction; files inserted for it are rolled back if the submission was graded meanwhile. A grade also carries the version (submission time) the grader saw, and is refused if the student resubmitted meanwhile. |
| Grading | Grade, grader and a `grade_events` history row are written in one transaction. |
| Deleting an activity | Course ownership check, student-work check and delete happen in one transaction with a row lock. `ON DELETE RESTRICT` is the backstop. |

**Abandoned quiz attempts** (tab closed, connection lost) are closed by `finalizeExpiredAttempts()` before scores are read (gradebook, analytics, progress). The recorded finish time is the attempt's real end time.

## Grading policy

| Rule | How it is applied |
|---|---|
| What counts towards the course total | An item counts once graded, or once it is closed with nothing submitted (then it scores 0). |
| When an item closes | Assignments: due date + late window. Quizzes: the deadline. 4.10: per student, with their extension or override (an extension never moves a due date earlier). |
| Ungraded submissions | Don't count until graded. |
| Letter grade | Uses the **displayed whole-number percentage** (rounded half up), so the letter always matches the number shown. See `src/lib/grading.ts`. |
| Grade scale | Data per course (`grade_bands`, 4.6). Every course starts with the 10-point scale (`DEFAULT_GRADE_SCALE`, inserted by a trigger); staff with `course.manage` edit it on the gradebook setup page. Not a university policy (D4 open). |
| Course total | Per course (`courses.grade_total_method`): `points` (default) = earned ÷ possible over counted items; `weighted` = Σ(category weight × category %) ÷ Σ(weights of categories with counted items). Uncategorised items aren't allowed in weighted mode (refused on the server). |
| Overrides | A row in `grade_overrides` replaces the value one item counts with (or the course total/letter) for one student; the student's work is unchanged. History in `grade_override_events` (trigger, append-only). |
| Release | `grades_released` per assignment/quiz (default true). Students' views drop unreleased items' values before rendering; staff views and exports are unchanged. |
| Quiz review options (4.10) | Per quiz: what a student sees of a finished attempt right after it and after the quiz closes for everyone (latest deadline incl. overrides, plus grace). A score the options hide is treated like an unreleased one in the student's gradebook and in grade conditions. Defaults = the pre-4.10 behaviour. |
| Rubrics and marking guides (4.9) | Grade = sum of the chosen levels (rubric) or scores (guide). If the scheme's maximum differs from the assignment's maximum points: sum ÷ scheme maximum × maximum points, rounded to the nearest whole point, halves up (`scaledGrade` in `src/lib/marking.ts`). Rubrics and their points are each course's own choice (D4 open). |
| Marking workflow and release (4.9) | Optional per assignment (default off). A student sees an assignment's grade, rubric/guide results, feedback and feedback files only if the item's grades are released **and** (the workflow is off **or** their submission is `released`). In the student gradebook an unreleased submission's cell is "unreleased" (no value, not counted, its override left out); completion and grade conditions ignore it until released. |

## Backup and restore

| Database | Back up | Restore |
|---|---|---|
| PGlite | `npm run db:backup` (stop the app first) | `npm run db:restore -- backups/<file>.tar.gz` (the old data is moved aside, not deleted) |
| PostgreSQL | `npm run db:backup` (uses `pg_dump -Fc`; the app can keep running) | `npm run db:restore -- backups/<file>.dump --yes` (`pg_restore --clean`) |

Each PGlite backup is opened and read back before it is reported as successful.

Any failure, including a silent early exit, gives exit code 1, so a scheduler can alert you. The newest 14 backups are kept (`BACKUP_KEEP`).

**Verified 2026-11-27:**
- PGlite: back up, modify, then restore gave back the original row counts.
- PostgreSQL 18: `pg_dump`, then `pg_restore` into an empty database, gave identical counts of users, answers and audit rows, and all 6 triggers.

## Retention

- `sessions` and rate-limit rows: expired ones are deleted at each sign-in.
- `notifications`: kept.
- `audit_log` and `grade_events`: kept permanently and append-only. A database administrator can still run a deliberate retention job inside a transaction:
  ```sql
  BEGIN; SET LOCAL eduwave.allow_history_maintenance = 'on';
  DELETE FROM audit_log WHERE created_at < now() - interval '7 years';
  COMMIT;
  ```
- **Users are never deleted, only deactivated.** Their academic records reference them with `RESTRICT`.
- `override_events`: kept permanently and append-only (same maintenance switch as the audit log).
- **Doubt chat (5.2):** conversations, messages, attachments and their history are kept; there is no automatic purge (open decision D7). A message can be removed by its author only within 5 minutes (emptied, the row and a `message_deleted` event stay). A purge, once a retention period is decided, deletes children first inside the maintenance switch, for example everything last active more than N years ago:
  ```sql
  BEGIN; SET LOCAL eduwave.allow_history_maintenance = 'on';
  CREATE TEMP TABLE old_doubts ON COMMIT DROP AS SELECT id FROM doubt_conversations WHERE last_message_at < now() - interval '4 years';
  DELETE FROM doubt_attachments WHERE conversation_id IN (SELECT id FROM old_doubts);
  DELETE FROM doubt_events WHERE conversation_id IN (SELECT id FROM old_doubts);
  DELETE FROM doubt_messages WHERE conversation_id IN (SELECT id FROM old_doubts);
  DELETE FROM doubt_conversations WHERE id IN (SELECT id FROM old_doubts);  -- doubt_reads go with them (CASCADE)
  COMMIT;
  ```
- `activity_events` (4.10, participation reports): never edited, but may be deleted. How long to keep them is open decision D7; nothing is purged automatically. `npm run db:purge-activity -- <days>` (or `ACTIVITY_RETENTION_DAYS`) deletes events older than that, for example from a scheduled job.
