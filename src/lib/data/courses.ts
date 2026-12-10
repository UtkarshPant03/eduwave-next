/**
 * Course listings, catalogue, outline (sections + activities) and progress.
 */
import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Db } from "@/db";
import { describeRestriction, isDefaultRule, ruleLabel } from "@/lib/completion";
import { formatDateTime } from "@/lib/format";
import { finalizeExpiredAttempts } from "@/lib/quiz-engine";
import { accessRules, completionRules, studentCourseState } from "./availability";
import { timeMultiplierFor } from "./accommodations";
import { assignmentExtensionsFor, quizOverridesFor } from "./overrides";
import { effectiveAssignment, effectiveQuiz } from "@/lib/overrides";
import { countOf, outer, staffOf } from "./sql";

const { courses, enrollments, users, sections, resources, files, assignments, quizzes, liveSessions } = schema;

const enrolledCount = countOf(sql`select count(*) from enrollments e where e.course_id = ${outer("courses", "id")}`);

/** Total gradable/completable activities in a course (for progress). Labels (4.10) never count. */
const activityCount = countOf(sql`
  (select count(*) from resources r where r.course_id = ${outer("courses", "id")} and r.kind <> 'label') +
  (select count(*) from assignments a where a.course_id = ${outer("courses", "id")}) +
  (select count(*) from quizzes q where q.course_id = ${outer("courses", "id")}) +
  (select count(*) from live_sessions l where l.course_id = ${outer("courses", "id")})`);

/** Activities a given student has completed in the outer course. */
const doneCount = (userId: string) =>
  countOf(sql`
  (select count(*) from completions c where c.course_id = ${outer("courses", "id")} and c.user_id = ${userId}
     -- only ticks whose item still exists (rows from before migration 0002 may be orphaned)
     and (exists (select 1 from resources r where r.id = c.item_id) or exists (select 1 from live_sessions l where l.id = c.item_id))) +
  -- distinct: a quiz with several attempts counts once
  (select count(distinct at.quiz_id) from attempts at join quizzes q on q.id = at.quiz_id
     where q.course_id = ${outer("courses", "id")} and at.student_id = ${userId} and at.submitted_at is not null) +
  (select count(*) from submissions s join assignments a on a.id = s.assignment_id
     where a.course_id = ${outer("courses", "id")} and s.student_id = ${userId})`);

const courseCard = {
  id: courses.id,
  code: courses.code,
  title: courses.title,
  term: courses.term,
  department: courses.department,
  credits: courses.credits,
  color: courses.color,
  published: courses.published,
};

/** Courses where the user is on the course staff (any role). */
export function listInstructorCourses(instructorId: string) {
  return db
    .select({
      ...courseCard,
      students: enrolledCount,
      activities: activityCount,
      toGrade: countOf(sql`select count(*) from submissions s join assignments a on a.id = s.assignment_id
        where a.course_id = ${outer("courses", "id")} and s.grade is null`),
    })
    .from(courses)
    .where(staffOf(instructorId))
    .orderBy(desc(courses.term), asc(courses.code));
}

/**
 * A student's courses with progress. Courses without completion rules or restrictions use
 * the SQL counts (the pre-4.7 numbers); courses with any (4.7) are evaluated on the server,
 * counting only the activities the student can see.
 */
