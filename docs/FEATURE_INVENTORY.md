# Feature inventory

Verified on 2026-11-27 against commit `ea1b9b3` by reading the code, the schema and the tests. Nothing was taken from documentation alone.

**Status key:**

| Status | Meaning |
|---|---|
| **Verified** | Fully implemented and covered by automated tests |
| **Implemented** | Implemented, but insufficiently tested |
| **Partial** | Partially implemented |
| **UI only** | Interface exists, backend incomplete |
| **Broken** | Exists but doesn't work |
| **Missing** | Not built |

Roles: **A** admin · **I** instructor · **S** student. "Tests" names the suite that exercises the feature: e2e, stab(ility), sec(urity), db(-integrity) or a11y.

## Identity and access

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Sign-in with email or student ID; generic errors | all | `actions/auth.ts` `login`, `/login` | users, sessions | e2e | **Verified** | — |
| Sessions (hashed token, 7-day expiry, revocation, rotation on password change) | all | `lib/auth/session.ts` | sessions | e2e, sec | **Verified** | No idle timeout (absolute only) |
| Lockout and rate limits | all | `lib/auth/throttle.ts` | login_throttle | e2e | **Verified** | Targeted lockout is an accepted risk |
| Forced change of issued passwords | all | `dal.ts` `requireUser` | users.must_change_password | sec | **Verified** | — |
| Self-service password reset | — | — | — | — | **Missing** | Admin reset only. Needs reset tokens by email (Phase 6) |
| Institutional SSO (OIDC/SAML) | — | — | — | — | **Missing** | Graphic Era IdP details unknown (decision D2) |
| Roles: admin / instructor / student personas + course-staff capabilities | all | `users.role`, `dal.ts`, `capabilities.ts` | users, course_staff | e2e, sec, institution | **Verified** | Course-level roles are done; department-level roles (HOD, department admin) are Phase 2b |
| Profile, sessions list, sign out other devices | all | account page | users, sessions | — | **Implemented** | — |
| Audit log (append-only, actor, trusted IP, filter, pagination) | A | `lib/audit.ts`, `/admin/audit` | audit_log | e2e, sec, db | **Verified** | — |

## Institution and administration

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| User create, CSV import, reset, deactivate | A | `actions/admin.ts`, `/admin/users` | users | e2e | **Verified** (import: **Implemented**) | No Excel import. Import is CSV only and not covered by tests |
| User list: search, role filter, pagination | A | `/admin/users` | users | e2e | **Verified** | — |
| Course create (code, term, credits, department, instructor, weeks) | A | `createCourse` | courses, sections | e2e | **Verified** | Department and term are free text. No academic hierarchy |
| Publish / hide course | A, I | `setCoursePublished`, settings | courses.published | sec | **Verified** | An instructor can override an admin's hide (accepted risk SEC-16) |
| Departments, programmes, sessions, terms, batches, class sections; per-term section placement | A | `/admin/structure`, `actions/institution.ts` | institution tables (0003) | db, institution | **Verified** (4.1) | Create-only; no rename, deactivate or bulk CSV upload |
| Course staff: coordinator, instructor, TA; capability-based permissions | A, I | `capabilities.ts`, `access.ts`, `/admin/courses/[id]` | course_staff | unit, institution, sec | **Verified** (4.1) | Staff managed by admins only |
| Course offering linked to department and term; enrol whole linked sections | A | `/admin/courses/[id]`, `enrolLinkedSections` | courses.department_id/term_id, course_sections | institution | **Verified** (4.1) | No automatic re-sync when placements change |
| Department-scoped administration (department admin, HOD, dean) | A, I | `auth/scope.ts`, `/instructor/department/*`, "Department roles" | role_assignments | institution (incl. crafted cross-department calls) | **Verified** (4.2) | Deans are department-scoped (no school/faculty level) |
| Edit structure: rename, term dates, deactivate departments and programmes | A, dept | `StructureView` edit rows | — | — | **Implemented** (4.2) | Not directly covered by browser tests |
| Coordinators manage course staff | I (coordinator) | course page staff card | course_staff | institution, unit | **Verified** (4.2) | — |
| Admin course detail (academic links, staff, sections) | A | `/admin/courses/[id]` | — | institution, a11y | **Verified** (4.1) | Title, code and credits are still edited by staff on the course settings page |
| Reports (participation, activity, grades) | — | — | — | — | **Missing** | Only per-course gradebook CSV and quiz CSV |
| Backup / restore (database level) | A (ops) | `scripts/backup.ts`, `restore.ts` | all | manual (PGlite and PostgreSQL) | **Verified** (manually) | No per-course backup or duplication |

