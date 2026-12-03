import { CheckCircle2, Clock, FileText, Lock, MessageSquareQuote } from "lucide-react";
import { ClampedProse } from "@/components/client/clamped-prose";
import { SubmissionForm } from "@/components/client/submission-form";
import { FileLinks, VersionHistory } from "@/components/course/submission-files";
import { Markdown } from "@/components/markdown";
import { Badge, Card, CourseChip, cx, PageHeader } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";
import { getAssignmentForStudent } from "@/lib/data/assessments";
import { studentCourseColors } from "@/lib/data/courses";
import { formatDateTime, formatRelative, requestTime } from "@/lib/format";
import { assignmentWindow } from "@/lib/grading";
import { ACCEPT_ATTR, MAX_REQUEST_UPLOAD_BYTES } from "@/lib/uploads";
import { routeIds } from "@/lib/route-ids";

/** A just-made submission plays the highlighter sweep once; later visits show its end state. */
const FRESH_MS = 90_000;

/**
 * A student's assignment (DESIGN_PLAN.md §5.4): the status strip first at every width (due,
 * points, late window, files allowed, status), then the grader's feedback once graded, the
 * instructions at reading size, and the submission: a receipt ("Submitted", version, time,
 * files, until when it can be replaced) above the form that replaces it.
 */
