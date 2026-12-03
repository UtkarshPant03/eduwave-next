import { AlarmClock, CalendarCheck, ClipboardCheck, Info, LayoutList, Megaphone, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { Tabs } from "@/components/client/tabs";
import { CourseHero } from "@/components/course/course-hero";
import { StudentAttendancePanel } from "@/components/course/attendance-panel";
import { Discussions } from "@/components/course/discussions";
import { CourseOutline } from "@/components/course/outline";
import { Markdown, plainText } from "@/components/markdown";
import { Badge, Card, Empty, Table } from "@/components/ui";
import { db } from "@/db";
import { courseForStudent } from "@/lib/access";
import { requireStudent } from "@/lib/auth/dal";
import { recentAnnouncements } from "@/lib/data/community";
import { courseOutline, studentCourseColors } from "@/lib/data/courses";
import { gradebook } from "@/lib/data/gradebook";
import { formatDateTime, formatPercent, formatRelative, requestTime } from "@/lib/format";
import { jitsiLink } from "@/lib/live";
import { nextItem } from "@/lib/next-item";
import { routeIds } from "@/lib/route-ids";

export default async function StudentCoursePage({ params }: PageProps<"/student/courses/[courseId]">) {
  const { courseId } = routeIds(await params);
  const user = await requireStudent();
  const course = await courseForStudent(user, courseId);
  const now = requestTime();
  const [outline, book, instructor, live, [announcement], colors] = await Promise.all([
    courseOutline(course.id, user.id),
    // Student view: unreleased items carry no value (see lib/data/gradebook.ts).
    gradebook(course.id, { audience: "student", studentId: user.id }),
    db.query.users.findFirst({ where: (u, { eq }) => eq(u.id, course.instructorId), columns: { name: true } }),
    db.query.liveSessions.findMany({ where: (l, { eq }) => eq(l.courseId, course.id) }),
    recentAnnouncements([course.id], 1),
    studentCourseColors(user.id),
  ]);
  const items = outline.flatMap((s) => s.items);
  const next = nextItem(outline, now);
  const color = colors.get(course.id) ?? course.color;
  // Due in this course: open deadlines (including a late window still open), soonest first.
  const dueHere = items
    .filter((i) => (i.kind === "assignment" || i.kind === "quiz") && !i.done && i.date && (i.closesAt ?? i.date).getTime() >= now)
    .sort((a, b) => a.date!.getTime() - b.date!.getTime())
    .slice(0, 4);
  const liveLinks = Object.fromEntries(live.map((l) => [l.id, jitsiLink(l, user.name, now)]).filter(([, v]) => v)) as Record<string, string>;
  const mine = book.rows[0];

  return (
    <>
      <CourseHero
        course={{ ...course, color }}
        instructor={instructor?.name}
        progress={{ done: items.filter((i) => i.done).length, total: items.length }}
        next={next ? { itemId: next.item.id, sectionTitle: next.sectionTitle } : null}
        breadcrumbs={[{ label: "My courses", href: "/student/courses" }, { label: course.code }]}
      />

      <Tabs
        tabs={[
          {
            id: "content",
            label: <><LayoutList className="size-4" /> Content</>,
            content: (
              <div className="grid gap-6 xl:grid-cols-[1fr_20rem] [&>*]:min-w-0">
                <CourseOutline courseId={course.id} sections={outline} mode="student" now={now} liveLinks={liveLinks} currentSectionId={next ? next.sectionId : undefined} color={color} />
                <div className="space-y-4">
                  <Card title="Due in this course" icon={<AlarmClock />}>
                    {dueHere.length === 0 ? (
                      <p className="text-sm text-muted">Nothing is due in this course.</p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {dueHere.map((i) => {
                          const late = i.date!.getTime() < now;
                          return (
                            <li key={i.id}>
                              <Link href={`/student/${i.kind === "assignment" ? "assignments" : "quizzes"}/${i.id}`} className="group -mx-2 block rounded-control px-2 py-2.5 focus-visible:outline-offset-[-2px]">
                                <span className="block text-sm font-semibold group-hover:underline">{i.title}</span>
                                <span className="block text-xs text-muted">
                                  {late
                                    ? `Late submissions until ${formatDateTime(i.closesAt!)} · ${formatRelative(i.closesAt!, now)}`
                                    : `${formatDateTime(i.date!)} · ${formatRelative(i.date!, now)}`}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Card>
                  {announcement && (
                    <Card title="Latest announcement" icon={<Megaphone />}>
                      <Link href={`/student/courses/${course.id}/discussions/${announcement.id}`} className="group block rounded-control text-sm">
                        <span className="block font-semibold group-hover:underline">{announcement.title}</span>
                        <span className="mt-0.5 line-clamp-3 text-muted">{plainText(announcement.body)}</span>
                        <span className="mt-1 block text-xs text-muted">Posted {formatRelative(announcement.createdAt, now)}</span>
                      </Link>
                    </Card>
                  )}
                  {mine?.total.letter && (
                    <Card title="Grade so far (provisional)" icon={<ClipboardCheck />}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        {/* nowrap: "O 90%" is one short token and must not split across lines (P5). */}
                        <span className="whitespace-nowrap rounded-control border border-transparent bg-primary-tint px-3 py-1.5 text-title font-bold text-primary-ink">
                          {mine.total.letter.letter} <span className="font-semibold">{formatPercent(mine.total.percent)}</span>
                        </span>
                        <a href="#grades" className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">View grades</a>
                      </div>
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
          { id: "discussions", label: <><MessagesSquare className="size-4" /> Discussions</>, short: "Discuss", content: <Discussions courseId={course.id} role="student" now={now} /> },
          { id: "attendance", label: <><CalendarCheck className="size-4" /> Attendance</>, short: "Attend.", content: <StudentAttendancePanel courseId={course.id} studentId={user.id} /> },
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
                action={
                  mine?.total.letter && (
                    // nowrap: "O · 90%" is one short token and must not split across lines (P5).
                    <span className="whitespace-nowrap rounded-control border border-transparent bg-primary-tint px-3 py-1.5 text-sm font-semibold text-primary-ink">
                      {mine.total.letter.letter} · {formatPercent(mine.total.percent)}
                    </span>
                  )
                }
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
                        <li key={k.id} className="flex items-center justify-between gap-2 rounded-control bg-surface-2 px-3 py-2">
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
                      <li key={g.letter} className="flex justify-between rounded-control bg-surface-2 px-2.5 py-1.5">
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
