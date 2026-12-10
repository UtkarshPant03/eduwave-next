# Changelog

## 5.2.0: Phase 4c, course doubt chat between students and course staff (2026-11-30, built, in QA)

A private channel for doubts outside live classes (SPEC-10, requested by the owner on 30 Nov). Course discussions stay public to the class; a doubt is seen only by the student who asked it and the course's staff.

**Conversations**
- A student enrolled in a course starts a **doubt** (a short subject and a first message) from the course page ("Ask a doubt") or from an assignment, quiz, page or folder ("Ask about this", which links that item). Several doubts per course are allowed, one per question. On a quiz page the link is offered before and after an attempt, not during one.
- **One inbox per course, shared by all course staff** (coordinators, instructors and teaching assistants: new capability `chat.reply`, given to all three roles, owner's decision). Every message shows its author's name and role ("Instructor", "Teaching assistant", "Student").
- **Staff inbox** (`/instructor/courses/[id]/doubts`, also "Doubts" in the course header and the sidebar): newest activity first, the student's name and university ID, status, an unread count for the signed-in staff member, and filters: Open (not resolved), Waiting for staff, Resolved, All. `/instructor/doubts` lists every course inbox with its counts.
- **Student "Doubts" page** (`/student/doubts`): all of the student's doubts across courses, with a course filter and "Ask in …" links.
- **Status:** "Waiting for staff" (`open`: new, or the student wrote last), "Answered" (staff wrote last), "Resolved" (marked by the student or staff; a new message reopens it). The database derives open/answered from who wrote last. Staff can **lock** a doubt with a reason (shown to the student); a locked doubt is read-only until unlocked.

**Messages**
- Text with the existing safe Markdown (bold, italic, inline code, code blocks, lists, http(s) links; no raw HTML), up to 4,000 characters. Ctrl+Enter sends.
- Up to 3 **attachments** per message: PNG, JPEG, WebP images and PDFs, checked by `src/lib/uploads.ts` (magic bytes, 8 MB per file and per message). They are stored in their own table and served only by `/doubts/attachments/[id]` to the conversation's participants. Images are shown as thumbnails (the same file scaled by the browser; no server-side resizing) and served inline in a sandbox; a student's PDF always downloads (as for every student upload).
- **Image metadata is removed** before storing (`src/lib/image-metadata.ts`, no new dependency): JPEG EXIF (including GPS), XMP, IPTC and comments; PNG text, EXIF and time chunks; WebP EXIF and XMP. A JPEG keeps only its orientation tag, so phone photos don't show sideways. Pixels are not re-encoded. An image whose structure can't be walked is refused. PDF metadata is not removed.
- **"Link a course item":** a list of the course's items **the student can currently see** (their own outline: restrict access applied, hidden items never listed, labels left out). Staff linking an item in a reply see the same list for that student. The link shows as a card (type, title, link); if the item is later hidden from the student, the student sees "An item that isn't available" (no title, no link) and staff see "Hidden from this student now".
- **Deleting:** the sender can delete their own message for 5 minutes after sending it; it then shows "Message deleted" and its text, item link and attachments are removed. The deletion is recorded in an append-only history (`doubt_events`), as are resolving, locking (with the reason) and unlocking. Messages are never edited. After 5 minutes messages are kept, because they may matter academically.
- **Rate limits** per user: 20 messages per minute, 10 new doubts per hour, with clear messages.

**Live updates and notifications**
- An open conversation updates without a reload: it polls a small fingerprint (`/api/doubts/[id]`) every 4 seconds, slowing to every 20 seconds while nothing changes and to once a minute while the tab is hidden, and refreshes when it changed. No new server infrastructure. New messages are announced politely to screen readers (the message list is a `role="log"` region); focus is never moved.
- **Notifications** through the existing in-app system (and email when SMTP is set up): a staff reply notifies the student ("New reply in your CS201 doubt"); a new doubt or a student message notifies the course staff ("New doubt in CS201", "New message in a CS201 doubt"). **Batched per conversation:** while a person still has an unread notification for a conversation, further messages add no new one; opening the conversation marks it read. Notification text and emails never contain the subject or the message.
- **Unread counts:** a "Doubts" item with a badge in the student and staff sidebars (polled every 60 s while the tab is visible), "Your doubts (n) · k new" on the student's course page, "Doubts · n unread" in the staff course header, and a doubts card on both dashboards when there is something to show.

**Privacy (`SECURITY_REVIEW.md`)**
- Only the student and the course's staff with `chat.reply` can read a conversation. Other students, staff of other courses, department managers (HOD, dean, department admin) and **administrators** get the same 404 as for an id that doesn't exist, on pages, Server Actions, the polling endpoint and attachment URLs. Administrators have no special read access (owner's privacy rule): this is deliberate and documented. There is no export of doubts.
- A student who is unenrolled (or whose course is unpublished) can no longer open their doubts; staff still can. The database also refuses messages from a student who is no longer enrolled.

**Database (migration `0014_doubt_chat`, additive)**
- Five new tables (`doubt_conversations`, `doubt_messages`, `doubt_attachments`, `doubt_reads`, `doubt_events`), two enums, helper functions and triggers; no existing table changes. Enforced by the database: an enrolled student starts the doubt; messages belong to their conversation's course and attachments to their message (composite FKs); authors are the student or the course's staff; locked = read-only; at most 3 attachments of the allowed types and sizes; items linked from the same course; no edits; deletion only by emptying within 5 minutes; append-only history; RESTRICT on courses and users, so deleting either never deletes a conversation. Plan and rollback: `DATABASE.md`.
- **Retention is open decision D7.** Nothing is purged; a purge job is a few SQL statements inside the existing maintenance switch (`DATABASE.md`, "Retention").

**Seed (CS201, sample data):** 24CS1001's "Lab 5: do we have to resize the table?" answered by Meera Iyer with a code block and a link to Lab 5; 24CS1002's "reverse() crashes on an empty list" with a screenshot (generated PNG), a reply by the TA Karan Mehra and a follow-up, so it is waiting for staff. Matching sample notifications.

**Tests:** `tests/unit/doubts.test.ts` (12 tests): `chat.reply` for all staff roles, inbox filters, the 5-minute delete rule, unread rules, polling back-off, allowed attachment types, notification wording, and metadata removal for JPEG (orientation kept, scan data byte-identical), PNG and WebP, including refusal of broken files. **No browser suite and no `test:db` checks for the new rules were written by Dev 1** (QA).

**Existing tests changed:** none.

**Fixed on the way (4.10):** the "overrides" link inside the quiz review card's sentence on the staff quiz page is now underlined. The merged a11y suite (it now scans staff quiz pages) flagged it: a link in text distinguished by colour only (WCAG 1.4.1).

**New dependencies:** none.

**Verified by Dev 1:** typecheck, lint, build, unit tests (226/226), `test:db` (117/117), from-scratch migrate + seed on PGlite, `drizzle-kit generate` reporting no pending change; a scripted check of the database rules on the seeded data (34 cases: non-enrolled starter, wrong initial state, short subject, changing student or subject, messages by another student, another course's staff or an admin, a message filed under another course, an item of another course, 4,001 characters, editing, deleting after 5 minutes, hard-deleting a message, a conversation or a live attachment, editing an attachment, attachment type, uploader, a 4th attachment, size mismatch, editing history, locking by a student or without reason, resolving by an outsider, messaging or resolving a locked doubt, deleting the course: all refused; status, reopening, lock/unlock history, deletion within 5 minutes and a maintenance purge: work); a local browser smoke run (student and staff exchange messages, the student's page updates by polling, code block and item card render, the image thumbnail and download work for the TA, another student, an admin and another course's instructor get 404s on the polling endpoint and the attachment, a new doubt at 360 px with no horizontal scroll, resolve); an ad-hoc axe-core scan (WCAG 2.1 A/AA) of the ten doubt pages and dashboards in light and dark, at 1366 and 360 px: no violations (it first found a horizontally scrolling code block at 360 px, so code blocks in messages now wrap); and the existing browser suites on a fresh seed: `test:e2e` 42/42, `test:security` 10/10, `test:a11y` no violations. **Not done:** new browser test suites (QA), `test:stability`, `test:institution`, `test:attendance` and the QA suites, the on-screen keyboard on a real phone, screen-reader testing, an upgrade of a seeded 0013 database, PostgreSQL.

## 5.1.0: Phase 4b, real-time whiteboard collaboration, course boards, whiteboard in class (2026-11-29, built, in QA)

**Live collaboration is off by default.** It needs the new relay process running and two settings (`WHITEBOARD_RELAY_URL`, `WHITEBOARD_RELAY_SECRET`). Without them every board works as before: one person edits and the board saves automatically. Course boards and class whiteboards work in both cases; without the relay, people see each other's changes only after reloading.

**Choosing the relay (`ARCHITECTURE.md`, "Whiteboard collaboration")**
- Compared Excalidraw's own room server (excalidraw-room) with a Yjs relay (`@y/websocket-server` + `y-excalidraw`, and Hocuspocus) on licence, maintenance, authentication, persistence, resource use and fit with Excalidraw, from the projects' own repositories, npm and documentation (cited there, with what couldn't be confirmed).
- **Chosen:** an eduWave-owned Socket.IO relay that speaks excalidraw-room's protocol (MIT), with Excalidraw's own `reconcileElements` on the client. It fits Excalidraw 0.18.1's exported APIs, Socket.IO has a documented token-on-connect hook, a view-only user is enforced by dropping one event type, and the relay keeps no board data. Accepted risks: upstream excalidraw-room is unmaintained (last commit 2023-12-15), and merging is per element, so when two people change the same shape at the same moment one change is lost.

**Relay (`npm run relay`, `scripts/whiteboard-relay.ts`, `src/lib/whiteboard/relay.ts`)**
- A separate Node process (Next.js route handlers can't hold WebSocket connections), listening on `127.0.0.1:3010` by default, to be put behind the reverse proxy with TLS (`DEPLOYMENT.md`, "Whiteboard relay").
- Accepts only connections that present a **relay token**: HS256, signed by the app with `WHITEBOARD_RELAY_SECRET`, for one board and one user, valid 5 minutes, carrying whether the user may draw. Everything else gets `unauthorized`. The client renews the token over the open socket every 3.5 minutes; a socket whose token runs out is closed, so a changed permission reaches connected clients within 5 minutes.
- The socket is bound to its token's board: naming any other board closes it (upstream trusts the client's room id on every event). View-only sockets can't send scene updates or cursors. Cursor messages carry the name from the token, not from the client.
- Limits: one message at most 2.5 MB (`RELAY_MAX_MESSAGE_BYTES`), a message rate and byte budget per socket (persistent flooding closes the socket), at most 2000 connections (`RELAY_MAX_CONNECTIONS`) and 200 per board (`RELAY_MAX_PER_BOARD`). CORS and the WebSocket `Origin` limited to the app's origin; old Engine.IO v3 clients refused; `/healthz` for the proxy.
- Logs only counts and refusal reasons: no tokens, user ids, names, board ids or drawings.
- Payloads are plain JSON over TLS, not end-to-end encrypted with a room key as in Excalidraw's own app. **Assumption (a university policy question, not decided):** that TLS to the university's own relay is acceptable for course boards.

**Course boards (migration `0013_course_boards`, additive)**
- A board can now belong to a course: `boards.course_id` and `boards.student_access` (`view` or `edit`). Staff with `course.manage` create course boards on the Whiteboards page, view-only for students or collaborative (students can draw), and can switch later. All course staff can draw (new capability `board.draw`, TAs included); only `course.manage` renames, deletes, changes student access, links to a live class or publishes a snapshot.
- Only the course's staff and students enrolled in the **published** course can open a course board; admins can't (not course members). The page, the save action and the relay token all use the same rule (`src/lib/whiteboard/permissions.ts`): a crafted save from a view-only student is refused, and so is a relay update.
- **What is saved:** each editor's client saves its own already-reconciled scene a moment after a local change, and the save action **merges** it with the stored scene per element under a row lock (higher version wins; equal versions: lower `versionNonce`, as Excalidraw does). Deleted elements are kept as tombstones for 24 hours so a delete isn't undone by a client that hadn't seen it. So a client that missed updates (relay down) can't erase other people's work by saving.
- **Database rules:** a course board has an access mode and isn't also "shared"; a board never moves to or from a course; a course board is created by a member of that course's staff; a live class links only a board of its own course. Plan and rollback: `DATABASE.md`.
- **Publish a snapshot:** staff export the board as a PNG and publish it to the course as a material (section of their choice). It goes through the existing material upload, so it is validated like every upload (type, magic bytes, 8 MB) and students are notified as usual.

**Whiteboard inside the class**
- A live class can have a class whiteboard (a board of its course), chosen when scheduling or on the live class's page. Staff and students see **"Open class whiteboard"** next to the class in the course outline, with the board's own permissions.

**Unchanged:** personal boards (owner edits, autosave, 50 per user, 2 MB) and read-only sharing with a course work exactly as before; course boards are listed separately and don't count towards the personal limit.

**Configuration:** `WHITEBOARD_RELAY_URL` (the relay's public address) and `WHITEBOARD_RELAY_SECRET` (at least 32 characters, different from the Jitsi secrets), both or neither; production refuses a half setup or a non-https URL. When the relay has its own origin, its address is added to the CSP `connect-src` at **build** time, so set `WHITEBOARD_RELAY_URL` before `npm run build`.

**New dependencies:** `socket.io` 4.8.4 and `socket.io-client` 4.8.4 (MIT).

**Tests:** `tests/unit/whiteboard.test.ts` (23 tests): relay tokens verified with `jose` and refused when tampered, expired, for another audience or too long-lived; course-board permissions; the merge of saves; message checks and the rate limiter; configuration rules; and the relay run in-process with real Socket.IO clients (no token, bad or expired token refused; an editor's stroke reaches the others; a view-only client's update is dropped; cursor names come from the token; another board closes the socket; per-board cap; token renewal; health check). The browser test of SPEC-9 criterion 7 was added on 2026-12-07 (below).

**Seed (CS201, sample data):** "Lecture board: binary search trees" (view only for students) and "Class whiteboard: hashing" (collaborative), linked to the "Doubt-clearing: hashing" live class.

**Verified by Dev 1:** typecheck, lint, build, unit tests, from-scratch migrate + seed, `drizzle-kit generate` reporting no pending change; a scripted check of the database rules on seeded data (moving a board to another course or out of a course, a course board made by a student, missing or extra access mode, a shared course board, a live class linking another course's board or a personal board: all refused; deleting a linked board unlinks the class); a local browser smoke run with the relay (staff and a student on the collaborative board both "Live: 2 people", a rectangle drawn by staff arrives at the student over the relay, both save; a student on the view-only board gets no drawing tools; "Open class whiteboard" in the student's outline). **Not done:** browser test suite, upgrade of a seeded 0012 database, PostgreSQL, a load test of the relay.

**Fixed before QA (2026-12-03, pre-QA hardening):**
- **Whiteboard fonts are served only by eduWave; no request goes to esm.sh.** Every board page logged about 230 Content Security Policy errors (`font-src 'self' data:`) for `https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/...`, although the fonts were already copied to `public/excalidraw-assets` and loaded from there. Cause: Excalidraw 0.18.1 always adds the esm.sh address as a second source of every font, whatever `EXCALIDRAW_ASSET_PATH` says, and Chromium checks the CSP for every source as soon as the font face is created. Fix: `components/client/excalidraw-self-hosting.ts` (imported before Excalidraw) sets the asset path and leaves Excalidraw's esm.sh source out when a self-hosted source remains (`lib/whiteboard/fonts.ts`, 3 unit tests; with no asset path the CDN source is kept, so a broken setup still shows up). The fonts are now also copied before every build (`prebuild`, which fails if the package's fonts are missing), starting from a clean folder. **The CSP is unchanged.** Checked in Edge: staff and student boards make no request to esm.sh, show no CSP error, and new text renders in Excalifont from `/excalidraw-assets/`.
- **Board accessibility:** Excalidraw's main menu button had no accessible name, and its zoom button showed "100%" while its name was only "Reset zoom" (WCAG 4.1.2 and 2.5.3). The board now names the menu button "Menu" and keeps the zoom button's name as "<shown %>, reset zoom" as the zoom changes. Found by an axe scan of the 4.7–5.2 pages (`TESTING.md`, "Pre-QA hardening of 4.7–5.2").
- Remaining console message on board pages: "Permissions policy violation: unload is not allowed", from Excalidraw's own `unload` listener, which Edge blocks by default; nothing depends on it.

**Added 2026-12-07: browser suite `npm run test:whiteboard` (SPEC-9 criterion 7)**
- `tests/whiteboard.mjs` (16 checks) runs against the app and a **running relay** (`npm run relay`), with two browser contexts (Meera Iyer and student 24CS1001) on the seeded CS201 boards: the relay answers the app's origin and refuses another origin (403); on the collaborative board both browsers show "Live: 2 people", the student has the drawing tools, and a freehand stroke drawn by the instructor reaches the student's browser as a relay message and changes the student's canvas; on the view-only board the student has no drawing tools, the app issues them a view-only ticket, and a scene update they send over the relay with their own token never reaches the instructor, while the same update with the instructor's token reaches the student (control); from the browser (the page's origin and CSP apply), an invalid token, no token, a tampered token (view-only switched to edit) and an expired but correctly signed token are refused, while a fresh token from the app and a still-valid token from the same signer are accepted (controls).
- The test reads `WHITEBOARD_RELAY_URL` and `WHITEBOARD_RELAY_SECRET` (it signs the expired token with the secret); use a test-only secret. CI generates a random one per run, builds and starts the app with the relay settings, and runs the relay for the whole browser job, so the other suites now run with live collaboration on (checked locally: same results as without it).
- No app code changed for this; the first run found only test-side issues (Excalidraw's tool is a radio input covered by its icon, so the test clicks the label).

## 5.0.0: Phase 4a, self-hosted Jitsi with JWT, server-side live-class attendance, session history (2026-11-29, built, in QA)

**Off by default (decision D5 is open: there is no university Jitsi server yet).** With no Jitsi token settings, live classes work exactly as before: public meet.jit.si links (or `JITSI_DOMAIN` without tokens), and no participation is captured. **Nothing here was tested against a real Jitsi server**; the token claims, lobby settings and event format come from the official Jitsi documentation and from reading the Prosody plugin source code (sources in `DEPLOYMENT.md`, "Self-hosted Jitsi"). The whole flow was exercised locally with fake events.

**Database (migration `0012_live_attendance`, additive)**
- New tables `live_events` (server events as received; a duplicate-detection key built by eduWave, stored once; can't be edited) and `live_participation` (one row per time a user entered the room or a breakout room: join time, leave time and how the leave time was learned).
- `attendance_sessions.live_min_minutes` / `live_min_percent`: the minimum staff chose when proposing marks from a live class (at most one; no default). An index on `lower(live_sessions.room)`.
- **Rules in the database:** an event is stored once (UNIQUE key) and never edited; an interval's user is enrolled in or teaching the course; an interval never moves to another class, room, user or join time, and its leave time is set once and never before the join time; an attendance session taken from a live class belongs to the same course. Deleting a live class still works (its events and intervals go with it; saved attendance marks stay). Plan and rollback: `DATABASE.md`.

**Configuration (`src/lib/env.ts`, `src/lib/jitsi/config.ts`)**
- New optional settings: `JITSI_APP_ID`, `JITSI_APP_SECRET` (HS256 signing secret, at least 32 characters), `JITSI_EVENTS_SECRET` (bearer secret of incoming events, at least 32 characters, different from the signing secret), `JITSI_AUDIENCE` (default `jitsi`), `JITSI_STAFF_LOBBY_BYPASS` (`true`/`false`, default `false`). Together with `JITSI_DOMAIN` they turn the feature on.
- Production refuses to start half-configured: some but not all of the three secrets, any of them without `JITSI_DOMAIN`, `JITSI_DOMAIN` pointing at a public service (`*.jit.si`, `8x8.vc`), or the same value for both secrets. In development a half-configured setup is treated as not configured (with one warning in the log).

**Joining with a token**
- When configured, course pages link live classes to `/live/[id]/join`. The server makes the meeting URL **at click time** (never in a page), only for students enrolled in the published course (and only if the activity's restrictions let them open it) and for the course's staff; admins get none. **The joining window (15 minutes before the start to the scheduled end) is now enforced on the server** for both the new route and the student "open" route; outside it the user goes back to the course page.
- The token (HS256): `iss` = app id, `aud`, `sub` = the Jitsi domain, `room` = that one room (lower case), `exp` = scheduled end + 15 minutes, `nbf` = a minute in the past, `context.user` = eduWave user id, name and `affiliation` (`owner` for course staff, `member` for students); `lobby_bypass: true` for staff only with `JITSI_STAFF_LOBBY_BYPASS=true`. No email is sent. New capability `live.moderate` (coordinators, instructors and teaching assistants).
- New live classes get lower-case room names (`eduwave-` + 24 hex characters, still 96 random bits), because Jitsi lower-cases room names. Existing rooms keep their names and are matched case-insensitively.

**Attendance from server events**
- `POST /api/live/events/{room/created, room/destroyed, occupant/joined, occupant/left}` receives the jitsi-contrib `event_sync` plugin's webhooks. Off (404) unless configured; `Authorization: Bearer <JITSI_EVENTS_SECRET>` compared in constant time (401 otherwise); unknown rooms 404; malformed bodies 400 (the plugin doesn't retry 4xx). The payload parsing is isolated in one adapter module (`src/lib/jitsi/event-sync.ts`) with its assumptions marked.
- Idempotent: the plugin sends no event id, so eduWave builds one from the fields that identify an event; a retried or replayed event is stored once and changes nothing. Arrival order doesn't matter (a "left" event carries the join time too); a lost "left" is filled in from the room-closed report's list of occupants.
- Participants are identified by the token's user id, never the display name. Only members of the course become intervals; others stay in the raw event only.

**Session history and attendance proposals**
- New **Live classes** page per course (staff with `attendance.mark`, button on the course page) and a **history page per live class**: when it started and ended, who joined (students and staff), every join/leave time, total time, minutes inside the scheduled class and % of the class, with **CSV export** (one row per interval).
- **Take attendance from this class**: staff choose a minimum (minutes or % of the scheduled class; **no default**, D3); an attendance sheet opens with students who reached it proposed as present and everyone else as absent, with each student's minutes shown. Nothing is saved until staff press Save in the existing sheet, so the history and correction requests apply as before.
- Students see **only their own** participation (Attendance tab, "Your live-class participation").
- Without a configured Jitsi, these places say that attendance capture needs the university's own Jitsi server.

**Tests and tools**
- `tests/unit/live.test.ts` (29 tests): token claims and signature verified independently with `jose`, expiry, moderator flag, configuration rules, bearer authentication, the event adapter on the documented payloads, duplicate keys, interval merging, open intervals, in-class minutes and the minimum.
- `npm run live:fake-events -- --room <room> --join <userId>@<from>-<to> ...`: sends fake events (optionally duplicated and shuffled, with a room-closed report) to a running eduWave, so the whole flow can be tested without a Jitsi server.
- New dev dependency: `jose` (MIT), used only by the unit tests.

**Seed (CS201, sample data)**
- A past live class "Recap: deleting from a BST" with sample participation (Meera Iyer and nine students, one who dropped and reconnected, one whose leave time came from the room-closed report). No Jitsi server was involved.

**Verified by Dev 1:** typecheck, lint, build, unit tests, from-scratch migrate + seed, `drizzle-kit generate` reporting no pending change; a scripted check of the database rules on seeded data (event edit, interval move, second leave time, non-member interval, cross-course link and two minimums all refused; deleting a live class with participation works); a local run with test Jitsi settings: fake events (duplicated and shuffled, a breakout move, a non-member, an unknown id, a room-closed report filling a lost leave) recorded as expected, wrong secret 401, unknown room 404; a browser smoke run (history page, CSV, proposal sheet saved, staff and student tokens verified with `jose`, token not in the page, non-enrolled student / other instructor / admin 404, outside the window back to the course, student's own participation card, staff pages refused to a student).

**Limitations**
- **Never tested with a real Jitsi server.** Unconfirmed points (also in `DEPLOYMENT.md`): whether the official `mod_token_affiliation` ships in stable packages; whether boolean `lobby_bypass` breaks other modules (hence off by default); what happens to a running meeting when `exp` passes; whether any clock-skew leeway exists; whether `aud` arrays fail; Jicofo's `enable-auto-owner` default; `muc_wait_for_host`/`persistent_lobby` behaviour with JWT moderators; whether `occupant_jid` changes on reconnect; whether missing identity fields are omitted or null; that timestamps are epoch seconds; docker-jitsi-meet equivalents; other webhook mechanisms (e.g. 8x8 JaaS).
- The webhook's only authentication is a static bearer secret (the plugin can't sign requests): anyone who learns it can post events for known rooms. Use HTTPS and keep the secret private.
- Events the plugin drops (timeouts, Prosody restarts, all retries failed) are lost; a lost "left" is filled from the room-closed report; a lost room-closed report leaves an interval open, counted up to the class end plus 15 minutes and marked "estimated".
- Time in the lobby isn't reported by the plugin, so it doesn't count. Breakout-room time counts (breakout rooms themselves are out of scope).
- The join window still closes at the scheduled end (as before), so nobody can get a fresh token for a class that overruns; existing tokens stay valid 15 minutes past the end.
- No browser suite for this feature yet (QA). Not verified as an upgrade of a seeded 0011 database, nor on PostgreSQL.

## 4.10.0: Phase 4, pages, folders and labels, quiz review options, overrides and extensions, participation reports (2026-11-29, built, in QA)

Nothing changes for existing courses: every existing material keeps its link or file, every quiz gets review options that reproduce the pre-4.10 behaviour exactly, and no override, extension or activity event exists after the upgrade, so every deadline, timer, attempt limit, gradebook value and progress figure is unchanged.

**Database (migration `0011_resources_overrides`, additive)**
- `resources.kind` (`material` for existing links/files, `page`, `folder`, `label`) and `resources.body` (page Markdown); the "exactly one of URL or file" rule now applies to materials, and each kind has its own shape (CHECK). New table `resource_files` (a folder's files, same course by composite FKs).
- `quizzes.review_immediate` and `quizzes.review_after_close` (sets of `score`, `responses`, `marks`, `answers`, `explanations`; defaults = today's behaviour).
- New tables `quiz_overrides` (time limit, opening, deadline, attempts) and `assignment_extensions` (due date, late window), each for one student or one group, with a mandatory reason; `override_events` (append-only history written by a trigger); `activity_events` (students' course activity: user, course, item, kind, time).
- **Rules in the database:** a resource's kind never changes; files can only be put in a folder, and removing them (or the folder) deletes the stored file; labels can't have a completion rule, tick, course-completion requirement or completion condition; an override names an enrolled student or a group of the course (never both), never changes target, needs a reason, and every change is copied to `override_events`; **starting an attempt uses the student's own (overridden) opening, deadline and attempt limit, and an attempt can no longer start after the (overridden) deadline**; a quiz's or an override's attempt limit can't drop below an attempt already made under it; activity events can't be edited (old ones may be deleted). Plan and rollback: `DATABASE.md`.

**Resources (staff with `course.manage`)**
- New **Add page, folder or label** card on the course page. **Page**: Markdown shown inside the course with the existing safe Markdown component (no raw HTML). **Folder**: several files, each validated like every upload (type allow-list, magic bytes, 8 MB per upload, up to 20 per upload, 50 per folder); students download them one by one or **all as a ZIP**. **Label**: a heading (and optional second line) inline in the outline.
- Each has a staff page (`/instructor/courses/[id]/items/[itemId]`) to edit title, description, section and page content, and to add or remove folder files. Deleting uses the existing delete button and rules.
- Pages and folders work with completion conditions ("student marks it as done" or "opened") and with restrictions (greyed or hidden), like materials. Labels can be restricted but never complete and don't count towards progress (course page, course list, completion report).

**Quiz review options (staff with `course.manage`)**
- New **Review options** card on each quiz's page: what students see **right after their attempt** and **after the quiz closes**, separately: score, their responses, right/wrong marks, correct answers, explanations. Defaults: score and responses right away; everything after close (exactly the pre-4.10 behaviour). Changes are audited (`quiz_review_changed`).
- Enforced on the server before rendering: anything not allowed at that moment is not in the page or its RSC payload; a hidden score is also left out of the student's gradebook view and totals and doesn't count for grade-based completion or restrictions. "After the quiz closes" means after the **latest deadline of anyone** (the quiz's or any override's) plus the 10-second grace, so a student with an extension can't be handed the answers. Unreleased grades (4.6) still hide score, marks, answers and explanations whatever the options say.

**Overrides and extensions (staff with `course.manage`; teaching assistants can't grant them)**
- New **Overrides and extensions** page per course: a quiz override for one student or one group (time limit, opening, deadline, attempts) and an assignment extension (a later due date and/or a different late window); each needs a reason; active ones can be removed with a reason; a history table shows every change (who, before, after, reason, when). Changes are audited (`deadline_overridden`) and only the student (or the group's members) is notified.
- Precedence: a student's own override wins field by field; otherwise the most generous value of the groups they are in. An extension never moves a due date earlier.
- Used by the server (starting and answering quizzes, submitting assignments, abandoned-attempt scoring), the database's attempt trigger, the **timer**, the student's quiz and assignment pages, the course outline, the **calendar** and the **dashboard**'s upcoming deadlines, and the gradebook (when missing work starts counting as 0, per student). A student only ever receives their own values.
- A group with an active override or extension can't be deleted (the message says so); removed ones no longer block it.

**Participation and activity reports (staff with `grade.view`, teaching assistants included)**
- Students' course activity is recorded in `activity_events`: course opened, material/page/folder opened, file downloaded (materials, folder files and folder ZIPs), quiz started, quiz submitted, assignment submitted, post written (thread or reply). Repeated views within 10 minutes count once. Recording is best effort and never blocks a page.
- New **Participation** page per course: **per student** (last course access, materials viewed, downloads, submissions, finished quiz attempts, posts) or **per activity** (who opened or took part, first/last time, who completed it, who didn't), filtered by class section (the course's term) and by group, with **CSV export** (audited, `report_exported`). Students have no route to it; their crafted requests get 401/404.
- Retention is open decision **D7**: nothing is purged automatically; `npm run db:purge-activity -- <days>` (or `ACTIVITY_RETENTION_DAYS`) deletes older events.

**Seed (CS201, sample data)**
- Page "How to submit lab work" (Week 1), folder "Lab 5 starter files" with two files (Week 5), label "Revision: Weeks 1–4 are on the mid-semester exam" (Week 4).
- Quiz 4 shows right/wrong marks and explanations right after an attempt (non-default review options).
- Kabir Rawat (24CS1004): Quiz 3 override (25 minutes, 3 attempts, later deadline). Ishita Bhatt (24CS1005): Lab 5 extension (due 4 days later). Both with sample reasons and history.
- Course activity events for 10 of the 12 students (two never opened the course), so both reports show data.

**Limitations**
- Not verified as an upgrade of a seeded 0010 database, nor on PostgreSQL (QA). No browser suite for this feature yet (QA). Verified by unit tests (+14), a from-scratch migrate + seed, a scripted check of 25 database rules on the seeded data (label completion refused, kind fixed, folder-only files, file cleanup on folder delete, enrolled-only overrides, reasons, append-only history and events, attempt limits with and without an override, attempts after the deadline refused, override removal refused once extra attempts were used), the override upsert and its history, and a scripted browser smoke run of the new staff and student pages (page, folder, ZIP, label, overrides list, both reports and CSV, the student's own override and extension, no override shown to another student, report export refused to a student). The staff forms (add page/folder/label, save/remove override and extension, review options) were not exercised in a browser by Dev 1.
- Saving answers before the (overridden) deadline and the (extended) assignment window are enforced by the server, as before 4.10; the database checks only attempt starts.
- Granting a later quiz deadline after the quiz closed hides the answers again from everyone until the new close (by design, so the student can't be given them).
- Course-wide "deadline changed" notifications still show the item's own date (a student with an override keeps their own).
- Staff views still show items' own dates: the grading page's "late" badges and the "download all" manifest compare with the assignment's due date, not the student's extension; the staff calendar shows items' own dates.
- For a group assignment, the submitting member's extension decides the window (a group extension applies to every member).
- Activity events start with 4.10 (older activity isn't in the view/download counts; submissions, attempts and posts are counted from the records). "Quiz submitted" is recorded when the student submits (not when an abandoned attempt is closed by the server). Staff activity isn't recorded. The per-activity report counts events, not the 4.7 `activity_views` rows.
- Folder ZIPs are store-only (no compression, no ZIP64). Removing a folder file isn't audited. Pages can link to images but not embed uploaded ones.
- Out of scope (spec): book/lesson/SCORM/H5P, log analytics dashboards, exporting logs for research.

**Tests**
- New `tests/unit/resources.test.ts` (14 tests: default review options reproduce the old behaviour, the grace period, unreleased grades, custom options, form input; overrides applied field by field, the timer with an overridden time limit and deadline, removed overrides, history JSON; extensions move the window, never earlier, late window only). `test:unit` goes from 130 to 144.

**Added 2026-12-07: two-level quiz extra time (SPEC-7 criterion 7a, owner decision of 29 Nov 2026; built, in QA)**

Nothing changes for anyone without an accommodation: their multiplier is 1, so every time limit, timer and auto-close is computed exactly as before.

- **University-wide extra time per student.** An administrator sets a **time multiplier** (1.01–3.00, two decimals, e.g. 1.25) on a student's new admin page (`/admin/users/[id]`, linked from the user list, which also shows an "Extra time 1.25×" badge), with an optional **note for staff** (up to 500 characters) and a mandatory **reason**. It applies to every timed quiz the student takes, in every course. Removing it needs a reason too.
- **How the two levels combine (one rule, `effectiveTimeLimit` in `src/lib/overrides.ts` and the SQL function `eduwave_effective_time_limit`, checked against each other in `test:db`):** (1) base = the student's course override of the time limit if there is one (their own, else the most generous of their groups', as before), otherwise the quiz's time limit; (2) effective time limit = base × multiplier, **rounded up to whole minutes** (computed in hundredths, so 20 × 1.1 is 22, not 23); (3) the attempt still ends no later than the student's (overridden) deadline, plus the 10-second network grace. The multiplier never moves an opening or a deadline and never changes attempts: a student who starts late still stops at the deadline, and staff extend the deadline with a course override if needed. Example: a 20-minute quiz, a course override of 30 minutes and 1.25× give 38 minutes.
- **Applied everywhere an attempt's end is computed:** starting an attempt, the timer, saving answers (deadline + grace), submitting, closing an expired attempt when it is viewed, and the auto-close query used before gradebooks, analytics, exports and progress (`finalizeExpiredAttempts`). A change applies at once, also to an attempt in progress (as course overrides do). The student's course outline shows their own minutes.
- **Who sees what.** The student sees only that extra time applies ("· extra time applies" and "Extra time applies to you: it is already included in your time limit") and the resulting minutes; never the multiplier's note, reason or history. Course staff see the multiplier of their enrolled students on each quiz's results page (teaching assistants included) and, with `course.manage`, the staff note on the course's Overrides page, which also explains the combination rule. The reason and the history are only on the admin page. The audit log (`accommodation_changed`) records only the multiplier, never the note or the reason.
- **Department managers:** new university capability `accommodation.manage` (`src/lib/auth/capabilities.ts`). By default **only administrators** hold it (owner's brief). Granting it to HODs or deans is one line there; the server actions then also allow them, but only for students placed in a class section of a programme of their department. The admin pages are the only UI today, so such a grant would also need a page for them.
- **Database (migration `0015_accommodations`, additive):** `student_accommodations` (one row per student: multiplier, note, reason, set by, updated) and `accommodation_events` (append-only history written by a trigger: multiplier before and after, whether the note changed, reason, who, when; the note itself isn't copied). Rules in the database: a student account only, the student never changes, multiplier 1.01–3.00, a reason, no note without a multiplier, no deletes. Plan and rollback: `DATABASE.md`.
- **Seed (sample data):** Aditya Kapoor (24CS1012) has 1.25× with a sample note and reason, set by the administrator.
- **Tests:** 8 unit tests of the combination rule (`tests/unit/resources.test.ts`; `test:unit` 238 → 246); 17 database checks (`test:db` 117 → 134: the rules above, the history, the SQL rule equal to the app's on 81 cases, and auto-close of a 10-minute attempt after 10 minutes without extra time but not after 11 with 1.25×); 3 browser checks in `test:security` (10 → 13): crafted set/remove calls by a student, the HOD of CSE and a TA are refused and change nothing; the TA sees the multiplier but not the note; the instructor sees the note but not the reason; the student's page and RSC payload contain neither the note, the reason nor the multiplier; the administrator sets and removes extra time through the page and both changes are in the history. `test:a11y` now also scans the student's admin page, the course Overrides page and the quiz pages of a student with extra time (no violations).
- **Limitations:** a student isn't notified when extra time is set or removed (they see it on their quiz pages). The quiz results page shows the multiplier, not each student's resulting minutes. The history keeps that the note changed, not the old note (on purpose: a note removed for privacy isn't kept). Not verified on PostgreSQL or as an upgrade of a seeded 0014 database (QA).

## 4.9.0: Phase 4, rubrics, marking guides, marking workflow and release (2026-11-29, built, in QA)

Nothing changes for existing assignments: none has a rubric, a marking guide or the marking workflow, every grade, feedback and grade-history row keeps its values, and students see exactly what they saw before.

**Database (migration `0010_marking`, additive)**
- New enums `marking_scheme_kind` (`rubric`, `guide`) and `marking_state` (`not_marked`, `in_marking`, `in_review`, `ready_for_release`, `released`). New tables `marking_schemes` (versioned; at most one current per assignment), `marking_criteria`, `marking_levels`, `marking_results` (one row per submission and criterion: chosen level or score, optional comment) and `marking_events` (append-only state history). New columns `assignments.marking_workflow` (default false), `submissions.marking_scheme_id` (the version the grade was marked with), `marking_state` (default `not_marked`), `marking_state_by`, `marking_state_at`.
- **Rules in the database:** a scheme belongs to an assignment of the same course; criteria and levels are never updated, and none can be added to or removed from a scheme that has been used to mark work (or was retired); a scheme's identity never changes and it can only be retired once; a result's level belongs to its criterion, its criterion to its scheme, and its scheme is the one the submission is marked with (composite FKs); rubric results name a level, guide scores are between 0 and the criterion's maximum (whole or half points); rubrics, guides and the workflow can't be used on group assignments; a new submission starts "not marked"; states change only with the workflow on and must name who changed them; "ready for release" and "released" need a grade; "released" is reached only from "ready for release" and is final; every change is written to `marking_events` (append-only); the workflow can't be switched off while a graded submission is unreleased. Plan and rollback: `DATABASE.md`.

**Staff**
- New **Rubric and workflow** page per assignment (button on the grading page; `course.manage`): build a **rubric** (criteria, each with ordered levels: description + points) or a **marking guide** (criteria, each with a maximum score and description), reorder and remove criteria and levels, see the total and how grades will be scaled, preview what students see, and see every version with how many submissions were marked with it. Saving a scheme nobody has been marked with replaces it; saving one that has been used **creates a new version** (the old one is kept unchanged, so existing grades keep the version they were marked with). Removing a used scheme retires it. Changes are audited (`marking_changed`).
- **Grading with a scheme:** with a rubric the grader picks one level per criterion; with a guide they enter a score per criterion (0..max, half points allowed); each criterion takes an optional comment, plus the overall feedback. Grade = the sum; **if the scheme's maximum differs from the assignment's maximum points, the sum is scaled proportionally and rounded to the nearest whole point, halves up** (stated on the page). Per-criterion results are stored and the grade change is written to `grade_events` in the same transaction, as before. The server refuses a level of another criterion, a criterion of another scheme, a scheme of another assignment, an out-of-range score, a missing criterion, a scheme changed meanwhile, and a resubmission meanwhile. Plain points can't be entered while the assignment has a scheme. Submissions marked with an older version show those results read-only.
- **Marking workflow** (optional per assignment, off by default): each submission moves through Not marked → In marking → In review → Ready for release → Released. Graders with `grade.edit` (teaching assistants included) move submissions between the first four states; saving a grade starts marking automatically. **Releasing needs `course.manage`**: one submission at a time, or **Release N ready submissions** for the whole assignment. Every change is kept (who, from, to, when) and shown on the submission. The grading page shows how many submissions are in each state. Switching the workflow on keeps grades students could already see visible (those submissions are recorded as released, with history); switching it off is refused while a graded submission is unreleased.

**Students**
- The assignment page shows the **rubric or marking guide** (criteria, levels and points, and the scaling rule) before they submit.
- After release they see their per-criterion results (chosen level or score, comments) with the grade and feedback.
- **How the workflow combines with 4.6's per-item release:** a student sees a grade, its results, feedback and feedback files only if the item's grades are released **and** (the workflow is off **or** their own submission is released). Until then nothing about the mark leaves the server: the assignment page and its RSC payload, the gradebook (cell "unreleased", not counted, its override left out), course totals, completion and grade conditions, feedback-file downloads and notifications. Students are notified when their submission is released (only if the item's grades are released too; otherwise the 4.6 "grades released" notice covers it later).

**Seed (CS201, sample data)**
- **"Lab 1: Complexity report (rubric)"** (due 12 days ago, 20 points, "Labs (sample)"): a 3-criterion rubric worth 12 points (so grades are scaled to 20); all 12 students submitted, 8 are marked with the rubric (with grade-history rows), 4 are still to mark.
- **"Lab 6: Graph traversal (marking workflow)"** (due 2 days ago, late window open for 3 more days): workflow on; six submissions: one released (Ananya, 17/20), one ready for release, one in review, one in marking, two not marked; the TA marked and moved them, the instructor released.
- CS201 gains two assignment columns; students marked on Lab 1 (and Ananya on Lab 6) get new grades in the staff and student totals.

**Other changes**
- Feedback-file notifications are sent only when the student can see the feedback (item released, and submission released with the workflow on). The admin audit filter lists `groups_changed` and `marking_changed`.

**Limitations**
- Not verified as an upgrade of a seeded 0009 database, nor on PostgreSQL (QA). No browser suite for this feature yet (QA). Verified by unit tests, a from-scratch migrate + seed, a scripted check of the database rules on the seeded data (24 checks), a scripted browser smoke run (mark with a rubric, save a new version, bulk release, the student's rubric and results, an in-review grade absent from the page and the RSC payload), and by re-running `test:e2e` (42/42), `test:institution` (21/21), `test:security` (10/10) and `test:a11y` (0 violations; the new pages are not in its scan list) against this build.
- Rubrics, marking guides and the workflow are for **individual** assignments only; group assignments keep 4.8 grading.
- Per-criterion results show the latest marking only: re-marking replaces them (`grade_events` keeps every grade, not the per-criterion detail). Grading with plain points after a scheme was removed drops that submission's old results.
- That the grade equals the scaled sum of the results is computed by the app in one transaction; the database doesn't check it. That only `course.manage` releases is an app check.
- A released submission can't be "unreleased"; correcting a released mark is a new grade (the student sees it and is notified).
- The staff gradebook and CSV export show grades whatever their workflow state (staff only).
- Out of scope (spec): peer marking, blind/anonymous marking, moderation of multiple markers' grades.

**Tests**
- New `tests/unit/marking.test.ts` (11 tests: scheme maxima, scaling and halves-up rounding, crafted levels/criteria refused, guide score ranges, draft validation, workflow moves and capabilities, student visibility combining item release and workflow). `test:unit` goes from 116 to 127.

## 4.8.0: Phase 4, groups and group assignments (2026-11-29, built, in QA)

Nothing changes for existing courses: every existing assignment stays individual, every submission, version, grade and grade-history row keeps its values, and no course has groups until its staff create them.

**Database (migration `0009_groups`, additive)**
- New tables `group_sets`, `course_groups`, `group_members`, `group_submissions`. New nullable columns `assignments.group_set_id` (NULL = individual), `submissions.group_submission_id`, `submission_versions.group_submission_id` and `submitted_by`, `grade_events.reason`, `access_conditions.group_id` / `group_set_id`; `submissions.individual_grade` (default false); `submission_versions.submission_id` becomes nullable (exactly one owner, CHECK). Enum `access_condition_kind` gains `group`, `group_set`.
- **Rules in the database:** a group and its set belong to the same course; only students enrolled in the course can be members (composite FK to `enrollments`; unenrolling removes the membership); at most one group per set per student (UNIQUE); one submission per group per assignment (UNIQUE); the group belongs to the assignment's set; group grades within the maximum (and the maximum can't drop below one); an assignment can't switch between individual and group, or change its set, once anyone has submitted; a member's row is linked to a group submission exactly when the assignment is a group assignment, only while a member of that group, and the link never changes; a group version is added only by a current member, never after the group is graded, with consecutive numbers, and must name its submitter; its files were uploaded by that member or kept from an earlier version of the same group submission; a group or set with submitted work, used by an assignment or by a restriction can't be deleted. Plan and rollback: `DATABASE.md`.

**Staff**
- **Groups** page (from the course page): group sets with their groups and members, students not in a group, and the assignments using each set. Staff with `course.manage` create, rename and delete sets and groups, add students (adding a student who is in another group of the set moves them) and remove them, and **generate** a new set: one group per class section linked to the course (students placed in that section for the course's term), or a random split into N groups or groups of at most N (sizes differ by at most one). Teaching assistants see the page read-only. Changes are audited (`groups_changed`).
- Assignment builder: **Submission: Individual / Group submission: <set>**. Locked once anyone has submitted (server and database).
- Grading a group assignment: one card per group (latest version with who submitted it, version history, current members). **Group grade** and feedback go to every member whose grade isn't individual, each with a grade-history row in the same transaction; members who joined after the last version are linked when the group is graded. **Individual grade** for one member with a mandatory reason (kept in `grade_events.reason`), or back to the group's grade (also with a reason). The page lists students in no group of the set.
- **Filter by group** on the assignment grading page (group assignments: the set's groups; individual assignments: any group of the course) and on the gradebook tab.
- Restrict access: new conditions **member of a group** and **member of any group in a set** (Spec 4). The reason names the group ("Available to members of Lab team 1").
- Download all (ZIP): a group member's folder holds their group's latest version.

**Students**
- Course page: **Your groups** card with each group's name, set and fellow members' names. Students never see other groups' membership.
- Group assignment page: the group and its members, the group's submission, every version with who handed it in, and their own resulting grade and feedback. Any current member can submit or update the group's submission until the deadline (or late window) and until the group is graded; earlier versions are kept. Students in no group of the set can't submit and are told to contact their course staff.
- **Moving between groups never moves work:** a student whose old group already submitted keeps that group's submission and grade for the assignment (read-only for them, with a note on the page); their new group's submission doesn't include them for that assignment. A student who joins a group before it is graded is linked at its next version or at grading.

**Seed (CS201, sample data)**
- Group set **"Lab teams"**: Lab team 1–4, 3 students each in roll-number order. New assignment **"Lab 3 (group): Stack-based expression evaluator"** (due in 6 days, "Labs (sample)" category): Lab team 1 handed in two versions (Arjun, then Ananya with a file), graded 16/20; Diya Negi has an individual grade of 12/20 with a sample reason; Lab team 2 handed in and awaits grading; teams 3 and 4 haven't submitted. CS201 gains one assignment (gradebook column), and Lab team 1's members get a Lab 3 grade in the staff and student totals.

**Limitations**
- Not verified as an upgrade of a seeded 0008 database, nor on PostgreSQL (QA). Existing browser suites were not re-run by Dev 1. No browser suite for groups yet (QA); verified by unit tests, a from-scratch migrate + seed, a scripted check of the database rules on the seeded data, and a scripted browser smoke run of the new pages.
- A student who joins a group **after** it was graded has no grade for that assignment (the grade isn't copied at join time; regrading the group links them).
- Feedback **files** for a group: the grading card has no "attach files" form (feedback text only); files can't be shared by all members.
- The cross-course "to grade" queue on the dashboard lists each member of an ungraded group submission (not one row per group).
- That non-individual members carry the group's grade is written by the app in one transaction; the database doesn't check it. Membership changes are audited but not kept as a history table.
- Gradebook filter applies to the table on screen only (the CSV export is unfiltered).
- Completion of a group assignment for a member uses the group's first version time.
- Out of scope (spec): group discussions, peer assessment, group self-sign-up.

**Tests**
- New `tests/unit/groups.test.ts` (10 checks: random splits keep everyone once, N groups / groups of at most N with sizes differing by at most one, no empty groups, names, group restriction evaluation and staff descriptions). `test:unit` goes from 106 to 116.

**Fixed before QA (2026-12-03, pre-QA hardening):** on the Groups page, the "used by" assignment links inside a line of text were told apart by colour only (1.24:1 against the text, WCAG 1.4.1); they are underlined now.

## 4.7.0: Phase 3 P2, completion conditions, restrict access, course completion (2026-11-28, built, in QA)

Nothing changes for existing courses until their staff change something: every activity keeps the pre-4.7 completion behaviour (materials and live classes by a manual tick, assignments and quizzes on submission), nothing is restricted, every existing tick is kept, and progress numbers are unchanged.

**Database (migration `0008_completion_access`, additive)**
- New tables `activity_completion_rules`, `activity_views`, `access_restrictions`, `access_conditions`, `course_completion_settings`, `course_completion_items`, `course_completions`, and six enums. No existing column or row changes.
- **Rules in the database:** every rule, view, restriction, condition and required activity names an activity (or section) of the same course and of the stated kind; conditions fit the activity (materials/live: manual or viewed; assignments/quizzes: submitted, graded, minimum grade); a condition's shape matches its kind (CHECK with `coalesce(..., false)`); a condition can't point at its own target; **restriction cycles are refused** (conditions plus "activity needs its section", checked under a per-course advisory lock); course completion records are append-only (`eduwave_append_only()`); deleting an activity or section removes what points at it. Plan and rollback: `DATABASE.md`.

**Staff (`course.manage`)**
- **Completion and access** page (from the course page): every section and activity with its completion condition, restriction and whether it is required for course completion.
- Per activity: completion condition (manual tick, viewed/joined through eduWave, submitted, grade received, or minimum grade %; grade conditions use released grades only, overrides included).
- Per activity or section: restriction with conditions **available from**, **available until**, **completion of another activity**, **grade of at least X% in another assignment or quiz**, combined with **all of** or **any of**, shown **greyed with the reason** or **hidden**. Refused on save: activities of another course, self-reference, grade conditions on ungraded activities, an "all of" window that never opens, and cycles (named in the message: "Lab 1 → Week 2 → Lab 1").
- **Course completion**: required activities and an optional minimum course total (the total the student sees). **Completion report** (`grade.view`, so TAs too) with **CSV export**: activities complete, required complete, total, completion date.
- The course outline shows staff each item's restriction and non-default completion condition. Deleting an activity that another restriction depends on is refused with an explanation. Changes are audited (`access_changed`).

**Students**
- Completion is computed on the server from recorded evidence, each with its time (tick, first view, first submission, released grade). Items with a non-default condition say what's missing ("Needs a grade of at least 60%"). "Viewed" items open through `/student/courses/[id]/open/[item]`, which records the first view and redirects (prefetches don't count).
- Restricted items: **greyed** = title and reason only (no link, file, description); **hidden** = not on the course page, RSC payload, calendar, dashboard, gradebook views (course Grades tab, Grades page), notifications, or the completion card. Enforced on the server for the course page, assignment and quiz pages (hidden = 404), resource file downloads, the open/join route, starting a quiz attempt, saving answers, submitting an assignment and ticking. Finishing an attempt already open is still allowed. Staff always bypass.
- **Course completion** card on the course page: required activities, the minimum total and the completion date (recorded once, the first time the server finds the criteria met).

**Seed (CS201, sample settings)**
- New material "Graph traversal: BFS and DFS (Wikipedia)" greyed until Lab 4 is submitted ("Available after you complete Lab 4: Binary search trees"), completes when opened; new material "Hash tables revision notes (Wikipedia)" hidden until three days after seeding; Quiz 1 completes at a released grade of at least 60%; course completion = Big-O reading + Lab 2 + Quiz 1 and a total of at least 50%. CS201's activity count goes from 11 to 13 (12 visible to students before the hidden date).

**Limitations**
- Not verified as an upgrade of a seeded 0007 database, nor on PostgreSQL (QA). No browser suite yet (QA to follow); verified by unit tests, a from-scratch migrate + seed, a scripted check of the evaluation and the database rules on the seeded data, and a manual browser check of the new pages.
- Activity completion is derived, not stored: the "time" is the time of the evidence. A grade's time is when it was given (or the override's time), not when it was released. "Viewed" counts only visits through eduWave, from the moment the condition is chosen (earlier opens weren't recorded).
- Course completion is recorded lazily: when the student opens the course page or staff open the report/CSV. With a minimum total the recorded time is that moment (totals have no time of their own); otherwise it is the latest required activity's time. A recorded completion is never removed, even if criteria or grades change later.
- Moving an activity into a section later can create a cycle that the save-time check didn't see; evaluation then treats it as "Not available yet" (fails closed). Cycles are only refused when restrictions are saved.
- Hidden items are left out of the student's own gradebook view and total, but still count in the staff gradebook, so a student's total can differ from the staff view while an item is hidden. The "grades released" notification omits items with a hidden restriction (for all students). Activity-created notifications go only to students who can see the item; a restriction added after creation can't recall a notification already sent.
- The completion report evaluates each student's own gradebook view when a minimum total is set (one gradebook per student): fine for class sizes, slow for very large courses.
- No group conditions (Spec 5), badges, certificates or profile-field conditions (out of scope).

**Tests**
- New `tests/unit/completion.test.ts` (19 checks: defaults equal the pre-4.7 behaviour, each condition's result, time and reason, access evaluation and reasons, all/any, dates, cycles, course completion). `test:unit` goes to 87.

## 4.6.0: Phase 3, gradebook: categories and weights, scale as data, overrides, release (2026-11-28, built, in QA)

Grading policy (decision D4) is still open, so nothing here assumes Graphic Era's scheme: every course keeps exactly the old gradebook until its staff change it.

**Dependency security (2026-12-10)**
- `cross-spawn` 7.0.6 → 7.1.2 (lockfile only; it comes in through `@excalidraw/excalidraw` → `cross-env`). Fixes the Windows command and argument injection advisories GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f, which made the CI production audit fail. Same maintainer, repository and dependencies as 7.0.6. The production audit (`npm audit --omit=dev`) now reports 0 vulnerabilities. The dev-only `drizzle-kit`/`esbuild` (moderate) and `minimatch` (low) advisories remain; they are not installed in production.

**Database (migration `0007_gradebook`, additive)**
- `courses.grade_total_method` (`points` default = the old calculation, or `weighted`). New tables `grade_categories` (name, weight 0–100), `grade_bands` (the course's scale: letter, label, minimum %, grade points), `grade_overrides` and `grade_override_events`. `assignments` and `quizzes` get `grade_category_id` (composite FK keeps it in the same course) and `grades_released` (default true).
- **Back-fill:** every existing course gets today's 10-point scale as data; new courses get it from a trigger. Existing courses stay in points mode with every item released, so every number, letter and GPA is unchanged.
- **Rules in the database:** override target is at most one item and can't change; values in range (item points ≥ 0 and ≤ the assignment's maximum, course percent 0–100, course letter must be a band of the course's scale); non-empty reason; the student is enrolled; every override and removal is written to `grade_override_events` by a trigger, which is append-only. An assignment's maximum can't drop below an override (extends the existing trigger). Plan and rollback: `DATABASE.md`.

**Staff**
- **Gradebook setup** page (`course.manage`): choose the total method; create, rename, re-weight and remove categories in one save (weights must total 100 in weighted mode, checked on the server); give each assignment and quiz a category and choose whether its grades are released; edit the grade scale (minimums strictly descending, a band at 0, unique letters, points ≥ 0; "Use the default 10-point scale" resets it). Placeholders only ("e.g. Internal assessment"), no pre-filled category names.
- **Weighted total** = Σ(weight × category %) over categories with counted items, re-normalised over those categories' weights. **Uncategorised items are refused in weighted mode**: switching is refused until every item has a category, and new or edited items in a weighted course must name one (the builders show a "Gradebook category" select when the course has categories).
- **Overrides** page: staff with `grade.edit` (TAs included) override one item's points for one student; staff with `course.manage` override a course total (percentage, letter or both). A reason is mandatory, including to remove one. Active overrides and the full history (who, old, new, reason, when) are listed. Submissions, attempts and their scores are never changed.
- Gradebook table and CSV show each item's category and release state, per-category percentages, the weighted total when used, the letter from the course's scale, and override markers (CSV: an "Overridden" column).
- Releasing an item's grades notifies the class. Grading an unreleased assignment doesn't notify the student.

**Students**
- Unreleased items show **"Not released"**; they don't count in the total, the category breakdown or the GPA the student sees. Their grade, feedback, feedback files, quiz scores, answer key and per-question marks are removed on the server (page payload, feedback file downloads, notifications).
- The course Grades tab shows each item's category, a "By category" breakdown (released items only), the course's own scale, and a note when a value or the course total was set by the instructor (reasons are staff-only).
- The Grades page uses each course's scale for the letter and grade points (identical for courses on the default scale).

**Seed**
- CS201 uses weighted categories **"Labs (sample)" 60% and "Quizzes (sample)" 40%** (sample data, not a policy); Lab 4's grades are not released; Diya Negi's (24CS1003) Quiz 1 is overridden to 5/5 with a sample reason.

**QA round 1 fixes (2026-12-07)**
- **Quiz overrides no longer lock up the server.** On PGlite (the local and CI default) saving an override on a quiz deadlocked the single database connection, so every later request hung until a restart. The quiz's possible points are now read inside the override's transaction.
- The database refuses a quiz override above the quiz's possible points, and a quiz's questions or random slots can't be changed to be worth less than an override already given (`updateQuiz` explains why; deferred triggers in `0007` check it at commit). A database that applied an earlier draft of 0007 must be recreated.
- A blank "Points that count" is refused instead of saving an override of 0.
- No "feedback file added" notification is sent while the assignment's grades are unreleased (it revealed that the item was marked).
- A user's own "Recent activity" shows only sign-in and account events; staff actions about a student (such as `grade_overridden`, with the staff request's IP) stay in the administrators' audit log.
- Confirmations after saving item categories and release and after removing an override are shown again (the toast is now raised when the action returns, so it survives the page re-rendering the form).
- The gradebook table is a named, keyboard-focusable scroll region (axe `scrollable-region-focusable`).
- The override history explains that "–" means no override was in force (the calculated grade counted).
- Tests: suites that create items in CS201 by crafted calls send the category the builder pre-selects (CS201 is weighted from 4.6), so the existing suites pass on the seeded data again (criterion 8).

**QA round 2 fixes (2026-12-07)**
- A crafted override item id that is not a real UUID (for example `quiz:` and 36 `f`s) is refused with "Choose an assignment or quiz." instead of raising a database error.
- Deleting a quiz or assignment that has a gradebook override, active or removed, is still refused (the override and its history are kept as grade records), but the message now says so instead of "Students have work in this activity".
- The active overrides list shows the calculated value each override replaces.
- Still open (needs a schema change, deferred): the history does not store the calculated grade at the time of the first override; its "old" value is the previous override. (Done in QA round 3, below.)

**QA round 3 fixes (2026-12-10)**
- **Migration `0016_override_calculated` (additive).** `grade_override_events` gets two nullable columns, `calculated_points` (item rows) and `calculated_percent` (course-total rows): the value the gradebook used without any override at the moment of the change. `setItemOverride`, `setCourseOverride` and `removeOverride` compute it inside their transaction with the gradebook's own code and pass it to the history trigger through a transaction-local setting (`eduwave.override_calculated`); the trigger is replaced (`CREATE OR REPLACE`) to store it. The columns are append-only like the rest of the history. Existing history rows keep NULL (not guessed). The History table now reads "calculated 18 → 27" for a first override, and a change or removal shows "Calculated then: 18" under it; "–" stays when nothing counted yet. Numbered after Dev 1's unreleased `0008`–`0015`; see the plan in `DATABASE.md` for why its journal time sits just after `0007`. (T1-gradebook-6)
- `deleteActivity` refuses a crafted activity kind (`toString`, `__proto__`, `constructor`: inherited object members passed the old lookup) with "Unknown activity type." and a malformed id with "This activity no longer exists.", instead of an unhandled server error. A malformed course id in any course-management action is now "not found" (as for a course the user doesn't teach) instead of a server error. Nothing was ever deleted by these calls. (T2-gradebook-18)

**Limitations**
- Not yet verified as an upgrade of a seeded 0006 database, nor on PostgreSQL (QA).
- The "before/after" proof is a unit-level equivalence test of the calculation (old code copied as reference, 2,000 random gradebooks); comparing real seeded gradebooks before and after the migration is left to QA.
- A course total override is shown to the student (as their total) even if some items are unreleased. Status leak: a student whose unreleased assignment was graded sees that the submission can no longer be changed.
- Releasing grades and changing categories need `course.manage` (TAs can't). Overrides don't notify the student.
- Weights are re-normalised over categories with counted work; there is no option to treat empty categories as 0.

**Tests**
- New `tests/unit/gradebook.test.ts` (15 checks: default path equals the pre-4.6 calculation, weighted totals and re-normalisation, scales as data and their validation, course overrides). `test:unit` goes to 68. No new browser suite (QA to follow).

## 4.5.0: Phase 3, assignments: several files, versions, feedback files, bulk download (2026-11-28, built, in QA)

**QA round 3 fixes (2026-12-10, no database change)**
- A named empty (0-byte) file is refused with "The file is empty." and nothing is saved, instead of being skipped in silence. Before, choosing an empty file as the replacement on a one-file assignment saved a new version **without** the attached file, a submission of text plus an empty file was saved without it, and feedback uploads attached only the other files. Only the blank entry of an unused file input still means "no file" (no bytes and no real name; the Server Action parser delivers it as an empty file named "undefined"; a unit check covers it). The submission form and the feedback file picker also refuse a 0-byte pick at once, so the attached file stays ticked "Keep". A named empty course material gets the same message. (T2-assign-14)
- Stored and ZIP file names no longer keep invisible characters that Unicode classes as letters or marks (Hangul fillers U+3164/U+115F/U+1160/U+FFA0, variation selectors, the combining grapheme joiner U+034F, Mongolian free variation selectors: every `Default_Ignorable_Code_Point`). They are replaced with "_" like zero-width and bidi characters, so two files can't look identical (`report.pdf` / `report<U+FE0F>.pdf` → `report_.pdf`) and no name looks blank. Existing stored names are unchanged. (T1-assign-18, T2-assign-15)

**QA round 2 fixes (2026-11-30, no database change)**
- "Download all" no longer answers 500 for an assignment titled in styled letters (outside the Basic Multilingual Plane, as pasted from "bold text" tools): every name cut now ends on a character boundary, never inside a surrogate pair, and the `Content-Disposition` header is built by one helper that cannot throw. The download audit row is written only once the response is built. (T1-assign-14)
- ZIP names keep combining marks, so a Hindi or Tamil assignment title (vowel signs, viramas) stays readable instead of turning into `ह_द_ न_ब_ध`. (T1-assign-15)
- Uploaded file names keep letters and digits of every script (a Hindi `निबंध.pdf` is no longer stored as `_.pdf`); separators, control and format characters and markup are still replaced. A name over 120 characters is cut in the stem, so it keeps its extension for the download and the ZIP. Existing stored names are unchanged. (T1-assign-16, T1-assign-17, T2-assign-5)
- One-file assignments: when a valid replacement is followed by one refused in the form as too big, the attached file is ticked "Keep" again, so the next submit no longer saves a version without it. (T2-assign-4)

**QA round 1 fixes (2026-11-30, no database change)**
- ZIP download: a file name longer than 100 characters is shortened in the stem, so it keeps its extension (`.pdf` stays `.pdf`), and no archive name ends with a dot or space (Windows can't extract those). Numbered duplicates (" (2)") of a long name also stay within 100 characters. (T1-assign-1, T2-assign-2)
- Feedback files: the grader's picker checks the number of files left and the 8 MB total before sending, and shows the problem under the field. Before, files over the 9 MB request limit replaced the grading page with "Something went wrong". (T2-assign-1)
- One-file assignments (the default) behave as before 4.5 again: choosing a new file replaces the attached one (its "Keep" tick is cleared automatically; ticking it again drops the new choice). Before, the picker was disabled until the student unticked the old file. (T1-assign-2, T2-assign-3)
- Notification bell: the badge's visible "9+" is now part of the button's accessible name ("Notifications, 9+ unread"), and the dark-theme badge uses dark text on the light red (8.5:1 instead of 2.12:1). (T1-assign-3)
- CI: `test:assign` now runs on its own fresh database (it checks the seeded Lab 4 queue and Lab 2 grades, which `test:assign-attacks` changes).

**Database (migration `0006_assignment_versions`, additive)**
- `assignments.max_files` (1–20, default 1 = the previous behaviour). New tables `submission_versions`, `submission_files` and `feedback_files`.
- `submissions` is still the one graded row per student; `text`, `file_id` and `submitted_at` now mirror the **latest** version, so grades, grade history, the grading queue, the gradebook and late flags read exactly what they did before.
- **Back-fill:** every existing submission becomes version 1 with its text, time and (single) file. Verified on PGlite by upgrading a 0005 database holding a graded and an ungraded submission: submissions and grade history unchanged, two versions and one version file created.
- **Rules in the database:** versions and their file links are append-only; a graded submission accepts no new version; version numbers are consecutive; a version's files belong to the course and were uploaded by the submitting student; a version holds at most `max_files` files when written; feedback files belong to the submission's course; RESTRICT keys stop versions, their files and feedback files from being deleted as a side effect. Plan and rollback: `DATABASE.md`.

**Students**
- An assignment can accept several files (the setting is shown on the page, with the limits: up to N files, 8 MB in total per upload, the allowed types). Each file passes the existing checks (type, contents match the extension, 8 MB).
- Every (re)submission before grading is saved as a **new version**. When resubmitting, the files of the latest version are listed with "Keep" ticks; unticked files are left out of the new version but stay in the earlier one. The page shows a "Submission history" with every version, its time, a Late badge and its files.
- Files chosen together are checked in the browser against the count and the 8 MB total before anything is sent, and again on the server.
- Feedback files from the grader appear with the grade (not before).

**Staff**
- "Maximum files per submission" in the assignment form (create and edit). Lowering it never removes files already submitted.
- The grading view shows the latest version (the one being graded), the version history, and a "Files for the student" box: graders (`grade.edit`, so teaching assistants too) attach files (up to 10 per submission) and can remove them (logged in the audit log). Attaching after grading notifies the student.
- **Download all (ZIP)** on the grading page: the latest version of every submission, one folder per student named with the university ID, the online text as `online-text.txt`, plus `submissions.csv` (student, folder, version, time, late, number of files). Names are sanitised (no separators, no `.`/`..`, no Windows device names) and duplicates numbered. Built with a small store-only ZIP writer in `src/lib/zip.ts` (no new dependency), streamed one file at a time. Graders only: students get 401, staff of other courses 404. Each download is logged in the audit log.

**Security**
- Feedback files: course staff, and the student who owns the submission **once it is graded**; anyone else gets 404 (`getFileForUser`).
- Students' PDFs still always download (never inline); feedback PDFs uploaded by staff open inline like course materials.

**Seed**
- CS201 "Lab 2: Singly linked list" accepts 3 files. Ananya Rao (24CS1001) submitted it twice (version 1: one file; version 2: two files, graded 18/20) and has a feedback file `lab2-feedback.pdf`. All other seeded submissions are version 1.

**Limitations**
- **Reopening a graded submission is not built** (spec: optional). Once graded, the student can't submit again; staff can still change the grade.
- The request limit stays at 9 MB (`serverActions.bodySizeLimit`), so all files sent in one submission share 8 MB. Several large files need several submissions (keep the earlier files ticked).
- The ZIP is not compressed (student files are mostly already compressed formats) and has no ZIP64 support (4 GB / 65,535 entries; far above course scale).
- Feedback files are not versioned and are not tied to a particular version (they belong to the submission, whose latest version is the graded one).

**Tests**
- New `tests/unit/submissions.test.ts` (12 checks: CRC-32, ZIP read-back, safe names and path traversal, duplicate names, multi-file limits). `test:unit` goes to 53.
- No new browser suite (QA to follow). Dev checks: typecheck, lint, build, unit, migrate + seed from scratch; `test:e2e` 42/42 and `test:security` 10/10 against a fresh seed with the new code.

## 4.4.0: Phase 3, question bank, question types and attempts (2026-11-28, built, in QA)

**Database (migration `0005_question_bank`, additive)**
- New tables: `question_categories`, `bank_questions`, `quiz_slots`. New enums `question_type` and `grading_method`.
- New columns with defaults that keep today's behaviour: questions get a type (single choice) and points (1); quizzes get an optional opening time, a maximum number of attempts (1) and a grading method (highest); attempts get an attempt number (1); answers get columns for multiple-answer, short-answer and numerical responses.
- **Rules in the database:** each question type's answer key must be complete and in range (CHECK on quiz and bank questions); exactly one response per answer; an answer must be for a question the attempt was given; attempt numbers stay within the quiz's maximum and can't start before it opens; the maximum can't drop below an attempt already made; random slots are frozen with the questions once anyone starts; one open attempt per student per quiz.
- Existing quizzes, attempts and answers keep their scores (verified on PGlite by upgrading a 0004 database with a scored attempt). Plan and rollback: `DATABASE.md`.

**Question bank** (course page → Question bank)
- Per-course categories and questions with free-text tags; filter by category, type, tag or words in the question.
- Staff with `course.manage` create, edit and delete; teaching assistants see it read-only.
- **Department sharing:** staff who manage a course can browse the banks of other courses in the same department and **copy** questions into their own bank. Courses in other departments, and courses with no department, are never listed or reachable (the page and the copy action both 404).
- **Snapshots, not links:** a quiz always holds its own copy of a question. Editing or deleting a bank question never changes a quiz or a score. To pick up bank edits, re-save the quiz before anyone starts.

**Question types** (all graded on the server)
- Single choice (as before), multiple answer (all-or-nothing, stated in the builder and to students), true/false, short answer (one or more accepted answers; trimmed, case-insensitive, whitespace collapsed, otherwise exact), numerical (value ± tolerance, inclusive).
- Each question has points (whole number 1–100, default 1); the attempt total is the sum.

**Quizzes**
- Fixed questions (typed in, drafted with AI, or added from the bank) and **random slots**: "N questions from category X, P points each". Each attempt draws its own picks when it starts, preferring the pool questions given least often so far, so students who start one after another get different questions when the category is big enough. N can't exceed the category's size.
- Optional **opening time** (enforced on the server and in the database; students see when it opens).
- **Multiple attempts** (1–10, default 1) with a grading method: highest, average (2 decimals), first or last. The gradebook, course totals, analytics, the quiz CSV and the student's page all use the value that counts. Each attempt has its own timer, layout and picks. Policy is a per-quiz choice; no university rule is assumed.
- Answer keys (correct options, accepted answers, numerical values and tolerances) are still sent to students only after the deadline.
- Analytics show per-type breakdowns (option counts, most common typed answers); the CSV has one row per student with the graded score and every attempt's score.

**Fixes found while building**
- Course progress counted each attempt; it now counts each quiz once.

**Fixes from QA round 1**
- Category and shared-course question counts were always 0 (the correlated count bound to the inner table's `id`), so the builder couldn't add random slots and non-empty categories looked deletable. Same bug fixed in the admin department list (programme and course counts).
- A quiz students had started couldn't be edited at all ("Add at least one question."): the optional questions/slots in the update schema still defaulted to `[]` in Zod 4. Details, deadline, attempts allowed and grading method can be changed again; questions and time limit stay locked.
- Deleting a category that still holds questions showed an error page; it now says "Move or delete the questions in this category first." (`ON DELETE RESTRICT` reports SQLSTATE 23001, which the app now treats like 23503.)
- Numerical answers: a comma is read only as digit grouping (`1,024` = 1024, `1,00,000` = 100000); anything else with a comma (`1,5`) is refused with "Enter a number" instead of being saved as a different value.
- Database (edits to the unreleased `0005`): an answer's kind must match its question's type, and an attempt's number and quiz can't be changed after it is created.
- Builder: the "How many" field no longer blocks the form with the browser's own range message before the builder can say how many questions the category holds.

**Fixes from QA round 2**
- Quiz runner: a numerical answer it can't read (`2,5`, `abc`) was counted as answered and was silently dropped at Finish, or the earlier saved value was graded instead. Such a question now counts as unanswered, keeps its own warning under the box (saving another question no longer replaces it with "Saved"), is marked in the question grid, and Submit/Finish asks first, naming the question and what will be graded (the last saved value, or nothing). When time runs out, the last saved value is submitted, as the warning says.
- Builder and question bank: "Correct value" and tolerance are read by the same rule as the student's box, so `1,024` is 1024 (it was stored as 1.024, marking the right answer wrong), `1,00,000` is accepted, and `1,5` or `0x10` are refused with a message.

**Fixes from QA round 3**
- Quiz runner: an answer whose save failed (a dropped request on a flaky network) was still counted as answered, its "Couldn't save" line was replaced by "Saved" as soon as another question saved, the failed save was never retried, and Finish/Submit graded the older saved value (or nothing) without a word (T1-qbank-15, T2-qbank-14). Saving is now tracked per question, with the answer the server confirmed. A failed save stays queued and is retried on the next change, when the browser comes back online, every 8 seconds, and before submitting. The question grid and the "answered" count include only answers the server confirmed; a question whose newest answer isn't saved is marked "!" (accessible name "not saved"), named in an alert under the question card, and explained under the question with the answer that counts until then. Finish/Submit first sends waiting changes, retries failed saves and waits for saves on their way (up to 15 s); if an answer still isn't saved, a confirm names each question and the value that will be graded (OK submits anyway, Cancel goes back and retries).
- The Submit confirm could name a stale "last saved" value while a save was still on its way (T2-qbank-15). It is now built only after saves on their way have settled.
- Follow-up after review: a question whose save failed stays marked "not saved" while it is being retried (it used to flip back to "saving" on every retry, so the alert was re-announced to screen readers every 8 s and the "!" mark and the answered count flickered). Only a successful save of the newest answer clears the mark. The alert line stays in the page and changes its text, so it is announced when the list of unsaved questions changes. The "Saving…" line covers first tries only.
- A save the server refuses (for example an invalid payload) is no longer retried forever with "check your connection": the student is told the server didn't accept the answer, and it goes again with their next change to that question.
- One save request per question at a time: a change made while that question's save is on its way is sent right after the reply, so the server ends up with the newest answer whatever order requests arrive in.
- A typed change still waiting for its 700 ms pause is sent when the student leaves the quiz page (it was dropped). Submit/Finish checking no longer runs after the student has left the page, and no longer moves keyboard focus to the page body: the button stays focusable (`aria-disabled`) and reads "Checking answers…" instead of "Submitting…". The note under a question that isn't saved is linked to its inputs (`aria-describedby`).
- If the submit request itself fails (offline), the quiz stays on screen with a message instead of an error page; an automatic submit at the time limit is tried again every 5 s.
- Unchanged: when time runs out the attempt is submitted without a prompt; saves get up to 4 s first. Limitation: Next.js runs Server Actions one at a time, so a save that hangs (rather than fails) delays the submit until it returns, and the student isn't told when the value on screen wasn't graded. The server's deadline and grace decide what is accepted. No server or security change.
- Notification bell: with more than 9 unread notifications the badge shows "9+" but the button was named "Notifications, 11 unread" (WCAG 2.5.3, label in name); the name now contains the badge text ("Notifications, 9+ unread") and the open panel's header shows the exact count. The badge text failed contrast in dark mode (white on light red, 2.1:1); it now uses a new `--danger-foreground` token (white in light, near-black in dark). `test:a11y` failed on this when run right after `test:qbank-attacks`, as CI does. The same problem was also fixed on `p3-integration` in 4.5.0 QA round 1 (T1-assign-3); when this hotfix was merged, the two were combined into one fix (this version, which also shows the exact count in the panel header).

**Tests**
- New `tests/unit/questions.test.ts` (14 checks: answer checking per type, scoring, grading methods, validation, random picks). `test:unit` goes to 43.
- QA round 1 added `test:qbank` (67 checks) and `test:qbank-attacks` (81 checks), both in CI; QA round 2 brought them to 68 and 84, QA round 3 to 69 and 87; `test:unit` is now 65 and `test:db` 74. See `TESTING.md` for the latest results.

## 4.3.0: Phase 3, attendance (2026-11-27)

**Database (migration `0004_attendance`, additive)**
- New tables: attendance settings, sessions, records, history and correction requests.
- **History in the database.** A trigger writes every mark and every change to append-only history (old status, new status, who, reason), so no code path can skip it.
- **Enrolment check.** A trigger refuses marks for students not enrolled in the course.
- Plan and rollback: `DATABASE.md`.

**Taking attendance** (course page → Attendance tab)
- **Who can mark.** Instructors, coordinators and teaching assistants (capability `attendance.mark`).
- **Starting a class.** Staff record a class with its date, time and topic. Optionally, they limit it to one class section, which narrows the roster to students placed in that section for the course's term.
- **The sheet.** It has present, late, absent and excused for each student, and "Mark all present". It saves in one transaction; unchanged marks aren't rewritten, so the history shows only real changes.

**Reports**
- A per-student summary with counts and a percentage, and a list of classes with counts.
- CSV export with a "Below minimum" column.
- **Percentage rule.** Attendance % = (present + late × late credit) ÷ (present + late + absent). Excused classes don't count.

**Policy is configurable, not assumed (D3)**
- Each course has an optional minimum percentage and a late credit (default 100%, the same as present).
- No minimum is set by default. Students below a configured minimum are flagged.

**Corrections**
- Students see their own attendance per course and can request a correction with a reason; one open request per class is allowed.
- Instructors and coordinators (`attendance.approve`) approve or decline it. Teaching assistants can't.
- Approval changes the mark, so the history records it. The student is notified either way.

**Accessibility fixes found while testing**
- The correction button's accessible name now contains its visible text (WCAG 2.5.3).
- The confirmation toast is no longer lost when the page refreshes and closes the dialog.

**Tests**
- New `test:attendance` suite (12 checks). It covers the default of no minimum, seeded percentages, section-limited sheets, saving, minimum flagging, the student view and correction request, approval and notification, and CSV. It also replays crafted Server Action calls: a student marking attendance and a TA deciding a correction are both refused.
- `test:unit` goes to 29 (attendance arithmetic) and `test:db` to 36 (enrolment check, history written and append-only, one open request, RESTRICT delete, value ranges).
- The accessibility scan now opens the Attendance tab for instructor and student and scans the attendance sheet page.

## 4.2.0: Phase 2b, department-scoped administration (2026-11-27)

No schema change: this release uses the `role_assignments` table from 0003.

**Department roles**
- Administrators assign department administrator, HOD or dean to staff accounts, on the new "Department roles" card in Academic structure.
- Role holders get a **department area**, `/instructor/department/[id]`, reached from their dashboard. There they manage their department's programmes, batches, class sections, section placements and course offerings: staff, linked sections and section enrolment. Other departments return 404, whether through the page or a crafted call.

**Authorization**
- Institution actions are scoped:
  - administrators: departments, sessions, terms and department roles;
  - department managers: their department's structure and offerings (moving a course between departments needs both);
  - course coordinators: their course's staff (new capability `staff.manage`).
- Changing the primary instructor stays with department managers and administrators.

**Editing the structure**
- Rename departments, programmes, batches and sections; edit terms (name and dates).
- Deactivate departments and programmes. Renaming a department updates its courses' display name.

**Interface**
- Shared `StructureView` and `CourseOfferingView` components, used by both the admin console and the department area.
- The course page's staff card lets coordinators add and remove staff.

**Sample data**
- Dr. Meera Iyer is HOD of Computer Science & Engineering.
- Prof. Sara Thomas coordinates HS101.

**Tests**
- `test:institution` grows from 14 to 21 checks. The new ones cover department-admin positive paths and cross-department crafted calls, plus coordinator positive and negative cases.
- `test:unit` goes to 25 and `test:db` to 30.
- The accessibility scan covers the department page.

## 4.1.0: Phase 2a, institutional foundation (2026-11-27)

**Academic structure (migration `0003_institution`, additive)**
- **The structure:** departments → programmes → batches → class sections; academic sessions → terms.
- **Placements:** students are placed in one class section per term, so a section change between terms keeps its history.
- **Admin page:** `/admin/structure`, for creating each level and placing students.

**Course offerings**
- Courses are linked to a department and a term.
- New admin course page `/admin/courses/[id]`: academic links, course staff, linked class sections, and enrolment of whole sections. Command palette entries now open it.

**Course staff and permissions**
- **Staff roles:** several coordinators, instructors and teaching assistants per course.
- **Capabilities:** authorisation now asks for a capability (`course.manage`, `grade.edit`, …) through `courseForInstructor(user, course, capability)`, which fails closed. Teaching assistants can view, grade and moderate, but not change a course; the interface hides what they can't use.
- **Database rules:** course staff must be instructor accounts, section members must be student accounts, and the primary instructor is always on the staff.

**Back-fill on upgrade**
- Departments are created from existing course department names, and each course is linked to its department.
- Each primary instructor becomes course staff.
- Terms are linked by an admin, not guessed.

**Sample data**
- Department/programme/session/term/batch/section structure, students in sections A and B, and a teaching assistant (`karan.mehra@eduwave.edu`) on CS201.
- Course terms now read "2026–27 · Odd semester".

**Tests**
- New `test:institution` suite (14 checks, including crafted-call attacks).
- `test:db` goes from 22 to 29 checks; `test:unit` from 21 to 24.
- Accessibility scan now covers the new admin pages.

**Not yet (Phase 2b)**
- Department-scoped administration (`role_assignments` exists but isn't used yet).
- Editing and deactivating structure entries.
- Staff management by course coordinators.

## 4.0.2: audit and baseline (2026-11-27)

- **Audit documents:** `PRODUCT_VISION`, `REPOSITORY_AUDIT`, `FEATURE_INVENTORY`, `MOODLE_CAPABILITY_MATRIX` (checked against docs.moodle.org 5.3), `SECURITY_REVIEW` and `IMPLEMENTATION_ROADMAP`. ARCHITECTURE gains a target module map.
- **Cleanups:** removed unused `liveSessionsFor()` and `ProgressChart`; course colour swatches are now solid (no gradient); AI prompts address university students.
- **Unit tests:** new `test:unit` suite (21 checks, Node's built-in runner, no new dependency), run in CI.

## 4.0.1: stabilisation (2026-11-27)

**CI**
- Fixed the failing typecheck in GitHub Actions. Route helper types (`PageProps`, `LayoutProps`, `RouteContext`) are generated by Next.js and didn't exist on a clean checkout; `typecheck` now runs `next typegen && tsc --noEmit`.
- Actions updated to `checkout@v5` and `setup-node@v5`, which drops the Node 20 deprecation warning.
- CI now also runs on pushes to any branch.

**Database (migration `0002_completions_integrity`, additive only)**
- Completion ticks must name a resource or live session of the same course.
- Deleting an item removes its ticks (triggers).
- Progress ignores orphaned ticks left from before.
- Section changes take a course-row lock: no duplicate positions. `moveSection` renumbers and repairs existing duplicates.
- Plan and rollback are documented in `docs/DATABASE.md`.

**Performance**
- **Pagination:** users and audit log, 50 per page with exact totals; the audit log can be filtered by event and shows who acted.
- **Command palette:** a capped, lightweight query.
- **Notification bell:** polls a 2-query summary, and fetches the list only when something changed.
- **Instructor dashboard:** queries now run in parallel.
- **CSV import:** checks for duplicates within the file, one existence query, batched inserts.
- **Gradebook:** the abandoned-attempt sweep is scoped to the student when only one student is shown.

**Interface**
- **Calendar on phones:** an agenda list instead of the cramped month grid.
- **Form controls** honour a caller's width. This fixes the stacked filter bars on the admin users and audit pages.

**Tests**
- `test:db` grows to 22 checks (completion integrity).
- Three test selectors fixed: two now target the visible element now that the calendar and the audit filter contain duplicate text, and one waits for streamed content. The assertions themselves are unchanged.

## 4.0.0: production hardening (2026-11-27)

Driven by the production audit (`docs/PRODUCTION_AUDIT.md`). **Upgrading:** take a backup, then run `npm run db:migrate` (`docs/DATABASE.md`).

**Breaking changes**
- **`npm start` now runs in `production` mode by default.** It needs PostgreSQL (`DATABASE_URL`) and an https `APP_URL`, and refuses sample data. For a production build on one machine with PGlite (tests, labs), set `EDUWAVE_ENV=local`.
- **`npm run db:seed` refuses to run in production mode.**
- **Removed** the confetti effect and its `canvas-confetti` dependency.

**Security**
- Fixed thread-moderation mass assignment (High).
- Unpublished courses no longer leak through the calendar, notifications or board list.
- Trusted-proxy-aware client IP (`TRUSTED_PROXY_HOPS`).
- One lockout budget per account; an admin password reset unlocks the account.
- A temporary password can't be used beyond the account page.
- The session is rotated on password change; current-password checks are rate-limited.
- Student PDFs always download. OOXML and WebP structure is checked on upload.
- Request-size cap on AI chat; board quota.
- Failed sign-ins for unknown accounts no longer store what was typed.
- Production configuration is validated at startup, and sample accounts are refused.

**Data integrity (migration `0001_integrity`)**
- **Foreign keys:** composite FKs keep sections, files and quiz answers within the same course or quiz.
- **CHECK constraints:** grades, scores, answer indexes, points and durations stay in range.
- **Delete protection:** `ON DELETE RESTRICT` on student work and on users with records.
- **Triggers:**
  - answers are frozen after scoring, and questions after the first attempt;
  - a grade can't exceed the maximum points;
  - the audit log and grade history are append-only.
- **Grade history:** new `grade_events` table and `submissions.graded_by`.
- **Audit log:** `audit_log.actor_id`, plus new events for publishing, enrolment, deletion and grades.
- **Transactions:**
  - quiz answers and finalisation take row locks, so they can't interleave;
  - editing a quiz and starting it can't race;
  - submitting and grading are locked, and a grade is refused if the student resubmitted since the grader looked;
  - deleting an activity is transactional.
- **Abandoned quiz attempts** are scored with their real end time.

**Grading policy**
- The letter grade follows the displayed whole-number percentage.
- Missing work counts as 0 only after the late window closes.
- The answer key is revealed only after the grace period.

**Performance**
- **Gradebook:** Map lookups instead of nested scans, SQL question counts, only the needed columns, and single-student filtering in SQL.
- **Bulk enrolment:** one insert, one notification batch, one email.
- **File downloads:** authorised on metadata before the content is read.
- **Indexes:** missing foreign-key and hot-path indexes added, including partial indexes for unread notifications, ungraded submissions and announcements.
- **Admin overview:** statistics come from one query.

**Interface**
- **Design system:** a restrained institutional palette (navy and blue, WCAG AA in light and dark), a tighter radius scale, flat primary buttons, neutral avatars, and course colour used only as thin strips.
- **Removed decoration:** gradients, glows, glass panels, entrance animations, emoji and playful copy.
- **Landing page:** the fabricated mock dashboard and an unbacked claim are gone.
- **Dashboard numbers** now say exactly what they count: active accounts, finished work, and failed sign-ins in the last 24 hours.
- Notifications without a link are no longer dead `#` links.

**Testing and operations**
- **New test suites:** `test:db` (19 checks, including real concurrency) and `test:security` (10 replayed attacks).
- **CI:** GitHub Actions workflow.
- **Backups:** PostgreSQL `pg_dump`/`pg_restore` backup verified.
- **New docs:** `.env.production.example`, SECURITY, DATABASE, DEPLOYMENT, TESTING and ARCHITECTURE.

## 3.2.0 (2026-11-27)
- Backup and restore scripts; accessibility scan with all WCAG 2.1 A/AA violations fixed.

## 3.1.0 (2026-11-27)
- Editing of assignments and quizzes; graded work protected from deletion; error and not-found pages; stability suite.

## 3.0.0 (2026-11-27)
- University LMS: admin console, courses and enrolment, sections, assignments, gradebook, discussions, calendar.

## 2.0.0 (2026-11-26) and 1.0.0
- Uploads, live classes, whiteboards, optional AI, notifications. Next.js rebuild of the original MERN project.
