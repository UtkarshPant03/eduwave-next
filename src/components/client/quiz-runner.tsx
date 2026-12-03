"use client";

import { ChevronLeft, ChevronRight, Keyboard, Maximize2, Minimize2 } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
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
 *  - failed: the newest change's last try didn't go through; it stays queued
 * `unsaved` is sticky: set when a try of the newest change fails and kept while it is retried
 * (status "saving" again), so the warnings, the "!" mark and the answered count don't flicker
 * and the alert isn't re-announced on every retry. Only a successful save of the newest change
 * (or a change that leaves nothing to send) clears it.
 *  - offline: no reply (network); retried on the next change, when the browser comes back
 *    online, every few seconds and before submitting
 *  - refused: the server answered and refused it; retrying the same payload can't help, so it
 *    is sent again only with the student's next change to that question
 *
 * One request per question at a time: a change made while that question's save is on its way
 * waits for the reply and is sent right after it, so the server always ends up holding the
 * newest change, whatever order the network or Next.js delivers requests in.
 */
type Sync = {
  status: "synced" | "pending" | "saving" | "failed";
  unsaved?: "offline" | "refused";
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

/** Waits for `p` or `ms`, whichever comes first, and clears the timer either way. */
async function within(p: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([p, new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.max(ms, 0))))]);
  } finally {
    clearTimeout(timer);
  }
}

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
 * Saving: every change is saved per question (typed answers after a short pause, or at once
 * when the field is left or the runner unmounts). A save that gets no reply stays queued and
 * is retried on the next change, when the browser comes back online, every few seconds, and
 * before submitting; one the server refuses waits for the student's next change to that
 * question. Until a save of the newest change succeeds the question stays marked unsaved
 * (retries don't clear the mark). Progress counts only answers the server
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
  // A "Saved" line only after a save succeeded (cleared by a refused number).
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
  // Questions with a request on its way (at most one each; see Sync).
  const flying = useRef(new Set<string>());
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Per question: a change waiting for the typing pause. Run early before submitting or leaving.
  const commits = useRef<Record<string, () => void>>({});
  // False while unmounted or hidden (React Activity cleans effects up when a page is navigated away from).
  const mounted = useRef(false);

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  useEffect(() => {
    mounted.current = true;
    const t = timers.current;
    const c = commits.current;
    return () => {
      mounted.current = false;
      // Leaving within the typing pause (browser Back, Alt+Left) sends the change instead of dropping it.
      for (const run of Object.values(c)) run();
      Object.values(t).forEach(clearTimeout);
    };
  }, []);

  const patch = useCallback((id: string, fn: (s: Sync) => Sync) => {
    const next = { ...syncRef.current, [id]: fn(syncRef.current[id]) };
    syncRef.current = next;
    setSyncs(next);
  }, []);

  /** Sends question `id`'s newest change, unless it is synced or a request for the question is already on its way (then it is sent when that reply arrives). */
  const send = useCallback(
    function sendNow(id: string) {
      const s = syncRef.current[id];
      if (!s?.payload || s.status === "saving" || s.status === "synced" || flying.current.has(id)) return;
      const { seq, payload, draft } = s;
      flying.current.add(id);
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
          if (seq === x.seq && x.status === "saving")
            y = ok ? { ...y, status: "synced", unsaved: undefined, payload: undefined, draft: undefined } : { ...y, status: "failed", unsaved: result ? "refused" : "offline" };
          return y;
        });
        flying.current.delete(id);
        if (ok) setLastOk(true);
        if (result && !result.ok && result.reason === "closed") setClosed(true);
        // A newer change made meanwhile waited for this reply: send it now (inside this promise,
        // so a flush waiting on it also waits for the follow-up).
        if (syncRef.current[id]?.status === "pending") sendNow(id);
      })();
      inflight.current.add(p);
      void p.finally(() => inflight.current.delete(p));
    },
    [patch],
  );

  /** Retries saves that got no reply (refused ones go again only with the next change to that question). */
  const retryFailed = useCallback(() => {
    for (const [id, s] of Object.entries(syncRef.current)) if (s.status === "failed" && s.unsaved !== "refused") send(id);
  }, [send]);

  /** Sends every change still waiting for its typing pause, optionally retries failed saves, and waits (up to capMs) for all saves on their way. */
  const flush = useCallback(
    async (capMs: number, retry: boolean) => {
      for (const id of Object.keys(commits.current)) commits.current[id]?.();
      if (retry) retryFailed();
      const until = Date.now() + capMs;
      while (inflight.current.size > 0 && Date.now() < until) {
        await within(Promise.allSettled([...inflight.current]), until - Date.now());
      }
    },
    [retryFailed],
  );

  /**
   * Submits for real. Used by the timer and when the attempt has closed, so it never asks anything.
   * Saves are given up to 4 s; Next.js runs Server Actions one at a time, so a save that hangs
   * still delays the submit until it returns (the server's deadline decides what counts).
   * If the submit request itself fails (offline), the runner stays usable and says so; an
   * automatic submit is tried again every 5 s.
   */
  const submit = useCallback(
    function submitNow(retry = true, auto = true) {
      if (submittedRef.current) return;
      submittedRef.current = true;
      startSubmit(async () => {
        await flush(4000, retry);
        try {
          await submitAttempt(quizId);
        } catch (err) {
          unstable_rethrow(err);
          submittedRef.current = false;
          toast.error(auto ? "Couldn't submit: no connection. Trying again…" : "Couldn't submit: check your connection and press Submit again. Your answers stay on this page.", { id: "submit-failed" });
          if (auto) setTimeout(() => mounted.current && submitNow(true, true), 5000);
        }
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

  // A save that got no reply is retried when the browser comes back online and every few seconds.
  const anyFailed = Object.values(syncs).some((s) => s.unsaved === "offline");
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
        patch(id, (x) => (made ? { ...x, payload: made.payload, draft: made.draft } : { ...x, status: "synced", unsaved: undefined }));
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

  // Counted as answered only when the server confirmed an answer AND the newest change isn't
  // unsaved (failed, also while it is being retried) or refused by the runner.
  const done = (qq: RunnerQuestion) => answered(qq, syncs[qq.id].confirmed) && !syncs[qq.id].unsaved && !unreadable(qq, drafts[qq.id]);
  const answeredCount = questions.filter(done).length;
  const numsWhere = (pred: (s: Sync) => boolean) => questions.flatMap((qq, i) => (pred(syncs[qq.id]) ? [i + 1] : []));
  const failedNums = numsWhere((s) => Boolean(s.unsaved));
  const offlineNums = numsWhere((s) => s.unsaved === "offline");
  const refusedNums = numsWhere((s) => s.unsaved === "refused");
  const listNums = (nums: number[]) => `${nums.length === 1 ? "question" : "questions"} ${nums.join(", ")}`;
  // Stays mounted with changing text, so it is announced when the set of unsaved questions changes, not on every retry.
  const alertText = [
    offlineNums.length ? `Couldn't save ${listNums(offlineNums)}. Check your connection; it will be tried again.` : "",
    refusedNums.length ? `Couldn't save ${listNums(refusedNums)}: the server didn't accept the answer. Change it to try again.` : "",
  ].filter(Boolean).join(" ");
  const pct = remaining / totalMs;
  const timeTone = pct < 0.1 ? "text-danger" : pct < 0.25 ? "text-warning" : "";
  const firstUnanswered = questions.findIndex((qq) => !done(qq));
  const draft = drafts[q.id];
  const showRefused = Boolean(refused[q.id]) && unreadable(q, draft);
  const keptNumber = describe(q, syncs[q.id].confirmed);
  const unsavedHere = syncs[q.id].unsaved;
  const saveNoteId = `save-note-${q.id}`;
  const describedBy = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;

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
    if (!mounted.current) return; // the student left the quiz meanwhile: no dialog over another page

    const now = syncRef.current;
    const ds = draftsRef.current;
    const notes = questions.flatMap((qq, i) => {
      const s = now[qq.id];
      const kept = describe(qq, s.confirmed);
      const instead = kept != null ? `Your last saved answer, ${kept}, will be graded instead.` : "It will be submitted with no answer.";
      if (unreadable(qq, ds[qq.id]))
        return [`Question ${i + 1}: "${(ds[qq.id]?.text ?? "").trim()}" isn't a number we can read (use a dot for decimals, e.g. 3.5). ${instead}`];
      if (s.unsaved === "refused") return [`Question ${i + 1}: the server didn't accept your newest answer. ${instead}`];
      if (s.unsaved) return [`Question ${i + 1}: your newest answer couldn't be saved (check your connection). ${instead}`];
      if (s.status !== "synced")
        return [`Question ${i + 1}: your newest answer is still on its way to the server. If it arrives in time it is graded; otherwise ${kept != null ? `${kept} is graded` : "this question has no answer"}.`];
      return [];
    });
    const unanswered = questions.filter((qq, i) => !answered(qq, now[qq.id].confirmed) && !notes.some((n) => n.startsWith(`Question ${i + 1}:`))).length;
    if (notes.length === 0 && unanswered === 0) return submit(false, false);
    // Saves that Cancel can try again (a refused one goes again only with a new change).
    const anyUnsaved = questions.some((qq) => now[qq.id].status !== "synced" && now[qq.id].unsaved !== "refused");
    const lines = [
      ...notes,
      ...(unanswered > 0 ? [`${unanswered} ${notes.length ? "other " : ""}question(s) unanswered.`] : []),
      anyUnsaved ? "Submit anyway? OK submits now. Cancel goes back and tries saving again." : "Submit anyway?",
    ];
    if (confirm(lines.join("\n\n"))) submit(false, false);
    else if (anyUnsaved) retryFailed(); // "Try again"
  }

  // "Saving…" only for first tries: retries of an unsaved answer don't flip the line (the alert covers them).
  const savingNow = questions.some((qq) => {
    const s = syncs[qq.id];
    return !s.unsaved && (s.status === "saving" || (s.status === "pending" && Boolean(s.payload)));
  });
  const statusText = savingNow ? "Saving…" : failedNums.length === 0 && lastOk ? "Saved" : "";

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
        <fieldset className="mt-5 grid gap-2" disabled={submitting || checking} aria-describedby={describedBy(Boolean(unsavedHere) && saveNoteId)}>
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
                <input type={q.type === "multiple" ? "checkbox" : "radio"} name={`q-${q.id}`} checked={isPicked} onChange={() => choose(q, k)} aria-describedby={describedBy(Boolean(unsavedHere) && saveNoteId)} className="sr-only" />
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
                  aria-describedby={describedBy(q.type === "numerical" && `num-note-${q.id}`, Boolean(unsavedHere) && saveNoteId)}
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
        {unsavedHere && (
          <p id={saveNoteId} className="mt-3 text-sm text-danger">
            {unsavedHere === "refused"
              ? "The server didn't accept your newest answer to this question; change it to try again. "
              : "Couldn't save your newest answer to this question yet; it will be tried again. "}
            {keptNumber != null ? `Until it goes through, the answer that counts is ${keptNumber}.` : "Until it goes through, this question has no answer on the server."}
          </p>
        )}
        <div className="mt-6 flex items-center justify-between gap-3">
          <Button variant="secondary" onClick={() => setIndex((i) => i - 1)} disabled={index === 0}><ChevronLeft className="size-4" /> Previous</Button>
          <div className="min-w-0 flex-1 text-center text-xs">
            <p role="alert" className="text-danger">{alertText}</p>
            <p role="status" className="text-muted">{statusText}</p>
          </div>
          {index < questions.length - 1 ? (
            <Button variant="secondary" onClick={() => setIndex((i) => i + 1)}>Next <ChevronRight className="size-4" /></Button>
          ) : (
            <Button onClick={trySubmit} disabled={submitting} aria-disabled={checking || undefined} className={checking ? "cursor-wait opacity-60" : undefined}>Finish</Button>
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
              const failed = Boolean(syncs[qq.id].unsaved);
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
          {/* While answers are checked the button stays focusable (aria-disabled), so focus returns to it after the confirm. */}
          <Button className={`mt-4 w-full ${checking ? "cursor-wait opacity-60" : ""}`} disabled={submitting} aria-disabled={checking || undefined} onClick={trySubmit}>
            {submitting ? "Submitting…" : checking ? "Checking answers…" : "Submit"}
          </Button>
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
