import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { canAccessCourse, courseStaffRole } from "@/lib/access";
import { getActiveUser } from "@/lib/auth/dal";
import { staffCan } from "@/lib/auth/capabilities";
import { studentItemAccess } from "@/lib/data/availability";
import { joinTarget } from "@/lib/jitsi/server";

/**
 * Joins a live class (5.0). The meeting link is made HERE, at click time, never embedded in
 * a page: with the Jitsi token settings it carries a signed token for this one room, valid
 * until the scheduled end plus a short grace; without them it is the public link as before.
 *
 * Checked on the server, every time:
 * - signed in, and an enrolled student of the (published) course or a member of its staff
 *   (admins are neither: 404);
 * - for students, the activity's access restrictions (4.7): hidden → 404, greyed → back;
 * - the joining window (15 minutes before the start → the scheduled end): outside it the
 *   user goes back to the course page and no token is made.
 * Course staff join as moderators (capability live.moderate).
 */
export async function GET(request: Request, ctx: RouteContext<"/live/[liveId]/join">) {
  const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const user = await getActiveUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url), 303);
  const id = z.uuid().safeParse((await ctx.params).liveId);
  if (!id.success) return notFound();
  // Link prefetches must never make a token.
  if (request.headers.get("next-router-prefetch") || request.headers.get("purpose") === "prefetch") return new Response(null, { status: 204 });

  const live = await db.query.liveSessions.findFirst({ where: (l, { eq }) => eq(l.id, id.data) });
  if (!live) return notFound();

  let moderator = false;
  let back: string;
  if (user.role === "student") {
    if (!(await canAccessCourse(user, live.courseId))) return notFound();
    const access = await studentItemAccess(live.courseId, user.id, live);
    if (access.hidden) return notFound();
    back = `/student/courses/${live.courseId}`;
    if (!access.open) return NextResponse.redirect(new URL(back, request.url), 303);
  } else if (user.role === "instructor") {
    const role = await courseStaffRole(user.id, live.courseId);
    if (!role) return notFound();
    moderator = staffCan(role, "live.moderate");
    back = `/instructor/courses/${live.courseId}`;
  } else {
    return notFound();
  }

  const target = joinTarget(live, user, moderator, Date.now());
  // Outside the joining window: nothing to open, no token, nothing recorded.
  if (!target) return NextResponse.redirect(new URL(back, request.url), 303);
  if (user.role === "student") await db.insert(schema.activityViews).values({ userId: user.id, itemId: live.id, courseId: live.courseId }).onConflictDoNothing();
  const res = NextResponse.redirect(target, 303);
  // The token is in the URL (Jitsi's documented ?jwt= parameter): never cache this redirect.
  res.headers.set("Cache-Control", "no-store");
  return res;
}
