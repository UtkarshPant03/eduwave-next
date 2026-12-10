/**
 * Database schema (LMS).
 *
 * Core idea, as in Moodle: users ENROL in many COURSES; a course is organised into
 * SECTIONS (weeks/topics) that contain ACTIVITIES (resources, assignments, quizzes,
 * live sessions). Every relationship is a foreign key; integrity rules (one attempt
 * per quiz, one submission per assignment) are database constraints, not app code.
 *
 * Integrity layers (see docs/DATABASE.md):
 * - Composite foreign keys keep related rows in the SAME course/quiz (a section of
 *   course A can't hold an assignment of course B; an answer can't point at another
 *   quiz's question).
 * - CHECK constraints keep values in range (grades >= 0, valid option indexes, ...).
 * - ON DELETE RESTRICT protects academic records (submissions, attempts, answers).
 * - Triggers in drizzle/0001_integrity.sql cover rules that span tables: answers are
 *   frozen once an attempt is graded, questions are frozen once anyone has started, a
 *   grade can't exceed the assignment's maximum, and the audit log is append-only.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Binary column for uploaded files (Postgres `bytea` <-> Node Buffer).
const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => Buffer.from(v),
});

const ts = () => timestamp({ withTimezone: true });
const createdAt = () => ts().notNull().defaultNow();

/* ============================== people ============================== */

export const roleEnum = pgEnum("role", ["admin", "instructor", "student"]);

export const users = pgTable("users", {
  id: uuid().primaryKey().defaultRandom(),
  role: roleEnum().notNull(),
  name: text().notNull(),
  email: text().notNull().unique(),
  // University ID for students (e.g. 22CS1043); students may sign in with it.
  studentId: text().unique(),
  passwordHash: text().notNull(),
  // Set when an admin/instructor issues a password: the user must choose their own.
  mustChangePassword: boolean().notNull().default(false),
  // Deactivated accounts can't sign in, but their records (grades, posts) are kept.
  active: boolean().notNull().default(true),
  department: text(),
  program: text(), // e.g. "B.Tech CSE, Year 2"
  bio: text(),
  lastLoginAt: ts(),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    // SHA-256 of the cookie token. A leaked database row cannot be replayed as a cookie.
    id: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts().notNull(),
    createdAt: createdAt(),
    userAgent: text(),
  },
  (t) => [index().on(t.userId)],
);

/** Login throttling stored in the DB, so it works across server instances/restarts. */
export const loginThrottle = pgTable("login_throttle", {
  key: text().primaryKey(),
  failures: integer().notNull().default(0),
  windowStart: ts().notNull().defaultNow(),
  lockedUntil: ts(),
});

/** Security-relevant events. Users see their own; admins see everything. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid().primaryKey().defaultRandom(),
    // The account the event is about. RESTRICT: audit history outlives nothing silently
    // (accounts are deactivated, never deleted).
    userId: uuid().references(() => users.id, { onDelete: "restrict" }),
    // Who performed the action, when it differs from userId (e.g. an admin resetting a password).
    actorId: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    action: text().notNull(),
    detail: text(),
    ip: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt), index().on(t.createdAt), index().on(t.action, t.createdAt)],
);

/* ============================ institution ============================ */
/*
 * The university's academic structure (Phase 2). Routine changes (a new programme,
 * batch or section) are DATA, not code. Two independent axes:
 *   departments → programmes → batches (intake year) → class sections ("A", "B")
 *   academic sessions ("2026–27") → terms ("Odd semester")
 * A student belongs to one class section per term (student_sections), so section
 * changes between semesters keep their history.
 */

export const departments = pgTable("departments", {
  id: uuid().primaryKey().defaultRandom(),
  // Optional short code (e.g. "CSE"). Not invented: left empty until an admin sets it.
  code: text().unique(),
  name: text().notNull().unique(),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
});

export const programmes = pgTable(
  "programmes",
  {
    id: uuid().primaryKey().defaultRandom(),
    departmentId: uuid()
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    code: text(),
    name: text().notNull(), // e.g. "B.Tech Computer Science and Engineering"
    semesters: integer().notNull(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.departmentId, t.name), check("programmes_semesters_check", sql`${t.semesters} between 1 and 16`)],
);

export const academicSessions = pgTable(
  "academic_sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull().unique(), // e.g. "2026–27"
    startsOn: date().notNull(),
    endsOn: date().notNull(),
  },
  (t) => [check("academic_sessions_dates_check", sql`${t.endsOn} > ${t.startsOn}`)],
);

export const terms = pgTable(
  "terms",
  {
    id: uuid().primaryKey().defaultRandom(),
    sessionId: uuid()
      .notNull()
      .references(() => academicSessions.id, { onDelete: "restrict" }),
    name: text().notNull(), // e.g. "Odd semester"
    startsOn: date().notNull(),
    endsOn: date().notNull(),
  },
  (t) => [unique().on(t.sessionId, t.name), check("terms_dates_check", sql`${t.endsOn} > ${t.startsOn}`)],
);

export const batches = pgTable(
  "batches",
  {
    id: uuid().primaryKey().defaultRandom(),
    programmeId: uuid()
      .notNull()
      .references(() => programmes.id, { onDelete: "restrict" }),
    intakeYear: integer().notNull(),
    name: text().notNull(), // e.g. "B.Tech CSE 2024"
  },
  (t) => [unique().on(t.programmeId, t.intakeYear), check("batches_year_check", sql`${t.intakeYear} between 1990 and 2200`)],
);

export const classSections = pgTable(
  "class_sections",
  {
    id: uuid().primaryKey().defaultRandom(),
    batchId: uuid()
      .notNull()
      .references(() => batches.id, { onDelete: "restrict" }),
    name: text().notNull(), // e.g. "A"
  },
  (t) => [unique().on(t.batchId, t.name)],
);

/** A student's class section for a term (one per term; history kept across terms). */
export const studentSections = pgTable(
  "student_sections",
  {
    studentId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    termId: uuid()
      .notNull()
      .references(() => terms.id, { onDelete: "restrict" }),
    sectionId: uuid()
      .notNull()
      .references(() => classSections.id, { onDelete: "restrict" }),
    assignedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.termId] }), index().on(t.sectionId, t.termId)],
);

/** Scoped institutional roles (beyond a user's persona): e.g. department administrator. */
export const scopedRoleEnum = pgEnum("scoped_role", ["department_admin", "hod", "dean"]);

export const roleAssignments = pgTable(
  "role_assignments",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    role: scopedRoleEnum().notNull(),
    departmentId: uuid()
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.userId, t.role, t.departmentId), index().on(t.departmentId)],
);

/* ============================== courses ============================== */

/** How a course total is calculated (4.6). `points` = the pre-4.6 calculation. */
export const gradeTotalMethodEnum = pgEnum("grade_total_method", ["points", "weighted"]);

export const courses = pgTable(
  "courses",
  {
    id: uuid().primaryKey().defaultRandom(),
    code: text().notNull(), // e.g. CS201
    title: text().notNull(),
    description: text(),
    department: text().notNull(),
    term: text().notNull(), // e.g. "Spring 2027"
    credits: integer().notNull().default(3),
    // Cover art key (see components/course-cover.tsx).
    color: text().notNull().default("indigo"),
    instructorId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    // Students can self-enrol with this key. null = enrolment closed (instructor adds students).
    enrollmentKey: text(),
    published: boolean().notNull().default(true),
    // Links into the academic structure (nullable: older courses keep their text
    // department/term until an admin links them; migration 0003 links departments).
    departmentId: uuid().references(() => departments.id, { onDelete: "restrict" }),
    termId: uuid().references(() => terms.id, { onDelete: "restrict" }),
    // Course total: sum of points (default) or weighted categories (see src/lib/grading.ts).
    gradeTotalMethod: gradeTotalMethodEnum().notNull().default("points"),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.code, t.term),
    index().on(t.instructorId),
    index().on(t.departmentId),
    index().on(t.termId),
    check("courses_credits_check", sql`${t.credits} >= 0`),
  ],
);

/**
 * Who teaches a course. Several faculty can share an offering; teaching assistants
 * get a narrower set of capabilities (see src/lib/auth/capabilities.ts).
 * `courses.instructor_id` remains the primary instructor and is always also listed here.
 */
export const courseStaffRoleEnum = pgEnum("course_staff_role", ["coordinator", "instructor", "teaching_assistant"]);

export const courseStaff = pgTable(
  "course_staff",
  {
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    role: courseStaffRoleEnum().notNull(),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.userId] }), index().on(t.userId)],
);

/** Which class sections take a course offering (used to enrol whole sections). */
export const courseSections = pgTable(
  "course_sections",
  {
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    sectionId: uuid()
      .notNull()
      .references(() => classSections.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.sectionId] }), index().on(t.sectionId)],
);

export const enrollments = pgTable(
  "enrollments",
  {
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    enrolledAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.userId] }), index().on(t.userId)],
);

