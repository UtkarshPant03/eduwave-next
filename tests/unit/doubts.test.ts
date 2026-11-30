/**
 * Unit tests for 5.2 course doubt chat: the pure rules (filters, delete window, unread, polling
 * back-off, attachment types, notification text), the chat.reply capability, and image metadata
 * removal (JPEG EXIF/COM/IPTC with the orientation kept, PNG text chunks, WebP EXIF/XMP).
 * Run: npm run test:unit
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { staffCan } from "../../src/lib/auth/capabilities";
import {
  canDeleteDoubtMessage,
  DOUBT_DELETE_WINDOW_MS,
  DOUBT_POLL,
  doubtAttachmentAllowed,
  doubtNotificationTitle,
  doubtUnread,
  matchesDoubtFilter,
  nextPollDelay,
  parseDoubtFilter,
} from "../../src/lib/doubts";
import { stripImageMetadata } from "../../src/lib/image-metadata";

const NOW = Date.parse("2026-12-01T10:00:00Z");
const ago = (ms: number) => new Date(NOW - ms);

describe("doubt chat rules", () => {
  it("every course staff role answers doubts; nobody else", () => {
    for (const role of ["coordinator", "instructor", "teaching_assistant"] as const) assert.equal(staffCan(role, "chat.reply"), true);
    assert.equal(staffCan(null, "chat.reply"), false);
    assert.equal(staffCan(undefined, "chat.reply"), false);
  });

  it("filters: open = not resolved, waiting = open only", () => {
    assert.equal(matchesDoubtFilter("open", "open"), true);
    assert.equal(matchesDoubtFilter("answered", "open"), true);
    assert.equal(matchesDoubtFilter("resolved", "open"), false);
    assert.equal(matchesDoubtFilter("answered", "waiting"), false);
    assert.equal(matchesDoubtFilter("open", "waiting"), true);
    assert.equal(matchesDoubtFilter("resolved", "resolved"), true);
    for (const s of ["open", "answered", "resolved"] as const) assert.equal(matchesDoubtFilter(s, "all"), true);
    assert.equal(parseDoubtFilter("resolved"), "resolved");
    assert.equal(parseDoubtFilter("drop table"), "open");
    assert.equal(parseDoubtFilter(["all"]), "open");
  });

  it("a sender deletes only their own, undeleted message, within 5 minutes", () => {
    const msg = { authorId: "me", createdAt: ago(60_000), deletedAt: null };
    assert.equal(canDeleteDoubtMessage(msg, "me", NOW), true);
    assert.equal(canDeleteDoubtMessage(msg, "someone else", NOW), false);
    assert.equal(canDeleteDoubtMessage({ ...msg, createdAt: ago(DOUBT_DELETE_WINDOW_MS) }, "me", NOW), false);
    assert.equal(canDeleteDoubtMessage({ ...msg, deletedAt: ago(1000) }, "me", NOW), false);
  });

  it("unread: the other side wrote after this user's last read", () => {
    const c = { lastStudentMessageAt: ago(10_000), lastStaffMessageAt: ago(5_000) };
    assert.equal(doubtUnread("student", c, null), true);
    assert.equal(doubtUnread("student", c, ago(1_000)), false);
    assert.equal(doubtUnread("student", c, ago(7_000)), true);
    assert.equal(doubtUnread("staff", c, ago(20_000)), true);
    assert.equal(doubtUnread("staff", c, ago(8_000)), false);
    // The student's own messages never make a doubt unread for them.
    assert.equal(doubtUnread("student", { lastStudentMessageAt: ago(1), lastStaffMessageAt: null }, null), false);
  });

  it("polling backs off while nothing changes, resets on a change, slows when hidden", () => {
    assert.equal(nextPollDelay(DOUBT_POLL.minMs, false, false), DOUBT_POLL.minMs * DOUBT_POLL.factor);
    let d: number = DOUBT_POLL.minMs;
    for (let k = 0; k < 20; k++) d = nextPollDelay(d, false, false);
    assert.equal(d, DOUBT_POLL.maxMs);
    assert.equal(nextPollDelay(d, true, false), DOUBT_POLL.minMs);
    assert.equal(nextPollDelay(d, false, true), DOUBT_POLL.hiddenMs);
  });

  it("attachments: images and PDFs only", () => {
    for (const ok of ["a.png", "b.JPG", "c.jpeg", "d.webp", "notes.pdf"]) assert.equal(doubtAttachmentAllowed(ok), true, ok);
    for (const bad of ["a.gif", "b.docx", "c.html", "d.svg", "noext", "e.pdf.exe"]) assert.equal(doubtAttachmentAllowed(bad), false, bad);
  });

  it("notification titles name the course only (never message text)", () => {
    assert.equal(doubtNotificationTitle("staff_reply", "CS201"), "New reply in your CS201 doubt");
    assert.equal(doubtNotificationTitle("new_doubt", "CS201"), "New doubt in CS201");
    assert.equal(doubtNotificationTitle("student_message", "CS201"), "New message in a CS201 doubt");
  });
});

/* ============================ image metadata ============================ */

const seg = (marker: number, payload: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
};

/** Little-endian EXIF with Orientation = 6 and Make = "Cam". */
function exifPayload(orientation = 6) {
  const t = Buffer.alloc(8 + 2 + 24 + 4);
  t.write("II", 0, "latin1");
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(8, 4);
  t.writeUInt16LE(2, 8);
  // Make (0x010F), ASCII, 4 bytes inline: "Cam\0"
  t.writeUInt16LE(0x010f, 10);
  t.writeUInt16LE(2, 12);
  t.writeUInt32LE(4, 14);
  t.write("Cam\0", 18, "latin1");
  // Orientation (0x0112), SHORT, 1
  t.writeUInt16LE(0x0112, 22);
  t.writeUInt16LE(3, 24);
  t.writeUInt32LE(1, 26);
  t.writeUInt16LE(orientation, 30);
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), t]);
}

