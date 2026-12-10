/**
 * Unit tests for pure academic and security logic (Node's built-in test runner, no
 * extra dependency). Run: npm run test:unit
 *
 * These pin down rules that the browser suites only exercise indirectly: grade bands
 * and rounding, submission windows, quiz timing and shuffling, upload validation, CSV
 * formula escaping, download disposition, attendance arithmetic, and (4.4) question types,
 * answer checking, attempt grading methods and random-slot picks.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyCourseOverride, assignmentWindow, categoryResults, courseTotal, letterFor, scaleProblem, weightedTotal, type GradeBand } from "../../src/lib/grading";
import { attemptEndsAt, buildLayout, GRACE_MS, isAttemptOpen } from "../../src/lib/quiz-engine";
import { checkUpload, isInlineSafe, MAX_STORED_NAME, MAX_UPLOAD_BYTES, storedName } from "../../src/lib/uploads";
import { contentDisposition } from "../../src/lib/filenames";
import { csvResponse, csvString } from "../../src/lib/csv";
import { checkUploads, MAX_FILES_LIMIT, MAX_REQUEST_UPLOAD_BYTES } from "../../src/lib/uploads";
import { crc32, safeZipSegment, uniqueName, zipBytes, zipStream } from "../../src/lib/zip";
import { staffCan } from "../../src/lib/auth/capabilities";
import { attendancePercent, belowThreshold } from "../../src/lib/attendance";
import { answerSummary, gradedResult, isCorrect, normalizeShortAnswer, parseTags, questionInput, scoreAttempt, type AnswerKey, type Response } from "../../src/lib/questions";
import { chooseQuestions, givenQuestionIds } from "../../src/lib/quiz-engine";

const DAY = 86_400_000;

describe("grade bands (10-point scale)", () => {
  it("maps band boundaries inclusively", () => {
    assert.equal(letterFor(90)?.letter, "O");
    assert.equal(letterFor(89.999)?.letter, "A+");
    assert.equal(letterFor(40)?.letter, "P");
    assert.equal(letterFor(39.9)?.letter, "F");
    assert.equal(letterFor(0)?.letter, "F");
  });
  it("returns null for no data", () => {
    assert.equal(letterFor(null), null);
    assert.equal(letterFor(Number.NaN), null);
  });
});

describe("course total", () => {
  it("counts only graded or closed items, and missing work as 0", () => {
    const t = courseTotal([
      { earned: 8, possible: 10, counted: true, status: "graded" },
      { earned: 0, possible: 10, counted: true, status: "missing" },
      { earned: null, possible: 10, counted: false, status: "submitted" },
      { earned: null, possible: 10, counted: false, status: "upcoming" },
    ]);
    assert.deepEqual([t.earned, t.possible, t.percent], [8, 20, 40]);
    assert.equal(t.letter?.letter, "P");
  });
  it("letter follows the DISPLAYED whole-number percentage (89.6 shows 90 → O)", () => {
    const t = courseTotal([{ earned: 896, possible: 1000, counted: true, status: "graded" }]);
    assert.equal(Math.round(t.percent!), 90);
    assert.equal(t.letter?.letter, "O");
  });
  it("has no letter before anything counts", () => {
    assert.equal(courseTotal([{ earned: null, possible: 10, counted: false, status: "upcoming" }]).letter, null);
  });
});

describe("assignment submission window", () => {
  const dueAt = new Date("2026-12-01T18:29:00Z");
  it("is on time until the due instant", () => {
    assert.deepEqual(
      { open: assignmentWindow({ dueAt, lateDays: 2 }, dueAt.getTime()).open, late: assignmentWindow({ dueAt, lateDays: 2 }, dueAt.getTime()).late },
      { open: true, late: false },
    );
  });
  it("is late but open inside the late window, and closed after it", () => {
    const w = assignmentWindow({ dueAt, lateDays: 2 }, dueAt.getTime() + DAY);
    assert.equal(w.open && w.late, true);
    assert.equal(assignmentWindow({ dueAt, lateDays: 2 }, dueAt.getTime() + 2 * DAY + 1).open, false);
  });
  it("with no late window, closes right at the due date", () => {
    assert.equal(assignmentWindow({ dueAt, lateDays: 0 }, dueAt.getTime() + 1).open, false);
  });
});

describe("quiz timing", () => {
  const startedAt = new Date("2026-12-01T10:00:00Z");
  it("gives the full time limit when the deadline is later", () => {
    const end = attemptEndsAt({ startedAt }, { timeLimitMinutes: 30, deadline: new Date("2026-12-01T12:00:00Z") });
    assert.equal(end.toISOString(), "2026-12-01T10:30:00.000Z");
  });
  it("never runs past the quiz deadline", () => {
    const end = attemptEndsAt({ startedAt }, { timeLimitMinutes: 30, deadline: new Date("2026-12-01T10:10:00Z") });
    assert.equal(end.toISOString(), "2026-12-01T10:10:00.000Z");
  });
  it("accepts answers during the grace period only", () => {
    const quiz = { timeLimitMinutes: 30, deadline: new Date("2026-12-02T00:00:00Z") };
    const end = startedAt.getTime() + 30 * 60_000;
    assert.equal(isAttemptOpen({ startedAt }, quiz, end + GRACE_MS), true);
    assert.equal(isAttemptOpen({ startedAt }, quiz, end + GRACE_MS + 1), false);
  });
});

describe("per-attempt shuffling", () => {
  const qs = Array.from({ length: 12 }, (_, i) => ({ id: `q${i}`, options: ["a", "b", "c", "d"] }));
  it("is a permutation of the questions and of every question's options", () => {
    const l = buildLayout(qs, true);
    assert.deepEqual([...l.questionOrder].sort(), qs.map((q) => q.id).sort());
    for (const q of qs) assert.deepEqual([...l.optionOrders[q.id]].sort(), [0, 1, 2, 3]);
  });
  it("keeps the original order when shuffling is off", () => {
    const l = buildLayout(qs, false);
    assert.deepEqual(l.questionOrder, qs.map((q) => q.id));
    assert.deepEqual(l.optionOrders.q0, [0, 1, 2, 3]);
  });
});

describe("upload validation", () => {
  // new Uint8Array(...) copies into a plain ArrayBuffer, the type File/Blob accept.
  const file = (name: string, bytes: Uint8Array | string) =>
    new File([new Uint8Array(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes)], name);
  it("accepts a real PDF and normalises the stored name", async () => {
    const r = await checkUpload(file("Lab <3>.pdf", "%PDF-1.4\n%%EOF"));
    assert.ok(!("error" in r));
    assert.equal(r.mimeType, "application/pdf");
    assert.equal(r.name, "Lab _3_.pdf");
  });
  // Round 2 (T1-assign-16): the stored name was cut at 120 characters from the end, so a
  // longer name lost its extension at upload (the extension check itself used the full name).
  it("a stored name longer than the limit keeps its extension", async () => {
    const r = await checkUpload(file(`${"a-very-long-descriptive-file-name-".repeat(4)}final-report.pdf`, "%PDF-1.4\n%%EOF"));
    assert.ok(!("error" in r));
    assert.ok(r.name.length <= 120, `${r.name.length} characters`);
    assert.ok(r.name.endsWith(".pdf"), `extension lost: ${r.name.slice(-12)}`);
  });
  // Round 2 (T1-assign-17): the stored name keeps only ASCII word characters, so a Hindi
  // name became "_ _.pdf" and two differently named Hindi files look the same. Markup and
  // separators must still be replaced.
  it("keeps the letters of a non-Latin file name (Hindi)", async () => {
    const r = await checkUpload(file("हिंदी निबंध.pdf", "%PDF-1.4\n%%EOF"));
    assert.ok(!("error" in r));
    assert.equal(r.name, "हिंदी निबंध.pdf");
  });
  // Round 2 (dev 2): keeping Unicode letters must not let separators, markup, bidi overrides
  // or other format characters through; a cut never ends in a dot or space or splits a character.
  it("still replaces separators, markup and format characters in a Unicode name", async () => {
    const r = await checkUpload(file("निबंध/../<b>‮fdp.exe​.pdf", "%PDF-1.4\n%%EOF"));
    assert.ok(!("error" in r));
    assert.equal(r.name, "निबंध_.._b_fdp.exe_.pdf");
    assert.equal(storedName("résumé.pdf", "pdf"), "résumé.pdf", "NFC, like the ZIP names");
  });
  it("a long stored name is cut at a character boundary, never before a dot or space", () => {
    const spaced = storedName(`${"a".repeat(119)} b.pdf`, "pdf");
    assert.ok(spaced.length <= MAX_STORED_NAME && spaced.endsWith("a.pdf"), spaced.slice(-8));
    const bold = storedName(`x${"\u{1D400}".repeat(70)}.pdf`, "pdf");
    assert.ok(bold.length <= MAX_STORED_NAME && bold.endsWith(".pdf"), bold.slice(-8));
    assert.doesNotThrow(() => encodeURIComponent(bold));
    assert.equal(storedName(`${" ".repeat(130)}.pdf`, "pdf"), "file.pdf", "nothing left of the stem");
  });
  // Round 3 (T1-assign-18): invisible code points that Unicode classes as letters or marks
  // (Hangul fillers U+3164/U+115F/U+1160, variation selectors, the combining grapheme joiner)
  // passed the new \p{L}\p{M} rule, so "report<U+FE0F>.pdf" looks exactly like "report.pdf"
  // and "<U+3164>.pdf" shows as ".pdf". They must be handled like U+200B (replaced or dropped).
  it("no invisible (default-ignorable) character survives in a stored or archive name", () => {
    const invisible = /\p{Default_Ignorable_Code_Point}/u;
    for (const name of ["report\uFE0F.pdf", "report\u034F.pdf", "\u3164.pdf", "\u115F\u1160.pdf", "a\uFFA0b.pdf", "x\u{E0100}.pdf", "a\u180Bb.pdf"]) {
      const stored = storedName(name, "pdf");
      assert.ok(!invisible.test(stored), `stored ${JSON.stringify(stored)}`);
      assert.ok(!invisible.test(safeZipSegment(name)), `zip ${JSON.stringify(safeZipSegment(name))}`);
    }
  });
  it("rejects HTML renamed to .pdf", async () => {
    assert.ok("error" in (await checkUpload(file("notes.pdf", "<html><script>x</script>"))));
  });
  it("rejects a plain ZIP renamed to .docx, accepts a real OOXML structure", async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode("payload.exe")]);
    assert.ok("error" in (await checkUpload(file("report.docx", zip))));
    const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode("[Content_Types].xml word/document.xml")]);
    assert.ok(!("error" in (await checkUpload(file("report.docx", docx)))));
  });
  it("rejects WAV renamed to .webp, disallowed extensions, empty and oversized files", async () => {
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    assert.ok("error" in (await checkUpload(file("pic.webp", wav))));
    assert.ok("error" in (await checkUpload(file("run.exe", "MZ"))));
    assert.ok("error" in (await checkUpload(file("empty.txt", ""))));
    assert.ok("error" in (await checkUpload(file("big.txt", new Uint8Array(MAX_UPLOAD_BYTES + 1)))));
  });
  it("rejects binary content in a text file", async () => {
    assert.ok("error" in (await checkUpload(file("data.csv", new Uint8Array([0x61, 0x00, 0x62])))));
  });
});

describe("download disposition", () => {
  it("opens images inline, staff PDFs inline, student PDFs as downloads", () => {
    assert.equal(isInlineSafe("image/png", "student"), true);
    assert.equal(isInlineSafe("application/pdf", "instructor"), true);
    assert.equal(isInlineSafe("application/pdf", "student"), false);
    assert.equal(isInlineSafe("text/csv", "instructor"), false);
  });
  // Round 2 (T1-assign-14): the header value is built for any name without throwing, and only
  // RFC 8187 attr-chars stay unencoded (encodeURIComponent leaves ' ( ) * alone).
  it("builds a filename* header for any name without throwing", () => {
    assert.equal(contentDisposition("attachment", "report (final)'s*.pdf"), "attachment; filename*=UTF-8''report%20%28final%29%27s%2A.pdf");
    assert.equal(contentDisposition("inline", "हिंदी.pdf"), `inline; filename*=UTF-8''${encodeURIComponent("हिंदी.pdf")}`);
    assert.equal(contentDisposition("attachment", "a\uD835.zip"), "attachment; filename*=UTF-8''a%EF%BF%BD.zip", "a lone surrogate becomes U+FFFD");
  });
});

describe("CSV export", () => {
  it("neutralises spreadsheet formulas and quotes every cell", async () => {
    const text = await csvResponse("x", [["=HYPERLINK(\"http://evil\")", "+1", "-2", "@cmd", "plain", 'say "hi"']]).text();
    assert.equal(text.replace(/^﻿/, ""), `"'=HYPERLINK(""http://evil"")","'+1","'-2","'@cmd","plain","say ""hi"""`);
  });
  it("sanitises the download filename", () => {
    const res = csvResponse("Quiz 1: Arrays/../../etc", [["a"]]);
    assert.match(res.headers.get("content-disposition") ?? "", /filename="Quiz_1_Arrays_etc\.csv"/);
  });
});

describe("course staff capabilities", () => {
  it("instructors and coordinators can do everything in their course", () => {
    for (const role of ["instructor", "coordinator"] as const)
      for (const cap of ["course.view", "course.manage", "grade.view", "grade.edit", "discussion.moderate"] as const) assert.equal(staffCan(role, cap), true);
  });
  it("teaching assistants can view, grade and moderate, but not manage the course", () => {
    assert.equal(staffCan("teaching_assistant", "grade.edit"), true);
    assert.equal(staffCan("teaching_assistant", "discussion.moderate"), true);
    assert.equal(staffCan("teaching_assistant", "course.manage"), false);
  });
  it("only coordinators manage the course staff", () => {
    assert.equal(staffCan("coordinator", "staff.manage"), true);
    assert.equal(staffCan("instructor", "staff.manage"), false);
    assert.equal(staffCan("teaching_assistant", "staff.manage"), false);
  });
  it("non-staff can do nothing (fails closed)", () => {
    assert.equal(staffCan(null, "course.view"), false);
    assert.equal(staffCan(undefined, "grade.view"), false);
  });
});

describe("attendance arithmetic (policy passed in, never assumed)", () => {
  const c = (present: number, late: number, absent: number, excused: number) => ({ present, late, absent, excused });
  it("excused classes are left out of the count", () => {
    assert.equal(attendancePercent(c(3, 0, 1, 2), 100), 75);
  });
  it("a late mark counts as the configured share of present", () => {
    assert.equal(attendancePercent(c(2, 2, 0, 0), 100), 100);
    assert.equal(attendancePercent(c(2, 2, 0, 0), 50), 75);
    assert.equal(attendancePercent(c(2, 2, 0, 0), 0), 50);
  });
  it("has no percentage before anything counts", () => {
    assert.equal(attendancePercent(c(0, 0, 0, 3), 100), null);
  });
  it("flags only when a minimum is configured", () => {
    assert.equal(belowThreshold(60, 75), true);
    assert.equal(belowThreshold(75, 75), false);
    assert.equal(belowThreshold(10, null), false);
    assert.equal(belowThreshold(null, 75), false);
  });
});

/* ------------------- 4.4: question types, grading methods, random picks ------------------- */

