"use client";

import { CheckCheck, FileText, ImageIcon, Lock, LockOpen, Paperclip, SendHorizontal, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteDoubtMessage, lockDoubt, resolveDoubt, sendDoubtMessage, startDoubt, unlockDoubt } from "@/app/actions/doubts";
import { ActionForm } from "@/components/action-form";
import { Dialog } from "@/components/client/dialog";
import { Button, Field, FormMessage, Input, Textarea } from "@/components/ui";
import { DOUBT_ACCEPT, DOUBT_MAX_ATTACHMENTS, DOUBT_MAX_BODY, DOUBT_POLL, DOUBT_SUBJECT_MAX, doubtAttachmentAllowed, nextPollDelay } from "@/lib/doubts";
import type { FormState } from "@/lib/form";

export type PickerOption = { id: string; kind: "resource" | "assignment" | "quiz" | "live"; title: string; section: string };

const KIND_LABEL: Record<PickerOption["kind"], string> = { resource: "Material", assignment: "Assignment", quiz: "Quiz", live: "Live class" };
const MAX_BYTES = 8 * 1024 * 1024;

/** "Link a course item": the course's items the student can currently see, grouped by section. */
function ItemPicker({ items, value, onChange, id }: { items: PickerOption[]; value: string; onChange: (v: string) => void; id: string }) {
  const sections = [...new Set(items.map((i) => i.section))];
  return (
    <select
      id={id}
      name="itemId"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-w-0 rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-[var(--ring)] sm:w-64"
    >
      <option value="">No course item</option>
      {sections.map((s) => (
        <optgroup key={s} label={s}>
          {items
            .filter((i) => i.section === s)
            .map((i) => (
              <option key={i.id} value={i.id}>
                {KIND_LABEL[i.kind]}: {i.title}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

/**
 * The message composer: Markdown text, up to 3 images/PDFs and an optional course item.
 * `start` = the form that opens a new doubt (with a subject); `reply` = the composer under a
 * conversation, sticky at the bottom and kept above the on-screen keyboard.
 */
export function DoubtComposer({
  mode,
  courseId,
  conversationId,
  items,
  initialItemId = "",
}: {
  mode: "start" | "reply";
  courseId: string;
  conversationId?: string;
  items: PickerOption[];
  initialItemId?: string;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(mode === "start" ? startDoubt : sendDoubtMessage, undefined);
  const [files, setFiles] = useState<File[]>([]);
  const [itemId, setItemId] = useState(initialItemId);
  const [localError, setLocalError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const handled = useRef<FormState>(undefined);
  const uid = mode === "start" ? "doubt-new" : "doubt-reply";

  // Clear the composer after a successful send (the new message appears in the list).
  useEffect(() => {
    if (!state?.success || handled.current === state) return;
    handled.current = state;
    formRef.current?.reset();
    setFiles([]);
    setItemId("");
  }, [state]);

  // Phones: keep the sticky composer above the on-screen keyboard (visual viewport).
  useEffect(() => {
    if (mode !== "reply" || typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const place = () => {
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      if (boxRef.current) boxRef.current.style.bottom = `${covered}px`;
    };
    vv.addEventListener("resize", place);
    vv.addEventListener("scroll", place);
    return () => {
      vv.removeEventListener("resize", place);
      vv.removeEventListener("scroll", place);
    };
  }, [mode]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    if (fileRef.current) fileRef.current.value = "";
    const wrong = next.find((f) => !doubtAttachmentAllowed(f.name));
    if (wrong) return setLocalError(`${wrong.name}: attach images (PNG, JPEG, WebP) or PDFs only.`);
    if (next.length > DOUBT_MAX_ATTACHMENTS) return setLocalError(`You can attach at most ${DOUBT_MAX_ATTACHMENTS} files to a message.`);
    if (next.reduce((s, f) => s + f.size, 0) > MAX_BYTES) return setLocalError("Files sent together must be 8 MB or smaller in total.");
    setLocalError(null);
    setFiles(next);
  }

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    data.delete("files");
    for (const f of files) data.append("files", f);
    startTransition(() => formAction(data));
  }

  const shown: FormState = localError ? { error: localError } : state?.error ? state : undefined;
  const attachments = (
    <>
      <input ref={fileRef} id={`${uid}-files`} type="file" multiple accept={DOUBT_ACCEPT} className="peer sr-only" onChange={(e) => addFiles(e.target.files)} />
      <label
        htmlFor={`${uid}-files`}
        className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm font-medium hover:bg-surface-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      >
        <Paperclip className="size-4" aria-hidden /> Attach files
      </label>
    </>
  );
  const fileList = files.length > 0 && (
    <ul className="flex flex-wrap gap-2" aria-label="Files to send">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-lg border border-border bg-surface-2 py-1 pl-2 pr-1 text-xs">
          {f.type.startsWith("image/") ? <ImageIcon className="size-3.5 text-muted" aria-hidden /> : <FileText className="size-3.5 text-muted" aria-hidden />}
          <span className="max-w-40 truncate">{f.name}</span>
          <button type="button" onClick={() => setFiles(files.filter((_, k) => k !== i))} className="grid size-6 place-items-center rounded hover:bg-surface" aria-label={`Remove ${f.name}`}>
            <X className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
  const hint = "Supports **bold**, *italic*, `code`, ``` code blocks, lists and links. Images (PNG, JPEG, WebP) and PDFs, up to 3.";
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && formRef.current) {
      e.preventDefault();
      submit(formRef.current);
    }
  };

  if (mode === "start") {
    return (
      <form
        ref={formRef}
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit(e.currentTarget);
        }}
      >
        <input type="hidden" name="courseId" value={courseId} />
        <Field label="Subject" hint="A few words, e.g. “Lab 5: load factor after resizing”.">
          <Input name="subject" required minLength={3} maxLength={DOUBT_SUBJECT_MAX} autoComplete="off" />
        </Field>
        <Field label="Your question" hint={hint}>
          <Textarea name="body" rows={6} maxLength={DOUBT_MAX_BODY} onKeyDown={onKeyDown} />
        </Field>
        <div className="grid gap-1.5 text-sm">
          <label htmlFor={`${uid}-item`} className="font-medium">Link a course item</label>
          <ItemPicker id={`${uid}-item`} items={items} value={itemId} onChange={setItemId} />
          <span className="text-xs text-muted">Optional: the assignment, quiz or material your doubt is about.</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">{attachments}{fileList}</div>
        <FormMessage state={shown} />
        <div>
          <Button type="submit" disabled={pending}>
            <SendHorizontal className="size-4" aria-hidden /> {pending ? "Sending…" : "Send doubt"}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div ref={boxRef} className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-border bg-surface px-4 py-3 shadow-card-lg sm:mx-0 sm:rounded-xl sm:border">
      <form
        ref={formRef}
        className="grid gap-2"
        aria-label="Reply"
        onSubmit={(e) => {
          e.preventDefault();
          submit(e.currentTarget);
        }}
      >
        <input type="hidden" name="conversationId" value={conversationId} />
        <label htmlFor={`${uid}-body`} className="sr-only">Write your message</label>
        <Textarea
          id={`${uid}-body`}
          name="body"
          rows={2}
          maxLength={DOUBT_MAX_BODY}
          placeholder="Write your message…"
          className="min-h-16 resize-y"
          onKeyDown={onKeyDown}
          aria-describedby={`${uid}-hint`}
        />
        <p id={`${uid}-hint`} className="sr-only">{hint} Press Control and Enter to send.</p>
        {fileList}
        <FormMessage state={shown} />
        <div className="flex flex-wrap items-center gap-2">
          {attachments}
          <label htmlFor={`${uid}-item`} className="sr-only">Link a course item</label>
          <ItemPicker id={`${uid}-item`} items={items} value={itemId} onChange={setItemId} />
          <Button type="submit" disabled={pending} className="ml-auto">
            <SendHorizontal className="size-4" aria-hidden /> {pending ? "Sending…" : "Send"}
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * Keeps an open conversation up to date without a reload: polls a small fingerprint (every 4 s,
 * slowing to 20 s while nothing changes, once a minute while the tab is hidden) and refreshes the
 * page when it changed. New messages are announced by the message list (role="log", polite).
 */
export function DoubtLiveUpdates({ conversationId, version }: { conversationId: string; version: string }) {
  const router = useRouter();
  const current = useRef(version);
  useEffect(() => {
    current.current = version;
  }, [version]);

  useEffect(() => {
    let delay: number = DOUBT_POLL.minMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      const hidden = document.visibilityState !== "visible";
      let changed = false;
      if (!hidden) {
        try {
          const res = await fetch(`/api/doubts/${conversationId}`, { cache: "no-store" });
          if (res.ok) {
            const { version: v } = (await res.json()) as { version: string | null };
            if (v && v !== current.current) {
              changed = true;
              current.current = v;
              startTransition(() => router.refresh());
            }
          }
        } catch {}
      }
      delay = nextPollDelay(delay, changed, hidden);
      if (!stopped) timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      delay = DOUBT_POLL.minMs;
      timer = setTimeout(tick, 0);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [conversationId, router]);
  return null;
}

/** Scrolls to the newest message when the conversation opens (focus is never moved). */
export function ScrollToLatest() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "end" });
  }, []);
  return <span ref={ref} aria-hidden className="block scroll-mb-56" />;
}

/** Shown on the sender's own message while it can still be deleted (5 minutes). */
export function DeleteDoubtMessage({ conversationId, messageId, msLeft }: { conversationId: string; messageId: string; msLeft: number }) {
  const [visible, setVisible] = useState(msLeft > 0);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (msLeft <= 0) return;
    const t = setTimeout(() => setVisible(false), msLeft);
    return () => clearTimeout(t);
  }, [msLeft]);
  if (!visible) return null;
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        confirm("Delete this message? It will show as “Message deleted”. You can only do this within 5 minutes of sending it.") &&
        start(async () => {
          const r = await deleteDoubtMessage(conversationId, messageId);
          if (r?.error) toast.error(r.error);
        })
      }
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-danger/10 hover:text-danger"
    >
      <Trash2 className="size-3" aria-hidden /> Delete
    </button>
  );
}

export function ResolveDoubtButton({ conversationId }: { conversationId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await resolveDoubt(conversationId);
          if (r?.error) toast.error(r.error);
          else if (r?.success) toast.success(r.success);
        })
      }
    >
      <CheckCheck className="size-3.5" aria-hidden /> Mark as resolved
    </Button>
  );
}

/** Staff: lock with a reason (the conversation becomes read-only), or unlock. */
export function LockDoubtControls({ conversationId, locked }: { conversationId: string; locked: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  if (locked) {
    return (
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await unlockDoubt(conversationId);
            if (r?.error) toast.error(r.error);
            else if (r?.success) toast.success(r.success);
          })
        }
      >
        <LockOpen className="size-3.5" aria-hidden /> Unlock
      </Button>
    );
  }
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Lock className="size-3.5" aria-hidden /> Lock
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Lock this doubt">
        <p className="mb-4 text-sm text-muted">A locked doubt is read-only: nobody can send messages or change its status until a member of the course staff unlocks it. The student sees the reason.</p>
        <ActionForm
          action={async (s: FormState, d: FormData) => {
            const r = await lockDoubt(s, d);
            if (r?.success) setOpen(false);
            return r;
          }}
          submitLabel="Lock doubt"
        >
          <input type="hidden" name="conversationId" value={conversationId} />
          <Field label="Reason">
            <Textarea name="reason" required minLength={3} maxLength={500} rows={3} />
          </Field>
        </ActionForm>
      </Dialog>
    </>
  );
}
