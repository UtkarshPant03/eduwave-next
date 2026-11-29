import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarCheck, Download, Presentation, Users } from "lucide-react";
import { createAttendanceFromLive } from "@/app/actions/live";
import { setLiveBoard } from "@/app/actions/boards";
import { ActionForm } from "@/components/action-form";
import { IntervalList, LiveCaptureNotice, LiveStatus } from "@/components/course/live-history";
import { Badge, buttonClass, Card, Empty, Field, Input, PageHeader, Select, Table } from "@/components/ui";
import { db } from "@/db";
import { courseForInstructor, courseStaffRole } from "@/lib/access";
import { staffCan } from "@/lib/auth/capabilities";
import { courseBoardChoices } from "@/lib/data/shared";
import { requireInstructor } from "@/lib/auth/dal";
import { attendanceFromLive, liveHistory } from "@/lib/data/live";
import { formatDateTime, requestTime } from "@/lib/format";
import { describeMinimum, minimumOf, wholeMinutes } from "@/lib/jitsi/participation";
import { attendanceCaptureEnabled } from "@/lib/jitsi/server";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Live class history" };

/** One live class: when it ran, who joined, join/leave times and minutes (staff, 5.0). */
export default async function LiveHistoryPage({ params }: PageProps<"/instructor/courses/[courseId]/live/[liveId]">) {
  const { courseId, liveId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "attendance.mark");
  const live = await db.query.liveSessions.findFirst({ where: (l, { and, eq }) => and(eq(l.id, liveId), eq(l.courseId, course.id)) });
  if (!live) notFound();
  const now = requestTime();
  // 5.1: the class whiteboard is chosen by staff who manage the course (not TAs).
  const canManage = staffCan(await courseStaffRole(user.id, course.id), "course.manage");
  const [history, taken, boards] = await Promise.all([liveHistory(live, now), attendanceFromLive(live.id), canManage ? courseBoardChoices(course.id) : []]);
  const enabled = attendanceCaptureEnabled();
  const scheduledEnd = live.startsAt.getTime() + live.durationMinutes * 60_000;
  const started = now >= live.startsAt.getTime();

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "My courses", href: "/instructor/courses" },
          { label: course.code, href: `/instructor/courses/${course.id}` },
          { label: "Live classes", href: `/instructor/courses/${course.id}/live` },
          { label: live.title },
        ]}
        title={live.title}
        subtitle={`Scheduled ${formatDateTime(live.startsAt)} · ${live.durationMinutes} min · Jitsi room ${live.room.toLowerCase()}`}
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem] [&>*]:min-w-0">
        <Card
          title="Who joined"
          icon={<Users />}
          description={
            history.captured
              ? `Started ${history.startedAt ? formatDateTime(history.startedAt) : "–"}${history.endedAt ? `, ended ${formatDateTime(history.endedAt)}` : ""}. Minutes in class count only time inside the scheduled class; time in breakout rooms counts, overlapping connections count once.`
              : undefined
          }
          action={
            history.rows.length > 0 && (
              <a href={`/instructor/courses/${course.id}/live/${live.id}/export`} className={buttonClass("secondary", "sm")}><Download className="size-3.5" /> Export CSV</a>
            )
          }
        >
          {!enabled && <div className="mb-4"><LiveCaptureNotice /></div>}
          {history.captured && <div className="mb-3"><LiveStatus startedAt={history.startedAt} endedAt={history.endedAt} scheduledEnd={scheduledEnd} now={now} /></div>}
          {history.rows.length === 0 ? (
            <Empty>{enabled ? "No participation recorded for this live class yet." : "No participation recorded."}</Empty>
          ) : (
            <Table head={["Participant", "Joined and left", "Total time", "Minutes in class", "% of class"]}>
              {history.rows.map((r) => (
                <tr key={r.userId}>
                  <td className="py-2">
                    {r.name} {r.role === "staff" && <Badge>Staff</Badge>}
                    <span className="block text-xs text-muted">{r.universityId}</span>
                  </td>
                  <td className="py-2"><IntervalList intervals={r.intervals} /></td>
                  <td className="py-2 tabular-nums">{wholeMinutes(r.summary.totalMs)} min{r.summary.openEnded && <span className="block text-xs text-muted">estimated (no leave time)</span>}</td>
                  <td className="py-2 tabular-nums">{wholeMinutes(r.summary.classMs)}</td>
                  <td className="py-2 tabular-nums">{Math.round(r.summary.classPercent)}%</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Take attendance from this class" icon={<CalendarCheck />} description="Opens an attendance sheet with students proposed as present when they were in the class for at least the minimum you set. You review and save it; nothing is recorded before that.">
            {!started ? (
              <p className="text-sm text-muted">Available once the class has started.</p>
            ) : (
              <ActionForm action={createAttendanceFromLive} submitLabel="Open proposed sheet">
                <input type="hidden" name="liveId" value={live.id} />
                <Field label="Minimum to be proposed as present" hint="There is no default: the university's attendance rules (D3) are yours to apply.">
                  <Input name="value" type="number" min={1} max={1440} required />
                </Field>
                <Field label="Counted in">
                  <Select name="unit" defaultValue="" required>
                    <option value="" disabled>Choose…</option>
                    <option value="minutes">Minutes</option>
                    <option value="percent">% of the scheduled class</option>
                  </Select>
                </Field>
              </ActionForm>
            )}
          </Card>
          <Card title="Class whiteboard" icon={<Presentation />} description="A course board that staff and students joining this class can open next to the meeting link, with the board's own permissions.">
            {live.boardId && (
              <p className="mb-3 text-sm"><Link href={`/instructor/boards/${live.boardId}`} className="font-medium text-accent hover:underline">Open class whiteboard</Link></p>
            )}
            {canManage && boards.length > 0 ? (
              <ActionForm action={setLiveBoard} submitLabel="Save whiteboard">
                <input type="hidden" name="liveId" value={live.id} />
                <Field label="Board">
                  <Select name="boardId" defaultValue={live.boardId ?? ""}>
                    <option value="">None</option>
                    {boards.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
                  </Select>
                </Field>
              </ActionForm>
            ) : canManage ? (
              <p className="text-sm text-muted">This course has no course boards yet. Create one under <Link href="/instructor/boards" className="text-accent hover:underline">Whiteboards</Link>.</p>
            ) : (
              !live.boardId && <p className="text-sm text-muted">No whiteboard linked.</p>
            )}
          </Card>
          {taken.length > 0 && (
            <Card title="Attendance sheets from this class">
              <ul className="space-y-2 text-sm">
                {taken.map((a) => {
                  const min = minimumOf(a);
                  return (
                    <li key={a.id}>
                      <Link href={`/instructor/courses/${course.id}/attendance/${a.id}`} className="font-medium hover:underline">Opened {formatDateTime(a.createdAt)}</Link>
                      {min && <span className="block text-xs text-muted">Proposed present: {describeMinimum(min)}</span>}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
