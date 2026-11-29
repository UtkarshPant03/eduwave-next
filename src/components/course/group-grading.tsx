import { ChevronDown, History } from "lucide-react";
import { gradeGroupSubmission, setMemberGrade } from "@/app/actions/groups";
import { ActionForm } from "@/components/action-form";
import { FileLinks, VersionHistory } from "@/components/course/submission-files";
import { Markdown } from "@/components/markdown";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui";
import type { groupGradingView } from "@/lib/data/groups";
import { formatDateTime } from "@/lib/format";

type View = Awaited<ReturnType<typeof groupGradingView>>;
type Group = View["groups"][number];

/**
 * Grading a group assignment (4.8): one card per group with its latest version, the group's
 * grade form, and each member's resulting grade. A member's grade can be set individually
 * with a reason (kept in the grade history), or returned to the group's grade.
 */
export function GroupGrading({ groups, maxPoints, dueAt, openGroupId }: { groups: Group[]; maxPoints: number; dueAt: Date; openGroupId?: string }) {
  return (
    <>
      {groups.map((g) => {
        const latest = g.versions.at(-1) ?? null;
        const late = latest && latest.submittedAt > dueAt;
        const gs = g.submission;
        return (
          <details key={g.id} className="group rounded-2xl border border-border bg-surface shadow-card" open={g.id === openGroupId}>
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{g.name}</span>
                <span className="block truncate text-xs text-muted">
                  {g.members.length ? g.members.map((m) => m.name).join(", ") : "No members"}
                  {latest && ` · submitted ${formatDateTime(latest.submittedAt)}`}
                </span>
              </span>
              {late && <Badge tone="warning">Late</Badge>}
              {!gs ? <Badge tone="danger">Not submitted</Badge> : gs.grade != null ? <Badge tone="success">{gs.grade}/{maxPoints}</Badge> : <Badge tone="accent">To grade</Badge>}
              <ChevronDown className="size-4 text-muted transition group-open:rotate-180" />
            </summary>
            {gs && (
              <div className="grid gap-5 border-t border-border p-4 lg:grid-cols-[1fr_16rem] [&>*]:min-w-0">
                <div className="space-y-3 text-sm">
                  {latest && (
                    <p className="text-xs text-muted">
                      Version {latest.versionNumber}{g.versions.length > 1 ? " (latest, the one you grade)" : ""}{latest.submittedBy ? ` · submitted by ${latest.submittedBy}` : ""}
                    </p>
                  )}
                  {latest?.text ? <div className="rounded-xl bg-surface-2/60 p-4"><Markdown text={latest.text} /></div> : <p className="text-muted">No text submitted.</p>}
                  <FileLinks files={latest?.files ?? []} />
                  <VersionHistory versions={g.versions} dueAt={dueAt} />

                  <div className="space-y-2 rounded-xl border border-border p-3">
                    <p className="text-xs font-medium text-muted">Each member&apos;s grade</p>
                    {g.memberGrades.length === 0 && <p className="text-xs text-muted">No member is linked yet.</p>}
                    <ul className="space-y-3">
                      {g.memberGrades.map((m) => (
                        <li key={m.submissionId} className="rounded-lg bg-surface-2/50 p-3">
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{m.name}</span>
                            <span className="text-xs text-muted">{m.universityId}</span>
                            {m.moved && <Badge tone="warning">Moved to another group since</Badge>}
                            {m.grade != null ? <Badge tone={m.individual ? "accent" : "success"}>{m.grade}/{maxPoints}{m.individual ? " · individual" : ""}</Badge> : <Badge>Not graded</Badge>}
                          </p>
                          {m.reasons.length > 0 && (
                            <ul className="mt-2 space-y-1 text-xs text-muted">
                              {m.reasons.map((r, i) => (
                                <li key={i} className="flex gap-1.5">
                                  <History className="mt-0.5 size-3 shrink-0" aria-hidden />
                                  <span>{formatDateTime(r.createdAt)} · {r.grader}: {r.newGrade}/{maxPoints}. {r.reason}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {gs.grade != null && (
                            <details className="mt-2">
                              <summary className="cursor-pointer text-xs font-medium text-accent">Change {m.name}&apos;s grade</summary>
                              <ActionForm action={setMemberGrade} submitLabel="Save member grade" className="mt-2 grid gap-2">
                                <input type="hidden" name="submissionId" value={m.submissionId} />
                                <Field label="Grade for this member">
                                  <Select name="mode" defaultValue="individual">
                                    <option value="individual">Individual grade (below)</option>
                                    <option value="group">Same as the group ({gs.grade}/{maxPoints})</option>
                                  </Select>
                                </Field>
                                <Field label={`Individual points (out of ${maxPoints})`}>
                                  <Input name="grade" type="number" min={0} max={maxPoints} defaultValue={m.grade ?? gs.grade} />
                                </Field>
                                <Field label="Individual feedback (optional)"><Textarea name="feedback" rows={2} maxLength={5000} defaultValue={m.individual ? (m.feedback ?? "") : ""} /></Field>
                                <Field label="Reason (required, kept in the grade history)"><Input name="reason" required maxLength={1000} /></Field>
                              </ActionForm>
                            </details>
                          )}
                        </li>
                      ))}
                    </ul>
                    {gs.grade == null && <p className="text-xs text-muted">Grade the group first; then you can give a member an individual grade.</p>}
                  </div>
                </div>
                <ActionForm action={gradeGroupSubmission} submitLabel={gs.grade != null ? "Update group grade" : "Save group grade"}>
                  <input type="hidden" name="groupSubmissionId" value={gs.id} />
                  {latest && <input type="hidden" name="version" value={latest.submittedAt.toISOString()} />}
                  <Field label={`Group points (out of ${maxPoints})`}>
                    <Input name="grade" type="number" min={0} max={maxPoints} defaultValue={gs.grade ?? ""} required />
                  </Field>
                  <Field label="Group feedback"><Textarea name="feedback" defaultValue={gs.feedback ?? ""} rows={4} maxLength={5000} /></Field>
                  <p className="text-xs text-muted">Every member gets this grade unless you set theirs individually.</p>
                </ActionForm>
              </div>
            )}
          </details>
        );
      })}
    </>
  );
}