/** Weekly/topic sections of a course page. */
export const sections = pgTable(
  "sections",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    title: text().notNull(),
    summary: text(),
  },
  // (id, course_id) is unique so activities can reference "a section OF THIS COURSE".
  (t) => [index().on(t.courseId, t.position), unique("sections_id_course_unique").on(t.id, t.courseId)],
);

const sectionRef = () => uuid().references(() => sections.id, { onDelete: "set null" });

/**
 * Keeps an activity's section inside the activity's own course. The single-column FK
 * above still handles ON DELETE SET NULL; this composite FK (MATCH SIMPLE: skipped when
 * section_id is null) only rejects a section that belongs to a different course.
 */
const sameCourseSection = (name: string, t: { sectionId: AnyPgColumn; courseId: AnyPgColumn }) =>
  foreignKey({ name, columns: [t.sectionId, t.courseId], foreignColumns: [sections.id, sections.courseId] });
const courseRef = () =>
  uuid()
    .notNull()
    .references(() => courses.id, { onDelete: "cascade" });

/* ============================== content ============================== */

/** Uploaded files live in Postgres: no paid object storage needed for course-sized use. */
export const files = pgTable("files", {
  id: uuid().primaryKey().defaultRandom(),
  courseId: courseRef(),
  uploaderId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  mimeType: text().notNull(),
  size: integer().notNull(),
  data: bytea().notNull(),
  createdAt: createdAt(),
}, (t) => [
  index().on(t.courseId),
  index().on(t.uploaderId),
  unique("files_id_course_unique").on(t.id, t.courseId),
  check("files_size_check", sql`${t.size} >= 0`),
]);

/**
 * What a resource is (4.10). `material` = a link or one file (the pre-4.10 resources);
 * `page` = Markdown shown inside the course; `folder` = several files (resource_files);
 * `label` = a short heading/text in the outline (never completes). The kind never changes.
 */
export const resourceKindEnum = pgEnum("resource_kind", ["material", "page", "folder", "label"]);

export const resources = pgTable(
  "resources",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    sectionId: sectionRef(),
    title: text().notNull(),
    description: text(),
    kind: resourceKindEnum().notNull().default("material"),
    // Materials: exactly one of url / fileId is set.
    url: text(),
    fileId: uuid().references(() => files.id, { onDelete: "cascade" }),
    // Pages: the Markdown content.
    body: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.courseId),
    index().on(t.sectionId),
    index().on(t.fileId),
    sameCourseSection("resources_section_same_course_fk", t),
    // An attached file must belong to the same course.
    foreignKey({ name: "resources_file_same_course_fk", columns: [t.fileId, t.courseId], foreignColumns: [files.id, files.courseId] }),
    unique("resources_id_course_unique").on(t.id, t.courseId),
    check(
      "resources_kind_shape_check",
      sql`coalesce(case ${t.kind}::text
        when 'material' then num_nonnulls(${t.url}, ${t.fileId}) = 1 and ${t.body} is null
        when 'page' then ${t.url} is null and ${t.fileId} is null and length(${t.body}) between 1 and 100000
        else ${t.url} is null and ${t.fileId} is null and ${t.body} is null
      end, false)`,
    ),
  ],
);

/** The files of a folder (4.10). Deleting the folder or a row deletes the stored file (trigger, 0011). */
export const resourceFiles = pgTable(
  "resource_files",
  {
    resourceId: uuid().notNull(),
    courseId: uuid().notNull(),
    fileId: uuid().notNull().unique(),
    position: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.resourceId, t.fileId] }),
    foreignKey({ name: "resource_files_resource_same_course_fk", columns: [t.resourceId, t.courseId], foreignColumns: [resources.id, resources.courseId] }).onDelete("cascade"),
    foreignKey({ name: "resource_files_file_same_course_fk", columns: [t.fileId, t.courseId], foreignColumns: [files.id, files.courseId] }).onDelete("cascade"),
    check("resource_files_position_check", sql`${t.position} >= 0`),
  ],
);

/* ============================== gradebook ============================== */
/*
 * Phase 3 (4.6). Grading policy is data, never code (decision D4 is open): each course
 * chooses its total method, its categories and weights, and its grade scale. The defaults
 * reproduce the pre-4.6 behaviour exactly. See docs/DATABASE.md ("Plan for 0007").
 */

/** Weighted-total categories of a course (names and weights are the course's own choice). */
export const gradeCategories = pgTable(
  "grade_categories",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    name: text().notNull(),
    // Percent of the course total (0–100). In weighted mode the course's weights total 100.
    weight: doublePrecision().notNull().default(0),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.courseId, t.name),
    unique("grade_categories_id_course_unique").on(t.id, t.courseId),
    check("grade_categories_weight_check", sql`${t.weight} >= 0 and ${t.weight} <= 100`),
    check("grade_categories_name_check", sql`length(btrim(${t.name})) between 1 and 60`),
  ],
);

const gradeCategoryRef = () => uuid().references(() => gradeCategories.id, { onDelete: "set null" });
/** Keeps an item's grade category inside the item's own course (same pattern as sections). */
const sameCourseCategory = (name: string, t: { gradeCategoryId: AnyPgColumn; courseId: AnyPgColumn }) =>
  foreignKey({ name, columns: [t.gradeCategoryId, t.courseId], foreignColumns: [gradeCategories.id, gradeCategories.courseId] });

/** A course's grade scale as data (each course gets the default 10-point scale on creation). */
export const gradeBands = pgTable(
  "grade_bands",
  {
    courseId: courseRef(),
    letter: text().notNull(),
    label: text().notNull(),
    // The band applies from this whole-number percentage up (the displayed percentage).
    minPercent: integer().notNull(),
    // Grade points for this band (used for the provisional GPA).
    points: doublePrecision().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.courseId, t.letter] }),
    check("grade_bands_min_check", sql`${t.minPercent} between 0 and 100`),
    check("grade_bands_points_check", sql`${t.points} >= 0 and ${t.points} <= 100`),
    check("grade_bands_letter_check", sql`length(btrim(${t.letter})) between 1 and 8`),
    check("grade_bands_label_check", sql`length(${t.label}) <= 40`),
  ],
);

/* ================================ groups ================================ */
/*
 * Phase 4 (4.8). A course has group sets ("Lab teams"), each with groups. A student is in
 * at most one group of a set, and only enrolled students can be members (composite FK to
 * enrollments: unenrolling removes the membership). See docs/DATABASE.md ("Plan for 0009").
 */

export const groupSets = pgTable(
  "group_sets",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    name: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.courseId, t.name),
    unique("group_sets_id_course_unique").on(t.id, t.courseId),
    check("group_sets_name_check", sql`length(btrim(${t.name})) between 1 and 80`),
  ],
);

export const courseGroups = pgTable(
  "course_groups",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    groupSetId: uuid().notNull(),
    name: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // The group's set belongs to the same course; deleting a set deletes its groups.
    foreignKey({ name: "course_groups_set_same_course_fk", columns: [t.groupSetId, t.courseId], foreignColumns: [groupSets.id, groupSets.courseId] }).onDelete("cascade"),
    unique().on(t.groupSetId, t.name),
    unique("course_groups_id_set_unique").on(t.id, t.groupSetId),
    unique("course_groups_id_course_unique").on(t.id, t.courseId),
    index().on(t.courseId),
    check("course_groups_name_check", sql`length(btrim(${t.name})) between 1 and 80`),
  ],
);

export const groupMembers = pgTable(
  "group_members",
  {
    groupId: uuid().notNull(),
    groupSetId: uuid().notNull(),
    courseId: uuid().notNull(),
    userId: uuid().notNull(),
    addedAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    // At most one group per set for each student.
    unique("group_members_one_group_per_set").on(t.groupSetId, t.userId),
    foreignKey({ name: "group_members_group_same_set_fk", columns: [t.groupId, t.groupSetId], foreignColumns: [courseGroups.id, courseGroups.groupSetId] }).onDelete("cascade"),
    foreignKey({ name: "group_members_set_same_course_fk", columns: [t.groupSetId, t.courseId], foreignColumns: [groupSets.id, groupSets.courseId] }).onDelete("cascade"),
    // Only students enrolled in the course (unenrolling removes the membership).
    foreignKey({ name: "group_members_enrolled_fk", columns: [t.courseId, t.userId], foreignColumns: [enrollments.courseId, enrollments.userId] }).onDelete("cascade"),
    index().on(t.userId),
  ],
);