const noAnswer: Response = { selectedIndex: null, selectedIndexes: null, textAnswer: null, numberAnswer: null };
const answerKey = (k: Partial<AnswerKey> & Pick<AnswerKey, "type">): AnswerKey => ({ correctIndex: null, correctIndexes: null, acceptedAnswers: null, numericAnswer: null, tolerance: null, ...k });

describe("answer checking edge cases (spec 1, criterion 4)", () => {
  it("single choice / true-false: no answer is wrong, never an error", () => {
    assert.equal(isCorrect(answerKey({ type: "true_false", correctIndex: 0 }), noAnswer), false);
    assert.equal(isCorrect(answerKey({ type: "single", correctIndex: 0 }), null), false);
  });
  it("multiple answer: order and repeats in the selection don't matter, extras do", () => {
    const q = answerKey({ type: "multiple", correctIndexes: [3, 1] });
    assert.equal(isCorrect(q, { ...noAnswer, selectedIndexes: [1, 3, 3, 1] }), true);
    assert.equal(isCorrect(q, { ...noAnswer, selectedIndexes: [1, 3, 5] }), false);
    assert.equal(isCorrect(q, { ...noAnswer, selectedIndexes: null }), false);
    assert.equal(isCorrect(answerKey({ type: "multiple", correctIndexes: [] }), { ...noAnswer, selectedIndexes: [] }), false, "an empty key never matches");
  });
  it("short answer: tabs/newlines collapse, case and outer spaces ignored, otherwise exact", () => {
    const q = answerKey({ type: "short_answer", acceptedAnswers: ["Depth  first search"] });
    assert.equal(isCorrect(q, { ...noAnswer, textAnswer: "\tdepth\nFIRST   search  " }), true);
    assert.equal(isCorrect(q, { ...noAnswer, textAnswer: "depth-first search" }), false, "punctuation is not ignored");
    assert.equal(isCorrect(q, { ...noAnswer, textAnswer: "depth first" }), false, "no partial match");
    assert.equal(isCorrect(answerKey({ type: "short_answer", acceptedAnswers: [] }), { ...noAnswer, textAnswer: "" }), false);
  });
  it("short answer: composed and decomposed accents are the same answer (NFC)", () => {
    assert.equal(normalizeShortAnswer("Café"), normalizeShortAnswer("Café"));
    assert.equal(isCorrect(answerKey({ type: "short_answer", acceptedAnswers: ["Café"] }), { ...noAnswer, textAnswer: "café" }), true);
  });
  it("numerical: inclusive tolerance on both sides, negatives, no tolerance = exact", () => {
    const q = answerKey({ type: "numerical", numericAnswer: -2.5, tolerance: 0.5 });
    assert.equal(isCorrect(q, { ...noAnswer, numberAnswer: -3 }), true);
    assert.equal(isCorrect(q, { ...noAnswer, numberAnswer: -2 }), true);
    assert.equal(isCorrect(q, { ...noAnswer, numberAnswer: -1.99 }), false);
    assert.equal(isCorrect(q, { ...noAnswer, numberAnswer: -3.01 }), false);
    const exact = answerKey({ type: "numerical", numericAnswer: 10, tolerance: null });
    assert.equal(isCorrect(exact, { ...noAnswer, numberAnswer: 10 }), true);
    assert.equal(isCorrect(exact, { ...noAnswer, numberAnswer: 10.001 }), false);
    assert.equal(isCorrect(exact, { ...noAnswer, numberAnswer: Number.POSITIVE_INFINITY }), false);
    assert.equal(isCorrect(exact, { ...noAnswer, numberAnswer: null }), false);
  });
});

