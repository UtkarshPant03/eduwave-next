/**
 * Saving a course board (5.1): merge what is stored with what one editor sends, per element.
 *
 * Several people save the same course board (each editor's client saves its own, already
 * reconciled scene a moment after a local change). Overwriting the whole scene would let a client
 * that missed an update (relay down, reconnecting) erase other people's work, so the save action
 * merges instead, with the same rule as Excalidraw's own `reconcileElements` (0.18.1, read in
 * node_modules/@excalidraw/excalidraw/dist/dev/index.js, `shouldDiscardRemoteElement`):
 *   - the element with the higher `version` wins;
 *   - equal versions: the one with the LOWER `versionNonce` wins (a deterministic tie-break).
 * (Excalidraw also keeps a local element that is being edited; a stored scene has none.)
 *
 * Deletes travel as tombstones (`isDeleted: true` with a higher version), so a course board keeps
 * deleted elements for TOMBSTONE_MS, long enough for every connected client to have seen them; an
 * older tombstone is dropped. A client offline for longer than that could bring a deleted element
 * back with its next save (documented limitation).
 *
 * So the saved state of a course board is "the per-element last writer wins merge of every save",
 * which is what the relay's clients converge to as well. Two people changing the SAME element at
 * the same moment: one change wins and the other is lost (not a CRDT; accepted for a classroom).
 *
 * Pure: unit-tested in tests/unit/whiteboard.test.ts.
 */
import { z } from "zod";

export const TOMBSTONE_MS = 24 * 3_600_000;

/** The fields the merge needs; everything else in an element is kept as it is. */
export const sceneElement = z.looseObject({
  id: z.string().min(1).max(200),
  version: z.number().int().min(0),
  versionNonce: z.number().int().optional(),
  isDeleted: z.boolean().optional(),
  updated: z.number().optional(),
  index: z.string().max(200).nullable().optional(),
  type: z.string().max(50).optional(),
  fileId: z.string().max(200).nullable().optional(),
});
export type SceneElement = z.infer<typeof sceneElement>;

/** Does `a` beat `b` (same id)? Higher version; equal version: lower versionNonce. */
export function wins(a: SceneElement, b: SceneElement): boolean {
  if (a.version !== b.version) return a.version > b.version;
  return (a.versionNonce ?? 0) < (b.versionNonce ?? 0);
}

/** Fractional-index order, as Excalidraw's orderByFractionalIndex (index, then id). */
function byIndex(a: SceneElement, b: SceneElement) {
  const ai = a.index ?? "";
  const bi = b.index ?? "";
  if (ai < bi) return -1;
  if (ai > bi) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function mergeElements(stored: readonly SceneElement[], incoming: readonly SceneElement[], now: number): SceneElement[] {
  const result = new Map<string, SceneElement>();
  for (const el of stored) {
    const seen = result.get(el.id);
    if (!seen || wins(el, seen)) result.set(el.id, el);
  }
  for (const el of incoming) {
    const seen = result.get(el.id);
    // Incoming beats stored unless the stored one wins (equal everything: incoming is identical anyway).
    if (!seen || !wins(seen, el)) result.set(el.id, el);
  }
  // Keep insertion order (stored first, then new ones) unless every element has a fractional index.
  let merged = [...result.values()];
  if (merged.every((el) => typeof el.index === "string")) merged = merged.sort(byIndex);
  return merged.filter((el) => !el.isDeleted || (el.updated != null && now - el.updated <= TOMBSTONE_MS));
}

/** Files (embedded images) of both sides, minus those no live image element uses any more. */
export function mergeFiles(
  stored: Record<string, unknown> | undefined,
  incoming: Record<string, unknown> | undefined,
  elements: readonly SceneElement[],
): Record<string, unknown> {
  const used = new Set(elements.filter((el) => !el.isDeleted && el.fileId).map((el) => el.fileId as string));
  const out: Record<string, unknown> = {};
  for (const [id, file] of Object.entries({ ...(stored ?? {}), ...(incoming ?? {}) })) if (used.has(id)) out[id] = file;
  return out;
}
