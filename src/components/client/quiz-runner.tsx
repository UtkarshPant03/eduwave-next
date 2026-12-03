"use client";

import { AlertCircle, ArrowLeft, Check, ChevronLeft, ChevronRight, Maximize2, Minimize2, Timer } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveAnswer, submitAttempt, type SaveAnswerResult } from "@/app/actions/student";
import { Button, Card, cx, Input } from "@/components/ui";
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

const MINUTE = 60_000;
/** Spoken once each by the hidden status region (DESIGN_PLAN.md §5.3); the chip itself is silent. */
const ANNOUNCE_AT = [5 * MINUTE, 2 * MINUTE];
const clockTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short" });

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
 *
 * Layout (DESIGN_PLAN.md §5.3): a status bar (timer chip, answered count, question
 * segments) that stays at the top on phones and is the right rail on wide screens; the
 * question card with native radio/checkbox options in 56 px label cards; a footer with the
 * save status and Previous / Next that stays above the phone tab bar.
 */
export function QuizRunner({
  quizId,
  questions,
  endsAtMs,
  serverNowMs,
  leaveHref,
}: {
  quizId: string;
  questions: RunnerQuestion[];
  endsAtMs: number;
  serverNowMs: number;
  /** Where "Leave quiz" goes (the course page). */
  leaveHref?: string;
}) {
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
  const [savedAt, setSavedAt] = useState<string>();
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
        if (ok) {
          setLastOk(true);
          setSavedAt(clockTime.format(new Date()));
        }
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

  // Screen readers hear the time once at 5 and once at 2 minutes left (only when the
  // countdown crosses them; never on load, never every second).
  const [announcement, setAnnouncement] = useState("");
  const lastRemaining = useRef(remaining);
  useEffect(() => {
    const crossed = ANNOUNCE_AT.find((t) => lastRemaining.current > t && remaining <= t);
    lastRemaining.current = remaining;
    if (crossed) setAnnouncement(`${crossed / MINUTE} minutes left in this quiz.`);
  }, [remaining]);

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

  // Keyboard: ← → move between questions while focus is not in an answer control (a radio
  // group uses the arrows itself). No single-character shortcuts (WCAG 2.1.4; they also
  // collide with screen-reader quick keys), so the number keys no longer pick options.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (t instanceof HTMLElement && t.isContentEditable) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, questions.length - 1));
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [questions.length]);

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
  const lowTime = remaining <= 2 * MINUTE;
  const firstUnanswered = questions.findIndex((qq) => !done(qq));
  const draft = drafts[q.id];
  const showRefused = Boolean(refused[q.id]) && unreadable(q, draft);
  const keptNumber = describe(q, syncs[q.id].confirmed);
  const unsavedHere = syncs[q.id].unsaved;
  const saveNoteId = `save-note-${q.id}`;
  const describedBy = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;
  const last = index === questions.length - 1;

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

  const kindNote =
    q.type === "multiple" ? "Select all that apply." : isChoice(q.type) ? "Choose one." : q.type === "numerical" ? "Type a number." : "Type your answer.";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-6">
      {/* Status bar: sticky under the app header on phones (static on short screens, §4.11),
          the right rail from 1024 px. The chip is plain text: no aria-live, no flashing. */}
      <aside
        aria-label="Quiz progress"
        className="ew-sticky ew-quiz-bar sticky top-0 z-30 -mx-4 border-b border-border bg-surface px-4 py-2.5 sm:-mx-6 sm:px-6 lg:static lg:col-start-2 lg:row-start-1 lg:m-0 lg:self-start lg:rounded-card lg:border lg:p-5 lg:shadow-e1"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {leaveHref && (
            <Link href={leaveHref} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-control text-foreground hover:bg-surface-2 lg:hidden" aria-label="Leave quiz (the timer keeps running)">
              <ArrowLeft className="size-5" aria-hidden />
            </Link>
          )}
          <p
            className={cx(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold lg:text-base",
              lowTime ? "border-warning bg-warning-tint text-warning-ink" : "border-border-strong bg-surface-2 text-foreground",
            )}
          >
            <Timer className="size-4 shrink-0" aria-hidden /> Time left <span className="font-mono tabular-nums">{formatClock(remaining)}</span>
          </p>
          <p className="ml-auto text-xs text-muted lg:ml-0 lg:basis-full">{answeredCount} of {questions.length} answered</p>
        </div>
        <p role="status" className="sr-only">{announcement}</p>
        {/* Segments double as the question navigator: answered = primary fill, current = 2 px
            primary border, unanswered = 1 px input border, so every state is visible. */}
        <ol className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(2rem,1fr))] gap-1.5 lg:mt-4 lg:grid-cols-5">
          {questions.map((qq, i) => {
            const isDone = done(qq);
            const bad = unreadable(qq, drafts[qq.id]);
            const failed = Boolean(syncs[qq.id].unsaved);
            const warn = bad || failed;
            const current = i === index;
            return (
              <li key={qq.id} className="flex">
                <button
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`Go to question ${i + 1}${failed ? " (not saved)" : bad ? " (number not readable)" : isDone ? " (answered)" : ""}`}
                  aria-current={current ? "step" : undefined}
                  className={cx(
                    "relative grid min-h-8 w-full place-items-center rounded-control text-floor font-semibold tabular-nums transition-colors lg:aspect-square lg:min-h-0 lg:text-sm",
                    // The current segment has a 2 px primary border (an inner surface line
                    // keeps it visible on a filled segment); the focus ring sits outside it.
                    warn
                      ? cx("border-danger bg-danger-tint text-danger-ink", current ? "border-2" : "border")
                      : isDone
                        ? cx("ew-seg-done bg-primary text-on-primary", current ? "border-2 border-primary shadow-[inset_0_0_0_2px_var(--surface)]" : "border border-transparent")
                        : cx("ew-seg bg-surface hover:bg-surface-2", current ? "border-2 border-primary text-foreground" : "border border-border-input text-muted"),
                  )}
                >
                  {i + 1}
                  {warn && <span aria-hidden className="absolute right-0.5 top-0 text-floor font-bold leading-none">!</span>}
                </button>
              </li>
            );
          })}
        </ol>
        {failedNums.length > 0 && <p className="mt-2 text-xs text-danger-ink">! = couldn&apos;t save the newest answer yet</p>}
      </aside>

      <Card className="lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-semibold">Question {index + 1} of {questions.length}</p>
          <p className="text-xs text-muted">{q.points === 1 ? "1 point" : `${q.points} points`}</p>
        </div>
        <h2 key={q.id} className="mt-3 text-lg font-semibold leading-[1.45] [overflow-wrap:anywhere]">{q.prompt}</h2>
        <fieldset className="mt-4 grid min-w-0 gap-2.5" disabled={submitting || checking} aria-describedby={describedBy(Boolean(unsavedHere) && saveNoteId)}>
          <legend className={q.options.length ? "mb-2.5 text-sm text-muted" : "sr-only"}>
            {q.options.length ? kindNote : "Your answer"}
            {q.type === "multiple" && <span className="mt-0.5 block text-xs">All-or-nothing: you get the points only if you pick exactly the correct options.</span>}
          </legend>
          {q.options.map((opt, k) => {
            const isPicked = q.type === "multiple" ? (draft?.indexes ?? []).includes(k) : draft?.index === k;
            return (
              <label
                key={`${q.id}-${k}`}
                className={cx(
                  // Native inputs (arrow keys, Space and screen readers work as usual) in a
                  // 56 px card; the ring is drawn on the card with a 2 px surface gap (§4.9).
                  "flex min-h-14 cursor-pointer items-center gap-3 rounded-control px-4 py-2.5 text-read font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:[outline-style:solid]",
                  isPicked ? "border-2 border-primary bg-primary-tint px-[15px] py-[9px]" : "border border-border-input bg-surface hover:bg-surface-2",
                )}
              >
                <input
                  type={q.type === "multiple" ? "checkbox" : "radio"}
                  name={`q-${q.id}`}
                  checked={isPicked}
                  onChange={() => choose(q, k)}
                  aria-describedby={describedBy(Boolean(unsavedHere) && saveNoteId)}
                  className="size-5 shrink-0 accent-primary focus-visible:outline-none"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{opt}</span>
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
                  className="min-h-12 text-base"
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
          <p id={saveNoteId} className="mt-3 flex items-start gap-2 text-sm text-danger-ink">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {unsavedHere === "refused"
                ? "The server didn't accept your newest answer to this question; change it to try again. "
                : "Couldn't save your newest answer to this question yet; it will be tried again. "}
              {keptNumber != null ? `Until it goes through, the answer that counts is ${keptNumber}.` : "Until it goes through, this question has no answer on the server."}
            </span>
          </p>
        )}

        {/* Footer: save status, then Previous / Next. Above the phone tab bar while the
            question scrolls; static on short screens. Saves are silent; a failure is an alert. */}
        <div className="ew-sticky ew-quiz-foot -mx-4 mt-6 border-t border-border bg-surface px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 max-lg:sticky max-lg:bottom-0 sm:-mx-5 sm:px-5 lg:mx-0 lg:border-0 lg:px-0 lg:pb-0">
          {/* Always mounted, so a change of its text is announced (not every retry). */}
          <div role="alert" className="[&:not(:empty)]:mb-2.5">
            {alertText && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-control border border-danger bg-danger-tint px-3 py-2 text-sm text-danger-ink">
                <AlertCircle className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">{alertText}</span>
                {offlineNums.length > 0 && <Button type="button" variant="secondary" size="sm" onClick={retryFailed}>Try again</Button>}
              </div>
            )}
          </div>
          <p role="status" className="mb-2.5 flex min-h-5 items-center gap-1.5 text-xs text-muted">
            {statusText === "Saving…" && "Saving…"}
            {statusText === "Saved" && (
              <>
                <Check className="size-3.5 shrink-0 text-success" aria-hidden />
                <span>Saved</span>
                {savedAt && <span>· {savedAt}</span>}
              </>
            )}
          </p>
          <div className="flex gap-2.5">
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setIndex((i) => i - 1)} disabled={index === 0}>
              <ChevronLeft className="size-4" aria-hidden /> Previous
            </Button>
            {!last ? (
              <Button className="flex-[1.4] sm:ml-auto sm:flex-none" onClick={() => setIndex((i) => i + 1)}>
                Next question <ChevronRight className="size-4" aria-hidden />
              </Button>
            ) : (
              <Button className={cx("flex-[1.4] sm:ml-auto sm:flex-none", checking && "cursor-wait opacity-60")} onClick={trySubmit} disabled={submitting} aria-disabled={checking || undefined}>Finish</Button>
            )}
          </div>
        </div>
      </Card>

      <div className="space-y-3 lg:col-start-2 lg:row-start-2">
        {firstUnanswered >= 0 && (
          <button type="button" onClick={() => setIndex(firstUnanswered)} className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4 lg:min-h-0">
            Jump to first unanswered
          </button>
        )}
        <p className="text-xs text-muted">Before you submit, any unanswered questions are listed.</p>
        {/* While answers are checked the button stays focusable (aria-disabled), so focus returns to it after the confirm. */}
        <Button className={cx("w-full", checking && "cursor-wait opacity-60")} disabled={submitting} aria-disabled={checking || undefined} onClick={trySubmit}>
          {submitting ? "Submitting…" : checking ? "Checking answers…" : "Submit"}
        </Button>
        <FocusToggle />
      </div>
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
      {on ? <><Minimize2 className="size-4" aria-hidden /> Exit focus mode</> : <><Maximize2 className="size-4" aria-hidden /> Focus mode</>}
    </Button>
  );
}
