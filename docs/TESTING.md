# Testing

All tests use free tools: Playwright driving an installed browser (Edge by default; `BROWSER_CHANNEL=chrome` for Chrome), axe-core, and a built-in fake SMTP server (`tests/smtp-catcher.mjs`). CI runs everything on each push (`.github/workflows/ci.yml`).

## Suites

| Command | What it proves | Checks |
|---|---|---|
| `npm run lint`, `npm run typecheck`, `npm run build` | Static correctness; the production build compiles | n/a |
| `npm run test:unit` | Pure logic: grade bands and rounding, totals, submission windows, quiz timing and grace, shuffling, upload validation (PDF, OOXML, WebP, text), download disposition, CSV formula escaping and filenames, course-staff capabilities, attendance arithmetic (policy passed in, never assumed); question types (answer checking per type, all-or-nothing multiple answer, short-answer normalisation, numerical tolerance), attempt scoring, grading methods, question validation, random-slot picks, reading typed numbers (commas only as digit grouping: `1,024` is 1024, `1,5` is refused) (`tests/unit/questions.test.ts`); design tokens: WCAG contrast of every colour pairing in both themes, colour-vision distances, course-colour remapping, `globals.css` matches `src/lib/tokens.json`, avatar ramp, a pattern per course (`tests/unit/tokens.test.ts`); ZIP writer (CRC-32, read-back), safe archive names and path traversal, multi-file upload limits (`tests/unit/submissions.test.ts`); dashboard logic: Up next ranking, Coming up grouping and de-duplication, Continue's next item (`tests/unit/design.test.ts`) | 91 |
| `npm run test:db` | Database-enforced integrity (cross-course and cross-quiz references, value ranges, grade limits, frozen answers and questions, completion-tick validity, append-only history, RESTRICT deletes, attendance enrolment check, history and one-open-request rule; question bank: answer kind matches the question type, attempt numbers within the maximum and never renumbered, RESTRICT refusals recognised by the app, correlated counts bound to the outer row) plus **real concurrency** between answer saving and finalisation | 74 |
| `npm run test:e2e` | Full course lifecycle for all three roles, plus core security (headers, redirects, cross-user access, grading limits, deactivation, lockout) | 42 |
| `npm run test:stability` | Data safety: graded work can't be deleted, edit rules, the quiz timer auto-submits, abandoned attempts are closed, email delivery, malformed URLs | 15 |
| `npm run test:security` | Replays the audit's attacks, including **crafted Server Action calls**: mass assignment, information leaks, privilege escalation, hidden-course leaks, fake Office files, inline student PDFs, temp-password misuse, session rotation, log hygiene, spoofed `X-Forwarded-For` | 10 |
| `npm run test:institution` | Phase 2: admin builds department → programme → session/term → batch → section, places students, links a course and enrols its sections; adds a TA; the primary instructor can't be removed; department admin manages their own department; coordinator adds and removes staff; **crafted Server Action calls** by a TA, a department admin (other department), a non-coordinator instructor, and an instructor or student (admin actions) are refused | 21 |
| `npm run test:attendance` | Phase 3: no minimum assumed by default; seeded percentages; a section-limited sheet lists only that section; saving; a configured minimum flags students; the student's view and correction request; approval and notification; CSV export; **crafted Server Action calls** by a student (marking) and a TA (deciding a correction) are refused | 12 |
| `npm run test:qbank` | Phase 3 (4.4): question bank (categories with question counts, every question type, tags and filters, department sharing and copying), typed quiz builder with random-question slots, opening times, multiple attempts and grading methods (also changed after students started), answer-key reveal only after the deadline (waits ~4 minutes), gradebook and CSV, a typed number the quiz runner refuses (`2,5`) is never silently dropped on Finish, an answer whose save failed (a dropped request) is not silently graded as the older saved answer on Finish; **crafted Server Action calls** by a TA, a student and another department's instructor are refused | 69 |
| `npm run test:qbank-attacks` | Adversarial 4.4 checks on an **untouched seed**: every new or changed action replayed by a student, the TA, an instructor and an HOD of another department and a signed-out visitor, judged by effect; answer-key leaks in page source and RSC payload; server-side grading edges (numerical input such as `1,024`); a numerical answer the runner refuses (`3,5`, or `3,75` after a saved `3.5`) stops Submit with a message instead of being dropped or replaced by the old value; the builder's "Correct value" reads `1,024` as 1024, like the student's box; parallel attempt starts and double submits; editing a started quiz's details | 84 |
| `npm run test:a11y` | axe-core WCAG 2.0/2.1/2.2 A/AA scan of about 30 pages × 3 roles × light and dark theme, including the Attendance tab, the attendance sheet, the question bank and the quiz builder, plus the student dashboard, course, assignment, quiz, grades and calendar at 360 px; then `tests/a11y-extra.mjs`: no horizontal scroll at 320 px with WCAG 1.4.12 text spacing and a Hindi pseudo-locale, no clipped focus rings, focus not hidden at 683 × 384 and 320 × 256, no looping or long animations under reduced motion (known pre-existing findings go in `tests/a11y-baseline.json`, empty today; `A11Y_EXTRA=0` skips these) | 0 violations, 0 findings |
| `npm run lint:design` | Design-system guard (`scripts/check-on-colour.mjs`): no `text-white` on fills, no inline course colours, square course chips, semantic radius only, no text under 12.5 px, no negative tracking, no alpha status fills | n/a |
| `npm run test:perf` | Not a gate: LCP, CLS, transfer and font bytes on a throttled phone profile (4 Mbps, 114 ms RTT, 4x CPU), median of 3 cold loads; compare before and after visual changes | n/a |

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
npm run test:qbank-attacks && npm run test:a11y
```

The suites up to `test:qbank` run in that order against one database. Each creates its own users and courses with unique names, so they can be re-run. `test:qbank-attacks` expects the untouched seed (`test:qbank` adds to the CS201 bank), so CI restarts the server on a fresh database before it.

## Results, 4.6.0 redesign phases 1b and 2 (2026-11-29, Windows 11, Node 22, Edge, branch `p3-design`, developer run, not QA)

After merging `p3-integration` (4.5.0 assignments).

| Check | Result |
|---|---|
| lint, `lint:design`, `typecheck`, production build (`.next` deleted first; new tokens and classes found in the built CSS) | pass |
| test:unit | 91/91 (incl. 7 new design checks and 2 new token checks) |
| test:a11y (fresh seed): axe WCAG 2.2 AA, light/dark, 1366 px + 360 px; extra checks | 0 violations; 0 failing, 2 advisory (sign-in "Show password" at 683 x 384 and 320 x 256) |
| test:e2e (fresh seed, after test:a11y) | 42/42 (progress step updated, see `CHANGELOG.md`) |

Not run for this round: test:db (no database change), test:stability, test:security, test:institution, test:attendance, test:qbank, test:qbank-attacks, test:perf, GitHub Actions, PostgreSQL. The manual keyboard, NVDA, TalkBack, Edge Contrast-theme, zoom and Android font-scale passes are still to do.

## Results, 4.6.0 redesign phases 0-1a (2026-11-29, Windows 11, Node 22, Edge, branch `p3-design`, developer run, not QA; first recorded as 4.5.0)

| Check | Result |
|---|---|
| lint, `lint:design`, `typecheck`, production build (`.next` deleted first; new tokens found in the built CSS) | pass |
| test:unit | 75/75 (65 + 10 token tests) |
| test:a11y (fresh seed): axe WCAG 2.2 AA, light/dark, 1366 px + 360 px; extra checks | 0 violations; 0 findings |
| test:e2e (fresh seed) | 42/42 |
| test:qbank (fresh seed, quiz result page changed) | 68/68 |
| **Baseline, UI before the redesign** (`47e7fde` source with the new test files, fresh seed): test:a11y | axe: 1 blocking rule (`target-size`, calendar chips); extra checks: 171 failures (26 reflow, 85 focus-clip, 60 reduced-motion), 4 advisory |

Not run for this round: test:db (no database change), test:stability, test:security, test:institution, test:attendance, test:qbank-attacks, GitHub Actions, PostgreSQL. Not automated and not yet done: the manual keyboard, NVDA, TalkBack, Edge Contrast-theme and Android font-scale passes.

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