## Courses and content

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Weekly sections: add, rename, reorder, delete | I | `actions/instructor.ts` | sections | e2e | **Verified** | Position race fixed in 4.0.1 |
| Resources: web link, file (8 MB, allow-list, magic bytes, OOXML check) | I, S | `addResource`, `/files/[id]` | resources, files | e2e, sec | **Verified** | Single file per material (folders: 4.10, below). No book or embedded video |
| Pages (Markdown, shown inside the course), folders (several files, one by one or as a ZIP), labels (heading in the outline, no completion) | I, S | `ContentItemForm`, `actions/resources.ts`, `data/content.ts`, `/instructor/courses/[id]/items/[itemId]`, `/student/courses/[id]/items/[itemId]`, `/folders/[id]/zip`, outline | resources.kind/body (shape CHECK, kind fixed), resource_files (+ cleanup trigger), label triggers | unit (indirect), scripted DB check, dev smoke | **Built, in QA** (4.10) | Pages/folders use completion and restrictions; labels can be restricted, never complete, don't count for progress. Folder: 20 files and 8 MB per upload, 50 per folder; ZIP store-only. No browser suite yet |
| Participation and activity reports: per student (last access, views, downloads, submissions, attempts, posts) and per activity (opened, completed, who didn't); section/group filters; CSV | I (`grade.view`) | `/instructor/courses/[id]/reports` (+ `/export`), `data/reports.ts`, `recordActivity` | activity_events (append-only for edits; purge script) | dev smoke | **Built, in QA** (4.10) | Events from 4.10 on, students only; views deduped per 10 minutes; retention manual (D7, `db:purge-activity`). No browser suite yet |
| Catalogue and self-enrolment with key | S | `/student/catalog`, `enrolWithKey` | enrollments | e2e | **Verified** | Catalogue not paginated |
| Enrol and unenrol by ID/email list | I | `enrolStudents` | enrollments | e2e (indirect) | **Implemented** | No enrolment of a whole section or batch (needs Phase 2) |
| Completion: manual ticks; automatic on submission | S | `setCompletion`, `doneCount` | completions | e2e, db | **Verified** | Default behaviour since 4.7 (unchanged) |
| Completion conditions (manual, viewed, submitted, graded, minimum grade) | I, S | `/instructor/courses/[id]/access/[targetId]`, `saveCompletionRule`, `lib/completion.ts`, `data/availability.ts`, `/student/courses/[id]/open/[itemId]` | activity_completion_rules, activity_views | unit | **Built, in QA** (4.7) | Released grades only; completion derived from evidence with its time (not stored). "Viewed" counts visits through eduWave only. No browser or db test yet |
| Restrict access (dates, completion, grade; all/any; greyed or hidden) for activities and sections | I, S | `saveRestriction`, `RestrictionEditor`, `studentItemAccess`, `studentActivityGate`, outline, calendar, gradebook, file route, student actions, notifications | access_restrictions, access_conditions (triggers: same course, kinds, no cycles) | unit | **Built, in QA** (4.7) | Staff bypass. Cycles refused on save only (a later section move can create one; fails closed). Hidden items still count in the staff gradebook. No browser or db test yet |
| Course completion (required activities, minimum total) and report with CSV | I, S | `saveCourseCompletion`, `data/course-completion.ts`, `/instructor/courses/[id]/completion` (+ `/export`), student course page | course_completion_settings, course_completion_items, course_completions (append-only) | unit | **Built, in QA** (4.7) | Recorded once, lazily (course page or report view); with a minimum total the time is when the server noticed. No browser or db test yet |
| Course progress indicators | S | dashboards, course hero | — | e2e | **Verified** | — |
| Course categories, formats, duplication, import | — | — | — | — | **Missing** | Optional |

## Assignments

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Create and edit; Markdown instructions; due date; late window; max points | I | `create/updateAssignment` | assignments | e2e, stab | **Verified** | No separate cut-off date (late window acts as one) |
| Submit text and/or one file; resubmit until graded | S | `submitAssignment` | submissions, files | e2e, sec | **Verified** | Superseded by the rows below (4.5) |
| Several files per submission (per-assignment maximum 1–20); each file validated; 8 MB per upload in total | S, I | `submitAssignment`, `checkUploads`, assignment form | assignments.max_files, submission_files | unit | **Built, in QA** (4.5) | All files of one upload share 8 MB (9 MB request limit) |
| Submission history: every (re)submission is a read-only version; latest is graded; files of the latest version can be kept | S, I | `submitAssignment`, `VersionHistory` | submission_versions, submission_files (append-only) | unit (limits), dev smoke | **Built, in QA** (4.5) | No reopening of a graded submission (optional, not built) |
| Feedback files (graders incl. TAs); student sees them once graded; others 404 | I, S | `addFeedbackFiles`, `removeFeedbackFile`, `getFileForUser` | feedback_files | dev smoke | **Built, in QA** (4.5) | Not tied to a version; not versioned |
| Download all latest submissions as ZIP (folder per university ID, manifest CSV) | I | `/instructor/assignments/[id]/download`, `lib/zip.ts` | — | unit (ZIP, names) | **Built, in QA** (4.5) | Store-only, no ZIP64; graders only |
| Grading with feedback text; max enforced; concurrency-safe; history | I | `gradeSubmission` | submissions, grade_events | e2e, stab, db | **Verified** | No anonymous marking (feedback files and bulk download: 4.5; release: 4.6; group assignments: 4.8; rubrics, guides and workflow: 4.9, below) |
| Graded work protected from deletion | I | `deleteActivity`, RESTRICT | — | stab, db | **Verified** | — |
| Group sets, groups and members (enrolled students only, one group per set); create, rename, delete, add/move/remove members; TAs read-only | I | `/instructor/courses/[id]/groups`, `actions/groups.ts`, `data/groups.ts` | group_sets, course_groups, group_members (composite FKs, UNIQUE) | unit (splits), dev smoke | **Built, in QA** (4.8) | Membership changes audited (`groups_changed`), no history table. No self-sign-up (out of scope) |
| Generate groups: one per linked class section, or random split into N groups / groups of at most N | I | `generateGroups`, `lib/groups.ts` | — | unit, dev smoke | **Built, in QA** (4.8) | Always creates a new set; students not placed in a linked section for the course term are left out (reported) |
| Students see their own groups and fellow members only | S | student course page (`studentGroups`), group assignment page | — | dev smoke | **Built, in QA** (4.8) | No browser test yet |
| Group assignments: one submission per group, any member submits, versions record the submitter; members see submission, versions, grade, feedback | S, I | `submitAssignment` → `lib/group-work.ts`, `studentGroupWork`, student assignment page, `getFileForUser` (group files) | group_submissions, submission_versions (group_submission_id, submitted_by), submissions (group_submission_id) + triggers | dev smoke, scripted DB check | **Built, in QA** (4.8) | Students in no group can't submit (told to contact staff). Moving groups never moves work (old group's submission stays theirs, read-only) |
| Group grading: same grade for every member; individual grade with a reason; history kept; gradebook shows each member's grade | I | `gradeGroupSubmission`, `setMemberGrade`, `GroupGrading` | group_submissions, submissions.individual_grade, grade_events.reason | dev smoke | **Built, in QA** (4.8) | Joining after grading gives no grade until regraded. No feedback files on the group card. Dashboard queue lists members individually |
| Filter grading page and gradebook by group | I | assignment page and course page `?group=`, `GroupFilter` | — | dev smoke | **Built, in QA** (4.8) | CSV export not filtered |
| Restrict access: member of a group / of any group in a set | I, S | `saveRestriction`, `RestrictionEditor`, `data/availability.ts` | access_conditions.group_id / group_set_id (composite FKs) | unit, dev smoke | **Built, in QA** (4.8) | Follows current membership |
| Rubrics (criteria × ordered levels) and marking guides (criteria with a maximum score); versioned, frozen once used; students see them before submitting | I, S | `/instructor/assignments/[id]/marking`, `SchemeEditor`, `saveMarkingScheme`, `removeMarkingScheme`, `data/marking.ts`, student assignment page | marking_schemes, marking_criteria, marking_levels + triggers | unit, scripted DB check, dev smoke | **Built, in QA** (4.9) | Individual assignments only. Needs `course.manage`. Audited (`marking_changed`) |
| Marking with a rubric or guide: per-criterion level/score and comment, grade = sum scaled to the maximum (nearest whole point, halves up), history in grade_events | I | `markSubmission`, `MarkingFields`, `lib/marking.ts` | marking_results (composite FKs), submissions.marking_scheme_id, grade_events | unit, scripted DB check, dev smoke | **Built, in QA** (4.9) | Results keep the latest marking only. Plain points refused while a scheme is attached. Grade = scaled sum is an app rule |
| Marking workflow: not marked → in marking → in review → ready for release → released; TAs up to ready, `course.manage` releases (one or all ready); history; students notified on release | I, S | `setMarkingWorkflow`, `setMarkingState`, `releaseReadySubmissions`, grading page | assignments.marking_workflow, submissions.marking_state, marking_events (trigger, append-only) | unit, scripted DB check, dev smoke | **Built, in QA** (4.9) | Individual assignments only. Released is final. Switching off refused while graded work is unreleased |
| Unreleased marks never reach the student (item release AND, with the workflow, submission release): page/RSC, gradebook cells and totals, completion/grade conditions, feedback files, notifications | S | `gradeVisibleToStudent`, `getAssignmentForStudent`, `gradebook(…, "student")`, `loadEvidence`, `getFileForUser` | — | unit, dev smoke (page + RSC) | **Built, in QA** (4.9) | Staff gradebook and CSV show all grades (staff only). No browser suite yet |