export const assignments = pgTable(
  "assignments",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    sectionId: sectionRef(),
    title: text().notNull(),
    instructions: text().notNull(),
    dueAt: ts().notNull(),
    maxPoints: integer().notNull().default(100),
    // Submissions are accepted this many days after dueAt, marked late.
    lateDays: integer().notNull().default(0),
    // Files a student may attach to one submission (1 = the pre-4.5 behaviour).
    maxFiles: integer().notNull().default(1),
    // Gradebook category (4.6); required while the course uses weighted categories.
    gradeCategoryId: gradeCategoryRef(),
    // false = grades and feedback are hidden from students (true = the pre-4.6 behaviour).
    gradesReleased: boolean().notNull().default(true),
    // Group submission (4.8): one submission per group of this set. NULL = individual (pre-4.8).
    groupSetId: uuid(),
    // Marking workflow (4.9): per-submission states and release. false = the pre-4.9 behaviour.
    markingWorkflow: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.courseId, t.dueAt),
    index().on(t.sectionId),
    sameCourseSection("assignments_section_same_course_fk", t),
    sameCourseCategory("assignments_grade_category_same_course_fk", t),
    // The group set belongs to the same course; a set used by an assignment can't be deleted.
    foreignKey({ name: "assignments_group_set_same_course_fk", columns: [t.groupSetId, t.courseId], foreignColumns: [groupSets.id, groupSets.courseId] }),
    unique("assignments_id_course_unique").on(t.id, t.courseId),
    check("assignments_points_check", sql`${t.maxPoints} > 0 and ${t.lateDays} >= 0`),
    check("assignments_max_files_check", sql`${t.maxFiles} between 1 and 20`),
    // 4.9: the marking workflow is for individual assignments only.
    check("assignments_marking_workflow_check", sql`not ${t.markingWorkflow} or ${t.groupSetId} is null`),
  ],
);

/* ============================ marking (4.9) ============================ */
/*
 * Rubrics and marking guides. A scheme is versioned: criteria and levels are never updated,
 * and a scheme that any submission was marked with is frozen (editing it retires it and
 * creates version N+1), so every grade keeps the version it was marked with. Triggers in
 * drizzle/0010_marking.sql. See docs/DATABASE.md ("Plan for 0010").
 */

export const markingSchemeKindEnum = pgEnum("marking_scheme_kind", ["rubric", "guide"]);
export const markingStateEnum = pgEnum("marking_state", ["not_marked", "in_marking", "in_review", "ready_for_release", "released"]);

/** Whole or half points (rubric levels, guide maxima and scores). */
const halfPoints = (c: AnyPgColumn) => sql`${c} * 2 = floor(${c} * 2)`;

export const markingSchemes = pgTable(
  "marking_schemes",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: uuid().notNull(),
    assignmentId: uuid().notNull(),
    kind: markingSchemeKindEnum().notNull(),
    version: integer().notNull().default(1),
    createdBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    // NULL = the assignment's current scheme; set when replaced or removed after use.
    retiredAt: ts(),
  },
  (t) => [
    foreignKey({ name: "marking_schemes_assignment_same_course_fk", columns: [t.assignmentId, t.courseId], foreignColumns: [assignments.id, assignments.courseId] }).onDelete("cascade"),
    unique("marking_schemes_assignment_version_unique").on(t.assignmentId, t.version),
    unique("marking_schemes_id_assignment_unique").on(t.id, t.assignmentId),
    uniqueIndex("marking_schemes_one_current_idx").on(t.assignmentId).where(sql`${t.retiredAt} is null`),
    check("marking_schemes_version_check", sql`${t.version} >= 1`),
  ],
);

export const markingCriteria = pgTable(
  "marking_criteria",
  {
    id: uuid().primaryKey().defaultRandom(),
    schemeId: uuid()
      .notNull()
      .references(() => markingSchemes.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    title: text().notNull(),
    description: text(),
    // Marking guides only: the most this criterion can score.
    maxScore: doublePrecision(),
  },
  (t) => [
    index().on(t.schemeId),
    unique("marking_criteria_id_scheme_unique").on(t.id, t.schemeId),
    check("marking_criteria_position_check", sql`${t.position} >= 0`),
    check("marking_criteria_title_check", sql`length(btrim(${t.title})) between 1 and 200`),
    check("marking_criteria_description_check", sql`${t.description} is null or length(${t.description}) <= 2000`),
    check("marking_criteria_max_check", sql`${t.maxScore} is null or (${t.maxScore} > 0 and ${t.maxScore} <= 1000 and ${halfPoints(t.maxScore)})`),
  ],
);

export const markingLevels = pgTable(
  "marking_levels",
  {
    id: uuid().primaryKey().defaultRandom(),
    criterionId: uuid()
      .notNull()
      .references(() => markingCriteria.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    description: text().notNull(),
    points: doublePrecision().notNull(),
  },
  (t) => [
    index().on(t.criterionId),
    unique("marking_levels_id_criterion_unique").on(t.id, t.criterionId),
    check("marking_levels_position_check", sql`${t.position} >= 0`),
    check("marking_levels_description_check", sql`length(btrim(${t.description})) between 1 and 500`),
    check("marking_levels_points_check", sql`${t.points} >= 0 and ${t.points} <= 1000 and ${halfPoints(t.points)}`),
  ],
);

/**
 * One submission per group for a group assignment (4.8). Its versions are in
 * submission_versions (group_submission_id); each member's own `submissions` row links
 * here and carries that member's grade (the group's grade unless set individually).
 */
export const groupSubmissions = pgTable(
  "group_submissions",
  {
    id: uuid().primaryKey().defaultRandom(),
    assignmentId: uuid()
      .notNull()
      .references(() => assignments.id, { onDelete: "restrict" }),
    groupId: uuid()
      .notNull()
      .references(() => courseGroups.id, { onDelete: "restrict" }),
    grade: integer(),
    feedback: text(),
    gradedAt: ts(),
    gradedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.assignmentId, t.groupId),
    index().on(t.groupId),
    check("group_submissions_grade_check", sql`${t.grade} is null or ${t.grade} >= 0`),
  ],
);

export const submissions = pgTable(
  "submissions",
  {
    id: uuid().primaryKey().defaultRandom(),
    // RESTRICT: student work is never deleted as a side effect of deleting something else.
    assignmentId: uuid()
      .notNull()
      .references(() => assignments.id, { onDelete: "restrict" }),
    studentId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // text, file_id and submitted_at mirror the LATEST version (4.5+: see submission_versions);
    // file_id is that version's first file. Kept so existing queries work unchanged.
    text: text(),
    fileId: uuid().references(() => files.id, { onDelete: "set null" }),
    submittedAt: ts().notNull().defaultNow(),
    grade: integer(),
    feedback: text(),
    gradedAt: ts(),
    gradedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    // Group assignments (4.8): the group submission this member's row belongs to (never changes) ...
    groupSubmissionId: uuid().references(() => groupSubmissions.id, { onDelete: "restrict" }),
    // ... and whether this member's grade was set individually (otherwise it is the group's grade).
    individualGrade: boolean().notNull().default(false),
    // 4.9: the rubric/guide version the current grade was marked with (NULL = points only).
    markingSchemeId: uuid(),
    // 4.9 marking workflow (ignored while the assignment's workflow is off); history in marking_events.
    markingState: markingStateEnum().notNull().default("not_marked"),
    markingStateBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    markingStateAt: ts(),
  },
  (t) => [
    // One submission per student per assignment (resubmitting updates it).
    unique().on(t.assignmentId, t.studentId),
    // The scheme belongs to this submission's own assignment.
    foreignKey({ name: "submissions_marking_scheme_fk", columns: [t.markingSchemeId, t.assignmentId], foreignColumns: [markingSchemes.id, markingSchemes.assignmentId] }),
    // Target of marking_results' FK: results always belong to the scheme the submission is marked with.
    unique("submissions_id_scheme_unique").on(t.id, t.markingSchemeId),
    index().on(t.markingSchemeId),
    index().on(t.studentId),
    index().on(t.fileId),
    index().on(t.groupSubmissionId),
    check("submissions_individual_grade_check", sql`not ${t.individualGrade} or ${t.groupSubmissionId} is not null`),
    // Grading queue: ungraded submissions only.
    index("submissions_ungraded_idx").on(t.assignmentId, t.submittedAt).where(sql`${t.grade} is null`),
    // grade <= max_points is a cross-table rule: enforced by a trigger (0001_integrity.sql).
    check("submissions_grade_check", sql`${t.grade} is null or ${t.grade} >= 0`),
  ],
);

/**
 * Every (re)submission is a read-only version (append-only, trigger in 0006). The latest
 * one is the version that gets graded; a graded submission accepts no new versions.
 */
export const submissionVersions = pgTable(
  "submission_versions",
  {
    id: uuid().primaryKey().defaultRandom(),
    // Exactly one of: an individual submission, or a group submission (4.8).
    submissionId: uuid().references(() => submissions.id, { onDelete: "restrict" }),
    groupSubmissionId: uuid().references(() => groupSubmissions.id, { onDelete: "restrict" }),
    versionNumber: integer().notNull(),
    text: text(),
    submittedAt: ts().notNull().defaultNow(),
    // Who handed this version in (required for group versions; NULL = the submission's student).
    submittedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
  },
  (t) => [
    unique("submission_versions_number_unique").on(t.submissionId, t.versionNumber),
    unique("submission_versions_group_number_unique").on(t.groupSubmissionId, t.versionNumber),
    check("submission_versions_number_check", sql`${t.versionNumber} >= 1`),
    check("submission_versions_owner_check", sql`num_nonnulls(${t.submissionId}, ${t.groupSubmissionId}) = 1`),
    check("submission_versions_submitter_check", sql`${t.groupSubmissionId} is null or ${t.submittedBy} is not null`),
  ],
);

/** The files of one version. A file kept from the previous version is linked again, not copied. */
export const submissionFiles = pgTable(
  "submission_files",
  {
    versionId: uuid()
      .notNull()
      .references(() => submissionVersions.id, { onDelete: "restrict" }),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: "restrict" }),
    position: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.versionId, t.fileId] }), index().on(t.fileId), check("submission_files_position_check", sql`${t.position} >= 0`)],
);

