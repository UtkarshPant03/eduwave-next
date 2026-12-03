import type { Metadata } from "next";
import { Clock, MessageSquareQuote } from "lucide-react";
import Link from "next/link";
import { SubjectBars } from "@/components/client/charts";
import { plainText } from "@/components/markdown";
import { Badge, Card, CourseChip, Empty, PageHeader, Progress } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { recentFeedback } from "@/lib/data/activity";
import { listStudentCourses } from "@/lib/data/courses";
import { gradebook, type GradeItem } from "@/lib/data/gradebook";
import { formatDateTime, formatDay, formatPercent, requestTime } from "@/lib/format";
import type { GradeBand, GradeCell } from "@/lib/grading";

export const metadata: Metadata = { title: "Grades" };

type Book = {
  course: Awaited<ReturnType<typeof listStudentCourses>>[number];
  items: GradeItem[];
  row: Awaited<ReturnType<typeof gradebook>>["rows"][number] | undefined;
  scale: GradeBand[];
};

const itemHref = (i: GradeItem) => (i.kind === "assignment" ? `/student/assignments/${i.id}` : `/student/quizzes/${i.id}`);

/** One item's state in words (a status pill where it needs attention), never colour alone. */
function ItemState({ item, cell, now }: { item: GradeItem; cell?: GradeCell; now: number }) {
  if (!cell) return null;
  if (cell.status === "graded") return <span className="font-mono text-sm tabular-nums">{cell.earned} / {cell.possible}</span>;
  if (cell.status === "submitted") return <Badge icon={<Clock aria-hidden />}>Submitted, not graded yet</Badge>;
  if (cell.status === "missing") return <Badge tone="danger">Not submitted · counts as 0</Badge>;
  // Upcoming: an assignment past its due date is in its late window (matches the dashboard).
  if (item.kind === "assignment" && item.due.getTime() < now) return <Badge tone="warning">Late window open · until {formatDay(item.closes)}</Badge>;
  return <span className="text-xs text-muted">Due {formatDateTime(item.due)}</span>;
}

function ItemList({ book, now }: { book: Book; now: number }) {
  return (
    <ul className="grid gap-x-8 gap-y-2 text-sm md:grid-cols-2">
      {book.items.map((item) => (
        <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Link href={itemHref(item)} className="min-w-0 underline-offset-2 hover:underline [overflow-wrap:anywhere]">{item.title}</Link>
          <ItemState item={item} cell={book.row?.cells[item.id]} now={now} />
        </li>
      ))}
    </ul>
  );
}

/** "O (10)": the letter and its grade points, kept on one line (a short token). */
function GradePill({ letter, points }: { letter: string; points: number }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap rounded-control border border-transparent bg-primary-tint px-2.5 py-1 text-sm font-semibold text-primary-ink">
      <span className="text-title font-bold">{letter}</span> ({points})
    </span>
  );
}

/**
 * Grades (DESIGN_PLAN.md §5.5): recent written feedback first, the running GPA labelled
 * "Provisional" (H2 size until two or more courses have graded work; never highlighted), then
 * every course with its points, a course-coloured bar and the grade, expandable to its items
 * (late windows shown as on the dashboard). A table on wide screens, cards on phones. No
 * class average anywhere.
 */
