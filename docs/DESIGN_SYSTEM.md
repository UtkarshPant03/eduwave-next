# eduWave design system: "Bright Notebook"

This is the reference for building eduWave screens. It describes **what is in the code today** (redesign phases 0, 0.5 and 1a, version 4.5.0 in progress). The full plan, its evidence and the later phases are in the team's design plan (`p3-team/design/DESIGN_PLAN.md`; §7 is the implementation plan and §11 the owner's decisions). When this file and the code disagree, the code is wrong or this file is out of date: fix one of them in the same change.

**The idea in one line:** warm paper surfaces, one cobalt primary for actions, links and focus, a colour for each course, and status colours that always come with an icon and words.

**Owner decisions that apply now:**
- Vibrant intensity is the default for every role, staff included. A Calm setting is planned (Phase 5, stored in a cookie read by the server layouts); it is **not built yet**.
- Geist and Geist Mono only. No display font and no Devanagari web font are loaded; Hindi text in content uses the system font.
- The university logo goes on the sign-in panel beside eduWave once the official files and usage rules arrive. Until then there is no logo, only the eduWave mark (a comment marks the place in `app/login/page.tsx`).

## 1. Where things live

| What | File |
|---|---|
| Token values (single source, copied from `p3-team/design/tokens/bright-notebook.tokens.json`) | `src/lib/tokens.json` |
| CSS variables, Tailwind mapping, course palettes, focus, motion, forced-colours and short-viewport rules | `src/app/globals.css` |
| Shared components (Button, Badge, CourseChip, Progress, IconChip, StatTile, Card, fields) | `src/components/ui.tsx` |
| Course colour keys (client-safe) | `src/lib/course-keys.ts` |
| Course colour labels, palettes, colour-vision remapping | `src/lib/course-colors.ts` |
| Token test (contrast, colour-vision distance, CSS matches JSON) | `tests/unit/tokens.test.ts` (part of `npm run test:unit`) |
| Design guard (no `text-white`, no inline course colours, square chips) | `scripts/check-on-colour.mjs` (`npm run lint:design`, in CI) |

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
- Older code still uses alpha tints such as `bg-success/10` (39 uses in 18 files). They are replaced by tint/ink pairs in Phase 1b; don't add new ones.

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
- **Not built yet:** course patterns (wave, dots, ...) on headers, and the tinted course hero (Phase 2).

## 4. Shape, elevation, radius

- **Shape rule:** status is a **pill** (`rounded-full`) with an icon and a 1 px status-colour border (`Badge`). Course identity is a **square code chip** (`CourseChip`, `rounded-chip`). `lint:design` rejects `rounded-full` on a `CourseChip`.
- **Elevation:** `shadow-e1` on cards and tiles, `shadow-e2` for a current or hovered card, `shadow-e3` for menus and dialogs. In dark mode elevation comes mostly from the surface step plus border. No glass, no `backdrop-filter`.
- **Radius:** new semantic utilities `rounded-chip` (4 px), `rounded-control` (10 px), `rounded-card` (14 px), `rounded-sheet` (20 px). The older `rounded-lg/xl/2xl/3xl` keep their 6/8/10/12 px overrides (about 130 uses depend on them) until the Phase 1b codemod; use the semantic names in new code.

## 5. Components (`src/components/ui.tsx`)