## Quizzes and examinations

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Builder: question types single choice, multiple answer (all-or-nothing), true/false, short answer, numerical (± tolerance); points per question; explanations, reorder, duplicate | I | `quiz-builder.tsx`, `question-fields.tsx`, `createQuiz`, `lib/questions.ts` | quizzes, questions (type, points, key columns; shape CHECK) | e2e (single choice), unit (types) | **Built, in QA** (4.4) | No essay/manual grading, matching or partial credit. New types have unit tests and a dev smoke check only; no browser suite yet |
| Server timer, deadline, auto-submit, abandoned-attempt scoring; optional open date | S | `quiz-engine.ts`, `startAttempt` | attempts, quizzes.opens_at (+ trigger) | stab, db | **Verified** (open date: **Built, in QA**) | No grace or "must submit" policy choice |
| Attempts: 1–10 per quiz (default 1), grading method highest/average/first/last; one open attempt at a time | S, I | `startAttempt`, `gradedResult` | attempts.attempt_number (unique per quiz+student), partial unique index, triggers | db (second attempt refused at max 1), unit | **Built, in QA** (4.4) | Average is stored to 2 decimals. Per-student/group extra attempts: overrides (4.10, below) |
| Quiz overrides (time limit, opening, deadline, attempts) and assignment extensions (due date, late window) per student or group, with reason and history | I (`course.manage`), S | `/instructor/courses/[id]/overrides`, `actions/overrides.ts`, `data/overrides.ts`, `lib/overrides.ts`, quiz engine, student quiz/assignment pages, outline, calendar, gradebook | quiz_overrides, assignment_extensions, override_events (trigger, append-only), `eduwave_quiz_override()`/`eduwave_assignment_extension()`, attempt trigger | unit, scripted DB check, dev smoke | **Built, in QA** (4.10) | TAs can't grant them. Own override wins, else the most generous group's. Answer saving and assignment windows are server checks. Staff grading page/ZIP manifest/staff calendar show items' own dates. No browser suite yet |
| University-wide quiz extra time per student (SPEC-7 7a): a time multiplier (1.01–3.00) with an optional staff note and a reason; combined with course overrides as ceil((course override ?? quiz limit) × multiplier), never past the deadline | A (`accommodation.manage`), I (sees it), S (sees only that it applies) | `/admin/users/[id]`, `actions/accommodations.ts`, `lib/auth/accommodations.ts`, `data/accommodations.ts`, `lib/overrides.ts` (`effectiveTimeLimit`), `quizForUser`, `finalizeExpiredAttempts`, quiz results and Overrides pages, student quiz page, outline | student_accommodations, accommodation_events (trigger, append-only), `eduwave_effective_time_limit()` | unit (+8), test:db (+17), test:security (+3) | **Built, in QA** (4.10, 2026-12-07) | Administrators only by default (HOD/dean: grant the capability; no UI for them yet). Students see only "extra time applies"; TAs see the multiplier, `course.manage` the note, only `accommodation.manage` the reason and history. Student not notified of changes |
| Review options: what students see right after an attempt and after the quiz closes (score, responses, marks, correct answers, explanations) | I (`course.manage`), S | `QuizReviewCard`, `saveQuizReview`, `lib/quiz-review.ts`, `getStudentQuiz`, gradebook, `courseActivities` | quizzes.review_immediate, review_after_close | unit, dev smoke | **Built, in QA** (4.10) | Defaults = pre-4.10 behaviour. "After close" = latest deadline of anyone + grace. Unreleased grades still hide everything but responses. No browser suite yet |
| Random slots: N questions from a bank category, drawn per attempt | S, I | `chooseQuestions`, `writeQuizContent` | quiz_slots, questions.slot_id | unit | **Built, in QA** (4.4) | Pool copied when the quiz is saved; least-used questions preferred, but different picks are not guaranteed |
| Per-student question and option shuffling | S | `buildLayout` | attempts.layout | e2e | **Verified** | — |
| Answer-key protection (until deadline plus grace) | S | `getStudentQuiz` | — | e2e | **Verified** | Configurable per quiz since 4.10 (review options); the default is unchanged |
| Transactional answers and finalisation; frozen questions | S, I | locks + triggers | — | db (concurrent) | **Verified** | — |
| Analytics (distribution, per-question picks) and CSV export | I | `/instructor/quizzes/[id]` | — | e2e (export) | **Verified** | — |
| Question bank: per-course categories and tags, filters; copy from same-department courses | I (manage), TA (view) | `/instructor/courses/[id]/bank`, `actions/question-bank.ts`, `data/question-bank.ts` | question_categories, bank_questions | dev smoke only | **Built, in QA** (4.4) | Quizzes hold copies (snapshot): bank edits don't reach a saved quiz unless it is re-saved before anyone starts. No import/export (GIFT, Moodle XML), no question versioning |
| Manual grading, negative marking | — | — | — | — | **Missing** | Phase 3 |
| AI-drafted questions (Ollama) | I | `aiDraftQuestions` | — | — | **Implemented**, off by default | Prompt said "school students" (fixed in Phase 0). Not re-tested against a model |

