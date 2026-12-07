# eduWave design system: "Bright Notebook"

This is the reference for building eduWave screens. It describes **what is in the code today** (redesign phases 0 to 5 and the design QA round A and B fixes, version 4.7.0 in progress). The full plan, its evidence and the later phases are in the team's design plan (`p3-team/design/DESIGN_PLAN.md`; §7 is the implementation plan and §11 the owner's decisions). When this file and the code disagree, the code is wrong or this file is out of date: fix one of them in the same change.

**The idea in one line:** warm paper surfaces, one cobalt primary for actions, links and focus, a colour for each course, and status colours that always come with an icon and words.

**Owner decisions that apply now:**
- Vibrant intensity is the default for every role, staff included. **Calm** is a user setting (Profile & security > Display), stored in the `eduwave_intensity` cookie and rendered by the signed-in layouts on the server (§3a), so there is no flash and no migration.
- Geist and Geist Mono only. No display font and no Devanagari web font are loaded; Hindi text in content uses the system font.
- The university logo goes on the sign-in and landing pages only, beside eduWave (`UniversityLogo` in `components/product-shot.tsx`). The files in `public/brand/` are the unaltered `geu-logo.svg` (light theme) and the approved white-wordmark `geu-logo-dark.svg` (dark theme) from `p3-team/design/brand/` (provenance and rules in its `SOURCE.md`; SHA-256 unchanged). Both are `<img>` (never inlined SVG) with width and height, 160 px wide (minimum 140), toggled by the theme CSS (`ew-light-only` / `ew-dark-only`) and lazy, so the hidden one is not fetched. Never in the app bar or the favicon; don't recolour, crop or animate it. Alt text "Graphic Era (Deemed to be University), Dehradun" (`decorative` gives `alt=""` where a heading beside it already names the university).
- Empty states are **text only**: one sentence and at most one action, no illustration (the §4.7 illustration gate was not run).

## 1. Where things live

| What | File |
|---|---|
| Token values (single source, copied from `p3-team/design/tokens/bright-notebook.tokens.json`) | `src/lib/tokens.json` |
| CSS variables, Tailwind mapping, course palettes, focus, motion, forced-colours and short-viewport rules | `src/app/globals.css` |
| Shared components (Button, Badge, CourseChip, Progress, IconChip, StatTile, Card, Empty, Avatar, fields) | `src/components/ui.tsx` |
| Course cards and covers (tinted header, pattern, Continue link) | `src/components/course-cover.tsx` |
| Course hero (tint, pattern, progress card, Continue) and outline (weeks, activity rows) | `src/components/course/course-hero.tsx`, `src/components/course/outline.tsx` |
| Student dashboard regions | `src/components/dashboard/up-next.tsx`, `src/components/dashboard/coming-up.tsx`, `src/app/student/page.tsx` |
| Dashboard ranking and Continue logic (pure, unit-tested) | `src/lib/up-next.ts`, `src/lib/next-item.ts` |
| Phone bottom tab bar and More sheet (students) | `src/components/client/bottom-nav.tsx` (wired in `components/app-shell.tsx` by the `more` prop) |
| Continue link and hash targets inside tabs | `src/components/client/continue-link.tsx`, `src/components/client/tabs.tsx` |
| Reduced-motion-aware JavaScript scrolling | `src/lib/motion.ts` (`scrollBehavior()`) |
| Course colour keys (client-safe) | `src/lib/course-keys.ts` |
| Course colour labels, palettes, colour-vision remapping | `src/lib/course-colors.ts` |
| Token test (contrast, colour-vision distance, CSS matches JSON) | `tests/unit/tokens.test.ts` (part of `npm run test:unit`) |
| Dashboard logic test (ranking, grouping, next item) | `tests/unit/design.test.ts` (part of `npm run test:unit`) |
| Design guard (no `text-white`, no inline course colours, square chips, semantic radius, type floor, no tracking, no alpha status fills) | `scripts/check-on-colour.mjs` (`npm run lint:design`, in CI) |
| Display preferences: cookie names, parsing, Set-Cookie string (pure, unit-tested) | `src/lib/preferences.ts` |
| Server wrapper that applies them to a signed-in page (`data-intensity`, `data-save-data`) | `src/components/pref-scope.tsx` (used by `components/app-shell.tsx`) |
| Display settings form (Vibrant / Calm, dashboard tools) | `src/components/client/preferences-form.tsx`, on every role's Profile & security page |
| Product screenshot and university logo | `src/components/product-shot.tsx`; images in `public/screenshots/` and `public/brand/` |
| Sign-in, landing, accessibility statement, pseudo-localisation | `src/app/login/page.tsx`, `src/app/page.tsx`, `src/app/accessibility/page.tsx`, `src/app/pseudo-locale/page.tsx` |
| Instructor dashboard, course page (Teaching snapshot), gradebook | `src/app/instructor/page.tsx`, `src/components/course/course-hero.tsx`, `src/components/course/gradebook-table.tsx` |

## 2. Colour tokens

Use the Tailwind utilities (`bg-surface`, `text-muted`, `border-border-input`, ...). They resolve to CSS variables, so light and dark both work without `dark:` classes. Values are in `tokens.json`; the table gives the light / dark values for orientation.