/** Files a grader attaches to their feedback (shown to the student once graded). */
export const feedbackFiles = pgTable(
  "feedback_files",
  {
    id: uuid().primaryKey().defaultRandom(),
    submissionId: uuid()
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    fileId: uuid()
      .notNull()
      .unique()
      .references(() => files.id, { onDelete: "restrict" }),
    uploadedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.submissionId)],
);

/**
 * Every grade change, kept forever: who changed which grade, from what, to what, when.
 * Written in the same transaction as the grade itself.
 */
export const gradeEvents = pgTable(
  "grade_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    submissionId: uuid()
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    graderId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    oldGrade: integer(),
    newGrade: integer().notNull(),
    feedbackChanged: boolean().notNull(),
    // Why (4.8: required by the app for a group member's individual grade). NULL before 4.8.
    reason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.submissionId, t.createdAt),
    index().on(t.graderId),
    check("grade_events_reason_check", sql`${t.reason} is null or length(${t.reason}) <= 1000`),
  ],
);

/**
 * Per-criterion results of a submission's current marking (4.9): the chosen level (rubric)
 * or the score (guide), with an optional comment. Re-marking replaces them; the grade
 * history stays in grade_events.
 */
export const markingResults = pgTable(
  "marking_results",
  {
    submissionId: uuid().notNull(),
    schemeId: uuid().notNull(),
    criterionId: uuid().notNull(),
    levelId: uuid(),
    score: doublePrecision(),
    comment: text(),
  },
  (t) => [
    primaryKey({ columns: [t.submissionId, t.criterionId] }),
    index().on(t.schemeId),
    index().on(t.levelId),
    foreignKey({ name: "marking_results_submission_scheme_fk", columns: [t.submissionId, t.schemeId], foreignColumns: [submissions.id, submissions.markingSchemeId] }),
    foreignKey({ name: "marking_results_criterion_scheme_fk", columns: [t.criterionId, t.schemeId], foreignColumns: [markingCriteria.id, markingCriteria.schemeId] }),
    foreignKey({ name: "marking_results_level_criterion_fk", columns: [t.levelId, t.criterionId], foreignColumns: [markingLevels.id, markingLevels.criterionId] }),
    check("marking_results_one_value_check", sql`num_nonnulls(${t.levelId}, ${t.score}) = 1`),
    check("marking_results_score_check", sql`${t.score} is null or (${t.score} >= 0 and ${halfPoints(t.score)})`),
    check("marking_results_comment_check", sql`${t.comment} is null or length(${t.comment}) <= 2000`),
  ],
);

/** Every marking-state change (4.9), kept forever. Written by a trigger (0010), append-only. */
export const markingEvents = pgTable(
  "marking_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    submissionId: uuid()
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    fromState: markingStateEnum().notNull(),
    toState: markingStateEnum().notNull(),
    changedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.submissionId, t.createdAt), index().on(t.changedBy)],
);

/* ============================ question bank ============================ */
/*
 * Phase 3 (4.4). Each course has a bank of questions in staff-created categories. Quizzes
 * never link to the bank: adding a bank question copies it into `questions`, and a random
 * slot copies its category's questions into the quiz as a pool when the quiz is saved.
 * So bank edits can never change a started attempt or a score. See docs/DATABASE.md.
 */

export const questionTypeEnum = pgEnum("question_type", ["single", "multiple", "true_false", "short_answer", "numerical"]);
export const gradingMethodEnum = pgEnum("grading_method", ["highest", "average", "first", "last"]);

/** Answer-key columns shared by bank questions and quiz questions. */
const questionBody = () => ({
  type: questionTypeEnum().notNull().default("single"),
  prompt: text().notNull(),
  // Choice types only (empty for short answer and numerical).
  options: text().array().notNull(),
  // Never sent to students before the deadline. Grading happens on the server.
  correctIndex: integer(), // single choice, true/false
  correctIndexes: integer().array(), // multiple answer (all-or-nothing)
  acceptedAnswers: text().array(), // short answer (trimmed, case-insensitive, whitespace collapsed)
  numericAnswer: doublePrecision(), // numerical: accepted value ...
  tolerance: doublePrecision(), // ... plus or minus this (>= 0)
  points: integer().notNull().default(1),
  explanation: text(),
});

/** Each type's answer key must be complete and in range (coalesce: a NULL result must fail). */
const questionShapeCheck = (name: string, t: {
  type: AnyPgColumn; options: AnyPgColumn; correctIndex: AnyPgColumn; correctIndexes: AnyPgColumn;
  acceptedAnswers: AnyPgColumn; numericAnswer: AnyPgColumn; tolerance: AnyPgColumn;
}) =>
  check(
    name,
    sql`coalesce(case ${t.type}
      when 'single' then cardinality(${t.options}) between 2 and 6 and ${t.correctIndex} >= 0 and ${t.correctIndex} < cardinality(${t.options})
      when 'true_false' then cardinality(${t.options}) = 2 and ${t.correctIndex} between 0 and 1
      when 'multiple' then cardinality(${t.options}) between 2 and 6 and cardinality(${t.correctIndexes}) between 1 and cardinality(${t.options})
        and 0 <= all(${t.correctIndexes}) and cardinality(${t.options}) > all(${t.correctIndexes})
      when 'short_answer' then cardinality(${t.options}) = 0 and cardinality(${t.acceptedAnswers}) between 1 and 20
      when 'numerical' then cardinality(${t.options}) = 0 and ${t.numericAnswer} is not null and ${t.tolerance} >= 0
    end, false)`,
  );

export const questionCategories = pgTable(
  "question_categories",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    name: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.courseId, t.name), unique("question_categories_id_course_unique").on(t.id, t.courseId)],
);

export const bankQuestions = pgTable(
  "bank_questions",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    categoryId: uuid().notNull(),
    ...questionBody(),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    createdBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.courseId, t.categoryId),
    // The category belongs to the same course; a category with questions can't be deleted.
    foreignKey({ name: "bank_questions_category_same_course_fk", columns: [t.categoryId, t.courseId], foreignColumns: [questionCategories.id, questionCategories.courseId] }).onDelete("restrict"),
    questionShapeCheck("bank_questions_shape_check", t),
    check("bank_questions_points_check", sql`${t.points} > 0`),
  ],
);

/* ============================== quizzes ============================== */

export const quizReviewItemEnum = pgEnum("quiz_review_item", ["score", "responses", "marks", "answers", "explanations"]);

export const quizzes = pgTable(
  "quizzes",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    sectionId: sectionRef(),
    title: text().notNull(),
    description: text(),
    timeLimitMinutes: integer().notNull(),
    deadline: ts().notNull(),
    shuffle: boolean().notNull().default(true),
    // Students can't start before this (null = open as soon as it's published).
    opensAt: ts(),
    // 1 = the pre-4.4 behaviour (one attempt).
    maxAttempts: integer().notNull().default(1),
    // Which attempt counts in the gradebook when there are several.
    gradingMethod: gradingMethodEnum().notNull().default("highest"),
    // Gradebook category and release (4.6), as for assignments.
    gradeCategoryId: gradeCategoryRef(),
    gradesReleased: boolean().notNull().default(true),
    // Review options (4.10): what a student sees right after an attempt and after the quiz
    // closes. The defaults are the pre-4.10 behaviour (see src/lib/quiz-review.ts).
    reviewImmediate: quizReviewItemEnum().array().notNull().default(sql`'{score,responses}'::quiz_review_item[]`),
    reviewAfterClose: quizReviewItemEnum().array().notNull().default(sql`'{score,responses,marks,answers,explanations}'::quiz_review_item[]`),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.courseId, t.deadline),
    index().on(t.sectionId),
    sameCourseSection("quizzes_section_same_course_fk", t),
    sameCourseCategory("quizzes_grade_category_same_course_fk", t),
    unique("quizzes_id_course_unique").on(t.id, t.courseId),
    check("quizzes_time_limit_check", sql`${t.timeLimitMinutes} > 0`),
    check("quizzes_attempts_check", sql`${t.maxAttempts} between 1 and 10`),
    check("quizzes_opens_check", sql`${t.opensAt} is null or ${t.opensAt} < ${t.deadline}`),
  ],
);

/** "Random N questions from category X". Its pool is copied into `questions` (slot_id). */
export const quizSlots = pgTable(
  "quiz_slots",
  {
    id: uuid().primaryKey().defaultRandom(),
    quizId: uuid()
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    // Snapshot of where the pool came from (no FK: deleting a category never touches a quiz).
    categoryId: uuid().notNull(),
    categoryName: text().notNull(),
    pickCount: integer().notNull(),
    // Points for each picked question (so every attempt has the same total).
    points: integer().notNull().default(1),
  },
  (t) => [
    index().on(t.quizId),
    unique("quiz_slots_id_quiz_unique").on(t.id, t.quizId),
    check("quiz_slots_values_check", sql`${t.pickCount} > 0 and ${t.points} > 0`),
  ],
);

