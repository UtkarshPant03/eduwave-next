import { Award, CalendarCheck, CheckCircle2, CircleDashed, ClipboardCheck, Info, LayoutList, Megaphone, MessageCircleQuestion, MessagesSquare, UsersRound } from "lucide-react";
import Link from "next/link";
import { Tabs } from "@/components/client/tabs";
import { CourseHero } from "@/components/course/course-hero";
import { StudentAttendancePanel } from "@/components/course/attendance-panel";
import { StudentLiveParticipation } from "@/components/course/live-history";
import { Discussions } from "@/components/course/discussions";
import { CourseOutline } from "@/components/course/outline";
import { Markdown, plainText } from "@/components/markdown";
import { Badge, buttonClass, Card, Empty, Table } from "@/components/ui";
import { db } from "@/db";
import { courseForStudent } from "@/lib/access";
import { requireStudent } from "@/lib/auth/dal";
import { recordActivity } from "@/lib/data/activity-log";
import { recentAnnouncements } from "@/lib/data/community";
import { courseOutline } from "@/lib/data/courses";
import { listStudentDoubts } from "@/lib/data/doubts";
import { studentCourseCompletion } from "@/lib/data/course-completion";
import { gradebook } from "@/lib/data/gradebook";
import { studentGroups } from "@/lib/data/groups";
import { formatDateTime, formatPercent, formatRelative, requestTime } from "@/lib/format";
import { liveLinksFor } from "@/lib/jitsi/server";
import { routeIds } from "@/lib/route-ids";

