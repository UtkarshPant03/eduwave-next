# Testing

All tests use free tools: Playwright driving an installed browser (Edge by default; `BROWSER_CHANNEL=chrome` for Chrome), axe-core, and a built-in fake SMTP server (`tests/smtp-catcher.mjs`). CI runs everything on each push (`.github/workflows/ci.yml`).

## Suites

| Command | What it proves | Checks |
|---|---|---|
| `npm run lint`, `npm run typecheck`, `npm run build` | Static correctness; the production build compiles | n/a |
| `npm run test:unit` | Pure logic: grade bands and rounding, totals, submission windows, quiz timing and grace, shuffling, upload validation (PDF, OOXML, WebP, text), download disposition, CSV formula escaping and filenames, course-staff capabilities, attendance arithmetic (policy passed in, never assumed); question types (answer checking per type, all-or-nothing multiple answer, short-answer normalisation, numerical tolerance), attempt scoring, grading methods, question validation, random-slot picks, reading typed numbers (commas only as digit grouping: `1,024` is 1024, `1,5` is refused) (`tests/unit/questions.test.ts`); ZIP writer (CRC-32, read-back, structure), safe archive names and path traversal, long names cut in the stem so the extension survives, duplicate numbering within 100 characters, cuts on character boundaries (no half surrogate pairs, Indic vowel signs kept), stored upload names that keep non-Latin letters and their extension, a `Content-Disposition` builder that never throws, multi-file upload limits, the manifest CSV (`tests/unit/submissions.test.ts`, `tests/unit/logic.test.ts`); gradebook: the default path equals the pre-4.6 calculation on 2,000 random gradebooks, weighted totals and re-normalisation, scales as data and their validation, course-total overrides (`tests/unit/gradebook.test.ts`); invisible (default-ignorable) characters never survive in stored or archive names; a named empty file is refused while the blank entry of an unused input is ignored | 136 |
| `npm run test:db` | Database-enforced integrity (cross-course and cross-quiz references, value ranges, grade limits, frozen answers and questions, completion-tick validity, append-only history, RESTRICT deletes, attendance enrolment check, history and one-open-request rule; question bank: answer kind matches the question type, attempt numbers within the maximum and never renumbered, RESTRICT refusals recognised by the app, correlated counts bound to the outer row; assignments (0006): consecutive append-only versions, maximum files, same-course own-student files, RESTRICT deletes, feedback file course, graded = no new version; gradebook (0007): scale and category rules, same-course categories and override targets, enrolled students only, one override per target, item overrides within the assignment maximum **and the quiz's possible points**, a quiz's questions or slots can't be changed to be worth less than an override (checked at commit), append-only override history; 0016: the calculated value at each override change, NULL without it, append-only) plus **real concurrency** between answer saving and finalisation | 202 |
| `npm run test:e2e` | Full course lifecycle for all three roles, plus core security (headers, redirects, cross-user access, grading limits, deactivation, lockout) | 42 |
| `npm run test:stability` | Data safety: graded work can't be deleted, edit rules, the quiz timer auto-submits, abandoned attempts are closed, email delivery, malformed URLs | 15 |
| `npm run test:security` | Replays the audit's attacks, including **crafted Server Action calls**: mass assignment, information leaks, privilege escalation, hidden-course leaks, fake Office files, inline student PDFs, temp-password misuse, session rotation, log hygiene, spoofed `X-Forwarded-For` | 10 |
| `npm run test:institution` | Phase 2: admin builds department → programme → session/term → batch → section, places students, links a course and enrols its sections; adds a TA; the primary instructor can't be removed; department admin manages their own department; coordinator adds and removes staff; **crafted Server Action calls** by a TA, a department admin (other department), a non-coordinator instructor, and an instructor or student (admin actions) are refused | 21 |
| `npm run test:attendance` | Phase 3: no minimum assumed by default; seeded percentages; a section-limited sheet lists only that section; saving; a configured minimum flags students; the student's view and correction request; approval and notification; CSV export; **crafted Server Action calls** by a student (marking) and a TA (deciding a correction) are refused | 12 |
| `npm run test:qbank` | Phase 3 (4.4): question bank (categories with question counts, every question type, tags and filters, department sharing and copying), typed quiz builder with random-question slots, opening times, multiple attempts and grading methods (also changed after students started), answer-key reveal only after the deadline (waits ~4 minutes), gradebook and CSV, a typed number the quiz runner refuses (`2,5`) is never silently dropped on Finish, an answer whose save failed (a dropped request) is not silently graded as the older saved answer on Finish; **crafted Server Action calls** by a TA, a student and another department's instructor are refused | 69 |
| `npm run test:qbank-attacks` | Adversarial 4.4 checks on an **untouched seed**: every new or changed action replayed by a student, the TA, an instructor and an HOD of another department and a signed-out visitor, judged by effect; answer-key leaks in page source and RSC payload; server-side grading edges (numerical input such as `1,024`); a numerical answer the runner refuses (`3,5`, or `3,75` after a saved `3.5`) stops Submit with a message instead of being dropped or replaced by the old value; the builder's "Correct value" reads `1,024` as 1024, like the student's box; a numerical or choice answer whose save failed or is still on its way is never submitted silently, and the Submit confirm names the value really graded (saves delayed or failed in the browser); parallel attempt starts and double submits; editing a started quiz's details | 87 |
| `npm run test:assign-attacks` | Adversarial 4.5 checks (after `test:qbank-attacks`, needs the seeded Lab 2/Lab 4): crafted submit/feedback/download calls by students, the TA, other courses' staff and signed-out visitors; cross-course and other students' file ids as `keep`; parallel feedback uploads against the cap of 10; ZIP contents (CRCs, safe names, long names keep their extension and never end in a dot or space); oversized feedback uploads get an inline message, not the error page; a 1-file assignment's file is replaced by picking a new one, and a replacement refused as too big keeps the attached file; a file name over 120 characters keeps its extension in the download and the ZIP; named empty files in uploads are refused, never skipped (round 3). Crafted creates in CS201 send the gradebook category the builder pre-selects (CS201 is weighted from 4.6), so each refusal is for the reason under test | 127 |
| `npm run test:a11y` | axe-core WCAG 2.1 A/AA scan of about 30 pages × 3 roles × light and dark theme, including the Attendance tab, the attendance sheet, the question bank, the quiz builder, the assignment grading view (history and feedback files open) and the student's multi-file assignment pages. In CI it runs after the attack suites, so students have 10+ unread notifications (the "9+" badge) | 0 violations |
| `npm run test:assign` | Phase 3 (4.5) acceptance on an **untouched seed**: every SPEC-2 criterion from the student, instructor, TA, another course's instructor, admin and signed-out viewpoints: maximum files setting, several files with browser and server limits, versions with times, late flags and Keep ticks, feedback files, "Download all (ZIP)" read back byte-exact and by the system unzip tool, also for a title in styled (non-BMP) letters and a Hindi title, and for a file name over 120 characters; grades, queue and gradebook unchanged | 92 |
| `npm run test:gradebook` | Phase 3 (4.6) acceptance on an **untouched seed** (it changes grades; give it its own fresh database): every SPEC-3 criterion from the student, instructor, TA, another course's instructor and administrator point of view. Weighted totals recomputed independently from the table, categories and weights validation, grade scale as data (editor and server rules, letters and GPA follow it), item and course-total overrides with append-only history and removal, release (grade, feedback, feedback file, quiz score and answer key, notifications never reach the student before release), CSV, crafted Server Action calls, hostile text, audit log; quiz overrides complete (no PGlite lock-up) and a quiz can't be edited below an override; confirmations after saving items and removing overrides; the active overrides list shows the calculated value; deleting an item with an override is refused with a message that names the override; the history keeps the calculated value of a first override and of a removal | 142 |
| `npm run test:gradebook-attacks` | Adversarial 4.6 checks on an **untouched seed** (own fresh database): every gradebook action replayed by a student, the TA, other courses' staff and signed-out visitors; unreleased grades, feedback, feedback-file notifications and overrides never reach the student (page source, RSC payload, CSV, notifications, API, the account page's Recent activity); quiz overrides complete and the app keeps serving; blank and malformed values; parallel overrides; weighted-mode races; round 2: non-UUID item ids refused with a message, random-question quiz maximum, parallel quiz overrides, deleting a never-attempted quiz whose override was removed gets a true refusal; round 3: near-UUID item ids, upper-case UUIDs, deleting an unsubmitted overridden assignment, crafted `deleteActivity` kinds (`toString`, `__proto__`, `constructor`) and ids refused cleanly | 159 |

