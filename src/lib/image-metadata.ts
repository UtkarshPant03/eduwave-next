/**
 * Removes metadata from uploaded images (5.2 doubt chat): camera EXIF (which can hold the GPS
 * position where a photo was taken, the device and the time), XMP, IPTC, comments and PNG text
 * chunks. Pixels are not decoded or re-encoded (no image library, no quality loss): only metadata
 * segments are dropped from the file structure.
 *
 * JPEG photos keep ONE tag, the orientation, rewritten into a minimal EXIF block, because a phone
 * photo of handwritten work would otherwise show sideways. Colour profiles (JPEG APP2 / PNG iCCP)
 * and the Adobe colour marker are kept, because they change how the pixels look.
 *
 * Pure module (no I/O): unit-tested in tests/unit/doubts.test.ts. A file whose structure can't be
 * walked is refused rather than stored with its metadata.
 */

export type StripResult = { data: Buffer } | { error: string };

const BAD = { error: "This image couldn't be read. Try saving it again as PNG or JPEG." } as const;

export function stripImageMetadata(mimeType: string, data: Buffer): StripResult {
  try {
    if (mimeType === "image/jpeg") return stripJpeg(data);
    if (mimeType === "image/png") return stripPng(data);
    if (mimeType === "image/webp") return stripWebp(data);
    return { data };
  } catch {
    return BAD;
  }
}

/* ================================ JPEG ================================ */

// APP1 (EXIF, XMP), APP3–APP13 (IPTC is APP13), APP15 and COM. Kept: APP0 (JFIF), APP2 (ICC), APP14 (Adobe).
const JPEG_DROP = new Set([0xe1, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xef, 0xfe]);

function stripJpeg(src: Buffer): StripResult {
  if (src.length < 4 || src[0] !== 0xff || src[1] !== 0xd8) return BAD;
  const kept: Buffer[] = [src.subarray(0, 2)];
  let orientation: number | null = null;
  let afterApp0 = 1; // index in `kept` where the orientation block goes (after SOI, or after JFIF APP0)
  let i = 2;
  for (;;) {
    if (i >= src.length) return BAD; // no image data
    if (src[i] !== 0xff) return BAD;
    // Fill bytes: any number of 0xFF before a marker.
    let m = i + 1;
    while (m < src.length && src[m] === 0xff) m++;
    if (m >= src.length) return BAD;
    const marker = src[m];
    const segStart = m + 1;
    if (marker === 0xd9) return BAD; // EOI before any scan
    // Markers without a length (TEM, RSTn) shouldn't appear before the first scan; keep them as they are.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(src.subarray(i, segStart));
      i = segStart;
      continue;
    }
    if (segStart + 2 > src.length) return BAD;
    const len = src.readUInt16BE(segStart);
    if (len < 2 || segStart + len > src.length) return BAD;
    const segEnd = segStart + len;
    if (marker === 0xda) {
      // Start of scan: everything from here on is image data (and trailing markers), kept unchanged.
      kept.push(src.subarray(i));
      break;
    }
    if (marker === 0xe1 && orientation == null) orientation = exifOrientation(src.subarray(segStart + 2, segEnd));
    if (!JPEG_DROP.has(marker)) {
      kept.push(src.subarray(i, segEnd));
      if (marker === 0xe0 && kept.length === 2) afterApp0 = 2;
    }
    i = segEnd;
  }
  if (orientation != null && orientation >= 2 && orientation <= 8) kept.splice(afterApp0, 0, orientationApp1(orientation));
  return { data: Buffer.concat(kept) };
}

/** The orientation tag (0x0112) of IFD0 in an APP1 EXIF payload, or null. */
function exifOrientation(p: Buffer): number | null {
  if (p.length < 14 || p.toString("latin1", 0, 6) !== "Exif\0\0") return null;
  const t = p.subarray(6);
  const order = t.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const le = order === "II";
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > t.length) return null;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return null;
    if (u16(e) === 0x0112 && u16(e + 2) === 3) return u16(e + 8);
  }
  return null;
}

/** A minimal APP1 EXIF block holding only the orientation (big-endian TIFF, one IFD entry). */
function orientationApp1(orientation: number): Buffer {
  const tiff = Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // "MM", 42, IFD0 at offset 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT, 1, value
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/* ================================ PNG ================================ */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Text (author, description, software...), EXIF and the modification time.
const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function stripPng(src: Buffer): StripResult {
  if (src.length < 8 || !src.subarray(0, 8).equals(PNG_SIGNATURE)) return BAD;
  const kept: Buffer[] = [PNG_SIGNATURE];
  let i = 8;
  for (;;) {
    if (i + 12 > src.length) return BAD; // IEND missing
    const len = src.readUInt32BE(i);
    const end = i + 12 + len;
    if (end > src.length) return BAD;
    const type = src.toString("latin1", i + 4, i + 8);
    if (!PNG_DROP.has(type)) kept.push(src.subarray(i, end));
    i = end;
    if (type === "IEND") break;
  }
  return { data: Buffer.concat(kept) };
}

/* ================================ WebP ================================ */

function stripWebp(src: Buffer): StripResult {
  if (src.length < 12 || src.toString("latin1", 0, 4) !== "RIFF" || src.toString("latin1", 8, 12) !== "WEBP") return BAD;
  const riffEnd = Math.min(src.length, 8 + src.readUInt32LE(4));
  const kept: Buffer[] = [];
  let i = 12;
  while (i + 8 <= riffEnd) {
    const type = src.toString("latin1", i, i + 4);
    const len = src.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2); // chunks are padded to an even size
    if (i + 8 + len > riffEnd) return BAD;
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = Buffer.from(src.subarray(i, Math.min(end, riffEnd)));
      // VP8X flags: clear "has EXIF" (0x08) and "has XMP" (0x04).
      if (type === "VP8X" && len >= 1) chunk[8] &= ~0x0c;
      kept.push(chunk);
    }
    i = end;
  }
  if (kept.length === 0) return BAD;
  const body = Buffer.concat(kept);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  return { data: Buffer.concat([head, body]) };
}