export const questions = pgTable(
  "questions",
  {
    id: uuid().primaryKey().defaultRandom(),
    quizId: uuid()
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    ...questionBody(),
    // Set for a random slot's pool question (each attempt is given only its picks).
    slotId: uuid(),
    // The bank question this was copied from (provenance only: no FK, a copy is not a link).
    bankQuestionId: uuid(),
  },
  (t) => [
    index().on(t.quizId),
    unique("questions_id_quiz_unique").on(t.id, t.quizId),
    foreignKey({ name: "questions_slot_same_quiz_fk", columns: [t.slotId, t.quizId], foreignColumns: [quizSlots.id, quizSlots.quizId] }),
    questionShapeCheck("questions_shape_check", t),
    check("questions_points_check", sql`${t.points} > 0`),
  ],
);

/**
 * Per-attempt presentation order. `optionOrders[questionId][displayIndex] = originalIndex`.
 * Neighbours see different orders, and the client only ever sends display indexes.
 * `questionOrder` lists exactly the questions this attempt was given (random-slot picks
 * included), so it also fixes WHICH questions count towards the attempt.
 */
export type AttemptLayout = { questionOrder: string[]; optionOrders: Record<string, number[]> };

export const attempts = pgTable(
  "attempts",
  {
    id: uuid().primaryKey().defaultRandom(),
    // RESTRICT: a quiz that students have attempted can't be deleted (that would erase grades).
    quizId: uuid()
      .notNull()
      .references(() => quizzes.id, { onDelete: "restrict" }),
    studentId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // 1, 2, ... up to the quiz's max_attempts (checked by a trigger).
    attemptNumber: integer().notNull().default(1),
    // The server's clock is the source of truth for the timer.
    startedAt: ts().notNull().defaultNow(),
    submittedAt: ts(),
    score: integer(),
    total: integer().notNull(),
    layout: jsonb().$type<AttemptLayout>(),
  },
  (t) => [
    // Each attempt number once per student per quiz, and at most one attempt open at a time.
    unique("attempts_quiz_student_number_unique").on(t.quizId, t.studentId, t.attemptNumber),
    uniqueIndex("attempts_one_open_idx").on(t.quizId, t.studentId).where(sql`${t.submittedAt} is null`),
    check("attempts_number_check", sql`${t.attemptNumber} >= 1`),
    index().on(t.studentId),
    unique("attempts_id_quiz_unique").on(t.id, t.quizId),
    check("attempts_score_check", sql`${t.score} is null or (${t.score} >= 0 and ${t.score} <= ${t.total})`),
    // A finished attempt always has a score, and an unfinished one never has.
    check("attempts_finished_check", sql`(${t.submittedAt} is null) = (${t.score} is null)`),
  ],
);

export const answers = pgTable(
  "answers",
  {
    attemptId: uuid()
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    questionId: uuid()
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    // Denormalised so the database can prove the question belongs to the attempt's quiz.
    quizId: uuid().notNull(),
    // Exactly one response column is set, by question type.
    // Always ORIGINAL option indexes (mapped from display indexes on save).
    selectedIndex: integer(), // single choice, true/false
    selectedIndexes: integer().array(), // multiple answer
    textAnswer: text(), // short answer, as typed
    numberAnswer: doublePrecision(), // numerical
  },
  (t) => [
    primaryKey({ columns: [t.attemptId, t.questionId] }),
    index().on(t.questionId),
    foreignKey({ name: "answers_attempt_same_quiz_fk", columns: [t.attemptId, t.quizId], foreignColumns: [attempts.id, attempts.quizId] }).onDelete("cascade"),
    foreignKey({ name: "answers_question_same_quiz_fk", columns: [t.questionId, t.quizId], foreignColumns: [questions.id, questions.quizId] }),
    check("answers_selected_index_check", sql`${t.selectedIndex} between 0 and 5`),
    check("answers_one_response_check", sql`num_nonnulls(${t.selectedIndex}, ${t.selectedIndexes}, ${t.textAnswer}, ${t.numberAnswer}) = 1`),
    check(
      "answers_selected_indexes_check",
      sql`${t.selectedIndexes} is null or (cardinality(${t.selectedIndexes}) <= 6 and 0 <= all(${t.selectedIndexes}) and 5 >= all(${t.selectedIndexes}))`,
    ),
    check("answers_text_length_check", sql`${t.textAnswer} is null or length(${t.textAnswer}) <= 500`),
  ],
);

/**
 * Gradebook overrides (4.6): the value the gradebook uses instead of the calculated one,
 * for one item (an assignment or a quiz) or, with neither set, for the course total.
 * Student work (submissions, attempts, scores) is never changed. Removing an override
 * sets its value(s) to NULL with a reason; the row stays so its history keeps pointing at it.
 */
export const gradeOverrides = pgTable(
  "grade_overrides",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    studentId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    assignmentId: uuid(),
    quizId: uuid(),
    // Item override: points that count instead of the calculated value (NULL = removed).
    points: doublePrecision(),
    // Course total override: a percentage and/or a letter of the course's scale (both NULL = removed).
    percent: doublePrecision(),
    letter: text(),
    reason: text().notNull(),
    setBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    unique("grade_overrides_target_unique").on(t.courseId, t.studentId, t.assignmentId, t.quizId).nullsNotDistinct(),
    index().on(t.studentId),
    foreignKey({ name: "grade_overrides_assignment_same_course_fk", columns: [t.assignmentId, t.courseId], foreignColumns: [assignments.id, assignments.courseId] }).onDelete("restrict"),
    foreignKey({ name: "grade_overrides_quiz_same_course_fk", columns: [t.quizId, t.courseId], foreignColumns: [quizzes.id, quizzes.courseId] }).onDelete("restrict"),
    // A course letter must be a band of the course's scale (so it can't be removed while used).
    foreignKey({ name: "grade_overrides_letter_in_scale_fk", columns: [t.courseId, t.letter], foreignColumns: [gradeBands.courseId, gradeBands.letter] }).onDelete("restrict"),
    check("grade_overrides_target_check", sql`num_nonnulls(${t.assignmentId}, ${t.quizId}) <= 1`),
    check(
      "grade_overrides_value_check",
      sql`case when ${t.assignmentId} is null and ${t.quizId} is null
        then ${t.points} is null and (${t.percent} is null or (${t.percent} >= 0 and ${t.percent} <= 100))
        else ${t.percent} is null and ${t.letter} is null and (${t.points} is null or ${t.points} >= 0) end`,
    ),
    check("grade_overrides_reason_check", sql`length(btrim(${t.reason})) between 1 and 1000`),
  ],
);

/** Append-only history of every override and removal (written by a trigger, 0007). */
export const gradeOverrideEvents = pgTable(
  "grade_override_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    overrideId: uuid()
      .notNull()
      .references(() => gradeOverrides.id, { onDelete: "restrict" }),
    courseId: uuid().notNull(),
    studentId: uuid().notNull(),
    assignmentId: uuid(),
    quizId: uuid(),
    oldPoints: doublePrecision(),
    newPoints: doublePrecision(),
    oldPercent: doublePrecision(),
    newPercent: doublePrecision(),
    oldLetter: text(),
    newLetter: text(),
    /**
     * 0016: the value the gradebook used WITHOUT any override at the moment of this change
     * (item rows: points; course-total rows: percent). Filled by the history trigger from the
     * transaction-local setting `eduwave.override_calculated`; NULL when nothing counted yet or
     * for rows written before 0016.
     */
    calculatedPoints: doublePrecision(),
    calculatedPercent: doublePrecision(),
    reason: text().notNull(),
    changedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.courseId, t.createdAt), index().on(t.overrideId)],
);

export const liveSessions = pgTable(
  "live_sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    sectionId: sectionRef(),
    title: text().notNull(),
    startsAt: ts().notNull(),
    durationMinutes: integer().notNull(),
    // Random, unguessable Jitsi room name.
    room: text().notNull().unique(),
    // 5.1: the class whiteboard, a course board of the same course (trigger, 0013).
    boardId: uuid().references((): AnyPgColumn => boards.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.courseId, t.startsAt),
    index().on(t.sectionId),
    index().on(t.boardId),
    sameCourseSection("live_sessions_section_same_course_fk", t),
    check("live_sessions_duration_check", sql`${t.durationMinutes} > 0`),
    // 5.0: Jitsi lower-cases room names, so server events are matched case-insensitively.
    index("live_sessions_room_lower_idx").on(sql`lower(${t.room})`),
  ],
);

/** Manual "mark as done" for resources and live sessions (quizzes/assignments complete on submit). */
export const completions = pgTable(
  "completions",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: uuid().notNull(),
    courseId: courseRef(),
    completedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] }), index().on(t.userId, t.courseId)],
);

