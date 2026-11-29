import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2, Lock } from "lucide-react";
import { saveCompletionRule } from "@/app/actions/completion";
import { ActionForm } from "@/components/action-form";
import { RestrictionEditor } from "@/components/client/restriction-editor";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { ACTIVITY_LABEL, CONDITIONS_FOR, defaultRule, ruleLabel } from "@/lib/completion";
import { accessRules, completionRules, courseActivities } from "@/lib/data/availability";
import { listSections } from "@/lib/data/courses";
import { groupChoices } from "@/lib/data/groups";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Edit completion and access" };

/** One activity's completion condition and restriction, or one section's restriction. */
export default async function EditAccessPage({ params }: PageProps<"/instructor/courses/[courseId]/access/[targetId]">) {
  const { courseId, targetId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "course.manage");
  const [sections, activities, rules, restrictions, groupOptions] = await Promise.all([
    listSections(course.id),
    courseActivities(course.id),
    completionRules(course.id),
    accessRules(course.id),
    groupChoices(course.id),
  ]);
  const activity = activities.find((a) => a.id === targetId);
  const section = sections.find((s) => s.id === targetId);
  if (!activity && !section) notFound();
  const title = activity?.title ?? section!.title;
  const rule = activity ? (rules.get(activity.id) ?? defaultRule(activity.kind)) : null;
  const restriction = restrictions.get(targetId) ?? null;
  // Activities inside a restricted section can't be conditions of that section (a loop); the server explains if chosen.
  // Labels (4.10) never complete, so they can't be conditions.
  const options = activities.filter((a) => a.id !== targetId && !a.label).map((a) => ({ id: a.id, title: a.title, kind: a.kind }));

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "My courses", href: "/instructor/courses" },
          { label: course.code, href: `/instructor/courses/${course.id}` },
          { label: "Completion and access", href: `/instructor/courses/${course.id}/access` },
          { label: title },
        ]}
        eyebrow={activity ? ACTIVITY_LABEL[activity.kind] : "Section"}
        title={title}
      />
      <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
        {activity?.label && (
          <Card title="Complete when" icon={<CheckCircle2 />}>
            <p className="text-sm text-muted">A label is a heading or short text in the course outline: it has no completion and doesn&apos;t count towards progress. You can still restrict who sees it.</p>
          </Card>
        )}
        {activity && rule && !activity.label && (
          <Card title="Complete when" icon={<CheckCircle2 />} description="Computed on the server and recorded with a time. Grade conditions use released grades only (overrides included).">
            <ActionForm action={saveCompletionRule} submitLabel="Save completion condition" toastOnSuccess>
              <input type="hidden" name="courseId" value={course.id} />
              <input type="hidden" name="itemId" value={activity.id} />
              <Field label="Condition">
                <Select name="condition" defaultValue={rule.condition}>
                  {CONDITIONS_FOR[activity.kind].map((c) => (
                    <option key={c} value={c}>
                      {c === "min_grade" ? "Grade of at least a minimum (%)" : ruleLabel(activity.kind, { condition: c, minPercent: null })}
                      {c === defaultRule(activity.kind).condition ? " (default)" : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              {(activity.kind === "assignment" || activity.kind === "quiz") && (
                <Field label="Minimum grade (%)" hint="Used only with the minimum-grade condition. Students see it: “Needs a grade of at least 60%”.">
                  <Input name="minPercent" type="number" min={1} max={100} step={1} defaultValue={rule.minPercent ?? 60} />
                </Field>
              )}
              {(activity.kind === "resource" || activity.kind === "live") && (
                <p className="text-xs text-muted">
                  “{ruleLabel(activity.kind, { condition: "viewed", minPercent: null })}” counts only visits through eduWave from the time you choose it (links then go through eduWave so the visit is recorded). Earlier ticks are kept and count again if you switch back.
                </p>
              )}
            </ActionForm>
          </Card>
        )}
        <Card
          title="Restrict access"
          icon={<Lock />}
          description={section ? "Applies to the section and every activity in it." : "Applies to this activity (and its section's restriction applies too)."}
        >
          <RestrictionEditor
            key={JSON.stringify(restriction)}
            courseId={course.id}
            targetId={targetId}
            activities={options}
            groups={groupOptions.groups.map((g) => ({ id: g.id, name: g.name, setName: g.setName }))}
            groupSets={groupOptions.sets}
            initial={
              restriction
                ? {
                    combine: restriction.combine,
                    display: restriction.display,
                    conditions: restriction.conditions.map((c) =>
                      c.kind === "from_date" || c.kind === "until_date"
                        ? { kind: c.kind, at: c.at.toISOString() }
                        : c.kind === "completion"
                          ? { kind: c.kind, itemId: c.itemId }
                          : c.kind === "group"
                            ? { kind: c.kind, groupId: c.groupId }
                            : c.kind === "group_set"
                              ? { kind: c.kind, groupSetId: c.groupSetId }
                              : { kind: c.kind, itemId: c.itemId, minPercent: c.minPercent },
                    ),
                  }
                : null
            }
          />
        </Card>
      </div>
    </>
  );
}
