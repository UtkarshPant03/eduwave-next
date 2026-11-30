import type { Metadata } from "next";
import { MessageCircleQuestion } from "lucide-react";
import Link from "next/link";
import { DoubtList } from "@/components/course/doubt-list";
import { Card, Empty, PageHeader } from "@/components/ui";
import { requireInstructor } from "@/lib/auth/dal";
import { listCourseInbox, staffDoubtCourse } from "@/lib/data/doubts";
import { DOUBT_FILTER_LABEL, DOUBT_FILTERS, type DoubtFilter, matchesDoubtFilter, parseDoubtFilter, staffDoubtPath } from "@/lib/doubts";
import { requestTime } from "@/lib/format";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Doubts" };

/** A course's shared doubt inbox (all course staff with chat.reply), newest activity first. */
export default async function CourseDoubtInbox({ params, searchParams }: PageProps<"/instructor/courses/[courseId]/doubts">) {
  const { courseId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await staffDoubtCourse(user, courseId);
  const filter = parseDoubtFilter((await searchParams).filter);
  const all = await listCourseInbox(course.id, user.id);
  const rows = all.filter((d) => matchesDoubtFilter(d.status, filter));
  const unread = all.filter((d) => d.unread).length;
  const count = (f: DoubtFilter) => all.filter((d) => matchesDoubtFilter(d.status, f)).length;
  const now = requestTime();

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Doubts" }]}
        eyebrow={course.code}
        title="Doubts"
        subtitle="Private questions from this course's students, shared by all course staff. Every reply shows who wrote it."
      />
      <Card title={unread ? `Inbox (${unread} unread)` : "Inbox"} icon={<MessageCircleQuestion />} className="max-w-4xl">
        <nav aria-label="Filter doubts" className="mb-3 flex flex-wrap gap-2">
          {DOUBT_FILTERS.map((f) => (
            <Link
              key={f}
              href={`/instructor/courses/${course.id}/doubts${f === "open" ? "" : `?filter=${f}`}`}
              aria-current={filter === f ? "page" : undefined}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${filter === f ? "border-accent bg-accent/10 text-accent" : "border-border hover:bg-surface-2"}`}
            >
              {DOUBT_FILTER_LABEL[f]} ({count(f)})
            </Link>
          ))}
        </nav>
        {rows.length === 0 ? (
          <Empty icon={<MessageCircleQuestion />}>{all.length === 0 ? "No student has asked a doubt in this course yet." : "No doubts match this filter."}</Empty>
        ) : (
          <DoubtList
            now={now}
            unreadLabel="Unread"
            rows={rows.map((d) => ({
              id: d.id,
              href: staffDoubtPath(course.id, d.id),
              subject: d.subject,
              status: d.status,
              locked: d.lockedAt != null,
              lastMessageAt: d.lastMessageAt,
              unread: d.unread,
              context: `${d.studentName}${d.universityId ? ` (${d.universityId})` : ""}`,
            }))}
          />
        )}
      </Card>
    </>
  );
}
