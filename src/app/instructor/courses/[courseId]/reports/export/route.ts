import { courseForInstructor } from "@/lib/access";
import { audit } from "@/lib/audit";
import { getActiveUser } from "@/lib/auth/dal";
import { csvResponse } from "@/lib/csv";
import { participationByStudent, participationForActivity, reportFilterFrom } from "@/lib/data/reports";
import { routeIds } from "@/lib/route-ids";

const iso = (d: Date | null) => (d ? d.toISOString() : "");

/**
 * Participation report as CSV (4.10): per student, or for one activity (`?activity=`), with
 * the same section/group filter as the page. Staff with `grade.view`; students get 401 and
 * staff of other courses 404. Dates are ISO 8601 (UTC). Each export is audited.
 */
export async function GET(request: Request, ctx: RouteContext<"/instructor/courses/[courseId]/reports/export">) {
  const user = await getActiveUser();
  if (!user || (user.role !== "instructor" && user.role !== "admin")) return new Response("Unauthorized", { status: 401 });
  const { courseId } = routeIds(await ctx.params);
  const course = await courseForInstructor(user, courseId, "grade.view");
  const sp = Object.fromEntries(new URL(request.url).searchParams);
  const filter = reportFilterFrom(sp);
  const activityId = typeof sp.activity === "string" && /^[0-9a-f-]{36}$/i.test(sp.activity) ? sp.activity : null;

  if (activityId) {
    const report = await participationForActivity(course.id, activityId, filter);
    if (!report) return new Response("Not found", { status: 404 });
    await audit(user.id, "report_exported", `${course.code} ${course.term}: participation for ${report.activity.kind} ${activityId}`);
    return csvResponse(`${course.code}-${course.term}-participation-${report.activity.title}`, [
      ["Student ID", "Name", "Section", "Opened or took part (times)", "First", "Last", "Complete", "Completed at"],
      ...report.rows.map((r) => [r.student.universityId, r.student.name, r.student.section ?? "", r.events, iso(r.firstAt), iso(r.lastAt), r.complete ? "yes" : "no", iso(r.completedAt)]),
    ]);
  }
  const rows = await participationByStudent(course.id, filter);
  await audit(user.id, "report_exported", `${course.code} ${course.term}: participation per student`);
  return csvResponse(`${course.code}-${course.term}-participation`, [
    ["Student ID", "Name", "Section", "Last course access", "Materials viewed", "Downloads", "Submissions", "Quiz attempts", "Posts"],
    ...rows.map((r) => [r.student.universityId, r.student.name, r.student.section ?? "", iso(r.lastAccess), r.itemsViewed, r.downloads, r.submissions, r.attempts, r.posts]),
  ]);
}
