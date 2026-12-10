/**
 * Adversarial tests for 4.5.0: several files per submission, submission versions, feedback
 * files and "download all" (SPEC-2). Every new or changed Server Action is replayed as a
 * crafted call (ids from the build manifest) by: a student, the TA, an instructor of a
 * course in another department, a department manager (HOD) of another department, and a
 * signed-out visitor. Attacks are judged by their EFFECT (what the submission, its versions
 * and its feedback files look like afterwards), not by the HTTP status. Also: leaks of other
 * students' files and of feedback files before grading, ZIP safety (names, traversal, CRC),
 * input edges (limits, sizes, file names, unicode) and parallel submits / uploads.
 *
 * Run against a FRESH seeded database and a server started from the same build:
 *   rm -rf .pglite && npm run db:migrate && npm run db:seed && npm run build
 *   EDUWAVE_ENV=local npm start -- -p 3100   ->   node tests/assign-attacks.mjs
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const PW = "eduwave2026";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
};
const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")).node;
const actionId = (name) => {
  const id = Object.entries(manifest).find(([, v]) => v.exportedName === name)?.[0];
  if (!id) throw new Error(`action ${name} not found in manifest`);
  return id;
};
/** A Server Action called with JSON-encodable arguments. */
/**
 * The gradebook category the item builder pre-selects for a new assignment or quiz in a
 * course (undefined when the course has no categories). CS201 uses weighted categories
 * (gradebook spec 3, seed), so a crafted create there must send one, exactly as the
 * builder does; otherwise it is refused for the missing category, not for what is tested.
 */