export async function listStudentCourses(userId: string) {
  const rows = await db
    .select({ ...courseCard, instructor: users.name, activities: activityCount, done: doneCount(userId) })
    .from(courses)
    .innerJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, userId)))
    .innerJoin(users, eq(users.id, courses.instructorId))
    .where(eq(courses.published, true))
    .orderBy(asc(courses.code));
  if (rows.length === 0) return rows;
  const ids = rows.map((r) => r.id);
  const [withRules, withRestrictions] = await Promise.all([
    db.selectDistinct({ id: schema.activityCompletionRules.courseId }).from(schema.activityCompletionRules).where(inArray(schema.activityCompletionRules.courseId, ids)),
    db.selectDistinct({ id: schema.accessRestrictions.courseId }).from(schema.accessRestrictions).where(inArray(schema.accessRestrictions.courseId, ids)),
  ]);
  const custom = new Set([...withRules, ...withRestrictions].map((r) => r.id));
  if (custom.size === 0) return rows;
  await finalizeExpiredAttempts({ studentId: userId });
  return Promise.all(
    rows.map(async (r) => {
      if (!custom.has(r.id)) return r;
      const state = await studentCourseState(r.id, userId);
      const labels = new Set(state.activities.filter((a) => a.label).map((a) => a.id));
      const visible = [...state.items].filter(([id, i]) => !i.access.hidden && !labels.has(id)).map(([, i]) => i);
      return { ...r, activities: visible.length, done: visible.filter((i) => i.completion.complete).length };
    }),
  );
}

/** Published courses with whether the student is already enrolled. Keys are never returned. */
export function courseCatalog(userId: string) {
  return db
    .select({
      ...courseCard,
      description: courses.description,
      instructor: users.name,
      students: enrolledCount,
      selfEnrol: sql<boolean>`${courses.enrollmentKey} is not null`,
      enrolled: sql<boolean>`exists (select 1 from enrollments e where e.course_id = ${outer("courses", "id")} and e.user_id = ${userId})`,
    })
    .from(courses)
    .innerJoin(users, eq(users.id, courses.instructorId))
    .where(eq(courses.published, true))
    .orderBy(asc(courses.department), asc(courses.code));
}

/** Enrolled users of a course; pass `onlyUserId` to fetch one (filtered in SQL). */
export function courseParticipants(courseId: string, onlyUserId?: string, exec: Db = db) {
  return exec
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      studentId: users.studentId,
      program: users.program,
      enrolledAt: enrollments.enrolledAt,
      lastLoginAt: users.lastLoginAt,
      active: users.active,
    })
    .from(enrollments)
    .innerJoin(users, eq(users.id, enrollments.userId))
    .where(and(eq(enrollments.courseId, courseId), onlyUserId ? eq(enrollments.userId, onlyUserId) : undefined))
    .orderBy(asc(users.name));
}

export type OutlineItem = {
  kind: "resource" | "assignment" | "quiz" | "live";
  /** Resources (4.10): a link/file material, a page, a folder or a label. */
  resourceKind?: "material" | "page" | "folder" | "label";
  /** Folders: how many files they hold. */
  fileCount?: number;
  id: string;
  title: string;
  description?: string | null;
  date?: Date | null; // due date / deadline / start time
  href?: string | null; // external link or file download
  meta?: string | null;
  file?: { name: string; size: number; mimeType: string } | null;
  done?: boolean;
  /** Student view (4.7): why the item can't be used yet (shown greyed, no link). */
  locked?: string | null;
  /** Student view: what is still needed to complete it (non-default conditions only). */
  hint?: string | null;
  /** Student view: completion is a manual tick (the "Mark as done" checkbox is shown). */
  manual?: boolean;
  /** Student view: completion needs a view, so the link goes through eduWave to record it. */
  track?: boolean;
  /** Staff view: the restriction and a non-default completion condition, summarised. */
  restriction?: string | null;
  completionRule?: string | null;
};
export type OutlineSection = {
  id: string | null;
  title: string;
  summary: string | null;
  position: number;
  items: OutlineItem[];
  /** Student view: why the section isn't available yet. */
  locked?: string | null;
  /** Staff view: the section's restriction, summarised. */
  restriction?: string | null;
};

/**
 * Course page structure. Pass `studentId` for a student's view: their completion state,
 * and restrictions applied (4.7): hidden items and sections are left out entirely, and
 * greyed ones carry only their title and the reason (no link, file or description).
 */
