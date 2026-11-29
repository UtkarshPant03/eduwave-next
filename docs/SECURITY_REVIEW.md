# Security review: institutional requirements

This reviews eduWave against the security requirements for a Graphic Era deployment. It does **not** repeat `SECURITY.md`, which covers the model, the fixed vulnerabilities and the accepted risks, or `PRODUCTION_AUDIT.md`, which covers finding history.

**Date:** 2026-11-29 (question bank rows updated after QA round 1 of 4.4) · **Commit:** `ea1b9b3` for the other rows · **Open critical/high findings:** none.

## Status by area

| Area | Status | Evidence / gap |
|---|---|---|
| Authentication | Strong for local accounts | bcrypt 12, lockout, generic errors, no enumeration (e2e, sec) |
| Session lifecycle | Good | Hashed tokens, absolute expiry, revocation, rotation on password change (sec). **Gap:** no idle timeout. Consider 2–8 h idle expiry for shared lab computers (policy D6) |
| Password storage | Acceptable | bcrypt; Argon2id upgrade path documented |
| Institutional SSO readiness | **Not ready** | No OIDC/SAML. The DAL design (one `getCurrentUser`) lets an OIDC login add a session without touching authorisation. Needs Graphic Era IdP details (D2) |
| Account recovery | **Gap** | Admin reset only. Self-service reset needs email tokens (Phase 6), or SSO makes it the IdP's job |
| Authorisation (roles) | Correct but **coarse** | Every action authorised server-side (sec, e2e). Three global roles, so scoped administration (department, section) is impossible today (A-01, Phase 2) |
| Role escalation / mass assignment | Tested | Admin actions require admin; moderation uses a strict schema (sec) |
| IDOR / cross-course | Tested | Ownership checks, 404s, UUID validation (sec, e2e) |
| Attendance boundaries | Tested (4.3) | A student's crafted `saveAttendance` call and a TA's crafted `decideCorrection` call are refused; students can request corrections only for their own marks; marks for students not enrolled in the course are refused by the database (`test:attendance`, `test:db`). **Not yet enforced:** limiting a marker to their own sections, because staff aren't assigned to sections (see roadmap) |
| Cross-section / cross-department | Tested (4.2) | A department admin's crafted calls against another department's course (unlink section, remove staff, enrol) are refused, and their department page returns 404. A TA can't change a course; a non-coordinator instructor outside the department can't change staff; instructors and students can't call administrator actions (`test:institution`, 21 checks) |
| Assignment files, versions, feedback files, ZIP download | **Built, not yet tested by QA** (4.5) | Every uploaded file passes `checkUpload` (type, magic bytes, 8 MB) and files sent together stay within 8 MB. `keep` ids are accepted only if they are files of the student's own latest version (checked under the submission lock); the database also refuses a version file not uploaded by the submitting student or from another course. Feedback files: `addFeedbackFiles`/`removeFeedbackFile` require `grade.edit` on the submission's course; downloads by staff of the course, or by the owning student only once graded, else 404. ZIP download: `grade.edit` only (students 401, other courses 404), names sanitised (no separators, `.`/`..`, Windows device names), audited. Needs crafted-call, cross-course and ZIP-content tests (QA) |
| Question bank and quiz keys | Tested (4.4, QA round 1) | Bank actions require `course.manage` on the course (TAs: view only, via `course.view`). Department sharing: `sharedBankSource` 404s unless the source course has the same non-null department; the copy action re-checks it. Answer keys of every type (correct options, accepted answers, numerical values and tolerances) are sent to students only after the deadline plus grace; during an attempt the runner gets prompts, options and the student's own responses only. `saveAnswer` accepts only questions the current open attempt was given (also a database trigger). Crafted calls by a student, the TA, an instructor and an HOD of another department, and a signed-out visitor, plus page-source/RSC key-leak checks, parallel starts and double submits (`test:qbank`, 67 checks; `test:qbank-attacks`, 81 checks). Fixed in round 1: the database now also refuses an answer whose kind doesn't match the question type and any change to an attempt's number or quiz (`test:db`); a refused delete of a category that still holds questions (ON DELETE RESTRICT, SQLSTATE 23001) now returns a message instead of an error page; editing a started quiz's details works again while its questions and time limit stay locked |
| CSRF | Server Action Origin checks; SameSite=Lax | — |
| XSS | No raw-HTML sink; React elements only; CSP | `'unsafe-inline'` accepted (`SECURITY.md`) |
| SQL injection | Parameterised Drizzle queries; `sql.raw` only for static identifiers | Reviewed |
| Uploads / downloads | Validated and authorised | sec (fake OOXML, inline student PDFs, other students' files) |
| Rate limiting | Login, enrolment keys, posts, AI, password change | — |
| Sensitive data exposure | Errors carry only a digest; no secrets in the bundle | — |
| Logging / audit | Append-only audit log with actor and trusted IP; grade history; attendance history (4.3); gradebook override history (4.6, trigger-written, append-only) plus `grade_overridden` and `gradebook_changed` audit events | Closed in 4.6 (built, in QA): quiz and assignment overrides have history. Changing a quiz's grading method still changes the counted value without history |
| Dependencies | `npm audit --omit=dev`: 0; CI enforces it | — |
| Backup security | Backups contain personal data; documented as private and off-site | Encryption at rest is the operator's responsibility (document per D5) |

## Academic data protection

| Data | Who changed / what / when / previous / new | Approval | Status |
|---|---|---|---|
| Assignment grades | `grade_events` (grader, old, new, time) + `submissions.graded_by` | None | **Covered** |
| Quiz scores | Computed once by the server per attempt and never edited. 4.6: the value that counts can be overridden in the gradebook (`grade_overrides`); every override and removal is written by a trigger to `grade_override_events` (who, old, new, reason, when; append-only). With several attempts, the counted value is derived (grading method), never stored; changing the method after attempts exist changes the counted value without history. Attempt numbers can't be changed after insert (database trigger), so "first"/"last attempt" can't be rewritten by a direct database write | Item overrides: `grade.edit`; course totals: `course.manage`; reason mandatory | **Covered** (4.6, in QA) |
| Gradebook settings (method, categories, weights, scale, release) | `gradebook_changed` audit events (who, when, summary); no per-field history | `course.manage` | Partly covered (audit summary only) |
| Restricted activities (4.7) | Hidden items are dropped on the server before rendering (course page, RSC payload, calendar, dashboard, student gradebook views, completion card, notifications); greyed items carry title and reason only. Access re-checked on the server for activity pages (hidden = 404), resource downloads, the open/join route, quiz start and answer saves, assignment submission and ticks; staff bypass. Restriction changes audited (`access_changed`); course completions append-only | `course.manage` | Built (4.7), needs QA (page source / RSC payload, crafted Server Action calls) |
| Groups and group grades (4.8) | Group grades and individual grades write `grade_events` per member (individual: with a mandatory reason in `grade_events.reason`); group changes audited (`groups_changed`). Students see only their own groups; group submission files readable only by members whose work is that submission (and not while the assignment is restricted for them). Membership, submission links and versions are checked by the database (0009) | Groups: `course.manage` (TAs read-only); grading: `grade.edit` | Built (4.8), needs QA (crafted Server Action calls: TA changing groups, student submitting for another group, reading another group's files; RSC payload of the student pages) |
| Rubrics, marking guides and marking workflow (4.9) | Marking with a scheme writes the results, the (scaled) grade and a `grade_events` row in one transaction; the server refuses levels of another criterion, criteria of another scheme, schemes of another assignment and out-of-range scores, and the database refuses them too (composite FKs, trigger). Criteria and levels used for marking are frozen (triggers). Every state change is kept in `marking_events` (trigger, append-only). A student's grade, per-criterion results, feedback and feedback files are removed on the server unless the item is released and (no workflow, or the submission is released): assignment page and RSC payload, gradebook cells and totals, completion/grade conditions, file downloads, notifications | Scheme and workflow setup, releasing: `course.manage`; marking and moving states up to "ready for release": `grade.edit` (TAs) | Built (4.9), needs QA (crafted Server Action calls: TA releasing, foreign levels/criteria/schemes, student reading unreleased marks in page source, RSC, gradebook, files, notifications) |
| Unreleased grades | Grade, feedback, feedback files, quiz scores, answer key and marks are removed on the server for students (pages, file downloads, notifications) | `course.manage` releases | Built (4.6), needs QA (page source / RSC payload checks) |
| Attendance | `attendance_events`, written by a database trigger on every mark and change (who, old, new, reason); append-only | Correction request → approval by `attendance.approve` (instructor or coordinator, not TA) | **Covered** (4.3) |
| Enrolment | Audit events (`enrolment_added/removed`) | — | Covered |
| User accounts | Audit events with actor | — | Covered |
| Activities with student work | Deletion refused (RESTRICT) | — | Covered |
| Submission versions and their files | Append-only (database trigger); RESTRICT keys; earlier versions kept on resubmission | — | Covered (4.5) |
| Feedback files removed, bulk downloads | Audit events `feedback_file_removed`, `submissions_downloaded` (who, which course/assignment) | — | Covered (4.5) |
| Bank questions copied between courses | Audit event `bank_questions_copied` (who, how many, from which course to which) | — | Covered (4.4) |

## Security tests to add with each phase

| Phase | Tests |
|---|---|
| 2 (hierarchy and permissions) | Department admin can't manage another department; TA can't change grades unless granted; faculty limited to assigned courses or sections; role-assignment changes audited |
| 3 (attendance, question bank, gradebook) | Student can't mark their own attendance; instructor can't edit attendance outside their sections; correction history immutable; question bank isolated per course/department; grade overrides audited |
| 4 (live class, whiteboard) | Room tokens only for enrolled users; board collaboration only for permitted members |
| 5 (AI) | Retrieval never returns material from courses the user can't access (tested with two courses and two students) |
