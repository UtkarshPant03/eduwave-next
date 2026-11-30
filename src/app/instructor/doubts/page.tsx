import type { Metadata } from "next";
import { ChevronRight, MessageCircleQuestion } from "lucide-react";
import Link from "next/link";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { requireInstructor } from "@/lib/auth/dal";
import { staffDoubtCourses } from "@/lib/data/doubts";

export const metadata: Metadata = { title: "Doubts" };

/** Every course inbox this staff member answers, with what needs attention. */
export default async function InstructorDoubtsPage() {
  const user = await requireInstructor();
  const courses = await staffDoubtCourses(user.id);
  return (
    <>
      <PageHeader title="Doubts" subtitle="Students' private questions. Each course has one inbox shared by all its staff; every reply shows who wrote it." />
      <Card title="Course inboxes" icon={<MessageCircleQuestion />} className="max-w-3xl">
        {courses.length === 0 ? (
          <Empty icon={<MessageCircleQuestion />}>You are not on the staff of any course.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {courses.map((c) => (
              <li key={c.courseId}>
                <Link href={`/instructor/courses/${c.courseId}/doubts`} className="group flex items-center gap-3 py-3 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium group-hover:text-accent">
                      {c.code} · {c.title}
                    </span>
                    <span className="block text-xs text-muted">
                      {c.total} {c.total === 1 ? "doubt" : "doubts"} · {c.waiting} waiting for staff
                    </span>
                  </span>
                  {c.unread > 0 && <Badge tone="accent">{c.unread} unread</Badge>}
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
