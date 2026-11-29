"use client";

import { ChevronLeft, ChevronRight, Keyboard, Maximize2, Minimize2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveAnswer, submitAttempt, type SaveAnswerResult } from "@/app/actions/student";
import { Button, Card, Input } from "@/components/ui";
import { parseNumberInput } from "@/lib/number-input";
import type { QuestionType } from "@/lib/questions";

/** What the browser gets for a question during an attempt: never any part of the answer key. */
export type RunnerQuestion = {
  id: string;
  type: QuestionType;
  prompt: string;
  points: number;
  options: string[];
  response: { selectedIndex: number | null; selectedIndexes: number[] | null; text: string | null; number: number | null };
};

/** One draft answer per question, in the shape the inputs edit. */
type Draft = { index?: number; indexes?: number[]; text?: string };

type Payload = Parameters<typeof saveAnswer>[0];

/**
 * Per question: where the student's NEWEST change stands with the server, and what the server
 * has confirmed it holds (that is what will be graded). Kept per question so that a successful
 * save of one question can never hide a failed save of another.
 *  - synced: nothing left to send (the newest change is saved, or was a number the runner refused)
 *  - pending: changed, not sent yet (typing pause)
 *  - saving: the newest change is on its way
 *  - failed: the newest change didn't reach the server; it stays queued and is retried
 */
type Sync = {
  status: "synced" | "pending" | "saving" | "failed";
  /** The answer the server confirmed (undefined: none), in the inputs' shape. */
  confirmed: Draft | undefined;
  /** Bumped on every change. A reply only moves `confirmed` forward, never back to an older change. */
  seq: number;
  okSeq: number;
  /** The newest change while it still has to reach the server. */
  payload?: Payload;
  draft?: Draft;
};

const isChoice = (t: QuestionType) => t === "single" || t === "true_false";
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(ms, 0)));

function initialDraft(q: RunnerQuestion): Draft | undefined {
  const r = q.response;
  if (isChoice(q.type) && r.selectedIndex != null) return { index: r.selectedIndex };
  if (q.type === "multiple" && r.selectedIndexes?.length) return { indexes: r.selectedIndexes };
  if (q.type === "short_answer" && r.text) return { text: r.text };
  if (q.type === "numerical" && r.number != null) return { text: String(r.number) };
  return undefined;
}

/**
 * A numerical box holding text the runner can't read as a number ("2,5", "abc"). Such text is
 * never sent, so the server still holds the last readable value (or nothing): the question is
 * therefore NOT counted as answered, and Submit says exactly what will be graded instead.
 */
function unreadable(q: RunnerQuestion, d: Draft | undefined) {
  return q.type === "numerical" && (d?.text ?? "").trim() !== "" && parseNumberInput(d?.text ?? "") === undefined;
}

function answered(q: RunnerQuestion, d: Draft | undefined) {
  if (!d) return false;
  if (isChoice(q.type)) return d.index != null;
  if (q.type === "multiple") return (d.indexes?.length ?? 0) > 0;
  if (q.type === "numerical") return typeof parseNumberInput(d.text ?? "") === "number";
  return (d.text ?? "").trim() !== "";
}

/** A confirmed answer as the student would recognise it (null: no answer on the server). */
function describe(q: RunnerQuestion, d: Draft | undefined): string | null {
  if (!d || !answered(q, d)) return null;
  if (isChoice(q.type) && d.index != null) return `option ${d.index + 1} ("${q.options[d.index] ?? ""}")`;
  if (q.type === "multiple") return `options ${(d.indexes ?? []).map((i) => i + 1).join(" and ")}`;
  if (q.type === "numerical") return (d.text ?? "").trim();
  return `"${(d.text ?? "").trim()}"`;
}

/**
 * Runs an in-progress attempt. The countdown here is only a display: the server
 * decides when the attempt closes (see lib/quiz-engine.ts), so changing this code or
 * the device clock cannot buy extra time. Option indexes are display positions; the
 * server maps them back to the original options using this attempt's stored layout.
 *
 * Saving: every change is saved per question (typed answers after a short pause). A save
 * that fails stays queued and is retried on the next change, when the browser comes back
 * online, every few seconds, and before submitting. Progress counts only answers the server
 * confirmed. Finish/Submit first waits for saves on their way and retries failed ones; if an
 * answer still isn't saved, it names each one and the value that will be graded instead.
 */