export async function courseOutline(courseId: string, studentId?: string): Promise<OutlineSection[]> {
  if (studentId) await finalizeExpiredAttempts({ studentId });
  const [secs, res, asg, qz, live] = await Promise.all([
    db.select().from(sections).where(eq(sections.courseId, courseId)).orderBy(asc(sections.position)),
    db
      .select({
        // Not the page body (it can be long): the outline only needs the title.
        r: { id: resources.id, sectionId: resources.sectionId, title: resources.title, description: resources.description, kind: resources.kind, url: resources.url, fileId: resources.fileId },
        fileName: files.name,
        fileSize: files.size,
        mimeType: files.mimeType,
        folderFiles: sql<number>`(select count(*) from resource_files rf where rf.resource_id = ${resources.id})`.mapWith(Number),
      })
      .from(resources)
      .leftJoin(files, eq(files.id, resources.fileId))
      .where(eq(resources.courseId, courseId))
      .orderBy(asc(resources.createdAt)),
    db.select().from(assignments).where(eq(assignments.courseId, courseId)).orderBy(asc(assignments.dueAt)),
    db.select().from(quizzes).where(eq(quizzes.courseId, courseId)).orderBy(asc(quizzes.deadline)),
    db.select().from(liveSessions).where(eq(liveSessions.courseId, courseId)).orderBy(asc(liveSessions.startsAt)),
  ]);

  const all: (OutlineItem & { sectionId: string | null })[] = [
    ...res.map(({ r, fileName, fileSize, mimeType, folderFiles }) => ({
      kind: "resource" as const,
      resourceKind: r.kind,
      id: r.id,
      sectionId: r.sectionId,
      title: r.title,
      description: r.description,
      // Pages and folders open inside eduWave (the outline builds their link per role); labels have none.
      href: r.kind === "material" ? (r.fileId ? `/files/${r.fileId}` : r.url) : null,
      meta: r.kind === "material" && r.url ? new URL(r.url).hostname : r.kind === "folder" ? `${folderFiles} file${folderFiles === 1 ? "" : "s"}` : null,
      fileCount: r.kind === "folder" ? folderFiles : undefined,
      file: r.fileId && fileName ? { name: fileName, size: fileSize ?? 0, mimeType: mimeType ?? "" } : null,
    })),
    ...asg.map((a) => ({ kind: "assignment" as const, id: a.id, sectionId: a.sectionId, title: a.title, date: a.dueAt, meta: `${a.maxPoints} pts` })),
    ...qz.map((q) => ({ kind: "quiz" as const, id: q.id, sectionId: q.sectionId, title: q.title, date: q.deadline, meta: `${q.timeLimitMinutes} min` })),
    ...live.map((l) => ({ kind: "live" as const, id: l.id, sectionId: l.sectionId, title: l.title, date: l.startsAt, meta: `${l.durationMinutes} min` })),
  ];

  // 4.10: a student sees their own due dates and deadlines (extensions and overrides),
  // and their own time limits with university extra time (7a).
  if (studentId) {
    const [qo, ae, multiplier] = await Promise.all([
      quizOverridesFor(studentId, qz.map((q) => q.id)),
      assignmentExtensionsFor(studentId, asg.map((a) => a.id)),
      qz.length ? timeMultiplierFor(studentId) : null,
    ]);
    if (qo.size || ae.size || multiplier != null) {
      const quizDate = new Map(qz.map((q) => [q.id, effectiveQuiz(q, qo.get(q.id), multiplier)]));
      const asgDate = new Map(asg.map((a) => [a.id, effectiveAssignment(a, ae.get(a.id))]));
      for (const i of all) {
        if (i.kind === "quiz") {
          const q = quizDate.get(i.id);
          if (q) Object.assign(i, { date: q.deadline, meta: `${q.timeLimitMinutes} min` });
        } else if (i.kind === "assignment") {
          const a = asgDate.get(i.id);
          if (a) i.date = a.dueAt;
        }
      }
    }
  }

  let items = all;
  let sectionLock = new Map<string, string | null>();
  let hiddenSections = new Set<string>();
  const staffNotes = new Map<string, { restriction: string | null; completionRule: string | null }>();
  if (studentId) {
    const state = await studentCourseState(courseId, studentId);
    hiddenSections = new Set([...state.sections].filter(([, a]) => a.hidden).map(([id]) => id));
    sectionLock = new Map([...state.sections].filter(([, a]) => !a.open && !a.hidden).map(([id, a]) => [id, a.reason]));
    items = all.flatMap((i): (OutlineItem & { sectionId: string | null })[] => {
      const s = state.items.get(i.id);
      if (!s || s.access.hidden) return [];
      // Labels (4.10) never complete: no tick, no "done", no hint.
      const label = i.resourceKind === "label";
      const base = { ...i, done: label ? undefined : s.completion.complete, manual: !label && s.rule.condition === "manual" };
      if (!s.access.open) {
        // Greyed: the title and the reason only.
        return [{ ...base, locked: s.access.reason ?? "Not available yet", href: null, file: null, description: null, meta: null, manual: false }];
      }
      const custom = !isDefaultRule(i.kind, s.rule);
      if (label) return [base];
      return [{ ...base, track: s.rule.condition === "viewed", hint: custom && !s.completion.complete ? s.completion.reason : null }];
    });
  } else {
    const [rules, restrictions] = await Promise.all([completionRules(courseId), accessRules(courseId)]);
    const title = (id: string) => all.find((i) => i.id === id)?.title ?? "a deleted activity";
    for (const [targetId, r] of restrictions) staffNotes.set(targetId, { restriction: describeRestriction(r, title, formatDateTime), completionRule: null });
    for (const i of all) {
      const rule = rules.get(i.id);
      if (rule && !isDefaultRule(i.kind, rule)) staffNotes.set(i.id, { restriction: staffNotes.get(i.id)?.restriction ?? null, completionRule: ruleLabel(i.kind, rule) });
    }
    items = all.map((i) => ({ ...i, restriction: staffNotes.get(i.id)?.restriction ?? null, completionRule: staffNotes.get(i.id)?.completionRule ?? null }));
  }

  const general: OutlineSection = { id: null, title: "General", summary: null, position: -1, items: items.filter((i) => !i.sectionId) };
  const result = secs
    .filter((s) => !hiddenSections.has(s.id))
    .map((s) => ({
      id: s.id,
      title: s.title,
      summary: s.summary,
      position: s.position,
      items: items.filter((i) => i.sectionId === s.id),
      locked: sectionLock.get(s.id) ?? null,
      restriction: staffNotes.get(s.id)?.restriction ?? null,
    }));
  return general.items.length ? [general, ...result] : result;
}