/* ===================== completion and restrict access ===================== */
/*
 * Phase 3 P2 (4.7). Rows exist only where staff changed something: without a rule an
 * activity completes as before 4.7 (materials and live classes by a manual tick,
 * assignments and quizzes on submission) and nothing is restricted. Triggers in
 * drizzle/0008_completion_access.sql keep every reference inside its course and refuse
 * restriction cycles. See docs/DATABASE.md ("Plan for 0008").
 */

export const activityKindEnum = pgEnum("activity_kind", ["resource", "assignment", "quiz", "live"]);
export const completionConditionEnum = pgEnum("completion_condition", ["manual", "viewed", "submitted", "graded", "min_grade"]);
export const accessTargetKindEnum = pgEnum("access_target_kind", ["section", "resource", "assignment", "quiz", "live"]);
export const accessCombineEnum = pgEnum("access_combine", ["all", "any"]);
export const accessDisplayEnum = pgEnum("access_display", ["greyed", "hidden"]);
// `group` / `group_set` (4.8): member of one group / of any group in a set.
export const accessConditionKindEnum = pgEnum("access_condition_kind", ["from_date", "until_date", "completion", "grade", "group", "group_set"]);

/** A non-default completion condition for one activity. */
export const activityCompletionRules = pgTable(
  "activity_completion_rules",
  {
    itemId: uuid().primaryKey(),
    courseId: courseRef(),
    itemKind: activityKindEnum().notNull(),
    condition: completionConditionEnum().notNull(),
    // Minimum grade (% of points, released grades only); set exactly for `min_grade`.
    minPercent: integer(),
    updatedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.courseId),
    check(
      "activity_completion_rules_condition_check",
      sql`case when ${t.itemKind} in ('resource', 'live') then ${t.condition} in ('manual', 'viewed')
        else ${t.condition} in ('submitted', 'graded', 'min_grade') end`,
    ),
    check(
      "activity_completion_rules_min_check",
      sql`(${t.condition} = 'min_grade') = (${t.minPercent} is not null) and (${t.minPercent} is null or ${t.minPercent} between 1 and 100)`,
    ),
  ],
);

/** First time a student opened a material or joined a live class through eduWave. */
export const activityViews = pgTable(
  "activity_views",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: uuid().notNull(),
    courseId: courseRef(),
    viewedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] }), index().on(t.courseId, t.userId)],
);

/** Restrict access to one activity or section (conditions in access_conditions). */
export const accessRestrictions = pgTable(
  "access_restrictions",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    targetKind: accessTargetKindEnum().notNull(),
    targetId: uuid().notNull().unique(),
    combine: accessCombineEnum().notNull().default("all"),
    display: accessDisplayEnum().notNull().default("greyed"),
    updatedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [index().on(t.courseId), unique("access_restrictions_id_course_unique").on(t.id, t.courseId)],
);

export const accessConditions = pgTable(
  "access_conditions",
  {
    id: uuid().primaryKey().defaultRandom(),
    restrictionId: uuid().notNull(),
    courseId: uuid().notNull(),
    kind: accessConditionKindEnum().notNull(),
    // from_date / until_date
    at: ts(),
    // completion (any activity) / grade (an assignment or quiz) of the same course
    itemId: uuid(),
    minPercent: integer(),
    // group (4.8): a group of the same course; group_set: a set of the same course.
    groupId: uuid(),
    groupSetId: uuid(),
    position: integer().notNull().default(0),
  },
  (t) => [
    index().on(t.restrictionId),
    index().on(t.itemId),
    index().on(t.groupId),
    index().on(t.groupSetId),
    foreignKey({ name: "access_conditions_restriction_same_course_fk", columns: [t.restrictionId, t.courseId], foreignColumns: [accessRestrictions.id, accessRestrictions.courseId] }).onDelete("cascade"),
    // A group or set used by a restriction can't be deleted (that would open the restricted item).
    foreignKey({ name: "access_conditions_group_same_course_fk", columns: [t.groupId, t.courseId], foreignColumns: [courseGroups.id, courseGroups.courseId] }),
    foreignKey({ name: "access_conditions_group_set_same_course_fk", columns: [t.groupSetId, t.courseId], foreignColumns: [groupSets.id, groupSets.courseId] }),
    check(
      "access_conditions_shape_check",
      // coalesce: a NULL result (e.g. min_percent missing) must fail, not pass. Compared as
      // text: 0009 adds the group kinds and this check in the same transaction.
      sql`coalesce(case ${t.kind}::text
        when 'from_date' then ${t.at} is not null and ${t.itemId} is null and ${t.minPercent} is null and ${t.groupId} is null and ${t.groupSetId} is null
        when 'until_date' then ${t.at} is not null and ${t.itemId} is null and ${t.minPercent} is null and ${t.groupId} is null and ${t.groupSetId} is null
        when 'completion' then ${t.at} is null and ${t.itemId} is not null and ${t.minPercent} is null and ${t.groupId} is null and ${t.groupSetId} is null
        when 'grade' then ${t.at} is null and ${t.itemId} is not null and ${t.minPercent} between 1 and 100 and ${t.groupId} is null and ${t.groupSetId} is null
        when 'group' then ${t.at} is null and ${t.itemId} is null and ${t.minPercent} is null and ${t.groupId} is not null and ${t.groupSetId} is null
        when 'group_set' then ${t.at} is null and ${t.itemId} is null and ${t.minPercent} is null and ${t.groupId} is null and ${t.groupSetId} is not null
      end, false)`,
    ),
  ],
);

/** Course completion criteria: a minimum course total (optional) ... */
export const courseCompletionSettings = pgTable(
  "course_completion_settings",
  {
    courseId: uuid()
      .primaryKey()
      .references(() => courses.id, { onDelete: "cascade" }),
    minTotalPercent: integer(),
    updatedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [check("course_completion_settings_min_check", sql`${t.minTotalPercent} is null or ${t.minTotalPercent} between 1 and 100`)],
);

/** ... and the activities that must be complete. */
export const courseCompletionItems = pgTable(
  "course_completion_items",
  {
    courseId: courseRef(),
    itemId: uuid().notNull(),
    itemKind: activityKindEnum().notNull(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.itemId] })],
);

/** When a student completed a course: written once, never changed (append-only). */
export const courseCompletions = pgTable(
  "course_completions",
  {
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    completedAt: ts().notNull(),
    recordedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.userId] }), index().on(t.userId)],
);

/* ===================== overrides, extensions, activity (4.10) ===================== */
/*
 * Per-student or per-group quiz overrides and assignment extensions. NULL values keep the
 * item's own value; removing one sets every value to NULL (the row stays for its history).
 * Precedence lives in SQL (eduwave_quiz_override / eduwave_assignment_extension, 0011) so
 * the triggers and the app agree. See docs/DATABASE.md ("Plan for 0011").
 */

export const quizOverrides = pgTable(
  "quiz_overrides",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: uuid().notNull(),
    quizId: uuid().notNull(),
    userId: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    groupId: uuid(),
    timeLimitMinutes: integer(),
    opensAt: ts(),
    deadline: ts(),
    maxAttempts: integer(),
    reason: text().notNull(),
    setBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "quiz_overrides_quiz_same_course_fk", columns: [t.quizId, t.courseId], foreignColumns: [quizzes.id, quizzes.courseId] }).onDelete("cascade"),
    // A group with an override can't be deleted (that would silently take the extra time away).
    foreignKey({ name: "quiz_overrides_group_same_course_fk", columns: [t.groupId, t.courseId], foreignColumns: [courseGroups.id, courseGroups.courseId] }).onDelete("restrict"),
    unique("quiz_overrides_target_unique").on(t.quizId, t.userId, t.groupId).nullsNotDistinct(),
    index().on(t.userId),
    index().on(t.groupId),
    index().on(t.courseId),
    check("quiz_overrides_target_check", sql`num_nonnulls(${t.userId}, ${t.groupId}) = 1`),
    check("quiz_overrides_time_limit_check", sql`${t.timeLimitMinutes} is null or ${t.timeLimitMinutes} between 1 and 1440`),
    check("quiz_overrides_attempts_check", sql`${t.maxAttempts} is null or ${t.maxAttempts} between 1 and 10`),
    check("quiz_overrides_opens_check", sql`${t.opensAt} is null or ${t.deadline} is null or ${t.opensAt} < ${t.deadline}`),
    check("quiz_overrides_reason_check", sql`length(btrim(${t.reason})) between 1 and 1000`),
  ],
);