describe("attempt score = sum of points (criterion 5)", () => {
  it("counts only the questions the attempt was given, each with its own points", () => {
    const given = [
      { id: "a", points: 2, ...answerKey({ type: "true_false", correctIndex: 1 }) },
      { id: "b", points: 5, ...answerKey({ type: "short_answer", acceptedAnswers: ["heap"] }) },
    ];
    const answers = new Map<string, Response>([
      ["a", { ...noAnswer, selectedIndex: 1 }],
      ["b", { ...noAnswer, textAnswer: " HEAP " }],
      ["not-given", { ...noAnswer, selectedIndex: 0 }],
    ]);
    assert.equal(scoreAttempt(given, answers), 7);
    assert.equal(scoreAttempt(given, new Map()), 0);
  });
});

describe("grading methods (criterion 8)", () => {
  it("first / last follow the attempt number, not the order given", () => {
    const a = [{ attemptNumber: 3, score: 9, total: 10 }, { attemptNumber: 1, score: 2, total: 10 }, { attemptNumber: 2, score: 5, total: 10 }];
    assert.deepEqual(gradedResult(a, "first"), { score: 2, total: 10 });
    assert.deepEqual(gradedResult(a, "last"), { score: 9, total: 10 });
  });
  it("average is rounded to 2 decimals; highest picks the best attempt", () => {
    const a = [{ attemptNumber: 1, score: 1, total: 3 }, { attemptNumber: 2, score: 2, total: 3 }, { attemptNumber: 3, score: 2, total: 3 }];
    assert.deepEqual(gradedResult(a, "average"), { score: 1.67, total: 3 });
    assert.deepEqual(gradedResult(a, "highest"), { score: 2, total: 3 });
  });
  it("one attempt gives the same value under every method (the pre-4.4 behaviour)", () => {
    for (const m of ["highest", "average", "first", "last"] as const) assert.deepEqual(gradedResult([{ attemptNumber: 1, score: 4, total: 6 }], m), { score: 4, total: 6 });
  });
  it("the browser suite's example: 11 then 7 of 11 → average 9", () => {
    assert.deepEqual(gradedResult([{ attemptNumber: 1, score: 11, total: 11 }, { attemptNumber: 2, score: 7, total: 11 }], "average"), { score: 9, total: 11 });
  });
});

