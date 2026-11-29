"use client";

import { Check, CloudOff, ImageUp, Loader2, Radio, Users, WifiOff } from "lucide-react";
import dynamic from "next/dynamic";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { publishBoardSnapshot, renameBoard, saveBoard, setBoardStudentAccess, shareBoard } from "@/app/actions/boards";
import { Button, FormMessage, Input, Select } from "@/components/ui";
import type { Scene } from "./excalidraw-canvas";
import type { CollabStatus } from "./whiteboard-collab";

// Excalidraw touches `window`, so it must only load in the browser.
const ExcalidrawCanvas = dynamic(() => import("./excalidraw-canvas"), {
  ssr: false,
  loading: () => <div className="grid flex-1 place-items-center rounded-xl border border-border text-sm text-muted">Loading whiteboard…</div>,
});

const SAVE_DELAY_MS = 1500;

/** 5.1: what the editor needs to know about a course board. */
export type CourseBoardInfo = {
  studentAccess: "view" | "edit";
  /** Staff with course.manage: change student access, publish snapshots. */
  canManage: boolean;
  /** The relay is configured: collaborate live. */
  live: boolean;
  sections: { id: string; title: string }[];
};

function CollabBadge({ status }: { status: CollabStatus }) {
  const base = "flex items-center gap-1.5 text-xs text-muted";
  if (status.state === "live")
    return (
      <span className={base} title={status.people.join(", ")}>
        <Radio className="size-3.5 text-success" aria-hidden /> Live: {status.people.length === 1 ? "only you" : `${status.people.length} people`}
      </span>
    );
  if (status.state === "connecting") return <span className={base}><Loader2 className="size-3.5 animate-spin" aria-hidden /> Connecting…</span>;
  if (status.state === "offline") return <span className={base}><WifiOff className="size-3.5 text-warning" aria-hidden /> Not live: reconnecting</span>;
  if (status.state === "refused") return <span className={base}><WifiOff className="size-3.5 text-danger" aria-hidden /> Not live: {status.reason}</span>;
  return null;
}

export function BoardEditor({
  boardId,
  title,
  initialScene,
  readOnly,
  canRename = !readOnly,
  classes,
  sharedClassId,
  courseBoard = null,
}: {
  boardId: string;
  title: string;
  initialScene: Scene;
  readOnly: boolean;
  /** Personal boards: the owner. Course boards: staff with course.manage. */
  canRename?: boolean;
  classes: { id: string; name: string }[];
  sharedClassId: string | null;
  courseBoard?: CourseBoardInfo | null;
}) {
  const [status, setStatus] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const [collab, setCollab] = useState<CollabStatus>({ state: courseBoard?.live ? "connecting" : "off" });
  const [share, setShare] = useState(sharedClassId ?? "");
  const [access, setAccess] = useState(courseBoard?.studentAccess ?? "view");
  const [, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVersion = useRef<number | null>(null);
  const latest = useRef<Scene | null>(null);
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  // The relay can withdraw drawing rights (board made view-only) before the page is reloaded.
  const locked = readOnly || (collab.state === "live" && !collab.edit);

  function onSceneChange(scene: Scene, version: number, local: boolean) {
    latest.current = scene;
    if (locked) return;
    // onChange also fires for pointer moves/selection; only save when elements changed.
    if (lastVersion.current === null) {
      lastVersion.current = version;
      return;
    }
    if (version === lastVersion.current) return;
    lastVersion.current = version;
    // Other people's strokes (from the relay) are saved by whoever drew them.
    if (!local) return;
    setStatus("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const current = latest.current ?? scene;
      setStatus("saving");
      // Course boards keep deleted elements for a while so a delete reaches everyone (merge.ts).
      const elements = courseBoard ? current.elements : current.elements.filter((el) => !(el as { isDeleted?: boolean }).isDeleted);
      const res = await saveBoard({ boardId, elements, files: current.files });
      setStatus(res.ok ? "saved" : "error");
      if (!res.ok) toast.error(res.error ?? "Couldn't save the board.");
    }, SAVE_DELAY_MS);
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <input
          defaultValue={title}
          disabled={!canRename}
          aria-label="Board title"
          maxLength={80}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== title) startTransition(() => renameBoard(boardId, v));
          }}
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-xl font-semibold hover:border-border focus:border-border focus:outline-none disabled:hover:border-transparent"
        />
        {!courseBoard && !readOnly && classes.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-muted">
            Share with
            <select
              value={share}
              onChange={(e) => {
                setShare(e.target.value);
                startTransition(async () => {
                  await shareBoard(boardId, e.target.value || null);
                  toast.success(e.target.value ? "Board shared (view only) with the class." : "Board is now private.");
                });
              }}
              className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-foreground"
            >
              <option value="">Nobody (private)</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        {courseBoard?.canManage && (
          <label className="flex items-center gap-2 text-sm text-muted">
            <Users className="size-4" aria-hidden /> Students
            <select
              value={access}
              onChange={(e) => {
                const next = e.target.value as "view" | "edit";
                setAccess(next);
                startTransition(async () => {
                  const res = await setBoardStudentAccess(boardId, next);
                  if (res.error) toast.error(res.error);
                  else toast.success(next === "edit" ? "Students can now draw on this board." : "The board is now view only for students.");
                });
              }}
              className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-foreground"
            >
              <option value="view">View only</option>
              <option value="edit">Can draw</option>
            </select>
          </label>
        )}
        {courseBoard && <CollabBadge status={collab} />}
        {!locked && (
          <span className="flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
            {status === "saved" && <><Check className="size-3.5 text-success" /> Saved</>}
            {status === "pending" && "Unsaved changes"}
            {status === "saving" && <><Loader2 className="size-3.5 animate-spin" /> Saving…</>}
            {status === "error" && <><CloudOff className="size-3.5 text-danger" /> Not saved</>}
          </span>
        )}
      </div>
      {courseBoard?.canManage && <PublishSnapshot boardId={boardId} title={title} sections={courseBoard.sections} api={api} />}
      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-border">
        <ExcalidrawCanvas
          initialScene={initialScene}
          readOnly={locked}
          onSceneChange={onSceneChange}
          collabBoardId={courseBoard?.live ? boardId : undefined}
          onCollabStatus={setCollab}
          onApi={(a) => {
            api.current = a;
          }}
        />
      </div>
    </>
  );
}

