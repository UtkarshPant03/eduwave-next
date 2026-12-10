# Testing

All tests use free tools: Playwright driving an installed browser (Edge by default; `BROWSER_CHANNEL=chrome` for Chrome), axe-core, and a built-in fake SMTP server (`tests/smtp-catcher.mjs`). CI runs everything on each push (`.github/workflows/ci.yml`).

## Suites

| Command | What it proves | Checks |
|---|---|---|
| `npm run lint`, `npm run typecheck`, `npm run build` | Static correctness; the production build compiles | n/a |
| `npm run test:unit` | Pure logic: grade bands and rounding, totals, submission windows, quiz timing and grace, shuffling, upload validation (PDF, OOXML, WebP, text), download disposition, CSV formula escaping and filenames, course-staff capabilities, attendance arithmetic (policy passed in, never assumed); question types (answer checking per type, all-or-nothing multiple answer, short-answer normalisation, numerical tolerance), attempt scoring, grading methods, question validation, random-slot picks, reading typed numbers (commas only as digit grouping: `1,024` is 1024, `1,5` is refused) (`tests/unit/questions.test.ts`); ZIP writer (CRC-32, read-back, structure), safe archive names and path traversal, long names cut in the stem so the extension survives, duplicate numbering within 100 characters, cuts on character boundaries (no half surrogate pairs, Indic vowel signs kept), stored upload names that keep non-Latin letters and their extension, a `Content-Disposition` builder that never throws, multi-file upload limits, the manifest CSV (`tests/unit/submissions.test.ts`, `tests/unit/logic.test.ts`); gradebook: the default path equals the pre-4.6 calculation on 2,000 random gradebooks, weighted totals and re-normalisation, scales as data and their validation, course-total overrides (`tests/unit/gradebook.test.ts`); completion and access (4.7): default conditions equal the pre-4.7 behaviour, each condition's result/time/reason, restriction evaluation and reasons (dates, completion, grade, all/any), cycle detection, course completion (`tests/unit/completion.test.ts`); groups (4.8): random splits and naming, group restriction conditions (`tests/unit/groups.test.ts`); marking (4.9): rubric/guide maxima, scaling and halves-up rounding, crafted levels and criteria refused, guide score ranges, scheme validation, workflow moves and who may release, student visibility (item release AND workflow release) (`tests/unit/marking.test.ts`); review options and overrides (4.10): the default review options equal the pre-4.10 behaviour, the grace period, unreleased grades, overrides applied field by field and to the timer, extensions never move a due date earlier, and two-level quiz extra time (7a): rounding up in exact hundredths, no multiplier = no change, a course override of the time limit replaces the base before the multiplier, deadlines/openings/attempts never move, the timer and grace use the extended limit but stop at the deadline (`tests/unit/resources.test.ts`); live classes (5.0): Jitsi token claims and HS256 signature verified independently with `jose` (issuer, audience, one lower-case room, expiry at the scheduled end + 15 minutes, staff as `owner`, no email, lobby bypass only when enabled), the joining window, configuration rules (half setups and public Jitsi refused), bearer authentication, the event_sync adapter on the documented payloads, duplicate keys, interval merging, open intervals, in-class minutes and the staff-set minimum (`tests/unit/logive.test.ts`); whiteboard (5.1): relay tokens verified with `jose` and refused when tampered, expired or for another audience, course-board permissions, the per-element merge of saves, relay message checks and rate limits, configuration, and the relay itself run in-process with real Socket.IO clients (no/bad/expired token refused, a stroke relayed, a view-only update dropped, another board refused, per-board cap, token renewal), and the self-hosted fonts (Excalidraw's esm.sh fallback left out only when a self-hosted source remains) (`tests/unit/whiteboard.test.ts`); doubt chat (5.2): `chat.reply` for every staff role, inbox filters, the 5-minute delete rule, unread rules, polling back-off, allowed attachment types, notification wording (course code only), and image metadata removal for JPEG (EXIF, XMP, IPTC, comments removed, orientation kept, scan data unchanged), PNG and WebP, broken files refused (`tests/unit/doubts.test.ts`); invisible (default-ignorable) characters never survive in stored or archive names; a named empty file is refused while the blank entry of an unused input is ignored | 265 |
| `npm run test:db` | Database-enforced integrity (cross-course and cross-quiz references, value ranges, grade limits, frozen answers and questions, completion-tick validity, append-only history, RESTRICT deletes, attendance enrolment check, history and one-open-request rule; question bank: answer kind matches the question type, attempt numbers within the maximum and never renumbered, RESTRICT refusals recognised by the app, correlated counts bound to the outer row; assignments (0006): consecutive append-only versions, maximum files, same-course own-student files, RESTRICT deletes, feedback file course, graded = no new version; gradebook (0007): scale and category rules, same-course categories and override targets, enrolled students only, one override per target, item overrides within the assignment maximum **and the quiz's possible points**, a quiz's questions or slots can't be changed to be worth less than an override (checked at commit), append-only override history; 0016: the calculated value at each override change, NULL without it, append-only; quiz extra time (0015): student accounts only, range, reason, no note without a multiplier, history written without the note, no deletes or edits of history, the SQL combination rule equal to the app's on 81 cases, auto-close honours the multiplier) plus **real concurrency** between answer saving and finalisation | 219 |
| `npm run test:e2e` | Full course lifecycle for all three roles, plus core security (headers, redirects, cross-user access, grading limits, deactivation, lockout) | 42 |
| `npm run test:stability` | Data safety: graded work can't be deleted, edit rules, the quiz timer auto-submits, abandoned attempts are closed, email delivery, malformed URLs | 15 |
| `npm run test:security` | Replays the audit's attacks, including **crafted Server Action calls**: mass assignment, information leaks, privilege escalation, hidden-course leaks, fake Office files, inline student PDFs, temp-password misuse, session rotation, log hygiene, spoofed `X-Forwarded-For`; quiz extra time (7a): crafted set/remove calls by a student, an HOD and a TA refused, the note and reason not shown to the TA or the student (page and RSC payload), the reason not shown to the instructor, the admin page sets and removes with history | 13 |
| `npm run test:institution` | Phase 2: admin builds department → programme → session/term → batch → section, places students, links a course and enrols its sections; adds a TA; the primary instructor can't be removed; department admin manages their own department; coordinator adds and removes staff; **crafted Server Action calls** by a TA, a department admin (other department), a non-coordinator instructor, and an instructor or student (admin actions) are refused | 21 |
| `npm run test:attendance` | Phase 3: no minimum assumed by default; seeded percentages; a section-limited sheet lists only that section; saving; a configured minimum flags students; the student's view and correction request; approval and notification; CSV export; **crafted Server Action calls** by a student (marking) and a TA (deciding a correction) are refused | 12 |
| `npm run test:qbank` | Phase 3 (4.4): question bank (categories with question counts, every question type, tags and filters, department sharing and copying), typed quiz builder with random-question slots, opening times, multiple attempts and grading methods (also changed after students started), answer-key reveal only after the deadline (waits ~4 minutes), gradebook and CSV, a typed number the quiz runner refuses (`2,5`) is never silently dropped on Finish, an answer whose save failed (a dropped request) is not silently graded as the older saved answer on Finish; **crafted Server Action calls** by a TA, a student and another department's instructor are refused | 69 |
| `npm run test:qbank-attacks` | Adversarial 4.4 checks on an **untouched seed**: every new or changed action replayed by a student, the TA, an instructor and an HOD of another department and a signed-out visitor, judged by effect; answer-key leaks in page source and RSC payload; server-side grading edges (numerical input such as `1,024`); a numerical answer the runner refuses (`3,5`, or `3,75` after a saved `3.5`) stops Submit with a message instead of being dropped or replaced by the old value; the builder's "Correct value" reads `1,024` as 1024, like the student's box; a numerical or choice answer whose save failed or is still on its way is never submitted silently, and the Submit confirm names the value really graded (saves delayed or failed in the browser); parallel attempt starts and double submits; editing a started quiz's details | 87 |
| `npm run test:assign-attacks` | Adversarial 4.5 checks (after `test:qbank-attacks`, needs the seeded Lab 2/Lab 4): crafted submit/feedback/download calls by students, the TA, other courses' staff and signed-out visitors; cross-course and other students' file ids as `keep`; parallel feedback uploads against the cap of 10; ZIP contents (CRCs, safe names, long names keep their extension and never end in a dot or space); oversized feedback uploads get an inline message, not the error page; a 1-file assignment's file is replaced by picking a new one, and a replacement refused as too big keeps the attached file; a file name over 120 characters keeps its extension in the download and the ZIP; named empty files in uploads are refused, never skipped (round 3). Crafted creates in CS201 send the gradebook category the builder pre-selects (CS201 is weighted from 4.6), so each refusal is for the reason under test | 127 |
| `npm run test:whiteboard` | 5.1 (SPEC-9 criterion 7), against a **running relay**: two browser contexts (instructor and student) on the seeded CS201 boards; a freehand stroke reaches the other browser and its canvas; a view-only student has no drawing tools and their own token's update never reaches the instructor (control: the instructor's does); invalid, missing, tampered and expired tokens refused from the browser (controls: valid tokens accepted); another Origin refused. Needs `WHITEBOARD_RELAY_URL` and `WHITEBOARD_RELAY_SECRET` at build, start and test time, and `npm run relay` with `RELAY_ALLOWED_ORIGINS` = the app's origin | 16 | axe-core WCAG 2.1 A/AA scan of about 30 pages × 3 roles × light and dark theme, including the Attendance tab, the attendance sheet, the question bank, the quiz builder, the assignment grading view (history and feedback files open), the student's multi-file assignment pages, and (7a) a student's admin page with extra time, the course Overrides page and the quiz pages of a student with extra time. In CI it runs after the attack suites, so students have 10+ unread notifications (the "9+" badge) | 0 violations |
| `npm run test:a11y` | axe-core WCAG 2.1 A/AA scan of about 30 pages × 3 roles × light and dark theme, including the Attendance tab, the attendance sheet, the question bank, the quiz builder, the assignment grading view (history and feedback files open) and the student's multi-file assignment pages. In CI it runs after the attack suites, so students have 10+ unread notifications (the "9+" badge) | 0 violations |
| `npm run test:assign` | Phase 3 (4.5) acceptance on an **untouched seed**: every SPEC-2 criterion from the student, instructor, TA, another course's instructor, admin and signed-out viewpoints: maximum files setting, several files with browser and server limits, versions with times, late flags and Keep ticks, feedback files, "Download all (ZIP)" read back byte-exact and by the system unzip tool, also for a title in styled (non-BMP) letters and a Hindi title, and for a file name over 120 characters; grades, queue and gradebook unchanged | 92 |
| `npm run test:gradebook` | Phase 3 (4.6) acceptance on an **untouched seed** (it changes grades; give it its own fresh database): every SPEC-3 criterion from the student, instructor, TA, another course's instructor and administrator point of view. Weighted totals recomputed independently from the table, categories and weights validation, grade scale as data (editor and server rules, letters and GPA follow it), item and course-total overrides with append-only history and removal, release (grade, feedback, feedback file, quiz score and answer key, notifications never reach the student before release), CSV, crafted Server Action calls, hostile text, audit log; quiz overrides complete (no PGlite lock-up) and a quiz can't be edited below an override; confirmations after saving items and removing overrides; the active overrides list shows the calculated value; deleting an item with an override is refused with a message that names the override; the history keeps the calculated value of a first override and of a removal | 142 |
| `npm run test:gradebook-attacks` | Adversarial 4.6 checks on an **untouched seed** (own fresh database): every gradebook action replayed by a student, the TA, other courses' staff and signed-out visitors; unreleased grades, feedback, feedback-file notifications and overrides never reach the student (page source, RSC payload, CSV, notifications, API, the account page's Recent activity); quiz overrides complete and the app keeps serving; blank and malformed values; parallel overrides; weighted-mode races; round 2: non-UUID item ids refused with a message, random-question quiz maximum, parallel quiz overrides, deleting a never-attempted quiz whose override was removed gets a true refusal; round 3: near-UUID item ids, upper-case UUIDs, deleting an unsubmitted overridden assignment, crafted `deleteActivity` kinds (`toString`, `__proto__`, `constructor`) and ids refused cleanly | 159 |

