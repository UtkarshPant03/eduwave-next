"use client";

import { FileUp, Paperclip } from "lucide-react";
import { useRef, useState } from "react";
import { submitAssignment } from "@/app/actions/student";
import { ActionForm } from "@/components/action-form";
import { buttonClass, cx, Field, Textarea } from "@/components/ui";
import { formatBytes } from "@/lib/format";

type CurrentFile = { id: string; name: string; size: number };

/**
 * Submit or resubmit. Each submission creates a new version; files of the latest version
 * can be kept (ticked) and new ones added, up to the assignment's maximum. Files chosen
 * together must fit the request limit, checked here so the browser never sends a request
 * the server would refuse.
 */
export function SubmissionForm({
  assignmentId,
  defaultText,
  currentFiles,
  maxFiles,
  maxBytes,
  accept,
  resubmit,
}: {
  assignmentId: string;
  defaultText: string;
  currentFiles: CurrentFile[];
  maxFiles: number;
  maxBytes: number;
  accept: string;
  resubmit: boolean;
}) {
  // Files the student unticked. Tracked this way (not as "kept") so a new latest version,
  // arriving after a successful submit, starts with all of its files ticked.
  const [dropped, setDropped] = useState<Set<string>>(() => new Set());
  const [chosen, setChosen] = useState<{ name: string; size: number }[]>([]);
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string>();
  // A new latest version arrived (successful submit): start over from its files.
  const signature = currentFiles.map((f) => f.id).join(",");
  const [shownFor, setShownFor] = useState(signature);
  if (shownFor !== signature) {
    setShownFor(signature);
    setDropped(new Set());
    setChosen([]);
    setProblem(undefined);
  }
  const fileInput = useRef<HTMLInputElement>(null);
  const keep = new Set(currentFiles.filter((f) => !dropped.has(f.id)).map((f) => f.id));
  const slots = maxFiles - keep.size;
  // One-file assignments keep the pre-4.5 behaviour: choosing a new file replaces the attached
  // one (it is unticked automatically), so the picker never locks.
  const replaceMode = maxFiles === 1 && currentFiles.length > 0;
  const pickable = replaceMode ? 1 : slots;
  const limitText = `${maxFiles === 1 ? "1 file" : `Up to ${maxFiles} files`} · ${formatBytes(maxBytes)} in total per upload · PDF, images, Office documents, TXT, CSV`;

  return (
    <ActionForm action={submitAssignment} submitLabel={resubmit ? "Update submission" : "Submit assignment"}>
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <Field label="Online text" hint="Optional if you attach a file. Supports Markdown.">
        <Textarea name="text" defaultValue={defaultText} rows={6} maxLength={50000} />
      </Field>
      {currentFiles.length > 0 && (
        <fieldset className="grid gap-1.5 text-sm">
          <legend className="mb-1 font-medium">Files in your latest version</legend>
          {currentFiles.map((f) => (
            <label key={f.id} className="flex min-h-11 items-center gap-2.5 sm:min-h-9">
              <input
                type="checkbox"
                name="keep"
                value={f.id}
                checked={keep.has(f.id)}
                onChange={(e) => {
                  const next = new Set(dropped);
                  if (e.target.checked) next.delete(f.id);
                  else next.add(f.id);
                  setDropped(next);
                  // Keeping the old file again on a one-file assignment drops the chosen replacement.
                  if (replaceMode && e.target.checked && chosen.length) {
                    if (fileInput.current) fileInput.current.value = "";
                    setChosen([]);
                    setProblem(undefined);
                  }
                }}
                className="size-5 shrink-0 accent-primary"
              />
              Keep {f.name} <span className="text-xs text-muted">{formatBytes(f.size)}</span>
            </label>
          ))}
          <span className="text-xs text-muted">Unticked files are left out of the new version. Earlier versions always keep their files.</span>
        </fieldset>
      )}
      {/* Drop zone (DESIGN_PLAN.md §5.4): at least 120 px, a visible "Choose files" button
          shape, and the one real file input stretched over it, so a click, a tap, the keyboard
          or a drop all reach the same input. The ring is drawn on the zone. */}
      <label
        onDragEnter={() => setDragging(true)}
        onDragLeave={() => setDragging(false)}
        onDrop={() => setDragging(false)}
        className={cx(
          "relative grid min-h-[7.5rem] cursor-pointer place-items-center gap-1.5 rounded-card border-2 border-dashed px-4 py-5 text-center text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:[outline-style:solid] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70",
          dragging ? "border-primary bg-primary-tint" : "border-border-input bg-surface hover:border-primary hover:bg-surface-2",
        )}
      >
        <FileUp className="size-6 text-primary-ink" aria-hidden />
        <span className="font-medium">
          {chosen.length ? `${chosen.length === 1 ? "1 file" : `${chosen.length} files`} chosen` : replaceMode ? "Replace attached file (optional)" : slots <= 0 ? "File limit reached: untick a file to replace it" : maxFiles === 1 ? "Attach a file (optional)" : `Attach files (optional, ${slots} more allowed)`}
        </span>
        {pickable > 0 && <span aria-hidden className={cx(buttonClass("secondary", "sm"), "pointer-events-none")}>Choose files</span>}
        <span className="text-xs text-muted">{limitText}</span>
        {replaceMode && <span className="text-xs text-muted">Choosing a new file replaces the attached one.</span>}
        <input
          ref={fileInput}
          type="file"
          name="files"
          multiple={maxFiles > 1}
          accept={accept}
          disabled={pickable <= 0}
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            const total = list.reduce((s, f) => s + f.size, 0);
            const issue =
              list.length > pickable
                ? `You can add ${pickable} more file${pickable === 1 ? "" : "s"} (the limit is ${maxFiles}).`
                : total > maxBytes
                  ? `Files chosen together must be ${formatBytes(maxBytes)} or smaller (these are ${formatBytes(total)}).`
                  : undefined;
            setProblem(issue);
            if (issue) {
              e.target.value = "";
              setChosen([]);
              // The refused pick leaves the input empty. If it replaced a valid replacement, that
              // replacement (which had unticked the attached file) is gone too, so keep the attached
              // file again: an empty input must never submit a version without it (T2-assign-4).
              // A file the student unticked by hand (no replacement chosen) stays unticked.
              if (replaceMode && chosen.length) setDropped(new Set());
            } else {
              setChosen(list.map((f) => ({ name: f.name, size: f.size })));
              // The replacement takes the only slot: leave the attached file out of the new version.
              // Clearing the choice again (an empty pick) keeps the attached file instead.
              if (replaceMode) setDropped(list.length ? new Set(currentFiles.map((f) => f.id)) : new Set());
            }
          }}
          className="absolute inset-0 size-full cursor-pointer opacity-0 focus-visible:outline-none disabled:cursor-not-allowed"
        />
      </label>
      {chosen.length > 0 && (
        <ul aria-label="Files chosen for this version" className="flex flex-wrap gap-2">
          {chosen.map((f, i) => (
            <li key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1.5 rounded-control border border-border-strong bg-surface-2 px-2.5 py-1 text-sm">
              <Paperclip className="size-3.5 shrink-0 text-muted" aria-hidden />
              <span className="truncate">{f.name}</span>
              <span className="shrink-0 text-xs text-muted">· {formatBytes(f.size)}</span>
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      <p className="text-xs text-muted">
        You can update your submission until the deadline (or late window), unless it has been graded. Each update is saved as a new version; earlier versions stay visible to you and your instructors.
      </p>
    </ActionForm>
  );
}