export function QuizRunner({ quizId, questions, endsAtMs, serverNowMs, totalMs }: { quizId: string; questions: RunnerQuestion[]; endsAtMs: number; serverNowMs: number; totalMs: number }) {
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>(() => Object.fromEntries(questions.map((q) => [q.id, initialDraft(q)])));
  const [syncs, setSyncs] = useState<Record<string, Sync>>(() =>
    Object.fromEntries(questions.map((q) => [q.id, { status: "synced", confirmed: initialDraft(q), seq: 0, okSeq: 0 } satisfies Sync])),
  );
  // Mirrors for async code (Submit reads them after awaiting the saves).
  const syncRef = useRef(syncs);
  const draftsRef = useRef(drafts);
  // Requests on their way, and a "Saved" line only after a save succeeded (cleared by a refused number).
  const [busy, setBusy] = useState(0);
  const [lastOk, setLastOk] = useState(false);
  // Per question: the runner refused the box's text after the student paused or left it.
  const [refused, setRefused] = useState<Record<string, boolean>>({});
  const [closed, setClosed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [submitting, startSubmit] = useTransition();
  const remaining = useCountdown(endsAtMs, serverNowMs);
  const submittedRef = useRef(false);
  const lockedRef = useRef(false);
  const warned = useRef(false);
  const inflight = useRef(new Set<Promise<void>>());
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Per question: a change waiting for the typing pause. Run early before submitting.
  const commits = useRef<Record<string, () => void>>({});

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  useEffect(() => {
    const t = timers.current;
    return () => Object.values(t).forEach(clearTimeout);
  }, []);

  const patch = useCallback((id: string, fn: (s: Sync) => Sync) => {
    const next = { ...syncRef.current, [id]: fn(syncRef.current[id]) };
    syncRef.current = next;
    setSyncs(next);
  }, []);

  /** Sends question `id`'s newest change, unless it is already on its way. */
  const send = useCallback(
    (id: string) => {
      const s = syncRef.current[id];
      if (!s?.payload || s.status === "saving" || s.status === "synced") return;
      const { seq, payload, draft } = s;
      patch(id, (x) => ({ ...x, status: "saving" }));
      const p = (async () => {
        let result: SaveAnswerResult | null = null;
        try {
          result = await saveAnswer(payload);
        } catch {
          result = null; // network failure: the change stays queued
        }
        const ok = result?.ok === true;
        patch(id, (x) => {
          let y = x;
          if (ok && seq >= x.okSeq) y = { ...y, okSeq: seq, confirmed: draft };
          if (seq === x.seq && x.status === "saving") y = ok ? { ...y, status: "synced", payload: undefined, draft: undefined } : { ...y, status: "failed" };
          return y;
        });
        if (ok) setLastOk(true);
        if (result && !result.ok && result.reason === "closed") setClosed(true);
      })();
      inflight.current.add(p);
      setBusy((n) => n + 1);
      void p.finally(() => {
        inflight.current.delete(p);
        setBusy((n) => n - 1);
      });
    },
    [patch],
  );

  const retryFailed = useCallback(() => {
    for (const [id, s] of Object.entries(syncRef.current)) if (s.status === "failed") send(id);
  }, [send]);

  /** Sends every change still waiting for its typing pause, optionally retries failed saves, and waits (up to capMs) for all saves on their way. */
  const flush = useCallback(
    async (capMs: number, retry: boolean) => {
      for (const id of Object.keys(commits.current)) commits.current[id]?.();
      if (retry) retryFailed();
      const until = Date.now() + capMs;
      while (inflight.current.size > 0 && Date.now() < until) {
        await Promise.race([Promise.allSettled([...inflight.current]), wait(until - Date.now())]);
      }
    },
    [retryFailed],
  );

  /** Submits for real. Used by the timer and when the attempt has closed, so it never asks anything. */
  const submit = useCallback(
    (retry = true) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      startSubmit(async () => {
        await flush(4000, retry);
        await submitAttempt(quizId);
      });
    },
    [flush, quizId],
  );

  // Auto-submit at zero (or when the server says the attempt has closed), and a one-time warning at one minute left.
  useEffect(() => {
    if (remaining <= 0 || closed) submit();
    else if (remaining < 60_000 && !warned.current) {
      warned.current = true;
      toast.warning("1 minute left! Your answers are saved automatically.");
    }
  }, [remaining, closed, submit]);

  // A failed save is retried when the browser comes back online and every few seconds.
  const anyFailed = Object.values(syncs).some((s) => s.status === "failed");
  useEffect(() => {
    if (!anyFailed) return;
    window.addEventListener("online", retryFailed);
    const id = setInterval(retryFailed, 8000);
    return () => {
      window.removeEventListener("online", retryFailed);
      clearInterval(id);
    };
  }, [anyFailed, retryFailed]);

  /**
   * Records a change to question `id`. `make` (run now, or after `delayMs` of no typing) works
   * out what to send; undefined means nothing is sent (a number the runner refused). Any failed
   * save is retried along with it.
   */
  const change = useCallback(
    (id: string, make: () => { payload: Payload; draft: Draft | undefined } | undefined, delayMs = 0) => {
      clearTimeout(timers.current[id]);
      patch(id, (x) => ({ ...x, seq: x.seq + 1, status: "pending", payload: undefined, draft: undefined }));
      const run = () => {
        clearTimeout(timers.current[id]);
        delete commits.current[id];
        const made = make();
        patch(id, (x) => (made ? { ...x, payload: made.payload, draft: made.draft } : { ...x, status: "synced" }));
        if (made) send(id);
        retryFailed();
      };
      commits.current[id] = run;
      if (delayMs > 0) timers.current[id] = setTimeout(run, delayMs);
      else run();
    },
    [patch, send, retryFailed],
  );

  const choose = useCallback(
    (q: RunnerQuestion, displayIndex: number) => {
      if (q.type === "multiple") {
        const current = drafts[q.id]?.indexes ?? [];
        const next = current.includes(displayIndex) ? current.filter((i) => i !== displayIndex) : [...current, displayIndex].sort((a, b) => a - b);
        setDrafts((d) => ({ ...d, [q.id]: { indexes: next } }));
        change(q.id, () => ({ payload: { quizId, questionId: q.id, displayIndexes: next }, draft: next.length ? { indexes: next } : undefined }));
      } else {
        setDrafts((d) => ({ ...d, [q.id]: { index: displayIndex } }));
        change(q.id, () => ({ payload: { quizId, questionId: q.id, displayIndex }, draft: { index: displayIndex } }));
      }
    },
    [drafts, change, quizId],
  );

  /** Typed answers are saved shortly after the student stops typing (and on leaving the field). */
  const type = useCallback(
    (q: RunnerQuestion, text: string, immediate = false) => {
      setDrafts((d) => ({ ...d, [q.id]: { text } }));
      change(
        q.id,
        () => {
          if (q.type !== "numerical") return { payload: { quizId, questionId: q.id, text }, draft: text.trim() ? { text: text.trim() } : undefined };
          const n = parseNumberInput(text);
          setRefused((r) => (Boolean(r[q.id]) === (n === undefined) ? r : { ...r, [q.id]: n === undefined }));
          if (n === undefined) {
            setLastOk(false);
            return undefined;
          }
          return { payload: { quizId, questionId: q.id, number: n }, draft: n === null ? undefined : { text: String(n) } };
        },
        immediate ? 0 : 700,
      );
    },
    [change, quizId],
  );

  const q = questions[index];

  // Keyboard: 1-6 pick an option, ←/→ move between questions (not while typing an answer).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== "radio" && e.target.type !== "checkbox") return;
      if (e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, questions.length - 1));
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
      else if (q.options.length && /^[1-6]$/.test(e.key) && Number(e.key) <= q.options.length && !submittedRef.current && !lockedRef.current) choose(q, Number(e.key) - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, questions.length, choose]);

  // Counted as answered only when the server confirmed an answer AND the newest change didn't fail or get refused.
  const done = (qq: RunnerQuestion) => answered(qq, syncs[qq.id].confirmed) && syncs[qq.id].status !== "failed" && !unreadable(qq, drafts[qq.id]);
  const answeredCount = questions.filter(done).length;
  const failedNums = questions.flatMap((qq, i) => (syncs[qq.id].status === "failed" ? [i + 1] : []));
  const pct = remaining / totalMs;
  const timeTone = pct < 0.1 ? "text-danger" : pct < 0.25 ? "text-warning" : "";
  const firstUnanswered = questions.findIndex((qq) => !done(qq));
  const draft = drafts[q.id];
  const showRefused = Boolean(refused[q.id]) && unreadable(q, draft);
  const keptNumber = describe(q, syncs[q.id].confirmed);
  const failedHere = syncs[q.id].status === "failed";

  async function trySubmit() {
    if (submittedRef.current || lockedRef.current) return;
    lockedRef.current = true;
    setChecking(true);
    // Never build the message from stale state: send waiting changes, retry failed saves and
    // let every save on its way settle first (T2-qbank-15).
    await flush(15_000, true);
    lockedRef.current = false;
    setChecking(false);
    if (submittedRef.current) return; // the timer or a closed attempt submitted meanwhile

    const now = syncRef.current;
    const ds = draftsRef.current;
    const notes = questions.flatMap((qq, i) => {
      const s = now[qq.id];
      const kept = describe(qq, s.confirmed);
      const instead = kept != null ? `Your last saved answer, ${kept}, will be graded instead.` : "It will be submitted with no answer.";
      if (unreadable(qq, ds[qq.id]))
        return [`Question ${i + 1}: "${(ds[qq.id]?.text ?? "").trim()}" isn't a number we can read (use a dot for decimals, e.g. 3.5). ${instead}`];
      if (s.status === "failed") return [`Question ${i + 1}: your newest answer couldn't be saved (check your connection). ${instead}`];
      if (s.status !== "synced")
        return [`Question ${i + 1}: your newest answer is still on its way to the server. If it arrives in time it is graded; otherwise ${kept != null ? `${kept} is graded` : "this question has no answer"}.`];
      return [];
    });
    const unanswered = questions.filter((qq, i) => !answered(qq, now[qq.id].confirmed) && !notes.some((n) => n.startsWith(`Question ${i + 1}:`))).length;
    if (notes.length === 0 && unanswered === 0) return submit(false);
    const anyUnsaved = questions.some((qq) => now[qq.id].status !== "synced");
    const lines = [
      ...notes,
      ...(unanswered > 0 ? [`${unanswered} ${notes.length ? "other " : ""}question(s) unanswered.`] : []),
      anyUnsaved ? "Submit anyway? OK submits now. Cancel goes back and tries saving again." : "Submit anyway?",
    ];
    if (confirm(lines.join("\n\n"))) submit(false);
    else if (anyUnsaved) retryFailed(); // "Try again"
  }

  const statusText = busy > 0 ? "Saving…" : failedNums.length === 0 && lastOk ? "Saved" : "";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_17rem] [&>*]:min-w-0">
      <Card className="relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-1 bg-surface-2" aria-hidden>
          <div className={`h-full transition-[width] duration-500 ${pct < 0.1 ? "bg-danger" : pct < 0.25 ? "bg-warning" : "bg-brand"}`} style={{ width: `${pct * 100}%` }} />
        </div>
        <div className="flex items-center justify-between text-sm text-muted">
          <span>Question {index + 1} of {questions.length}{q.points !== 1 ? ` · ${q.points} points` : ""}</span>
          {q.options.length > 0 && <span className="hidden items-center gap-1 text-xs sm:flex"><Keyboard className="size-3.5" /> 1–{q.options.length} to answer · ← → to move</span>}
        </div>
        <h2 key={q.id} className="mt-3 text-lg font-medium leading-snug">{q.prompt}</h2>
        {q.type === "multiple" && <p className="mt-1 text-sm text-muted">Select all that apply. All-or-nothing: you get the points only if you pick exactly the correct options.</p>}
        <fieldset className="mt-5 grid gap-2" disabled={submitting || checking}>
          <legend className="sr-only">{q.options.length ? "Options" : "Your answer"}</legend>
          {q.options.map((opt, k) => {
            const isPicked = q.type === "multiple" ? (draft?.indexes ?? []).includes(k) : draft?.index === k;
            return (
              <label
                key={`${q.id}-${k}`}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                  isPicked ? "border-accent bg-accent/10 shadow-sm" : "border-border hover:border-muted hover:bg-surface-2"
                }`}
              >
                <input type={q.type === "multiple" ? "checkbox" : "radio"} name={`q-${q.id}`} checked={isPicked} onChange={() => choose(q, k)} className="sr-only" />
                <span aria-hidden className={`grid size-7 shrink-0 place-items-center ${q.type === "multiple" ? "rounded-md" : "rounded-lg"} border text-xs font-semibold ${isPicked ? "bg-brand border-transparent text-white" : "border-border text-muted"}`}>
                  {k + 1}
                </span>
                <span>{opt}</span>
              </label>
            );
          })}
          {(q.type === "short_answer" || q.type === "numerical") && (
            <div className="grid gap-1.5 text-sm">
              <label className="grid gap-1.5">
                <span className="font-medium">{q.type === "numerical" ? "Your answer (a number)" : "Your answer"}</span>
                <Input
                  key={q.id}
                  value={draft?.text ?? ""}
                  inputMode={q.type === "numerical" ? "decimal" : "text"}
                  maxLength={q.type === "numerical" ? 40 : 500}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={showRefused || undefined}
                  aria-describedby={q.type === "numerical" ? `num-note-${q.id}` : undefined}
                  onChange={(e) => type(q, e.target.value)}
                  onBlur={(e) => type(q, e.target.value, true)}
                />
              </label>
              {q.type === "short_answer" && <span className="text-xs text-muted">Capital letters and extra spaces don&apos;t matter.</span>}
              {q.type === "numerical" && (
                <span id={`num-note-${q.id}`} className="text-xs" aria-live="polite">
                  {showRefused && (
                    <span className="text-danger">
                      Enter a number, e.g. 3.5 or 1,024 (use a dot for decimals). This isn&apos;t saved
                      {keptNumber != null ? `: your last saved answer, ${keptNumber}, still counts.` : ", so this question has no answer yet."}
                    </span>
                  )}
                </span>
              )}
            </div>
          )}
        </fieldset>
        {failedHere && (
          <p className="mt-3 text-sm text-danger">
            Couldn&apos;t save your newest answer to this question yet; it will be tried again.{" "}
            {keptNumber != null ? `Until it goes through, the answer that counts is ${keptNumber}.` : "Until it goes through, this question has no answer on the server."}
          </p>
        )}
        <div className="mt-6 flex items-center justify-between gap-3">
          <Button variant="secondary" onClick={() => setIndex((i) => i - 1)} disabled={index === 0}><ChevronLeft className="size-4" /> Previous</Button>
          <div className="min-w-0 flex-1 text-center text-xs">
            {failedNums.length > 0 && (
              <p role="alert" className="text-danger">
                Couldn&apos;t save {failedNums.length === 1 ? "question" : "questions"} {failedNums.join(", ")}. Check your connection; it will be tried again.
              </p>
            )}
            <p role="status" className="text-muted">{statusText}</p>
          </div>
          {index < questions.length - 1 ? (
            <Button variant="secondary" onClick={() => setIndex((i) => i + 1)}>Next <ChevronRight className="size-4" /></Button>
          ) : (
            <Button onClick={trySubmit} disabled={submitting || checking}>Finish</Button>
          )}
        </div>
      </Card>

      <aside className="space-y-4">
        <Card>
          <p className="text-sm text-muted">Time left</p>
          <p className={`mt-1 text-4xl font-semibold tabular-nums ${timeTone}`}>{formatClock(remaining)}</p>
        </Card>
        <Card>
          <p className="mb-3 text-sm text-muted">{answeredCount} of {questions.length} answered</p>
          <div className="grid grid-cols-5 gap-2">
            {questions.map((qq, i) => {
              const isDone = done(qq);
              const bad = unreadable(qq, drafts[qq.id]);
              const failed = syncs[qq.id].status === "failed";
              const warn = bad || failed;
              return (
                <button
                  key={qq.id}
                  onClick={() => setIndex(i)}
                  aria-label={`Go to question ${i + 1}${failed ? " (not saved)" : bad ? " (number not readable)" : isDone ? " (answered)" : ""}`}
                  aria-current={i === index ? "step" : undefined}
                  className={`relative aspect-square rounded-lg border text-sm tabular-nums transition ${i === index ? "border-accent font-semibold ring-2 ring-accent/30" : warn ? "border-danger" : "border-border"} ${isDone ? "bg-accent/15" : "hover:bg-surface-2"} ${warn ? "text-danger" : ""}`}
                >
                  {i + 1}
                  {warn && <span aria-hidden className="absolute right-1 top-0.5 text-[0.65rem] font-bold leading-none">!</span>}
                </button>
              );
            })}
          </div>
          {failedNums.length > 0 && <p className="mt-2 text-xs text-danger">! = couldn&apos;t save the newest answer yet</p>}
          {firstUnanswered >= 0 && (
            <button onClick={() => setIndex(firstUnanswered)} className="mt-3 text-xs text-accent hover:underline">Jump to first unanswered →</button>
          )}
          <Button className="mt-4 w-full" disabled={submitting || checking} onClick={trySubmit}>{submitting || checking ? "Submitting…" : "Submit"}</Button>
        </Card>
        <FocusToggle />
      </aside>
    </div>
  );
}

/** Counts down using the server's clock (corrected for device clock skew). */
function useCountdown(endsAtMs: number, serverNowMs: number) {
  const [skew] = useState(() => serverNowMs - Date.now());
  const [remaining, setRemaining] = useState(() => endsAtMs - serverNowMs);
  useEffect(() => {
    const id = setInterval(() => setRemaining(endsAtMs - (Date.now() + skew)), 500);
    return () => clearInterval(id);
  }, [endsAtMs, skew]);
  return Math.max(remaining, 0);
}

function formatClock(ms: number) {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Opt-in fullscreen focus mode. */
function FocusToggle() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  return (
    <Button variant="secondary" className="w-full" onClick={() => (on ? document.exitFullscreen() : document.documentElement.requestFullscreen())}>
      {on ? <><Minimize2 className="size-4" /> Exit focus mode</> : <><Maximize2 className="size-4" /> Focus mode</>}
    </Button>
  );
}
