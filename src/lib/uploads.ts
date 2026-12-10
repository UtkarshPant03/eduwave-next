/**
 * Upload validation. The browser-reported MIME type is just a claim, so we also
 * check the file's first bytes ("magic numbers") against what the type should be.
 * This stops e.g. an HTML file renamed to .pdf from being served as a document.
 */
import "server-only";
import { cutAt, EDGE_DOTS, fitName } from "./filenames";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // keep in sync with serverActions.bodySizeLimit
/**
 * All files sent in ONE request (a submission or a set of feedback files) share this budget,
 * because the whole request must fit in serverActions.bodySizeLimit (9 MB in next.config.ts,
 * the rest is room for the text and multipart overhead).
 */
export const MAX_REQUEST_UPLOAD_BYTES = MAX_UPLOAD_BYTES;
/** Upper bound of the per-assignment "maximum files" setting (also a CHECK in the database). */
export const MAX_FILES_LIMIT = 20;
/** Feedback files one submission can carry (all graders together). */
export const MAX_FEEDBACK_FILES = 10;

type Rule = {
  ext: string[];
  magic?: number[][];
  text?: boolean;
  /** Extra structural check beyond the first bytes (see OOXML and WebP below). */
  verify?: (data: Buffer) => boolean;
};

/**
 * Office files are ZIP archives, but so is any ZIP (which could hold an .exe or a script).
 * A real Office Open XML document always contains "[Content_Types].xml" and its main
 * folder (word/, ppt/ or xl/). Entry names are stored uncompressed in the ZIP directory,
 * so a byte search finds them without unzipping anything (no zip-bomb risk).
 */
const ooxml = (folder: string) => (data: Buffer) =>
  data.includes(Buffer.from("[Content_Types].xml")) && data.includes(Buffer.from(folder));

const ZIP = [[0x50, 0x4b, 0x03, 0x04]];
export const ALLOWED: Record<string, Rule> = {
  "application/pdf": { ext: ["pdf"], magic: [[0x25, 0x50, 0x44, 0x46]] },
  "image/png": { ext: ["png"], magic: [[0x89, 0x50, 0x4e, 0x47]] },
  "image/jpeg": { ext: ["jpg", "jpeg"], magic: [[0xff, 0xd8, 0xff]] },
  "image/gif": { ext: ["gif"], magic: [[0x47, 0x49, 0x46, 0x38]] },
  // RIFF is shared with WAV/AVI; a WebP image has "WEBP" at bytes 8-11.
  "image/webp": { ext: ["webp"], magic: [[0x52, 0x49, 0x46, 0x46]], verify: (d) => d.subarray(8, 12).toString("latin1") === "WEBP" },
  // Office formats are ZIP containers with a fixed structure.
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ["docx"], magic: ZIP, verify: ooxml("word/") },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { ext: ["pptx"], magic: ZIP, verify: ooxml("ppt/") },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: ["xlsx"], magic: ZIP, verify: ooxml("xl/") },
  "text/plain": { ext: ["txt"], text: true },
  "text/csv": { ext: ["csv"], text: true },
};

export const ACCEPT_ATTR = Object.values(ALLOWED).flatMap((r) => r.ext.map((e) => `.${e}`)).join(",");

/**
 * What may open in the browser instead of downloading. Images always (served with a
 * sandbox CSP). PDFs only when staff uploaded them (course materials): a student's PDF
 * opened inline would run in the LMS's own origin in the instructor's browser, which is
 * the most valuable session to attack, so student uploads always download.
 */
export const isInlineSafe = (mime: string, uploaderRole: string) =>
  mime.startsWith("image/") || (mime === "application/pdf" && uploaderRole !== "student");

export type CheckedFile = { name: string; mimeType: string; data: Buffer };