## Gradebook

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Course gradebook (students × items), totals, letter scale | I, S | `lib/data/gradebook.ts`, `lib/grading.ts` | courses.grade_total_method, grade_bands | e2e, unit | **Verified** (points mode); 4.6 changes **built, in QA** | 4.6: total method per course (points default, or weighted categories); scale stored per course (default 10-point, back-filled; new courses by trigger) |
| Weighted categories | I | setup page, `saveGradebookSetup`, `saveGradeItems` | grade_categories, assignments/quizzes.grade_category_id | unit | **Built, in QA** (4.6) | Weights total 100 (server); re-normalised over categories with counted items; uncategorised items refused in weighted mode. Not verified as a 0006 upgrade or on PostgreSQL |
| Grade scale editor | I | `saveGradeScale`, `GradeScaleEditor` | grade_bands | unit (validation) | **Built, in QA** (4.6) | Server checks minimums strictly descending, band at 0, unique letters, points ≥ 0; a letter used by a course override can't be removed (FK) |
| Student grades page with GPA | S | `/student/grades` | — | e2e | **Verified** | "GPA" is provisional, grade points from each course's scale (4.6). Credit-weighted? Policy to confirm (D4) |
| CSV export with formula escaping | I | export route | — | e2e, sec | **Verified** | 4.6 adds category, release, category %, weighted total and "Overridden" columns (built, in QA) |
| Grade history (assignments) | I | grade_events | — | db | **Verified** | — |
| Overrides with history | I | `/gradebook/overrides`, `setItemOverride`, `setCourseOverride`, `removeOverride` | grade_overrides, grade_override_events (trigger, append-only; 0016: calculated value at each change) | — | **Built, in QA** (4.6) | Item: `grade.edit`; course total/letter: `course.manage`; reason mandatory (also for removal). Covered by `test:gradebook`, `test:gradebook-attacks` and `test:db`. Overrides don't notify students |
| Hidden grades and release | I, S | setup page, `gradebook(…, audience)`, `getAssignmentForStudent`, `getStudentQuiz`, `getFileForUser` | assignments/quizzes.grades_released | — | **Built, in QA** (4.6) | Per item, default released. Release needs `course.manage`. A graded-but-unreleased submission shows the student it can't be changed (status only). No browser test yet |

