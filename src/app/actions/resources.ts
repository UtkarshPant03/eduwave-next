"use server";

/**
 * Pages, folders and labels (4.10): resource kinds next to the link/file materials of
 * `addResource`. Staff with `course.manage` only (re-checked here on every call). Files
 * pass the same validation as every other upload (src/lib/uploads.ts).
 */
import { refresh } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { findActivity, studentsWhoSee } from "@/lib/data/availability";
import { firstIssue, type FormState } from "@/lib/form";
import { notifyCourse } from "@/lib/notify";
import { checkUploads, MAX_FILES_LIMIT } from "@/lib/uploads";

const uuid = z.uuid();
const optionalUuid = z
  .string()
  .optional()
  .transform((s) => s || null)
  .pipe(z.uuid().nullable());

/** Most files one folder may hold (each upload request is limited separately, see uploads.ts). */
const MAX_FOLDER_FILES = 50;

const common = {
  title: z.string().trim().min(1, "Enter a title.").max(160),
  description: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((s) => s || null),
};
const pageBody = z.string().trim().min(1, "Write the page content.").max(100_000, "Pages can be at most 100,000 characters.");

async function manage(courseId: unknown) {
  const user = await requireInstructor();
  const course = await courseForInstructor(user, uuid.parse(courseId), "course.manage");
  return { user, course };
}

async function checkSection(courseId: string, sectionId: string | null) {
  if (!sectionId) return null;
  const s = await db.query.sections.findFirst({ where: (x, { and, eq }) => and(eq(x.id, sectionId), eq(x.courseId, courseId)), columns: { id: true } });
  return s ? s.id : null;
}

/** A resource of a course the user manages, of one of the given kinds. */
async function ownResource(resourceId: unknown, kinds: readonly ("page" | "folder" | "label")[]) {
  const id = uuid.safeParse(resourceId);
  if (!id.success) return null;
  const row = await db.query.resources.findFirst({ where: (r, { eq }) => eq(r.id, id.data) });
  if (!row || row.kind === "material" || !kinds.includes(row.kind)) return null;
  const { user, course } = await manage(row.courseId);
  return { user, course, resource: row };
}

function announce(course: { id: string; code: string }, title: string, item: { id: string; sectionId: string | null }) {
  return notifyCourse(
    course.id,
    { title: `${course.code}: new material`, body: title, link: `/student/courses/${course.id}` },
    undefined,
    async (ids) => {
      const target = await findActivity(item.id);
      return target ? studentsWhoSee(course.id, target, ids) : [];
    },
  );
}

/* ---------------------------------- pages ---------------------------------- */

const pageInput = z.object({ ...common, sectionId: optionalUuid, body: pageBody });

export async function addPage(_: FormState, formData: FormData): Promise<FormState> {
  const { course } = await manage(formData.get("courseId"));
  const parsed = pageInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const sectionId = await checkSection(course.id, parsed.data.sectionId);
  const [row] = await db
    .insert(schema.resources)
    .values({ courseId: course.id, sectionId, kind: "page", title: parsed.data.title, description: parsed.data.description, body: parsed.data.body })
    .returning({ id: schema.resources.id });
  await announce(course, parsed.data.title, { id: row.id, sectionId });
  refresh();
  return { success: "Page added to the course." };
}

/* --------------------------------- folders --------------------------------- */

const folderInput = z.object({ ...common, sectionId: optionalUuid });

export async function addFolder(_: FormState, formData: FormData): Promise<FormState> {
  const { user, course } = await manage(formData.get("courseId"));
  const parsed = folderInput.safeParse({ title: formData.get("title"), description: formData.get("description") ?? undefined, sectionId: formData.get("sectionId") ?? undefined });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const uploads = await checkUploads(formData.getAll("files"), MAX_FILES_LIMIT);
  if ("error" in uploads) return { error: uploads.error };
  if (uploads.length === 0) return { error: "Choose at least one file for the folder." };
  const sectionId = await checkSection(course.id, parsed.data.sectionId);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.resources)
      .values({ courseId: course.id, sectionId, kind: "folder", title: parsed.data.title, description: parsed.data.description })
      .returning({ id: schema.resources.id });
    const stored = await tx
      .insert(schema.files)
      .values(uploads.map((u) => ({ courseId: course.id, uploaderId: user.id, size: u.data.length, ...u })))
      .returning({ id: schema.files.id });
    await tx.insert(schema.resourceFiles).values(stored.map((f, position) => ({ resourceId: row.id, courseId: course.id, fileId: f.id, position })));
    return row.id;
  });
  await announce(course, parsed.data.title, { id, sectionId });
  refresh();
  return { success: `Folder added with ${uploads.length} file${uploads.length === 1 ? "" : "s"}.` };
}