## Running locally

```bash
# Database tests: use a THROWAWAY database (they insert fixtures)
PGLITE_DIR=./.pglite-test npm run db:migrate && PGLITE_DIR=./.pglite-test npm run test:db
# or against PostgreSQL:  DATABASE_URL=postgres://… npm run test:db

# Browser suites: fresh sample data + a production build in "local" mode
rm -rf .pglite && npm run db:migrate && npm run db:seed
npm run build
EDUWAVE_ENV=local SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER=test SMTP_PASS=test npm start -- -p 3100
npm run test:e2e && npm run test:stability && npm run test:security && npm run test:institution && npm run test:attendance && npm run test:qbank   # second terminal
# then restart the server on a freshly migrated and seeded database:
npm run test:qbank-attacks && npm run test:assign-attacks && npm run test:a11y
# then once more on a fresh database each:
npm run test:assign
npm run test:gradebook
npm run test:gradebook-attacks
```

The suites up to `test:qbank` run in that order against one database. Each creates its own users and courses with unique names, so they can be re-run. `test:qbank-attacks` expects the untouched seed (`test:qbank` adds to the CS201 bank), so CI restarts the server on a fresh database before it. `test:assign` checks the seeded Lab 4 grading queue and Lab 2 grades, which `test:assign-attacks` changes, so CI gives it its own fresh database too. `test:gradebook` and `test:gradebook-attacks` change grades, releases and overrides and need the seeded CS201 sample categories, override and unreleased Lab 4, so each gets its own fresh database as well. CS201 uses weighted categories from 4.6: a new assignment or quiz there needs a gradebook category (the builder pre-selects the first one), so suites that create items in CS201 by crafted calls send that category.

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
- **Whiteboards:** real-time multi-user collaboration.
- **Load:** performance at large scale. Thousands of users have not been load-tested.
- **Screen readers:** manual NVDA or VoiceOver runs. Automated checks catch only part of accessibility problems.
- **Docker:** the image and the CI workflow itself. Both run only on GitHub; locally the same commands were run individually.
