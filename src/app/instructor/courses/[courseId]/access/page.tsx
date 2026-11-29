import type { Metadata } from "next";
import { Award, ClipboardCheck, ListChecks, Lock } from "lucide-react";
import Link from "next/link";
import { saveCourseCompletion } from "@/app/actions/completion";
import { ActionForm } from "@/components/action-form";
import { Badge, buttonClass, Card, Empty, Field, Input, PageHeader, Table } from "@/components/ui";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { ACTIVITY_LABEL, defaultRule, describeRestriction, isDefaultRule, ruleLabel } from "@/lib/completion";
import { accessRules, completionRules, courseActivities } from "@/lib/data/availability";
import { completionCriteria } from "@/lib/data/course-completion";
import { listSections } from "@/lib/data/courses";
import { formatDateTime } from "@/lib/format";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Completion and access" };

/**
 * Completion and access (staff with course.manage): each activity's completion condition,
 * restrictions on activities and sections, and the course completion criteria. Nothing is
 * restricted and every activity keeps the pre-4.7 condition until staff change it here.
 */
export default async function CompletionAccessPage({ params }: PageProps<"/instructor/courses/[courseId]/access">) {
  const { courseId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "course.manage");
  const [sections, activities, rules, restrictions, criteria] = await Promise.all([
    listSections(course.id),
    courseActivities(course.id),
    completionRules(course.id),
    accessRules(course.id),
    completionCriteria(course.id),
  ]);
  const titleOf = (id: string) => activities.find((a) => a.id === id)?.title ?? "a deleted activity";
  const restrictionText = (id: string) => {
    const r = restrictions.get(id);
    return r ? describeRestriction(r, titleOf, formatDateTime) : null;
  };
  const required = new Set(criteria.items.map((i) => i.id));
  const groups = [
    { id: null as string | null, title: "General", items: activities.filter((a) => !a.sectionId) },
    ...sections.map((s) => ({ id: s.id as string | null, title: s.title, items: activities.filter((a) => a.sectionId === s.id) })),
  ].filter((g) => g.id || g.items.length);
  const editHref = (id: string) => `/instructor/courses/${course.id}/access/${id}`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Completion and access" }]}
        title="Completion and access"
        subtitle="When each activity counts as complete, what students must do before they can open an activity or section, and what completes the course. Staff always see and open everything."
        action={
          <Link href={`/instructor/courses/${course.id}/completion`} className={buttonClass("secondary", "sm")}>
            <ClipboardCheck className="size-3.5" /> Completion report
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_24rem] [&>*]:min-w-0">
        <Card title="Activities and sections" icon={<ListChecks />} description="Without changes, materials and live classes complete when the student ticks them, assignments and quizzes when submitted, and nothing is restricted.">
          {groups.length === 0 ? (
            <Empty>No sections or activities yet.</Empty>
          ) : (
            <Table head={["Item", "Complete when", "Access", ""]}>
              {groups.map((g) => [
                <tr key={`section-${g.id ?? "general"}`} className="bg-surface-2/60">
                  <td className="px-2 py-2 font-semibold">{g.title}</td>
                  <td className="px-2 py-2 text-xs text-muted">Section</td>
                  <td className="px-2 py-2 text-xs">
                    {g.id && restrictionText(g.id) ? (
                      <span className="flex items-start gap-1"><Lock className="mt-0.5 size-3 shrink-0" aria-hidden /> {restrictionText(g.id)}</span>
                    ) : (
                      <span className="text-muted">{g.id ? "Open" : "–"}</span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right">
                    {g.id && <Link href={editHref(g.id)} className={buttonClass("ghost", "sm")} aria-label={`Edit access: ${g.title}`}>Edit access</Link>}
                  </td>
                </tr>,
                ...g.items.map((a) => {
                  const rule = rules.get(a.id) ?? defaultRule(a.kind);
                  const restricted = restrictionText(a.id);
                  return (
                    <tr key={a.id}>
                      <td className="px-2 py-2 pl-5">
                        <span className="font-medium">{a.title}</span>
                        <span className="block text-xs text-muted">{ACTIVITY_LABEL[a.kind]}</span>
                      </td>
                      <td className="px-2 py-2 text-xs">
                        {a.label ? (
                          <span className="text-muted">Label: no completion</span>
                        ) : (
                          <>
                            {ruleLabel(a.kind, rule)}
                            {isDefaultRule(a.kind, rule) && <span className="text-muted"> (default)</span>}
                          </>
                        )}
                        {required.has(a.id) && <span className="mt-1 block"><Badge tone="accent">Required for course completion</Badge></span>}
                      </td>
                      <td className="px-2 py-2 text-xs">
                        {restricted ? <span className="flex items-start gap-1"><Lock className="mt-0.5 size-3 shrink-0" aria-hidden /> {restricted}</span> : <span className="text-muted">Open</span>}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <Link href={editHref(a.id)} className={buttonClass("ghost", "sm")} aria-label={`Edit: ${a.title}`}>Edit</Link>
                      </td>
                    </tr>
                  );
                }),
              ])}
            </Table>
          )}
        </Card>

        <Card title="Course completion" icon={<Award />} description="Students see their progress on the course page. A completion is recorded once, the first time a student meets the criteria; changing the criteria later doesn't remove it.">
          <ActionForm action={saveCourseCompletion} submitLabel="Save course completion" toastOnSuccess>
            <input type="hidden" name="courseId" value={course.id} />
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">Required activities</legend>
              {activities.length === 0 && <p className="text-sm text-muted">No activities yet.</p>}
              {activities.filter((a) => !a.label).map((a) => (
                <label key={a.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="required" value={a.id} defaultChecked={required.has(a.id)} className="mt-0.5 size-4 accent-[var(--accent)]" />
                  <span>
                    {a.title}
                    <span className="block text-xs text-muted">{ACTIVITY_LABEL[a.kind]} · complete when: {ruleLabel(a.kind, rules.get(a.id) ?? defaultRule(a.kind))}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Field label="Minimum course total (%), optional" hint="The total the student sees (released grades only). Leave empty for no minimum. Not a university rule: the course's own choice.">
              <Input name="minTotalPercent" type="number" min={1} max={100} step={1} defaultValue={criteria.minTotalPercent ?? ""} />
            </Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
