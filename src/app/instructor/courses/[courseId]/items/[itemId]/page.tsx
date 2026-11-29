import { Download, FileText, FolderOpen, Pencil, Trash2 } from "lucide-react";
import { addFolderFiles, removeFolderFile, updateContentItem } from "@/app/actions/resources";
import { ActionForm } from "@/components/action-form";
import { Markdown } from "@/components/markdown";
import { buttonClass, Card, Empty, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { courseStaffRole } from "@/lib/access";
import { staffCan } from "@/lib/auth/capabilities";
import { requireInstructor } from "@/lib/auth/dal";
import { listSections } from "@/lib/data/courses";
import { staffContentItem } from "@/lib/data/content";
import { formatBytes } from "@/lib/format";
import { routeIds } from "@/lib/route-ids";
import { ACCEPT_ATTR } from "@/lib/uploads";

const LABEL = { page: "Page", folder: "Folder", label: "Label", material: "Material" } as const;

/** Staff view of a page, folder or label (4.10), with editing for `course.manage`. */
export default async function InstructorContentItemPage({ params }: PageProps<"/instructor/courses/[courseId]/items/[itemId]">) {
  const { courseId, itemId } = routeIds(await params);
  const user = await requireInstructor();
  const { course, resource, files } = await staffContentItem(user, courseId, itemId);
  const canManage = user.role === "admin" || staffCan(await courseStaffRole(user.id, course.id), "course.manage");
  const sections = canManage ? await listSections(course.id) : [];
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: resource.title }]}
        eyebrow={LABEL[resource.kind]}
        title={resource.title}
        subtitle={resource.description ?? undefined}
        action={
          resource.kind === "folder" && files.length > 0 ? (
            <a href={`/folders/${resource.id}/zip`} className={buttonClass("secondary", "sm")}>
              <Download className="size-3.5" /> Download all (ZIP)
            </a>
          ) : undefined
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_26rem] [&>*]:min-w-0">
        {resource.kind === "page" && (
          <Card title="What students see">
            <Markdown text={resource.body ?? ""} className="prose-chat text-sm" />
          </Card>
        )}
        {resource.kind === "label" && (
          <Card title="What students see">
            <p className="font-semibold">{resource.title}</p>
            {resource.description && <p className="text-sm text-muted">{resource.description}</p>}
          </Card>
        )}
        {resource.kind === "folder" && (
          <Card title={`Files (${files.length})`} icon={<FolderOpen />}>
            {files.length === 0 ? (
              <Empty icon={<FolderOpen />}>This folder is empty.</Empty>
            ) : (
              <ul className="divide-y divide-border">
                {files.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2 text-sm">
                    <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                    <a href={`/files/${f.id}`} className="min-w-0 flex-1 truncate text-accent hover:underline">{f.name}</a>
                    <span className="text-xs text-muted tabular-nums">{formatBytes(f.size)}</span>
                    {canManage && (
                      <form action={removeFolderFile}>
                        <input type="hidden" name="resourceId" value={resource.id} />
                        <input type="hidden" name="fileId" value={f.id} />
                        <button type="submit" className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-danger" aria-label={`Remove ${f.name}`}>
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && (
              <div className="mt-4 border-t border-border pt-4">
                <ActionForm action={addFolderFiles} submitLabel="Add files">
                  <input type="hidden" name="resourceId" value={resource.id} />
                  <Field label="More files" hint="Up to 20 files and 8 MB per upload; a folder holds at most 50 files.">
                    <Input type="file" name="files" multiple required accept={ACCEPT_ATTR} />
                  </Field>
                </ActionForm>
              </div>
            )}
          </Card>
        )}
        {canManage && (
          <Card title="Edit" icon={<Pencil />}>
            <ActionForm action={updateContentItem} submitLabel="Save changes">
              <input type="hidden" name="resourceId" value={resource.id} />
              <Field label={resource.kind === "label" ? "Label text" : "Title"}><Input name="title" defaultValue={resource.title} required maxLength={160} /></Field>
              <Field label={resource.kind === "label" ? "Second line (optional)" : "Description (optional)"}><Input name="description" defaultValue={resource.description ?? ""} maxLength={1000} /></Field>
              <Field label="Section">
                <Select name="sectionId" defaultValue={resource.sectionId ?? ""}>
                  <option value="">General</option>
                  {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                </Select>
              </Field>
              {resource.kind === "page" && (
                <Field label="Content" hint="Markdown; raw HTML is not rendered.">
                  <Textarea name="body" defaultValue={resource.body ?? ""} required rows={14} maxLength={100_000} />
                </Field>
              )}
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
