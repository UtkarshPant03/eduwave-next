"use client";

// Fonts are served from /public (copied on install and build), not from a CDN; keep this import
// first so the font setup is in place before Excalidraw creates any FontFace.
import "./excalidraw-self-hosting";
import { Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { type RefObject, useEffect, useRef, useState } from "react";
import { boardRelayToken } from "@/app/actions/boards";
import { type CollabSession, type CollabStatus, sceneVersion, startCollab } from "./whiteboard-collab";

export type Scene = { elements: unknown[]; files?: Record<string, unknown> };

function useIsDark() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const read = () => {
      const t = document.documentElement.dataset.theme;
      setDark(t ? t === "dark" : mq.matches);
    };
    read();
    mq.addEventListener("change", read);
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      mq.removeEventListener("change", read);
      obs.disconnect();
    };
  }, []);
  return dark;
}

/**
 * Accessible names Excalidraw 0.18.1 leaves out (found by an axe scan of the board pages):
 * the main menu trigger has no name (WCAG 4.1.2), and the zoom button shows "100%" while its
 * name is only "Reset zoom" (WCAG 2.5.3, the visible text must be part of the name). Excalidraw
 * has no prop for either, so they are set on its DOM and kept up to date as the zoom changes.
 */
function useExcalidrawNames(root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const apply = () => {
      const menu = el.querySelector<HTMLButtonElement>(".main-menu-trigger");
      if (menu && !menu.getAttribute("aria-label")) menu.setAttribute("aria-label", "Menu");
      const zoom = el.querySelector<HTMLButtonElement>(".reset-zoom-button");
      const shown = zoom?.textContent?.trim();
      if (zoom && shown && zoom.getAttribute("aria-label") !== `${shown}, reset zoom`) zoom.setAttribute("aria-label", `${shown}, reset zoom`);
    };
    apply();
    // Only content changes are observed, so setting attributes doesn't re-trigger the observer.
    const obs = new MutationObserver(apply);
    obs.observe(el, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [root]);
}

export default function ExcalidrawCanvas({
  initialScene,
  readOnly,
  onSceneChange,
  collabBoardId,
  onCollabStatus,
  onApi,
}: {
  initialScene: Scene;
  readOnly: boolean;
  /**
   * Every change of the drawing. `scene.elements` includes deleted elements (the caller filters
   * them for personal boards); `local` is false when the change only applied other people's
   * strokes from the relay (5.1), so only the person who drew saves it.
   */
  onSceneChange: (scene: Scene, version: number, local: boolean) => void;
  /** 5.1: course board id to collaborate on through the relay (when configured). */
  collabBoardId?: string;
  onCollabStatus?: (s: CollabStatus) => void;
  /** The editor API, e.g. to export a snapshot. */
  onApi?: (api: ExcalidrawImperativeAPI) => void;
}) {
  const dark = useIsDark();
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [live, setLive] = useState(false);
  const session = useRef<CollabSession | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useExcalidrawNames(root);
  const statusRef = useRef(onCollabStatus);
  useEffect(() => {
    statusRef.current = onCollabStatus;
  }, [onCollabStatus]);

  useEffect(() => {
    if (!api || !collabBoardId) return;
    const s = startCollab({
      boardId: collabBoardId,
      api,
      getTicket: () => boardRelayToken(collabBoardId),
      onStatus: (status) => {
        setLive(status.state === "live");
        statusRef.current?.(status);
      },
    });
    session.current = s;
    return () => {
      s.stop();
      session.current = null;
    };
  }, [api, collabBoardId]);

  return (
    // display: contents keeps Excalidraw sized by the editor's own container.
    <div ref={root} style={{ display: "contents" }}>
      <Excalidraw
        // Excalidraw's own types are stricter than our stored JSON; the data came from Excalidraw.
        initialData={{ elements: initialScene.elements as never, files: (initialScene.files ?? {}) as never, scrollToContent: true }}
        excalidrawAPI={(a) => {
          setApi(a);
          onApi?.(a);
        }}
        isCollaborating={live}
        viewModeEnabled={readOnly}
        theme={dark ? "dark" : "light"}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true } } }}
        onPointerUpdate={(p) => session.current?.pointer(p)}
        onChange={(elements, _appState, files) => {
          // Sum of element versions changes only when the drawing itself changes.
          const version = sceneVersion(elements);
          const s = session.current;
          const local = !s || version !== s.appliedVersion();
          if (local) s?.localChange();
          onSceneChange({ elements: elements as unknown[], files: files as Record<string, unknown> }, version, local);
        }}
      />
    </div>
  );
}
