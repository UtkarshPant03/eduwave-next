/**
 * Pages and folders (4.10): loading one for a student or for staff.
 */
import "server-only";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { courseForInstructor, courseForStudent } from "@/lib/access";
import type { CurrentUser } from "@/lib/auth/dal";
import { recordActivity } from "./activity-log";
import { studentItemAccess } from "./availability";

export type FolderFile = { id: string; name: string; size: number; mimeType: string };

export async function folderFiles(resourceId: string): Promise<FolderFile[]> {
  return db
    .select({ id: schema.files.id, name: schema.files.name, size: schema.files.size, mimeType: schema.files.mimeType })
    .from(schema.resourceFiles)
    .innerJoin(schema.files, eq(schema.files.id, schema.resourceFiles.fileId))
    .where(eq(schema.resourceFiles.resourceId, resourceId))
    .orderBy(asc(schema.resourceFiles.position), asc(schema.files.name));
}

async function pageOrFolder(courseId: string, resourceId: string, allowLabel = false) {
  const r = await db.query.resources.findFirst({ where: (x, { and, eq }) => and(eq(x.id, resourceId), eq(x.courseId, courseId)) });
  if (!r || !(r.kind === "page" || r.kind === "folder" || (allowLabel && r.kind === "label"))) notFound();
  return r;
}

/**
 * A page or folder for a student: enrolled, published course; hidden by a restriction = 404;
 * greyed = title and reason only (no content, no files). Opening it records the view (the
 * "Opened" completion condition, when chosen) and an activity event.
 */
export async function studentContentItem(user: CurrentUser, courseId: string, resourceId: string) {
  const course = await courseForStudent(user, courseId);
  const resource = await pageOrFolder(course.id, resourceId);
  const access = await studentItemAccess(course.id, user.id, resource);
  if (access.hidden) notFound();
  if (!access.open) return { course, resource: { id: resource.id, title: resource.title, kind: resource.kind }, locked: access.reason ?? "Not available yet", body: null, description: null, files: [] as FolderFile[] };
  // "Opened" completion (4.7) counts only from when the condition is chosen, as for materials.
  const rule = await db.query.activityCompletionRules.findFirst({ where: (x, { eq }) => eq(x.itemId, resource.id), columns: { condition: true } });
  if (rule?.condition === "viewed") await db.insert(schema.activityViews).values({ userId: user.id, itemId: resource.id, courseId: course.id }).onConflictDoNothing();
  await recordActivity(user, course.id, "resource_viewed", resource.id);
  return {
    course,
    resource: { id: resource.id, title: resource.title, kind: resource.kind },
    locked: null,
    body: resource.kind === "page" ? resource.body : null,
    description: resource.description,
    files: resource.kind === "folder" ? await folderFiles(resource.id) : [],
  };
}

/** A page, folder or label for staff (`course.view`; editing needs `course.manage`, checked by the actions). */
export async function staffContentItem(user: CurrentUser, courseId: string, resourceId: string) {
  const course = await courseForInstructor(user, courseId, "course.view");
  const resource = await pageOrFolder(course.id, resourceId, true);
  return { course, resource, files: resource.kind === "folder" ? await folderFiles(resource.id) : [] };
}