## Attendance

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Class sessions per course, optionally per class section; sheet with present, late, absent and excused; mark all present | I, TA | `actions/attendance.ts`, `/instructor/courses/[id]/attendance/[sessionId]` | attendance_sessions, attendance_records (0004) | attendance, db, a11y | **Verified** (4.3) | Sessions can't be edited or deleted in the interface. Staff aren't assigned to sections, so any marker on the course can mark any session |
| Per-student summary and percentages; class list; CSV export | I, TA | `attendance-panel.tsx`, `attendance/export` | — | attendance, unit | **Verified** (4.3) | No department-wide or programme-wide report yet |
| Configurable minimum and late credit per course; flag below minimum | I (course.manage) | settings card | attendance_settings | attendance, unit | **Verified** (4.3) | **No default minimum (D3).** No department-level default, condonation workflow or automatic alerts |
| Student's own attendance; correction requests with approval; notifications | S, I | `StudentAttendancePanel`, `requestCorrection`, `decideCorrection` | attendance_corrections | attendance (incl. crafted TA and student calls), db | **Verified** (4.3) | TAs can mark but not decide corrections |
| Append-only history of every mark and change | — | database trigger | attendance_events | db | **Verified** (4.3) | History isn't shown in the interface yet |

## Communication

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Course discussions: threads, replies, pin and lock (strict schema), delete | all | `actions/community.ts` | threads, posts | e2e, sec | **Verified** | Not paginated. No groups |
| Announcements (instructor) with notification and email | I | `createThread` | threads | e2e, stab | **Verified** | — |
| In-app notifications (summary polling) and optional SMTP email | all | `lib/notify.ts`, bell | notifications | e2e, stab | **Verified** | No full notifications page; no retention |
| Calendar of deadlines and live classes; phone agenda | all | `calendar-page.tsx` | derived | e2e | **Verified** | No custom or personal events; no iCal export |
| Course doubt chat (5.2): a student's private conversations with the course's staff (one shared inbox per course, `chat.reply` for coordinators, instructors and TAs); statuses waiting/answered/resolved, lock with reason; inbox filters and unread counts | I, TA, S | `actions/doubts.ts`, `data/doubts.ts`, `lib/doubts.ts`, `components/pages/doubt-page.tsx`, `components/client/doubt-chat.tsx` | doubt_conversations, doubt_messages, doubt_reads, doubt_events (0014) | unit (rules); manual DB-rule check | **Implemented** (5.2, in QA) | Admins, department managers, other courses' staff and other students get 404 (privacy). Polling (4 to 20 s), not push. No browser suite yet |
| Doubt messages: safe Markdown with code blocks (4,000 characters), up to 3 images/PDFs (metadata removed from images), a link to a course item the student can see, delete within 5 minutes with append-only history, 20 messages/min and 10 new doubts/hour | I, TA, S | `sendDoubtMessage`, `startDoubt`, `deleteDoubtMessage`, `lib/image-metadata.ts`, `/doubts/attachments/[id]` | doubt_messages, doubt_attachments (0014) | unit (metadata removal, delete rule) | **Implemented** (5.2, in QA) | Thumbnails are the full image scaled by the browser. PDF metadata kept. Messages can't be edited (by design) |
| Doubt notifications (batched per conversation, course code only) and unread badges (sidebar, course pages, dashboards) | I, TA, S | `notifyDoubt`, `markDoubtRead`, `/api/doubts/unread`, `doubts-badge.tsx` | notifications, doubt_reads | — | **Implemented** (5.2, in QA) | Badge polled every 60 s while the tab is visible |
| Student-to-student messaging, polls, feedback surveys, peer assessment | — | — | — | — | **Missing** | Phase 3/4, as needed (student-to-student messages are out of scope of 5.2) |

