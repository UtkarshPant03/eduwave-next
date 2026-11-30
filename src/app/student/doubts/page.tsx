import type { Metadata } from "next";
import { MessageCircleQuestion, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { DoubtList } from "@/components/course/doubt-list";
import { buttonClass, Card, Empty, PageHeader } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { paletteCourses } from "@/lib/data/courses";
import { listStudentDoubts } from "@/lib/data/doubts";
import { studentDoubtPath } from "@/lib/doubts";
import { requestTime } from "@/lib/format";

export const metadata: Metadata = { title: "Doubts" };

/** All of a student's private doubts, across courses or for one (`?course=`). */
export default async function StudentDoubtsPage({ searchParams }: PageProps<"/student/doubts">) {
  const user = await requireStudent();
  const param = (await searchParams).course;
  // paletteCourses: the published courses the student is enrolled in.
  const [all, courses] = await Promise.all([listStudentDoubts(user.id), paletteCourses(user)]);
  const courseId = typeof param === "string" && courses.some((c) => c.id === param) ? param : null;
  const doubts = courseId ? all.filter((d) => d.courseId === courseId) : all;
  const unread = all.filter((d) => d.unread).length;
  const now = requestTime();
  const chip = (active: boolean) => `rounded-full border px-3 py-1 text-xs font-medium ${active ? "border-accent bg-accent/10 text-accent" : "border-border hover:bg-surface-2"}`;
  const withDoubts = courses.filter((c) => all.some((d) => d.courseId === c.id));

  return (
    <>
      <PageHeader
        title="Doubts"
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden /> Private questions to your course staff. Only you and the staff of that course can read them.
          </span>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_20rem] [&>*]:min-w-0">
        <Card title={unread ? `Your doubts (${unread} with new replies)` : "Your doubts"} icon={<MessageCircleQuestion />}>
          {withDoubts.length > 1 && (
            <nav aria-label="Filter by course" className="mb-3 flex flex-wrap gap-2">
              <Link href="/student/doubts" className={chip(!courseId)} aria-current={!courseId ? "page" : undefined}>
                All courses
              </Link>
              {withDoubts.map((c) => (
                <Link key={c.id} href={`/student/doubts?course=${c.id}`} className={chip(courseId === c.id)} aria-current={courseId === c.id ? "page" : undefined}>
                  {c.code}
                </Link>
              ))}
            </nav>
          )}
          {doubts.length === 0 ? (
            <Empty icon={<MessageCircleQuestion />}>{courseId ? "No doubts in this course yet." : "You have not asked any doubts yet."}</Empty>
          ) : (
            <DoubtList
              now={now}
              unreadLabel="New reply"
              rows={doubts.map((d) => ({
                id: d.id,
                href: studentDoubtPath(d.courseId, d.id),
                subject: d.subject,
                status: d.status,
                locked: d.lockedAt != null,
                lastMessageAt: d.lastMessageAt,
                unread: d.unread,
                context: d.courseCode,
              }))}
            />
          )}
        </Card>
        <Card title="Ask a new doubt" description="Choose the course your question is about.">
          {courses.length === 0 ? (
            <p className="text-sm text-muted">You are not enrolled in any course yet.</p>
          ) : (
            <ul className="grid gap-2">
              {courses.map((c) => (
                <li key={c.id}>
                  <Link href={`/student/courses/${c.id}/doubts/new`} className={`${buttonClass("secondary")} w-full justify-start`}>
                    <MessageCircleQuestion className="size-4" aria-hidden /> Ask in {c.code}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