async function builderCategory(page, courseId) {
  const tab = await page.context().newPage();
  try {
    await tab.goto(`${BASE}/instructor/courses/${courseId}/assignments/new`);
    const sel = tab.locator("select[name=gradeCategoryId]").first();
    return (await sel.waitFor({ timeout: 10000 }).then(() => true, () => false)) ? await sel.inputValue() : undefined;
  } finally {
    await tab.close();
  }
}
async function callAction(page, name, args, path = "/instructor") {
  const res = await page.request.post(`${BASE}${path}`, {
    headers: { "Next-Action": actionId(name), "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: BASE },
    data: JSON.stringify(args),
    maxRedirects: 0,
  });
  return { status: res.status(), text: await res.text(), location: res.headers()["x-action-redirect"] ?? "" };
}
/**
 * A Server Action whose LAST argument is a FormData (form actions). React encodes it as
 * multipart fields "_1_<name>" referenced by "$K1"; the fields must precede the root "0".
 * `fields` is a list of [name, value]; a value is a string or a File.
 */
async function callFormAction(page, name, leading, fields, path = "/instructor") {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(`_1_${k}`, v);
  fd.append("0", JSON.stringify([...leading, "$K1"]));
  const res = await page.request.post(`${BASE}${path}`, {
    headers: { "Next-Action": actionId(name), Accept: "text/x-component", Origin: BASE },
    multipart: fd,
    maxRedirects: 0,
    timeout: 60_000,
  });
  return { status: res.status(), text: await res.text() };
}
const errorOf = (r) => r.text.match(/"error":"([^"]*)"/)?.[1] ?? null;
const successOf = (r) => r.text.match(/"success":"([^"]*)"/)?.[1] ?? null;

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const run = Date.now().toString().slice(-5);
async function signIn(identifier) {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email or student ID").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}
/** Fully streamed HTML (page source + RSC payload) of a path. */
async function html(page, path) {
  await page.goto(`${BASE}${path}`);
  await page.waitForLoadState("networkidle");
  return page.content();
}
const courseIds = async (page) => {
  await page.goto(`${BASE}/instructor/courses`);
  const links = await page.locator('a[href^="/instructor/courses/"]').evaluateAll((as) => as.map((a) => [a.textContent ?? "", a.getAttribute("href").split("/")[3]]));
  return Object.fromEntries(links.map(([t, id]) => [t.match(/[A-Z]{2}\d{3}/)?.[0], id]).filter(([c]) => c));
};
/** Assignment ids of a course page, by title prefix. */
async function assignmentIds(page, courseId) {
  await html(page, `/instructor/courses/${courseId}`);
  const links = await page.locator('a[href^="/instructor/assignments/"]').evaluateAll((as) => as.map((a) => [a.textContent ?? "", a.getAttribute("href").split("/")[3]]));
  return links;
}
/**
 * The grading page, per university ID: submission id, version token, latest version number,
 * links to files (name -> id) and feedback files (name -> { fileId, feedbackFileId }).
 */
async function gradingRows(page, assignmentId) {
  await html(page, `/instructor/assignments/${assignmentId}`);
  return page.locator("details").evaluateAll((ds) =>
    Object.fromEntries(
      ds
        .filter((d) => d.querySelector('input[name="submissionId"]'))
        .map((d) => {
          const uid = d.querySelector("summary .block")?.textContent?.split(/\s/)[0] ?? "";
          const fbBox = [...d.querySelectorAll("div")].find((x) => x.querySelector(':scope > p')?.textContent?.startsWith("Files for the student"));
          const fb = {};
          for (const li of fbBox ? fbBox.querySelectorAll("li") : []) {
            const a = li.querySelector('a[href^="/files/"]');
            fb[a.querySelector(".truncate").textContent] = { fileId: a.getAttribute("href").split("/")[2], feedbackFileId: li.querySelector('input[name="feedbackFileId"]')?.value };
          }
          const files = {};
          for (const a of d.querySelectorAll('a[href^="/files/"]')) if (!fbBox?.contains(a)) files[a.querySelector(".truncate").textContent] = a.getAttribute("href").split("/")[2];
          const latest = Number(d.textContent.match(/Version (\d+) \(latest/)?.[1] ?? 1);
          const nums = [...d.querySelectorAll("span")].map((s) => s.textContent.trim()).filter((t) => /^Version \d+$/.test(t)).map((t) => Number(t.slice(8)));
          return [uid, { nums, submissionId: d.querySelector('input[name="submissionId"]').value, version: d.querySelector('input[name="version"]')?.value, latest, files, feedback: fb, text: d.textContent }];
        }),
    ),
  );
}
/** The student's own view: latest version number, version count, file links (name -> id). */
async function studentView(page, assignmentId) {
  const h = await html(page, `/student/assignments/${assignmentId}`);
  const body = await page.locator("main").filter({ visible: true }).first().innerText();
  const links = await page.locator('main a[href^="/files/"]').evaluateAll((as) => as.map((a) => [a.querySelector(".truncate")?.textContent ?? a.textContent, a.getAttribute("href").split("/")[2]]));
  const versions = Number(body.match(/Submission history \((\d+) versions\)/)?.[1] ?? (/Submitted /.test(body) ? 1 : 0));
  return { h, body, links, versions };
}
const fileStatus = async (page, id) => (await page.request.get(`${BASE}/files/${id}`, { maxRedirects: 0 })).status();
/** Signed-out requests are redirected to the sign-in page by the proxy (307) or refused (401). */
const okStatus = (got, want) => (want === 401 ? got === 401 || got === 307 : got === want);

/* ------------------------------ sample files ------------------------------ */
const pdf = (label) => Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, "latin1");
const txt = (label) => Buffer.from(`${label}\n`, "utf8");
const file = (name, buf, type = "application/octet-stream") => new File([buf], name, { type });

/** Reads a stored ZIP: entries from the central directory, with CRC and local-header checks. */
function readZip(buf) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (d) => {
    let c = 0xffffffff;
    for (const b of d) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("no end of central directory");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central header ${i}`);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const lNameLen = buf.readUInt16LE(off + 26);
    const lExtra = buf.readUInt16LE(off + 28);
    const data = buf.subarray(off + 30 + lNameLen + lExtra, off + 30 + lNameLen + lExtra + size);
    entries.push({ name, data, crcOk: crc32(data) === crc });
    p += 46 + nameLen + extra + comment;
  }
  return entries;
}

let meera;
try {
  /* ------------------------------- setup ------------------------------- */
  meera = await signIn("meera.iyer@eduwave.edu"); // instructor CS201 + CS204, HOD of CSE
  const rahul = await signIn("rahul.verma@eduwave.edu"); // MA202, Mathematics department
  const ta = await signIn("karan.mehra@eduwave.edu"); // TA of CS201
  const ananya = await signIn("24CS1001"); // Lab 2: 2 versions + a feedback file (seed)
  const s2 = await signIn("24CS1002");
  const s3 = await signIn("24CS1003");
  const s4 = await signIn("24CS1004");
  const s10 = await signIn("24CS1010"); // not enrolled in CS204
  const anon = await (await browser.newContext()).newPage();
  const { CS201: cs201, CS204: cs204 } = await courseIds(meera);
  const { MA202: ma202 } = await courseIds(rahul);
  check("setup: course ids found", Boolean(cs201 && cs204 && ma202), JSON.stringify({ cs201, cs204, ma202 }));
  const a201 = await assignmentIds(meera, cs201);
  const byTitle = (list, t) => list.find(([x]) => x.startsWith(t))?.[1];
  const lab2 = byTitle(a201, "Lab 2");
  const lab4 = byTitle(a201, "Lab 4");
  const sql3 = byTitle(await assignmentIds(meera, cs204), "SQL worksheet 3");
  check("setup: seeded assignments found", Boolean(lab2 && lab4 && sql3));

  const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const base = { sectionId: "", instructions: "Attack target.", dueAt: due, maxPoints: 10, lateDays: 0 };
  // CS201 uses weighted categories (4.6): creates there send the category the builder pre-selects,
  // so a refusal below is for the reason under test, not for a missing category.
  const in201 = { gradeCategoryId: await builderCategory(meera, cs201) };
  const mk = await callAction(meera, "createAssignment", [{ courseId: cs201, title: `Attack lab ${run}`, ...base, ...in201, maxFiles: 3 }]);
  const atk = mk.location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  const mkMa = await callAction(rahul, "createAssignment", [{ courseId: ma202, title: `MA attack ${run}`, ...base, maxFiles: 2 }]);
  const atkMa = mkMa.location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  check("setup: instructor creates a 3-file assignment; MA202 instructor a 2-file one", Boolean(atk && atkMa), `${mk.status} ${mkMa.status}`);

  /* ----------------------- seeded data (criterion 8) ----------------------- */
  const lab2Rows = await gradingRows(meera, lab2);
  const ana = lab2Rows["24CS1001"];
  const anaFb = ana?.feedback["lab2-feedback.pdf"]?.fileId;
  const anaCode = ana?.files["linked_list.txt"];
  const anaNote = ana?.files["complexity-note.pdf"];
  check("seed: Lab 2 latest version is v2 with 2 files and a feedback file", ana?.latest === 2 && Boolean(anaFb && anaCode && anaNote), JSON.stringify({ latest: ana?.latest, files: ana?.files, fb: ana?.feedback }));
  const anaView = await studentView(ananya, lab2);
  check("seed: Ananya sees 2 versions and her grader's file", anaView.versions === 2 && /Files from your grader/.test(anaView.body) && anaView.links.some(([, id]) => id === anaFb));
  check("seed: Ananya can download her feedback file", (await fileStatus(ananya, anaFb)) === 200);
  for (const [who, page, want] of [["another student", s2, 404], ["MA202 instructor", rahul, 404], ["signed out", anon, 401], ["TA", ta, 200], ["instructor", meera, 200]]) {
    check(`seed feedback file: ${who} gets ${want}`, okStatus(await fileStatus(page, anaFb), want));
    check(`seed submission file: ${who} gets ${want}`, okStatus(await fileStatus(page, anaNote), want));
  }
  const s2Lab2 = await studentView(s2, lab2);
  check("leak: another student's Lab 2 page has none of Ananya's file ids", ![anaFb, anaCode, anaNote].some((id) => s2Lab2.h.includes(id)) && !s2Lab2.h.includes("lab2-feedback"));

  /* ------------------- createAssignment / updateAssignment ------------------- */
  for (const bad of [0, 21, -1, 1.5, "abc", 1e9, null]) {
    const r = await callAction(meera, "createAssignment", [{ courseId: cs201, title: `Bad max ${run} ${bad}`, ...base, ...in201, maxFiles: bad }]);
    check(`createAssignment refuses maxFiles=${JSON.stringify(bad)}`, !r.location && r.status < 500 && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 120)}`);
  }
  const ok20 = await callAction(meera, "createAssignment", [{ courseId: cs201, title: `Max20 ${run}`, ...base, ...in201, maxFiles: 20 }]);
  check("createAssignment accepts maxFiles=20 (the upper bound)", Boolean(ok20.location));
  for (const [who, page, course] of [["student", s2, cs201], ["TA", ta, cs201], ["other-dept instructor", rahul, cs201], ["HOD of another department", meera, ma202], ["signed out", anon, cs201]]) {
    const r = await callAction(page, "createAssignment", [{ courseId: course, title: `Evil ${run} ${who}`, ...base, ...(course === cs201 ? in201 : {}), maxFiles: 5 }]);
    check(`createAssignment as ${who} is refused`, !/assignments\//.test(r.location), `${r.status} ${r.location}`);
  }
  for (const [who, page, id] of [["student", s2, atk], ["TA", ta, atk], ["other-dept instructor", rahul, atk], ["HOD of another department", meera, atkMa], ["signed out", anon, atk]]) {
    const res = await callAction(page, "updateAssignment", [{ id, title: `Hijacked ${run}`, ...base, maxFiles: 20 }]);
    check(`updateAssignment as ${who} does not redirect to the saved assignment`, !/assignments\//.test(res.location), `${res.status} ${res.location}`);
  }
  const atkPage = await html(meera, `/instructor/assignments/${atk}`);
  const maPage = await html(rahul, `/instructor/assignments/${atkMa}`);
  check("updateAssignment attacks change nothing (title, max files)", /up to 3 file\(s\)/.test(atkPage) && /up to 2 file\(s\)/.test(maPage) && !atkPage.includes(`Hijacked ${run}`) && !maPage.includes(`Hijacked ${run}`));

  /* ------------------------------ submitAssignment ------------------------------ */
  const sub = (page, id, fields) => callFormAction(page, "submitAssignment", [null], [["assignmentId", id], ...fields], "/student");
  let r = await sub(s2, atk, [["text", "v1 text"], ["files", file("first.txt", txt("first"))], ["files", file("second.pdf", pdf("second"))]]);
  check("student submits 2 files to a 3-file assignment", /Submitted/.test(successOf(r) ?? ""), errorOf(r) ?? "");
  let v = await studentView(s2, atk);
  const first = Object.fromEntries(v.links)["first.txt"];
  const second = Object.fromEntries(v.links)["second.pdf"];
  check("both files are listed for the student", Boolean(first && second));
  r = await sub(s2, atk, [["text", "v2 text"], ["keep", second], ["files", file("third.txt", txt("third"))]]);
  check("resubmission keeps one file and adds one: version 2", /version 2 saved/.test(successOf(r) ?? ""), errorOf(r) ?? "");
  v = await studentView(s2, atk);
  check("student sees 2 versions", v.versions === 2, `${v.versions}`);

  // keep: another student's file / a file from an earlier version is ignored.
  r = await sub(s2, atk, [["text", "v3 text"], ["keep", anaCode], ["keep", first]]);
  let rows = await gradingRows(meera, atk);
  check("keep with another student's / an earlier version's file id links neither", rows["24CS1002"]?.latest === 3 && Object.keys(rows["24CS1002"].files).every((n) => n !== "linked_list.txt"), JSON.stringify(rows["24CS1002"]?.files));
  check("the student can't read the other student's file they tried to keep", (await fileStatus(s2, anaCode)) === 404);

  // Limits.
  const before = (await gradingRows(meera, atk))["24CS1002"].latest;
  const four = [1, 2, 3, 4].map((n) => ["files", file(`f${n}.txt`, txt(`f${n}`))]);
  r = await sub(s2, atk, [["text", "x"], ...four]);
  check("4 new files on a 3-file assignment are refused", Boolean(errorOf(r)), errorOf(r) ?? successOf(r) ?? r.text.slice(0, 100));
  r = await sub(s2, atk, [["text", "x"], ["files", file("a.txt", txt("a"))], ["files", file("b.txt", txt("b"))], ["files", file("c.txt", txt("c"))], ["file", file("d.txt", txt("d"))]]);
  check("3 files + 1 in the legacy 'file' field are refused", Boolean(errorOf(r)), errorOf(r) ?? successOf(r) ?? "");
  // v3 had no files: make v4 with 2 files, then keep 2 + add 2 (= 4 > 3).
  r = await sub(s2, atk, [["text", "v4"], ["files", file("k1.txt", txt("k1"))], ["files", file("k2.txt", txt("k2"))]]);
  rows = await gradingRows(meera, atk);
  const k = rows["24CS1002"].files;
  r = await sub(s2, atk, [["text", "x"], ["keep", k["k1.txt"]], ["keep", k["k2.txt"]], ["files", file("n1.txt", txt("n1"))], ["files", file("n2.txt", txt("n2"))]]);
  check("2 kept + 2 new on a 3-file assignment are refused", Boolean(errorOf(r)), errorOf(r) ?? successOf(r) ?? "");
  const big = Buffer.alloc(Math.floor(4.1 * 1024 * 1024), 0x61);
  r = await sub(s2, atk, [["text", "x"], ["files", file("big1.txt", big)], ["files", file("big2.txt", big)]]);
  check("2 files of 4.1 MB (8.2 MB together) are refused with a message", Boolean(errorOf(r)), errorOf(r) ?? `${r.status} ${r.text.slice(0, 100)}`);
  r = await sub(s2, atk, [["text", "x"], ["files", file("fake.pdf", txt("not a pdf"))]]);
  check("a text file named .pdf is refused", /match/.test(errorOf(r) ?? ""), errorOf(r) ?? "");
  r = await sub(s2, atk, [["text", "x"], ["files", file("run.exe", Buffer.from("MZ\x90\x00"))]]);
  check("an .exe is refused", Boolean(errorOf(r)), errorOf(r) ?? "");
  r = await sub(s2, atk, [["text", "y".repeat(50_001)]]);
  check("text over 50,000 characters is refused", Boolean(errorOf(r)), errorOf(r) ?? "");
  r = await sub(s2, atk, [["text", ""], ["files", file("empty.txt", Buffer.alloc(0))]]);
  check("an empty submission (no text, only an empty file) is refused", Boolean(errorOf(r)), errorOf(r) ?? "");
  r = await sub(s2, atk, [["text", "x"], ["keep", "not-a-uuid"]]);
  check("a malformed keep id is refused", Boolean(errorOf(r)), errorOf(r) ?? "");
  rows = await gradingRows(meera, atk);
  check("none of the refused submissions created a version", rows["24CS1002"].latest === before + 1, `latest ${rows["24CS1002"].latest}, expected ${before + 1}`);

  // File names and unicode: stored safely and packed safely.
  const longName = `${"x".repeat(110)}.pdf`;
  r = await sub(s2, atk, [["text", "Unicode text: Ã Â¤Â¨Ã Â¤Â®Ã Â¤Â¸Ã Â¥ÂÃ Â¤Â¤Ã Â¥â€¡ Ã¤Â½Â Ã¥Â¥Â½ Ã°Å¸Å½â€œ Ã¢â‚¬Â®evil"], ["files", file("../../..\\evil name.txt", txt("evil"))], ["files", file("CON.txt", txt("con"))], ["files", file(longName, pdf("long"))]]);
  check("files with traversal, reserved and long names are accepted (sanitised)", /version \d+ saved/.test(successOf(r) ?? ""), errorOf(r) ?? "");

  // Roles that may not submit.
  const latestS2 = (await gradingRows(meera, atk))["24CS1002"].latest;
  for (const [who, page] of [["TA", ta], ["instructor", meera], ["signed out", anon]]) {
    await sub(page, atk, [["text", `as ${who}`], ["files", file("x.txt", txt("x"))]]);
  }
  rows = await gradingRows(meera, atk);
  check("staff and signed-out submit attempts create no submission or version", rows["24CS1002"].latest === latestS2 && Object.keys(rows).every((u) => /^24CS/.test(u)), Object.keys(rows).join(","));
  r = await sub(s10, sql3, [["text", "not enrolled"]]);
  const sqlRows = await gradingRows(meera, sql3);
  check("a student not enrolled in the course can't submit", !sqlRows["24CS1010"], errorOf(r) ?? "");
  r = await sub(ananya, lab2, [["text", "after grading"], ["files", file("late.txt", txt("late"))]]);
  check("a graded (and closed) submission can't get a new version", Boolean(errorOf(r)) && (await gradingRows(meera, lab2))["24CS1001"].latest === 2, errorOf(r) ?? "");

  // Graded but still open: no new version (Lab 4 is in its late window).
  let l4 = (await gradingRows(meera, lab4))["24CS1003"];
  r = await callFormAction(meera, "gradeSubmission", [null], [["submissionId", l4.submissionId], ["grade", "15"], ["feedback", "ok"], ["version", l4.version]]);
  check("instructor grades Lab 4 for 24CS1003", /Grade saved/.test(successOf(r) ?? ""), errorOf(r) ?? "");
  r = await sub(s3, lab4, [["text", "sneaky update"]]);
  l4 = (await gradingRows(meera, lab4))["24CS1003"];
  check("a graded submission inside its window accepts no new version", Boolean(errorOf(r)) && !l4.text.includes("sneaky update"), errorOf(r) ?? successOf(r) ?? "");

  // Late flags per version: Lab 4 is past its due date (late window open). 24CS1007's
  // version 1 was on time; a resubmission now is a new, late version.
  const s7 = await signIn("24CS1007");
  r = await sub(s7, lab4, [["text", "late fix"]]);
  check("a resubmission in the late window is saved as a late version", /\(late\): version \d+ saved/.test(successOf(r) ?? ""), errorOf(r) ?? successOf(r) ?? "");
  await html(meera, `/instructor/assignments/${lab4}`);
  const flags = await meera.locator("details").filter({ hasText: "24CS1007" }).first().locator("li").evaluateAll((lis) =>
    lis.map((li) => [li.querySelector("span.font-medium")?.textContent ?? "", (li.querySelector("p")?.textContent ?? "").replace("Latest", "").includes("Late")]).filter(([n]) => /^Version \d+$/.test(n)),
  );
  check("staff see per-version late flags (the new version late, version 1 on time)", flags.length >= 2 && flags[0][1] === true && JSON.stringify(flags.at(-1)) === JSON.stringify(["Version 1", false]), JSON.stringify(flags));

  // Optimistic concurrency: a grade for a version nobody saw is refused.
  const stale = (await gradingRows(meera, atk))["24CS1002"];
  await sub(s2, atk, [["text", "resubmitted while being graded"]]);
  r = await callFormAction(meera, "gradeSubmission", [null], [["submissionId", stale.submissionId], ["grade", "9"], ["feedback", ""], ["version", stale.version]]);
  check("grading a version that was replaced meanwhile is refused", /resubmitted/.test(errorOf(r) ?? ""), errorOf(r) ?? successOf(r) ?? "");

  // Parallel first submissions of one student: one submission row, consecutive versions.
  const par = await Promise.all([1, 2, 3, 4].map((n) => sub(s4, atk, [["text", `parallel ${n}`], ["files", file(`p${n}.txt`, txt(`p${n}`))]])));
  const okCount = par.filter((x) => successOf(x)).length;
  const s4v = await studentView(s4, atk);
  const s4row = (await gradingRows(meera, atk))["24CS1004"];
  const nums = [...s4row.nums].sort((a, b) => a - b);
  check("4 parallel submits: each success is one version, numbered 1..n", okCount >= 1 && s4v.versions === okCount && nums.join() === Array.from({ length: okCount }, (_, i) => i + 1).join(), `ok ${okCount}, versions ${s4v.versions}, numbers ${nums}`);
  const notes = await (await meera.request.get(`${BASE}/api/notifications`)).json();
  const newSubAny = notes.items.filter((n) => /new submission/.test(n.title) && n.body.includes(`Attack lab ${run}`)).length;
  check("the instructor is told about a first submission once (s2 + s4 = 2 notifications)", newSubAny === 2, `${newSubAny}`);

  /* ------------------------------- feedback files ------------------------------- */
  rows = await gradingRows(meera, atk);
  const s2Sub = rows["24CS1002"].submissionId;
  const s4Sub = rows["24CS1004"].submissionId;
  const addFb = (page, submissionId, files, path = "/instructor") => callFormAction(page, "addFeedbackFiles", [null], [["submissionId", submissionId], ...files.map((f) => ["files", f])], path);
  r = await addFb(ta, s2Sub, [file(`fb-ta-${run}.pdf`, pdf("ta feedback"))]);
  check("the TA (grade.edit) attaches a feedback file", /attached/.test(successOf(r) ?? ""), errorOf(r) ?? "");
  rows = await gradingRows(meera, atk);
  const taFb = rows["24CS1002"].feedback[`fb-ta-${run}.pdf`];
  check("the feedback file is listed for staff", Boolean(taFb?.fileId));
  v = await studentView(s2, atk);
  check("before grading: the student's page doesn't show or reference the feedback file", !v.h.includes(taFb.fileId) && !v.h.includes(`fb-ta-${run}`));
  check("before grading: the student can't download it", (await fileStatus(s2, taFb.fileId)) === 404);
  const s2Notes = await (await s2.request.get(`${BASE}/api/notifications`)).json();
  check("before grading: no notification leaks the feedback file", !JSON.stringify(s2Notes).includes(`fb-ta-${run}`) && !s2Notes.items.some((n) => /feedback file/.test(n.title) && n.body.includes(`Attack lab ${run}`)));
  for (const [who, page, want] of [["another student", s3, 404], ["MA202 instructor", rahul, 404], ["signed out", anon, 401], ["instructor", meera, 200], ["TA", ta, 200]]) {
    check(`ungraded feedback file: ${who} gets ${want}`, okStatus(await fileStatus(page, taFb.fileId), want));
  }

  // Attackers can't add feedback files.
  const maSubmit = await sub(s2, atkMa, [["text", "MA work"], ["files", file("ma.txt", txt("ma"))]]);
  const maRows = await gradingRows(rahul, atkMa);
  const maSub = maRows["24CS1002"]?.submissionId;
  check("setup: an MA202 submission exists", Boolean(maSub), errorOf(maSubmit) ?? "");
  await addFb(rahul, maSub, [file(`ma-fb-${run}.pdf`, pdf("ma"))]);
  const maFb = (await gradingRows(rahul, atkMa))["24CS1002"].feedback[`ma-fb-${run}.pdf`];
  check("setup: MA202 instructor attaches a feedback file", Boolean(maFb));
  for (const [who, page, target] of [["the owning student", s2, s2Sub], ["another student", s3, s2Sub], ["other-dept instructor", rahul, s2Sub], ["HOD of another department", meera, maSub], ["signed out", anon, s2Sub]]) {
    const res = await addFb(page, target, [file(`evil-${who.replace(/\W/g, "")}-${run}.pdf`, pdf("evil"))], page === s2 || page === s3 ? "/student" : "/instructor");
    check(`addFeedbackFiles as ${who} is refused`, !successOf(res), `${res.status}`);
  }
  const afterAtk = await gradingRows(meera, atk);
  const afterMa = await gradingRows(rahul, atkMa);
  check("no attacker's feedback file was stored", !JSON.stringify(afterAtk).includes("evil-") && !JSON.stringify(afterMa).includes("evil-"));

  // Limits and bad files.
  r = await addFb(meera, s4Sub, Array.from({ length: 11 }, (_, i) => file(`m${i}.txt`, txt(`m${i}`))));
  check("11 feedback files in one upload are refused", Boolean(errorOf(r)), errorOf(r) ?? successOf(r) ?? "");
  r = await addFb(meera, s4Sub, [file("fake.png", txt("not png"))]);
  check("a fake image as feedback is refused", Boolean(errorOf(r)), errorOf(r) ?? "");
  r = await addFb(meera, s4Sub, []);
  check("an upload with no file is refused", Boolean(errorOf(r)), errorOf(r) ?? "");
  // (tester 2, round 3) A named empty file next to a real one is refused, not skipped in silence (T2-assign-14).
  r = await addFb(meera, s4Sub, [file(`blank-fb-${run}.txt`, Buffer.alloc(0)), file(`real-fb-${run}.txt`, txt("real"))]);
  const realFb = Object.keys((await gradingRows(meera, atk))["24CS1004"].feedback).some((n) => n === `real-fb-${run}.txt`);
  check("feedback files: a named empty file in the upload is refused (nothing attached)", Boolean(errorOf(r)) && !realFb, errorOf(r) ?? `${successOf(r)}; real file attached: ${realFb}`);
  if (realFb) {
    // Keep the later 6 + 6 parallel check meaningful: remove the file this check attached.
    const id = (await gradingRows(meera, atk))["24CS1004"].feedback[`real-fb-${run}.txt`].feedbackFileId;
    await callFormAction(meera, "removeFeedbackFile", [], [["feedbackFileId", id]]);
  }
  const six = (p) => Array.from({ length: 6 }, (_, i) => file(`${p}${i}-${run}.txt`, txt(`${p}${i}`)));
  const [pa, pb] = await Promise.all([addFb(meera, s4Sub, six("pa")), addFb(ta, s4Sub, six("pb"))]);
  const s4Fb = Object.keys((await gradingRows(meera, atk))["24CS1004"].feedback).length;
  check("two graders adding 6 + 6 files in parallel: at most 10 stored, one refused", s4Fb === 6 && [pa, pb].filter((x) => errorOf(x)).length === 1, `${s4Fb} stored; ${errorOf(pa) ?? successOf(pa)} / ${errorOf(pb) ?? successOf(pb)}`);

  // removeFeedbackFile attacks: the file stays.
  const rmFb = (page, id, path = "/instructor") => callFormAction(page, "removeFeedbackFile", [], [["feedbackFileId", id]], path);
  for (const [who, page, target] of [["the owning student", s2, taFb.feedbackFileId], ["another student", s3, taFb.feedbackFileId], ["other-dept instructor", rahul, taFb.feedbackFileId], ["HOD of another department", meera, maFb.feedbackFileId], ["signed out", anon, taFb.feedbackFileId]]) {
    await rmFb(page, target, page === s2 || page === s3 ? "/student" : "/instructor");
    const owner = target === maFb.feedbackFileId ? [rahul, maFb.fileId] : [meera, taFb.fileId];
    check(`removeFeedbackFile as ${who} leaves the file in place`, (await fileStatus(...owner)) === 200);
  }
  check("removeFeedbackFile attacks remove nothing", (await fileStatus(meera, taFb.fileId)) === 200 && (await fileStatus(rahul, maFb.fileId)) === 200);

  // Grading releases the feedback file to its owner only.
  rows = await gradingRows(meera, atk);
  r = await callFormAction(meera, "gradeSubmission", [null], [["submissionId", s2Sub], ["grade", "8"], ["feedback", "see file"], ["version", rows["24CS1002"].version]]);
  check("instructor grades the attack lab for 24CS1002", /Grade saved/.test(successOf(r) ?? ""), errorOf(r) ?? "");
  v = await studentView(s2, atk);
  check("after grading: the student sees and downloads the feedback file", v.links.some(([, id]) => id === taFb.fileId) && (await fileStatus(s2, taFb.fileId)) === 200);
  check("after grading: other students still get 404", (await fileStatus(s3, taFb.fileId)) === 404 && (await fileStatus(s4, taFb.fileId)) === 404);
  const s3v = await studentView(s3, atk);
  check("leak: another student's page has none of 24CS1002's file ids or text", !Object.values(rows["24CS1002"].files).some((id) => s3v.h.includes(id)) && !s3v.h.includes(taFb.fileId) && !s3v.h.includes("resubmitted while being graded"));
  r = await addFb(meera, s2Sub, [file(`after-${run}.pdf`, pdf("after"))]);
  const s2Notes2 = await (await s2.request.get(`${BASE}/api/notifications`)).json();
  check("a feedback file added after grading notifies the student", /attached/.test(successOf(r) ?? "") && s2Notes2.items.some((n) => /feedback file added/.test(n.title)));

  // The TA can remove a feedback file.
  await rmFb(ta, taFb.feedbackFileId);
  check("the TA removes a feedback file (gone for everyone)", (await fileStatus(meera, taFb.fileId)) === 404 && (await fileStatus(s2, taFb.fileId)) === 404);

  /* ------------------------------------ ZIP ------------------------------------ */
  const dl = (page, id) => page.request.get(`${BASE}/instructor/assignments/${id}/download`, { maxRedirects: 0 });
  const zr = await dl(meera, atk);
  check("instructor downloads all submissions as a ZIP", zr.status() === 200 && /application\/zip/.test(zr.headers()["content-type"] ?? ""), `${zr.status()}`);
  const zip = readZip(Buffer.from(await zr.body()));
  const names = zip.map((e) => e.name);
  console.log("      ZIP entries:", names.join(" | "));
  check("every ZIP entry has a valid CRC", zip.every((e) => e.crcOk));
  check("ZIP: a manifest and one folder per student, named with the university ID", names[0] === "submissions.csv" && names.slice(1).every((n) => /^24CS10\d\d\//.test(n)));
  const unsafe = names.filter((n) => n.split("/").some((seg) => seg === "" || seg === "." || seg === ".." || /[\\:*?"<>|\x00-\x1f]/.test(seg)) || n.startsWith("/"));
  check("ZIP: no entry can escape the folder (no '..', '/', '\\', drive or control characters)", unsafe.length === 0, unsafe.join(", "));
  const trailing = names.filter((n) => n.split("/").some((seg) => /[. ]$/.test(seg)));
  check("ZIP: no name ends with a dot or space (Windows can't extract those)", trailing.length === 0, trailing.join(", "));
  check("ZIP: reserved Windows names are renamed", !names.some((n) => /\/CON\.txt$/i.test(n)));
  const s2Entries = names.filter((n) => n.startsWith("24CS1002/"));
  check("ZIP: only the latest version of 24CS1002 (text only) is packed", s2Entries.length === 1 && s2Entries[0] === "24CS1002/online-text.txt" && zip.find((e) => e.name === s2Entries[0]).data.toString() === "resubmitted while being graded", s2Entries.join(", "));
  check("ZIP: other students' folders hold only their own files", names.filter((n) => n.startsWith("24CS1004/")).every((n) => /\/(p\d\.txt|online-text\.txt)$/.test(n)));
  const csv = zip[0].data.toString("utf8");
  check("ZIP manifest lists each submitter with version and file count", /"24CS1002"/.test(csv) && /"24CS1004"/.test(csv) && !/"24CS1003"/.test(csv));

  // The unicode/traversal/long-name version: pack it by making it the latest of 24CS1005.
  const s5 = await signIn("24CS1005");
  r = await sub(s5, atk, [["text", "Unicode text: Ã Â¤Â¨Ã Â¤Â®Ã Â¤Â¸Ã Â¥ÂÃ Â¤Â¤Ã Â¥â€¡ Ã¤Â½Â Ã¥Â¥Â½ Ã°Å¸Å½â€œ"], ["files", file("../../..\\evil name.txt", txt("evil"))], ["files", file("CON.txt", txt("con"))], ["files", file(longName, pdf("long"))]]);
  const zip2 = readZip(Buffer.from(await (await dl(meera, atk)).body()));
  const s5names = zip2.map((e) => e.name).filter((n) => n.startsWith("24CS1005/"));
  console.log("      24CS1005 entries:", s5names.join(" | "));
  check("ZIP: traversal names stay inside the student's folder", s5names.length === 4 && s5names.every((n) => n.split("/").length === 2 && !n.includes("..")), s5names.join(", "));
  check("ZIP: the text keeps its unicode", zip2.find((e) => e.name === "24CS1005/online-text.txt")?.data.toString("utf8") === "Unicode text: Ã Â¤Â¨Ã Â¤Â®Ã Â¤Â¸Ã Â¥ÂÃ Â¤Â¤Ã Â¥â€¡ Ã¤Â½Â Ã¥Â¥Â½ Ã°Å¸Å½â€œ");
  check("ZIP: a long file name keeps its extension (.pdf)", s5names.some((n) => n.endsWith(".pdf")), s5names.join(", "));

  // A name whose 100th character is a dot: cut there, the entry must not end with ".".
  const s6 = await signIn("24CS1006");
  r = await sub(s6, atk, [["text", ""], ["files", file(`${"y".repeat(99)}. tail.txt`, txt("dot"))]]);
  const zip3 = readZip(Buffer.from(await (await dl(meera, atk)).body()));
  const s6names = zip3.map((e) => e.name).filter((n) => n.startsWith("24CS1006/"));
  check("ZIP: a cut file name doesn't end with a dot or space", s6names.length === 1 && !/[. ]$/.test(s6names[0]), `${errorOf(r) ?? ""} ${s6names.join(", ")}`);

  // (tester 2, round 2) A name longer than the 120 characters checkUpload stores: the stored
  // name, the student's download and the ZIP entry must still end in ".pdf" (T2-assign-5).
  r = await sub(s7, atk, [["text", ""], ["files", file(`${"w".repeat(126)}.pdf`, pdf("longer"))]]);
  const zip4 = readZip(Buffer.from(await (await dl(meera, atk)).body()));
  const s7names = zip4.map((e) => e.name).filter((n) => n.startsWith("24CS1007/"));
  check("ZIP: a file name over 120 characters keeps its extension (.pdf)", s7names.length === 1 && s7names[0].endsWith(".pdf"), `${errorOf(r) ?? ""} ${s7names.join(", ")}`);
  const s7file = (await gradingRows(meera, atk))["24CS1007"]?.files ?? {};
  const s7id = Object.entries(s7file).find(([n]) => n.startsWith("www"))?.[1];
  const s7cd = s7id ? (await meera.request.get(`${BASE}/files/${s7id}`)).headers()["content-disposition"] ?? "" : "";
  check("a file name over 120 characters downloads with its extension (.pdf)", /\.pdf"?$/.test(s7cd), s7cd);

  // UI: feedback files bigger together than the request limit (2 x 5 MB) get a message,
  // not a crashed page (the hint promises "8 MB in total per upload").
  await html(meera, `/instructor/assignments/${atk}`);
  const box = meera.locator("details").filter({ hasText: "24CS1004" }).first();
  if ((await box.getAttribute("open")) === null) await box.locator("summary").first().click();
  const fiveMb = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024, 0x20)]);
  await box.locator('input[name="files"][type="file"]').setInputFiles([
    { name: "big-a.pdf", mimeType: "application/pdf", buffer: fiveMb },
    { name: "big-b.pdf", mimeType: "application/pdf", buffer: fiveMb },
  ]);
  await box.getByRole("button", { name: "Attach files" }).click();
  await meera.waitForTimeout(6000);
  const after = await meera.locator("body").innerText();
  check("UI: 10 MB of feedback files shows a size message, not 'Something went wrong'", !/Something went wrong/.test(after) && /8 MB/.test(after), after.match(/Something went wrong|.*8 MB.*/)?.[0] ?? "");
  // (dev 2, fix round 1) The message is an inline alert on the feedback form itself, and nothing was attached.
  const fbAlert = (await box.getByRole("alert").filter({ hasText: /8 MB or smaller/ }).count()) > 0;
  check("UI: the oversized feedback upload is refused in the form (inline alert, no file attached)", fbAlert && !/big-a\.pdf|big-b\.pdf/.test(after), fbAlert ? "" : "no inline alert");

  // UI: a 1-file assignment keeps today's behaviour: a submitted file can be replaced by
  // choosing another one (the form's own "Replace attached file" text).
  const lab5 = byTitle(a201, "Lab 5");
  const s11 = await signIn("24CS1011");
  await html(s11, `/student/assignments/${lab5}`);
  await s11.locator('input[name="files"]').setInputFiles({ name: `one-${run}.txt`, mimeType: "text/plain", buffer: txt("one") });
  await s11.getByRole("button", { name: /Submit assignment|Update submission/ }).click();
  await s11.getByText(/Submitted|version \d+ saved/).first().waitFor();
  await html(s11, `/student/assignments/${lab5}`);
  const replace = s11.locator('input[name="files"]');
  check("UI: on a 1-file assignment the attached file can be replaced directly", (await replace.isEnabled()) && /Replace attached file/.test(await s11.locator("label").filter({ has: replace }).innerText()), await s11.locator("label").filter({ has: replace }).innerText());
  // (dev 2, fix round 1) Choosing the replacement and submitting gives a version with only the new file.
  if (await replace.isEnabled()) {
    await replace.setInputFiles({ name: `two-${run}.txt`, mimeType: "text/plain", buffer: txt("two") });
    await s11.getByRole("button", { name: "Update submission" }).click();
    await s11.getByText(/version \d+ saved/).first().waitFor();
    await html(s11, `/student/assignments/${lab5}`);
    const keepBoxes = await s11.locator('input[name="keep"]').evaluateAll((els) => els.map((e) => e.closest("label")?.textContent ?? ""));
    check("UI: the replacement on a 1-file assignment holds only the new file", keepBoxes.length === 1 && keepBoxes[0].includes(`two-${run}.txt`), keepBoxes.join(" | "));
    // (tester 2, round 2) A replacement refused in the form (too big) after a valid one was
    // chosen must leave the attached file kept: submitting then must not drop it (T2-assign-4).
    await replace.setInputFiles({ name: `three-${run}.txt`, mimeType: "text/plain", buffer: txt("three") });
    await replace.setInputFiles({ name: `huge-${run}.pdf`, mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(9 * 1024 * 1024, 0x20)]) });
    const keptAgain = await s11.locator('input[name="keep"]').first().isChecked();
    // The student only adds a note and submits, expecting the attached file to stay.
    await s11.locator('textarea[name="text"]').fill(`a note ${run}`);
    await s11.getByRole("button", { name: "Update submission" }).click();
    await s11.getByText(/version \d+ saved|Add some text|accepts at most/).first().waitFor();
    await html(s11, `/student/assignments/${lab5}`);
    const afterRefused = await s11.locator('input[name="keep"]').evaluateAll((els) => els.map((e) => e.closest("label")?.textContent ?? ""));
    check("UI: a replacement refused as too big keeps the attached file (1-file assignment)", keptAgain && afterRefused.length === 1 && afterRefused[0].includes(`two-${run}.txt`), `keep ticked: ${keptAgain}; latest version files: ${afterRefused.join(" | ") || "none"}`);
    // (tester 2, round 3) An empty (0-byte) file chosen as the replacement unticks Keep in the
    // form, but the server skips empty files: the new version must not lose the attached file
    // (the submit is refused, or the attached file is kept) (T2-assign-14).
    await replace.setInputFiles({ name: `empty-${run}.txt`, mimeType: "text/plain", buffer: Buffer.alloc(0) });
    await s11.locator('textarea[name="text"]').fill(`empty pick ${run}`);
    await s11.getByRole("button", { name: "Update submission" }).click();
    await s11.locator("[data-sonner-toast], [role=alert]").filter({ hasText: /version \d+ saved|empty|Add some text|accepts at most/i }).first().waitFor();
    await html(s11, `/student/assignments/${lab5}`);
    const afterEmpty = await s11.locator('input[name="keep"]').evaluateAll((els) => els.map((e) => e.closest("label")?.textContent ?? ""));
    check("UI: an empty file chosen as the replacement doesn't drop the attached file (1-file assignment)", afterEmpty.length === 1 && afterEmpty[0].includes(`two-${run}.txt`), `latest version files: ${afterEmpty.join(" | ") || "none"}`);
    // The same through a crafted call: a named, empty file is refused, not skipped in silence.
    r = await sub(s11, lab5, [["text", `crafted empty ${run}`], ["files", file(`blank-${run}.txt`, Buffer.alloc(0))]]);
    check("a submission with text and a named empty file is refused, not saved without the file", Boolean(errorOf(r)), errorOf(r) ?? successOf(r) ?? r.text.slice(0, 100));
  } else check("UI: the replacement on a 1-file assignment holds only the new file", false, "input disabled");

  // Who may download.
  check("TA (grade.edit) may download the ZIP", (await dl(ta, atk)).status() === 200);
  for (const [who, page, id, want] of [["student", s2, atk, [401, 404]], ["signed out", anon, atk, [401, 307]], ["other-dept instructor", rahul, atk, [404]], ["HOD of another department", meera, atkMa, [404]], ["instructor (unknown assignment)", meera, "00000000-0000-4000-8000-000000000000", [404]], ["instructor (malformed id)", meera, "..%2F..%2Fetc", [404]]]) {
    const res = await dl(page, id);
    const body = await res.body();
    check(`ZIP download as ${who} is refused (${want.join("/")})`, want.includes(res.status()) && body.subarray(0, 2).toString() !== "PK", `${res.status()}`);
  }
} catch (err) {
  check("suite ran without an unexpected error", false, String(err?.stack ?? err));
} finally {
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