## Running locally

```bash
# Database tests: use a THROWAWAY database (they insert fixtures)
PGLITE_DIR=./.pglite-test npm run db:migrate && PGLITE_DIR=./.pglite-test npm run test:db
# or against PostgreSQL:  DATABASE_URL=postgres://… npm run test:db

# Browser suites: fresh sample data + a production build in "local" mode, with the whiteboard
# relay (5.1; test:whiteboard needs it, and CI runs every suite with it). Use a test-only secret.
export WHITEBOARD_RELAY_URL=http://localhost:3010 WHITEBOARD_RELAY_SECRET=$(openssl rand -hex 32)
rm -rf .pglite && npm run db:migrate && npm run db:seed
npm run build                      # the relay URL goes into the CSP at build time
RELAY_PORT=3010 RELAY_ALLOWED_ORIGINS=http://localhost:3100 npm run relay &
EDUWAVE_ENV=local SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER=test SMTP_PASS=test npm start -- -p 3100
npm run test:e2e && npm run test:stability && npm run test:security && npm run test:institution && npm run test:attendance && npm run test:whiteboard && npm run test:qbank   # second terminal, same two variables
# then restart the server on a freshly migrated and seeded database:
npm run test:qbank-attacks && npm run test:assign-attacks && npm run test:a11y
# then once more on a fresh database each:
npm run test:assign
npm run test:gradebook
npm run test:gradebook-attacks
```

