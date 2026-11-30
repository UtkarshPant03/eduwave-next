"use client";

import { AlertCircle, ArrowLeft, Check, ChevronLeft, ChevronRight, Maximize2, Minimize2, Timer } from "lucide-react";
import Link from "next/link";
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

const isChoice = (t: QuestionType) => t === "single" || t === "true_false";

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
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [savedAt, setSavedAt] = useState<string>();
  // Per question: the runner refused the box's text after the student paused or left it. The
  // warning stays with that question (saves on other questions don't replace it).
  const [refused, setRefused] = useState<Record<string, boolean>>({});
  // Per numerical question: the value the server holds now (what will be graded).
  const [savedNumber, setSavedNumber] = useState<Record<string, number | null>>(() => Object.fromEntries(questions.filter((q) => q.type === "numerical").map((q) => [q.id, q.response.number])));
  const [submitting, startSubmit] = useTransition();
  const remaining = useCountdown(endsAtMs, serverNowMs);
  const submittedRef = useRef(false);
  const warned = useRef(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A typed answer waiting for its debounce: sent before the attempt is submitted.
  const pendingSend = useRef<(() => Promise<void>) | undefined>(undefined);
  // The last save the runner tried: "Try again" repeats it after a failure.
  const lastSave = useRef<(() => Promise<unknown>) | undefined>(undefined);

  const submit = useCallback(() => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    clearTimeout(typingTimer.current);
    const flush = pendingSend.current;
    pendingSend.current = undefined;
    startSubmit(async () => {
      await flush?.();
      await submitAttempt(quizId);
    });
  }, [quizId]);

  // Auto-submit at zero, and a one-time warning at one minute left.
  useEffect(() => {
    if (remaining <= 0) submit();
    else if (remaining < 60_000 && !warned.current) {
      warned.current = true;
      toast.warning("1 minute left! Your answers are saved automatically.");
    }
  }, [remaining, submit]);

  // Screen readers hear the time once at 5 and once at 2 minutes left (only when the
  // countdown crosses them; never on load, never every second).
  const [announcement, setAnnouncement] = useState("");
  const lastRemaining = useRef(remaining);
  useEffect(() => {
    const crossed = ANNOUNCE_AT.find((t) => lastRemaining.current > t && remaining <= t);
    lastRemaining.current = remaining;
    if (crossed) setAnnouncement(`${crossed / MINUTE} minutes left in this quiz.`);
  }, [remaining]);

  const persist = useCallback(
    async (payload: Parameters<typeof saveAnswer>[0]) => {
      setSaveState("saving");
      try {
        const result: SaveAnswerResult = await saveAnswer(payload);
        if (result.ok) {
          setSaveState("saved");
          setSavedAt(clockTime.format(new Date()));
        } else if (result.reason === "closed") submit();
        else setSaveState("error");
        return result.ok;
      } catch {
        setSaveState("error");
        return false;
      }
    },
    [submit],
  );

  const choose = useCallback(
    (q: RunnerQuestion, displayIndex: number) => {
      if (q.type === "multiple") {
        const current = drafts[q.id]?.indexes ?? [];
        const next = current.includes(displayIndex) ? current.filter((i) => i !== displayIndex) : [...current, displayIndex].sort((a, b) => a - b);
        setDrafts((d) => ({ ...d, [q.id]: { indexes: next } }));
        lastSave.current = () => persist({ quizId, questionId: q.id, displayIndexes: next });
      } else {
        setDrafts((d) => ({ ...d, [q.id]: { index: displayIndex } }));
        lastSave.current = () => persist({ quizId, questionId: q.id, displayIndex });
      }
      void lastSave.current();
    },
    [drafts, persist, quizId],
  );

  /** Typed answers are saved shortly after the student stops typing (and on leaving the field). */
  const type = useCallback(
    (q: RunnerQuestion, text: string, immediate = false) => {
      setDrafts((d) => ({ ...d, [q.id]: { text } }));
      clearTimeout(typingTimer.current);
      const send = async () => {
        pendingSend.current = undefined;
        lastSave.current = send;
        if (q.type === "numerical") {
          const n = parseNumberInput(text);
          setRefused((r) => (Boolean(r[q.id]) === (n === undefined) ? r : { ...r, [q.id]: n === undefined }));
          if (n === undefined) return setSaveState("idle");
          if (await persist({ quizId, questionId: q.id, number: n })) setSavedNumber((m) => ({ ...m, [q.id]: n }));
        } else {
          await persist({ quizId, questionId: q.id, text });
        }
      };
      pendingSend.current = send;
      if (immediate) void send();
      else typingTimer.current = setTimeout(() => void send(), 700);
    },
    [persist, quizId],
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

  const answeredCount = questions.filter((qq) => answered(qq, drafts[qq.id])).length;
  const lowTime = remaining <= 2 * MINUTE;
  const firstUnanswered = questions.findIndex((qq) => !answered(qq, drafts[qq.id]));
  const draft = drafts[q.id];
  const showRefused = Boolean(refused[q.id]) && unreadable(q, draft);
  const keptNumber = savedNumber[q.id];
  const last = index === questions.length - 1;

  function trySubmit() {
    // A box the runner can't read is never submitted silently: name it and say what is graded.
    const notes = questions.flatMap((qq, i) => {
      if (!unreadable(qq, drafts[qq.id])) return [];
      const kept = savedNumber[qq.id];
      return [
        `Question ${i + 1}: "${(drafts[qq.id]?.text ?? "").trim()}" isn't a number we can read (use a dot for decimals, e.g. 3.5). ` +
          (kept != null ? `Your last saved answer, ${kept}, will be graded instead.` : "It will be submitted with no answer."),
      ];
    });
    const blank = questions.flatMap((qq, i) => (!answered(qq, drafts[qq.id]) && !unreadable(qq, drafts[qq.id]) ? [i + 1] : []));
    const unanswered = questions.length - answeredCount - notes.length;
    if (notes.length === 0 && unanswered === 0) return submit();
    const lines = [
      ...notes,
      ...(unanswered > 0 ? [`${unanswered} ${notes.length ? "other " : ""}question(s) unanswered (${blank.map((n) => `question ${n}`).join(", ")}).`] : []),
      "Submit anyway?",
    ];
    if (confirm(lines.join("\n\n"))) submit();
  }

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
            const done = answered(qq, drafts[qq.id]);
            const bad = unreadable(qq, drafts[qq.id]);
            const current = i === index;
            return (
              <li key={qq.id} className="flex">
                <button
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`Go to question ${i + 1}${done ? " (answered)" : bad ? " (number not readable)" : ""}`}
                  aria-current={current ? "step" : undefined}
                  className={cx(
                    "grid min-h-8 w-full place-items-center rounded-control text-floor font-semibold tabular-nums transition-colors lg:aspect-square lg:min-h-0 lg:text-sm",
                    // The current segment has a 2 px primary border (an inner surface line
                    // keeps it visible on a filled segment); the focus ring sits outside it.
                    done
                      ? cx("ew-seg-done bg-primary text-on-primary", current ? "border-2 border-primary shadow-[inset_0_0_0_2px_var(--surface)]" : "border border-transparent")
                      : bad
                        ? cx("border-danger bg-danger-tint text-danger-ink", current ? "border-2" : "border")
                        : cx("ew-seg bg-surface hover:bg-surface-2", current ? "border-2 border-primary text-foreground" : "border border-border-input text-muted"),
                  )}
                >
                  {i + 1}
                </button>
              </li>
            );
          })}
        </ol>
      </aside>

      <Card className="lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-semibold">Question {index + 1} of {questions.length}</p>
          <p className="text-xs text-muted">{q.points === 1 ? "1 point" : `${q.points} points`}</p>
        </div>
        <h2 key={q.id} className="mt-3 text-lg font-semibold leading-[1.45] [overflow-wrap:anywhere]">{q.prompt}</h2>
        <fieldset className="mt-4 grid min-w-0 gap-2.5" disabled={submitting}>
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
                  aria-describedby={q.type === "numerical" ? `num-note-${q.id}` : undefined}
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

        {/* Footer: save status, then Previous / Next. Above the phone tab bar while the
            question scrolls; static on short screens. Saves are silent; a failure is an alert. */}
        <div className="ew-sticky ew-quiz-foot -mx-4 mt-6 border-t border-border bg-surface px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 max-lg:sticky max-lg:bottom-0 sm:-mx-5 sm:px-5 lg:mx-0 lg:border-0 lg:px-0 lg:pb-0">
          {saveState === "error" ? (
            <div role="alert" className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-control border border-danger bg-danger-tint px-3 py-2 text-sm text-danger-ink">
              <AlertCircle className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">Couldn&apos;t save. Check your connection and try again.</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void lastSave.current?.()}>Try again</Button>
            </div>
          ) : (
            <p className="mb-2.5 flex min-h-5 items-center gap-1.5 text-xs text-muted">
              {saveState === "saving" && "Saving…"}
              {saveState === "saved" && (
                <>
                  <Check className="size-3.5 shrink-0 text-success" aria-hidden />
                  <span>Saved</span>
                  {savedAt && <span>· {savedAt}</span>}
                </>
              )}
            </p>
          )}
          <div className="flex gap-2.5">
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setIndex((i) => i - 1)} disabled={index === 0}>
              <ChevronLeft className="size-4" aria-hidden /> Previous
            </Button>
            {!last ? (
              <Button className="flex-[1.4] sm:ml-auto sm:flex-none" onClick={() => setIndex((i) => i + 1)}>
                Next question <ChevronRight className="size-4" aria-hidden />
              </Button>
            ) : (
              <Button className="flex-[1.4] sm:ml-auto sm:flex-none" onClick={trySubmit} disabled={submitting}>Finish</Button>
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
        <Button className="w-full" disabled={submitting} onClick={trySubmit}>{submitting ? "Submitting…" : "Submit"}</Button>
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
