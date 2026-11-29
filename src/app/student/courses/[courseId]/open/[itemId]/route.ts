import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { canAccessCourse } from "@/lib/access";
import { getActiveUser } from "@/lib/auth/dal";
import { recordActivity } from "@/lib/data/activity-log";
import { studentItemAccess } from "@/lib/data/availability";
import { joinTarget } from "@/lib/jitsi/server";

/**
 * Opens a material or joins a live class through eduWave, recording the student's first
 * view (the "viewed" completion condition, 4.7), then redirects to the file, link or room.
 * Restrictions are checked first: a hidden item is a 404, a greyed one goes back to the course.
 */
export async function GET(request: Request, ctx: RouteContext<"/student/courses/[courseId]/open/[itemId]">) {
  const notFound = () => new Response("Not found", { status: 404 });
  const user = await getActiveUser();
  if (!user || user.role !== "student") return notFound();
  const ids = z.object({ courseId: z.uuid(), itemId: z.uuid() }).safeParse(await ctx.params);
  if (!ids.success || !(await canAccessCourse(user, ids.data.courseId))) return notFound();
  const { courseId, itemId } = ids.data;
  const back = NextResponse.redirect(new URL(`/student/courses/${courseId}`, request.url), 303);
  // Link prefetches must never count as a view.
  if (request.headers.get("next-router-prefetch") || request.headers.get("purpose") === "prefetch") return new Response(null, { status: 204 });

  const [resource, live] = await Promise.all([
    db.query.resources.findFirst({ where: (r, { and, eq }) => and(eq(r.id, itemId), eq(r.courseId, courseId)) }),
    db.query.liveSessions.findFirst({ where: (l, { and, eq }) => and(eq(l.id, itemId), eq(l.courseId, courseId)) }),
  ]);
  const item = resource ?? live;
  if (!item) return notFound();
  const access = await studentItemAccess(courseId, user.id, item);
  if (access.hidden) return notFound();
  if (!access.open) return back;

  // Pages and folders (4.10) open inside eduWave (their page records the view); labels open nothing.
  if (resource && resource.kind !== "material") {
    if (resource.kind === "label") return back;
    return NextResponse.redirect(new URL(`/student/courses/${courseId}/items/${resource.id}`, request.url), 303);
  }
  const target = resource ? (resource.fileId ? `/files/${resource.fileId}` : resource.url) : live ? joinTarget(live, user, false, Date.now()) : null;
  // A live class outside its joining window: nothing to open, and nothing is recorded.
  if (!target) return back;
  await db.insert(schema.activityViews).values({ userId: user.id, itemId, courseId }).onConflictDoNothing();
  if (resource) await recordActivity(user, courseId, "resource_viewed", resource.id);
  const res = NextResponse.redirect(new URL(target, request.url), 303);
  // A live-class URL may carry a join token (5.0): never cache this redirect.
  if (live) res.headers.set("Cache-Control", "no-store");
  return res;
}