The suites up to `test:qbank` run in that order against one database. Each creates its own users and courses with unique names, so they can be re-run. `test:qbank-attacks` expects the untouched seed (`test:qbank` adds to the CS201 bank), so CI restarts the server on a fresh database before it. `test:assign` checks the seeded Lab 4 grading queue and Lab 2 grades, which `test:assign-attacks` changes, so CI gives it its own fresh database too. `test:gradebook` and `test:gradebook-attacks` change grades, releases and overrides and need the seeded CS201 sample categories, override and unreleased Lab 4, so each gets its own fresh database as well. CS201 uses weighted categories from 4.6: a new assignment or quiz there needs a gradebook category (the builder pre-selects the first one), so suites that create items in CS201 by crafted calls send that category.

## Results, merge of `p3-integration` (4.4–4.6 final fix round, `0016`) into `p3-dev1` (2026-12-10, Windows 11, Node 22, Edge, branch `p3-dev1`)

| Check | Result |
|---|---|
| typecheck / lint / build | pass |
| test:unit | 265/265 |
| test:db (throwaway PGlite, fresh migrate) | 219/219 |
| db:migrate + db:seed from scratch (throwaway PGlite) | pass; `db:generate` reports no pending changes (`0016` journal entry last, snapshot chain `0015` → `0016`) |
| test:gradebook-attacks (fresh `p3-dev1` seed) | 159/159 (crafted override calls, parallel overrides, quiz overrides with the seeded 4.10 quiz override and extension in the course: the calculated value for `0016` is computed inside the transaction without deadlock) |
| test:gradebook (fresh `p3-dev1` seed) | **9/19, stops.** The suite was written against the 4.6-only seed on `p3-integration` ("3 labs, 3 quizzes", Ananya 90%, Diya 85%, "exactly one unreleased item", the Lab 4 grading row). The `p3-dev1` seed adds Lab 1 (rubric), Lab 3 (group), Lab 6 (marking workflow), Quiz 3 and Quiz 4 to CS201, so those expected values no longer hold; the suite needs re-baselining for the 4.7–5.2 seed when those releases enter QA. Not changed here (tester-owned suite). |