/** Staff publish a PNG snapshot of a course board to the course as a material (5.1). */
function PublishSnapshot({ boardId, title, sections, api }: { boardId: string; title: string; sections: { id: string; title: string }[]; api: React.RefObject<ExcalidrawImperativeAPI | null> }) {
  const [state, setState] = useState<{ error?: string; success?: string }>();
  const [pending, start] = useTransition();
  return (
    <details className="rounded-xl border border-border bg-surface px-3 py-2 text-sm">
      <summary className="flex cursor-pointer items-center gap-2 font-medium"><ImageUp className="size-4" aria-hidden /> Publish snapshot to the course</summary>
      <form
        className="mt-3 grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          start(async () => {
            const editor = api.current;
            const elements = editor?.getSceneElements() ?? [];
            if (!editor || elements.length === 0) return setState({ error: "The board is empty." });
            try {
              const { exportToBlob } = await import("@excalidraw/excalidraw");
              const blob = await exportToBlob({
                elements,
                files: editor.getFiles(),
                appState: { ...editor.getAppState(), exportBackground: true, exportWithDarkMode: false, viewBackgroundColor: "#ffffff" },
                mimeType: "image/png",
                exportPadding: 24,
              });
              fd.set("boardId", boardId);
              fd.set("file", new File([blob], "whiteboard.png", { type: "image/png" }));
              const res = await publishBoardSnapshot(undefined, fd);
              setState(res);
              if (res?.success) toast.success(res.success);
            } catch {
              setState({ error: "The snapshot couldn't be made. Try again." });
            }
          });
        }}
      >
        <label className="grid gap-1">
          <span className="text-xs text-muted">Material title</span>
          <Input name="title" required maxLength={160} defaultValue={`${title} (whiteboard)`} />
        </label>
        <label className="grid gap-1">
          <span className="text-xs text-muted">Section</span>
          <Select name="sectionId" defaultValue="">
            <option value="">General</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>{s.title}</option>
            ))}
          </Select>
        </label>
        <Button size="sm" disabled={pending}>{pending ? "Publishing…" : "Publish snapshot"}</Button>
        <div className="sm:col-span-3"><FormMessage state={state} /></div>
      </form>
    </details>
  );
}
