import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { DoubtComposer } from "@/components/client/doubt-chat";
import { Card, PageHeader } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { doubtPickerItems, studentDoubtCourse } from "@/lib/data/doubts";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Ask a doubt" };

/** Start a private doubt with the course staff; `?item=` preselects the item it is about. */
export default async function NewDoubtPage({ params, searchParams }: PageProps<"/student/courses/[courseId]/doubts/new">) {
  const { courseId } = routeIds(await params);
  const user = await requireStudent();
  const course = await studentDoubtCourse(user, courseId);
  const items = await doubtPickerItems(course.id, user.id);
  const requested = (await searchParams).item;
  // Only an item the student can see may be preselected (never reveals a hidden one).
  const initialItemId = typeof requested === "string" && items.some((i) => i.id === requested) ? requested : "";
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "My courses", href: "/student/courses" },
          { label: course.code, href: `/student/courses/${course.id}` },
          { label: "Doubts", href: `/student/doubts?course=${course.id}` },
          { label: "Ask a doubt" },
        ]}
        eyebrow={course.code}
        title="Ask a doubt"
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden /> Private: only you and the {course.code} course staff (instructors and teaching assistants) can read it.
          </span>
        }
      />
      <Card className="max-w-2xl">
        <DoubtComposer mode="start" courseId={course.id} items={items} initialItemId={initialItemId} />
      </Card>
    </>
  );
}