Merge fixes beyond conflict resolution: `courseTimingOverrides` (4.10) and `rowsOf` accept an `exec` so the staff gradebook computed inside the override transaction (`0016`) never queries through the pool (PGlite single connection); `addFeedbackFiles` re-reads release, grade and the 4.9 marking-workflow state before notifying.

## Results, final fix round for 4.4–4.6 (2026-12-10, Windows 11, Node 22, Edge, branch `p3-integration`)

Merged `qa/t1-gradebook-r3` and `qa/t2-gradebook-r3` (tests only). Fixed T1-gradebook-6 (migration `0016_override_calculated`), T2-gradebook-18, T2-assign-14, T1-assign-18 and T2-assign-15; T1-qbank-15, T2-qbank-14 and T2-qbank-15 were already fixed by the `hotfix/qbank-save` merge (`6f16f32`) and are confirmed by the suites below. Every browser suite ran on a fresh migrate + seed of the same production build, in the CI groups.

| Check | Result |
|---|---|
| lint, `typecheck`, production build, fresh migrate + seed, `db:generate` (no pending changes) | pass |
| test:unit | 136/136 (2 new: a named empty file is refused; the blank entry of an unused input, which arrives named "undefined", is ignored) |
| test:db (fresh throwaway PGlite; migrating twice is a no-op) | 202/202 (4 new for 0016: the calculated value is stored for item and course-total rows, NULL without the setting, also after an earlier transaction set it; it is append-only; a non-number is refused) |
| 0016 as an upgrade (PGlite: migrate to 0007, seed, then migrate to 0016) | pass: the seeded override and its history row are kept, the new columns are NULL, a second migrate is a no-op |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 69/69 (check 12, the failed-save case of T1-qbank-15, passes) |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order) | 87/87 (the failed and in-flight save checks of T2-qbank-14/15 pass), 127/127, no violations |
| test:assign (fresh seed) | 92/92 |
| test:gradebook (fresh seed) | 142/142 (2 from tester 1's round 3, 2 added by dev 2: a first override's history shows "calculated 4 → 3" matching the gradebook; a removal shows "Calculated then: 4") |
| test:gradebook-attacks (fresh seed) | 159/159 |

Before the fixes, on `faab170` (the merged round-3 QA branches): `test:unit` 134/135 and `test:assign` 91/92 (invisible characters kept), `test:assign-attacks` 124/127 (empty files skipped), `test:gradebook-attacks` 155/159 (crafted `deleteActivity` kinds and ids raised server errors), as reported by the testers. A first build of the empty-file fix refused the blank entry of an unused file input (busboy names it "undefined"), so a text-only submission answered "The file is empty."; `test:assign-attacks` caught it (117/118, stopped) and the rerun above is after the correction.

Not run for this round: PostgreSQL 18 (PGlite only; CI runs `test:db` on PostgreSQL), GitHub Actions.

## Results, 4.6.0 QA fix round 2 (2026-12-07, Windows 11, Node 22, Edge, branch `p3-integration`)

Fixes for the round-2 gradebook findings (merged: `qa/t1-gradebook-r2`, `qa/t2-gradebook-r2`, tests only). Every browser suite ran on a fresh migrate + seed of the same production build, in the CI groups. No database change this round.

| Check | Result |
|---|---|
| lint, `typecheck`, production build, fresh migrate + seed | pass |
| test:unit | 133/134: the invisible-characters check fails (open 4.5 finding T1-assign-18, scheduled for the final fix round) |
| test:db (fresh throwaway PGlite) | 198/198 |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 69/69 |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order) | 87/87, 124/127, no violations. The three assign-attacks failures are the open 4.5 empty-file findings (T2-assign-14/15, final fix round). A first qbank-attacks run by mistake reused the database `test:qbank` had changed (82/85); the run on a fresh seed passed |
| test:assign (fresh seed) | 91/92: the look-alike file names check fails (T1-assign-18, as above) |
| test:gradebook (fresh seed) | 138/138 (one check added by dev 2: the active list shows the calculated value) |
| test:gradebook-attacks (fresh seed) | 142/142 |

Before the fixes, on `dbcdfc0` (the merged round-2 QA branches) with fresh seeds: `test:gradebook` 136/137 (deleting an overridden, never-attempted quiz says "Students have work in this activity"), `test:gradebook-attacks` 139/142 (the two non-UUID item ids raise a server error; the same false refusal after the override is removed).

Not run for this round: PostgreSQL 18 (PGlite only), the 0007 upgrade comparison (no database change this round), GitHub Actions.

## Results, 4.6.0 QA fix round 1 (2026-12-07, Windows 11, Node 22, Edge, branch `p3-integration`)

Fixes for the round-1 gradebook findings of tester 1 and tester 2 (merged: `qa/t1-gradebook-r1`, `qa/t2-gradebook-r1`). Every browser suite ran on a fresh migrate + seed of the same production build, in the CI groups.

