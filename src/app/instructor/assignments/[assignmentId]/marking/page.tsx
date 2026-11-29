import type { Metadata } from "next";
import { ClipboardCheck, History, ListChecks } from "lucide-react";
import { removeMarkingScheme, setMarkingWorkflow } from "@/app/actions/marking";
import { ActionForm } from "@/components/action-form";
import { SchemeEditor } from "@/components/client/scheme-editor";
import { SchemeView } from "@/components/course/marking";
import { Badge, Card, Empty, PageHeader, Table } from "@/components/ui";
import { requireInstructor } from "@/lib/auth/dal";
import { markingSetup } from "@/lib/data/marking";
import { formatDateTime } from "@/lib/format";
import { ROUNDING_RULE } from "@/lib/marking";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Rubric and marking workflow" };

export default async function MarkingSetupPage({ params }: PageProps<"/instructor/assignments/[assignmentId]/marking">) {
  const { assignmentId } = routeIds(await params);
  const user = await requireInstructor();
  const { course, assignment, scheme, currentUsedBy, versions, submitted, gradedUnreleased } = await markingSetup(user, assignmentId);
  const group = Boolean(assignment.groupSetId);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "My courses", href: "/instructor/courses" },
          { label: course.code, href: `/instructor/courses/${course.id}` },
          { label: assignment.title, href: `/instructor/assignments/${assignment.id}` },
          { label: "Rubric and workflow" },
        ]}
        title="Rubric and marking workflow"
        subtitle={`${assignment.title} · out of ${assignment.maxPoints} points · ${submitted} submission${submitted === 1 ? "" : "s"}`}
      />
      {group ? (
        <Empty icon={<ListChecks />}>
          This is a group assignment. Rubrics, marking guides and the marking workflow are available for individual assignments in this version.
        </Empty>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_24rem] [&>*]:min-w-0">
          <Card
            title="Rubric or marking guide"
            icon={<ListChecks />}
            description={`Optional. Without one, graders enter points as before. The grade is the sum of the criteria; if that total differs from ${assignment.maxPoints}, it is scaled and ${ROUNDING_RULE}. Students see the rubric or guide on the assignment page before they submit.`}
          >
            <SchemeEditor
              assignmentId={assignment.id}
              maxPoints={assignment.maxPoints}
              usedBy={currentUsedBy}
              initial={scheme ? { kind: scheme.kind, criteria: scheme.criteria.map((c) => ({ title: c.title, description: c.description, maxScore: c.maxScore, levels: c.levels.map((l) => ({ description: l.description, points: l.points })) })) } : null}
            />
            {scheme && (
              <div className="mt-6 border-t border-border pt-4">
                <ActionForm action={removeMarkingScheme} submitLabel={scheme.kind === "rubric" ? "Remove rubric" : "Remove marking guide"} className="grid gap-2">
                  <input type="hidden" name="assignmentId" value={assignment.id} />
                  <p className="text-sm text-muted">
                    Removing it keeps every grade and the results of submissions already marked with it; new marking uses points only.
                  </p>
                </ActionForm>
              </div>
            )}
          </Card>

          <div className="space-y-6">
            <Card
              title="Marking workflow"
              icon={<ClipboardCheck />}
              description="Optional. Each submission moves from Not marked to In marking, In review, Ready for release and Released. Graders (teaching assistants included) move submissions up to Ready for release; releasing needs an instructor. Students see a grade, its results and feedback only once their submission is released, and only if this assignment's grades are released in the gradebook setup too."
            >
              <ActionForm action={setMarkingWorkflow} submitLabel="Save workflow setting" className="grid gap-3">
                <input type="hidden" name="assignmentId" value={assignment.id} />
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="enabled" defaultChecked={assignment.markingWorkflow} className="mt-1" />
                  <span>Use the marking workflow for this assignment</span>
                </label>
                {!assignment.markingWorkflow && submitted > 0 && (
                  <p className="text-xs text-muted">Grades students can already see stay visible: those submissions are recorded as released when you switch it on.</p>
                )}
                {assignment.markingWorkflow && gradedUnreleased > 0 && (
                  <p className="text-xs text-muted">
                    {gradedUnreleased} graded submission{gradedUnreleased === 1 ? " is" : "s are"} not released, so the workflow can&apos;t be switched off until {gradedUnreleased === 1 ? "it is" : "they are"} released.
                  </p>
                )}
              </ActionForm>
            </Card>

            {scheme && (
              <Card title={`Preview (version ${scheme.version})`} icon={<ListChecks />} description="What students see before they submit.">
                <SchemeView scheme={scheme} maxPoints={assignment.maxPoints} />
              </Card>
            )}

            {versions.length > 0 && (
              <Card title="Versions" icon={<History />} description="A version that has been used to mark work is kept unchanged, so every grade keeps the version it was marked with.">
                <Table head={["Version", "Type", "Marked", "Status"]}>
                  {versions.map((v) => (
                    <tr key={v.id}>
                      <td className="py-2 tabular-nums">{v.version}<span className="block text-xs text-muted">{v.author}, {formatDateTime(v.createdAt)}</span></td>
                      <td className="py-2">{v.kind === "rubric" ? "Rubric" : "Marking guide"}</td>
                      <td className="py-2 tabular-nums">{v.usedBy}</td>
                      <td className="py-2">{v.retiredAt ? <Badge>Replaced {formatDateTime(v.retiredAt)}</Badge> : <Badge tone="success">Current</Badge>}</td>
                    </tr>
                  ))}
                </Table>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}