export async function addFolderFiles(_: FormState, formData: FormData): Promise<FormState> {
  const found = await ownResource(formData.get("resourceId"), ["folder"]);
  if (!found) return { error: "Folder not found." };
  const { user, course, resource } = found;
  const uploads = await checkUploads(formData.getAll("files"), MAX_FILES_LIMIT);
  if ("error" in uploads) return { error: uploads.error };
  if (uploads.length === 0) return { error: "Choose at least one file." };
  const result = await db.transaction(async (tx) => {
    // Lock the folder so two uploads can't both pass the size check.
    await tx.select({ id: schema.resources.id }).from(schema.resources).where(eq(schema.resources.id, resource.id)).for("update");
    const [{ n, top }] = await tx
      .select({ n: sql<number>`count(*)`.mapWith(Number), top: sql<number>`coalesce(max(${schema.resourceFiles.position}) + 1, 0)`.mapWith(Number) })
      .from(schema.resourceFiles)
      .where(eq(schema.resourceFiles.resourceId, resource.id));
    if (n + uploads.length > MAX_FOLDER_FILES) return { error: `A folder holds at most ${MAX_FOLDER_FILES} files (this one has ${n}).` };
    const stored = await tx
      .insert(schema.files)
      .values(uploads.map((u) => ({ courseId: course.id, uploaderId: user.id, size: u.data.length, ...u })))
      .returning({ id: schema.files.id });
    await tx.insert(schema.resourceFiles).values(stored.map((f, i) => ({ resourceId: resource.id, courseId: course.id, fileId: f.id, position: top + i })));
    return null;
  });
  if (result) return result;
  refresh();
  return { success: `${uploads.length} file${uploads.length === 1 ? "" : "s"} added.` };
}

/** Removes one file from a folder (the stored file is deleted by the database, 0011). */
export async function removeFolderFile(formData: FormData) {
  const found = await ownResource(formData.get("resourceId"), ["folder"]);
  const fileId = uuid.safeParse(formData.get("fileId"));
  if (!found || !fileId.success) return;
  await db.delete(schema.resourceFiles).where(and(eq(schema.resourceFiles.resourceId, found.resource.id), eq(schema.resourceFiles.fileId, fileId.data)));
  refresh();
}

/* ---------------------------------- labels ---------------------------------- */

const labelInput = z.object({ ...common, sectionId: optionalUuid });

export async function addLabel(_: FormState, formData: FormData): Promise<FormState> {
  const { course } = await manage(formData.get("courseId"));
  const parsed = labelInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  await db.insert(schema.resources).values({
    courseId: course.id,
    sectionId: await checkSection(course.id, parsed.data.sectionId),
    kind: "label",
    title: parsed.data.title,
    description: parsed.data.description,
  });
  refresh();
  return { success: "Label added to the outline." };
}

/* ----------------------------- edit (any of them) ----------------------------- */

const editInput = z.object({ ...common, sectionId: optionalUuid, body: z.string().optional() });

/** Edits a page, folder or label: title, description, section and (pages) the content. */
export async function updateContentItem(_: FormState, formData: FormData): Promise<FormState> {
  const found = await ownResource(formData.get("resourceId"), ["page", "folder", "label"]);
  if (!found) return { error: "Item not found." };
  const { course, resource } = found;
  const parsed = editInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  let body: string | null = null;
  if (resource.kind === "page") {
    const b = pageBody.safeParse(parsed.data.body ?? "");
    if (!b.success) return { error: firstIssue(b.error) };
    body = b.data;
  }
  await db
    .update(schema.resources)
    .set({ title: parsed.data.title, description: parsed.data.description, sectionId: await checkSection(course.id, parsed.data.sectionId), body })
    .where(and(eq(schema.resources.id, resource.id), eq(schema.resources.courseId, course.id)));
  refresh();
  return { success: "Saved." };
}
