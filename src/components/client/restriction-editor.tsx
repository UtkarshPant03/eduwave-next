"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveRestriction, type RestrictionInput } from "@/app/actions/completion";
import { Button, FormMessage, Input, Select } from "@/components/ui";
import { LocalDateTimeInput } from "./local-datetime-input";

let nextKey = 1;

type Kind = "from_date" | "until_date" | "completion" | "grade" | "group" | "group_set";
export type EditorCondition = { kind: Kind; at?: string; itemId?: string; minPercent?: number; groupId?: string; groupSetId?: string };
type Row = { key: number; kind: Kind; at?: string; itemId: string; minPercent: string; groupId: string };
type GroupOption = { id: string; name: string; setName: string };
type Option = { id: string; title: string; kind: "resource" | "assignment" | "quiz" | "live" };

const KIND_LABEL: Record<Kind, string> = {
  from_date: "Available from a date",
  until_date: "Available until a date",
  completion: "Another activity is complete",
  grade: "Grade of at least X% in another activity",
  group: "Member of a group",
  group_set: "Member of any group in a group set",
};

/**
 * Edits the restriction of one activity or section. Dates are entered in the user's own
 * time zone and sent as ISO. The server re-checks everything (same course, no cycles).
 * Re-mounted by the page (key) after each save.
 */
export function RestrictionEditor({
  courseId,
  targetId,
  initial,
  activities,
  groups = [],
  groupSets = [],
}: {
  courseId: string;
  targetId: string;
  initial: { combine: "all" | "any"; display: "greyed" | "hidden"; conditions: EditorCondition[] } | null;
  /** Activities of the course other than the target (for completion and grade conditions). */
  activities: Option[];
  /** The course's groups and group sets (4.8), for group conditions. */
  groups?: GroupOption[];
  groupSets?: { id: string; name: string }[];
}) {
  const [combine, setCombine] = useState<"all" | "any">(initial?.combine ?? "all");
  const [display, setDisplay] = useState<"greyed" | "hidden">(initial?.display ?? "greyed");
  const [rows, setRows] = useState<Row[]>(() =>
    (initial?.conditions ?? []).map((c) => ({ key: nextKey++, kind: c.kind, at: c.at, itemId: c.itemId ?? "", minPercent: c.minPercent != null ? String(c.minPercent) : "60", groupId: c.groupId ?? c.groupSetId ?? "" })),
  );
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const update = (key: number, patch: Partial<Row>) => setRows((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const graded = activities.filter((a) => a.kind === "assignment" || a.kind === "quiz");

  const submit = (list: Row[]) => {
    setError(undefined);
    const data = formRef.current ? new FormData(formRef.current) : null;
    const conditions: RestrictionInput["conditions"] = [];
    for (const r of list) {
      if (r.kind === "from_date" || r.kind === "until_date") {
        const local = String(data?.get(`at-${r.key}`) ?? "");
        if (!local) return setError("Choose a date and time for every date condition.");
        conditions.push({ kind: r.kind, at: new Date(local).toISOString() });
      } else if (r.kind === "completion") {
        conditions.push({ kind: r.kind, itemId: r.itemId });
      } else if (r.kind === "group") {
        conditions.push({ kind: r.kind, groupId: r.groupId });
      } else if (r.kind === "group_set") {
        conditions.push({ kind: r.kind, groupSetId: r.groupId });
      } else {
        conditions.push({ kind: r.kind, itemId: r.itemId, minPercent: Number(r.minPercent) });
      }
    }
    start(async () => {
      const res = await saveRestriction({ courseId, targetId, combine, display, conditions });
      if (res?.error) setError(res.error);
      else if (res?.success) toast.success(res.success);
    });
  };

  return (
    <form
      ref={formRef}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit(rows);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Students need</span>
          <Select value={combine} onChange={(e) => setCombine(e.target.value as "all" | "any")}>
            <option value="all">All of the conditions</option>
            <option value="any">Any of the conditions</option>
          </Select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Until then</span>
          <Select value={display} onChange={(e) => setDisplay(e.target.value as "greyed" | "hidden")}>
            <option value="greyed">Show it greyed out, with the reason</option>
            <option value="hidden">Hide it completely</option>
          </Select>
        </label>
      </div>

      <div className="space-y-3">
        <p className="text-sm font-medium">Conditions</p>
        {rows.length === 0 && <p className="text-sm text-muted">No conditions: available to every student (as before 4.7).</p>}
        {rows.map((r, i) => (
          <div key={r.key} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[14rem_1fr_auto] sm:items-end">
            <label className="grid gap-1 text-sm">
              <span className="text-xs text-muted">Condition {i + 1}</span>
              <Select value={r.kind} onChange={(e) => update(r.key, { kind: e.target.value as Kind, groupId: "" })}>
                {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]}</option>
                ))}
              </Select>
            </label>
            {r.kind === "from_date" || r.kind === "until_date" ? (
              <label className="grid gap-1 text-sm">
                <span className="text-xs text-muted">{r.kind === "from_date" ? "Available from (your time zone)" : "Available until (your time zone)"}</span>
                <LocalDateTimeInput name={`at-${r.key}`} iso={r.at} required />
              </label>
            ) : r.kind === "group" || r.kind === "group_set" ? (
              <label className="grid gap-1 text-sm">
                <span className="text-xs text-muted">{r.kind === "group" ? "Group" : "Group set"}</span>
                <Select value={r.groupId} onChange={(e) => update(r.key, { groupId: e.target.value })} required>
                  <option value="">Choose…</option>
                  {r.kind === "group"
                    ? groups.map((g) => (
                        <option key={g.id} value={g.id}>{g.setName}: {g.name}</option>
                      ))
                    : groupSets.map((g) => (
                        <option key={g.id} value={g.id}>{g.name}</option>
                      ))}
                </Select>
              </label>
            ) : (
              <div className="grid gap-2 sm:grid-cols-[1fr_7rem]">
                <label className="grid gap-1 text-sm">
                  <span className="text-xs text-muted">{r.kind === "grade" ? "Assignment or quiz" : "Activity"}</span>
                  <Select value={r.itemId} onChange={(e) => update(r.key, { itemId: e.target.value })} required>
                    <option value="">Choose…</option>
                    {(r.kind === "grade" ? graded : activities).map((a) => (
                      <option key={a.id} value={a.id}>{a.title}</option>
                    ))}
                  </Select>
                </label>
                {r.kind === "grade" && (
                  <label className="grid gap-1 text-sm">
                    <span className="text-xs text-muted">At least (%)</span>
                    <Input type="number" min={1} max={100} step={1} value={r.minPercent} onChange={(e) => update(r.key, { minPercent: e.target.value })} required />
                  </label>
                )}
              </div>
            )}
            <Button type="button" variant="ghost" aria-label={`Remove condition ${i + 1}`} onClick={() => setRows((xs) => xs.filter((x) => x.key !== r.key))}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" disabled={rows.length >= 10} onClick={() => setRows((xs) => [...xs, { key: nextKey++, kind: "completion", itemId: "", minPercent: "60", groupId: "" }])}>
          <Plus className="size-3.5" /> Add condition
        </Button>
        <p className="text-xs text-muted">Grade conditions use released grades only. Group conditions follow current group membership (Groups page). Staff always see and open everything.</p>
      </div>

      <FormMessage state={{ error }} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending}>{pending ? "Saving…" : "Save restriction"}</Button>
        {initial && (
          <Button type="button" variant="secondary" disabled={pending} onClick={() => submit([])}>
            Remove restriction
          </Button>
        )}
      </div>
    </form>
  );
}