export default async function GradesPage() {
  const user = await requireStudent();
  const now = requestTime();
  const courses = await listStudentCourses(user.id);
  const [books, feedback] = await Promise.all([
    Promise.all(
      courses.map(async (c): Promise<Book> => {
        // Student view: unreleased items carry no value and don't count (lib/data/gradebook.ts).
        const g = await gradebook(c.id, { audience: "student", studentId: user.id });
        return { course: c, items: g.items, row: g.rows[0], scale: g.scale };
      }),
    ),
    recentFeedback(courses.map((c) => c.id), user.id),
  ]);
  const graded = books.filter((b) => b.row?.total.letter);
  // Credit-weighted grade-point average over courses with a grade so far (grade points from each course's scale).
  const credits = graded.reduce((s, b) => s + b.course.credits, 0);
  const gpa = credits ? graded.reduce((s, b) => s + b.row!.total.letter!.points * b.course.credits, 0) / credits : null;
  // One scale card if every course uses the same scale (the default unless a course changed it).
  const scaleKey = (sc: GradeBand[]) => sc.map((b) => `${b.letter}:${b.min}:${b.points}`).join("|");
  const sharedScale = books.length && books.every((b) => scaleKey(b.scale) === scaleKey(books[0].scale)) ? books[0].scale : null;
  const totalCredits = courses.reduce((s, c) => s + c.credits, 0);
  const colorOf = new Map(courses.map((c) => [c.id, c.color]));
  const gradedCount = (b: Book) => Object.values(b.row?.cells ?? {}).filter((c) => c.status === "graded").length;
  const nextItem = (b: Book) => b.items.find((i) => i.due.getTime() >= now);
  const noneYet = (b: Book) => {
    const next = nextItem(b);
    return `No graded work yet${next ? ` · next: ${next.title}, due ${formatDay(next.due)}` : ""}`;
  };

  return (
    <>
      <PageHeader
        eyebrow="Learning"
        title="Grades"
        subtitle={`${courses.length} ${courses.length === 1 ? "course" : "courses"} · ${totalCredits} credits. Running totals; final grades are confirmed by your instructors.`}
      />
      {courses.length === 0 ? (
        <Empty>Grades appear here as your instructors release them. You&apos;re not enrolled in any courses yet.</Empty>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Card title="Recent feedback" icon={<MessageSquareQuote />}>
              {feedback.length === 0 ? (
                <p className="text-sm text-muted">Written comments from your instructors appear here when they grade your work.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {feedback.map((f) => (
                    <li key={f.assignmentId} className="py-3 first:pt-0 last:pb-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <CourseChip code={f.courseCode} color={colorOf.get(f.courseId) ?? f.color} />
                        <span className="font-semibold [overflow-wrap:anywhere]">{f.title}</span>
                        <span className="text-sm text-muted tabular-nums">· {f.grade} / {f.maxPoints}</span>
                      </p>
                      <p className="mt-1.5 line-clamp-4 text-read">&ldquo;{plainText(f.feedback ?? "")}&rdquo;{f.grader && <span className="text-muted"> · {f.grader}</span>}</p>
                      <Link href={`/student/assignments/${f.assignmentId}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 sm:min-h-0">
                        Read feedback<span className="sr-only">: {f.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <p className="flex flex-wrap items-center gap-2">
                <Badge icon={false}>Provisional</Badge>
                <span className="text-sm text-muted">Running GPA (10-point)</span>
              </p>
              {/* H2 size while it rests on one course; display size from two (R-I 13). */}
              <p className={`mt-2 font-bold tabular-nums ${graded.length >= 2 ? "text-display" : "text-h2"}`}>{gpa == null ? "–" : gpa.toFixed(2)}</p>
              <p className="mt-2 text-sm">
                {gpa == null
                  ? "No course has graded work yet."
                  : `Credit-weighted across the ${graded.length === 1 ? "1 course" : `${graded.length} courses`} with graded work so far (${graded.map((b) => `${b.course.code}, ${b.course.credits} credits`).join("; ")}). It will change as more work is graded.`}
              </p>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
            <Card title="By course">
              {/* Wide screens: a table (rows expand to their items). */}
              <div className="hidden sm:block">
                <div className="-mx-1 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">Grades by course</caption>
                    <thead className="border-b border-border-strong text-xs text-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2.5 font-semibold">Course</th>
                        <th scope="col" className="px-3 py-2.5 font-semibold">Credits</th>
                        <th scope="col" className="px-3 py-2.5 font-semibold">Points</th>
                        <th scope="col" className="w-1/5 px-3 py-2.5 font-semibold">Percent</th>
                        <th scope="col" className="px-3 py-2.5 font-semibold">Grade</th>
                      </tr>
                    </thead>
                    {books.map((b) => {
                      const total = b.row?.total;
                      const has = Boolean(total?.possible);
                      return (
                        <tbody key={b.course.id} className="border-b border-border last:border-b-0">
                          <tr>
                            <td className="px-3 py-3.5">
                              <span className="flex items-center gap-3">
                                <CourseChip code={b.course.code} color={b.course.color} />
                                <span className="min-w-0">
                                  <Link href={`/student/courses/${b.course.id}#grades`} className="font-semibold underline-offset-2 hover:underline">{b.course.title}</Link>
                                  {has && <span className="block text-xs text-muted">{gradedCount(b) === 1 ? "1 graded item" : `${gradedCount(b)} graded items`}</span>}
                                </span>
                              </span>
                            </td>
                            <td className="px-3 py-3.5 tabular-nums">{b.course.credits}</td>
                            {has ? (
                              <>
                                <td className="whitespace-nowrap px-3 py-3.5 tabular-nums">{total!.earned} / {total!.possible}</td>
                                <td className="px-3 py-3.5"><Progress value={total!.percent ?? 0} label={`${b.course.code} percent`} course={b.course.color} /></td>
                                <td className="px-3 py-3.5">{total!.letter ? <GradePill letter={total!.letter.letter} points={total!.letter.points} /> : "–"}</td>
                              </>
                            ) : (
                              <td colSpan={3} className="px-3 py-3.5 text-xs text-muted">{noneYet(b)}</td>
                            )}
                          </tr>
                          {b.items.length > 0 && (
                            <tr>
                              <td colSpan={5} className="px-3 pb-3">
                                <details className="group rounded-control bg-surface-2">
                                  <summary className="flex min-h-10 cursor-pointer items-center px-3 text-xs font-medium text-accent underline underline-offset-2">
                                    {b.items.length === 1 ? "1 item" : `${b.items.length} items`} in {b.course.code}
                                  </summary>
                                  <div className="px-3 pb-3 pt-1"><ItemList book={b} now={now} /></div>
                                </details>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      );
                    })}
                  </table>
                </div>
              </div>

              {/* Phones: one card per course. */}
              <ul className="space-y-3 sm:hidden">
                {books.map((b) => {
                  const total = b.row?.total;
                  const has = Boolean(total?.possible);
                  return (
                    <li key={b.course.id} className="rounded-control border border-border p-3">
                      <p className="flex flex-wrap items-center gap-2">
                        <CourseChip code={b.course.code} color={b.course.color} />
                        <Link href={`/student/courses/${b.course.id}#grades`} className="font-semibold underline-offset-2 hover:underline">{b.course.title}</Link>
                      </p>
                      <p className="mt-1 text-xs text-muted">{b.course.credits} credits{has ? ` · ${total!.earned} / ${total!.possible} points` : ""}</p>
                      {has ? (
                        <div className="mt-2 flex items-center gap-3">
                          <div className="min-w-0 flex-1"><Progress value={total!.percent ?? 0} label={`${b.course.code} percent`} course={b.course.color} /></div>
                          {total!.letter && <GradePill letter={total!.letter.letter} points={total!.letter.points} />}
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-muted">{noneYet(b)}</p>
                      )}
                      {b.items.length > 0 && (
                        <details className="mt-2">
                          <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-accent underline underline-offset-2">
                            {b.items.length === 1 ? "1 item" : `${b.items.length} items`}
                          </summary>
                          <div className="pt-1"><ItemList book={b} now={now} /></div>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>

            <div className="space-y-6">
              <Card title="Grade scale">
                {sharedScale ? (
                  <ul className="grid grid-cols-2 gap-1.5 text-xs">
                    {sharedScale.map((g) => (
                      <li key={g.letter} className="flex justify-between gap-2 rounded-control bg-surface-2 px-2.5 py-1.5">
                        <span className="font-semibold">{g.letter} ({g.points})</span>
                        <span className="text-muted">≥ {g.min}%</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">Your courses use different grade scales. Each course&apos;s scale is on its Grades tab.</p>
                )}
              </Card>
              {/* A chart only when there is something to compare (two or more courses). */}
              {graded.length >= 2 && (
                <Card title="Percent by course">
                  <SubjectBars data={graded.map((b) => ({ subject: b.course.code, averagePercent: b.row!.total.percent ?? 0 }))} />
                  <p className="mt-2 text-xs text-muted">{graded.map((b) => `${b.course.code} ${formatPercent(b.row!.total.percent)}`).join(" · ")}</p>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
