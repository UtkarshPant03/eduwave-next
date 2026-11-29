"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { addResource } from "@/app/actions/instructor";
import { requireInstructor, requireUser } from "@/lib/auth/dal";
import { rateLimit } from "@/lib/auth/throttle";
import { courseForInstructor } from "@/lib/access";
import { boardViewer } from "@/lib/data/shared";
import { firstIssue, type FormState } from "@/lib/form";
import { mergeElements, mergeFiles, sceneElement } from "@/lib/whiteboard/merge";
import { type BoardAccess, courseBoardAccess } from "@/lib/whiteboard/permissions";
import { relaySettings, relayToken } from "@/lib/whiteboard/server";

const MAX_SCENE_BYTES = 2_000_000; // embedded images count towards this
// Boards live in the database, so cap how much one account can store (50 x 2 MB = 100 MB).
const MAX_BOARDS_PER_USER = 50;
// 5.1: the same cap for the course boards of one course.
const MAX_BOARDS_PER_COURSE = 50;

const uuid = z.uuid();

export async function createBoard(formData: FormData) {
  const user = await requireUser();
  // Personal boards only: course boards (5.1) count towards their course's cap instead.
  if ((await db.$count(schema.boards, and(eq(schema.boards.ownerId, user.id), isNull(schema.boards.courseId)))) >= MAX_BOARDS_PER_USER) {
    redirect(`/${user.role}/boards?limit=1`);
  }
  const title = z.string().trim().min(1).max(80).catch("Untitled board").parse(formData.get("title"));
  const [board] = await db
    .insert(schema.boards)
    .values({ ownerId: user.id, title, scene: { elements: [] } })
    .returning({ id: schema.boards.id });
  redirect(`/${user.role}/boards/${board.id}`);
}

/* ------------------------------ course boards (5.1) ------------------------------ */

type BoardRow = { id: string; ownerId: string; courseId: string | null; studentAccess: "view" | "edit" | null };

/** The board and what the signed-in user may do with it (personal: the owner does everything). */
async function boardAccess(boardId: unknown): Promise<{ user: Awaited<ReturnType<typeof requireUser>>; board: BoardRow; access: BoardAccess } | null> {
  const user = await requireUser();
  const id = uuid.safeParse(boardId);
  if (!id.success) return null;
  const board = await db.query.boards.findFirst({
    where: (b, { eq }) => eq(b.id, id.data),
    columns: { id: true, ownerId: true, courseId: true, studentAccess: true },
  });
  if (!board) return null;
  if (!board.courseId) {
    const own = board.ownerId === user.id;
    return { user, board, access: { open: own, edit: own, manage: own } };
  }
  return { user, board, access: courseBoardAccess(await boardViewer(user, board.courseId), board.studentAccess ?? "view") };
}

const courseBoardInput = z.object({
  courseId: uuid,
  title: z.string().trim().min(1, "Enter a title.").max(80),
  studentAccess: z.enum(["view", "edit"], "Choose what students may do."),
});

/** Staff with course.manage create a board that belongs to the course. */
export async function createCourseBoard(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = courseBoardInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const user = await requireInstructor();
  const course = await courseForInstructor(user, parsed.data.courseId, "course.manage");
  if ((await db.$count(schema.boards, eq(schema.boards.courseId, course.id))) >= MAX_BOARDS_PER_COURSE) {
    return { error: `${course.code} already has ${MAX_BOARDS_PER_COURSE} course boards, the maximum. Delete one first.` };
  }
  const [board] = await db
    .insert(schema.boards)
    .values({ ownerId: user.id, courseId: course.id, studentAccess: parsed.data.studentAccess, title: parsed.data.title, scene: { elements: [] } })
    .returning({ id: schema.boards.id });
  redirect(`/instructor/boards/${board.id}`);
}

/** View-only for students, or collaborative. Takes effect for saves at once, on the relay within one token lifetime. */
export async function setBoardStudentAccess(boardId: string, studentAccess: string): Promise<{ error?: string }> {
  const found = await boardAccess(boardId);
  const value = z.enum(["view", "edit"]).safeParse(studentAccess);
  if (!found?.board.courseId || !found.access.manage || !value.success) return { error: "You can't change this board." };
  await db.update(schema.boards).set({ studentAccess: value.data }).where(eq(schema.boards.id, found.board.id));
  refresh();
  return {};
}

/* ------------------------------------ saving ------------------------------------ */

const sceneInput = z.object({
  boardId: z.uuid(),
  elements: z.array(z.unknown()).max(20_000),
  files: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Autosave from the whiteboard. Personal boards: only the owner, and the scene is replaced (as
 * before 5.1). Course boards: anyone who may draw on it (course staff; students only on a
 * collaborative board; a view-only student's crafted call is refused), and the scene is MERGED per
 * element with what is stored (src/lib/whiteboard/merge.ts), under a row lock.
 */
export async function saveBoard(input: z.input<typeof sceneInput>): Promise<{ ok: boolean; error?: string }> {
  const user = await requireUser();
  const parsed = sceneInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid drawing data." };
  const { boardId, elements, files } = parsed.data;
  if (JSON.stringify({ elements, files }).length > MAX_SCENE_BYTES) {
    return { ok: false, error: "Board is too large (2 MB). Remove some images." };
  }
  const found = await boardAccess(boardId);
  if (!found?.board.courseId) {
    const updated = await db
      .update(schema.boards)
      .set({ scene: { elements, files }, updatedAt: sql`now()` })
      .where(and(eq(schema.boards.id, boardId), eq(schema.boards.ownerId, user.id), isNull(schema.boards.courseId)))
      .returning({ id: schema.boards.id });
    return updated.length ? { ok: true } : { ok: false, error: "You can't edit this board." };
  }
  if (!found.access.edit) return { ok: false, error: "This board is view only for you." };
  const incoming = z.array(sceneElement).safeParse(elements);
  if (!incoming.success) return { ok: false, error: "Invalid drawing data." };
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ scene: schema.boards.scene }).from(schema.boards).where(eq(schema.boards.id, boardId)).for("update");
    if (!row) return { ok: false, error: "You can't edit this board." };
    const stored = z.array(sceneElement).safeParse(row.scene.elements);
    const merged = mergeElements(stored.success ? stored.data : [], incoming.data, Date.now());
    const scene = { elements: merged as unknown[], files: mergeFiles(row.scene.files, files, merged) };
    if (JSON.stringify(scene).length > MAX_SCENE_BYTES) return { ok: false, error: "Board is too large (2 MB). Remove some images." };
    await tx.update(schema.boards).set({ scene, updatedAt: sql`now()` }).where(eq(schema.boards.id, boardId));
    return { ok: true };
  });
}