| Component | Use | Notes |
|---|---|---|
| `Button` / `buttonClass(variant, size)` | actions; `buttonClass` styles links as buttons | Variants `primary` (filled, transparent border), `secondary` (input-border outline), `danger` (outline, red text, tint on hover), `ghost`. Sizes `sm`, `md` (44 px tall on phones, 40 px from `sm`), `lg` (48 px, for the one main action on a phone screen). Labels may wrap below 640 px so they never push the page sideways; one line from `sm` up. |
| `Badge` | status | `tone`: `neutral`, `accent`, `success`, `warning`, `danger`. Success, warning and danger get a default icon (check, clock, alert); pass `icon={<Icon aria-hidden />}` to choose another or `icon={false}` when the words alone are the status. Badges wrap (no `nowrap`) so long text reflows at 320 px. |
| `CourseChip` | course identity | `code` and `color` (stored or display key). Square, mono, solid course colour; `nowrap` because a code is a short token. |
| `Progress` | completion and scores | 8 px bar on `bg-track`; the fill is a `scaleX` transform; `course` colours the fill with that course's solid. The percentage is always shown as text next to the bar. Replaced the ring on the quiz result and the assignment score. |
| `ProgressRing` | course progress in the course header | Kept until the Phase 2 progress card (the e2e suite reads its "Course progress: N%" name). Track and fill use `--track` and `--primary`. |
| `IconChip` | icon in a tinted square | `tone`: `accent` (primary tint/ink), `brand` (primary fill), `success`, `warning`, `danger` (tint/ink), `neutral`. |
| `StatTile` | one headline number | `tone` now colours the icon chip (it did nothing before). |
| `Card` | sections | `shadow-e1`, hairline border. |
| `Input`, `Select`, `Textarea` | fields | `border-border-input` (3:1), primary border plus ring on focus. |
| `Tabs` (`components/client/tabs.tsx`) | course tabs | Below 640 px a segmented control that wraps into rows, so all tabs stay visible at 320-360 px; from `sm` up underline tabs with a 3 px primary underline. Active: weight 700 plus the underline or a surface fill with a primary border, never colour alone. The ARIA tabs pattern (`role=tablist/tab`, `aria-selected`, arrow keys) and the full labels are the same at every width (the test suites depend on them). |
| Sidebar navigation | main nav | Active item: primary tint, weight 700, a 3 px primary bar and `aria-current="page"`. |
| `Logo` | brand | `compact` hides the wordmark visually below 400 px (it stays the link's accessible name) so the phone app bar fits one row. |

Other components adopted the tokens: the notification count badge is primary (red is kept for overdue and incorrect) at 12 px; the completion tick uses `on-success`; the publish switch has an outlined off state; quiz options use the input border, and the picked option has a 2 px primary border on the primary tint; the catalogue department filter uses the primary fill for the pressed button.

## 6. Focus, motion, forced colours, short viewports

- **Focus:** every focusable element gets `outline: 2px solid var(--ring); outline-offset: 2px` from the base layer, so the ring always has a 2 px gap that shows the surface and never touches a fill. Inside a container that clips (a scrolling tab list, a full-width row in a rounded card) use the **inset ring**: `focus-visible:outline-offset-[-4px]`. Scrolling containers that hold focusable items need padding for the ring (the sidebar nav has `p-1`). `tests/a11y-extra.mjs` fails if an ancestor clips a focus ring.
- **Motion:** duration tokens `--dur-instant` 100 ms, `--dur-quick` 160 ms, `--dur-base` 220 ms, `--dur-slow` 320 ms; easings `--ease-out`, `--ease-in`. Animate `opacity` and `transform` only. Nothing runs longer than 400 ms or loops on study screens. Under `prefers-reduced-motion: reduce` every animation and transition ends at once, nothing loops (skeleton pulse and spinners included) and smooth scrolling is off. Reduced motion removes motion, never content.
- **Forced colours (Windows Contrast themes):** filled controls carry a transparent border so the system draws their edges. Hook classes: `ew-fill` (bar fills become `Highlight`), `ew-track` (tracks get a `CanvasText` border), `ew-active-bar` (the active nav bar), `ew-today` (the calendar's today marker); the active nav item and selected tab get a `Highlight` outline. **Checked only by reading the CSS so far**; the manual Edge Contrast-theme pass is still to do.
- **Short or zoomed viewports (`max-height: 500px`):** the app bar (`ew-sticky`) stops being sticky so content keeps the screen. `scroll-padding-top` keeps focused elements clear of the sticky header otherwise.
- `::selection` uses `--selection` with foreground text.

## 7. Copy and layout rules adopted so far

- Separate inline facts with a gap, not `·` characters, so nothing dangles when a row wraps (catalogue cards, course cards).
- Course cards: the code chip on its own line (with any status badges), the title, then credits, instructor and enrolment. No term (every card on a page shares it).
- Markdown descriptions shown on cards go through `plainText()`.
- Short tokens that must not split (`O · 90%`, course codes) are `nowrap`; everything else wraps.
- Gradebook column headings wrap onto two lines, then clip with the full title in `title`.
- Student dashboard "Upcoming deadlines" also lists assignments whose deadline passed but whose late window is still open and that the student hasn't submitted ("Late window open" badge plus "late submissions accepted until ..."). Read-only: the submission rules are unchanged.
- Phone calendar agenda: in the current month it starts at today; earlier days are behind "Show earlier this month". Today is marked with a sun circle with a sun-ink ring and the word "Today" (and "(today)" for screen readers in the grid).

## 8. Checks

| Check | Command | What fails it |
|---|---|---|
| Token test | `npm run test:unit` | any pairing below its WCAG minimum in either theme; a course solid within 10 CIEDE2000 of the primary under normal, protan or deutan vision; a status tint within 10 CIE76 of a course tint; an unlisted colour-vision conflict; `globals.css` values that differ from `tokens.json` |
| Design guard | `npm run lint:design` (CI) | `text-white` or literal white text, `coverFor(` outside `course-colors.ts`, `rounded-full` on a `CourseChip` |
| Accessibility | `npm run test:a11y` | axe-core **WCAG 2.0/2.1/2.2 A and AA** (serious or critical) on every main page, three roles, light and dark at 1366 px, plus the student dashboard, course, assignment, quiz, grades and calendar at 360 px; then `tests/a11y-extra.mjs`: no horizontal page scroll at 320 px with the WCAG 1.4.12 text-spacing overrides and a Hindi pseudo-locale, no clipped focus rings, focus not hidden at 683 x 384 and 320 x 256, no looping or long animation under reduced motion. Known pre-existing findings may be listed in `tests/a11y-baseline.json` (it is empty: the redesign fixed all of them). `A11Y_EXTRA=0` skips the extra checks. |
| Performance | `npm run test:perf` (not a CI gate) | measures LCP, CLS, transfer and font bytes on a throttled phone profile; compare before and after a visual change (budget: no more than 10% worse, at most 100 KB of fonts) |

After any CSS token edit, delete `.next` before `npm run build` (stale CSS cache) and search the built CSS for the new token.

## 9. Not built yet (later phases)

Phase 1b: type scale in rem (H1 2 rem, a 12.5 px floor; 120 `text-xs` and 11 `text-[10px]/[11px]` sites still below it), removing the 8 `tracking-tight` uses, the radius codemod, replacing the 39 alpha tints, `PageHeader` display H1, `Empty` with a solid border, the neutral avatar ramp. Phase 2: the student dashboard layout (Up next, Coming up, Continue), course patterns and the tinted course hero with a progress card, bottom navigation on phones, the check-mark animation, `lib/motion.ts`. Phase 3: native quiz option inputs, timer announcer, assignment receipt with the sun highlighter, grades page, calendar refinements. Phase 4: sign-in and landing with the university logo, instructor pages. Phase 5: the Calm intensity setting (cookie, rendered by the server layouts), Save-Data handling, a pseudo-localisation page.
