import { CalendarClock, ClipboardList, History, Hourglass, NotebookPen } from "lucide-react";
import { removeAssignmentExtension, removeQuizOverride, saveAssignmentExtension, saveQuizOverride } from "@/app/actions/overrides";
import { ActionForm } from "@/components/action-form";
import { IsoDateTimeInput } from "@/components/client/content-forms";
import { Badge, Card, Empty, Field, Input, PageHeader, Select, Table } from "@/components/ui";
import { db } from "@/db";
import { courseForInstructor } from "@/lib/access";
import { requireInstructor } from "@/lib/auth/dal";
import { courseAccommodations } from "@/lib/data/accommodations";
import { courseStudents, groupChoices } from "@/lib/data/groups";
import { courseOverrideHistory, courseOverridesList } from "@/lib/data/overrides";
import { formatDateTime } from "@/lib/format";
import { describeExtension, describeQuizOverride, formatMultiplier } from "@/lib/overrides";
import { routeIds } from "@/lib/route-ids";

/**
 * Quiz overrides and assignment extensions (4.10), per student or per group. Needs
 * `course.manage`: teaching assistants can't grant them (they change course settings).
 */
export default async function OverridesPage({ params }: PageProps<"/instructor/courses/[courseId]/overrides">) {
  const { courseId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "course.manage");
  const [quizzes, assignments, students, groups, active, history, extra] = await Promise.all([
    db.query.quizzes.findMany({ where: (q, { eq }) => eq(q.courseId, course.id), columns: { id: true, title: true, deadline: true }, orderBy: (q, { asc }) => asc(q.deadline) }),
    db.query.assignments.findMany({ where: (a, { eq }) => eq(a.courseId, course.id), columns: { id: true, title: true, dueAt: true }, orderBy: (a, { asc }) => asc(a.dueAt) }),
    courseStudents(course.id),
    groupChoices(course.id),
    courseOverridesList(course.id),
    courseOverrideHistory(course.id),
    // 7a: course.manage (this page) sees the multiplier and the staff note, never the reason.
    courseAccommodations(course.id, { withNote: true }),
  ]);
  const targetOptions = (
    <>
      <optgroup label="Students">
        {students.map((s) => <option key={s.id} value={`user:${s.id}`}>{s.name}{s.universityId ? ` (${s.universityId})` : ""}</option>)}
      </optgroup>
      {groups.groups.length > 0 && (
        <optgroup label="Groups">
          {groups.groups.map((g) => <option key={g.id} value={`group:${g.id}`}>{g.setName}: {g.name}</option>)}
        </optgroup>
      )}
    </>
  );
  const who = (r: { studentName: string | null; universityId: string | null; groupName: string | null }) =>
    r.studentName ? `${r.studentName}${r.universityId ? ` (${r.universityId})` : ""}` : `Group: ${r.groupName ?? "?"}`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Overrides and extensions" }]}
        title="Overrides and extensions"
        subtitle="Different dates, time limits or attempts for one student or one group. A student's own override wins; otherwise the most generous of their groups' applies. Students see only their own. Every change needs a reason and is kept in the history below."
      />
      <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
        <Card title="Quiz override" icon={<ClipboardList />} description="Leave a field empty to keep the quiz's own value. The timer, the calendar, the dashboard and the database's attempt rules all use these values.">
          {quizzes.length === 0 || students.length === 0 ? (
            <Empty>{quizzes.length === 0 ? "No quizzes in this course yet." : "No students enrolled yet."}</Empty>
          ) : (
            <ActionForm action={saveQuizOverride} submitLabel="Save quiz override">
              <Field label="Quiz">
                <Select name="quizId" required>
                  {quizzes.map((q) => <option key={q.id} value={q.id}>{q.title} (due {formatDateTime(q.deadline)})</option>)}
                </Select>
              </Field>
              <Field label="For"><Select name="target" required>{targetOptions}</Select></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Opens (optional)"><IsoDateTimeInput name="opensAt" /></Field>
                <Field label="Deadline (optional)"><IsoDateTimeInput name="deadline" /></Field>
                <Field label="Time limit in minutes (optional)"><Input name="timeLimitMinutes" type="number" min={1} max={1440} step={1} /></Field>
                <Field label="Attempts allowed (optional)"><Input name="maxAttempts" type="number" min={1} max={10} step={1} /></Field>
              </div>
              <Field label="Reason" hint="Kept in the history (e.g. medical certificate, accessibility arrangement)."><Input name="reason" required maxLength={1000} /></Field>
            </ActionForm>
          )}
        </Card>

        <Card title="Assignment extension" icon={<NotebookPen />} description="A later due date and/or a different late window. An extension never moves a due date earlier.">
          {assignments.length === 0 || students.length === 0 ? (
            <Empty>{assignments.length === 0 ? "No assignments in this course yet." : "No students enrolled yet."}</Empty>
          ) : (
            <ActionForm action={saveAssignmentExtension} submitLabel="Save extension">
              <Field label="Assignment">
                <Select name="assignmentId" required>
                  {assignments.map((a) => <option key={a.id} value={a.id}>{a.title} (due {formatDateTime(a.dueAt)})</option>)}
                </Select>
              </Field>
              <Field label="For"><Select name="target" required>{targetOptions}</Select></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="New due date (optional)"><IsoDateTimeInput name="dueAt" /></Field>
                <Field label="Late window in days (optional)"><Input name="lateDays" type="number" min={0} max={60} step={1} /></Field>
              </div>
              <Field label="Reason" hint="Kept in the history."><Input name="reason" required maxLength={1000} /></Field>
            </ActionForm>
          )}
        </Card>
      </div>

      <Card
        title="University extra time"
        icon={<Hourglass />}
        className="mt-6"
        description="Set per student by university administrators; it applies to every timed quiz in every course. How it combines with this page: a course override of the time limit replaces the quiz's limit, then the multiplier applies to it (rounded up to whole minutes). It never moves an opening or a deadline: to give time past the deadline, add a course override of the deadline. Students only see that extra time applies."
      >
        {extra.length === 0 ? (
          <Empty icon={<Hourglass />}>No student in this course has university extra time.</Empty>
        ) : (
          <Table head={["Student", "Extra time", "Note for staff"]}>
            {extra.map((a) => (
              <tr key={a.userId}>
                <td className="px-2 py-2">{a.name}{a.universityId ? ` (${a.universityId})` : ""}</td>
                <td className="px-2 py-2"><Badge tone="accent">Extra time {formatMultiplier(a.timeMultiplier)}</Badge></td>
                <td className="px-2 py-2 text-xs">{a.note ?? "–"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Active overrides and extensions" icon={<CalendarClock />} className="mt-6">
        {active.quiz.length + active.assignment.length === 0 ? (
          <Empty icon={<CalendarClock />}>None yet. Everyone has the dates and limits set on each quiz and assignment.</Empty>
        ) : (
          <Table head={["Item", "For", "Values", "Reason", "Remove (with a reason)"]}>
            {active.quiz.map((r) => (
              <tr key={r.id}>
                <td className="px-2 py-2"><span className="font-medium">{r.itemTitle}</span><span className="block text-xs text-muted">Quiz</span></td>
                <td className="px-2 py-2">{who(r)}</td>
                <td className="px-2 py-2 text-xs">{describeQuizOverride(r, formatDateTime)}<span className="block text-muted">by {r.setBy}, {formatDateTime(r.updatedAt)}</span></td>
                <td className="px-2 py-2 text-xs">{r.reason}</td>
                <td className="px-2 py-2">
                  <ActionForm action={removeQuizOverride} submitLabel="Remove" className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <Input name="reason" required maxLength={1000} aria-label={`Reason for removing the override of ${r.itemTitle} for ${who(r)}`} placeholder="Reason" className="w-40" />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {active.assignment.map((r) => (
              <tr key={r.id}>
                <td className="px-2 py-2"><span className="font-medium">{r.itemTitle}</span><span className="block text-xs text-muted">Assignment</span></td>
                <td className="px-2 py-2">{who(r)}</td>
                <td className="px-2 py-2 text-xs">{describeExtension(r, formatDateTime)}<span className="block text-muted">by {r.setBy}, {formatDateTime(r.updatedAt)}</span></td>
                <td className="px-2 py-2 text-xs">{r.reason}</td>
                <td className="px-2 py-2">
                  <ActionForm action={removeAssignmentExtension} submitLabel="Remove" className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <Input name="reason" required maxLength={1000} aria-label={`Reason for removing the extension of ${r.itemTitle} for ${who(r)}`} placeholder="Reason" className="w-40" />
                  </ActionForm>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="History" icon={<History />} description="Every override and extension, as set and as changed (newest first). Kept by the database; it can't be edited." className="mt-6">
        {history.length === 0 ? (
          <Empty icon={<History />}>No changes yet.</Empty>
        ) : (
          <Table head={["When", "Item", "For", "Before", "After", "Reason", "By"]}>
            {history.map((h) => (
              <tr key={h.id}>
                <td className="px-2 py-2 text-xs text-muted">{formatDateTime(h.createdAt)}</td>
                <td className="px-2 py-2 text-xs">{h.quizTitle ?? h.assignmentTitle ?? "(deleted)"}</td>
                <td className="px-2 py-2 text-xs">{who(h)}</td>
                <td className="px-2 py-2 text-xs">{h.oldQuiz ? describeQuizOverride(h.oldQuiz, formatDateTime) : h.oldExtension ? describeExtension(h.oldExtension, formatDateTime) : "–"}</td>
                <td className="px-2 py-2 text-xs">{h.newQuiz ? describeQuizOverride(h.newQuiz, formatDateTime) : h.newExtension ? describeExtension(h.newExtension, formatDateTime) : "–"}</td>
                <td className="px-2 py-2 text-xs">{h.reason}</td>
                <td className="px-2 py-2 text-xs">{h.changedBy}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
