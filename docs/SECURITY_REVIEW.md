# Security review: institutional requirements

This reviews eduWave against the security requirements for a Graphic Era deployment. It does **not** repeat `SECURITY.md`, which covers the model, the fixed vulnerabilities and the accepted risks, or `PRODUCTION_AUDIT.md`, which covers finding history.

**Date:** 2026-11-30 (assignment files row updated after QA round 2 of 4.5; question bank rows after QA round 2 of 4.4) · **Commit:** `ea1b9b3` for the other rows · **Open critical/high findings:** none.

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
| Question bank and quiz keys | Tested (4.4, QA round 2) | Bank actions require `course.manage` on the course (TAs: view only, via `course.view`). Department sharing: `sharedBankSource` 404s unless the source course has the same non-null department; the copy action re-checks it. Answer keys of every type (correct options, accepted answers, numerical values and tolerances) are sent to students only after the deadline plus grace; during an attempt the runner gets prompts, options and the student's own responses only. `saveAnswer` accepts only questions the current open attempt was given (also a database trigger). Crafted calls by a student, the TA, an instructor and an HOD of another department, and a signed-out visitor, plus page-source/RSC key-leak checks, parallel starts and double submits (`test:qbank`, 68 checks; `test:qbank-attacks`, 84 checks). Fixed in round 1: the database now also refuses an answer whose kind doesn't match the question type and any change to an attempt's number or quiz (`test:db`); a refused delete of a category that still holds questions (ON DELETE RESTRICT, SQLSTATE 23001) now returns a message instead of an error page; editing a started quiz's details works again while its questions and time limit stay locked. Fixed in round 2 (grading integrity, no access change): the instructor's numerical "Correct value" and tolerance are read with the same parser as the student's box (`parseNumberInput`), so `1,024` is 1024 on both sides and `1,5`/`0x10` are refused instead of becoming 1.5/16; a numerical answer the runner can't read is no longer counted as answered, and Submit/Finish names it and says what will be graded (the last saved value, or nothing). Limitation: when the timer runs out, the attempt is submitted with the last saved value without a prompt (the warning under the box says so) |
| Assignment files, versions, feedback files, ZIP download | Tested (4.5, QA round 2) | Every uploaded file passes `checkUpload` (type, magic bytes, 8 MB) and files sent together stay within 8 MB. `keep` ids are accepted only if they are files of the student's own latest version (checked under the submission lock); the database also refuses a version file not uploaded by the submitting student or from another course. Feedback files: `addFeedbackFiles`/`removeFeedbackFile` require `grade.edit` on the submission's course; downloads by staff of the course, or by the owning student only once graded, else 404. ZIP download: `grade.edit` only (students 401, other courses 404), names sanitised (no separators, `.`/`..`, Windows device names), audited. Crafted calls by students, the TA, other courses' staff and signed-out visitors, cross-course file ids, parallel feedback uploads and ZIP contents are covered (`test:assign`, 90 checks; `test:assign-attacks`, 124 checks; `test:db`). Fixed in round 1 (no access change): archive names longer than 100 characters are shortened in the stem, so the extension survives and no name ends in a dot or space (Windows refuses those); numbered duplicates stay within the limit too. Feedback files are checked in the browser for count and total size before sending, because a request over `serverActions.bodySizeLimit` is rejected by Next.js before the action's own check and showed the error page; the server limits are unchanged. Limitation: a crafted request over the body limit still gets Next.js's generic 413 (no data is stored). Changed in round 2 (no access change): stored file names (`storedName` in `src/lib/uploads.ts`) and archive names keep letters, combining marks and digits of every script, so Hindi or Tamil names stay readable; separators, control and format characters (bidi overrides, zero-width characters), markup and other punctuation are still replaced by `_`, and archive names are still checked for `.`/`..` and device names. The type check is unchanged (it reads the original extension, ASCII only), and a stored name over 120 characters is now cut in the stem so it keeps that extension. Every cut (`src/lib/filenames.ts`) ends on a character boundary, so no name holds half a surrogate pair. Both download routes build `Content-Disposition` with one helper that never throws (a malformed name is repaired to U+FFFD) and also percent-encodes `' ( ) *`, which RFC 8187 does not allow raw; before this, a styled-letter assignment title made "Download all" answer 500. The `submissions_downloaded` audit row is now written only after the response is built. Limitation: names are compared and stored as typed (NFC), so look-alike letters from different scripts are not folded; names are shown as text (React escapes them) and never decide the file type |
| CSRF | Server Action Origin checks; SameSite=Lax | — |
| XSS | No raw-HTML sink; React elements only; CSP | `'unsafe-inline'` accepted (`SECURITY.md`) |
| SQL injection | Parameterised Drizzle queries; `sql.raw` only for static identifiers | Reviewed |
| Uploads / downloads | Validated and authorised | sec (fake OOXML, inline student PDFs, other students' files) |
| Rate limiting | Login, enrolment keys, posts, AI, password change | — |
| Sensitive data exposure | Errors carry only a digest; no secrets in the bundle | — |
| Logging / audit | Append-only audit log with actor and trusted IP; grade history; attendance history (4.3) | **Gap:** quiz score changes need history when overrides are added |
| Dependencies | `npm audit --omit=dev`: 0; CI enforces it | — |
| Backup security | Backups contain personal data; documented as private and off-site | Encryption at rest is the operator's responsibility (document per D5) |

## Academic data protection

| Data | Who changed / what / when / previous / new | Approval | Status |
|---|---|---|---|
| Assignment grades | `grade_events` (grader, old, new, time) + `submissions.graded_by` | None | **Covered** |
| Quiz scores | Computed once by the server per attempt; no override path, so nothing to track. With several attempts, the counted value is derived (grading method), never stored; changing the method after attempts exist changes the counted value without history. Attempt numbers can't be changed after insert (database trigger), so "first"/"last attempt" can't be rewritten by a direct database write | — | Covered (when overrides arrive, history is required) |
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