describe("question validation (criteria 4 and 5)", () => {
  it("refuses a correct option that doesn't exist", () => {
    assert.equal(questionInput.safeParse({ type: "single", prompt: "x", options: ["a", "b"], correctIndex: 2 }).success, false);
    assert.equal(questionInput.safeParse({ type: "multiple", prompt: "x", options: ["a", "b"], correctIndexes: [0, 2] }).success, false);
    assert.equal(questionInput.safeParse({ type: "true_false", prompt: "x", correctIndex: 2 }).success, false);
    assert.equal(questionInput.safeParse({ type: "single", prompt: "x", options: ["a"], correctIndex: 0 }).success, false, "needs 2 options");
  });
  it("points: positive whole numbers, default 1, at most 100", () => {
    assert.equal(questionInput.parse({ type: "true_false", prompt: "x", correctIndex: 1 }).points, 1);
    assert.equal(questionInput.safeParse({ type: "true_false", prompt: "x", correctIndex: 1, points: -1 }).success, false);
    assert.equal(questionInput.safeParse({ type: "true_false", prompt: "x", correctIndex: 1, points: 101 }).success, false);
    assert.equal(questionInput.parse({ type: "true_false", prompt: "x", correctIndex: 1, points: 7 }).points, 7);
  });
  it("normalises the stored key: sorted unique correct options, collapsed accepted answers, tolerance 0", () => {
    const m = questionInput.parse({ type: "multiple", prompt: "x", options: ["a", "b", "c"], correctIndexes: [2, 0, 2] });
    assert.deepEqual(m.correctIndexes, [0, 2]);
    assert.equal(m.correctIndex, null);
    const sa = questionInput.parse({ type: "short_answer", prompt: "x", acceptedAnswers: ["Binary   Heap", "binary heap", " min-heap "] });
    assert.deepEqual(sa.acceptedAnswers, ["Binary Heap", "min-heap"]);
    const n = questionInput.parse({ type: "numerical", prompt: "x", numericAnswer: 3 });
    assert.equal(n.tolerance, 0);
    assert.deepEqual(n.options, []);
  });
  it("tags: at most 10, each at most 40 characters", () => {
    const many = Array.from({ length: 15 }, (_, i) => `t${i}`).join(",");
    assert.equal(parseTags(many).length, 10);
    assert.equal(parseTags("x".repeat(60))[0].length, 40);
    assert.deepEqual(parseTags(""), []);
  });
  it("staff answer summaries per type", () => {
    const base = { options: [] as string[], correctIndex: null, correctIndexes: null, acceptedAnswers: null, numericAnswer: null, tolerance: null };
    assert.equal(answerSummary({ ...base, type: "single", options: ["a", "b"], correctIndex: 1 }), "b");
    assert.equal(answerSummary({ ...base, type: "multiple", options: ["a", "b", "c"], correctIndexes: [0, 2] }), "a + c");
    assert.equal(answerSummary({ ...base, type: "short_answer", acceptedAnswers: ["x", "y"] }), "x | y");
    assert.equal(answerSummary({ ...base, type: "numerical", numericAnswer: 9.81, tolerance: 0.05 }), "9.81 ± 0.05");
  });
});

