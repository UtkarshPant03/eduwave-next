import Link from "next/link";
import { CheckCircle2, ChevronDown, ClipboardCheck, Clock, Download, FileText, Inbox, ListChecks, Pencil, Users } from "lucide-react";
import { addFeedbackFiles, gradeSubmission, removeFeedbackFile } from "@/app/actions/instructor";
import { markSubmission, releaseReadySubmissions, setMarkingState } from "@/app/actions/marking";
import { ActionForm } from "@/components/action-form";
import { FeedbackFilesField } from "@/components/client/feedback-files-field";
import { MarkingFields, ResultsView, ScaleNote, SchemeView, StateBadge, StateHistory } from "@/components/course/marking";
import { FileLinks, VersionHistory } from "@/components/course/submission-files";
import { Markdown } from "@/components/markdown";
import { Avatar, Badge, buttonClass, Card, Field, Input, PageHeader, Select, StatTile, Textarea } from "@/components/ui";
import { courseStaffRole } from "@/lib/access";
import { staffCan } from "@/lib/auth/capabilities";
import { requireInstructor } from "@/lib/auth/dal";
import { allowedMoves, MARKING_STATE_LABEL, MARKING_STATES } from "@/lib/marking";
import { getAssignmentForInstructor } from "@/lib/data/assessments";
import { groupChoices, groupGradingView, groupMemberIds } from "@/lib/data/groups";
import { GroupFilter } from "@/components/course/group-filter";
import { GroupGrading } from "@/components/course/group-grading";
import { formatDateTime, formatPercent } from "@/lib/format";
import { ACCEPT_ATTR, MAX_FEEDBACK_FILES, MAX_REQUEST_UPLOAD_BYTES } from "@/lib/uploads";
import { routeIds } from "@/lib/route-ids";

