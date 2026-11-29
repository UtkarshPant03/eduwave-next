import Link from "next/link";
import { Info, Video } from "lucide-react";
import { Badge, Card, Empty, Table } from "@/components/ui";
import type { IntervalRow } from "@/lib/data/live";
import { ownLiveParticipation } from "@/lib/data/live";
import { formatDateTime, formatTime } from "@/lib/format";
import { attendanceCaptureEnabled } from "@/lib/jitsi/server";
import { wholeMinutes } from "@/lib/jitsi/participation";

/** Shown wherever captured participation would appear, when no university Jitsi is configured. */
export function LiveCaptureNotice() {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-sm text-muted">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        Attendance capture needs the university&apos;s own Jitsi server. Live classes currently use public meet.jit.si links, which don&apos;t report who joined, so
        participation in them isn&apos;t recorded. Take attendance by hand as before.
      </span>
    </p>
  );
}

/** "10:02 – 10:40" with how the leave time was learned. */
export function IntervalList({ intervals }: { intervals: IntervalRow[] }) {
  return (
    <ul className="space-y-0.5 text-xs text-muted">
      {intervals.map((i, k) => (
        <li key={k} className="tabular-nums">
          {formatTime(i.joinedAt)} – {i.leftAt ? formatTime(i.leftAt) : "no leave time yet"}
          {i.leftSource === "room_destroyed" && " (from the room-closed report)"}
          {i.breakoutRoomId && " · breakout room"}
        </li>
      ))}
    </ul>
  );
}

/** A student's own participation in the course's live classes (5.0). Nobody else's. */
export async function StudentLiveParticipation({ courseId, studentId, now }: { courseId: string; studentId: string; now: number }) {
  const enabled = attendanceCaptureEnabled();
  const all = await ownLiveParticipation(courseId, studentId, now);
  // Not configured: only classes that have recorded participation anyway (e.g. sample data).
  const rows = enabled ? all : all.filter((r) => r.mine);
  return (
    <Card title="Your live-class participation" icon={<Video />} description="When you joined and left each live class, as reported by the university's Jitsi server. Your instructor uses it to propose attendance; the attendance above is what counts.">
      {!enabled && <div className={rows.length ? "mb-4" : undefined}><LiveCaptureNotice /></div>}
      {rows.length === 0 ? (
        enabled && <Empty>No live classes have started yet.</Empty>
      ) : (
        <Table head={["Live class", "Your time", "Minutes in class"]}>
          {rows.map(({ live, mine }) => (
            <tr key={live.id}>
              <td className="py-2">{live.title}<span className="block text-xs text-muted">{formatDateTime(live.startsAt)} · {live.durationMinutes} min</span></td>
              <td className="py-2">{mine ? <IntervalList intervals={mine.intervals} /> : <span className="text-muted">Not recorded</span>}</td>
              <td className="py-2 tabular-nums">{mine ? `${wholeMinutes(mine.summary.classMs)} (${Math.round(mine.summary.classPercent)}%)` : "–"}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

export function LiveStatus({ startedAt, endedAt, scheduledEnd, now }: { startedAt: Date | null; endedAt: Date | null; scheduledEnd: number; now: number }) {
  if (endedAt) return <Badge>Ended {formatTime(endedAt)}</Badge>;
  if (startedAt && now <= scheduledEnd) return <Badge tone="danger">Running</Badge>;
  if (startedAt) return <Badge tone="warning">No end reported</Badge>;
  return <Badge>Not started</Badge>;
}

export function LiveHistoryLink({ courseId, liveId, title }: { courseId: string; liveId: string; title: string }) {
  return <Link href={`/instructor/courses/${courseId}/live/${liveId}`} className="font-medium hover:underline">{title}</Link>;
}