export function listSections(courseId: string) {
  return db.select({ id: sections.id, title: sections.title, position: sections.position }).from(sections).where(eq(sections.courseId, courseId)).orderBy(asc(sections.position));
}

/**
 * Lightweight course list for the command palette: just what a search entry needs
 * (no per-course statistics), scoped to what the user may open, capped at 100.
 */
export function paletteCourses(user: { id: string; role: "admin" | "instructor" | "student" }) {
  const cols = { id: courses.id, code: courses.code, title: courses.title, term: courses.term };
  const base = db.select(cols).from(courses);
  const q =
    user.role === "student"
      ? base
          .innerJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, user.id)))
          .where(eq(courses.published, true))
      : user.role === "instructor"
        ? base.where(staffOf(user.id))
        : base;
  return q.orderBy(desc(courses.term), asc(courses.code)).limit(100);
}

/** Course staff with names and roles (primary instructor first, then by role and name). */
export function courseStaffList(courseId: string) {
  const cs = schema.courseStaff;
  return db
    .select({ userId: cs.userId, role: cs.role, name: users.name, email: users.email, primary: sql<boolean>`${users.id} = ${courses.instructorId}` })
    .from(cs)
    .innerJoin(users, eq(users.id, cs.userId))
    .innerJoin(courses, eq(courses.id, cs.courseId))
    .where(eq(cs.courseId, courseId))
    .orderBy(desc(sql`${users.id} = ${courses.instructorId}`), asc(cs.role), asc(users.name));
}
