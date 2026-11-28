import { Lock } from "lucide-react";
import Link from "next/link";
import { buttonClass, Card, PageHeader } from "@/components/ui";

/**
 * A greyed restricted activity (4.7): its title and why it isn't available yet. Nothing
 * else about it (instructions, questions, files) is loaded or sent.
 */
export function RestrictedActivity({ course, title, eyebrow, reason }: { course: { id: string; code: string }; title: string; eyebrow: string; reason: string | null }) {
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/student/courses" }, { label: course.code, href: `/student/courses/${course.id}` }, { label: title }]}
        eyebrow={eyebrow}
        title={title}
      />
      <Card className="mx-auto max-w-xl">
        <p className="flex items-center gap-2 text-sm"><Lock className="size-4 shrink-0" aria-hidden /> Not available yet. {reason}</p>
        <Link href={`/student/courses/${course.id}`} className={`${buttonClass("secondary", "sm")} mt-4`}>Back to {course.code}</Link>
      </Card>
    </>
  );
}
