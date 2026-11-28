import type { Metadata } from "next";
import { Award, Download, Settings2 } from "lucide-react";
import Link from "next/link";
import { Badge, buttonClass, Card, Empty, PageHeader, Table } from "@/components/ui";
import { courseForInstructor, courseStaffRole } from "@/lib/access";
import { staffCan } from "@/lib/auth/capabilities";
import { requireInstructor } from "@/lib/auth/dal";
import { completionReport } from "@/lib/data/course-completion";
import { formatDateTime, formatPercent } from "@/lib/format";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Completion report" };

/** Who completed the course and when, and everyone's progress (staff with grade.view). */
export default async function CompletionReportPage({ params }: PageProps<"/instructor/courses/[courseId]/completion">) {
  const { courseId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "grade.view");
  const canManage = user.role === "admin" || staffCan(await courseStaffRole(user.id, course.id), "course.manage");
  const { criteria, rows } = await completionReport(course.id);
  const completed = rows.filter((r) => r.completedAt).length;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Completion report" }]}
        title="Completion report"
        subtitle={
          criteria.configured
            ? `${completed} of ${rows.length} students have completed the course. Completion dates are recorded once.`
            : "Course completion isn't set up yet: choose the required activities (and an optional minimum total) first. Activity progress is shown below."
        }
        action={
          <span className="flex flex-wrap gap-2">
            {canManage && (
              <Link href={`/instructor/courses/${course.id}/access`} className={buttonClass("secondary", "sm")}>
                <Settings2 className="size-3.5" /> Completion and access
              </Link>
            )}
            <a href={`/instructor/courses/${course.id}/completion/export`} className={buttonClass("secondary", "sm")}>
              <Download className="size-3.5" /> Export CSV
            </a>
          </span>
        }
      />
      <Card
        title="Students"
        icon={<Award />}
        description={
          criteria.configured
            ? `Required: ${criteria.items.length ? criteria.items.map((i) => i.title).join(", ") : "no activities"}${criteria.minTotalPercent != null ? `; course total at least ${criteria.minTotalPercent}% (released grades)` : ""}.`
            : undefined
        }
      >
        {rows.length === 0 ? (
          <Empty>No students enrolled.</Empty>
        ) : (
          <Table head={["Student", "Activities complete", ...(criteria.configured ? ["Required complete"] : []), ...(criteria.minTotalPercent != null ? ["Course total"] : []), "Course completed"]}>
            {rows.map((r) => (
              <tr key={r.student.id}>
                <td className="px-2 py-2">
                  {r.student.name}
                  <span className="block text-xs text-muted">{r.student.studentId}</span>
                </td>
                <td className="px-2 py-2 tabular-nums">{r.activitiesDone} / {r.activitiesTotal}</td>
                {criteria.configured && <td className="px-2 py-2 tabular-nums">{r.requiredDone} / {criteria.items.length}</td>}
                {criteria.minTotalPercent != null && <td className="px-2 py-2 tabular-nums">{formatPercent(r.totalPercent)}</td>}
                <td className="px-2 py-2">{r.completedAt ? <Badge tone="success">{formatDateTime(r.completedAt)}</Badge> : <span className="text-muted">Not yet</span>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