| Check | Result |
|---|---|
| lint, `typecheck`, production build, fresh migrate + seed | pass |
| test:unit | 133/134: the invisible-characters check fails (open 4.5 finding T1-assign-18, scheduled for the final fix round) |
| test:db (fresh throwaway PGlite; migrating twice is a no-op) | 198/198 |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 69/69 (was 64/66, stopped: SPEC-3 criterion 8 now met) |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order) | 87/87, 124/127, no violations. The three assign-attacks failures are tester 2's round-3 empty-file checks (open 4.5 findings T2-assign-14/15, scheduled for the final fix round). A first qbank-attacks run stopped at 70/71 on a single `ECONNRESET` of a crafted POST (nothing in the server log); the rerun on a fresh seed passed 87/87 |
| test:assign (fresh seed) | 91/92: the look-alike file names check fails (T1-assign-18, as above) |
| test:gradebook (fresh seed) | 136/136 (tester 1 reported the quiz override hanging the server, plus the notification, confirmation and a11y failures) |
| test:gradebook-attacks (fresh seed) | 133/133 |

Not run for this round: PostgreSQL 18 (PGlite only), the 0007 upgrade comparison (`tests/gradebook-upgrade.ts`, needs a checkout of the previous release; this round adds only functions and triggers to 0007, no data change), GitHub Actions. `0007` was changed (new quiz-override rules), so a database that applied an earlier draft of 0007 must be recreated.

## Results, two-level quiz extra time (SPEC-7 7a) and the whiteboard browser suite (2026-12-07, Windows 11, Node 22, Edge, branch `p3-dev1`)

Dev 1, after adding migration `0015_accommodations`, the extra-time rule and `tests/whiteboard.mjs`. Every browser suite ran against a build made with `WHITEBOARD_RELAY_URL` set and with the relay running (as CI now does), on fresh seeds.

| Suite | Result |
|---|---|
| test:unit | 245/246: the one failure is the open 4.5 finding T1-assign-18 ("no invisible (default-ignorable) character survives in a stored or archive name"), unchanged since 2026-12-03 |
| test:db (fresh throwaway PGlite) | 134/134 (117 + 17 new 0015 checks) |
| test:e2e / stability / security / institution / attendance / whiteboard (one fresh seed, in that order) | 42/42, 15/15, 13/13, 21/21, 12/12, 16/16 |
| test:qbank (same kind of database, after the suites above) | 64/66, stops: CS201 seeded in weighted mode (4.6, SPEC-3 criterion 8, open), as on 2026-12-03 |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order) | 74/79 (stops, same cause), 34/43 (stops, same cause), no violations |
| test:assign (fresh seed) | 83/85 (stops, same cause) |
| test:a11y alone (fresh seed, default build), with the 7a pages added to it | no violations |
| Verification only (not CI): test:qbank-attacks and test:qbank each on a fresh seed with CS201 switched to points mode after seeding, to exercise quiz starts, timers and deadlines with the 7a change | 87/87, 69/69 |
| Manual browser check (24CS1012, 1.25×, against 24CS1011 without extra time) | quizzes of 30, 15 and 10 minutes show 38, 19 and 13 minutes; a started 30-minute quiz's timer reads 37:59; no note, reason or multiplier in the page |

Not run: PostgreSQL (`test:db` on PGlite only), an upgrade of a seeded 0014 database, GitHub Actions (the new CI steps are untested there).

## Pre-QA hardening of 4.7–5.2 (2026-12-03, Windows 11, Node 22, Edge, branch `p3-dev1`)

Dev 1's regression run of the second batch (4.7 completion and access, 4.8 groups, 4.9 marking, 4.10 resources and overrides, 5.0 live classes, 5.1 whiteboard, 5.2 doubt chat) before QA batch 2, after merging `p3-integration` `6f16f32` (4.6 gradebook, the 4.5 round-3 QA branches, `hotfix/qbank-save`). Every suite ran on fresh seeds in CI's groups; to tell whose a failure is, the same suites ran on `p3-integration` `6f16f32` itself (exported with `git archive`, own `npm ci` and build).

| Check | `p3-dev1` (code at `1522fa7`) | `p3-integration` `6f16f32` |
|---|---|---|
| lint, `typecheck`, production build | pass | build passes (lint/typecheck not re-run) |
| test:unit | 237/238 | 116/117 |
| test:db (fresh throwaway PGlite / PostgreSQL 18.6; PostgreSQL on `5032e59`, no database change since) | 117/117 / 117/117 | not run |
| test:e2e / stability / security / institution / attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 64/66, stops | 64/66, stops |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order, as in CI) | 74/79 (stops), 34/43 (stops), no violations | 74/79 (stops), 34/43 (stops), no violations |
| test:assign (fresh seed) | 83/85 (stops) | 83/85 (stops) |
| test:a11y alone (fresh seed) | no violations | not run |
| axe scan of the 4.7–5.2 pages (ad hoc, same rules and threshold as test:a11y): 48 staff and 13 student pages × light and dark, 122 page views | no violations (3 found and fixed, below) | — |

