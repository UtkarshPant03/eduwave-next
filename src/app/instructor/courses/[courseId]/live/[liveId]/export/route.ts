import { db } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { getActiveUser } from "@/lib/auth/dal";
import { csvResponse } from "@/lib/csv";
import { liveHistory } from "@/lib/data/live";
import { wholeMinutes } from "@/lib/jitsi/participation";
import { routeIds } from "@/lib/route-ids";

/** A live class's participation as CSV: one row per join/leave interval (staff, 5.0). */
export async function GET(_: Request, ctx: RouteContext<"/instructor/courses/[courseId]/live/[liveId]/export">) {
  const user = await getActiveUser();
  if (!user || user.role !== "instructor") return new Response("Unauthorized", { status: 401 });
  const { courseId, liveId } = routeIds(await ctx.params);
  const course = await courseForInstructor(user, courseId, "attendance.mark");
  const live = await db.query.liveSessions.findFirst({ where: (l, { and, eq }) => and(eq(l.id, liveId), eq(l.courseId, course.id)) });
  if (!live) return new Response("Not found", { status: 404 });
  const history = await liveHistory(live, Date.now());
  const iso = (d: Date | null) => (d ? d.toISOString() : "");
  return csvResponse(`${course.code}-live-${live.startsAt.toISOString().slice(0, 10)}`, [
    ["Student ID", "Name", "Role", "Joined (UTC)", "Left (UTC)", "Leave time from", "Breakout room", "Total minutes", "Minutes in class", "% of class"],
    ...history.rows.flatMap((r) =>
      r.intervals.map((i) => [
        r.universityId ?? "",
        r.name,
        r.role,
        iso(i.joinedAt),
        iso(i.leftAt),
        i.leftSource === "room_destroyed" ? "room-closed report" : i.leftSource === "event" ? "left event" : "not reported",
        i.breakoutRoomId ? "yes" : "",
        wholeMinutes(r.summary.totalMs),
        wholeMinutes(r.summary.classMs),
        r.summary.classPercent.toFixed(1),
      ]),
    ),
  ]);
}