describe("random slots (criterion 6)", () => {
  const pool = (slot: string, n: number, position: number) => Array.from({ length: n }, (_, i) => ({ id: `${slot}${i}`, position, slotId: slot as string | null }));
  it("two slots and fixed questions keep the quiz order; picks come from their own pool", () => {
    const qs = [{ id: "f0", position: 0, slotId: null }, ...pool("A", 5, 1), { id: "f2", position: 2, slotId: null }, ...pool("B", 3, 3)];
    const given = chooseQuestions(qs, [{ id: "A", position: 1, pickCount: 2 }, { id: "B", position: 3, pickCount: 3 }]).map((q) => q.id);
    assert.equal(given.length, 7);
    assert.equal(given[0], "f0");
    assert.ok(given.slice(1, 3).every((id) => id.startsWith("A")));
    assert.equal(given[3], "f2");
    assert.deepEqual(given.slice(4).sort(), ["B0", "B1", "B2"]);
  });
  it("prefers the least-used questions deterministically", () => {
    const qs = pool("A", 4, 0);
    const usage = new Map([["A0", 3], ["A1", 0], ["A2", 2], ["A3", 1]]);
    for (let i = 0; i < 10; i++) assert.deepEqual(chooseQuestions(qs, [{ id: "A", position: 0, pickCount: 2 }], usage).map((q) => q.id).sort(), ["A1", "A3"]);
  });
  it("four starts on a pool of 4 with 1 pick each give 4 different questions", () => {
    const qs = pool("A", 4, 0);
    const usage = new Map<string, number>();
    const seenIds = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const [q] = chooseQuestions(qs, [{ id: "A", position: 0, pickCount: 1 }], usage);
      seenIds.add(q.id);
      usage.set(q.id, (usage.get(q.id) ?? 0) + 1);
    }
    assert.equal(seenIds.size, 4);
  });
  it("an attempt's layout decides which questions count", () => {
    assert.deepEqual(givenQuestionIds({ questionOrder: ["A2", "f0"], optionOrders: {} }, [{ id: "f0", slotId: null }, { id: "A2", slotId: "A" }]), ["A2", "f0"]);
  });
});

/* ------------- spec 2 (4.5): several files, "download all" ZIP (QA, tester 1) ------------- */

describe("multi-file uploads: count and request budget (spec 2, criterion 1)", () => {
  const txt = (name: string, size: number) => new File([new Uint8Array(size).fill(65)], name, { type: "text/plain" });
  it("the per-assignment maximum is bounded by 20 and all files of a request share the 8 MB budget", () => {
    assert.equal(MAX_FILES_LIMIT, 20);
    assert.ok(MAX_REQUEST_UPLOAD_BYTES <= 8 * 1024 * 1024, "must leave room under the 9 MB body limit");
  });
  it("accepts files totalling exactly the budget, refuses one byte more", async () => {
    const half = MAX_REQUEST_UPLOAD_BYTES / 2;
    const ok = await checkUploads([txt("a.txt", half), txt("b.txt", half)], 3);
    assert.ok(Array.isArray(ok) && ok.length === 2);
    const over = await checkUploads([txt("a.txt", half), txt("b.txt", half + 1)], 3);
    assert.ok(!Array.isArray(over) && /8 MB or smaller in total/.test(over.error));
  });
  it("ignores non-file form values and empty file inputs; nothing chosen is an empty list", async () => {
    assert.deepEqual(await checkUploads(["not a file", new File([], "")], 1), []);
    const r = await checkUploads(["x", txt("a.txt", 3)], 1);
    assert.ok(Array.isArray(r) && r.length === 1 && r[0].name === "a.txt");
  });
  // T2-assign-14: only the blank entry of an unused input (no name, no bytes) is "no file". A
  // named empty file the user chose is refused, never skipped in silence (which saved a
  // version without the attached file).
  it("the blank entry of an unused file input is ignored, as the Server Action parser delivers it", async () => {
    // busboy drops filename="" and the File is created with the name "undefined".
    const blank = new File([], "undefined", { type: "application/octet-stream" });
    assert.deepEqual(await checkUploads([blank], 1), []);
    const r = await checkUploads([blank, txt("a.txt", 3)], 1);
    assert.ok(Array.isArray(r) && r.length === 1 && r[0].name === "a.txt");
  });
  it("a named empty file is refused, alone or next to a real one", async () => {
    const alone = await checkUploads([new File([], "empty.txt", { type: "text/plain" })], 1);
    assert.ok(!Array.isArray(alone) && alone.error === "The file is empty.", JSON.stringify(alone));
    const mixed = await checkUploads([new File([], "blank.txt"), txt("real.txt", 4)], 3);
    assert.ok(!Array.isArray(mixed) && /blank\.txt: The file is empty\./.test(mixed.error), JSON.stringify(mixed));
  });
  it("a single file is checked on its own limits (8 MB) and its stored name is made safe", async () => {
    const r = await checkUploads([txt("my report?.txt", 10)], 1);
    assert.ok(Array.isArray(r) && r[0].name === "my report_.txt");
    const big = await checkUploads([txt("big.txt", MAX_REQUEST_UPLOAD_BYTES + 1)], 1);
    assert.ok(!Array.isArray(big) && /8 MB or smaller/.test(big.error));
  });
  it("the count is checked before any content is read (1 allowed, 2 sent)", async () => {
    const r = await checkUploads([txt("a.txt", 1), new File([new Uint8Array([0])], "bad.exe")], 1);
    assert.ok(!Array.isArray(r) && r.error === "You can attach at most 1 file.");
  });
});