**Every failure on `p3-dev1` also happens on `p3-integration`, check for check** (the failing check names are identical; only build ids in the messages differ), so none is caused by 4.7–5.2:
- `test:unit`: the round-3 check "no invisible (default-ignorable) character survives in a stored or archive name" (`report️.pdf` keeps U+FE0F), open finding T1-assign-18 (4.5, `src/lib/uploads.ts`/`filenames.ts`, identical on both branches).
- `test:qbank`, `test:qbank-attacks`, `test:assign-attacks`, `test:assign`: CS201 is seeded in weighted mode since 4.6, and a crafted `createQuiz`/`createAssignment` in CS201 without a gradebook category is refused ("This course uses weighted categories: choose a gradebook category."), so the suites' own quizzes and assignments aren't created and each suite stops early. Already recorded as open in "Results, 4.6.0 integration snapshot" below (SPEC-3 criterion 8).

**Fixed in this round (details in CHANGELOG, 4.8.0 and 5.1.0):**
- Course boards made about 230 font requests to `esm.sh` per page, each blocked by the CSP (`font-src 'self' data:`) and logged as an error, although the self-hosted copies were the ones that loaded. Excalidraw 0.18.1 always adds esm.sh as a second source; `lib/whiteboard/fonts.ts` leaves it out when a self-hosted source remains (3 unit tests) and the fonts are now also copied before every build. CSP unchanged. In Edge, staff and student boards: 0 requests to esm.sh, no CSP errors, new text renders in Excalifont from `/excalidraw-assets/` (also the seeded text).
- The axe scan of the 4.7–5.2 pages found three problems, all fixed: a colour-only link on the Groups page (`link-in-text-block`), and on board pages Excalidraw's unnamed menu button (`button-name`) and its zoom button whose name didn't contain the shown percentage (`label-content-name-mismatch`).

Upgrade and PostgreSQL results are in DATABASE.md ("Upgrade and PostgreSQL checks of 0008–0014"): fresh install and upgrade from the seeded 4.6 database to 0014 on PGlite and PostgreSQL 18.6, every pre-existing table identical over all its original columns, and the app starts on both upgraded databases.

Still not covered: no browser suite exercises 4.7–5.2 (QA batch 2 will write them); `test:db` has no checks for the 0008–0014 rules; the existing suites only cover these versions by not regressing; GitHub Actions not run; the live relay and Jitsi paths were not part of this run.

## Results, 4.6.0 integration snapshot (2026-12-03, Windows 11, Node 22, Edge, branch `p3-integration`)

Gradebook (4.6.0, `86d5dba`) merged with the 4.5 round-3 QA branches and `hotfix/qbank-save` (4.4 round 3). This is the snapshot handed to QA, not a fix round.

| Check | Result |
|---|---|
| lint, `typecheck`, production build, fresh migrate + seed | pass |
| test:unit | 116/117: the new round-3 check for invisible characters in file names fails (open finding T1-assign-18) |
| test:qbank (fresh seed) | 64/66, then stops: CS201 is seeded in weighted mode (4.6) and `createQuiz` without a gradebook category is refused, so the suite's quizzes in CS201 are not created |
| test:qbank-attacks (fresh seed) | 74/79, then stops, for the same reason |
| test:qbank, with CS201 set back to points mode after seeding (verification of the hotfix only) | 69/69, check 12 passes |
| test:qbank-attacks then test:a11y, same kind of database, in the CI order | 87/87, no violations (students had 11 unread notifications, so the "9+" badge was scanned) |

Open: SPEC-3 criterion 8 ("existing suites still pass") is not met on the seeded data until the weighted CS201 seed and the required category are reconciled with the suites that create items in CS201. Not run for this snapshot: test:db, test:e2e, test:stability, test:security, test:institution, test:attendance, test:assign, test:assign-attacks, PostgreSQL.

## Results, 4.5.0 QA fix round 2 (2026-11-30, Windows 11, Node 22, Edge, branch `p3-integration`)

| Check | Result |
|---|---|
| lint, `typecheck`, production build | pass |
| test:unit | 101/101 |
| test:db (fresh throwaway PGlite) | 117/117 |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 68/69: check 12 fails (open 4.4 round-3 finding T1-qbank-15, not part of this round) |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order, as in CI) | 84/87 (the three open 4.4 round-3 checks), 124/124, no violations |
| test:assign (fresh seed) | 90/90 |

Before the fixes, on `5a02f4f` (the merged round-2 QA branches) with fresh seeds: `test:unit` 93/97 (a cut splits a surrogate pair; Indic vowel signs replaced in ZIP names; a stored name over 120 characters loses its extension; a Hindi file name stored as `_ _.pdf`), `test:assign-attacks` 121/124 (the two long-name checks; the refused 1-file replacement drops the attached file), `test:assign` 87/90 (styled-letter title: "Download all" answers 500; Hindi title unreadable in the ZIP name; long file name loses its extension). The 3 `test:qbank-attacks` failures also fail there; they belong to the open 4.4 round-3 findings. Four unit checks were added by dev 2 this round (Unicode names still lose separators, markup and format characters; long stored names cut at a character boundary; whole-character cuts in archive names and numbered duplicates; the `Content-Disposition` builder). The unit test's allowed-character pattern for archive names now includes combining marks (`\p{M}`), as T1-assign-15 asked.

