/**
 * Rubric / marking guide views and fields (4.9). Server components: the grader's form fields
 * are plain inputs rendered inside an ActionForm.
 */
import { Badge, Field, Input, Textarea } from "@/components/ui";
import type { StoredResult, MarkingEvent } from "@/lib/data/marking";
import { formatDateTime } from "@/lib/format";
import { formatPoints, MARKING_STATE_LABEL, ROUNDING_RULE, schemeMax, type MarkingScheme, type MarkingState } from "@/lib/marking";

const kindLabel = (s: Pick<MarkingScheme, "kind">) => (s.kind === "rubric" ? "Rubric" : "Marking guide");

/** "Out of 12 points; grades are scaled to 20 (rounded ...)". */
export function ScaleNote({ scheme, maxPoints }: { scheme: MarkingScheme; maxPoints: number }) {
  const max = schemeMax(scheme);
  return (
    <p className="text-xs text-muted">
      {kindLabel(scheme)} total: {formatPoints(max)} point{max === 1 ? "" : "s"}.{" "}
      {max === maxPoints
        ? "The grade is the sum of the criteria."
        : `The assignment is out of ${maxPoints}, so the sum is scaled: sum ÷ ${formatPoints(max)} × ${maxPoints}, ${ROUNDING_RULE}.`}
    </p>
  );
}

/** The scheme's criteria and levels (what students see before submitting). */
export function SchemeView({ scheme, maxPoints }: { scheme: MarkingScheme; maxPoints: number }) {
  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {scheme.criteria.map((c, i) => (
          <li key={c.id} className="rounded-xl border border-border p-3 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{i + 1}. {c.title}</span>
              <span className="text-xs text-muted tabular-nums">
                {scheme.kind === "guide" ? `up to ${formatPoints(c.maxScore ?? 0)}` : `up to ${formatPoints(Math.max(0, ...c.levels.map((l) => l.points)))}`} pts
              </span>
            </p>
            {c.description && <p className="mt-1 whitespace-pre-line text-muted">{c.description}</p>}
            {scheme.kind === "rubric" && (
              <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {c.levels.map((l) => (
                  <li key={l.id} className="flex items-start justify-between gap-2 rounded-lg bg-surface-2/60 px-2.5 py-1.5">
                    <span>{l.description}</span>
                    <span className="shrink-0 text-xs font-medium tabular-nums">{formatPoints(l.points)} pts</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <ScaleNote scheme={scheme} maxPoints={maxPoints} />
    </div>
  );
}

/** Per-criterion results of one marking (staff, and students once released). */
export function ResultsView({ scheme, results }: { scheme: MarkingScheme; results: Map<string, StoredResult> }) {
  const rows = scheme.criteria.map((c) => {
    const r = results.get(c.id);
    const level = r?.levelId ? c.levels.find((l) => l.id === r.levelId) : undefined;
    const earned = scheme.kind === "rubric" ? (level?.points ?? null) : (r?.score ?? null);
    const max = scheme.kind === "guide" ? (c.maxScore ?? 0) : Math.max(0, ...c.levels.map((l) => l.points));
    return { c, r, level, earned, max };
  });
  const sum = rows.reduce((s, x) => s + (x.earned ?? 0), 0);
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {rows.map(({ c, r, level, earned, max }) => (
          <li key={c.id} className="rounded-xl border border-border p-3 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{c.title}</span>
              <span className="tabular-nums">{earned == null ? "–" : formatPoints(earned)} / {formatPoints(max)}</span>
            </p>
            {level && <p className="mt-1 text-muted">{level.description}</p>}
            {r?.comment && <p className="mt-1 whitespace-pre-line rounded-lg bg-surface-2/60 p-2">{r.comment}</p>}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        {kindLabel(scheme)} version {scheme.version}: {formatPoints(sum)} of {formatPoints(schemeMax(scheme))} points.
      </p>
    </div>
  );
}

/** The grader's fields: one level (rubric) or score (guide) per criterion, and a comment each. */
export function MarkingFields({ scheme, results, idPrefix }: { scheme: MarkingScheme; results: Map<string, StoredResult> | null; idPrefix: string }) {
  return (
    <div className="grid gap-3">
      <input type="hidden" name="schemeId" value={scheme.id} />
      {scheme.criteria.map((c) => {
        const r = results?.get(c.id);
        return (
          <fieldset key={c.id} className="grid gap-2 rounded-xl border border-border p-3">
            <legend className="px-1 text-sm font-medium">{c.title}</legend>
            {c.description && <p className="whitespace-pre-line text-xs text-muted">{c.description}</p>}
            {scheme.kind === "rubric" ? (
              <div className="grid gap-1.5">
                {c.levels.map((l) => (
                  <label key={l.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                    <input type="radio" name={`level:${c.id}`} value={l.id} defaultChecked={r?.levelId === l.id} required className="mt-1" />
                    <span className="flex-1">{l.description} ({formatPoints(l.points)} pts)</span>
                  </label>
                ))}
              </div>
            ) : (
              <Field label={`Score for ${c.title} (0 to ${formatPoints(c.maxScore ?? 0)})`}>
                <Input name={`score:${c.id}`} type="number" min={0} max={c.maxScore ?? 0} step={0.5} defaultValue={r?.score ?? ""} required />
              </Field>
            )}
            <label className="grid gap-1 text-xs" htmlFor={`${idPrefix}-comment-${c.id}`}>
              <span className="font-medium">Comment on {c.title} (optional)</span>
              <Textarea id={`${idPrefix}-comment-${c.id}`} name={`comment:${c.id}`} defaultValue={r?.comment ?? ""} rows={2} maxLength={2000} className="min-h-12" />
            </label>
          </fieldset>
        );
      })}
    </div>
  );
}

export function StateBadge({ state }: { state: MarkingState }) {
  const tone = state === "released" ? "success" : state === "ready_for_release" ? "accent" : state === "not_marked" ? "neutral" : "warning";
  return <Badge tone={tone}>{MARKING_STATE_LABEL[state]}</Badge>;
}

/** Workflow history of one submission (who, from, to, when). */
export function StateHistory({ events }: { events: MarkingEvent[] }) {
  if (events.length === 0) return <p className="text-xs text-muted">No state changes yet.</p>;
  return (
    <ol className="space-y-1 text-xs text-muted">
      {events.map((e, i) => (
        <li key={i}>
          {formatDateTime(e.at)}: {e.by} moved it from {MARKING_STATE_LABEL[e.fromState]} to {MARKING_STATE_LABEL[e.toState]}
        </li>
      ))}
    </ol>
  );
}