/** Parses a stored ZIP strictly: local headers, central directory and end record must agree. */
function parseZip(zip: Uint8Array) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  const count = v.getUint16(end + 10, true);
  assert.equal(v.getUint16(end + 8, true), count, "entries on this disk = total");
  const cdSize = v.getUint32(end + 12, true);
  const cdStart = v.getUint32(end + 16, true);
  assert.equal(cdStart + cdSize, end, "central directory ends where the end record starts");
  const entries: { name: string; data: Uint8Array; time: number; date: number }[] = [];
  let p = cdStart;
  let expectedLocal = 0;
  for (let i = 0; i < count; i++) {
    assert.equal(v.getUint32(p, true), 0x02014b50);
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    assert.equal(local, expectedLocal, "entries are contiguous, in order");
    assert.equal(flags & 0x0800, 0x0800, "UTF-8 names flag");
    assert.equal(method, 0, "stored");
    assert.equal(csize, usize);
    // The local header repeats the same facts.
    assert.equal(v.getUint32(local, true), 0x04034b50);
    assert.equal(v.getUint32(local + 14, true), crc);
    assert.equal(v.getUint32(local + 18, true), csize);
    assert.equal(v.getUint16(local + 26, true), nameLen);
    const start = local + 30 + nameLen + v.getUint16(local + 28, true);
    const data = zip.subarray(start, start + csize);
    assert.equal(crc32(data), crc, "CRC matches the stored bytes");
    entries.push({ name: new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen)), data, time: v.getUint16(p + 12, true), date: v.getUint16(p + 14, true) });
    expectedLocal = start + csize;
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  assert.equal(expectedLocal, cdStart, "central directory follows the last entry");
  return entries;
}

describe("ZIP writer structure (spec 2, criterion 5)", () => {
  it("local headers, central directory and end record agree; Node Buffers are accepted", async () => {
    const entries = parseZip(
      await zipBytes([
        { path: "submissions.csv", data: () => new TextEncoder().encode("a,b") },
        { path: "24CS1001/report.pdf", data: async () => Buffer.from("%PDF-1.4") },
        { path: "24CS1001/online-text.txt", data: () => new Uint8Array() },
      ]),
    );
    assert.deepEqual(entries.map((e) => e.name), ["submissions.csv", "24CS1001/report.pdf", "24CS1001/online-text.txt"]);
    assert.equal(new TextDecoder().decode(entries[1].data), "%PDF-1.4");
  });
  it("stores the version's time as an MS-DOS date and time (local, 2-second steps)", async () => {
    const at = new Date(2026, 10, 29, 18, 30, 43);
    const [e] = parseZip(await zipBytes([{ path: "a.txt", data: () => new Uint8Array([1]), modified: at }]));
    assert.equal(e.time, (18 << 11) | (30 << 5) | 21);
    assert.equal(e.date, ((2026 - 1980) << 9) | (11 << 5) | 29);
    const [old] = parseZip(await zipBytes([{ path: "b.txt", data: () => new Uint8Array([1]), modified: new Date(1970, 0, 1) }]));
    assert.equal(old.date >> 9, 0, "dates before 1980 are clamped to 1980");
  });
  it("reads each file only when its entry is written (one file in memory at a time)", async () => {
    const order: string[] = [];
    const stream = zipStream(["a", "b", "c"].map((n) => ({ path: `${n}.txt`, data: () => (order.push(n), new Uint8Array([1])) })));
    const reader = stream.getReader();
    await reader.read(); // first local header
    assert.deepEqual(order, ["a"]);
    while (!(await reader.read()).done);
    assert.deepEqual(order, ["a", "b", "c"]);
  });
  it("refuses more entries than a classic ZIP can hold instead of writing a corrupt archive", () => {
    const many = Array.from({ length: 0x10000 }, (_, i) => ({ path: `${i}.txt`, data: () => new Uint8Array() }));
    assert.throws(() => zipStream(many), /Too many files/);
  });
});

