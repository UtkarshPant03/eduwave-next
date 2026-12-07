import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { History, Hourglass } from "lucide-react";
import { removeAccommodation, saveAccommodation } from "@/app/actions/accommodations";
import { ActionForm } from "@/components/action-form";
import { Avatar, Badge, Card, Empty, Field, Input, PageHeader, Table, Textarea } from "@/components/ui";
import { db } from "@/db";
import { canManageAccommodation } from "@/lib/auth/accommodations";
import { requireAdmin } from "@/lib/auth/dal";
import { accommodationHistory, studentAccommodation } from "@/lib/data/accommodations";
import { formatDateTime } from "@/lib/format";
import { formatMultiplier, MAX_TIME_MULTIPLIER, MIN_TIME_MULTIPLIER } from "@/lib/overrides";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Student accommodations" };

/**
 * A student's university-wide quiz extra time (4.10, SPEC-7 7a). Administrators only (the
 * `accommodation.manage` capability; the actions check it again on every call). The note
 * is for staff; the reason and the history are only shown here.
 */
export default async function AdminUserPage({ params }: PageProps<"/admin/users/[userId]">) {
  const { userId } = routeIds(await params);
  const admin = await requireAdmin();
  const user = await db.query.users.findFirst({
    where: (u, { eq }) => eq(u.id, userId),
    columns: { id: true, name: true, email: true, role: true, studentId: true, department: true, program: true, active: true },
  });
  if (!user) notFound();
  const isStudent = user.role === "student";
  const canManage = isStudent && (await canManageAccommodation(admin, user.id));
  const [current, history] = canManage ? await Promise.all([studentAccommodation(user.id), accommodationHistory(user.id)]) : [null, []];
  const active = current?.timeMultiplier != null ? current : null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Users", href: "/admin/users" }, { label: user.name }]}
        eyebrow={user.role}
        title={user.name}
        subtitle={[user.email, user.studentId, user.department, user.program].filter(Boolean).join(" · ")}
        action={<Avatar name={user.name} size="lg" />}
      />
      {!isStudent ? (
        <Card title="Accommodations" icon={<Hourglass />}>
          <Empty icon={<Hourglass />}>Quiz extra time applies to student accounts only.</Empty>
        </Card>
      ) : (
        <>
          <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
            <Card
              title="Quiz extra time (university-wide)"
              icon={<Hourglass />}
              description="Multiplies the time limit of every timed quiz this student takes, in every course. Course staff can still set course overrides: a course override of the time limit replaces the quiz's limit, then this multiplier applies to it (rounded up to whole minutes). It never moves an opening or a deadline. The student only sees that extra time applies."
            >
              <p className="mb-4 text-sm">
                {active ? (
                  <>
                    <Badge tone="accent">Extra time {formatMultiplier(active.timeMultiplier!)}</Badge>{" "}
                    <span className="text-muted">set by {active.setBy}, {formatDateTime(active.updatedAt)}</span>
                  </>
                ) : (
                  <span className="text-muted">No extra time: this student has each quiz&apos;s own time limit.</span>
                )}
              </p>
              {active?.note && (
                <p className="mb-4 rounded-xl bg-surface-2 p-3 text-sm"><strong>Note for staff:</strong> {active.note}</p>
              )}
              <ActionForm action={saveAccommodation} submitLabel={active ? "Save extra time" : "Set extra time"}>
                <input type="hidden" name="studentId" value={user.id} />
                <Field label="Time multiplier" hint={`From ${MIN_TIME_MULTIPLIER} to ${MAX_TIME_MULTIPLIER} (for example 1.25 = 25% more time; a 20-minute quiz becomes 25 minutes).`}>
                  <Input name="timeMultiplier" type="number" min={MIN_TIME_MULTIPLIER} max={MAX_TIME_MULTIPLIER} step={0.01} required defaultValue={active?.timeMultiplier ?? ""} />
                </Field>
                <Field label="Note for staff (optional)" hint="Shown to the instructors and coordinators of the student's courses, never to the student or teaching assistants. Don't record a diagnosis here.">
                  <Textarea name="note" maxLength={500} rows={2} defaultValue={active?.note ?? ""} />
                </Field>
                <Field label="Reason" hint="Kept in the history (e.g. disability office letter, reference number). Only administrators see it.">
                  <Input name="reason" required maxLength={1000} />
                </Field>
              </ActionForm>
            </Card>

            <Card title="Remove extra time" icon={<Hourglass />} description="The student gets each quiz's own time limit again, also in an attempt that is in progress. The history keeps the change.">
              {active ? (
                <ActionForm action={removeAccommodation} submitLabel="Remove extra time">
                  <input type="hidden" name="studentId" value={user.id} />
                  <Field label="Reason for removing"><Input name="reason" required maxLength={1000} /></Field>
                </ActionForm>
              ) : (
                <Empty>Nothing to remove.</Empty>
              )}
            </Card>
          </div>

          <Card title="Extra time history" icon={<History />} description="Every change, newest first. Kept by the database; it can't be edited. Changes to the note are marked, but old notes aren't kept." className="mt-6">
            {history.length === 0 ? (
              <Empty icon={<History />}>No changes yet.</Empty>
            ) : (
              <Table head={["When", "Before", "After", "Note", "Reason", "By"]}>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="px-2 py-2 text-xs text-muted">{formatDateTime(h.createdAt)}</td>
                    <td className="px-2 py-2 text-xs">{h.oldTimeMultiplier != null ? formatMultiplier(h.oldTimeMultiplier) : "–"}</td>
                    <td className="px-2 py-2 text-xs">{h.newTimeMultiplier != null ? formatMultiplier(h.newTimeMultiplier) : "None"}</td>
                    <td className="px-2 py-2 text-xs">{h.noteChanged ? "Changed" : "–"}</td>
                    <td className="px-2 py-2 text-xs">{h.reason}</td>
                    <td className="px-2 py-2 text-xs">{h.changedBy}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      )}
    </>
  );
}
