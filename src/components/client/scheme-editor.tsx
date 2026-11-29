"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveMarkingScheme } from "@/app/actions/marking";
import { Button, Field, FormMessage, Input, Select, Textarea } from "@/components/ui";
import { draftProblem, formatPoints, ROUNDING_RULE, SCHEME_LIMITS, type SchemeKind } from "@/lib/marking";

type LevelDraft = { key: number; description: string; points: string };
type CriterionDraft = { key: number; title: string; description: string; maxScore: string; levels: LevelDraft[] };
export type SchemeEditorInitial = {
  kind: SchemeKind;
  criteria: { title: string; description: string | null; maxScore: number | null; levels: { description: string; points: number }[] }[];
};

let nextKey = 1;
const key = () => nextKey++;
const newLevels = (): LevelDraft[] => [
  { key: key(), description: "Not yet", points: "0" },
  { key: key(), description: "Meets expectations", points: "2" },
];
const newCriterion = (): CriterionDraft => ({ key: key(), title: "", description: "", maxScore: "10", levels: newLevels() });

function move<T>(list: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * Builds a rubric (criteria with ordered levels) or a marking guide (criteria with a maximum
 * score). Saving a scheme that has already been used creates a new version (the server decides).
 */
export function SchemeEditor({ assignmentId, maxPoints, initial, usedBy }: { assignmentId: string; maxPoints: number; initial: SchemeEditorInitial | null; usedBy: number }) {
  const [kind, setKind] = useState<SchemeKind>(initial?.kind ?? "rubric");
  const [criteria, setCriteria] = useState<CriterionDraft[]>(() =>
    initial
      ? initial.criteria.map((c) => ({
          key: key(),
          title: c.title,
          description: c.description ?? "",
          maxScore: c.maxScore != null ? String(c.maxScore) : "10",
          levels: c.levels.length ? c.levels.map((l) => ({ key: key(), description: l.description, points: String(l.points) })) : newLevels(),
        }))
      : [newCriterion()],
  );
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  const draft = {
    kind,
    criteria: criteria.map((c) => ({
      title: c.title,
      description: c.description,
      maxScore: Number(c.maxScore),
      levels: c.levels.map((l) => ({ description: l.description, points: Number(l.points) })),
    })),
  };
  const total = criteria.reduce((s, c) => s + (kind === "guide" ? Number(c.maxScore) || 0 : Math.max(0, ...c.levels.map((l) => Number(l.points) || 0))), 0);
  const update = (i: number, patch: Partial<CriterionDraft>) => setCriteria((list) => list.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const updateLevel = (i: number, k: number, patch: Partial<LevelDraft>) =>
    setCriteria((list) => list.map((c, j) => (j === i ? { ...c, levels: c.levels.map((l, m) => (m === k ? { ...l, ...patch } : l)) } : c)));

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const problem = draftProblem(draft);
        if (problem) return setError(problem);
        setError(undefined);
        start(async () => {
          const res = await saveMarkingScheme({ assignmentId, ...draft });
          if (res?.error) setError(res.error);
          else if (res?.success) toast.success(res.success);
        });
      }}
    >
      <Field label="Type" hint="Rubric: pick one level per criterion. Marking guide: enter a score up to each criterion's maximum.">
        <Select value={kind} onChange={(e) => setKind(e.target.value as SchemeKind)} className="w-60">
          <option value="rubric">Rubric</option>
          <option value="guide">Marking guide</option>
        </Select>
      </Field>

      <ol className="grid gap-4">
        {criteria.map((c, i) => (
          <li key={c.key} className="grid gap-3 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1">
                <Field label={`Criterion ${i + 1} title`}>
                  <Input value={c.title} onChange={(e) => update(i, { title: e.target.value })} maxLength={200} required placeholder="e.g. Correctness" />
                </Field>
              </div>
              {kind === "guide" && (
                <Field label={`Criterion ${i + 1} maximum score`}>
                  <Input type="number" min={0.5} max={SCHEME_LIMITS.points} step={0.5} value={c.maxScore} onChange={(e) => update(i, { maxScore: e.target.value })} required className="w-32" />
                </Field>
              )}
              <div className="flex gap-1">
                <Button type="button" variant="ghost" size="sm" onClick={() => setCriteria((l) => move(l, i, -1))} disabled={i === 0} aria-label={`Move criterion ${i + 1} up`}><ArrowUp className="size-4" /></Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCriteria((l) => move(l, i, 1))} disabled={i === criteria.length - 1} aria-label={`Move criterion ${i + 1} down`}><ArrowDown className="size-4" /></Button>
                <Button type="button" variant="danger" size="sm" onClick={() => setCriteria((l) => l.filter((_, j) => j !== i))} disabled={criteria.length === 1}>
                  <Trash2 className="size-4" /> Remove criterion {i + 1}
                </Button>
              </div>
            </div>
            <Field label={`Criterion ${i + 1} description (optional)`}>
              <Textarea value={c.description} onChange={(e) => update(i, { description: e.target.value })} maxLength={2000} rows={2} className="min-h-12" />
            </Field>
            {kind === "rubric" && (
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">Levels of criterion {i + 1} (lowest first)</legend>
                {c.levels.map((l, k) => (
                  <div key={l.key} className="flex flex-wrap items-end gap-2">
                    <div className="min-w-48 flex-1">
                      <Field label={`Level ${k + 1} description`}>
                        <Input value={l.description} onChange={(e) => updateLevel(i, k, { description: e.target.value })} maxLength={500} required />
                      </Field>
                    </div>
                    <Field label={`Level ${k + 1} points`}>
                      <Input type="number" min={0} max={SCHEME_LIMITS.points} step={0.5} value={l.points} onChange={(e) => updateLevel(i, k, { points: e.target.value })} required className="w-28" />
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => update(i, { levels: c.levels.filter((_, m) => m !== k) })}
                      disabled={c.levels.length <= 2}
                    >
                      Remove level {k + 1}<span className="sr-only"> of criterion {i + 1}</span>
                    </Button>
                  </div>
                ))}
                {c.levels.length < SCHEME_LIMITS.levels && (
                  <div>
                    <Button type="button" variant="secondary" size="sm" onClick={() => update(i, { levels: [...c.levels, { key: key(), description: "", points: "" }] })}>
                      <Plus className="size-4" /> Add level<span className="sr-only"> to criterion {i + 1}</span>
                    </Button>
                  </div>
                )}
              </fieldset>
            )}
          </li>
        ))}
      </ol>
      {criteria.length < SCHEME_LIMITS.criteria && (
        <div>
          <Button type="button" variant="secondary" onClick={() => setCriteria((l) => [...l, newCriterion()])}><Plus className="size-4" /> Add criterion</Button>
        </div>
      )}

      <p className="text-sm text-muted">
        Total: {formatPoints(total)} point{total === 1 ? "" : "s"}.{" "}
        {total === maxPoints || total <= 0 ? `The assignment is out of ${maxPoints}.` : `The assignment is out of ${maxPoints}, so grades are scaled: sum ÷ ${formatPoints(total)} × ${maxPoints}, ${ROUNDING_RULE}.`}
      </p>
      {usedBy > 0 && (
        <p role="note" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          {usedBy} submission{usedBy === 1 ? " has" : "s have"} been marked with the current version. Saving creates a new version: those grades keep the version they were marked with; marking again uses the new one.
        </p>
      )}
      <FormMessage state={{ error }} />
      <div>
        <Button disabled={pending}>{pending ? "Saving…" : kind === "rubric" ? "Save rubric" : "Save marking guide"}</Button>
      </div>
    </form>
  );
}