export const assignmentExtensions = pgTable(
  "assignment_extensions",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: uuid().notNull(),
    assignmentId: uuid().notNull(),
    userId: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    groupId: uuid(),
    dueAt: ts(),
    lateDays: integer(),
    reason: text().notNull(),
    setBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "assignment_extensions_assignment_same_course_fk", columns: [t.assignmentId, t.courseId], foreignColumns: [assignments.id, assignments.courseId] }).onDelete("cascade"),
    foreignKey({ name: "assignment_extensions_group_same_course_fk", columns: [t.groupId, t.courseId], foreignColumns: [courseGroups.id, courseGroups.courseId] }).onDelete("restrict"),
    unique("assignment_extensions_target_unique").on(t.assignmentId, t.userId, t.groupId).nullsNotDistinct(),
    index().on(t.userId),
    index().on(t.groupId),
    index().on(t.courseId),
    check("assignment_extensions_target_check", sql`num_nonnulls(${t.userId}, ${t.groupId}) = 1`),
    check("assignment_extensions_late_check", sql`${t.lateDays} is null or ${t.lateDays} between 0 and 60`),
    check("assignment_extensions_reason_check", sql`length(btrim(${t.reason})) between 1 and 1000`),
  ],
);

/** Every override/extension insert and change (trigger, 0011), kept forever. Append-only. */
export const overrideEvents = pgTable(
  "override_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: uuid().notNull(),
    quizId: uuid(),
    assignmentId: uuid(),
    userId: uuid(),
    groupId: uuid(),
    oldValues: jsonb().$type<Record<string, unknown>>(),
    newValues: jsonb().$type<Record<string, unknown>>().notNull(),
    reason: text().notNull(),
    changedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.courseId, t.createdAt), check("override_events_target_check", sql`num_nonnulls(${t.quizId}, ${t.assignmentId}) = 1`)],
);

/**
 * University-wide quiz extra time per student (SPEC-7 7a, 0015), set by people with the
 * `accommodation.manage` capability (administrators by default). The multiplier applies to
 * the time limit of every quiz the student takes, after any course override of the time
 * limit: effective = ceil((override ?? quiz limit) × multiplier), never past the deadline
 * (src/lib/overrides.ts, SQL eduwave_effective_time_limit). One row per student; removing
 * sets the multiplier (and note) to NULL with a reason. Never deleted (trigger).
 * The note is for staff only; students never receive it, the reason or the history.
 */
export const studentAccommodations = pgTable(
  "student_accommodations",
  {
    userId: uuid()
      .primaryKey()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    timeMultiplier: numeric({ precision: 3, scale: 2, mode: "number" }),
    note: text(),
    reason: text().notNull(),
    setBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    check("student_accommodations_multiplier_check", sql`${t.timeMultiplier} is null or ${t.timeMultiplier} between 1.01 and 3.00`),
    check("student_accommodations_note_check", sql`${t.note} is null or (${t.timeMultiplier} is not null and length(btrim(${t.note})) between 1 and 500)`),
    check("student_accommodations_reason_check", sql`length(btrim(${t.reason})) between 1 and 1000`),
  ],
);

/** Every accommodation insert and change (trigger, 0015), kept forever. Append-only. The note itself isn't copied. */
export const accommodationEvents = pgTable(
  "accommodation_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    oldTimeMultiplier: numeric({ precision: 3, scale: 2, mode: "number" }),
    newTimeMultiplier: numeric({ precision: 3, scale: 2, mode: "number" }),
    noteChanged: boolean().notNull(),
    reason: text().notNull(),
    changedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const activityEventKindEnum = pgEnum("activity_event_kind", [
  "course_viewed",
  "resource_viewed",
  "file_downloaded",
  "quiz_started",
  "quiz_submitted",
  "assignment_submitted",
  "post_created",
]);

/**
 * Students' course activity (4.10), for participation reports. Only what is needed: who,
 * which course, which item (a resource, quiz, assignment or thread; no FK), what, when.
 * Never edited; old rows may be deleted (retention is open decision D7).
 */
export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    itemId: uuid(),
    kind: activityEventKindEnum().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.courseId, t.createdAt), index().on(t.courseId, t.userId, t.createdAt), index().on(t.itemId)],
);

/* ============================== community ============================== */

/** Discussion threads. Announcements are instructor-only threads that notify everyone. */
export const threads = pgTable(
  "threads",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    authorId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text().notNull(),
    body: text().notNull(),
    isAnnouncement: boolean().notNull().default(false),
    pinned: boolean().notNull().default(false),
    locked: boolean().notNull().default(false),
    createdAt: createdAt(),
    lastActivityAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.courseId, t.lastActivityAt),
    index().on(t.authorId),
    index("threads_announcements_idx").on(t.courseId, t.createdAt).where(sql`${t.isAnnouncement}`),
  ],
);

export const posts = pgTable(
  "posts",
  {
    id: uuid().primaryKey().defaultRandom(),
    threadId: uuid()
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    authorId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.threadId, t.createdAt), index().on(t.authorId)],
);

/** Course boards (5.1): what enrolled students may do on the board. */
export const boardStudentAccessEnum = pgEnum("board_student_access", ["view", "edit"]);

export const boards = pgTable(
  "boards",
  {
    id: uuid().primaryKey().defaultRandom(),
    ownerId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Set when an instructor shares the board read-only with a course.
    sharedCourseId: uuid().references(() => courses.id, { onDelete: "set null" }),
    // 5.1: a course board belongs to this course (owner_id = the staff member who created it; it
    // grants nothing). NULL = a personal board, exactly as before. Never changes (trigger, 0013).
    courseId: uuid().references((): AnyPgColumn => courses.id, { onDelete: "cascade" }),
    // Course boards only: may enrolled students draw (edit) or only watch (view)?
    studentAccess: boardStudentAccessEnum(),
    title: text().notNull(),
    scene: jsonb().$type<{ elements: unknown[]; files?: Record<string, unknown> }>().notNull(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.ownerId),
    index().on(t.sharedCourseId),
    index().on(t.courseId),
    check("boards_course_shape_check", sql`(${t.courseId} is null) = (${t.studentAccess} is null) and (${t.courseId} is null or ${t.sharedCourseId} is null)`),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text().notNull(),
    body: text(),
    link: text(),
    readAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.userId, t.createdAt),
    // The unread badge runs on every page.
    index("notifications_unread_idx").on(t.userId).where(sql`${t.readAt} is null`),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text().notNull(),
    done: boolean().notNull().default(false),
    dueDate: ts(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId)],
);

/* ============================== attendance ============================== */
/*
 * Phase 3. Policy is configuration, never code: the minimum percentage (if any) and how
 * much a "late" counts are per-course settings (no university policy is assumed, D3).
 * Every change to a record is logged by a database trigger into attendance_events
 * (append-only), so no code path can skip the history. See docs/DATABASE.md.
 */

export const attendanceStatusEnum = pgEnum("attendance_status", ["present", "absent", "late", "excused"]);
export const correctionStatusEnum = pgEnum("correction_status", ["pending", "approved", "rejected"]);

export const attendanceSettings = pgTable(
  "attendance_settings",
  {
    courseId: uuid()
      .primaryKey()
      .references(() => courses.id, { onDelete: "cascade" }),
    // Minimum attendance shown to students and staff; null = no threshold configured.
    thresholdPercent: integer(),
    // How much a "late" counts towards attendance (100 = like present, 0 = like absent).
    lateCreditPercent: integer().notNull().default(100),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    check("attendance_settings_threshold_check", sql`${t.thresholdPercent} is null or ${t.thresholdPercent} between 0 and 100`),
    check("attendance_settings_late_check", sql`${t.lateCreditPercent} between 0 and 100`),
  ],
);

export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    courseId: courseRef(),
    // Optional: the class section this meeting was for (its roster comes from student_sections).
    sectionId: uuid().references(() => classSections.id, { onDelete: "restrict" }),
    // Optional: the live class this meeting was held as (5.0: attendance proposed from it).
    liveSessionId: uuid().references(() => liveSessions.id, { onDelete: "set null" }),
    heldAt: ts().notNull(),
    topic: text(),
    createdBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    // 5.0: the minimum staff chose when proposing marks from the live class (no default, D3).
    liveMinMinutes: integer(),
    liveMinPercent: integer(),
  },
  (t) => [
    index().on(t.courseId, t.heldAt),
    check(
      "attendance_sessions_live_min_check",
      sql`num_nonnulls(${t.liveMinMinutes}, ${t.liveMinPercent}) <= 1 and (${t.liveMinMinutes} is null or ${t.liveMinMinutes} between 1 and 1440) and (${t.liveMinPercent} is null or ${t.liveMinPercent} between 1 and 100)`,
    ),
  ],
);

export const attendanceRecords = pgTable(
  "attendance_records",
  {
    // RESTRICT: a session with records can't be deleted (attendance is an academic record).
    sessionId: uuid()
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: "restrict" }),
    studentId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    status: attendanceStatusEnum().notNull(),
    markedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    markedAt: ts().notNull().defaultNow(),
    // Why it was set or changed (e.g. "correction approved"); copied into the history.
    note: text(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.studentId] }), index().on(t.studentId)],
);

/** Append-only history of every attendance mark and change (written by a trigger). */
export const attendanceEvents = pgTable(
  "attendance_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    sessionId: uuid()
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: "restrict" }),
    studentId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    oldStatus: attendanceStatusEnum(),
    newStatus: attendanceStatusEnum().notNull(),
    changedBy: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    reason: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.sessionId, t.studentId, t.createdAt)],
);