function sampleJpeg(withExif = true) {
  const app0 = seg(0xe0, Buffer.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]));
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    ...(withExif ? [seg(0xe1, exifPayload())] : []),
    seg(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPSLatitude</x:xmpmeta>", "latin1")),
    seg(0xfe, Buffer.from("secret comment", "latin1")),
    seg(0xed, Buffer.from("Photoshop 3.0\0IPTC by-line", "latin1")),
    seg(0xe2, Buffer.from("ICC_PROFILE\0profile", "latin1")),
    seg(0xdb, Buffer.from([0, 1, 2, 3])),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9]),
  ]);
}

const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
};
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const riff = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};

describe("image metadata removal", () => {
  it("JPEG: drops EXIF, XMP, comments and IPTC; keeps JFIF, ICC, tables, image data and the orientation", () => {
    const r = stripImageMetadata("image/jpeg", sampleJpeg());
    assert.ok("data" in r);
    const out = r.data.toString("latin1");
    for (const gone of ["Cam", "GPSLatitude", "secret comment", "IPTC"]) assert.equal(out.includes(gone), false, gone);
    for (const kept of ["JFIF", "ICC_PROFILE"]) assert.equal(out.includes(kept), true, kept);
    // The rewritten orientation block: big-endian TIFF with one entry, Orientation = 6.
    const exif = r.data.indexOf(Buffer.from("Exif\0\0MM\0*", "latin1"));
    assert.ok(exif > 0);
    assert.equal(r.data.readUInt16BE(exif + 6 + 8), 1);
    assert.equal(r.data.readUInt16BE(exif + 6 + 10), 0x0112);
    assert.equal(r.data.readUInt16BE(exif + 6 + 18), 6);
    // It comes right after JFIF, and the scan is byte-for-byte unchanged.
    assert.equal(r.data.indexOf(Buffer.from([0xff, 0xe1])), 2 + 18);
    assert.ok(r.data.subarray(-7).equals(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9])));
  });

  it("JPEG without EXIF gets no orientation block; broken JPEGs are refused", () => {
    const r = stripImageMetadata("image/jpeg", sampleJpeg(false));
    assert.ok("data" in r && !r.data.includes(Buffer.from("Exif\0\0", "latin1")));
    assert.ok("error" in stripImageMetadata("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00, 1, 2])));
    assert.ok("error" in stripImageMetadata("image/jpeg", Buffer.from([0xff, 0xd8, 0x00, 0x00])));
  });

  it("PNG: drops text, EXIF and time chunks; keeps the image chunks in order", () => {
    const png = Buffer.concat([
      PNG_SIG,
      chunk("IHDR", Buffer.alloc(13)),
      chunk("tEXt", Buffer.from("Author\0Ananya", "latin1")),
      chunk("eXIf", Buffer.from("MM\0*gps", "latin1")),
      chunk("iCCP", Buffer.from("icc", "latin1")),
      chunk("IDAT", Buffer.from([1, 2, 3])),
      chunk("iTXt", Buffer.from("Comment\0\0\0\0\0hello", "latin1")),
      chunk("tIME", Buffer.alloc(7)),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const r = stripImageMetadata("image/png", png);
    assert.ok("data" in r);
    const out = r.data.toString("latin1");
    for (const gone of ["tEXt", "Ananya", "eXIf", "iTXt", "hello", "tIME"]) assert.equal(out.includes(gone), false, gone);
    assert.deepEqual(["IHDR", "iCCP", "IDAT", "IEND"].map((t) => out.indexOf(t) > 0), [true, true, true, true]);
    assert.ok(out.indexOf("IHDR") < out.indexOf("IDAT") && out.indexOf("IDAT") < out.indexOf("IEND"));
    assert.ok("error" in stripImageMetadata("image/png", png.subarray(0, png.length - 12)), "no IEND");
  });

  it("WebP: drops EXIF and XMP chunks, clears their flags and fixes the RIFF size", () => {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x10 | 0x08 | 0x04; // alpha + EXIF + XMP
    const body = Buffer.concat([riff("VP8X", vp8x), riff("VP8 ", Buffer.from([9, 8, 7, 6, 5])), riff("EXIF", Buffer.from("MM\0*gps", "latin1")), riff("XMP ", Buffer.from("<x:xmpmeta/>", "latin1"))]);
    const head = Buffer.alloc(12);
    head.write("RIFF", 0, "latin1");
    head.writeUInt32LE(body.length + 4, 4);
    head.write("WEBP", 8, "latin1");
    const r = stripImageMetadata("image/webp", Buffer.concat([head, body]));
    assert.ok("data" in r);
    const out = r.data.toString("latin1");
    assert.equal(out.includes("EXIF"), false);
    assert.equal(out.includes("xmpmeta"), false);
    assert.equal(r.data.readUInt32LE(4), r.data.length - 8);
    assert.equal(r.data[12 + 8], 0x10, "only the alpha flag is left");
    assert.ok(out.includes("VP8 "));
  });

  it("PDFs pass through unchanged", () => {
    const pdf = Buffer.from("%PDF-1.4 test", "latin1");
    const r = stripImageMetadata("application/pdf", pdf);
    assert.ok("data" in r && r.data.equals(pdf));
  });
});