## Live classroom, whiteboard, AI

| Feature | Roles | Code | Data | Tests | Status | Issues / action |
|---|---|---|---|---|---|---|
| Schedule a live class (title, start, duration, section) | I | `scheduleLive` | live_sessions | — | **Implemented** | Not covered by e2e |
| Join a Jitsi room (random 96-bit name, opens 15 min early, enrolled students only) | I, S | `lib/live.ts`, course page | — | — | **Implemented** | Public meet.jit.si by default; no authentication or moderation; the joining window is enforced on the server since 5.0 (join route and student open route) |
| Join with a token on the university's own Jitsi (5.0): link made at click time, enrolled students (restrictions respected) and course staff only, one room, valid to the scheduled end + 15 min, staff as moderators (`live.moderate`) | I, TA, S | `/live/[id]/join`, `lib/jitsi/token.ts`, `lib/jitsi/server.ts` | — | unit (claims and signature verified with `jose`) | **Implemented** (5.0, in QA) | **Off by default** (D5: no server yet). Never tested with a real Jitsi server; unconfirmed points in DEPLOYMENT.md. Lobby is Jitsi server configuration. Admins get no token |
| Participant events from Jitsi (event_sync webhook): bearer secret, known rooms only, stored once, order-independent intervals, room-closed fill-in | — | `/api/live/events/[...event]`, `lib/jitsi/event-sync.ts` (adapter), `data/live.ts` | live_events, live_participation (0012) | unit; `npm run live:fake-events` (manual) | **Implemented** (5.0, in QA) | Static secret only (plugin can't sign). Lost events can't be recovered. Lobby time not reported. No browser suite yet |
| Session history per live class (start, end, who joined, join/leave times, total and in-class minutes, % of class), CSV; students see only their own | I, TA (attendance.mark), S | `/instructor/courses/[id]/live` (+ `[liveId]`, export), `StudentLiveParticipation` | live_participation | — | **Implemented** (5.0, in QA) | Says that capture needs the university's own Jitsi when not configured. No browser suite yet |
| Attendance proposed from a live class (staff-set minimum in minutes or %, no default), reviewed and saved through the attendance sheet | I, TA | `createAttendanceFromLive`, attendance sheet | attendance_sessions.live_min_* | unit (maths) | **Implemented** (5.0, in QA) | D3: no default minimum. Only time inside the scheduled class counts |
| Personal whiteboards: autosave, rename, delete, 2 MB scene cap, 50 per user | I, S | `actions/boards.ts`, Excalidraw | boards | — | **Implemented** | No real-time collaboration on personal boards (5.1 adds it for course boards). Not covered by e2e |
| Share a board read-only with a course | I | `shareBoard` | boards.shared_course_id | sec (indirect) | **Implemented** | Unchanged in 5.1 (personal boards only) |
| Course boards (5.1): created by staff with `course.manage`, view-only or collaborative for students; open to the course's staff and students of the published course only; all staff draw (`board.draw`), only `course.manage` renames, deletes, changes access; 50 per course | I, TA, S | `createCourseBoard`, `setBoardStudentAccess`, `saveBoard`, `lib/whiteboard/permissions.ts`, `data/shared.ts` (`getBoardForUser`, `listCourseBoards`) | boards.course_id, boards.student_access (0013) | unit (permissions); manual DB-rule check | **Implemented** (5.1, in QA) | Saves merged per element under a row lock (last writer wins per element; tombstones kept 24 h). A view-only student's crafted save is refused (server). No browser suite yet |
| Real-time collaboration on course boards through a self-hosted relay (`npm run relay`): token per board and user (5 min, renewed over the socket), view-only enforced by the relay, size/rate/connection limits, no secrets or user data in logs | I, TA, S | `scripts/whiteboard-relay.ts`, `lib/whiteboard/{relay,token,protocol,rate,relay-config}.ts`, `components/client/whiteboard-collab.ts`, `boardRelayToken` | — (relay stores nothing) | unit (tokens with `jose`; relay in-process with real Socket.IO clients) | **Implemented** (5.1, in QA) | **Off by default** (needs the relay and two settings). One relay instance only (no adapter). Not load-tested. Payloads TLS-protected, not end-to-end encrypted (policy question). Browser suite `test:whiteboard` (16 checks, two browser contexts, running relay; 2026-12-07) |
| Publish a snapshot of a course board to the course as a material (PNG, validated like any upload) | I | `publishBoardSnapshot` → `addResource` | files, resources | — | **Implemented** (5.1, in QA) | PNG only; not exercised in a browser by Dev 1 |
| Class whiteboard: a live class links a board of its course; "Open class whiteboard" next to the class in the outline | I, TA, S | `scheduleLive` (boardId), `setLiveBoard`, outline, live class page | live_sessions.board_id (0013) | manual DB-rule check | **Implemented** (5.1, in QA) | Link shown whenever the class isn't restricted for the student (not only inside the joining window) |
| AI tutor (general chat, streamed, rate-limited, 128 KB cap) | S | `/api/ai/chat`, `lib/ai.ts` | — | — (disabled path only) | **Implemented**, off by default | Not course-aware (no retrieval). Hidden unless `OLLAMA_URL` is set at build |

## Interface and platform

| Feature | Status | Notes |
|---|---|---|
| Design system: tokens, primitives, WCAG AA in light and dark | **Verified** (a11y) | Some one-off page classes; the settings colour swatches still use a gradient (fixed in Phase 0) |
| Responsive layouts; phone calendar | **Verified** (no overflow at 390 px on sampled pages) | Tablet not explicitly checked |
| Loading, error and not-found states per role | **Verified** | — |
| Command palette, theme toggle, study timer, to-do list | **Implemented** | — |
| Production configuration validation and startup refusal | **Verified** (5 probes) | — |
| CI (lint, typecheck, build, audit, PostgreSQL integrity, browser suites) | **Verified** (green on `ea1b9b3`) | — |
| Unit tests for pure logic (grading, quiz layout, CSV, env) | **Missing** | Logic is covered only indirectly by e2e (Phase 0/2) |