export const attendanceCorrections = pgTable(
  "attendance_corrections",
  {
    id: uuid().primaryKey().defaultRandom(),
    sessionId: uuid()
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: "restrict" }),
    studentId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    requestedStatus: attendanceStatusEnum().notNull(),
    reason: text().notNull(),
    status: correctionStatusEnum().notNull().default("pending"),
    requestedAt: createdAt(),
    decidedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    decidedAt: ts(),
    decisionNote: text(),
  },
  (t) => [
    index().on(t.sessionId),
    index().on(t.studentId),
    // At most one open request per student per session.
    uniqueIndex("attendance_corrections_one_pending_idx").on(t.sessionId, t.studentId).where(sql`${t.status} = 'pending'`),
    check("attendance_corrections_decision_check", sql`(${t.status} = 'pending') = (${t.decidedAt} is null)`),
  ],
);

/* ======================= live classes: captured participation ======================= */
/*
 * Phase 4a (5.0). Filled only when a university Jitsi server is configured (D5): its
 * event_sync plugin posts room and occupant events to /api/live/events/... Raw events are
 * kept once each (dedup_key), intervals are built from them. Triggers in
 * drizzle/0012_live_attendance.sql keep intervals consistent. See docs/DATABASE.md.
 */

export const liveEventKindEnum = pgEnum("live_event_kind", ["room_created", "room_destroyed", "occupant_joined", "occupant_left"]);
export const liveLeaveSourceEnum = pgEnum("live_leave_source", ["event", "room_destroyed"]);

/** Server events as received (append-only for updates; deleted with their live class). */
export const liveEvents = pgTable(
  "live_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    liveSessionId: uuid()
      .notNull()
      .references(() => liveSessions.id, { onDelete: "cascade" }),
    // The plugin sends no event id: SHA-256 of the fields that identify one event.
    dedupKey: text().notNull().unique(),
    kind: liveEventKindEnum().notNull(),
    meetingId: text(),
    breakoutRoomId: text(),
    occupantJid: text(),
    // The token's context.user.id as sent (an eduWave user id when the token came from us).
    participantId: text(),
    occurredAt: ts().notNull(),
    payload: jsonb().notNull(),
    receivedAt: createdAt(),
  },
  (t) => [index().on(t.liveSessionId, t.occurredAt)],
);

/** One row per time a user entered the room (or a breakout room) of a live class. */
export const liveParticipation = pgTable(
  "live_participation",
  {
    id: uuid().primaryKey().defaultRandom(),
    liveSessionId: uuid()
      .notNull()
      .references(() => liveSessions.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    meetingId: text(),
    // '' = the main room.
    breakoutRoomId: text().notNull().default(""),
    occupantJid: text().notNull(),
    joinedAt: ts().notNull(),
    leftAt: ts(),
    leftSource: liveLeaveSourceEnum(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("live_participation_occupancy_unique").on(t.liveSessionId, t.breakoutRoomId, t.occupantJid, t.joinedAt),
    index().on(t.liveSessionId, t.userId),
    index().on(t.userId),
    check("live_participation_left_check", sql`(${t.leftAt} is null) = (${t.leftSource} is null) and (${t.leftAt} is null or ${t.leftAt} >= ${t.joinedAt})`),
  ],
);

/* ======================= course doubt chat (5.2) ======================= */
/*
 * Phase 4c (SPEC-10). A private conversation ("doubt") between ONE student and the staff of ONE
 * course. Only that student and the course's staff may read it (checked on the server; admins get
 * no access). Status is derived by a trigger from who wrote last; messages are never edited and
 * can be deleted by their author for 5 minutes only, with an append-only history. Triggers in
 * drizzle/0014_doubt_chat.sql. See docs/DATABASE.md ("Plan for 0014_doubt_chat").
 */

export const doubtStatusEnum = pgEnum("doubt_status", ["open", "answered", "resolved"]);
export const doubtEventKindEnum = pgEnum("doubt_event_kind", ["resolved", "locked", "unlocked", "message_deleted"]);

export const doubtConversations = pgTable(
  "doubt_conversations",
  {
    id: uuid().primaryKey().defaultRandom(),
    // RESTRICT: a conversation is never deleted as a side effect of deleting a course or a user.
    courseId: uuid()
      .notNull()
      .references((): AnyPgColumn => courses.id, { onDelete: "restrict" }),
    studentId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    subject: text().notNull(),
    // open = new or the student wrote last; answered = staff wrote last (both derived by a trigger).
    status: doubtStatusEnum().notNull().default("open"),
    createdAt: createdAt(),
    lastMessageAt: ts().notNull().defaultNow(),
    lastStudentMessageAt: ts(),
    lastStaffMessageAt: ts(),
    resolvedAt: ts(),
    resolvedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    lockedAt: ts(),
    lockedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    lockReason: text(),
    // Who made the last manual change (resolve, lock, unlock): the actor of its history event.
    changedBy: uuid().references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
  },
  (t) => [
    unique("doubt_conversations_id_course_unique").on(t.id, t.courseId),
    index().on(t.courseId, t.lastMessageAt),
    index().on(t.studentId, t.lastMessageAt),
    check("doubt_conversations_subject_check", sql`char_length(${t.subject}) between 3 and 150`),
    check("doubt_conversations_resolved_check", sql`(${t.status} = 'resolved') = (${t.resolvedAt} is not null) and (${t.resolvedAt} is null) = (${t.resolvedBy} is null)`),
    check(
      "doubt_conversations_lock_check",
      sql`num_nonnulls(${t.lockedAt}, ${t.lockedBy}, ${t.lockReason}) in (0, 3) and (${t.lockReason} is null or char_length(${t.lockReason}) between 3 and 500)`,
    ),
  ],
);

export const doubtMessages = pgTable(
  "doubt_messages",
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid().notNull(),
    // The conversation's course (composite FK): a message can't be filed under another course.
    courseId: uuid().notNull(),
    authorId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    // Safe Markdown (src/components/markdown.tsx). '' = attachments or an item link only, or deleted.
    body: text().notNull().default(""),
    // "Link a course item": an activity of the same course (checked by a trigger).
    itemId: uuid(),
    itemKind: activityKindEnum(),
    createdAt: createdAt(),
    // Set when the author deletes the message (within 5 minutes; text, item and attachments removed).
    deletedAt: ts(),
  },
  (t) => [
    foreignKey({ name: "doubt_messages_conversation_fk", columns: [t.conversationId, t.courseId], foreignColumns: [doubtConversations.id, doubtConversations.courseId] }).onDelete("restrict"),
    unique("doubt_messages_id_conversation_unique").on(t.id, t.conversationId),
    index().on(t.conversationId, t.createdAt),
    index().on(t.authorId),
    check("doubt_messages_body_check", sql`char_length(${t.body}) <= 4000`),
    check("doubt_messages_item_check", sql`(${t.itemId} is null) = (${t.itemKind} is null)`),
    check("doubt_messages_deleted_check", sql`${t.deletedAt} is null or (${t.body} = '' and ${t.itemId} is null)`),
  ],
);

/** Images and PDFs attached to a message (stored privately, never in `files`: see the plan). */
export const doubtAttachments = pgTable(
  "doubt_attachments",
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid().notNull(),
    conversationId: uuid().notNull(),
    uploaderId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    name: text().notNull(),
    mimeType: text().notNull(),
    size: integer().notNull(),
    data: bytea().notNull(),
    // 0..2 and unique per message: at most 3 attachments per message.
    position: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "doubt_attachments_message_fk", columns: [t.messageId, t.conversationId], foreignColumns: [doubtMessages.id, doubtMessages.conversationId] }).onDelete("restrict"),
    unique("doubt_attachments_position_unique").on(t.messageId, t.position),
    index().on(t.conversationId),
    check("doubt_attachments_type_check", sql`${t.mimeType} in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')`),
    check("doubt_attachments_size_check", sql`${t.size} between 1 and 8388608 and ${t.size} = octet_length(${t.data})`),
    check("doubt_attachments_name_check", sql`char_length(${t.name}) between 1 and 120`),
    check("doubt_attachments_position_check", sql`${t.position} between 0 and 2`),
  ],
);

/** When each participant last read a conversation (unread badges). Not a record: CASCADE. */
export const doubtReads = pgTable(
  "doubt_reads",
  {
    conversationId: uuid()
      .notNull()
      .references(() => doubtConversations.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readAt: ts().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] }), index().on(t.userId)],
);

/** Append-only history: deleted messages, resolving, locking and unlocking (written by triggers). */
export const doubtEvents = pgTable(
  "doubt_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid()
      .notNull()
      .references(() => doubtConversations.id, { onDelete: "restrict" }),
    messageId: uuid().references(() => doubtMessages.id, { onDelete: "restrict" }),
    kind: doubtEventKindEnum().notNull(),
    actorId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: "restrict" }),
    // The lock reason (locked events).
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.conversationId, t.createdAt), index().on(t.messageId), check("doubt_events_message_check", sql`(${t.kind} = 'message_deleted') = (${t.messageId} is not null)`)],
);