/* ------------------------------------ relay ------------------------------------ */

export type RelayTicket = { off: true } | { error: string } | { url: string; token: string; edit: boolean };

/**
 * A short-lived relay token for one course board (5.1), made at the moment the client connects or
 * renews (never embedded in a page). `edit` is decided here, from the current permissions.
 */
export async function boardRelayToken(boardId: string): Promise<RelayTicket> {
  const settings = relaySettings();
  if (!settings) return { off: true };
  const found = await boardAccess(boardId);
  // Live collaboration is for course boards; personal boards keep working as before.
  if (!found?.board.courseId || !found.access.open) return { error: "You can't open this board." };
  // A client renews every few minutes; this only stops a runaway loop.
  if (!(await rateLimit(`relay-token:${found.user.id}`, 120, 10 * 60_000))) return { error: "Too many connection attempts. Try again in a few minutes." };
  return {
    url: settings.url,
    token: relayToken(settings, { userId: found.user.id, userName: found.user.name, boardId: found.board.id, edit: found.access.edit }),
    edit: found.access.edit,
  };
}

/* ------------------------------ rename, share, delete ------------------------------ */

export async function renameBoard(boardId: string, title: string) {
  const found = await boardAccess(boardId);
  const clean = z.string().trim().min(1).max(80).parse(title);
  if (!found?.access.manage) return;
  await db.update(schema.boards).set({ title: clean }).where(eq(schema.boards.id, found.board.id));
}

/** Instructors can share a personal board read-only with one of their courses (or stop sharing). */
export async function shareBoard(boardId: string, courseId: string | null) {
  const user = await requireUser();
  if (user.role !== "instructor") return;
  if (courseId) await courseForInstructor(user, z.uuid().parse(courseId));
  await db
    .update(schema.boards)
    .set({ sharedCourseId: courseId })
    .where(and(eq(schema.boards.id, z.uuid().parse(boardId)), eq(schema.boards.ownerId, user.id), isNull(schema.boards.courseId)));
  refresh();
}

export async function deleteBoard(formData: FormData) {
  const found = await boardAccess(formData.get("boardId"));
  if (found?.access.manage) await db.delete(schema.boards).where(eq(schema.boards.id, found.board.id));
  const user = await requireUser();
  redirect(`/${user.role}/boards`);
}

/* ------------------------------ publishing, live classes ------------------------------ */

/**
 * Publishes a snapshot (PNG made in the browser) of a course board to its course as a material.
 * Goes through addResource, so the image is validated like every other upload (type, magic bytes,
 * 8 MB) and students are notified as for any new material.
 */
export async function publishBoardSnapshot(_: FormState, formData: FormData): Promise<FormState> {
  const found = await boardAccess(formData.get("boardId"));
  if (!found?.board.courseId || !found.access.manage) return { error: "You can't publish this board." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "The snapshot couldn't be made. Try again." };
  const fd = new FormData();
  fd.set("courseId", found.board.courseId);
  fd.set("kind", "file");
  fd.set("title", String(formData.get("title") ?? ""));
  fd.set("description", String(formData.get("description") ?? ""));
  fd.set("sectionId", String(formData.get("sectionId") ?? ""));
  fd.set("file", file);
  const res = await addResource(undefined, fd);
  return res?.success ? { success: "Snapshot published to the course as a material." } : res;
}

const liveBoardInput = z.object({
  liveId: uuid,
  boardId: z
    .string()
    .optional()
    .transform((s) => s || null)
    .pipe(z.uuid().nullable()),
});

/** Links (or unlinks) a course board as a live class's whiteboard. */
export async function setLiveBoard(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = liveBoardInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const user = await requireInstructor();
  const live = await db.query.liveSessions.findFirst({ where: (l, { eq }) => eq(l.id, parsed.data.liveId), columns: { id: true, courseId: true } });
  if (!live) return { error: "Live class not found." };
  await courseForInstructor(user, live.courseId, "course.manage");
  const boardId = parsed.data.boardId;
  if (boardId && !(await db.query.boards.findFirst({ where: (b, { and, eq }) => and(eq(b.id, boardId), eq(b.courseId, live.courseId)), columns: { id: true } }))) {
    return { error: "Choose a board of this course." };
  }
  await db.update(schema.liveSessions).set({ boardId }).where(eq(schema.liveSessions.id, live.id));
  refresh();
  return { success: boardId ? "Class whiteboard linked." : "Class whiteboard removed." };
}