| Role | Utility suffix | Light | Dark | Use |
|---|---|---|---|---|
| Page | `background` | `#F1EFE9` | `#0B0D12` | app background ("paper") |
| Surface | `surface` | `#FFFFFF` | `#1A1E28` | cards, header, sidebar |
| Sunken | `surface-2` | `#F4F2ED` | `#242936` | inset panels, hover, neutral badges, table headers |
| Login panel | `panel` | `#F4F2ED` | `#121521` | the sign-in brand panel (darker than the form in dark mode) |
| Text | `foreground` | `#191C26` | `#ECEEF3` | body text |
| Secondary text | `muted` | `#565A66` | `#A4A9B6` | metadata |
| Hairline | `border` | `#E3E0D8` | `#2A2E39` | card edges, dividers (decorative only) |
| Strong line | `border-strong` | `#CBC7BC` | `#3B404D` | table header rule, neutral badge edge |
| Input border | `border-input` | `#7D818B` | `#7A808E` | fields, secondary buttons, checkboxes, the off state of switches (3:1, WCAG 1.4.11) |
| Primary | `primary` (also `brand`) | `#2F4BD6` | `#8EA4FF` | primary buttons, active navigation, progress fills |
| Primary hover | `primary-hover` | `#2539B0` | `#A9B9FF` | hover and pressed |
| On primary | `on-primary` | `#FFFFFF` | `#0C1233` | text and icons on a primary fill (**dark** in dark mode) |
| Primary tint / ink | `primary-tint` / `primary-ink` | `#E9EDFF` / `#2539B0` | `#1E2650` / `#B4C2FF` | active nav item, selected option, the course grade chip, "accent" icon chips and badges |
| Link | `accent` | `#2944C9` | `#9DB0FF` | links (underlined in running text) |
| Focus | `ring` | `#2F4BD6` | `#8EA4FF` | the focus outline |
| Selection | `selection` | `#CCD5FF` | `#34427F` | `::selection` background |
| Sun | `sun` / `on-sun` / `sun-ink` | `#FFCF3F` / `#191C26` / `#6E4F00` | same / same / `#FFDE7A` | **only** "today" in the calendar now (later: completed work). Never text, never a score |
| Track | `track` | `#E6E3DB` | `#30364A` | progress bar backgrounds |
| Success | `success`, `on-success`, `success-tint`, `success-ink` | `#18794A` ... | `#5FD08F` ... | done, submitted, correct |
| Warning | `warning`, `warning-tint`, `warning-ink` | `#8F5400` ... | `#F2B347` ... | due soon, late window open |
| Danger | `danger`, `on-danger`, `danger-tint`, `danger-ink` | `#B4232F` ... | `#FF8A8F` ... | overdue, incorrect, destructive |
| Charts | `series-1`, `series-2`, `--chart-grid` | unchanged | unchanged | charts (dataviz palette) |

**Rules**
- **Text on a fill uses the fill's "on" token:** `bg-primary text-on-primary`, `bg-success text-on-success`, `bg-danger text-on-danger`, `bg-course text-course-on`, `bg-sun text-on-sun`. Never `text-white`: the dark theme's fills are light (white on the dark primary is 2.36:1). `npm run lint:design` fails the build on any `text-white`.
- **Text on a tint uses the matching ink:** `bg-warning-tint text-warning-ink`, `bg-primary-tint text-primary-ink`, `bg-course-tint text-course-ink`.
- **No inputs on status tints** (the danger tint is only 3.06:1 against the input border).
- **Bars** use the status colour, the primary or the course solid on `bg-track`; each passes 3:1 against the track.
- **No alpha status fills** (`bg-success/10`, `border-danger/50`, ...): their contrast depends on what is underneath. Phase 1b replaced every use with the tint/ink pairs and `lint:design` rejects new ones. Neutral alpha (`bg-surface-2/60` hover, `bg-black/40` scrims) is fine.
- **Initials avatars** use `--avatar-1` ... `--avatar-6` (`bg-avatar-N`), a low-chroma ramp from `tokens.json`; `Avatar` picks one from the user id (`id` prop; the name is the fallback key). Never a course colour.

Every pairing above with a WCAG minimum (4.5:1 text, 3:1 UI) is checked in both themes by `tests/unit/tokens.test.ts`, which also fails if `globals.css` drifts from `tokens.json`. **To change a colour:** edit `tokens.json` and the three blocks in `globals.css` (light, dark for the OS setting, dark for the toggle), then run `npm run test:unit`.

## 3. Course colours

Each course stores one of eight keys (`indigo`, `teal`, `violet`, `amber`, `rose`, `sky`, `emerald`, `slate`); the database values never change. The colours live in CSS, one block per theme:

```tsx
<span data-course={courseKey(course.color)} className="bg-course text-course-on">CS201</span>
```

| Utility | Variable | Use |
|---|---|---|
| `bg-course` | `--c-solid` | code chip, bar fill, strip, calendar chip |
| `text-course-on` | `--c-on` | text on the solid (white in light, near-black in dark) |
| `bg-course-tint` | `--c-tint` | tinted header (catalogue cover) |
| `text-course-ink` | `--c-ink` | text on the tint or a surface |
| `border-l-course` etc. | `--c-solid` | borders in the course colour |