export async function checkUpload(file: File): Promise<CheckedFile | { error: string }> {
  if (file.size === 0) return { error: "The file is empty." };
  if (file.size > MAX_UPLOAD_BYTES) return { error: "Files must be 8 MB or smaller." };

  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const entry = Object.entries(ALLOWED).find(([, r]) => r.ext.includes(ext));
  if (!entry) return { error: "Allowed types: PDF, images, Word, PowerPoint, Excel, TXT, CSV." };
  const [mimeType, rule] = entry;

  const data = Buffer.from(await file.arrayBuffer());
  if (rule.magic && !rule.magic.some((sig) => sig.every((b, i) => data[i] === b))) {
    return { error: "The file's contents don't match its extension." };
  }
  if (rule.verify && !rule.verify(data)) {
    return { error: "The file's contents don't match its extension." };
  }
  if (rule.text && data.subarray(0, 4096).includes(0)) {
    return { error: "That doesn't look like a text file." };
  }

  return { name: storedName(file.name, ext), mimeType, data };
}

/** Longest stored file name (UTF-16 code units). */
export const MAX_STORED_NAME = 120;

/**
 * Characters a stored or archived file name may NOT keep: anything outside letters, combining
 * marks, digits and a few separators, plus every invisible (Default_Ignorable_Code_Point)
 * character even when Unicode classes it as a letter or mark (Hangul fillers U+3164/U+115F/
 * U+1160/U+FFA0, variation selectors, the combining grapheme joiner U+034F, Mongolian free
 * variation selectors). Kept, those would let "report<U+FE0F>.pdf" look exactly like
 * "report.pdf", or "<U+3164>.pdf" look nameless (T1-assign-18, T2-assign-15).
 */
export const UNSAFE_NAME_CHARS = /(?:[^\p{L}\p{M}\p{N}_.\- ]|\p{Default_Ignorable_Code_Point})+/gu;

/**
 * The name a file is stored and shown under. Visible letters, combining marks and digits of
 * every script stay (a Hindi or Tamil name remains readable, and two such files stay
 * distinguishable); separators, control, format and other invisible characters (bidi
 * overrides, zero-width and filler characters, variation selectors), markup and other
 * punctuation become "_". Downloads send it percent-encoded (filename*=UTF-8''), so it
 * never reaches a header raw. A long name is cut in the stem, so the extension that the type
 * check used is kept, and never inside a character.
 */
export function storedName(original: string, ext: string) {
  const cleaned = original.normalize("NFC").replace(UNSAFE_NAME_CHARS, "_");
  const fitted = fitName(cleaned, MAX_STORED_NAME);
  const stem = fitted.toLowerCase().endsWith(`.${ext}`) ? fitted.slice(0, -(ext.length + 1)) : fitted;
  return stem.replace(EDGE_DOTS, "") ? fitted : `file.${ext}`;
}

/**
 * The blank entry a file input sends when nothing was chosen: no bytes and no real name. The
 * browser sends it with `filename=""`; the multipart parser behind Server Actions (busboy)
 * drops an empty filename, so it arrives as a File literally named "undefined" (other parsers
 * use "" or "blob"). Only that is "no file". A file the user named and chose is checked even
 * when it is empty, so a 0-byte pick is refused with "The file is empty." instead of being
 * skipped in silence (which saved a version without the attached file: T2-assign-14). A real
 * file can't be confused with it: every allowed type needs an extension.
 */
const BLANK_ENTRY_NAMES = new Set(["", "undefined", "blob"]);
export const isBlankFileEntry = (f: File) => f.size === 0 && BLANK_ENTRY_NAMES.has(f.name);

/**
 * Several files from one request: each passes checkUpload, at most `max` of them, and
 * together they stay within MAX_REQUEST_UPLOAD_BYTES. Blank (unused) file inputs are ignored;
 * a named empty file is refused.
 */
export async function checkUploads(entries: FormDataEntryValue[], max: number): Promise<CheckedFile[] | { error: string }> {
  const list = entries.filter((f): f is File => f instanceof File && !isBlankFileEntry(f));
  if (list.length > max) return { error: `You can attach at most ${max} file${max === 1 ? "" : "s"}.` };
  const total = list.reduce((s, f) => s + f.size, 0);
  if (list.length > 1 && total > MAX_REQUEST_UPLOAD_BYTES) return { error: "Files sent together must be 8 MB or smaller in total." };
  const out: CheckedFile[] = [];
  for (const f of list) {
    const r = await checkUpload(f);
    if ("error" in r) return { error: list.length > 1 ? `${cutAt(f.name, 80)}: ${r.error}` : r.error };
    out.push(r);
  }
  return out;
}