describe("safe names inside the archive (spec 2, criterion 5)", () => {
  // Letters, combining marks (round 2, T1-assign-15: Indic vowel signs and viramas are \p{M})
  // and digits of any script, plus . _ - space ( ). Everything else must still be replaced.
  const SAFE = /^[\p{L}\p{M}\p{N}._\- ()]+$/u;
  it("never yields a separator, a dot-name, a control character or an empty segment", () => {
    const evil = ["../x", "..\\..\\x", "/etc/passwd", "C:\\boot.ini", "a\u0000b.txt", "line\nbreak.txt", "tab\there", "\u202Etxt.exe", "...", " . ", "", "%2e%2e", "~/.ssh/id_rsa", "a/../../b"];
    for (const name of evil) {
      const s = safeZipSegment(name);
      assert.ok(s.length > 0 && SAFE.test(s), `${JSON.stringify(name)} -> ${JSON.stringify(s)}`);
      assert.ok(!s.startsWith(".") && s !== "..", `${JSON.stringify(name)} -> ${JSON.stringify(s)}`);
    }
  });
  it("prefixes every Windows device name, with or without an extension", () => {
    for (const n of ["CON", "con.txt", "PRN.pdf", "aux", "NUL.tar.gz", "COM1", "com9.txt", "LPT1", "lpt9.doc"]) assert.ok(safeZipSegment(n).startsWith("_"), n);
    assert.equal(safeZipSegment("console.txt"), "console.txt");
  });
  it("uses the fallback when nothing usable is left", () => {
    assert.equal(safeZipSegment("///", "student-ab12cd34"), "student-ab12cd34");
    assert.equal(safeZipSegment("....", "file"), "file");
  });
  it("normalises Unicode to NFC so the same name is written the same way", () => {
    assert.equal(safeZipSegment("re\u0301sume\u0301.pdf"), "r\u00e9sum\u00e9.pdf");
  });
  it("a long stored name (uploads keep up to 120 characters) stays within 100 characters, keeps its extension and doesn't end with a dot or space", () => {
    for (const name of ["a".repeat(110) + ".pdf", "b".repeat(99) + ". c.docx", "c".repeat(116) + ".txt"]) {
      const s = safeZipSegment(name);
      assert.ok(s.length <= 100, `${s.length} characters`);
      assert.ok(!/[. ]$/.test(s), `ends with ${JSON.stringify(s.slice(-3))}`);
      assert.equal(s.split(".").pop(), name.split(".").pop(), `extension lost: ${s.slice(-12)}`);
    }
  });
  // Round 2 (T1-assign-14): the 100-character cut counts UTF-16 units, so it can split a
  // surrogate pair (styled "bold" letters, CJK extension B). The lone half makes
  // encodeURIComponent throw in the download route (Content-Disposition) and is written as
  // U+FFFD inside the archive.
  it("a cut never splits a character, so the name stays encodable", () => {
    const bold = "\u{1D400}"; // MATHEMATICAL BOLD CAPITAL A, a letter outside the BMP
    for (const name of [`CS201-x${bold.repeat(50)}-submissions`, `${"a".repeat(95)}${bold}b.pdf`, `${"\u{20000}".repeat(60)}.docx`]) {
      const s = safeZipSegment(name, "submissions");
      assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s), `lone surrogate in ${JSON.stringify(s.slice(-6))}`);
      assert.doesNotThrow(() => encodeURIComponent(s));
    }
  });
  // Round 2 (T1-assign-15): Indic vowel signs and viramas are combining marks (\p{M}), not
  // letters, so they were replaced by "_" and a Hindi title became unreadable.
  it("keeps the combining marks of Indic scripts (Hindi, Tamil)", () => {
    for (const name of ["हिंदी निबंध.docx", "CS201-असाइनमेंट-submissions", "தமிழ்.pdf"]) {
      assert.equal(safeZipSegment(name), name);
    }
  });
  // Round 2 (dev 2): a cut keeps whole characters, so a Hindi letter is not separated from
  // its vowel sign, and a numbered duplicate of a long non-BMP name stays well formed.
  it("cuts between whole characters, also when numbering duplicates", () => {
    const hindi = safeZipSegment(`${"कि".repeat(60)}.pdf`); // each "कि" is one character of two code units
    assert.ok(hindi.length <= 100 && /^(कि)+\.pdf$/.test(hindi), hindi);
    const used = new Set<string>();
    const long = safeZipSegment(`${"\u{1D400}".repeat(60)}.pdf`);
    uniqueName(used, long);
    const second = uniqueName(used, long);
    assert.ok(second.length <= 100 && second.endsWith(" (2).pdf"), second.slice(-12));
    assert.doesNotThrow(() => encodeURIComponent(second));
  });
  it("numbers duplicates case-insensitively, also without an extension and for dot-files", () => {
    const used = new Set<string>(["submissions.csv"]);
    assert.equal(uniqueName(used, "Submissions.CSV"), "Submissions (2).CSV");
    assert.equal(uniqueName(used, "notes"), "notes");
    assert.equal(uniqueName(used, "NOTES"), "NOTES (2)");
    assert.equal(uniqueName(used, "notes"), "notes (3)");
    assert.equal(uniqueName(used, "online-text.txt"), "online-text.txt");
    assert.equal(uniqueName(used, "online-text.txt"), "online-text (2).txt");
  });
});

describe("ZIP manifest CSV (spec 2, criterion 5)", () => {
  it("starts with a BOM and neutralises formulas in names", () => {
    const text = csvString([["Student ID", "Name"], ["24CS1001", '=HYPERLINK("http://evil")']]);
    assert.ok(text.startsWith("\uFEFF"));
    assert.equal(text.slice(1), `"Student ID","Name"\r\n"24CS1001","'=HYPERLINK(""http://evil"")"`);
  });
});

/* ---------- 4.6 gradebook (QA round 1, tester 1): independent checks of the pure rules ---------- */

describe("gradebook 4.6: weighted total against an independent formula", () => {
  const cats = [
    { id: "a", name: "A", weight: 50 },
    { id: "b", name: "B", weight: 30 },
    { id: "c", name: "C", weight: 20 },
  ];
  const g = (earned: number, possible: number, categoryId: string | null, counted = true) => ({
    earned: counted ? earned : null,
    possible,
    counted,
    status: (counted ? "graded" : "upcoming") as "graded" | "upcoming",
    categoryId,
  });
  it("equals the sum of weight x percentage over the categories with counted items, re-normalised, on random books", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let n = 0; n < 1500; n++) {
      const cells = Array.from({ length: 1 + Math.floor(rand() * 9) }, () => {
        const possible = 1 + Math.floor(rand() * 40);
        return g(Math.floor(rand() * (possible + 1)), possible, cats[Math.floor(rand() * 3)].id, rand() < 0.7);
      });
      const parts = cats
        .map((c) => {
          const mine = cells.filter((x) => x.counted && x.categoryId === c.id);
          const possible = mine.reduce((s, x) => s + x.possible, 0);
          return possible > 0 ? { w: c.weight, pct: (mine.reduce((s, x) => s + (x.earned ?? 0), 0) / possible) * 100 } : null;
        })
        .filter((x): x is { w: number; pct: number } => x != null);
      const expected = parts.length ? parts.reduce((s, x) => s + x.w * x.pct, 0) / parts.reduce((s, x) => s + x.w, 0) : null;
      const t = weightedTotal(cells, cats);
      if (expected == null) assert.equal(t.percent, null);
      else assert.ok(Math.abs(t.percent! - expected) < 1e-9, `${t.percent} vs ${expected}`);
      assert.equal(t.letter?.letter ?? null, expected == null ? null : letterFor(Math.round(expected))?.letter);
    }
  });
  it("a single category with counted items carries the whole total whatever its weight", () => {
    assert.equal(weightedTotal([g(8, 10, "c")], cats).percent, 80);
  });
  it("an item whose category is unknown (deleted) is reported, never counted", () => {
    const t = weightedTotal([g(10, 10, "a"), g(0, 10, "gone")], cats);
    assert.equal(t.percent, 100);
    assert.equal(t.uncategorised, 1);
  });
  it("the letter follows the displayed whole-number percentage (89.5% shows 90% and is an O)", () => {
    // 179/200 = 89.5%: Math.round gives 90, so O; 1789/2000 = 89.45% gives 89, so A+.
    assert.equal(weightedTotal([g(179, 200, "a")], cats).letter?.letter, "O");
    assert.equal(weightedTotal([g(1789, 2000, "a")], cats).letter?.letter, "A+");
  });
  it("categoryResults ignores uncounted cells and rounds the earned sum to 2 decimals", () => {
    const r = categoryResults([g(0.1, 1, "a"), g(0.2, 1, "a"), g(5, 5, "a", false)], cats);
    assert.equal(r[0].earned, 0.3);
    assert.equal(r[0].possible, 2);
    assert.equal(r[1].percent, null);
  });
});

