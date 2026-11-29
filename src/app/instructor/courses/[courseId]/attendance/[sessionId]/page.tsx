import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttendanceSheet, type LiveProposal } from "@/components/client/attendance";
import { Card, PageHeader } from "@/components/ui";
import { db } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { sessionRoster } from "@/lib/data/attendance";
import { liveProposals } from "@/lib/data/live";
import { formatDateTime, requestTime } from "@/lib/format";
import { describeMinimum, minimumOf, wholeMinutes } from "@/lib/jitsi/participation";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Attendance" };

export default async function AttendanceSessionPage({ params }: PageProps<"/instructor/courses/[courseId]/attendance/[sessionId]">) {
  const { courseId, sessionId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "attendance.mark");
  const data = await sessionRoster(sessionId);
  if (!data || data.session.courseId !== course.id) notFound();

  // 5.0: a sheet taken from a live class proposes marks from the captured participation.
  const min = minimumOf(data.session);
  const live = data.session.liveSessionId ? await db.query.liveSessions.findFirst({ where: (l, { eq }) => eq(l.id, data.session.liveSessionId!) }) : null;
  let proposal: LiveProposal | undefined;
  if (live && min) {
    const raw = await liveProposals(live, data.roster.map((r) => r.id), min, requestTime());
    proposal = Object.fromEntries(Object.entries(raw).map(([id, p]) => [id, { status: p.status, minutes: wholeMinutes(p.classMs), percent: p.classPercent }]));
  }
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Attendance" }]}
        title={`Attendance · ${formatDateTime(data.session.heldAt)}`}
        subtitle={data.session.topic ?? `${course.code} · ${course.title}`}
      />
      {live && (
        <Card className="mb-6" title="Taken from a live class">
          <p className="text-sm text-muted">
            {proposal && min ? (
              <>Students who were in <Link href={`/instructor/courses/${course.id}/live/${live.id}`} className="font-medium text-foreground underline">{live.title}</Link> for {describeMinimum(min)} (counted inside the scheduled class time) are proposed as present, everyone else as absent. Review the marks and press Save: nothing is recorded until you do. Marks already saved are shown as saved.</>
            ) : (
              <>Linked to the live class <Link href={`/instructor/courses/${course.id}/live/${live.id}`} className="font-medium text-foreground underline">{live.title}</Link>.</>
            )}
          </p>
        </Card>
      )}
      <Card>
        <AttendanceSheet sessionId={data.session.id} roster={data.roster} proposal={proposal} />
      </Card>
    </>
  );
}