- **Never set course colours inline** (`style={{ background: ... }}`); inline hex can't follow the theme. `coverFor()` is deprecated and blocked by `lint:design` outside `course-colors.ts`.
- **Labels:** `courseColorLabel(key)`; `violet` is shown as **Magenta** in the admin and instructor pickers.
- **Colour-vision remapping (students only):** magenta and sky collapse under protan and deutan vision (about 8 CIEDE2000). `displayColors()` keeps every stored key unless it collides with a course the student already has (in enrolment order); the later course then gets the first unused key that doesn't collide. `studentCourseColors(userId)` in `lib/data/courses.ts` returns that map; `listStudentCourses`, the student course page, the dashboard and the student calendar use it, so a student sees the same colour for a course everywhere. Staff see stored keys. The token test recomputes the conflict list from the token file, so a palette change that creates a new collision fails CI until `CVD_CONFLICTS` is updated.
- Course colour is never the only cue: the course code is always next to it.
- **Patterns** (a second, non-colour cue): every key has a small SVG mask in `--c-pat` (indigo wave, teal dots, violet/magenta zigzag, amber diagonal, rose circles, sky grid, emerald chevron, slate plus; names in `tokens.json`). Add `<span className="ew-pattern" aria-hidden />` inside a `relative` element with `data-course`: it draws the course solid at 15% opacity over the right 38% (override the width with `w-[34%]` on cards). Used on course card headers, catalogue covers and the course hero; hidden in forced colours. Keep text off it where the layout allows (on phones the hero title may cross it; the tint keeps its contrast).
- **Where course colour appears:** the code chip (solid), tinted headers with the pattern (cards, hero), progress bars inside the course (`Progress course=...`), activity icon chips (`bg-course-tint text-course-ink`), the current week's number chip (solid) and the completion tick (solid).

## 3a. Colour intensity (Vibrant and Calm)