describe("gradebook 4.6: scale validation edge cases", () => {
  const band = (letter: string, min: number, points = 1): GradeBand => ({ letter, label: "", min, points });
  it("accepts a one-band scale at 0 and a scale with a band at 100", () => {
    assert.equal(scaleProblem([band("P", 0)]), null);
    assert.equal(scaleProblem([band("T", 100), band("F", 0)]), null);
  });
  it("refuses empty, more than 20 bands, blank or over-long letters", () => {
    assert.match(scaleProblem([]) ?? "", /at least one/i);
    assert.match(scaleProblem(Array.from({ length: 21 }, (_, i) => band(`L${i}`, 100 - i * 5))) ?? "", /at most 20/i);
    assert.match(scaleProblem([band("   ", 0)]) ?? "", /letter/);
    assert.match(scaleProblem([band("ABCDEFGHI", 0)]) ?? "", /8 characters/);
  });
  it("treats letters differing only by case or surrounding spaces as the same letter", () => {
    assert.match(scaleProblem([band("A", 50), band(" a ", 0)]) ?? "", /twice/);
  });
  it("refuses fractional and out-of-range minimums, points above 100 and NaN points", () => {
    assert.match(scaleProblem([band("A", 50.5), band("F", 0)]) ?? "", /whole number/);
    assert.match(scaleProblem([band("A", 101), band("F", 0)]) ?? "", /whole number/);
    assert.match(scaleProblem([band("A", 50, 101), band("F", 0)]) ?? "", /points/);
    assert.match(scaleProblem([band("A", 50, Number.NaN), band("F", 0)]) ?? "", /points/);
  });
  it("letterFor sorts an unsorted scale and finds a band for every percentage", () => {
    const scale = [band("F", 0, 0), band("A", 80, 4), band("B", 50, 2)];
    assert.equal(letterFor(79.99, scale)?.letter, "B");
    assert.equal(letterFor(80, scale)?.letter, "A");
    for (let p = 0; p <= 100; p++) assert.ok(letterFor(p, scale));
    assert.equal(letterFor(null, scale), null);
    assert.equal(letterFor(Number.NaN, scale), null);
  });
  it("an empty scale falls back to the default 10-point scale", () => {
    assert.equal(letterFor(95, [])?.letter, "O");
  });
});

describe("gradebook 4.6: course-total override edge cases", () => {
  const total = courseTotal([{ earned: 30, possible: 100, counted: true, status: "graded" }]);
  it("with both a percentage and a letter the letter wins but the percentage is kept", () => {
    const t = applyCourseOverride(total, { percent: 95, letter: "P" });
    assert.equal(t.percent, 95);
    assert.equal(t.letter?.letter, "P");
    assert.equal(t.calculatedLetter?.letter, "F");
  });
  it("an override percentage right at a band edge uses the rounded value (89.5 gives O)", () => {
    assert.equal(applyCourseOverride(total, { percent: 89.5, letter: null }).letter?.letter, "O");
  });
  it("an override on a student with nothing counted yet still produces a total and letter", () => {
    const empty = courseTotal([]);
    assert.equal(empty.percent, null);
    const t = applyCourseOverride(empty, { percent: 72, letter: null });
    assert.equal(t.percent, 72);
    assert.equal(t.letter?.letter, "A");
    assert.equal(t.calculatedPercent, null);
  });
  it("a letter-only override on a student with nothing counted keeps the percentage empty", () => {
    const t = applyCourseOverride(courseTotal([]), { percent: null, letter: "B" });
    assert.equal(t.percent, null);
    assert.equal(t.letter?.letter, "B");
  });
  it("uses the course's own scale for the letter and its points", () => {
    const scale: GradeBand[] = [{ letter: "S", label: "", min: 0, points: 1 }];
    const t = applyCourseOverride(total, { percent: 10, letter: null }, scale);
    assert.equal(t.letter?.letter, "S");
    assert.equal(t.letter?.points, 1);
  });
});

describe("gradebook 4.6: capabilities", () => {
  it("TAs can edit item grades (overrides) and view, but not manage the course (scale, categories, course totals)", () => {
    assert.equal(staffCan("teaching_assistant", "grade.edit"), true);
    assert.equal(staffCan("teaching_assistant", "grade.view"), true);
    assert.equal(staffCan("teaching_assistant", "course.manage"), false);
    for (const role of ["instructor", "coordinator"] as const) {
      assert.equal(staffCan(role, "course.manage"), true);
      assert.equal(staffCan(role, "grade.edit"), true);
    }
  });
});