Not run for this round: PostgreSQL 18 (PGlite only), upgrade from an older database (no database change this round), GitHub Actions.

## Results, 4.5.0 QA fix round 1 (2026-11-30, Windows 11, Node 22, Edge, branch `p3-integration`)

| Check | Result |
|---|---|
| lint, `typecheck`, production build | pass |
| test:unit | 93/93 |
| test:db (fresh throwaway PGlite) | 117/117 |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 68/69: check 12 fails (open 4.4 round-3 finding T1-qbank-15, not part of this round) |
| test:qbank-attacks / test:assign-attacks / test:a11y (fresh seed, in that order, as in CI) | 84/87 (the three open 4.4 round-3 checks), 121/121, no violations |
| test:assign (fresh seed) | 87/87 |

Before the fixes, on `8e0d4bb` (the merged QA branches) with fresh seeds: `test:unit` 90/91 (long ZIP name loses its extension), `test:assign-attacks` 115/119 (long name, trailing dot, feedback upload over the request limit shows the error page, 1-file replace locked), `test:a11y` after the attack suites 2 blocking rules (badge "9+" not in the button's name; dark badge 2.12:1), `test:assign` after `test:assign-attacks` 85/87 (the long name, plus Lab 4's queue changed by the attack suite, hence its own fresh database in CI). The 3 `test:qbank-attacks` failures and `test:qbank` check 12 also fail there; they belong to the open 4.4 round-3 findings. Two checks were added to `test:assign-attacks` this round (the inline feedback size alert; the 1-file replacement really holds only the new file).

Not run for this round: PostgreSQL 18 (PGlite only), upgrade from an older database (no database change this round), GitHub Actions.

### Live classes without a Jitsi server (5.0)

The attendance flow can be exercised end to end with fake Jitsi events:

```bash
# Start the server with TEST Jitsi settings (any values; nothing contacts meet.example.edu)
JITSI_DOMAIN=meet.example.edu JITSI_APP_ID=eduwave-test \
JITSI_APP_SECRET=local-test-app-secret-0123456789abcdef \
JITSI_EVENTS_SECRET=local-test-events-secret-0123456789abcdef \
EDUWAVE_ENV=local npm start -- -p 3100
# The room is shown on the live class's history page (Course → Live classes → the class)
BASE_URL=http://localhost:3100 JITSI_EVENTS_SECRET=local-test-events-secret-0123456789abcdef \
  npm run live:fake-events -- --room <room> --start <class start ISO> \
  --join <student user id>@0-45 --join <other id>@5-20 --breakout --join <other id>@20-30 --destroy 62 --duplicate --shuffle
```

Each event prints its HTTP status and whether it was recorded or recognised as a duplicate. The join route's redirect (`/live/<id>/join`) carries the token in `?jwt=`; decode it with any JWT tool and check it against `JITSI_APP_SECRET`. No browser suite covers this yet.

### Whiteboard collaboration with a local relay (5.1)

```bash
# The relay's address goes into the CSP at build time: set it before building.
export WHITEBOARD_RELAY_URL=http://localhost:3010 WHITEBOARD_RELAY_SECRET=local-test-relay-secret-0123456789abcdef
npm run build
RELAY_ALLOWED_ORIGINS=http://localhost:3100 npm run relay &      # prints "listening on 127.0.0.1:3010"
EDUWAVE_ENV=local npm start -- -p 3100
```

Sign in as `meera.iyer@eduwave.edu` and as a CS201 student (two browser profiles), open Whiteboards → Course boards → "Class whiteboard: hashing" (collaborative) in both: each shows "Live: 2 people", and a shape drawn by one appears in the other. "Lecture board: binary search trees" is view only for students. Without the two settings, the boards save as before and show no live status. A browser suite for this (SPEC-9 criterion 7) is still to be written.

## Results, 4.4.0 QA fix round 3: failed saves in the quiz runner (2026-11-30, Windows 11, Node 22, Edge, branch `hotfix/qbank-save`)

| Check | Result |
|---|---|
| lint, `typecheck`, production build | pass |
| test:unit | 75/75 |
| test:e2e / test:stability / test:security (one fresh seed, in that order) | 42/42, 15/15, 10/10 |
| test:qbank (same database, after the suites above) | 69/69 |
| test:qbank-attacks (fresh seed) | 87/87 |
| test:a11y (same database, right after test:qbank-attacks, as in CI) | no violations |

The round-3 regression checks (`test:qbank` check 12; the three `test:qbank-attacks` checks on delayed or failed saves) failed on `47e7fde` (QA report) and pass with the fix. Manual probes also covered what the suites don't: with saves still failing at Submit, the confirm lists each question and the value that will be graded; Cancel retries and keyboard focus stays on Submit; going back online saves the answer on the next 8 s retry and the count goes to "1 of 2 answered"; while offline for 20 s (retried every 8 s) the alert text, the status line and the answered count did not change once after the first failure; the note under the question is in the inputs' `aria-describedby`; the first probe of this fix (not repeated) showed that when the timer runs out with a failed save, the attempt is submitted without a prompt.

