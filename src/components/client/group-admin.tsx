"use client";

import { Trash2, UserMinus } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";
import { deleteGroup, deleteGroupSet, removeGroupMember } from "@/app/actions/groups";
import { Button } from "@/components/ui";

/** Deletes a group set (refused by the server while an assignment or restriction uses it). */
export function DeleteGroupSetButton({ courseId, setId, name }: { courseId: string; setId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() => {
        if (!confirm(`Delete the group set "${name}" and all its groups?`)) return;
        start(async () => {
          const res = await deleteGroupSet(courseId, setId);
          if (res.error) toast.error(res.error);
          else toast.success(`"${name}" deleted.`);
        });
      }}
    >
      <Trash2 className="size-3.5" /> Delete set<span className="sr-only"> {name}</span>
    </Button>
  );
}

/** Deletes a group (refused by the server once it has submitted work). */
export function DeleteGroupButton({ courseId, groupId, name }: { courseId: string; groupId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() => {
        if (!confirm(`Delete the group "${name}"? Its members become ungrouped in this set.`)) return;
        start(async () => {
          const res = await deleteGroup(courseId, groupId);
          if (res.error) toast.error(res.error);
          else toast.success(`"${name}" deleted.`);
        });
      }}
    >
      <Trash2 className="size-3.5" /> Delete group<span className="sr-only"> {name}</span>
    </Button>
  );
}

/** Removes one student from a group. Their submitted work and grades are kept. */
export function RemoveMemberButton({ courseId, groupId, userId, name, groupName }: { courseId: string; groupId: string; userId: string; name: string; groupName: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Remove ${name} from ${groupName}`}
      title="Remove from group"
      onClick={() =>
        start(async () => {
          const res = await removeGroupMember(courseId, groupId, userId);
          if (res.error) toast.error(res.error);
          else toast.success(`${name} removed from ${groupName}.`);
        })
      }
      className="grid size-7 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger"
    >
      <UserMinus className="size-3.5" />
    </button>
  );
}
