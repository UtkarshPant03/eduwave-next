import { db } from "@/db";
import { canAccessCourse } from "@/lib/access";
import { getActiveUser } from "@/lib/auth/dal";
import { recordActivity } from "@/lib/data/activity-log";
import { studentItemAccess } from "@/lib/data/availability";
import { folderFiles } from "@/lib/data/content";
import { fileData } from "@/lib/data/assessments";
import { routeIds } from "@/lib/route-ids";
import { safeZipSegment, uniqueName, zipStream, type ZipEntry } from "@/lib/zip";

/**
 * A folder's files as one ZIP (4.10). Members of the course only; a student also needs the
 * folder to be open for them (restrict access, 4.7). Same 404 for "missing" and "not yours".
 */
export async function GET(_: Request, ctx: RouteContext<"/folders/[resourceId]/zip">) {
  const notFound = () => new Response("Not found", { status: 404 });
  const user = await getActiveUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { resourceId } = routeIds(await ctx.params);
  const folder = await db.query.resources.findFirst({ where: (r, { eq }) => eq(r.id, resourceId) });
  if (!folder || folder.kind !== "folder" || !(await canAccessCourse(user, folder.courseId))) return notFound();
  if (user.role === "student") {
    const access = await studentItemAccess(folder.courseId, user.id, folder);
    if (!access.open) return notFound();
  }
  const files = await folderFiles(folder.id);
  const names = new Set<string>();
  const entries: ZipEntry[] = files.map((f) => ({ path: uniqueName(names, safeZipSegment(f.name)), data: () => fileData(f.id), modified: folder.createdAt }));
  await recordActivity(user, folder.courseId, "file_downloaded", folder.id);
  const name = safeZipSegment(folder.title, "folder");
  return new Response(zipStream(entries), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.zip`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
