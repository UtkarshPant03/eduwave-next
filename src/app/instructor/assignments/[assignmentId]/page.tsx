import Link from "next/link";
import { CheckCircle2, ChevronDown, Clock, Download, FileText, Inbox, Pencil, Users } from "lucide-react";
import { addFeedbackFiles, gradeSubmission, removeFeedbackFile } from "@/app/actions/instructor";
import { ActionForm } from "@/components/action-form";
import { FileLinks, VersionHistory } from "@/components/course/submission-files";
import { Markdown } from "@/components/markdown";
import { Avatar, Badge, buttonClass, Card, Field, Input, PageHeader, StatTile, Textarea } from "@/components/ui";
import { requireInstructor } from "@/lib/auth/dal";
import { getAssignmentForInstructor } from "@/lib/data/assessments";
import { groupChoices, groupGradingView, groupMemberIds } from "@/lib/data/groups";
import { GroupFilter } from "@/components/course/group-filter";
import { GroupGrading } from "@/components/course/group-grading";
import { formatDateTime, formatPercent } from "@/lib/format";
import { ACCEPT_ATTR } from "@/lib/uploads";
import { routeIds } from "@/lib/route-ids";

export default async function GradeAssignmentPage({ params, searchParams }: PageProps<"/instructor/assignments/[assignmentId]">) {
  const { assignmentId } = routeIds(await params);
  const user = await requireInstructor();
  const { course, assignment, rows: allRows } = await getAssignmentForInstructor(user, assignmentId);
  // Filter by group (4.8): ?group=<id> (a group of this course).
  const groupParam = (await searchParams).group;
  const groupFilter = typeof groupParam === "string" && /^[0-9a-f-]{36}$/i.test(groupParam) ? groupParam : null;
  const [choices, filterMembers, groupView] = await Promise.all([
    groupChoices(course.id),
    groupFilter ? groupMemberIds(course.id, groupFilter) : null,
    assignment.groupSetId ? groupGradingView({ id: assignment.id, courseId: course.id, groupSetId: assignment.groupSetId }) : null,
  ]);
  // A group assignment filters by its own set's groups; an individual one by any group of the course.
  const filterGroups = assignment.groupSetId ? choices.groups.filter((g) => g.setId === assignment.groupSetId) : choices.groups;
  const activeFilter = filterMembers && filterGroups.some((g) => g.id === groupFilter) ? groupFilter : null;
  const rows = activeFilter && filterMembers ? allRows.filter((r) => filterMembers.has(r.studentId)) : allRows;
  const groupsShown = groupView ? groupView.groups.filter((g) => !activeFilter || g.id === activeFilter) : [];
  const setName = assignment.groupSetId ? choices.sets.find((s) => s.id === assignment.groupSetId)?.name : null;

  const submitted = rows.filter((r) => r.submissionId);
  const graded = submitted.filter((r) => r.grade != null);
  // Open only the first ungraded submission: the instructor lands where grading should continue.
  const nextToGrade = rows.find((r) => r.submissionId && r.grade == null)?.studentId;
  const nextGroup = groupsShown.find((g) => g.submission && g.submission.grade == null)?.id;
  const avg = graded.length ? (graded.reduce((s, r) => s + (r.grade ?? 0), 0) / graded.length / assignment.maxPoints) * 100 : null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: assignment.title }]}
        eyebrow="Assignment"
        title={assignment.title}
        subtitle={`Due ${formatDateTime(assignment.dueAt)} · ${assignment.maxPoints} points · late window ${assignment.lateDays} day(s) · up to ${assignment.maxFiles} file(s) per submission${setName ? ` · group submission (${setName})` : ""}`}
        action={
          <div className="flex flex-wrap gap-2">
            {submitted.length > 0 && (
              <a href={`/instructor/assignments/${assignment.id}/download`} download className={buttonClass("secondary")}>
                <Download className="size-4" /> Download all (ZIP)
              </a>
            )}
            <Link href={`/instructor/assignments/${assignment.id}/edit`} className={buttonClass("secondary")}><Pencil className="size-4" /> Edit</Link>
          </div>
        }
      />

      <div className="stagger mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Submitted" value={`${submitted.length} / ${rows.length}`} icon={<Users />} />
        <StatTile label="To grade" value={submitted.length - graded.length} icon={<Inbox />} tone={submitted.length - graded.length ? "warning" : "neutral"} />
        <StatTile label="Graded" value={graded.length} icon={<CheckCircle2 />} tone="success" />
        <StatTile label="Average" value={formatPercent(avg)} icon={<Clock />} tone="neutral" />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_24rem] [&>*]:min-w-0">
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-muted">{groupView ? "Group submissions" : "Submissions"}</h2>
          <GroupFilter
            groups={filterGroups}
            current={activeFilter}
            href={(id) => (id ? `/instructor/assignments/${assignment.id}?group=${id}` : `/instructor/assignments/${assignment.id}`)}
            label="Filter submissions by group"
          />
          {groupView && (
            <>
              <GroupGrading groups={groupsShown} maxPoints={assignment.maxPoints} dueAt={assignment.dueAt} openGroupId={nextGroup} />
              {!activeFilter && groupView.ungrouped.length > 0 && (
                <p className="rounded-xl border border-border bg-surface-2 p-3 text-sm text-muted">
                  Not in any group of {setName ?? "this set"} (can&apos;t submit): {groupView.ungrouped.map((s) => s.name).join(", ")}.{" "}
                  <Link href={`/instructor/courses/${course.id}/groups`} className="text-accent hover:underline">Manage groups</Link>
                </p>
              )}
            </>
          )}
          {!groupView && rows.map((r) => {
            const late = r.submittedAt && r.submittedAt > assignment.dueAt;
            return (
              <details key={r.studentId} className="group rounded-2xl border border-border bg-surface shadow-card" open={r.studentId === nextToGrade}>
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                  <Avatar name={r.name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{r.name}</span>
                    <span className="block text-xs text-muted">{r.universityId}{r.submittedAt && ` · submitted ${formatDateTime(r.submittedAt)}`}</span>
                  </span>
                  {late && <Badge tone="warning">Late</Badge>}
                  {!r.submissionId ? <Badge tone="danger">Not submitted</Badge> : r.grade != null ? <Badge tone="success">{r.grade}/{assignment.maxPoints}</Badge> : <Badge tone="accent">To grade</Badge>}
                  <ChevronDown className="size-4 text-muted transition group-open:rotate-180" />
                </summary>
                {r.submissionId && (
                  <div className="grid gap-5 border-t border-border p-4 lg:grid-cols-[1fr_16rem] [&>*]:min-w-0">
                    <div className="space-y-3 text-sm">
                      {r.versions.length > 1 && (
                        <p className="text-xs text-muted">Version {r.versions.at(-1)!.versionNumber} (latest, the one you grade)</p>
                      )}
                      {r.text ? <div className="rounded-xl bg-surface-2/60 p-4"><Markdown text={r.text} /></div> : <p className="text-muted">No text submitted.</p>}
                      <FileLinks files={r.versions.at(-1)?.files ?? []} />
                      <VersionHistory versions={r.versions} dueAt={assignment.dueAt} />
                      <div className="space-y-2 rounded-xl border border-border p-3">
                        <p className="text-xs font-medium text-muted">Files for the student ({r.grade != null ? "visible now" : "visible once graded"})</p>
                        <FileLinks
                          files={r.feedbackFiles}
                          extra={(f) => {
                            const ff = r.feedbackFiles.find((x) => x.id === f.id);
                            return ff ? (
                              <form action={removeFeedbackFile}>
                                <input type="hidden" name="feedbackFileId" value={ff.feedbackFileId} />
                                <button type="submit" className="rounded-md px-1.5 py-1 text-xs text-danger hover:bg-danger/10">
                                  Remove<span className="sr-only"> {f.name}</span>
                                </button>
                              </form>
                            ) : null;
                          }}
                        />
                        <ActionForm action={addFeedbackFiles} submitLabel="Attach files" className="grid gap-2">
                          <input type="hidden" name="submissionId" value={r.submissionId} />
                          <Field label="Add files for the student" hint="Up to 10 per submission · 8 MB in total per upload">
                            <Input name="files" type="file" multiple accept={ACCEPT_ATTR} required />
                          </Field>
                        </ActionForm>
                      </div>
                    </div>
                    <ActionForm action={gradeSubmission} submitLabel={r.grade != null ? "Update grade" : "Save grade"}>
                      <input type="hidden" name="submissionId" value={r.submissionId} />
                      {r.submittedAt && <input type="hidden" name="version" value={r.submittedAt.toISOString()} />}
                      <Field label={`Points (out of ${assignment.maxPoints})`}>
                        <Input name="grade" type="number" min={0} max={assignment.maxPoints} defaultValue={r.grade ?? ""} required />
                      </Field>
                      <Field label="Feedback"><Textarea name="feedback" defaultValue={r.feedback ?? ""} rows={4} maxLength={5000} /></Field>
                    </ActionForm>
                  </div>
                )}
              </details>
            );
          })}
        </section>
        <Card title="Instructions" icon={<FileText />} className="h-fit xl:sticky xl:top-20">
          <Markdown text={assignment.instructions} className="prose-chat text-sm" />
        </Card>
      </div>
    </>
  );
}