export default async function StudentCoursePage({ params }: PageProps<"/student/courses/[courseId]">) {
  const { courseId } = routeIds(await params);
  const user = await requireStudent();
  const course = await courseForStudent(user, courseId);
  // Participation reports (4.10): last course access.
  await recordActivity(user, course.id, "course_viewed");
  const now = requestTime();
  const [outline, book, instructor, live, [announcement], completion, groups, doubts] = await Promise.all([
    courseOutline(course.id, user.id),
    // Student view: unreleased items carry no value (see lib/data/gradebook.ts).
    gradebook(course.id, { audience: "student", studentId: user.id }),
    db.query.users.findFirst({ where: (u, { eq }) => eq(u.id, course.instructorId), columns: { name: true } }),
    db.query.liveSessions.findMany({ where: (l, { eq }) => eq(l.courseId, course.id) }),
    recentAnnouncements([course.id], 1),
    studentCourseCompletion(course.id, user.id),
    // Own groups only, with fellow members' names (4.8).
    studentGroups(course.id, user.id),
    // 5.2: the student's private doubts in this course (for the hero links).
    listStudentDoubts(user.id, course.id),
  ]);
  const unreadDoubts = doubts.filter((d) => d.unread).length;
  // Required activities the student can't see are never named (restrict access, 4.7).
  const visibleIds = new Set(outline.flatMap((s) => s.items.map((i) => i.id)));
  // Labels (4.10) are headings, not activities: they don't count towards progress.
  const items = outline.flatMap((s) => s.items).filter((i) => i.resourceKind !== "label");
  const progress = items.length ? (items.filter((i) => i.done).length / items.length) * 100 : 0;
  const liveLinks = liveLinksFor(live, user.name, now);
  // 5.1: class whiteboards (course boards: every enrolled student of the published course may open them).
  const boardLinks: Record<string, string> = Object.fromEntries(live.flatMap((l) => (l.boardId ? [[l.id, `/student/boards/${l.boardId}`]] : [])));
  const mine = book.rows[0];

  return (
    <>
      <CourseHero
        course={course}
        instructor={instructor?.name}
        progress={progress}
        breadcrumbs={[{ label: "My courses", href: "/student/courses" }, { label: course.code }]}
        actions={
          <>
            <Link href={`/student/courses/${course.id}/doubts/new`} className={buttonClass("secondary")}>
              <MessageCircleQuestion className="size-4" aria-hidden /> Ask a doubt
            </Link>
            {doubts.length > 0 && (
              <Link href={`/student/doubts?course=${course.id}`} className={buttonClass("ghost")}>
                Your doubts ({doubts.length}){unreadDoubts > 0 && <Badge tone="accent">{unreadDoubts} new</Badge>}
              </Link>
            )}
          </>
        }
      />

      <Tabs
        tabs={[
          {
            id: "content",
            label: <><LayoutList className="size-4" /> Content</>,
            content: (
              <div className="grid gap-6 xl:grid-cols-[1fr_20rem] [&>*]:min-w-0">
                <CourseOutline courseId={course.id} sections={outline} mode="student" now={now} liveLinks={liveLinks} boardLinks={boardLinks} />
                <div className="space-y-6">
                  {completion.configured && (
                    <Card
                      title="Course completion"
                      icon={<Award />}
                      description={completion.completedAt ? `Completed on ${formatDateTime(completion.completedAt)}.` : "What this course requires to be complete."}
                    >
                      <ul className="space-y-2 text-sm">
                        {completion.items.map((it) => (
                          <li key={it.id} className="flex items-start gap-2">
                            {it.complete ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />}
                            <span className="min-w-0">
                              <span className="block">{visibleIds.has(it.id) ? it.title : "An activity that isn't available yet"}</span>
                              <span className="block text-xs text-muted">{it.complete ? "Complete" : visibleIds.has(it.id) ? it.reason : "Not complete"}</span>
                            </span>
                          </li>
                        ))}
                        {completion.minTotalPercent != null && (
                          <li className="flex items-start gap-2">
                            {completion.totalMet ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />}
                            <span>
                              <span className="block">Course total of at least {completion.minTotalPercent}%</span>
                              <span className="block text-xs text-muted">Your total now: {formatPercent(completion.totalPercent)} (released grades)</span>
                            </span>
                          </li>
                        )}
                      </ul>
                    </Card>
                  )}
                  {announcement && (
                    <Link href={`/student/courses/${course.id}/discussions/${announcement.id}`} className="card-hover block rounded-2xl border border-accent/30 bg-accent/5 p-4 text-sm">
                      <p className="flex items-center gap-2 text-xs font-medium text-accent"><Megaphone className="size-3.5" /> Latest announcement · {formatRelative(announcement.createdAt, now)}</p>
                      <p className="mt-1 font-medium">{announcement.title}</p>
                      <p className="mt-0.5 line-clamp-3 text-muted">{plainText(announcement.body)}</p>
                    </Link>
                  )}
                  {groups.length > 0 && (
                    <Card title="Your groups" icon={<UsersRound />}>
                      <ul className="space-y-3 text-sm">
                        {groups.map((g) => (
                          <li key={g.groupId}>
                            <span className="block font-medium">{g.groupName}</span>
                            <span className="block text-xs text-muted">{g.setName}</span>
                            <span className="mt-1 block text-muted">{g.members.map((m) => (m.you ? `${m.name} (you)` : m.name)).join(", ")}</span>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  )}
                  {course.description && (
                    <Card title="About this course" icon={<Info />}>
                      <Markdown text={course.description} className="prose-chat text-sm text-muted" />
                    </Card>
                  )}
                </div>
              </div>
            ),
          },
          { id: "discussions", label: <><MessagesSquare className="size-4" /> Discussions</>, content: <Discussions courseId={course.id} role="student" now={now} /> },
          { id: "attendance", label: <><CalendarCheck className="size-4" /> Attendance</>, content: (
              <div className="space-y-6">
                <StudentAttendancePanel courseId={course.id} studentId={user.id} />
                <StudentLiveParticipation courseId={course.id} studentId={user.id} now={now} />
              </div>
            ),
          },
          {
            id: "grades",
            label: <><ClipboardCheck className="size-4" /> Grades</>,
            content: (
              <div className="grid gap-6 xl:grid-cols-[1fr_20rem] [&>*]:min-w-0">
              <Card
                title="Your grades"
                description={
                  book.method === "weighted"
                    ? "Missing work counts as 0 once the deadline passes. Assignments count once graded. Your total is weighted by category (see the breakdown)."
                    : "Missing work counts as 0 once the deadline passes. Assignments count once graded."
                }
                action={mine?.total.letter && <span className="bg-brand rounded-xl px-3 py-1.5 text-sm font-semibold text-white">{mine.total.letter.letter} · {formatPercent(mine.total.percent)}</span>}
              >
                {!mine || book.items.length === 0 ? (
                  <Empty>No graded work yet.</Empty>
                ) : (
                  <Table head={book.categories.length ? ["Item", "Category", "Due", "Status", "Score"] : ["Item", "Due", "Status", "Score"]}>
                    {book.items.map((it) => {
                      const c = mine.cells[it.id];
                      return (
                        <tr key={it.id}>
                          <td className="px-2 py-2">
                            <Link href={`/student/${it.kind === "assignment" ? "assignments" : "quizzes"}/${it.id}`} className="font-medium hover:text-accent">{it.title}</Link>
                            <span className="block text-xs capitalize text-muted">{it.kind}</span>
                          </td>
                          {book.categories.length > 0 && <td className="px-2 py-2 text-muted">{book.categories.find((k) => k.id === c.categoryId)?.name ?? "–"}</td>}
                          <td className="px-2 py-2 text-muted">{formatDateTime(it.due)}</td>
                          <td className="px-2 py-2">
                            {c.status === "graded" && <Badge tone="success">Graded</Badge>}
                            {c.status === "submitted" && <Badge tone="accent">Awaiting grade</Badge>}
                            {c.status === "missing" && <Badge tone="danger">Missing</Badge>}
                            {c.status === "upcoming" && <Badge>Upcoming</Badge>}
                            {c.status === "unreleased" && <Badge>Not released</Badge>}
                          </td>
                          <td className="px-2 py-2 tabular-nums">
                            {c.status === "unreleased" ? `– / ${c.possible}` : c.earned != null ? `${c.earned} / ${c.possible}` : `– / ${c.possible}`}
                            {c.overridden && <span className="ml-1 text-xs text-muted">(adjusted by your instructor)</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </Table>
                )}
                {mine?.total.overridden && <p className="mt-3 text-xs text-muted">Your course total was set by your instructor.</p>}
              </Card>
              <div className="space-y-6">
                {book.categories.length > 0 && mine && (
                  <Card title="By category" description={book.method === "weighted" ? "Your total weights each category that has graded work; weights are re-scaled over those categories. Released items only." : "Released items only. This course's total is the sum of points."}>
                    <ul className="space-y-2 text-sm">
                      {mine.total.categories.map((k) => (
                        <li key={k.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2">
                          <span>
                            <span className="font-medium">{k.name}</span>
                            {book.method === "weighted" && <span className="block text-xs text-muted">Weight {k.weight}%</span>}
                          </span>
                          <span className="tabular-nums">{k.percent == null ? "–" : formatPercent(k.percent)}</span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
                <Card title="Grade scale" description="This course's scale.">
                  <ul className="grid grid-cols-2 gap-1.5 text-xs">
                    {book.scale.map((g) => (
                      <li key={g.letter} className="flex justify-between rounded-lg bg-surface-2 px-2.5 py-1.5">
                        <span className="font-semibold">{g.letter} <span className="font-normal text-muted">({g.points})</span></span>
                        <span className="text-muted">≥ {g.min}%</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
              </div>
            ),
          },
        ]}
      />
    </>
  );
}
