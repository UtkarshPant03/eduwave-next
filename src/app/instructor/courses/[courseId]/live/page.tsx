import type { Metadata } from "next";
import { Video } from "lucide-react";
import { Card, Empty, PageHeader, Table } from "@/components/ui";
import { LiveCaptureNotice, LiveHistoryLink } from "@/components/course/live-history";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { courseLiveClasses } from "@/lib/data/live";
import { formatDateTime } from "@/lib/format";
import { attendanceCaptureEnabled } from "@/lib/jitsi/server";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Live classes" };

/** Every live class of a course, with links to its session history (5.0). */
export default async function LiveClassesPage({ params }: PageProps<"/instructor/courses/[courseId]/live">) {
  const { courseId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "attendance.mark");
  const lives = await courseLiveClasses(course.id);
  const enabled = attendanceCaptureEnabled();
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Live classes" }]}
        title="Live classes"
        subtitle={`${course.code} · ${course.title}`}
      />
      <Card title="Session history" icon={<Video />} description={enabled ? "Who joined each live class and for how long, as reported by the university's Jitsi server." : undefined}>
        {!enabled && <div className="mb-4"><LiveCaptureNotice /></div>}
        {lives.length === 0 ? (
          <Empty>No live classes scheduled yet.</Empty>
        ) : (
          <Table head={["Live class", "Scheduled", "Participants", "Attendance taken"]}>
            {lives.map((l) => (
              <tr key={l.id}>
                <td className="py-2"><LiveHistoryLink courseId={course.id} liveId={l.id} title={l.title} /></td>
                <td className="py-2 text-muted">{formatDateTime(l.startsAt)} · {l.durationMinutes} min</td>
                <td className="py-2 tabular-nums">{l.participants}</td>
                <td className="py-2 tabular-nums">{l.attendanceSessions > 0 ? "Yes" : "No"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
