import { courseForInstructor } from "@/lib/access";
import { getActiveUser } from "@/lib/auth/dal";
import { csvResponse } from "@/lib/csv";
import { completionReport } from "@/lib/data/course-completion";
import { routeIds } from "@/lib/route-ids";

const pct = (p: number | null) => (p == null ? "" : Math.round(p * 10) / 10);

/** Course completion report as CSV (staff with grade.view). Dates are ISO 8601 (UTC). */
export async function GET(_: Request, ctx: RouteContext<"/instructor/courses/[courseId]/completion/export">) {
  const user = await getActiveUser();
  if (!user || user.role !== "instructor") return new Response("Unauthorized", { status: 401 });
  const { courseId } = routeIds(await ctx.params);
  const course = await courseForInstructor(user, courseId, "grade.view");
  const { criteria, rows } = await completionReport(course.id);
  return csvResponse(`${course.code}-${course.term}-completion`, [
    ["Student ID", "Name", "Email", "Activities complete", "Activities", "Required complete", "Required", "Course total %", "Completed at"],
    ...rows.map((r) => [
      r.student.studentId,
      r.student.name,
      r.student.email,
      r.activitiesDone,
      r.activitiesTotal,
      criteria.configured ? r.requiredDone : "",
      criteria.configured ? criteria.items.length : "",
      pct(r.totalPercent),
      r.completedAt ? r.completedAt.toISOString() : "",
    ]),
  ]);
}