`test:a11y` used to fail when run right after `test:qbank-attacks` (the CI order): the round-3 quizzes give 24CS1001 11 unread notifications, and the bell's badge showed "9+" while its name said "11 unread" (`label-content-name-mismatch`), with a badge that failed `color-contrast` in dark mode. Fixed in the bell (name "Notifications, 9+ unread", exact count in the panel header, `--danger-foreground` token); the probe confirmed the new name for that student. Not run: test:db, test:institution, test:attendance, PostgreSQL.

## Results, 4.4.0 QA fix round 2 (2026-11-29, Windows 11, Node 22, Edge, branch `p3-integration`)

| Check | Result |
|---|---|
| lint, `typecheck`, production build | pass |
| test:unit | 65/65 |
| test:db (fresh throwaway PGlite) | 74/74 |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 68/68 |
| test:qbank-attacks / test:a11y (fresh seed) | 84/84, no violations |

The three round-2 regression checks (`test:qbank` check 11; `test:qbank-attacks` "numerical: a refused number…", "numerical: a refused edit…" and "builder: a correct value typed as \"1,024\"…") were first run against the unfixed `41f776b` code on fresh seeds and failed there (67/68 and 81/84), then passed with the fix.

Not run for this round: PostgreSQL 18 (PGlite only), upgrade from an older database (no database change this round), GitHub Actions.

## Results, 4.4.0 QA fix round 1 (2026-11-29, Windows 11, Node 22, Edge, branch `p3-integration`)

| Check | Result |
|---|---|
| lint, `typecheck`, production build | pass |
| test:unit | 65/65 |
| test:db (fresh throwaway PGlite) | 74/74 |
| test:e2e / test:stability / test:security / test:institution / test:attendance (one fresh seed, in that order) | 42/42, 15/15, 10/10, 21/21, 12/12 |
| test:qbank (same database, after the suites above) | 66/66; re-run on a fresh seed after adding the shared-bank count check: 67/67 |
| test:qbank-attacks / test:a11y (fresh seed) | 81/81, no violations |

Not run for this round: PostgreSQL 18 (PGlite only), upgrade from an older database (the fixes edit the unreleased `0005` migration, so a database that already applied an earlier draft of 0005 must be recreated), GitHub Actions.

## Results, 4.0.1 (2026-11-27, Windows 11, Node 22, Edge, plus GitHub Actions on Ubuntu with Chrome)

| Check | Result |
|---|---|
| Clean state: `npm ci`, lint, `typecheck` (typegen + tsc), build, `npm audit --omit=dev` | pass, no warnings, 0 vulnerabilities |
| test:db: fresh PGlite / PostgreSQL 18 upgrade (0001 → 0002) / fresh PostgreSQL 18 | 22/22 on each; migrating twice is a no-op |
| test:e2e / test:stability / test:security / test:a11y (fresh sample data) | 42/42, 15/15, 10/10, no violations |
| Production start refused: no config / sample accounts / http APP_URL / partial SMTP | refused with the specific reason each time |
| Production start, clean PostgreSQL + https APP_URL | started |
| PostgreSQL backup → restore into an empty database | identical counts; all 9 triggers and the migration history preserved |
| GitHub Actions | see the latest run on the repository's Actions tab (recorded in the release notes) |

### Previous results, 4.0.0

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, production build | pass (no warnings) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| test:db on upgraded PGlite (old data + new migration) | 19/19 |
| test:db on upgraded PostgreSQL 18 | 19/19 (genuinely concurrent) |
| test:e2e / test:stability / test:security | 42/42, 15/15, 10/10 |
| test:a11y | no violations (light and dark) |
| Mobile overflow at 390 px (landing, login, dashboards, course page) | none |
| Production start: no DB / sample accounts / clean PostgreSQL | refused / refused / started with HSTS |
| Seed in production mode | refused |
| Backup and restore: PGlite; PostgreSQL (`pg_dump` → `pg_restore`) | counts identical; triggers preserved |

## Not covered by automated tests

- **Browsers:** Firefox and Safari. Only Chromium-based Edge is tested.
- **AI:** AI features against a real model. The AI tutor is off by default.
- **Doubt chat (5.2):** no browser suite yet (SPEC-10 criteria 1 to 16: privacy against crafted Server Action calls, attachment URLs and the RSC payload for other students, other courses' staff, department managers and admins; batching of notifications; polling and the `role="log"` announcement; phone width with the on-screen keyboard), and no `test:db` checks for the 0014 rules (Dev 1 checked them with a one-off script on seeded data). The pure rules and the image metadata removal are unit-tested.
- **Whiteboards (5.1):** collaboration in real browsers (SPEC-9 criterion 7: two browser contexts against a running relay, a view-only student unable to draw or save, an invalid or expired token refused). The relay and its tokens are unit-tested in-process; Dev 1 ran one browser smoke check by hand. Relay load is not tested.
- **Jitsi (5.0):** a real Jitsi server (tokens accepted by Prosody, moderator rights, lobby, real event_sync webhooks). Only fake events and independently verified tokens are tested.
- **Load:** performance at large scale. Thousands of users have not been load-tested.
- **Screen readers:** manual NVDA or VoiceOver runs. Automated checks catch only part of accessibility problems.
- **Docker:** the image and the CI workflow itself. Both run only on GitHub; locally the same commands were run individually.
