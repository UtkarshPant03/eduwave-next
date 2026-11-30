import { Download, FileText, FolderOpen, MessageCircleQuestion } from "lucide-react";
import Link from "next/link";
import { Markdown } from "@/components/markdown";
import { RestrictedActivity } from "@/components/course/restricted-activity";
import { buttonClass, Card, Empty, PageHeader } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { studentContentItem } from "@/lib/data/content";
import { formatBytes } from "@/lib/format";
import { routeIds } from "@/lib/route-ids";

/** A page or a folder inside the course (4.10). Restricted ones show only the reason. */
export default async function StudentContentItemPage({ params }: PageProps<"/student/courses/[courseId]/items/[itemId]">) {
  const { courseId, itemId } = routeIds(await params);
  const user = await requireStudent();
  const item = await studentContentItem(user, courseId, itemId);
  const eyebrow = item.resource.kind === "page" ? "Page" : "Folder";
  if (item.locked) return <RestrictedActivity course={item.course} title={item.resource.title} eyebrow={eyebrow} reason={item.locked} />;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/student/courses" }, { label: item.course.code, href: `/student/courses/${item.course.id}` }, { label: item.resource.title }]}
        eyebrow={eyebrow}
        title={item.resource.title}
        subtitle={item.description ?? undefined}
        action={
          <>
            {item.resource.kind === "folder" && item.files.length > 0 && (
              <a href={`/folders/${item.resource.id}/zip`} className={buttonClass("secondary", "sm")}>
                <Download className="size-3.5" /> Download all (ZIP)
              </a>
            )}
            {/* 5.2: a private doubt to the course staff, linked to this page or folder. */}
            <Link href={`/student/courses/${item.course.id}/doubts/new?item=${item.resource.id}`} className={buttonClass("secondary", "sm")}>
              <MessageCircleQuestion className="size-3.5" aria-hidden /> Ask about this
            </Link>
          </>
        }
      />
      {item.resource.kind === "page" ? (
        <Card className="max-w-3xl">
          <Markdown text={item.body ?? ""} className="prose-chat text-sm" />
        </Card>
      ) : (
        <Card title="Files" icon={<FolderOpen />} className="max-w-3xl">
          {item.files.length === 0 ? (
            <Empty icon={<FolderOpen />}>This folder is empty.</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {item.files.map((f) => (
                <li key={f.id} className="flex items-center gap-3 py-2 text-sm">
                  <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                  <a href={`/files/${f.id}`} className="min-w-0 flex-1 truncate text-accent hover:underline">{f.name}</a>
                  <span className="text-xs text-muted tabular-nums">{formatBytes(f.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
