/**
 * Pure helpers for file names: shortening them without losing the extension or splitting a
 * character, and putting them in a Content-Disposition header. Shared by the upload check
 * (src/lib/uploads.ts), the ZIP writer (src/lib/zip.ts) and the download routes.
 *
 * Lengths are counted in UTF-16 code units (JavaScript's `length`), as before, but a cut
 * always falls on a character boundary: never inside a surrogate pair (letters outside the
 * Basic Multilingual Plane, such as styled "bold" letters or CJK Extension B), and where
 * possible not between a letter and its combining marks (Indic vowel signs, accents).
 *
 * Unit-tested in tests/unit/logic.test.ts and tests/unit/submissions.test.ts.
 */

/** Longest tail after the last dot still treated as an extension (".docx", ".jpeg"). */
export const MAX_EXT = 10;

/** Dots and spaces at either end: Windows drops or refuses them, and a leading dot hides a file. */
export const EDGE_DOTS = /^[.\s]+|[.\s]+$/g;

/** Splits "name.ext" into stem and ".ext" (no extension for dot-files or overlong tails). */
export function splitExt(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= MAX_EXT + 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The longest start of `s` that is at most `max` code units long and ends on a character
 * boundary: whole user-perceived characters (grapheme clusters) where possible, otherwise
 * whole code points (one cluster longer than `max`, e.g. a letter with dozens of marks).
 */
export function cutAt(s: string, max: number) {
  if (s.length <= max) return s;
  let out = "";
  for (const { segment } of graphemes.segment(s)) {
    if (out.length + segment.length > max) break;
    out += segment;
  }
  if (out) return out;
  for (const c of s) {
    if (out.length + c.length > max) break;
    out += c;
  }
  return out;
}

/**
 * Shortens a name to at most `max` code units by cutting the stem, so the extension (and
 * with it the program that opens the file) survives; the cut never ends in a dot or space
 * and never splits a character.
 */
export function fitName(name: string, max: number) {
  if (name.length <= max) return name;
  const [stem, ext] = splitExt(name);
  if (ext.length >= max) return cutAt(name, max).replace(EDGE_DOTS, "");
  return cutAt(stem, max - ext.length).replace(EDGE_DOTS, "") + ext;
}

/** Replaces any unpaired surrogate (which no encoder accepts) with U+FFFD. */
export function wellFormed(s: string) {
  return Array.from(s, (c) => (c.length === 1 && c >= "\uD800" && c <= "\uDFFF" ? "�" : c)).join("");
}

/**
 * A Content-Disposition value with the name in RFC 6266 / RFC 8187 form
 * (`filename*=UTF-8''...`). Never throws: a malformed name is repaired first, and the
 * characters encodeURIComponent leaves alone but RFC 8187 does not allow are encoded too.
 */
export function contentDisposition(kind: "inline" | "attachment", name: string) {
  const encoded = encodeURIComponent(wellFormed(name)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename*=UTF-8''${encoded}`;
}