export default async function GradeAssignmentPage({ params, searchParams }: PageProps<"/instructor/assignments/[assignmentId]">) {
  const { assignmentId } = routeIds(await params);
  const user = await requireInstructor();
  const { course, assignment, scheme, rows: allRows } = await getAssignmentForInstructor(user, assignmentId);
  // Setting up marking and releasing need course.manage (TAs grade and move states only).
  const canManage = user.role === "admin" || staffCan(await courseStaffRole(user.id, course.id), "course.manage");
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
  // 4.9 workflow: how many submissions are in each state (of everyone, not just the filtered group).
  const stateCounts = MARKING_STATES.map((s) => ({ state: s, n: allRows.filter((r) => r.submissionId && r.markingState === s).length }));
  const ready = stateCounts.find((c) => c.state === "ready_for_release")?.n ?? 0;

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
            {canManage && !assignment.groupSetId && (
              <Link href={`/instructor/assignments/${assignment.id}/marking`} className={buttonClass("secondary")}><ListChecks className="size-4" /> Rubric and workflow</Link>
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

      {assignment.markingWorkflow && (
        <Card title="Marking workflow" icon={<ClipboardCheck />} className="mb-6" description="Students see a grade, its rubric or guide results and feedback only once their submission is released (and the assignment's grades are released in the gradebook setup).">
          <ul className="mb-3 flex flex-wrap gap-2 text-sm">
            {stateCounts.map((c) => (
              <li key={c.state} className="flex items-center gap-1.5"><StateBadge state={c.state} /> <span className="tabular-nums">{c.n}</span></li>
            ))}
          </ul>
          {canManage ? (
            <ActionForm action={releaseReadySubmissions} submitLabel={`Release ${ready} ready submission${ready === 1 ? "" : "s"}`} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="assignmentId" value={assignment.id} />
              <p className="text-sm text-muted">Releases every submission that is ready for release and notifies those students.</p>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">Graders move submissions up to &quot;Ready for release&quot;; an instructor releases them.</p>
          )}
        </Card>
      )}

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
                  {assignment.markingWorkflow && r.submissionId && r.markingState && <StateBadge state={r.markingState} />}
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
                        <p className="text-xs font-medium text-muted">
                          Files for the student (
                          {!assignment.gradesReleased
                            ? "visible once graded and the assignment's grades are released"
                            : assignment.markingWorkflow
                              ? r.grade != null && r.markingState === "released" ? "visible now" : "visible once graded and released"
                              : r.grade != null ? "visible now" : "visible once graded"}
                          )
                        </p>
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
                          <FeedbackFilesField accept={ACCEPT_ATTR} maxBytes={MAX_REQUEST_UPLOAD_BYTES} maxFiles={MAX_FEEDBACK_FILES} remaining={MAX_FEEDBACK_FILES - r.feedbackFiles.length} />
                        </ActionForm>
                      </div>
                    </div>
                    <div className="space-y-4">
                      {r.markedWith && r.results && r.markedWith.id !== scheme?.id && (
                        <div className="space-y-2 rounded-xl border border-border p-3">
                          <p className="text-xs font-medium text-muted">Marked with an earlier version{scheme ? ` (marking again uses version ${scheme.version})` : ""}</p>
                          <ResultsView scheme={r.markedWith} results={r.results} />
                        </div>
                      )}
                      {scheme ? (
                        <ActionForm action={markSubmission} submitLabel={r.grade != null ? "Update marks" : "Save marks"}>
                          <input type="hidden" name="submissionId" value={r.submissionId} />
                          {r.submittedAt && <input type="hidden" name="version" value={r.submittedAt.toISOString()} />}
                          <MarkingFields scheme={scheme} results={r.markedWith?.id === scheme.id ? r.results : null} idPrefix={r.submissionId} />
                          <ScaleNote scheme={scheme} maxPoints={assignment.maxPoints} />
                          <Field label="Overall feedback"><Textarea name="feedback" defaultValue={r.feedback ?? ""} rows={3} maxLength={5000} /></Field>
                        </ActionForm>
                      ) : (
                        <ActionForm action={gradeSubmission} submitLabel={r.grade != null ? "Update grade" : "Save grade"}>
                          <input type="hidden" name="submissionId" value={r.submissionId} />
                          {r.submittedAt && <input type="hidden" name="version" value={r.submittedAt.toISOString()} />}
                          <Field label={`Points (out of ${assignment.maxPoints})`}>
                            <Input name="grade" type="number" min={0} max={assignment.maxPoints} defaultValue={r.grade ?? ""} required />
                          </Field>
                          <Field label="Feedback"><Textarea name="feedback" defaultValue={r.feedback ?? ""} rows={4} maxLength={5000} /></Field>
                        </ActionForm>
                      )}
                      {assignment.markingWorkflow && r.markingState && (
                        <div className="space-y-2 rounded-xl border border-border p-3">
                          <p className="flex items-center gap-2 text-xs font-medium text-muted">Marking workflow: <StateBadge state={r.markingState} /></p>
                          {(() => {
                            const moves = allowedMoves(r.markingState, { graded: r.grade != null, canRelease: canManage });
                            return moves.length > 0 ? (
                              <ActionForm action={setMarkingState} submitLabel="Move" className="flex flex-wrap items-end gap-2">
                                <input type="hidden" name="submissionId" value={r.submissionId} />
                                <Field label={`Move ${r.name}'s submission to`}>
                                  <Select name="state" defaultValue={moves.find((m) => m !== "released") ?? moves[0]} className="w-48">
                                    {moves.map((m) => <option key={m} value={m}>{MARKING_STATE_LABEL[m]}</option>)}
                                  </Select>
                                </Field>
                              </ActionForm>
                            ) : null;
                          })()}
                          <StateHistory events={r.history} />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </details>
            );
          })}
        </section>
        <div className="h-fit space-y-6 xl:sticky xl:top-20">
          <Card title="Instructions" icon={<FileText />}>
            <Markdown text={assignment.instructions} className="prose-chat text-sm" />
          </Card>
          {scheme && (
            <Card title={`${scheme.kind === "rubric" ? "Rubric" : "Marking guide"} (version ${scheme.version})`} icon={<ListChecks />}>
              <SchemeView scheme={scheme} maxPoints={assignment.maxPoints} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
