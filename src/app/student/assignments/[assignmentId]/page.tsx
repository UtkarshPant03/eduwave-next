import { AlarmClock, Award, CheckCircle2, FileText, Files, ListChecks, MessageCircleQuestion, MessageSquareQuote, UsersRound } from "lucide-react";
import Link from "next/link";
import { SubmissionForm } from "@/components/client/submission-form";
import { ResultsView, SchemeView } from "@/components/course/marking";
import { FileLinks, VersionHistory } from "@/components/course/submission-files";
import { Markdown } from "@/components/markdown";
import { Badge, buttonClass, Card, IconChip, PageHeader, ProgressRing } from "@/components/ui";
import { RestrictedActivity } from "@/components/course/restricted-activity";
import { requireStudent } from "@/lib/auth/dal";
import { studentActivityGate } from "@/lib/data/activity-gate";
import { getAssignmentForStudent } from "@/lib/data/assessments";
import { studentGroupWork } from "@/lib/data/groups";
import { formatDateTime, formatRelative, requestTime } from "@/lib/format";
import { assignmentWindow } from "@/lib/grading";
import { ACCEPT_ATTR, MAX_REQUEST_UPLOAD_BYTES } from "@/lib/uploads";
import { routeIds } from "@/lib/route-ids";

export default async function StudentAssignmentPage({ params }: PageProps<"/student/assignments/[assignmentId]">) {
  const { assignmentId } = routeIds(await params);
  const user = await requireStudent();
  // Restrict access (4.7): hidden = 404; greyed = title and reason only.
  const gate = await studentActivityGate(user, "assignment", assignmentId);
  if (!gate.access.open) return <RestrictedActivity course={gate.course} title={gate.activity.title} eyebrow="Assignment" reason={gate.access.reason} />;
  const data = await getAssignmentForStudent(user, assignmentId);
  const { course, assignment, submission, feedbackFiles, released, scheme, marking } = data;
  // Group assignment (4.8): the group's submission and versions; the grade is this student's own.
  const work = assignment.groupSetId ? await studentGroupWork(assignment, user.id) : null;
  const versions = work ? work.versions : data.versions;
  const locked = work ? work.groupSubmission?.grade != null : data.locked;
  const latest = versions.at(-1) ?? null;
  const groupSubmitted = Boolean(work?.groupSubmission && versions.length);
  const now = requestTime();
  const win = assignmentWindow(assignment, now);
  const graded = released && submission?.grade != null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/student/courses" }, { label: course.code, href: `/student/courses/${course.id}` }, { label: assignment.title }]}
        eyebrow="Assignment"
        title={assignment.title}
        action={
          // 5.2: a private doubt to the course staff, linked to this assignment.
          <Link href={`/student/courses/${course.id}/doubts/new?item=${assignment.id}`} className={buttonClass("secondary", "sm")}>
            <MessageCircleQuestion className="size-3.5" aria-hidden /> Ask about this
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem] [&>*]:min-w-0">
        <div className="space-y-6">
          <Card title="Instructions" icon={<FileText />}>
            <Markdown text={assignment.instructions} className="prose-chat text-sm" />
          </Card>

          {scheme && (
            <Card
              title={scheme.kind === "rubric" ? "Rubric" : "Marking guide"}
              icon={<ListChecks />}
              description={scheme.kind === "rubric" ? "How your work will be marked: one level is chosen for each criterion." : "How your work will be marked: each criterion is scored up to its maximum."}
            >
              <SchemeView scheme={scheme} maxPoints={assignment.maxPoints} />
            </Card>
          )}

          {!released && submission && (
            <p className="flex items-center gap-2 rounded-xl border border-border bg-surface-2 p-3 text-sm text-muted">
              <MessageSquareQuote className="size-4 shrink-0" aria-hidden /> Not released: grades and feedback for this assignment will appear here when your instructors release them.
            </p>
          )}
          {graded && submission && (
            <Card title="Feedback" icon={<MessageSquareQuote />} className="border-success/40">
              <div className="flex flex-wrap items-center gap-5">
                <ProgressRing value={(submission.grade! / assignment.maxPoints) * 100} size={72} label="Score" />
                <div>
                  <p className="text-2xl font-semibold tabular-nums">{submission.grade} / {assignment.maxPoints}</p>
                  <p className="text-xs text-muted">Graded {submission.gradedAt && formatDateTime(submission.gradedAt)}</p>
                </div>
              </div>
              {marking?.scheme && (
                <div className="mt-4">
                  <ResultsView scheme={marking.scheme} results={marking.results} />
                </div>
              )}
              {submission.feedback && <div className="mt-4 rounded-xl bg-surface-2 p-4 text-sm"><Markdown text={submission.feedback} /></div>}
              {feedbackFiles.length > 0 && (
                <div className="mt-4 space-y-2">
                  <p className="text-xs font-medium text-muted">Files from your grader</p>
                  <FileLinks files={feedbackFiles} />
                </div>
              )}
            </Card>
          )}

          {work && (
            <Card title={work.group ? `Your group: ${work.group.name}` : "Group submission"} icon={<UsersRound />}>
              {work.group ? (
                <>
                  <p className="text-sm text-muted">One submission per group: any member can hand in a new version, and every version records who submitted it.</p>
                  <ul className="mt-3 flex flex-wrap gap-2 text-sm">
                    {work.members.map((m) => (
                      <li key={m.id} className="rounded-full border border-border px-2.5 py-1">{m.name}{m.id === user.id ? " (you)" : ""}</li>
                    ))}
                  </ul>
                  {work.moved && (
                    <p role="note" className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                      You moved to {work.currentGroup ? work.currentGroup.name : "no group"} after {work.group.name} handed this assignment in. Your work and grade for it stay with {work.group.name} and are read-only for you. Contact your course staff if this needs to change.
                    </p>
                  )}
                </>
              ) : (
                <p role="note" className="text-sm">
                  You aren&apos;t in a group for this assignment, so you can&apos;t submit it. Contact your course staff to be added to a group.
                </p>
              )}
            </Card>
          )}

          <Card title={work ? (groupSubmitted ? "Your group's submission" : "Submit for your group") : submission ? "Your submission" : "Submit your work"}>
            {(work ? groupSubmitted && latest : submission) && (
              <div className="mb-4 space-y-3 rounded-xl border border-border p-4 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="size-4 text-success" /> Submitted {formatDateTime(latest?.submittedAt ?? submission!.submittedAt)}
                  {work && latest && "submittedBy" in latest && latest.submittedBy ? ` by ${latest.submittedBy}` : ""}
                  {(latest?.submittedAt ?? submission!.submittedAt) > assignment.dueAt && <Badge tone="warning">Late</Badge>}
                  {latest && versions.length > 1 && <Badge tone="accent">Version {latest.versionNumber}</Badge>}
                </p>
                {latest?.text && <div className="rounded-lg bg-surface-2/60 p-3"><Markdown text={latest.text} /></div>}
                {latest && <FileLinks files={latest.files} />}
                <VersionHistory versions={versions} dueAt={assignment.dueAt} />
              </div>
            )}
            {graded ? (
              <p className="text-sm text-muted">This submission has been graded and is now final.</p>
            ) : locked ? (
              <p className="text-sm text-muted">Your instructors have started marking this submission, so it can no longer be changed. Grades are not released yet.</p>
            ) : work && !work.canSubmit ? (
              <p className="text-sm text-muted">{work.moved ? "Your previous group's submission is read-only for you." : "Join a group (ask your course staff) to submit."}</p>
            ) : win.open ? (
              <SubmissionForm
                assignmentId={assignment.id}
                defaultText={latest?.text ?? ""}
                currentFiles={(latest?.files ?? []).map((f) => ({ id: f.id, name: f.name, size: f.size }))}
                maxFiles={assignment.maxFiles}
                maxBytes={MAX_REQUEST_UPLOAD_BYTES}
                accept={ACCEPT_ATTR}
                resubmit={work ? groupSubmitted : Boolean(submission)}
                group={work?.group?.name}
              />
            ) : (
              <p className="text-sm text-muted">Submissions closed on {formatDateTime(win.closesAt)}.</p>
            )}
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-20 xl:h-fit">
          <Card>
            <ul className="space-y-4 text-sm">
              <li className="flex items-center gap-3">
                <IconChip tone={win.late ? "danger" : "accent"}><AlarmClock /></IconChip>
                <span>
                  <span className="block text-xs text-muted">{assignment.extended ? "Due (your extension)" : "Due"}</span>
                  {formatDateTime(assignment.dueAt)} <span className="text-muted">({formatRelative(assignment.dueAt, now)})</span>
                </span>
              </li>
              <li className="flex items-center gap-3">
                <IconChip tone="success"><Award /></IconChip>
                <span><span className="block text-xs text-muted">Points</span>{assignment.maxPoints}</span>
              </li>
              <li className="flex items-center gap-3">
                <IconChip tone="neutral"><Files /></IconChip>
                <span><span className="block text-xs text-muted">Files per submission</span>Up to {assignment.maxFiles} · 8 MB in total per upload</span>
              </li>
              {assignment.lateDays > 0 && (
                <li className="rounded-xl bg-surface-2 p-3 text-xs text-muted">
                  Late submissions accepted until {formatDateTime(win.closesAt)} and marked late.
                </li>
              )}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