export default async function StudentAssignmentPage({ params }: PageProps<"/student/assignments/[assignmentId]">) {
  const { assignmentId } = routeIds(await params);
  const user = await requireStudent();
  const [{ course, assignment, submission, versions, feedbackFiles, released, locked }, colors] = await Promise.all([
    getAssignmentForStudent(user, assignmentId),
    studentCourseColors(user.id),
  ]);
  const color = colors.get(course.id) ?? course.color;
  const latest = versions.at(-1) ?? null;
  const now = requestTime();
  const win = assignmentWindow(assignment, now);
  const graded = released && submission?.grade != null;

  // One status, in words, with its icon (shape rule: a pill with an icon and a border).
  const status = graded ? (
    <Badge tone="success">Graded {submission.grade} / {assignment.maxPoints}</Badge>
  ) : submission ? (
    <Badge tone="success">Submitted{latest ? ` v${latest.versionNumber}` : ""}</Badge>
  ) : win.open && win.late ? (
    <Badge tone="warning">Late window open</Badge>
  ) : win.open ? (
    <Badge icon={<Clock aria-hidden />}>Not started</Badge>
  ) : (
    <Badge icon={<Lock aria-hidden />}>Closed</Badge>
  );
  const fact = (label: string, value: React.ReactNode, wide?: boolean) => (
    <div className={cx("min-w-0", wide && "col-span-2 sm:col-span-1")}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
  const fresh = submission ? now - submission.submittedAt.getTime() < FRESH_MS : false;
  const longInstructions = assignment.instructions.length > 900 || assignment.instructions.split("\n").length > 14;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/student/courses" }, { label: course.code, href: `/student/courses/${course.id}` }, { label: assignment.title }]}
        eyebrow={
          <span className="inline-flex flex-wrap items-center gap-2">
            <CourseChip code={course.code} color={color} /> Assignment
          </span>
        }
        title={assignment.title}
      />
      <div className="max-w-3xl space-y-6">
        {/* Status strip: before the instructions on every width (P12). */}
        <section aria-label="Assignment details" className="rounded-card border border-border-strong bg-surface p-4 shadow-e1 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Status</h2>
            {status}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {fact("Due", <>{formatDateTime(assignment.dueAt)} <span className="block font-normal text-muted">{formatRelative(assignment.dueAt, now)}</span></>, true)}
            {fact("Points", assignment.maxPoints)}
            {fact("Late window", assignment.lateDays > 0 ? <>Until {formatDateTime(win.closesAt)} <span className="block font-normal text-muted">marked late</span></> : "None")}
            {fact("Files per submission", `Up to ${assignment.maxFiles} · 8 MB in total per upload`, true)}
          </dl>
        </section>

        {!released && submission && (
          <p className="flex items-start gap-2 rounded-card border border-border bg-surface-2 p-3 text-sm text-muted">
            <MessageSquareQuote className="mt-0.5 size-4 shrink-0" aria-hidden /> Not released: grades and feedback for this assignment will appear here when your instructors release them.
          </p>
        )}

        {graded && (
          <Card title="Feedback" icon={<MessageSquareQuote />} emphasis>
            <p className="text-h2 font-bold tabular-nums">{submission.grade} / {assignment.maxPoints}</p>
            <p className="mt-1 text-xs text-muted">Graded {submission.gradedAt && formatDateTime(submission.gradedAt)}</p>
            {submission.feedback && <div className="mt-4 rounded-control bg-surface-2 p-4 text-read"><Markdown text={submission.feedback} /></div>}
            {feedbackFiles.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-xs font-medium text-muted">Files from your grader</p>
                <FileLinks files={feedbackFiles} />
              </div>
            )}
          </Card>
        )}

        <Card title="Instructions" icon={<FileText />}>
          <ClampedProse long={longInstructions}>
            <Markdown text={assignment.instructions} className="prose-chat max-w-[65ch] text-read" />
          </ClampedProse>
        </Card>

        {submission && (
          // Receipt (§5.4): the "Submitted" word carries the sun highlighter, the one place it
          // appears; the sweep plays once right after submitting.
          <section aria-label="Your submission" className="rounded-card border border-border border-l-4 border-l-success bg-surface p-4 shadow-e1 sm:p-5">
            <h2 className="flex flex-wrap items-baseline gap-x-2 text-h2 font-bold">
              <span className="ew-hl">
                <span aria-hidden className={cx("ew-hl-mark", !fresh && "ew-still")} />
                <CheckCircle2 className="mr-1.5 inline size-5 align-[-0.15em] text-success" aria-hidden />Submitted
              </span>
              {latest && <span className="text-sm font-semibold text-muted">· version {latest.versionNumber}</span>}
            </h2>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              {formatDateTime(submission.submittedAt)}
              {latest && <span className="text-muted">· {latest.files.length === 1 ? "1 file" : `${latest.files.length} files`}</span>}
              {submission.submittedAt > assignment.dueAt && <Badge tone="warning">Late</Badge>}
            </p>
            <p className="mt-1 text-sm text-muted">
              {graded ? "This submission has been graded and is now final." : locked ? "Your instructors have started marking this submission, so it can no longer be changed. Grades are not released yet." : win.open ? `You can replace it until ${formatDateTime(win.closesAt)}.` : `Submissions closed on ${formatDateTime(win.closesAt)}.`}
            </p>
            {(latest?.text || (latest?.files.length ?? 0) > 0) && (
              <div className="mt-4 space-y-3 border-t border-border pt-4">
                {latest?.text && <div className="rounded-control bg-surface-2 p-3 text-sm"><Markdown text={latest.text} /></div>}
                {latest && <FileLinks files={latest.files} />}
              </div>
            )}
            {versions.length > 1 && <div className="mt-4"><VersionHistory versions={versions} dueAt={assignment.dueAt} /></div>}
          </section>
        )}

        {!graded && !locked && (win.open || !submission) && (
          <Card title={submission ? "Replace your submission" : "Submit your work"}>
            {win.open ? (
              <SubmissionForm
                assignmentId={assignment.id}
                defaultText={latest?.text ?? ""}
                currentFiles={(latest?.files ?? []).map((f) => ({ id: f.id, name: f.name, size: f.size }))}
                maxFiles={assignment.maxFiles}
                maxBytes={MAX_REQUEST_UPLOAD_BYTES}
                accept={ACCEPT_ATTR}
                resubmit={Boolean(submission)}
              />
            ) : (
              <p className="text-sm text-muted">Submissions closed on {formatDateTime(win.closesAt)}.</p>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
