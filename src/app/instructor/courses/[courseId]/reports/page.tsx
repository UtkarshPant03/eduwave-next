import { Activity, Download, Users } from "lucide-react";
import Link from "next/link";
import { Badge, buttonClass, Card, Empty, PageHeader, Select, Table } from "@/components/ui";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { formatDateTime, formatRelative, requestTime } from "@/lib/format";
import { participationByStudent, participationForActivity, reportActivities, reportFilterFrom, reportFilters } from "@/lib/data/reports";
import { routeIds } from "@/lib/route-ids";

/**
 * Participation and activity reports (4.10). Staff with `grade.view` (TAs included).
 * Filters are plain GET links (section, group, activity), so they work without JavaScript.
 */
export default async function ReportsPage({ params, searchParams }: PageProps<"/instructor/courses/[courseId]/reports">) {
  const { courseId } = routeIds(await params);
  const sp = await searchParams;
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "grade.view");
  const filter = reportFilterFrom(sp);
  const activityId = typeof sp.activity === "string" && /^[0-9a-f-]{36}$/i.test(sp.activity) ? sp.activity : null;
  const [filters, activities] = await Promise.all([reportFilters(course.id), reportActivities(course.id)]);
  const [byStudent, byActivity] = await Promise.all([
    activityId ? null : participationByStudent(course.id, filter),
    activityId ? participationForActivity(course.id, activityId, filter) : null,
  ]);
  const now = requestTime();
  const base = `/instructor/courses/${course.id}/reports`;
  const query = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const all = { section: filter.sectionId, group: filter.groupId, activity: activityId, ...extra };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  const exportHref = `${base}/export${query({})}`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Participation" }]}
        title="Participation and activity"
        subtitle="Views, downloads and last access are recorded from version 4.10 on (students only); submissions, quiz attempts and posts are counted from the records themselves. Students never see this report."
        action={<a href={exportHref} className={buttonClass("secondary", "sm")}><Download className="size-3.5" /> Export CSV</a>}
      />

      <Card className="mb-6">
        <form method="get" action={base} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="grid gap-1.5">
            <span className="font-medium">Report</span>
            <Select name="activity" defaultValue={activityId ?? ""}>
              <option value="">Per student (all activities)</option>
              {activities.map((a) => <option key={a.id} value={a.id}>{a.kindLabel}: {a.title}</option>)}
            </Select>
          </label>
          {filters.sections.length > 0 && (
            <label className="grid gap-1.5">
              <span className="font-medium">Class section</span>
              <Select name="section" defaultValue={filter.sectionId ?? ""}>
                <option value="">All sections</option>
                {filters.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </label>
          )}
          {filters.groups.length > 0 && (
            <label className="grid gap-1.5">
              <span className="font-medium">Group</span>
              <Select name="group" defaultValue={filter.groupId ?? ""}>
                <option value="">All groups</option>
                {filters.groups.map((g) => <option key={g.id} value={g.id}>{g.setName}: {g.name}</option>)}
              </Select>
            </label>
          )}
          <button type="submit" className={buttonClass("secondary", "sm")}>Show report</button>
          {(filter.sectionId || filter.groupId || activityId) && <Link href={base} className="text-accent hover:underline">Clear</Link>}
        </form>
      </Card>

      {byStudent && (
        <Card title="Per student" icon={<Users />} description="Choose an activity above to see who opened or completed it, and who didn't.">
          {byStudent.length === 0 ? (
            <Empty icon={<Users />}>No students match this filter.</Empty>
          ) : (
            <Table head={["Student", "Section", "Last course access", "Materials viewed", "Downloads", "Submissions", "Quiz attempts", "Posts"]}>
              {byStudent.map((r) => (
                <tr key={r.student.id}>
                  <td className="px-2 py-2">{r.student.name}<span className="block text-xs text-muted">{r.student.universityId}</span></td>
                  <td className="px-2 py-2 text-muted">{r.student.section ?? "–"}</td>
                  <td className="px-2 py-2">{r.lastAccess ? <span title={formatDateTime(r.lastAccess)}>{formatRelative(r.lastAccess, now)}</span> : <Badge tone="warning">Never</Badge>}</td>
                  <td className="px-2 py-2 tabular-nums">{r.itemsViewed}</td>
                  <td className="px-2 py-2 tabular-nums">{r.downloads}</td>
                  <td className="px-2 py-2 tabular-nums">{r.submissions}</td>
                  <td className="px-2 py-2 tabular-nums">{r.attempts}</td>
                  <td className="px-2 py-2 tabular-nums">{r.posts}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {activityId && !byActivity && <Empty icon={<Activity />}>That activity isn&apos;t in this course.</Empty>}
      {byActivity && (
        <Card
          title={`${byActivity.activity.kindLabel}: ${byActivity.activity.title}`}
          icon={<Activity />}
          description={`${byActivity.rows.filter((r) => r.events > 0).length} of ${byActivity.rows.length} opened or took part; ${byActivity.rows.filter((r) => r.complete).length} complete.`}
        >
          {byActivity.rows.length === 0 ? (
            <Empty icon={<Users />}>No students match this filter.</Empty>
          ) : (
            <Table head={["Student", "Section", "Opened / took part", "First", "Last", "Complete"]}>
              {byActivity.rows.map((r) => (
                <tr key={r.student.id}>
                  <td className="px-2 py-2">{r.student.name}<span className="block text-xs text-muted">{r.student.universityId}</span></td>
                  <td className="px-2 py-2 text-muted">{r.student.section ?? "–"}</td>
                  <td className="px-2 py-2 tabular-nums">{r.events > 0 ? `${r.events}×` : <Badge tone="warning">Not yet</Badge>}{r.hidden && <span className="block text-xs text-muted">Hidden from this student</span>}</td>
                  <td className="px-2 py-2 text-muted">{r.firstAt ? formatDateTime(r.firstAt) : "–"}</td>
                  <td className="px-2 py-2 text-muted">{r.lastAt ? formatDateTime(r.lastAt) : "–"}</td>
                  <td className="px-2 py-2">{r.complete ? <Badge tone="success">{r.completedAt ? formatDateTime(r.completedAt) : "Yes"}</Badge> : <span className="text-muted">No</span>}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
