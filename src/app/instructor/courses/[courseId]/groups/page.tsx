import type { Metadata } from "next";
import Link from "next/link";
import { Shuffle, UsersRound } from "lucide-react";
import { addGroupMembers, createGroup, createGroupSet, generateGroups, renameGroup, renameGroupSet } from "@/app/actions/groups";
import { ActionForm } from "@/components/action-form";
import { DeleteGroupButton, DeleteGroupSetButton, RemoveMemberButton } from "@/components/client/group-admin";
import { Badge, Card, Empty, Field, Input, PageHeader, Select } from "@/components/ui";
import { courseForInstructor, courseStaffRole } from "@/lib/access";
import { staffCan } from "@/lib/auth/capabilities";
import { requireInstructor } from "@/lib/auth/dal";
import { courseGroupSets, courseStudents } from "@/lib/data/groups";
import { GROUP_NAME_MAX } from "@/lib/groups";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Groups" };

/**
 * Group sets and groups of a course (4.8). Staff with course.manage change them; teaching
 * assistants (course.view) see them read-only.
 */
export default async function GroupsPage({ params }: PageProps<"/instructor/courses/[courseId]/groups">) {
  const { courseId } = routeIds(await params);
  const user = await requireInstructor();
  const course = await courseForInstructor(user, courseId, "course.view");
  const canManage = user.role === "admin" || staffCan(await courseStaffRole(user.id, course.id), "course.manage");
  const [sets, students] = await Promise.all([courseGroupSets(course.id), courseStudents(course.id)]);

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My courses", href: "/instructor/courses" }, { label: course.code, href: `/instructor/courses/${course.id}` }, { label: "Groups" }]}
        eyebrow="Course"
        title="Groups"
        subtitle={
          canManage
            ? "Group sets (for example “Lab teams”) hold groups. A student is in at most one group of a set; only enrolled students can be members. Assignments can be handed in per group."
            : "Group sets and their members. Only instructors can change them."
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem] [&>*]:min-w-0">
        <div className="space-y-6">
          {sets.length === 0 && (
            <Card>
              <Empty icon={<UsersRound />}>No group sets yet.{canManage && " Create one, or generate groups from the class sections or a random split."}</Empty>
            </Card>
          )}
          {sets.map((set) => (
            <Card
              key={set.id}
              title={set.name}
              icon={<UsersRound />}
              description={
                <>
                  {set.groups.length} group{set.groups.length === 1 ? "" : "s"} · {set.ungrouped.length} of {students.length} student{students.length === 1 ? "" : "s"} not in a group
                  {set.assignments.length > 0 && (
                    <>
                      {" "}· used by{" "}
                      {set.assignments.map((a, i) => (
                        <span key={a.id}>
                          {i > 0 && ", "}
                          <Link href={`/instructor/assignments/${a.id}`} className="text-accent underline underline-offset-2">{a.title}</Link>
                        </span>
                      ))}
                    </>
                  )}
                </>
              }
              action={canManage ? <DeleteGroupSetButton courseId={course.id} setId={set.id} name={set.name} /> : undefined}
            >
              <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
                {set.groups.map((g) => (
                  <div key={g.id} className="space-y-3 rounded-xl border border-border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">{g.name}</h3>
                      <span className="flex items-center gap-1">
                        <Badge>{g.members.length} member{g.members.length === 1 ? "" : "s"}</Badge>
                        {g.submissions > 0 && <Badge tone="accent">{g.submissions} submission{g.submissions === 1 ? "" : "s"}</Badge>}
                      </span>
                    </div>
                    {g.members.length === 0 ? (
                      <p className="text-sm text-muted">No members yet.</p>
                    ) : (
                      <ul className="space-y-1 text-sm">
                        {g.members.map((m) => (
                          <li key={m.id} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate">
                              {m.name} <span className="text-xs text-muted">{m.universityId}</span>
                            </span>
                            {canManage && <RemoveMemberButton courseId={course.id} groupId={g.id} userId={m.id} name={m.name} groupName={g.name} />}
                          </li>
                        ))}
                      </ul>
                    )}
                    {canManage && (
                      <details className="rounded-lg border border-border text-sm">
                        <summary className="cursor-pointer px-3 py-2 font-medium">Manage {g.name}</summary>
                        <div className="space-y-4 border-t border-border p-3">
                          <ActionForm action={addGroupMembers} submitLabel="Add to group">
                            <input type="hidden" name="courseId" value={course.id} />
                            <input type="hidden" name="groupId" value={g.id} />
                            <Field label={`Add students to ${g.name}`} hint="Hold Ctrl (or ⌘) to choose several. A student in another group of this set is moved; work already submitted stays with the group they were in.">
                              <Select name="userId" multiple size={Math.min(8, Math.max(3, students.length))} required>
                                {students
                                  .filter((s) => !g.members.some((m) => m.id === s.id))
                                  .map((s) => {
                                    const other = set.groups.find((x) => x.members.some((m) => m.id === s.id));
                                    return (
                                      <option key={s.id} value={s.id}>
                                        {s.name} ({s.universityId ?? "no ID"}){other ? ` · now in ${other.name}` : ""}
                                      </option>
                                    );
                                  })}
                              </Select>
                            </Field>
                          </ActionForm>
                          <ActionForm action={renameGroup} submitLabel="Rename group">
                            <input type="hidden" name="courseId" value={course.id} />
                            <input type="hidden" name="groupId" value={g.id} />
                            <Field label="Group name"><Input name="name" defaultValue={g.name} required maxLength={GROUP_NAME_MAX} /></Field>
                          </ActionForm>
                          <DeleteGroupButton courseId={course.id} groupId={g.id} name={g.name} />
                        </div>
                      </details>
                    )}
                  </div>
                ))}
              </div>
              {set.ungrouped.length > 0 && (
                <p className="mt-4 text-sm text-muted">
                  Not in a group: {set.ungrouped.map((s) => s.name).join(", ")}. They can&apos;t hand in group assignments that use this set.
                </p>
              )}
              {canManage && (
                <div className="mt-4 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                  <ActionForm action={createGroup} submitLabel="Add group">
                    <input type="hidden" name="courseId" value={course.id} />
                    <input type="hidden" name="setId" value={set.id} />
                    <Field label={`New group in ${set.name}`}><Input name="name" required maxLength={GROUP_NAME_MAX} placeholder={`Group ${set.groups.length + 1}`} /></Field>
                  </ActionForm>
                  <ActionForm action={renameGroupSet} submitLabel="Rename set">
                    <input type="hidden" name="courseId" value={course.id} />
                    <input type="hidden" name="setId" value={set.id} />
                    <Field label="Group set name"><Input name="name" defaultValue={set.name} required maxLength={GROUP_NAME_MAX} /></Field>
                  </ActionForm>
                </div>
              )}
            </Card>
          ))}
        </div>

        {canManage && (
          <div className="space-y-6">
            <Card title="Generate groups" icon={<Shuffle />} description="Creates a new group set. Existing sets are never changed.">
              <ActionForm action={generateGroups} submitLabel="Generate">
                <input type="hidden" name="courseId" value={course.id} />
                <Field label="New set name"><Input name="setName" required maxLength={GROUP_NAME_MAX} placeholder="Lab teams" /></Field>
                <Field label="How to form the groups" hint="Class sections: one group per section linked to this course (students placed in it for the course's term).">
                  <Select name="mode" defaultValue="count">
                    <option value="sections">One group per linked class section</option>
                    <option value="count">Random: split into N groups</option>
                    <option value="size">Random: groups of at most N students</option>
                  </Select>
                </Field>
                <Field label="N (random splits only)" hint="Group sizes differ by at most one.">
                  <Input name="n" type="number" min={1} max={500} defaultValue={4} />
                </Field>
                <Field label="Group name prefix (random splits only)"><Input name="prefix" maxLength={60} placeholder="Group" /></Field>
              </ActionForm>
            </Card>
            <Card title="New group set" icon={<UsersRound />}>
              <ActionForm action={createGroupSet} submitLabel="Create set">
                <input type="hidden" name="courseId" value={course.id} />
                <Field label="Name"><Input name="name" required maxLength={GROUP_NAME_MAX} placeholder="Project teams" /></Field>
              </ActionForm>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
