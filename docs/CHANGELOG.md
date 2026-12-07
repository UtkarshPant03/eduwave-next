# Changelog

## 4.7.0 (unreleased): Redesign "Bright Notebook"

### Redesign: "Bright Notebook", phases 4 and 5 and design QA round B fixes (2026-12-07, branch `p3-design`, not yet in QA)

Visual redesign only: **no database migration**, no new Server Action or API route, and no change to permissions or to what a user may see or do. Two read-only additions: each grading-queue row now also carries its assignment's release state and course colour (staff only, for "Needs attention"), and the redesign's own feedback queries (`latestFeedback`, `recentFeedback`) now return **released grades only** (they predate the 4.6 release rule and would otherwise have shown an unreleased grade on the student dashboard and Grades page). Two new static, data-free public pages: `/accessibility` and `/pseudo-locale`. Quiz extra time and profile photos are not part of this (Dev 1).

**Merged first:** `p3-integration` (gradebook 4.6, assignments QA rounds 2-3, the quiz runner's per-question save tracking) and Tester 3's `qa/t3-design-B` (`test:design`, new unit tests). The quiz runner keeps integration's saving rules inside the redesigned layout: a failed save is an always-mounted alert with **Try again**, a note under the question, and a "!" on its segment; Finish/Submit read "Checking answers…" while saves settle. The bell's name uses the badge's own text ("Notifications, 9+ unread"). Release states ("Not released", locked submissions, per-course scales, weighted totals) appear in the redesigned quiz, assignment, grades and course pages.

**Sign-in and landing (DESIGN_PLAN.md §5.7)**
- Sign-in: split layout. The paper panel (darker than the form in dark mode) holds the **university's logo** beside eduWave (owner decision §11, files in `public/brand/` from `p3-team/design/brand/`, unaltered: `geu-logo.svg` in the light theme and the approved white-wordmark `geu-logo-dark.svg` in the dark theme, picked by the theme CSS; `<img>` with width and height, 160 px wide, alt "Graphic Era (Deemed to be University), Dehradun"), the headline in display type, three benefit lines and a **real, theme-matched dashboard screenshot** (seed data, 1120 x 700 WebP, about 49 KB light and 48 KB dark, lazy, never fetched on phones or under Save-Data). The form: H1 "Sign in", 48 px fields, a visible **Show** / **Hide** password button, a full-width 48 px button, the reset advice, an **Accessibility statement** link and "No CAPTCHA". Phones get the logos and the form, no screenshot.
- Landing: the university logo beside eduWave in the header (every width), a hero with "Sign in" and "See what's inside" plus the screenshot, the twelve feature paragraphs regrouped as **Learn**, **Submit and test** and **Track progress** (four short items each), and a footer with the accessibility statement.
- New `/accessibility`: the WCAG 2.2 AA aim (no formal audit claimed), how it is checked, known limits, and how to get help.

**Instructor (§5.8)**
- Dashboard: greeting H1 with a one-line summary ("2 courses · 7 submissions to grade · next class tomorrow"); **Needs attention** first, with ungraded submissions grouped by assignment, oldest first ("7 submitted · oldest yesterday · grades not released") and **Grade the oldest first**; My courses; **Coming up** for 14 days (live classes, quiz openings, deadlines) with "Open calendar"; the task list; departments an HOD manages at the bottom. The four stat tiles are gone.
- Course page: the hero's progress card becomes a **Teaching snapshot** (enrolled, to grade, next class, visible or hidden, "Change in Settings" for course managers). The "N enrolled" line moved into it.
- Gradebook: scrolls in its own focusable frame with a sticky header row and first column (name, ID in mono), titles on two lines with the full title in `title`, tabular numbers, left-aligned headers, the whole row (sticky cell included) tinted on hover, overrides in words.

**Catalogue:** covers match the course cards (tinted header with code chip, credits and pattern, no fixed height, no clipping); "N enrolled" in words.

**Preferences and robustness (§7 Phase 5, adapted to §11)**
- **Colour intensity:** Vibrant (default for every role) or Calm, under Profile & security > **Display**. Stored in the `eduwave_intensity` cookie and rendered by the signed-in layouts on the server (`PrefScope`), so there is no flash. Calm: plain course headers with a 4 px top border in the course colour, no patterns, no highlighter.
- **Dashboard panel:** students can show the focus timer and task list on the dashboard again (`eduwave_dash_tools` cookie); they stay on the Tools page either way. "Pin course order" is not built.
- **Save-Data:** the `Save-Data` header (signed-in pages) and `navigator.connection.saveData` (every page) hide screenshots and end all motion at once; information always renders.
- **Pseudo-localisation page** `/pseudo-locale` (not linked, `noindex`): every badge, chip, button and heading style with Hindi placeholder strings; scanned by `test:a11y` and its reflow check. It found that the Devanagari line-height and small-text rules never applied (the type utilities overrode the base layer); they are now unlayered.
- **Empty states are text only** (one sentence, at most one action); `Empty` no longer draws an icon.
- **Press feedback** (first item of §11.1): buttons and button-styled links scale to 0.98 while pressed (`scale`, `--dur-instant`, no layout shift; ended at once under reduced motion and Save-Data). The rest of §11.1 (sidebar collapse, sheet, tab, accordion and toast motion) is not built in this round; menus and dialogs keep their existing 120 ms pop.

**Design QA round B (Tester 3)**
- T3-B-1: the bell's accessible name contains its visible "9+" (from integration f681771, kept in the merge).
- T3-B-2: the assignment file picker's drop zone shows the focus ring (`has-[:focus-visible]`), kept through the merge.
- T3-B-3: the task list's text and date fields use `Input` (3:1 border). Also fixed: the task list's "Add task" icon had shrunk to a dot (the button's `px-4` won over `px-0`).
- T3-B-4: relative times count **calendar days** in the app's zone ("in 2 days" under "Sat, 5 Dec" on Thursday evening, never "tomorrow"); unit-tested for every hour of a week.
- T3-B-5: Geist Mono is no longer preloaded (it only sets code chips and the timer), so it doesn't compete with Geist Sans, which sets the H1 (the LCP element) on a slow phone link. Measured 7 Dec with `tests/perf.mjs` (360 x 800, 4 Mbps, 114 ms RTT, 4x CPU, cold), the pre-redesign build `dc9a5a5` against this branch on fresh seeds, two interleaved passes of 5 runs each (mean of the pass medians): sign-in -9.6%, dashboard -5.2%, course page +1.0%, quiz +7.4%, grades +5.2% LCP; CLS 0; transfer +2 to +5%; the sign-in page now loads 29.5 KB of fonts instead of 52.9 KB. All within the 10% budget on this run, but the machine was shared and the spread between passes was up to 12%, so a longer A/B in the final round should confirm it.
- T3-B-6: the quiz runner's save fix (1718cc1, f681771) is now in `p3-design`.

**Tests:** `tests/unit/design.test.ts` adds relative-time and preference tests; `test:a11y` and its extra checks also scan `/accessibility` and `/pseudo-locale`; `test:design` (Tester 3) runs in CI after `test:a11y`.

### Redesign: "Bright Notebook", phase 3 and design QA round A fixes (2026-11-30, branch `p3-design`, not yet in QA)

Visual redesign only: no database migration, and no change to Server Actions, permissions or the rules for what a student may see or do. One new read-only query (`recentFeedback()`, the latest graded assignments with a comment) feeds the Grades page. Quiz extra time is not part of this (Dev 1, SPEC-7).

**Quiz (DESIGN_PLAN.md §5.3)**
- Taking a quiz: a status bar with the timer chip "Time left 11:42" (plain text, no live region, warning tint from 2 minutes left, no flashing, and the old shrinking countdown bar is gone), "N of M answered" and question segments that double as the navigator. Screen readers hear "5 minutes left" and "2 minutes left" once each through a separate hidden status line.
- Options are native radio buttons and checkboxes inside 56 px cards in a `fieldset` whose legend says "Choose one." or "Select all that apply."; the picked card has a 2 px primary border on the primary tint. The number-key shortcuts (1-6) are removed (WCAG 2.1.4, and they clashed with screen-reader keys); the arrow keys still move between questions when focus is not in an answer.
- The footer shows "Saved · 9:41 pm" (not announced); a failed save is an alert with **Try again**. Previous and "Next question" (or Finish) follow. The Submit confirmation now names the unanswered questions.
- Phones and tablets: the status bar stays at the top and the footer at the bottom while answering; the app bar scrolls away and the tab bar is hidden during an attempt; "Leave quiz (the timer keeps running)" goes back to the course. On short screens nothing sticks.
- Result: "Your score", the score in display type with "points", a course-coloured bar that grows in once, the submitted time, the next step in words and **Review question N** first, then "Review all answers". After the answers are released, question chips ("Q1 · Review", "Q2") and each review card say Correct or Incorrect in words. Explanations are at reading size. Nothing about correctness appears before the release (unchanged rule).
- The locked intro shows "Opens <date>" at heading size with "in 2 days" updated every minute.

**Assignment (§5.4)**
- A status strip comes first at every width: a status pill (Not started, Late window open, Submitted v2, Graded 18 / 20, Closed), due date with relative time, points, late window and files allowed. Graded work shows the feedback next, then the instructions (reading size, 65-character lines, long ones collapsed behind "Show all").
- After submitting, a receipt replaces the old box: "Submitted" with the sun highlighter (the only place it appears; the sweep plays once just after submitting), version, time, file count, a Late pill when late and until when it can be replaced, then the text, files and version history. The form to replace the submission follows.
- The upload area is a 120 px drop zone with a "Choose files" button shape; chosen files are listed with their sizes.

**Grades (§5.5)**
- The subtitle states courses and credits. **Recent feedback** (up to 3 graded assignments with a comment) and the **running GPA** ("Provisional" first, heading size, display size only once 2 courses have graded work, and what it rests on) replace the three number tiles.
- By course: a table on wide screens and cards on phones, with the code chip, credits, points, a bar in the course colour and the grade pill "O (10)". Each course expands to its items: points, "Late window open · until ...", "Submitted, not graded yet" or "Not submitted · counts as 0". Courses without grades name the next graded item. The chart appears only when 2 or more courses have grades. No class average.

**Calendar (§5.6)**
- The phone agenda's day headers stay under the app bar and say "Today" or "Tomorrow"; rows are 56 px with the course code chip. The "Coming up" rail uses code chips and "Tomorrow · 11:00 am".

**Fixes from design QA round A (Tester 3)**
- T3-A-1: the task list's text and date inputs (dashboard tools, instructor dashboard) used the hairline border (1.3:1); they now use the shared `Input` with the 3:1 input border, the add button is a standard primary button, and the user-import file button uses the input border.
- T3-A-5: the phone course tabs are one row of four text segments ("Content", "Discuss", "Attend.", "Grades") from 360 px, two rows of two at 320 px, three per row for staff; every cell is laid out the same way. Accessible names stay the full labels.
- T3-A-7: `Field` now lets a control shrink to its grid cell, and the academic-structure session/term and batch/section forms stack until 2xl, so date inputs no longer spill into the next column or truncate.
- Focus rings at full contrast from the first frame: Tailwind's colour transitions animated `outline-color` from the element's text colour, so a focused primary button or course chip briefly showed a ring of about 1.1:1 (found by the new check below). Every element now has `outline-color: var(--ring)` at rest.
- T3-A-2 and T3-A-3 were already fixed by the phase 2 rewrite (the late-window row became Up next with the badge on its own line; the outline no longer passes a second check icon); re-checked at 320 and 360 px.

**Tests**
- `tests/a11y-extra.mjs` (T3-A-6): two new checks in light **and** dark: **focus-contrast** (every focus indicator, outline or ring-like box-shadow, at least 3:1 against what is next to it) and **field-border** (every visible field's edge at 3:1). `/student/tools` added to the page list.
- `tests/qbank.mjs`: the option locators no longer expect a number before the option text (the number badges went with the shortcuts), and the attempt-2 clock is read from the "Time left" chip instead of the removed `p.text-4xl`.
- `tests/assign.mjs`: two locators used `div.rounded-xl.border`, broken since the phase 1b radius rename; they now use the "Your submission" region and the box whose paragraph reads "Files for the student".
- Results on fresh seeds (port 3205): `test:a11y` 0 axe violations, extra checks 0 failing (2 advisory, unchanged); `test:e2e` 42/42; `test:stability` 15/15; `test:assign` 86/87; `test:qbank` 68/69; `test:qbank-attacks` 84/87; `test:unit` 106/107. Every failure is pre-existing and outside this round: the ZIP long-name case (unit and assign) and three failed-save cases in the quiz runner whose fix is on the unmerged `hotfix/qbank-save` branch (qbank check 12, qbank-attacks numerical/choice save checks).

**Limitations**
- The quiz still confirms submission with the browser's `confirm()` (it lists unanswered questions); a styled confirmation sheet would change how the browser suites drive submission. The assignment submit has no confirmation step and the text answer is not autosaved.
- "Add to calendar" on the locked quiz intro is not built.
- Grades shows recent feedback, not unread feedback (no read flag without a migration), and items instead of categories (none exist until SPEC-3).
- The quiz question is 18 px (the plan says 19 px): a test locates the prompt by its `text-lg` class.
- Performance (T3-A-4) was not re-measured as an interleaved A/B against the pre-redesign build (it needs a second build and server). This build on the throttled phone profile, median of 5: LCP `/student` 824 ms, course 1168 ms, quiz 944 ms, grades 776 ms; CLS 0; transfer 291 / 306 / 288 / 407 KB.
- Not checked by hand: NVDA/TalkBack, Windows Contrast themes, zoom and Android font scaling beyond the automated checks.

### Redesign: "Bright Notebook", phases 1b and 2 (2026-11-29, branch `p3-design`, not yet in QA)

Visual redesign only: no database migration, and no change to Server Actions, permissions or the rules for what a student may see or do. New read-only queries feed the dashboard (below). `DESIGN_SYSTEM.md` describes what is built.

**Student dashboard**
- A greeting row with the date, the term and a factual summary ("One assignment is still open for late submission, and 3 deadlines fall in the next 7 days.").
- **Up next** shows one item with one primary button, ranked: overdue work whose late window is still open, then work due within 48 hours, then a quiz opening within 24 hours, then "Continue where you left off", then the next deadline. When a deadline leads, a second row offers **Continue where you left off** (course, week and the next item).
- **Coming up** is now the only deadline list: the next 7 days grouped by day ("Tomorrow", "Tue, 1 Dec"), with live classes, quiz openings and deadlines, the course code on every row, relative times that always say the direction ("in 16 hours") next to the absolute time, a warning badge only within 72 hours, and without the item already shown in Up next.
- **Recent feedback**: the latest graded assignment with its score and the grader's comment at reading size (the same grade and comment the assignment page already shows the student).
- The latest **announcement**, and **My courses** (below).
- Removed from the dashboard: the four number tiles, the study timer and the task list. The timer and the task list are unchanged on a new **Focus timer and tasks** page (`/student/tools`, in the sidebar under Tools and in the phone More sheet).
- "Continue where you left off" points to the course the student last worked in (ticked an item, submitted, or started a quiz), at the first item they can still act on: a material, a live class until two hours after its start, an assignment while its late window is open, or a quiz before its deadline. Missed work never pins it to an old week.

**Course cards and course page**
- Course cards have a tinted header with the code chip, credits and the course's pattern (a second, non-colour identity cue: wave, dots, zigzag, diagonal, circles, grid, chevron, plus), an honest progress label ("3 of 11 activities done", "Not started") under a bar in the course colour, and a separate "Continue · Week 4" or "Start · Week 1" link.
- The course hero uses the course tint and pattern, the title as a 2 rem H1, then staff and term. Students get a progress card ("3 of 11 activities done", the percentage as small text) with one primary **Continue · Week N** button. Continue opens the Content tab and the item's week, scrolls to the item (instantly under reduced motion), moves focus to it and outlines it briefly. The small progress ring is gone.
- The outline opens the current week (the one holding the next item) with a "This week" badge, a raised card and its number chip in the course colour; other weeks are collapsed to "1 of 2" with small segments. Rows are at least 64 px, with a status badge and the detail on the meta line ("Late window open" + "late submissions until ..."; "Opens in 2 days" + "opens ..."). Rows round their own corners (cards don't clip focus rings) and use the inset focus ring. On phones the status moves under the title and the tick stays on the right.
- Right rail: **Due in this course** (with directional relative times), the latest announcement, and **Grade so far (provisional)** as a pill ("O 90%") with "View grades".
- The "Mark as done" tick is a 24 px box inside a 44 px target; ticking fills it with the course colour and draws the check in 160 ms (no motion under reduced motion). The week's count updates when the page refreshes after the save.

**Navigation (phones)**
- Students get a bottom tab bar below 1024 px: Home, Courses, Calendar, Grades and More, 56 px targets with labels always visible. The active tab has a 3 px primary bar, a filled icon, bold text and `aria-current="page"`. **More** opens a sheet (a native modal dialog) with the course catalogue, Focus timer and tasks, Whiteboards, the AI tutor when enabled, Profile & security, the theme and Sign out. On short or zoomed screens (under 500 px tall) the bar sits at the end of the page instead of covering it. Staff keep the menu drawer.

**Type, radius and tints (phase 1b)**
- Type in rem: 13 px is the smallest running text (`text-xs` was 12 px), 12.5 px only for badges, code chips, tab labels and counts (`text-floor`); the 12 sites at 10-11 px are gone; H1 2 rem (1.625 on phones), section headings 1.375 rem; no negative letter-spacing; extra line height for Devanagari text in content.
- Radius by meaning: `rounded-control` 10 px, `rounded-card` 14 px, `rounded-chip` 4 px, `rounded-sheet` 20 px; all 128 old `rounded-lg/xl/2xl` uses were converted and the old overrides removed.
- Status alpha fills (`bg-success/10`, `border-danger/50`, ...) became tint/ink pairs with tested contrast.
- `Card` gets an `emphasis` option (raised); `Empty` has a solid border on the surface; initials avatars use six quiet tints chosen from the user id (never a course colour).
- `lint:design` now also fails on the old radius names, text under 12.5 px, negative tracking and alpha status fills.
- JavaScript scrolling (quiz builder, AI tutor, Continue) respects reduced motion (`lib/motion.ts`).

**Tests**
- New `tests/unit/design.test.ts` (Up next ranking, Coming up grouping and de-duplication, Continue's next item); `tokens.test.ts` also checks the avatar ramp and that every course has a pattern. `test:unit`: 91 checks.
- `test:e2e` step "marking material done updates progress" now reads the hero's "N of M activities done" and the "Course progress" bar (`aria-valuenow`) instead of the removed ring's "Course progress: N%" name. Still 42 checks, 42 passed on a fresh seed.
- `test:a11y` (axe WCAG 2.2 AA in both themes, 360 px student pages, reflow/focus/motion checks): 0 violations, 0 failing extra checks, 2 advisory notes (the sign-in "Show password" button at 683 x 384 and 320 x 256), on a fresh seed. A transient axe finding during an earlier run (the loading skeleton's `aria-label` on a plain `div`) was fixed with `role="status"`.

**Limitations**
- The phone course tabs wrap into two rows of two at 360 px instead of one 4-segment row with abbreviated labels.
- The bottom bar's large-font behaviour (labels in the More sheet at Android font scale 2.0) is not built; labels wrap instead.
- The More sheet has no "Notifications" entry (the bell in the app bar remains); there are no per-type notification controls.
- Collapsed weeks show "1 of 2" but not the plan's one-line score summary ("Quiz 1 · 4/5").
- Up next and the course cards don't show points; the week's count updates after the server refresh, not instantly.
- Not checked by hand: NVDA/TalkBack, Windows Contrast themes, 200%/400% zoom and Android font scaling beyond what `test:a11y` automates. `test:stability`, `test:security`, `test:institution`, `test:attendance` and the question-bank suites were not re-run on this branch.

### Redesign: "Bright Notebook", phases 0, 0.5 and 1a (2026-11-29, branch `p3-design`, not yet in QA)

A visual redesign only: no database migration, and no change to Server Actions, permissions or what data a page loads, except the read-only late-window list on the student dashboard (below). The design system is documented in `DESIGN_SYSTEM.md`.

**Colours and components (phase 1a)**
- New token set: warm paper background, white surfaces, one cobalt primary for actions, links and focus, a 3:1 input border, status colours as tint + ink + border, a sun yellow used only for "today" in the calendar. Dark mode's primary is light with dark text on it, so filled buttons no longer look disabled.
- Every `text-white` on a coloured fill (12 places) now uses the fill's "on" colour (`text-on-primary`, `text-on-success`, `text-course-on`, ...). A CI step (`npm run lint:design`) fails on any new `text-white`, any inline course colour and any rounded course chip.
- Course colours move from inline hex to CSS (`data-course`), so they follow light and dark. The palette was re-tuned for colour-vision deficiency; "violet" is shown as **Magenta** in the colour pickers (the stored value is unchanged). A student who has both a magenta and a sky course sees the later-enrolled one in another colour (display only, staff see the stored colour).
- Components: buttons are 44 px tall on phones (40 px from 640 px) with a `lg` 48 px size; status badges are pills with an icon and a border and wrap instead of overflowing; new square `CourseChip`; `Progress` is an 8 px bar (with an optional course colour) and replaces the small ring on the quiz result and the assignment score; cards get a light shadow; fields use the 3:1 border.
- The active sidebar item has a primary bar, tint and bold text; the notification count is primary instead of red; the sign-in brand panel uses the paper panel colour (the university logo will go there once the official files arrive).
- Focus: a 2 px ring with a 2 px gap on every focusable element (inset inside clipping containers); `::selection` has its own colour; rules for Windows Contrast themes and for viewports under 500 px tall (the app bar stops being sticky).
- Reduced motion now also stops looping animations (skeleton pulse, spinners) and smooth scrolling.

**Defects fixed (phase 0)**
- Catalogue descriptions showed raw Markdown; they are now plain text.
- `StatTile`'s `tone` did nothing; it now colours the icon chip.
- Catalogue and course cards no longer show dangling "·" separators when a row wraps; course cards put the code on its own line and drop the term.
- The course grade chip ("O · 90%") no longer splits across lines.
- Course tabs on phones are a segmented control that wraps, so "Grades" is visible at 320-360 px without scrolling the tab strip.
- The phone calendar agenda starts at today, with "Show earlier this month"; today is marked with a ring and the word "Today".
- Gradebook column headings wrap onto two lines instead of being cut to one.
- The student dashboard's deadline list now includes assignments whose deadline passed but whose late window is still open and that the student hasn't submitted (for example Lab 4 for 24CS1001), with a "Late window open" badge and the closing time. Read-only; the submission rules are unchanged.
- Button labels may wrap on phones, and the phone app bar shows only the eduWave mark below 400 px, so nothing pushes the page sideways at 320 px.

**Accessibility suite (phase 0.5)**
- `test:a11y` now uses the WCAG 2.2 AA tags too and also scans the student dashboard, course, assignment, quiz, grades and calendar at 360 px.
- New `tests/a11y-extra.mjs`, run by `test:a11y`: no horizontal scroll at 320 px with the WCAG 1.4.12 text-spacing overrides and a Hindi pseudo-locale; focus rings not clipped; focus not hidden at 683 x 384 and 320 x 256; no looping or long animations under reduced motion. Pre-existing findings can be listed in `tests/a11y-baseline.json`.
- **Baseline on the UI before the redesign** (same seed and build steps): axe with `wcag22aa` found 1 blocking rule (target size of the calendar chips, 18.7 px tall, light and dark); the extra checks found 171 failures (26 horizontal-scroll, 85 clipped focus rings in the sidebar and tab list, 60 looping animations under reduced motion) and 4 advisory notes. **After:** 0 axe violations and 0 extra-check findings, so the baseline file is empty.
- New `tests/unit/tokens.test.ts` (in `test:unit`): every token pairing's WCAG contrast in both themes, colour-vision distances, the remapping, and that `globals.css` matches the token file.
- New `npm run test:perf`: LCP, CLS, transfer and font bytes on a throttled phone profile (4 Mbps, 114 ms RTT, 4x CPU, 360 x 800, cold cache, median of 3). Measured on this machine before / after: LCP `/login` 668 / 644 ms, `/student` 856 / 700, course 972 / 664, quiz 704 / 608, grades 680 / 624; transfer 233 / 252 KB, 272 / 275, 284 / 284, 257 / 274, 387 / 390 (at most +8%, within the 10% budget); fonts 52.9 KB both; CLS 0. Single-machine numbers, useful only as a comparison.
## 4.6.0: Phase 3, gradebook: categories and weights, scale as data, overrides, release (2026-11-28, built, in QA)

Grading policy (decision D4) is still open, so nothing here assumes Graphic Era's scheme: every course keeps exactly the old gradebook until its staff change it.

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

**Limitations**
- Not yet verified as an upgrade of a seeded 0006 database, nor on PostgreSQL (QA).
- The "before/after" proof is a unit-level equivalence test of the calculation (old code copied as reference, 2,000 random gradebooks); comparing real seeded gradebooks before and after the migration is left to QA.
- A course total override is shown to the student (as their total) even if some items are unreleased. Status leak: a student whose unreleased assignment was graded sees that the submission can no longer be changed.
- Releasing grades and changing categories need `course.manage` (TAs can't). Overrides don't notify the student.
- Weights are re-normalised over categories with counted work; there is no option to treat empty categories as 0.

**Tests**
- New `tests/unit/gradebook.test.ts` (15 checks: default path equals the pre-4.6 calculation, weighted totals and re-normalisation, scales as data and their validation, course overrides). `test:unit` goes to 68. No new browser suite (QA to follow).

## 4.5.0: Phase 3, assignments: several files, versions, feedback files, bulk download (2026-11-28, built, in QA)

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