- **Vibrant** (default for everyone, owner decision): course headers on the course tint with the pattern; the sun highlighter on a fresh submission receipt.
- **Calm** (a user setting): course identity is the code chip plus a **4 px top border** in the course solid on a plain surface header; no patterns, no highlighter. Code chips, course-coloured bars, activity icon chips and calendar chips stay.
- **How it works:** `PrefScope` (inside the layout's Suspense boundary, so the static shell still prerenders) reads the `eduwave_intensity` cookie and wraps the page in `<div data-intensity="vibrant|calm" class="contents">`. `globals.css` has unlayered rules under `[data-intensity="calm"]` for `.ew-pattern`, `.ew-hl-mark` and `.ew-course-head`. **Give every tinted course header the `ew-course-head` class** (course cards, catalogue covers, the course hero do) so Calm can restyle it. The header and sidebar are outside the scope; they carry no course colour.
- The cookie is written in the browser by `PreferencesForm` (`Path=/`, a year, `SameSite=Lax`, `Secure` on HTTPS) and the page is refreshed from the server. Only `calm` and `vibrant` are accepted; anything else is Vibrant. It changes looks only, so the server reads it without a permission check. No Server Action, no database column.

## 4. Shape, elevation, radius

- **Shape rule:** status is a **pill** (`rounded-full`) with an icon and a 1 px status-colour border (`Badge`). Course identity is a **square code chip** (`CourseChip`, `rounded-chip`). `lint:design` rejects `rounded-full` on a `CourseChip`.
- **Elevation:** `shadow-e1` on cards and tiles, `shadow-e2` for a current or hovered card, `shadow-e3` for menus and dialogs. In dark mode elevation comes mostly from the surface step plus border. No glass, no `backdrop-filter`.
- **Radius by meaning:** `rounded-chip` (4 px, code chips), `rounded-control` (10 px, buttons, fields, icon chips, menu rows, small panels), `rounded-card` (14 px, cards, dialogs, outline weeks), `rounded-sheet` (20 px, bottom sheets), `rounded-full` (status pills, avatars). The Phase 1b codemod converted all 128 `rounded-lg/xl/2xl` uses and removed the old overrides; `lint:design` rejects `rounded-lg/xl/2xl/3xl`.
- **Rounded children instead of clipping parents:** a card whose rows are interactive doesn't use `overflow: hidden`; the last row rounds its own corners (`rounded-b-card`) and the header its top (`rounded-t-[13px]` inside a 1 px border). Clipping would cut off focus rings.

## 4a. Type

Sizes are in rem, so browser text size and Android font scaling apply. Geist for everything (Geist Mono for codes); headings use weight 700, no negative letter-spacing anywhere.

| Utility | Size (desktop · phone below 640 px) | Use |
|---|---|---|
| `text-display` | 3 rem · 2 rem | reserved for the quiz result and sign-in headline (Phase 3-4) |
| `text-h1` | 2 rem · 1.625 rem | page titles (`PageHeader`, course hero), weight 700 |
| `text-h2` | 1.375 rem · 1.1875 rem | section headings ("My courses"), the Up next title |
| `text-title` | 1.0625 rem · 1 rem | card titles, week titles, course card titles |
| `text-read` | 1 rem, line height 1.6 | reading text: feedback comments, instructions |
| `text-sm` | 0.875 rem | UI body |
| `text-xs` | **0.8125 rem (13 px)**, raised from 12 px | meta lines, labels; the floor for running text |
| `text-floor` | 0.78125 rem (12.5 px) | only badges, code chips, tab-bar labels, counts and group headings |

- Nothing smaller: `lint:design` rejects `text-[Npx]` under 12.5 px.
- `:lang(hi)` content gets line height 1.7, headings and the heading utilities (`text-display`, `text-h1`, `text-h2`, `text-title`) 1.4, and at least 13 px for `text-xs`/`text-floor`; no Devanagari web font is loaded. The heading and small-text rules are **unlayered** on purpose: in the base layer the type utilities overrode them (found with `/pseudo-locale`).

## 5. Components (`src/components/ui.tsx`)

| Component | Use | Notes |
|---|---|---|
| `Button` / `buttonClass(variant, size)` | actions; `buttonClass` styles links as buttons | Variants `primary` (filled, transparent border), `secondary` (input-border outline), `danger` (outline, red text, tint on hover), `ghost`. Sizes `sm`, `md` (44 px tall on phones, 40 px from `sm`), `lg` (48 px, for the one main action on a phone screen). Labels may wrap below 640 px so they never push the page sideways; one line from `sm` up. |
| `Badge` | status | `tone`: `neutral`, `accent`, `success`, `warning`, `danger`. Success, warning and danger get a default icon (check, clock, alert); pass `icon={<Icon aria-hidden />}` to choose another or `icon={false}` when the words alone are the status. Badges wrap (no `nowrap`) so long text reflows at 320 px. |
| `CourseChip` | course identity | `code` and `color` (stored or display key). Square, mono, solid course colour; `nowrap` because a code is a short token. |
| `Progress` | completion and scores | 8 px bar on `bg-track` (`role="progressbar"`, `aria-valuenow`, a label); the fill is a `scaleX` transform; `course` colours the fill with that course's solid; `grow` makes the fill grow in once on load (320 ms, `ew-grow`; used on the quiz result). Show the value as text next to it (`showValue`, or an honest count such as "3 of 11 activities done" nearby). The old `ProgressRing` is removed. |
| `IconChip` | icon in a tinted square | `tone`: `accent` (primary tint/ink), `brand` (primary fill), `success`, `warning`, `danger` (tint/ink), `neutral`. |
| `StatTile` | one headline number | `tone` now colours the icon chip (it did nothing before). |
| `Card` | sections | `rounded-card`, hairline border, `shadow-e1`, padding 16 px on phones and 20 px from `sm`, title at `text-title`. `emphasis` raises the one card a page is about (`shadow-e2`, strong border). |
| `Empty` | empty states | **text only**: one sentence saying what will appear, plus at most one action (`action`); solid hairline border on the surface (no dashed box). The `icon` prop is accepted for old call sites and not drawn. |
| `Avatar` | initials | low-chroma tint from the user id (`id`), never a course colour; `aria-hidden` (the name is next to it). |
| `CourseCard` (`course-cover.tsx`) | course lists | tinted header with code chip, credits and pattern (`min-height`, never a fixed height); title, instructor or enrolment; for students a course-coloured bar with an honest label ("3 of 11 activities done", "Not started", "All 11 activities done") and a separate `next` link ("Continue · Week 4" / "Start · Week 1"). The card link and the Continue link are siblings. |
| `CourseHero` | course pages | tint plus pattern (`ew-course-head`), code chip, credits, department, H1, staff and term. With `progress` and `next` (students): a white progress card with the count, the percentage as small text, a course-coloured bar named "Course progress" and one primary `ContinueLink`. With `snapshot` (staff): a **Teaching snapshot** card in the same place (Enrolled, To grade, Next class, and a "Visible to students" / "Hidden from students" pill; course managers get "Change in Settings", which opens the Settings tab). |
| `GradebookTable` | staff gradebook | Scrolls inside its own frame (`role="region"`, focusable, max 75 vh) so the header row and the first column (name, ID in mono) stay in view; item headings wrap onto two lines with the full title in `title`; category and "Not released" under the title; tabular numbers; the whole row, sticky cell included, tints on hover; overrides marked "override" in words with the calculated value in `title`; the lowest letter on the danger tint, others on the primary tint. The student cell stays a `<td>`: the suites index cells by the header's column. |
| `PreferencesForm` | Profile & security > Display | native radios "Vibrant" / "Calm" in label cards (picked: 2 px primary border on the primary tint) and, for students, "Show the focus timer and tasks on my dashboard"; a `role="status"` line says what changed. |
| `ProductShot` | sign-in and landing | a real dashboard screenshot from the seed data (1120 x 700 WebP, light about 49 KB and dark about 48 KB), both themes in the page and the theme CSS shows one; `loading="lazy"` with `display: none` means hidden ones are never fetched; width and height set (no shift); hidden under Save-Data (`ew-media`). Retake it (`public/screenshots/`) when the dashboard changes. |
| `UniversityLogo` | sign-in and landing | the university's lockup, light and dark files toggled by the theme CSS, 160 px wide with clear space (padding), width and height set, lazy; alt "Graphic Era (Deemed to be University), Dehradun". |
| `CourseOutline` | course content | Student view: the current week (`currentSectionId`, the section of `nextItem()`) is open, raised and marked "This week" with its number chip in the course solid; other weeks show "1 of 2" and mini segments (`--border-input` outline when empty). Rows: at least 64 px, icon chip on the course tint, title, meta line, status badge (detail on the meta line), tick. Rows are `id="item-<id>"` targets for Continue. Phone: week status under the title, row badge under the title, tick on the right. Instructor view: first three weeks open, editing controls. |
| `CompletionToggle` | "Mark as done" | `role="checkbox"`, a 24 px box in a 44 px target; ticked: the nearest course solid (else the primary) with the check drawn in 160 ms (`ew-check-draw`). The accessible names "Mark as done" / "Mark as not done" are relied on by `test:e2e`. |
| `UpNextCard`, `ComingUpCard` | student dashboard | see §7. |
| `BottomNav` | phone navigation (students) | below 1024 px: Home, Courses, Calendar, Grades, More; `min-h-14` targets, labels always visible (`text-floor`); active = 3 px primary bar + filled icon (20% fill, 2.4 stroke) + bold + `aria-current="page"` + tint pill. More is a native modal `<dialog>` sheet (`rounded-t-sheet`) with the remaining pages, `ThemeToggle row` and Sign out. The page gets `ew-has-tabbar` padding and scroll padding; under 500 px tall the bar is static at the end. |
| `ContinueLink` | Continue buttons on the course page | a real `#item-<id>` link; with JavaScript it updates the hash without the jump and `Tabs` opens the tab and week, scrolls (`scrollBehavior()`), focuses the row and outlines it for 1.6 s (`ew-flash`). Links from other pages use `href="/student/courses/<id>#item-<id>"`. |
| `Input`, `Select`, `Textarea` | fields | `border-border-input` (3:1), primary border plus ring on focus. Use them for every field, including small ones (the task list's text and date inputs used the hairline `border-border`, 1.3:1, until phase 3); a file input's button uses `file:border-border-input`. |
| `Field` | label + control + hint | One `minmax(0, 1fr)` column, so a control shrinks to its grid cell (a date input used to keep its intrinsic width and spill into the next column). |
| `QuizRunner` (`components/client/quiz-runner.tsx`) | taking a quiz (§5.3); saving rules from 4.4 QA round 3 (per-question save tracking, retries, Submit names unsaved answers) | **Status bar** (`<aside aria-label="Quiz progress">`): the timer chip "Time left 11:42" (plain text, no `aria-live`, warning tint from 2 minutes left, never flashes), "N of M answered" and the question segments, which are also the navigator ("Go to question 2 (answered)"; answered = primary fill, current = 2 px primary border, unanswered = 1 px input border). A separate visually hidden `role="status"` says "5 minutes left" and "2 minutes left" once each. **Question card**: "Question 2 of 3", points, the prompt (`h2.text-lg`, 18 px; a test locates it by that class), a `fieldset` whose `legend` is the instruction ("Choose one." / "Select all that apply." plus the all-or-nothing rule) and native radio/checkbox inputs inside 56 px `<label>` cards (picked: 2 px primary border on the primary tint; the focus ring is drawn on the card). No single-key shortcuts (WCAG 2.1.4); the arrow keys move between questions only when focus is not in a form control. **Footer**: an always-mounted `role="alert"` region that shows a danger box when a save failed ("Couldn't save question 2. Check your connection; it will be tried again.", with **Try again** for network failures), the `role="status"` save line ("Saving…", "Saved · 9:41 pm"), then Previous and "Next question" (or "Finish"). A question whose newest answer isn't saved gets a note under its options (what counts until it goes through), a "!" on its segment ("Go to question 2 (not saved)") and the legend "! = couldn't save the newest answer yet"; it is not counted as answered. While Finish/Submit wait for saves, the buttons stay focusable (`aria-disabled`) and read "Checking answers…". Submit and Focus mode sit below the rail. Under 1024 px the status bar sticks at the top and the footer at the bottom, the app header scrolls away and the tab bar is hidden while a quiz is open (`ew-quiz-bar`, `ew-quiz-foot`, CSS in `globals.css`); on short screens both are static. |
| Quiz result (`app/student/quizzes/[quizId]/page.tsx`) | after submitting | A card with a course-colour top strip: "Your score", the score in display type with "points" beside it (no highlighter), a course-coloured `Progress` that grows in, the submitted time, the next step in words ("1 question to review: question 1."), then **Review question N** (primary, the first incorrect one) and "Review all answers". Once answers are released, question chips are status pills with icon and words ("Q1 · Review", "Q2") whose names add the result ("(incorrect)"). Review cards lead with a "Correct" / "Incorrect" pill and put the explanation at reading size. Nothing about correctness is shown before the release. |
| Locked quiz intro | before `opensAt` | "Not open yet", "Opens <date>" at H2 size and a relative time ("in 2 days") kept current once a minute by `RelativeTime` (text, no animation, no live region); the rules as an icon list. |
| Assignment page (`app/student/assignments/[assignmentId]/page.tsx`) | §5.4 | One column (max 48 rem). **Status strip** first at every width: a status pill (Not started, Late window open, Submitted v2, Graded 18 / 20, Closed) and Due (with relative time), Points, Late window, Files per submission. Then **Feedback** when graded (score in plain bold, comment at reading size, the grader's files), **Instructions** at reading size with a 65-character measure (`ClampedProse` collapses long ones to about 12 lines behind "Show all"; focus inside opens it), the receipt and the form. |
| Submission receipt | after submitting | `<section aria-label="Your submission">` with a success left border: "Submitted" with the **sun highlighter** (`ew-hl` + `ew-hl-mark`: an `aria-hidden` underlay, a band under the lower half of the word in light, a 2 px underline in dark; the 320 ms sweep plays only within 90 s of submitting, `ew-still` otherwise; hidden in forced colours) and "· version 2", the time, the file count, a Late pill when late, until when it can be replaced, the text and files, and the version history. The only place the highlighter appears. |
| `SubmissionForm` | submit / replace | Online text, the "Keep <file>" ticks for the latest version, and a 120 px drop zone: one real file input stretched over the zone, a "Choose files" button shape, the limits, a primary-tint highlight while dragging, and the focus ring on the zone. Chosen files show as chips with sizes ("report.pdf · 18 KB"). |
| Grades page (`app/student/grades/page.tsx`) | §5.5 | Subtitle "4 courses · 13 credits. Running totals; ...". **Recent feedback** (up to 3 graded assignments with a written comment; there is no read flag, so it is "recent", not "unread"), the **running GPA** card ("Provisional" pill first, the figure at H2 size, display size only from 2 courses with graded work, and what it rests on). **By course**: a table from 640 px (code chip, title, "3 graded items", credits, points, a course-coloured bar, the grade pill "O (10)"), cards below; each course expands (`<details>`) to its items with "Late window open · until Wed, 2 Dec", "Submitted, not graded yet", "Not submitted · counts as 0" or the due date. Courses without grades say "No graded work yet · next: ...". Grade scale; the "Percent by course" chart only from 2 graded courses. No class average. |
| `Tabs` (`components/client/tabs.tsx`) | course tabs | Below 640 px a text-only segmented control: one row of four from 360 px (two rows of two at 320 px), three per row when a page has more than four tabs, every cell laid out the same way. A tab may pass `short` ("Discuss", "Attend.") as the phone label; the full label stays as visually hidden text, so the accessible name ("Discussions") contains the visible one (WCAG 2.5.3) and the tests find tabs by their full names. From `sm` up underline tabs with icons and a 3 px primary underline. Active: weight 700 plus the underline or a surface fill with a primary border, never colour alone. The ARIA tabs pattern (`role=tablist/tab`, `aria-selected`, arrow keys) and the full labels are the same at every width (the test suites depend on them). |
| Sidebar navigation | main nav | Active item: primary tint, weight 700, a 3 px primary bar and `aria-current="page"`. |
| `Logo` | brand | `compact` hides the wordmark visually below 400 px (it stays the link's accessible name) so the phone app bar fits one row. |
| Sign-in (`app/login/page.tsx`) | §5.7 | Split layout from 1024 px: the `bg-panel` side (darker than the form in dark mode) with the university logo and eduWave, the headline in display type, three benefit lines with icon chips and the `ProductShot`; the form side with the H1 "Sign in", 48 px fields, the password field's visible **Show** / **Hide** button (named "Show password" / "Hide password"), a full-width 48 px "Sign in", the reset advice, the accessibility statement link and "No CAPTCHA". Phones: both logos above the form, no screenshot. The labels "Email or student ID" and "Password" and the button "Sign in" are relied on by every suite. Static page. |
| Landing (`app/page.tsx`) | §5.7 | The university logo and eduWave in the header (every width); hero on the panel colour with the H1 "Where university courses come together." (`test:e2e` looks for "university courses"), "Sign in" and "See what's inside", and the `ProductShot`; three groups (Learn, Submit and test, Track progress) of four short items; who it is for; security; a footer with the accessibility statement. Static page. |
| Instructor dashboard (`app/instructor/page.tsx`) | §5.8 | Greeting H1 ("Good evening, Dr. Meera Iyer") with date and term and a one-line summary ("2 courses · 7 submissions to grade · next class tomorrow"). **Needs attention** leads (`emphasis`): the count at H2 size, ungraded submissions grouped by assignment, oldest first (code chip, title, "7 submitted · 2 late · oldest yesterday · grades not released"), and **Grade the oldest first**. Then My courses; on the right **Coming up** (14 days: live classes, quiz openings, deadlines, typed with an icon, day and time, the code chip) with "Open calendar", and the private task list; **Departments you manage** at the bottom. |
| Catalogue (`app/student/catalog/page.tsx`) | Phase 4 | Covers like the course cards: `ew-course-head` tint, code chip, credits and pattern, no fixed height and no clipping (the header rounds its own corners). |

Other components adopted the tokens: the notification count badge is primary (red is kept for overdue and incorrect) at 12.5 px; the publish switch has an outlined off state; quiz options use the input border, and the picked option has a 2 px primary border on the primary tint; the catalogue department filter uses the primary fill for the pressed button.

## 6. Focus, motion, forced colours, short viewports

- **Focus:** every focusable element gets `outline: 2px solid var(--ring); outline-offset: 2px` from the base layer, and every element has `outline-color: var(--ring)` at rest (Tailwind's `transition` and `transition-colors` animate `outline-color`, whose default is `currentColor`, so a focused primary button or course chip used to fade its ring in from its own text colour, about 1.1:1), so the ring always has a 2 px gap that shows the surface and never touches a fill. Inside a container that clips (a scrolling tab list, a full-width row in a rounded card) use the **inset ring**: `focus-visible:outline-offset-[-4px]`. Scrolling containers that hold focusable items need padding for the ring (the sidebar nav has `p-1`). `tests/a11y-extra.mjs` fails if an ancestor clips a focus ring.
- **Motion:** duration tokens `--dur-instant` 100 ms, `--dur-quick` 160 ms, `--dur-base` 220 ms, `--dur-slow` 320 ms; easings `--ease-out`, `--ease-in`. Animate `opacity` and `transform` only (the completion check's `stroke-dashoffset` draw is the one exception). Nothing runs longer than 400 ms or loops on study screens. Under `prefers-reduced-motion: reduce` every animation and transition ends at once, nothing loops (skeleton pulse and spinners included) and smooth scrolling is off. Reduced motion removes motion, never content. **JavaScript scrolling** passes `behavior: scrollBehavior()` from `lib/motion.ts` (quiz builder, AI tutor, Continue). **Press feedback:** `buttonClass` scales a pressed button or button-styled link to 0.98 (the `scale` property over `--dur-instant`, so no layout shift); menus and dialogs use `animate-pop` (120 ms).
- **Inset focus ring** for full-width interactive rows (week headers, activity rows, Coming up rows, tab-bar items): `focus-visible:outline-offset-[-4px]` (or `-2px` on links inside padded rows).
- **Forced colours (Windows Contrast themes):** filled controls carry a transparent border so the system draws their edges. Hook classes: `ew-fill` (bar fills become `Highlight`), `ew-track` (tracks get a `CanvasText` border), `ew-active-bar` (the active nav and tab-bar bar), `ew-today` (the calendar's today marker), `ew-mini` / `ew-mini-done` (outline week segments), `ew-seg` / `ew-seg-done` (quiz question segments), `ew-hl-mark` (hidden), `ew-pattern` (hidden); the current question (`aria-current="step"`) gets a `Highlight` outline; the active nav item and selected tab get a `Highlight` outline. **Checked only by reading the CSS so far**; the manual Edge Contrast-theme pass is still to do.
- **Short or zoomed viewports (`max-height: 500px`):** the app bar (`ew-sticky`) stops being sticky and the phone tab bar (`ew-tabbar`) becomes static at the end of the page, so content keeps the screen. Otherwise `scroll-padding-top` and (with the tab bar) `scroll-padding-bottom` keep focused elements clear of the fixed chrome.
- `::selection` uses `--selection` with foreground text.
- **Save-Data:** the signed-in layouts set `data-save-data="on"` from the `Save-Data` request header (`PrefScope`), and the root layout's head script sets `data-save-data` on `<html>` from `navigator.connection.saveData` (public pages too). Then screenshots (`.ew-media`) are not shown, so their lazy images are never fetched, and every animation and transition ends at once. Counts, receipts and other information always render.
- **Theme-matched images:** put `ew-light-only` / `ew-dark-only` on the two versions; the theme rules (OS preference unless the toggle chose) show one.

## 7. Copy and layout rules adopted so far

- Separate inline facts with a gap, not `·` characters, so nothing dangles when a row wraps (catalogue cards, course cards).
- Course cards: the code chip on its own line (with any status badges), the title, then credits, instructor and enrolment. No term (every card on a page shares it).
- Markdown descriptions shown on cards go through `plainText()`.
- Short tokens that must not split (`O · 90%`, course codes) are `nowrap`; everything else wraps.
- Gradebook column headings wrap onto two lines, then clip with the full title in `title`.
- **Relative times count calendar days** in the app's time zone from a day apart (`formatRelative`): "tomorrow", "in 2 days", "yesterday", so they always agree with the day headings (`dayName`); under a day they count hours or minutes. They always carry a direction.
- The instructor's "Needs attention" names the next step ("Grade the oldest first") and says when grades are not released; there is no separate grading-queue page.
- **Student dashboard (§5.1):** at most five regions. Greeting row (date, term, H1 "Good evening, Ananya", one factual sentence, no exclamation marks). **Up next** shows one item and one primary button, ranked by `rankUpNext()`: late window open > due within 48 h > opens within 24 h > Continue where you left off > next due; a deadline gets a Continue row underneath. **Coming up** (`comingUp()`) is the only deadline list: 7 days, grouped by "Today" / "Tomorrow" / "Tue, 1 Dec", typed rows (live class, opens, due) with the course chip, a relative time that always has a direction next to the absolute time, a warning badge only within 72 h, de-duplicated by id against Up next, "Open calendar" for the rest. **Recent feedback** (latest graded assignment, score in plain bold, comment at `text-read`), the latest **announcement**, then **My courses**. Layout: one column in that order below 1280 px; from 1280 px Up next and Recent feedback left, Coming up and the announcement right (`ew-dash`). The focus timer and tasks live on `/student/tools`.
- **Continue where you left off** (`nextItem()`): the first item the student can still act on in the first week that has one (a material; a live class until 2 h after its start; an assignment while its late window is open; a quiz before its deadline). The dashboard picks the course the student last worked in (latest tick, submission or quiz start).
- Late work: an assignment whose deadline passed but whose late window is open shows "Late window open" with "late submissions until ..." as the meta detail (dashboard, outline, course rail). Read-only: the submission rules are unchanged.
- Progress is a count, not a bare percentage: "3 of 11 activities done", "Not started"; the percentage is small secondary text.
- Phone calendar agenda: in the current month it starts at today; earlier days are behind "Show earlier this month". Day headers stick under the app bar (static on short screens) and start with "Today" (a sun pill) or "Tomorrow ·"; rows are at least 56 px with the course code chip. Today in the month grid is a sun circle with a sun-ink ring (and "(today)" for screen readers). The "Coming up" rail lists rows with the code chip and times such as "Tomorrow · 11:00 am".
- The sun (yellow) means **finished work or today** only: the submission receipt's highlighter and the calendar's today. Never on scores, grades or the GPA.
- Low scores are never painted red as a whole: only a wrong answer's status pill and the wrongly picked option use danger colours, and the copy names the next step.
- Instructions, feedback and explanations use `text-read` (16 px, line height 1.6).

## 8. Checks

| Check | Command | What fails it |
|---|---|---|
| Token test | `npm run test:unit` | any pairing below its WCAG minimum in either theme; a course solid within 10 CIEDE2000 of the primary under normal, protan or deutan vision; a status tint within 10 CIE76 of a course tint; an unlisted colour-vision conflict; `globals.css` values that differ from `tokens.json` |
| Design guard | `npm run lint:design` (CI) | `text-white` or literal white text, `coverFor(` outside `course-colors.ts`, `rounded-full` on a `CourseChip`, `rounded-lg/xl/2xl/3xl`, `text-[Npx]` under 12.5 px, `tracking-tight`, alpha status fills (`bg-success/10` ...) |
| Dashboard logic | `npm run test:unit` (`tests/unit/design.test.ts`) | Up next ranking order, Coming up window, grouping and de-duplication, Continue's next item; relative times that agree with the day heading for every hour of a week; preference parsing (only `calm`/`vibrant`, `1`, `on`) and the cookie string |
| Design regression | `npm run test:design` (Tester 3, CI) | dashboard regions, phone tab bar and More sheet, Continue, completion, the file picker's visible focus, 3:1 field boundaries on the Tools page and the instructor dashboard |
| Accessibility | `npm run test:a11y` | axe-core **WCAG 2.0/2.1/2.2 A and AA** (serious or critical) on every main page (public: landing, sign-in, the accessibility statement and `/pseudo-locale`), three roles, light and dark at 1366 px, plus the student dashboard, course, assignment, quiz, grades and calendar at 360 px; then `tests/a11y-extra.mjs`: no horizontal page scroll at 320 px with the WCAG 1.4.12 text-spacing overrides and a Hindi pseudo-locale, no clipped focus rings, focus not hidden at 683 x 384 and 320 x 256, no looping or long animation under reduced motion, and in **both themes**: every focus indicator (an outline, or a ring-like box-shadow) at least 3:1 against the colour next to it (**focus-contrast**), and every visible text field, select, textarea and file button showing its edge at 3:1 against the surface (**field-border**). axe checks neither of the last two. Known pre-existing findings may be listed in `tests/a11y-baseline.json` (it is empty: the redesign fixed all of them). `A11Y_EXTRA=0` skips the extra checks. |
| Performance | `npm run test:perf` (not a CI gate) | measures LCP, CLS, transfer and font bytes on a throttled phone profile; compare before and after a visual change (budget: no more than 10% worse, at most 100 KB of fonts) |

After any CSS token edit, delete `.next` before `npm run build` (stale CSS cache) and search the built CSS for the new token.

## 9. Not built yet

- **Animations (DESIGN_PLAN §11.1):** only press feedback is built (buttons and button-styled links scale to 0.98 while pressed, `scale` over `--dur-instant`), and menus and dialogs keep their existing 120 ms pop. Still to build: the sidebar collapse/expand control (cookie), the More sheet slide and scrim, dialog fade-and-scale with a quicker close, the sliding tab indicator, the accordion height animation, toast slide-in, and the page fade.
- **Preferences:** "pin course order" (§7 Phase 5) is not built. Preferences live in cookies, so they are per browser, not per account.
- From phases 1b-3: the tab bar's icon-only mode at Android font scale 2.0; a "Notifications" entry in the More sheet; the collapsed week's score summary ("Quiz 1 · 4/5"); points on Up next and course cards; an instant (client-side) week count after ticking; quiz extra time (Dev 1, SPEC-7) and its intro-card line; the quiz confirmation sheet (the native `confirm()` stays, because the suites drive it through dialog events); "Add to calendar" on the locked intro; the assignment's submit confirmation sheet and text autosave; "unread" feedback on Grades (needs a read flag, i.e. a migration); category rows on the Grades page (the course page's Grades tab shows them). Anek Latin is not loaded (Geist only).
- **Instructor pages:** the outline editor's drag handles still have no "Move up/down" menu alternative beyond the existing arrow buttons; no separate grading-queue page (the dashboard links to the assignment with the oldest submission).
- **Manual passes** (keyboard-only, NVDA, TalkBack, Edge Contrast themes, 200/400% zoom, Android font scale) are not done; only automated checks back this file.
