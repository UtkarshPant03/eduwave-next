/**
 * Phase 3 (4.5, SPEC-2): assignments with several files, submission versions, feedback
 * files and "download all" as a ZIP. Acceptance checks from the student's, the
 * instructor's, the TA's, another course's instructor's and an administrator's point of
 * view. Permission boundaries are replayed as crafted Server Action calls (ids from the
 * build manifest) and judged by their EFFECT (what the pages and downloads show afterwards).
 *
 * Run against a FRESH seeded database and a server started from the same build:
 *   rm -rf .pglite && npm run db:migrate && npm run db:seed && npm run build
 *   EDUWAVE_ENV=local npm start -- -p 3100   →   npm run test:assign
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const PW = "eduwave2026";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const seen = (loc, timeout = 10000) => loc.first().waitFor({ timeout }).then(() => true, () => false);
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
 * A form action (prevState, FormData). React encodes the FormData as multipart fields
 * "_1_<name>" referenced by "$K1"; the fields must precede the root "0". `fields` is a
 * list of [name, value] pairs so a name can repeat (several files, several "keep" ids).
 */
async function callFormAction(page, name, fields, path, leading = [null]) {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(`_1_${k}`, v);
  fd.append("0", JSON.stringify([...leading, "$K1"]));
  const res = await page.request.post(`${BASE}${path}`, {
    headers: { "Next-Action": actionId(name), Accept: "text/x-component", Origin: BASE },
    multipart: fd,
    maxRedirects: 0,
  });
  return { status: res.status(), text: await res.text() };
}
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
/** First link in the page whose href starts with prefix and whose text matches. */
const hrefOf = (page, prefix, text) => page.locator(`a[href^="${prefix}"]`).filter({ hasText: text }).first().getAttribute("href");
/** Visible text of a fully streamed page. */
async function textOf(page, path) {
  if (path) await page.goto(`${BASE}${path}`);
  await page.waitForLoadState("networkidle");
  return page.locator("main").innerText();
}
/** { file name: href } of the /files/ links inside a locator. */
async function fileLinks(loc) {
  await loc.page().waitForLoadState("networkidle");
  await loc.locator('a[href^="/files/"]').first().waitFor({ timeout: 5000 }).catch(() => {});
  const pairs = await loc.locator('a[href^="/files/"]').evaluateAll((as) => as.map((a) => [a.querySelector(".truncate")?.textContent ?? a.textContent ?? "", a.getAttribute("href")]));
  return Object.fromEntries(pairs.map(([n, h]) => [n.trim(), h]));
}
const status = async (page, path) => (await page.request.get(`${BASE}${path}`, { maxRedirects: 0 })).status();
const pad = (n) => String(n).padStart(2, "0");
const localDT = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const pdf = (label) => Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
const txt = (label) => Buffer.from(`${label}\n`);
const file = (name, data, type) => new File([data], name, { type });
/** Expands the "Submission history" of a scope and returns its versions, newest first. */
async function history(scope) {
  const det = scope.locator("details").filter({ has: scope.page().getByText(/Submission history \(\d+ versions\)/) }).filter({ visible: true }).last();
  await scope.page().waitForLoadState("networkidle");
  if (!(await seen(det, 5000))) return [];
  if (!(await det.evaluate((d) => d.open))) await det.locator("summary").first().click();
  const items = det.locator("ol > li");
  const out = [];
  for (let i = 0; i < (await items.count()); i++) {
    const li = items.nth(i);
    const head = await li.locator("p").first().innerText();
    out.push({ head, number: Number(head.match(/Version (\d+)/)?.[1]), late: /\bLate\b/.test(head), latest: /\bLatest\b/.test(head), files: Object.keys(await fileLinks(li)), text: await li.innerText() });
  }
  return out;
}

/** Reads a stored or deflated ZIP's central directory: [{ name, size, method, offset, data? }]. */
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("no end of central directory");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory entry");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("bad local header");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.push({ name, size, method, data: method === 0 ? buf.subarray(start, start + size) : null });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
/** Lists a ZIP with the system's own tool (bsdtar on Windows, unzip on Linux/macOS). */
function systemZipList(path) {
  if (process.platform === "win32") return execFileSync("tar", ["-tf", path], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  execFileSync("unzip", ["-tq", path], { encoding: "utf8" }); // integrity test (CRCs)
  return execFileSync("unzip", ["-Z1", path], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
}

const tmp = mkdtempSync(join(tmpdir(), "eduwave-assign-"));
let meera;
try {
  /* ------------------------------- setup ------------------------------- */
  meera = await signIn("meera.iyer@eduwave.edu"); // CS201 instructor
  const ta = await signIn("karan.mehra@eduwave.edu"); // CS201 teaching assistant
  const rahul = await signIn("rahul.verma@eduwave.edu"); // MA202 only
  const admin = await signIn("admin@eduwave.edu");
  const ananya = await signIn("24CS1001"); // seeded: Lab 2 in 2 versions, graded, with a feedback file
  const arjun = await signIn("24CS1002"); // another CS201 student
  const diya = await signIn("24CS1003");
  const kabir = await signIn("24CS1004");
  const anon = await (await browser.newContext()).newPage();

  await meera.goto(`${BASE}/instructor/courses`);
  const courseUrl = await hrefOf(meera, "/instructor/courses/", "Data Structures");
  const courseId = courseUrl.split("/").pop();
  await meera.goto(BASE + courseUrl);
  const lab2 = (await hrefOf(meera, "/instructor/assignments/", /Lab 2:/)).split("/").pop();
  const lab4 = (await hrefOf(meera, "/instructor/assignments/", /Lab 4:/)).split("/").pop();

  /* ------------------- criterion 8: the seeded examples ------------------- */
  const insLab2 = await textOf(meera, `/instructor/assignments/${lab2}`);
  check("seed: CS201 Lab 2 allows 3 files (shown to staff)", /up to 3 file\(s\) per submission/.test(insLab2));
  const sLab2 = await textOf(ananya, `/student/assignments/${lab2}`);
  check("seed: the student sees the limits (up to 3 files, 8 MB in total per upload)", /Files per submission\s*Up to 3 · 8 MB in total per upload/.test(sLab2));
  const seededVersions = await history(ananya.locator("main"));
  check(
    "seed: the student who submitted twice sees 2 versions with times, the latest marked",
    seededVersions.length === 2 && seededVersions[0].number === 2 && seededVersions[0].latest && seededVersions[1].number === 1 && !seededVersions[1].latest &&
      seededVersions.every((v) => /\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2}/.test(v.head)),
    JSON.stringify(seededVersions.map((v) => v.head)),
  );
  check(
    "seed: version 1 holds 1 file, version 2 holds 2 files (earlier version kept as it was)",
    seededVersions[1]?.files.join() === "linked_list.txt" && seededVersions[0]?.files.join() === "linked_list.txt,complexity-note.pdf",
    JSON.stringify(seededVersions.map((v) => v.files)),
  );
  check("seed: late flags per version (v2 after the due date is Late, v1 on time is not)", seededVersions[0]?.late === true && seededVersions[1]?.late === false);
  check(
    "seed: the graded submission shows its grade and the grader's feedback file",
    /18 \/ 20/.test(sLab2) && /Files from your grader/.test(sLab2) && /lab2-feedback\.pdf/.test(sLab2) && /This submission has been graded and is now final\./.test(sLab2),
  );
  const fbLinks = await fileLinks(ananya.locator("main"));
  const fbHref = fbLinks["lab2-feedback.pdf"];
  const v1FileHref = fbLinks["linked_list.txt"];

  /* ------------------- criterion 4: who can download feedback files ------------------- */
  const fbStatus = {
    owner: await status(ananya, fbHref),
    otherStudent: await status(arjun, fbHref),
    instructor: await status(meera, fbHref),
    ta: await status(ta, fbHref),
    otherCourseStaff: await status(rahul, fbHref),
    signedOut: await status(anon, fbHref),
  };
  check(
    "feedback file: the owning student, the instructor and the TA can download it",
    Boolean(fbHref) && fbStatus.owner === 200 && fbStatus.instructor === 200 && fbStatus.ta === 200,
    JSON.stringify(fbStatus),
  );
  check("feedback file: another student of the course gets 404", fbStatus.otherStudent === 404, JSON.stringify(fbStatus));
  check("feedback file: staff of another course get 404, signed-out visitors are refused", fbStatus.otherCourseStaff === 404 && fbStatus.signedOut !== 200);
  const arjunLab2 = await textOf(arjun, `/student/assignments/${lab2}`);
  check("feedback file: another student's page never lists it", !/lab2-feedback\.pdf/.test(arjunLab2) && !(await arjun.content()).includes(fbHref.split("/").pop()));
  check(
    "an earlier version's file stays downloadable by its owner and staff, never by other students",
    Boolean(v1FileHref) && (await status(ananya, v1FileHref)) === 200 && (await status(ta, v1FileHref)) === 200 && (await status(arjun, v1FileHref)) === 404,
  );
  // Staff see the same history, with the late flags, on the grading page.
  await meera.goto(`${BASE}/instructor/assignments/${lab2}`);
  const anRow = meera.locator("details").filter({ hasText: "24CS1001" }).filter({ visible: true }).first();
  await anRow.locator("summary").first().click();
  const staffSeed = await history(anRow);
  check(
    "staff see the seeded version list with times and late flags",
    staffSeed.map((v) => `${v.number}${v.late ? "L" : ""}${v.latest ? "*" : ""}`).join() === "2L*,1" && (await anRow.getByText("Version 2 (latest, the one you grade)").count()) === 1,
    JSON.stringify(staffSeed.map((v) => v.head)),
  );
  // Crafted removals of the seeded feedback file by a student and another course's instructor.
  const seededFb = await anRow.locator('input[name="feedbackFileId"]').first().getAttribute("value");
  await callFormAction(arjun, "removeFeedbackFile", [["feedbackFileId", seededFb]], "/student", []);
  await callFormAction(ananya, "removeFeedbackFile", [["feedbackFileId", seededFb]], "/student", []);
  await callFormAction(rahul, "removeFeedbackFile", [["feedbackFileId", seededFb]], "/instructor", []);
  check("students and other courses' staff can't remove a feedback file (crafted calls)", Boolean(seededFb) && (await status(ananya, fbHref)) === 200 && (await status(meera, fbHref)) === 200);

  /* ------------------- criterion 1: the "maximum files" setting ------------------- */
  await meera.goto(`${BASE}${courseUrl}/assignments/new`);
  check("the assignment form has 'Maximum files per submission' (default 1)", (await meera.getByLabel("Maximum files per submission").inputValue()) === "1");
  check(
    "the form says what the limits are (1 to 20, 8 MB in total)",
    await seen(meera.getByText(/1 to 20\. Files sent together must be 8 MB or smaller in total\./)),
  );
  const title = `Multi-file lab ${run}`;
  await meera.getByLabel("Title").fill(title);
  await meera.locator("textarea").fill("Submit your code and a short report.");
  await meera.locator("input[name=dueAt]").fill(localDT(new Date(Date.now() + 3 * 86_400_000)));
  await meera.getByLabel("Maximum points").fill("10");
  await meera.getByLabel("Maximum files per submission").fill("3");
  await meera.getByRole("button", { name: /Publish/ }).click();
  await meera.waitForURL(/\/instructor\/assignments\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const multi = meera.url().split("/").pop();
  check("instructor creates an assignment allowing 3 files", /up to 3 file\(s\) per submission/.test(await textOf(meera)));
  await meera.goto(`${BASE}/instructor/assignments/${multi}/edit`);
  check("the edit form shows the saved maximum", (await meera.getByLabel("Maximum files per submission").inputValue()) === "3");

  // Out-of-range values are refused by the server (the browser's min/max can be bypassed).
  // CS201 uses weighted categories (4.6), so crafted creates send the builder's category too.
  const base = { courseId, sectionId: "", instructions: "x", dueAt: new Date(Date.now() + 86_400_000).toISOString(), maxPoints: 10, lateDays: 0, gradeCategoryId: await builderCategory(meera, courseId) };
  const over = await callAction(meera, "createAssignment", [{ ...base, title: `Over ${run}`, maxFiles: 21 }], courseUrl);
  const zero = await callAction(meera, "createAssignment", [{ ...base, title: `Zero ${run}`, maxFiles: 0 }], courseUrl);
  const dflt = await callAction(meera, "createAssignment", [{ ...base, title: `Default ${run}` }], courseUrl);
  const dfltId = dflt.location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  check("maximum files above 20 is refused", /At most 20 files\./.test(over.text) && !over.location, over.text.slice(-120));
  check("maximum files of 0 is refused", /Allow at least 1 file\./.test(zero.text) && !zero.location, zero.text.slice(-120));
  check("without a value the maximum is 1 (the previous behaviour)", Boolean(dfltId) && /up to 1 file\(s\) per submission/.test(await textOf(meera, `/instructor/assignments/${dfltId}`)));
  const courseText = await textOf(meera, courseUrl);
  check("refused assignments were not created", !courseText.includes(`Over ${run}`) && !courseText.includes(`Zero ${run}`));
  // A TA can't change the setting (course.manage).
  await callAction(ta, "updateAssignment", [{ id: multi, sectionId: "", title, instructions: "x", dueAt: base.dueAt, maxPoints: 10, lateDays: 0, maxFiles: 20 }], `/instructor/assignments/${multi}/edit`);
  check("a TA's crafted call can't change the maximum", /up to 3 file\(s\) per submission/.test(await textOf(meera, `/instructor/assignments/${multi}`)));

  /* ------------------- criteria 1 and 2: several files and versions (student) ------------------- */
  await diya.goto(`${BASE}/student/assignments/${multi}`);
  check("student sees the limits before submitting", await seen(diya.getByText(/^Up to 3 files · 8(\.0)? MB in total per upload · PDF, images, Office documents, TXT, CSV$/)));
  const input = diya.locator('input[type="file"]');
  check("the file picker accepts several files", (await input.getAttribute("multiple")) !== null);
  await input.setInputFiles([1, 2, 3, 4].map((i) => ({ name: `part${i}.txt`, mimeType: "text/plain", buffer: txt(`part ${i}`) })));
  check("choosing 4 files is stopped in the browser with the limit named", await seen(diya.getByRole("alert").filter({ hasText: "You can add 3 more files (the limit is 3)." })));
  const big = Buffer.alloc(Math.ceil(4.2 * 1024 * 1024), 65);
  await input.setInputFiles([{ name: "big1.txt", mimeType: "text/plain", buffer: big }, { name: "big2.txt", mimeType: "text/plain", buffer: big }]);
  check("choosing files over 8 MB together is stopped in the browser", await seen(diya.getByRole("alert").filter({ hasText: /Files chosen together must be 8(\.0)? MB or smaller/ })));

  await diya.getByLabel("Online text").fill(`First try ${run}`);
  await input.setInputFiles([
    { name: "report.pdf", mimeType: "application/pdf", buffer: pdf("report v1") },
    { name: "code.txt", mimeType: "text/plain", buffer: txt("int main() { return 0; }") },
  ]);
  await diya.getByRole("button", { name: "Submit assignment" }).click();
  check("student submits 2 files at once", await seen(diya.getByText("Submitted. Good luck!")));
  await diya.reload();
  const subBox = (p) => p.locator("main div.mb-4.rounded-xl.border").filter({ visible: true }).first().locator(":scope > ul");
  let latestLinks = await fileLinks(subBox(diya));
  check("both files are in the submission", Object.keys(latestLinks).sort().join() === "code.txt,report.pdf", JSON.stringify(Object.keys(latestLinks)));
  const reportHref = latestLinks["report.pdf"];
  const codeHref = latestLinks["code.txt"];
  check("a single version shows no history yet", (await diya.getByText(/Submission history/).count()) === 0);

  // Resubmit: drop report.pdf, keep code.txt, add notes.txt and change the text.
  check(
    "resubmitting lists the latest files with Keep ticks (ticked by default)",
    (await diya.getByRole("checkbox", { name: /Keep report\.pdf/ }).isChecked()) && (await diya.getByRole("checkbox", { name: /Keep code\.txt/ }).isChecked()),
  );
  await diya.getByRole("checkbox", { name: /Keep report\.pdf/ }).uncheck();
  await diya.getByLabel("Online text").fill(`Second try ${run}`);
  await input.setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: txt("notes v2") }]);
  await diya.getByRole("button", { name: "Update submission" }).click();
  check("resubmission creates version 2", await seen(diya.getByText("Submission updated: version 2 saved.")));
  // Without reloading: the form must show the NEW latest version's files, all kept.
  await diya.waitForTimeout(500);
  const keepAfter = await diya.getByRole("checkbox", { name: /^Keep / }).evaluateAll((els) => els.map((e) => `${e.closest("label").textContent.trim().split(" ")[1]}:${e.checked}`));
  check(
    "after a resubmit (no reload) the form lists the new version's files, all ticked",
    keepAfter.sort().join() === "code.txt:true,notes.txt:true",
    JSON.stringify(keepAfter),
  );
  // Third version straight away (no reload): only a text change; both files must be carried over.
  await diya.getByLabel("Online text").fill(`Third try ${run}`);
  await diya.getByRole("button", { name: "Update submission" }).click();
  check("a second resubmit without reloading creates version 3", await seen(diya.getByText("Submission updated: version 3 saved.")));
  await diya.reload();
  const dv = await history(diya.locator("main"));
  check(
    "the student sees every version, newest first, with times; the latest is marked",
    dv.map((v) => v.number).join() === "3,2,1" && dv[0].latest && !dv[1].latest && !dv[2].latest && dv.every((v) => !v.late),
    JSON.stringify(dv.map((v) => v.head)),
  );
  check(
    "earlier versions keep their own text and files (read-only history)",
    dv[2]?.files.sort().join() === "code.txt,report.pdf" && dv[2]?.text.includes(`First try ${run}`) &&
      dv[1]?.files.sort().join() === "code.txt,notes.txt" && dv[1]?.text.includes(`Second try ${run}`),
    JSON.stringify(dv.map((v) => v.files)),
  );
  check("text-only resubmit carried the kept files into version 3", dv[0]?.files.sort().join() === "code.txt,notes.txt", JSON.stringify(dv[0]?.files));
  check("a file dropped from the latest version is still downloadable from version 1", (await status(diya, reportHref)) === 200);
  latestLinks = await fileLinks(subBox(diya));
  const notesHref = latestLinks["notes.txt"];

  // Server-side limits (crafted calls bypass the browser checks).
  const studentPath = `/student/assignments/${multi}`;
  const fileId = (href) => href.split("/").pop();
  const four = await callFormAction(diya, "submitAssignment", [["assignmentId", multi], ["text", "x"], ...[1, 2, 3, 4].map((i) => ["files", file(`f${i}.txt`, txt(`f${i}`), "text/plain")])], studentPath);
  check("the server refuses 4 new files when 3 are allowed", /at most 3 files/.test(four.text), four.text.slice(-160));
  const keepPlus = await callFormAction(
    diya,
    "submitAssignment",
    [["assignmentId", multi], ["text", "x"], ["keep", fileId(codeHref)], ["keep", fileId(notesHref)], ["files", file("a.txt", txt("a"), "text/plain")], ["files", file("b.txt", txt("b"), "text/plain")]],
    studentPath,
  );
  check("the server refuses kept + new files over the maximum", /at most 3 files/.test(keepPlus.text), keepPlus.text.slice(-160));
  const bigTotal = await callFormAction(diya, "submitAssignment", [["assignmentId", multi], ["files", file("big1.txt", big, "text/plain")], ["files", file("big2.txt", big, "text/plain")]], studentPath);
  check("the server refuses files over 8 MB in total", /8 MB or smaller in total/.test(bigTotal.text), `${bigTotal.status} ${bigTotal.text.slice(-160)}`);
  const badOne = await callFormAction(
    diya,
    "submitAssignment",
    [["assignmentId", multi], ["files", file("ok.txt", txt("fine"), "text/plain")], ["files", file("fake.pdf", Buffer.from("<html>not a pdf</html>"), "application/pdf")]],
    studentPath,
  );
  check("every file passes the upload checks (a fake PDF among several is refused and named)", /fake\.pdf: The file's contents don't match its extension\./.test(badOne.text), badOne.text.slice(-160));
  await diya.reload();
  check("refused submissions created no version", (await history(diya.locator("main"))).length === 3);

  // Another student can't smuggle Diya's file into their own submission via "keep".
  await callFormAction(kabir, "submitAssignment", [["assignmentId", multi], ["text", `Kabir ${run}`], ["keep", fileId(codeHref)]], studentPath);
  await kabir.goto(`${BASE}${studentPath}`);
  const kabirText = await textOf(kabir);
  check(
    "a 'keep' id of another student's file is ignored (and still not downloadable)",
    kabirText.includes(`Kabir ${run}`) && !kabirText.includes("code.txt") && (await status(kabir, codeHref)) === 404,
  );

  /* ------------------- criterion 2: staff see the versions ------------------- */
  for (const [who, page] of [["instructor", meera], ["TA", ta]]) {
    await page.goto(`${BASE}/instructor/assignments/${multi}`);
    const row = page.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
    if (!(await row.evaluate((d) => d.open))) await row.locator("summary").first().click();
    const sv = await history(row);
    check(
      `${who} sees the version list (times, latest marked) and grades the latest`,
      sv.map((v) => v.number).join() === "3,2,1" && sv[0].latest && (await row.getByText("Version 3 (latest, the one you grade)").count()) === 1 &&
        Object.keys(await fileLinks(row.locator(":scope > div > div").first().locator(":scope > ul").first())).sort().join() === "code.txt,notes.txt",
      JSON.stringify(sv.map((v) => [v.number, v.files])),
    );
  }

  /* ------------------- criterion 4: feedback files (TA attaches) ------------------- */
  await ta.goto(`${BASE}/instructor/assignments/${multi}`);
  let taRow = ta.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await taRow.evaluate((d) => d.open))) await taRow.locator("summary").first().click();
  check("the feedback box says files are visible once graded", await seen(taRow.getByText("Files for the student (visible once graded)")));
  await taRow.getByLabel("Add files for the student").setInputFiles([
    { name: "marked-report.pdf", mimeType: "application/pdf", buffer: pdf("marked") },
    { name: "comments.txt", mimeType: "text/plain", buffer: txt("see comments") },
  ]);
  await taRow.getByRole("button", { name: "Attach files" }).click();
  check("a TA (grade.edit) attaches 2 feedback files", await seen(ta.getByText("2 feedback files attached.")));
  await ta.reload();
  taRow = ta.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await taRow.evaluate((d) => d.open))) await taRow.locator("summary").first().click();
  const fbBox = taRow.locator("div.rounded-xl.border").filter({ hasText: "Files for the student" });
  const fb = await fileLinks(fbBox);
  check("the feedback files are listed for staff", Object.keys(fb).sort().join() === "comments.txt,marked-report.pdf", JSON.stringify(Object.keys(fb)));
  const markedHref = fb["marked-report.pdf"];
  const commentsHref = fb["comments.txt"];
  const diyaBefore = await textOf(diya, studentPath);
  check("before grading the student doesn't see feedback files yet", !diyaBefore.includes("marked-report.pdf") && (await status(diya, markedHref)) === 404);

  // Crafted: a student and another course's instructor can't attach feedback files.
  const diyaSubmissionId = await taRow.locator('input[name="submissionId"]').first().getAttribute("value");
  await callFormAction(arjun, "addFeedbackFiles", [["submissionId", diyaSubmissionId], ["files", file("student-fb.txt", txt("x"), "text/plain")]], "/student");
  await callFormAction(rahul, "addFeedbackFiles", [["submissionId", diyaSubmissionId], ["files", file("rahul-fb.txt", txt("x"), "text/plain")]], "/instructor");
  await ta.reload();
  await ta.waitForLoadState("networkidle");
  const afterCrafted = await ta.content();
  check("a student's and another course's instructor's crafted feedback uploads are refused", Boolean(diyaSubmissionId) && !afterCrafted.includes("student-fb.txt") && !afterCrafted.includes("rahul-fb.txt"));

  // The TA removes one feedback file.
  taRow = ta.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await taRow.evaluate((d) => d.open))) await taRow.locator("summary").first().click();
  await taRow.getByRole("button", { name: "Remove comments.txt" }).click();
  await ta.waitForTimeout(800);
  await ta.reload();
  await ta.waitForLoadState("networkidle");
  check("a grader removes a feedback file", !(await ta.content()).includes("comments.txt") && (await status(meera, commentsHref)) === 404);

  /* ------------------- criterion 2: the latest version is the one graded ------------------- */
  await meera.goto(`${BASE}/instructor/assignments/${multi}`);
  let mRow = meera.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await mRow.evaluate((d) => d.open))) await mRow.locator("summary").first().click();
  // The student resubmits while the instructor has the page open...
  await callFormAction(diya, "submitAssignment", [["assignmentId", multi], ["text", `Fourth try ${run}`], ["keep", fileId(codeHref)], ["keep", fileId(notesHref)]], studentPath);
  await mRow.getByLabel(/Points \(out of 10\)/).fill("8");
  await mRow.getByRole("button", { name: "Save grade" }).click();
  check("grading a version the student has since replaced is refused", await seen(meera.getByText("The student resubmitted while you were grading. Reload to see the latest version.")));
  await meera.reload();
  mRow = meera.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await mRow.evaluate((d) => d.open))) await mRow.locator("summary").first().click();
  check("after reloading the grader sees version 4 as the one to grade", (await mRow.getByText("Version 4 (latest, the one you grade)").count()) === 1);
  await mRow.getByLabel(/Points \(out of 10\)/).fill("8");
  await mRow.getByLabel("Feedback").fill(`Good work ${run}`);
  await mRow.getByRole("button", { name: "Save grade" }).click();
  check("the instructor grades the latest version", await seen(meera.getByText("Grade saved and student notified.")));

  /* ------------------- criterion 3: graded work is final; nothing deleted ------------------- */
  const diyaAfter = await textOf(diya, studentPath);
  check("once graded the student can't submit again (no form)", /This submission has been graded and is now final\./.test(diyaAfter) && (await diya.getByRole("button", { name: "Update submission" }).count()) === 0);
  const late = await callFormAction(diya, "submitAssignment", [["assignmentId", multi], ["text", "after grading"], ["files", file("late.txt", txt("late"), "text/plain")]], studentPath);
  check("a crafted resubmission after grading is refused", /already been graded/.test(late.text), late.text.slice(-120));
  await diya.reload();
  const finalVersions = await history(diya.locator("main"));
  check("graded: still 4 versions, none deleted", finalVersions.map((v) => v.number).join() === "4,3,2,1", JSON.stringify(finalVersions.map((v) => v.number)));
  check("graded: every earlier file is still downloadable", (await status(diya, reportHref)) === 200 && (await status(diya, codeHref)) === 200 && (await status(meera, notesHref)) === 200);
  check(
    "after grading the owning student sees and downloads the feedback file",
    /Files from your grader/.test(diyaAfter) && diyaAfter.includes("marked-report.pdf") && (await status(diya, markedHref)) === 200,
  );
  check("after grading other students still get 404 for it", (await status(arjun, markedHref)) === 404 && (await status(kabir, markedHref)) === 404);
  check("staff of another course get 404 for it", (await status(rahul, markedHref)) === 404);
  const notes = await (await diya.request.get(`${BASE}/api/notifications`)).json();
  check("the student is notified of the grade", notes.items.some((n) => /graded/.test(n.title)));

  // Lowering the maximum never removes files already submitted.
  await meera.goto(`${BASE}/instructor/assignments/${multi}/edit`);
  await meera.getByLabel("Maximum files per submission").fill("1");
  await meera.getByRole("button", { name: "Save changes" }).click();
  await meera.waitForURL(new RegExp(`/instructor/assignments/${multi}$`), { timeout: 15000 });
  await diya.reload();
  const lowered = await history(diya.locator("main"));
  check("lowering the maximum keeps every version's files", /up to 1 file\(s\)/.test(await textOf(meera)) && lowered[0]?.files.length === 2 && lowered[3]?.files.length === 2);

  /* ------------------- criterion 5: download all (ZIP) ------------------- */
  // A sanitised name: path separators and dots in an uploaded name.
  await callFormAction(kabir, "submitAssignment", [["assignmentId", multi], ["text", "with an odd name"], ["files", file("../../..\\evil name.txt", txt("evil"), "text/plain")]], studentPath);
  await meera.goto(`${BASE}/instructor/assignments/${multi}`);
  check("staff see 'Download all (ZIP)'", await seen(meera.getByRole("link", { name: "Download all (ZIP)" })));
  const zipRes = await meera.request.get(`${BASE}/instructor/assignments/${multi}/download`);
  const zip = await zipRes.body();
  check(
    "instructor downloads a ZIP",
    zipRes.status() === 200 && zipRes.headers()["content-type"] === "application/zip" && /^attachment/.test(zipRes.headers()["content-disposition"] ?? ""),
    `${zipRes.status()} ${zipRes.headers()["content-type"]}`,
  );
  let entries = [];
  try {
    entries = readZip(zip);
  } catch (e) {
    check("the ZIP is readable", false, e.message);
  }
  const names = entries.map((e) => e.name);
  console.log("      entries:", names.join(" | "));
  check("one folder per student, named with the university ID", names.some((n) => n.startsWith("24CS1003/")) && names.some((n) => n.startsWith("24CS1004/")) && names.filter((n) => n.includes("/")).every((n) => /^24CS\d{4}\//.test(n)));
  const d3 = names.filter((n) => n.startsWith("24CS1003/")).map((n) => n.slice(9)).sort();
  check("the folder holds the LATEST version only (text + kept files, not the dropped file)", d3.join() === "code.txt,notes.txt,online-text.txt", d3.join());
  const codeEntry = entries.find((e) => e.name === "24CS1003/code.txt");
  const codeBytes = await (await meera.request.get(`${BASE}${codeHref}`)).body();
  check("file contents in the ZIP match the stored file byte for byte", Boolean(codeEntry?.data) && Buffer.compare(codeEntry.data, codeBytes) === 0);
  const textEntry = entries.find((e) => e.name === "24CS1003/online-text.txt");
  check("the online text of the latest version is included", textEntry?.data?.toString("utf8") === `Fourth try ${run}`, textEntry?.data?.toString("utf8"));
  check(
    "names are sanitised: no traversal, no absolute paths, no backslashes, no empty segments",
    names.length > 0 && names.every((n) => !n.startsWith("/") && !n.includes("\\") && n.split("/").every((seg) => seg && seg !== "." && seg !== ".." && !seg.startsWith("."))),
    names.filter((n) => n.includes("evil")).join(),
  );
  const manifestEntry = entries.find((e) => e.name === "submissions.csv");
  const csvText = manifestEntry?.data?.toString("utf8") ?? "";
  check("a submissions.csv lists student, version and file count", /24CS1003/.test(csvText) && /"4"|,4,/.test(csvText) && /Version/.test(csvText), csvText.split("\r\n").slice(0, 3).join(" / "));
  const zipPath = join(tmp, "all.zip");
  writeFileSync(zipPath, zip);
  let sysList = [];
  try {
    sysList = systemZipList(zipPath);
  } catch (e) {
    console.log("      system unzip:", e.message.split("\n")[0]);
  }
  check("the system's unzip tool reads the archive and agrees on the entries", sysList.length === names.length && names.every((n) => sysList.includes(n)), `${sysList.length} vs ${names.length}`);

  const lab2Zip = await meera.request.get(`${BASE}/instructor/assignments/${lab2}/download`);
  const lab2Entries = readZip(await lab2Zip.body());
  const folders = new Set(lab2Entries.filter((e) => e.name.includes("/")).map((e) => e.name.split("/")[0]));
  check("Lab 2: 12 student folders; Ananya's holds version 2's two files and text", folders.size === 12 &&
    lab2Entries.filter((e) => e.name.startsWith("24CS1001/")).map((e) => e.name.slice(9)).sort().join() === "complexity-note.pdf,linked_list.txt,online-text.txt",
    lab2Entries.filter((e) => e.name.startsWith("24CS1001/")).map((e) => e.name).join());
  check("feedback files are not mixed into the students' submissions", !lab2Entries.some((e) => e.name.includes("lab2-feedback")));

  const taZip = await ta.request.get(`${BASE}/instructor/assignments/${multi}/download`);
  check("a TA (grade.edit) can download all", taZip.status() === 200 && (await taZip.body()).subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])));
  const refused = {
    student: (await diya.request.get(`${BASE}/instructor/assignments/${multi}/download`, { maxRedirects: 0 })).status(),
    otherCourse: (await rahul.request.get(`${BASE}/instructor/assignments/${multi}/download`, { maxRedirects: 0 })).status(),
    signedOut: (await anon.request.get(`${BASE}/instructor/assignments/${multi}/download`, { maxRedirects: 0 })).status(),
  };
  check("students, other courses' staff and signed-out visitors are refused the ZIP", refused.student !== 200 && refused.otherCourse === 404 && refused.signedOut !== 200, JSON.stringify(refused));
  check("a missing assignment's ZIP is 404", (await meera.request.get(`${BASE}/instructor/assignments/00000000-0000-4000-8000-000000000000/download`)).status() === 404);

  await admin.goto(`${BASE}/admin/audit`);
  const auditRow = (event, detail) => admin.getByRole("row").filter({ hasText: event }).filter({ hasText: detail });
  check(
    "downloads (who, which assignment) and feedback-file removals are in the audit log",
    (await seen(auditRow("submissions downloaded", `assignment ${multi}`).filter({ hasText: "Karan Mehra" }))) &&
      (await seen(auditRow("submissions downloaded", `assignment ${multi}`).filter({ hasText: "Meera Iyer" }))) &&
      (await seen(auditRow("feedback file removed", `file ${fileId(commentsHref)}`).filter({ hasText: "Karan Mehra" }))),
  );

  /* ------------------- criterion 2: a late resubmission is flagged per version ------------------- */
  // Lab 4 was due yesterday with a 3-day late window; 24CS1002's seeded version 1 was on time.
  await arjun.goto(`${BASE}/student/assignments/${lab4}`);
  await arjun.getByLabel("Online text").fill(`Late fix ${run}`);
  await arjun.getByRole("button", { name: "Update submission" }).click();
  check("a resubmission in the late window says it is late and saves version 2", await seen(arjun.getByText("Submission updated (late): version 2 saved.")));
  await arjun.reload();
  const lateV = await history(arjun.locator("main"));
  check("the late version is flagged Late, the on-time version 1 is not", lateV.map((v) => `${v.number}${v.late ? "L" : ""}`).join() === "2L,1", JSON.stringify(lateV.map((v) => v.head)));

  // Feedback files per submission are capped (10), checked on the server.
  const eleven = Array.from({ length: 11 }, (_, i) => ["files", file(`fb${i}.txt`, txt(`fb ${i}`), "text/plain")]);
  const tooMany = await callFormAction(ta, "addFeedbackFiles", [["submissionId", diyaSubmissionId], ...eleven], `/instructor/assignments/${multi}`);
  check("more than 10 feedback files at once are refused", /at most 10 files/.test(tooMany.text), tooMany.text.slice(-120));

  /* ------------------- criterion 6: grades, queue and gradebook unchanged ------------------- */
  await meera.goto(`${BASE}/instructor/assignments/${lab4}`);
  check("grading queue: Lab 4 still has 7 submissions to grade", (await textOf(meera)).match(/To grade\s*(\d+)/)?.[1] === "7");
  await meera.goto(`${BASE}/instructor/assignments/${lab2}`);
  const lab2Text = await textOf(meera);
  check("Lab 2 grades unchanged (12 graded, average 80%)", /Graded\s*12/.test(lab2Text) && /Average\s*80%/.test(lab2Text));
  // Seeded Lab 2 grades of 24CS1001…24CS1012 (scripts/seed.ts, lab2Grades).
  const seeded = [18, 20, 15, 12, 17, 19, 16, 14, 20, 11, 17, 13];
  await meera.goto(BASE + courseUrl);
  await meera.getByRole("tab", { name: /Gradebook/ }).click();
  const head = meera.locator("thead").filter({ visible: true }).first();
  await head.waitFor();
  const col = (await head.locator("th").allInnerTexts()).findIndex((h) => /Lab 2:/.test(h));
  const book = [];
  for (let i = 1; i <= 12; i++) {
    const cells = await meera.locator("tbody tr").filter({ visible: true }).filter({ hasText: `24CS10${String(i).padStart(2, "0")}` }).first().locator("th, td").allInnerTexts();
    book.push(Number(cells[col]));
  }
  check("gradebook: Lab 2 grades of all 12 students unchanged", col > 0 && book.join() === seeded.join(), book.join());

  /* ------------------- maximum 1: one file per submission ------------------- */
  await kabir.goto(`${BASE}/student/assignments/${dfltId}`);
  check("an assignment allowing 1 file offers a single-file picker", (await kabir.locator('input[type="file"]').getAttribute("multiple")) === null && (await seen(kabir.getByText(/^1 file · 8(\.0)? MB in total per upload/))));
  const two = await callFormAction(kabir, "submitAssignment", [["assignmentId", dfltId], ["files", file("a.txt", txt("a"), "text/plain")], ["files", file("b.txt", txt("b"), "text/plain")]], `/student/assignments/${dfltId}`);
  check("the server refuses 2 files when 1 is allowed", /at most 1 file\./.test(two.text), two.text.slice(-120));

  // A long file name (uploads keep up to 120 characters) must still be usable after extraction.
  const longName = `${"chapter-summary-".repeat(6)}final-version.pdf`; // 113 characters, stored as is
  await callFormAction(diya, "submitAssignment", [["assignmentId", dfltId], ["files", file(longName, pdf("long"), "application/pdf")]], `/student/assignments/${dfltId}`);
  const longZip = readZip(await (await meera.request.get(`${BASE}/instructor/assignments/${dfltId}/download`)).body());
  const longEntry = longZip.find((e) => e.name.startsWith("24CS1003/") && e.name !== "24CS1003/online-text.txt")?.name ?? "";
  check("a long file name keeps its extension in the ZIP (and doesn't end with a dot or space)", /\.pdf$/.test(longEntry), longEntry);

  /* ------------------- round 2: names outside plain ASCII and over the upload limit ------------------- */
  // T1-assign-14: a title of styled "bold" letters (outside the BMP, pasted from formatting
  // tools) whose 100-character cut lands inside a surrogate pair. The route must still answer.
  const styled = await callAction(meera, "createAssignment", [{ ...base, title: `x${"\u{1D400}".repeat(50)}` }], courseUrl);
  const styledId = styled.location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  const styledZip = await meera.request.get(`${BASE}/instructor/assignments/${styledId}/download`);
  check("Download all works for an assignment titled in styled Unicode letters", Boolean(styledId) && styledZip.status() === 200 && styledZip.headers()["content-type"] === "application/zip", `status ${styledZip.status()}`);
  // T1-assign-15: Hindi vowel signs are combining marks; the ZIP name must keep them.
  const hindiTitle = `हिंदी निबंध ${run}`;
  const hindi = await callAction(meera, "createAssignment", [{ ...base, title: hindiTitle }], courseUrl);
  const hindiId = hindi.location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  const hindiZip = await meera.request.get(`${BASE}/instructor/assignments/${hindiId}/download`);
  const hindiName = decodeURIComponent(hindiZip.headers()["content-disposition"] ?? "");
  check("the ZIP of a Hindi-titled assignment keeps the title readable", hindiZip.status() === 200 && hindiName.includes(hindiTitle), hindiName);
  // T1-assign-16: a file name over the 120-character upload limit keeps its extension.
  const tooLong = `${"a-very-long-descriptive-file-name-".repeat(4)}final-report.pdf`; // 152 characters
  await callFormAction(kabir, "submitAssignment", [["assignmentId", dfltId], ["files", file(tooLong, pdf("too long"), "application/pdf")]], `/student/assignments/${dfltId}`);
  await kabir.goto(`${BASE}/student/assignments/${dfltId}`);
  const storedLong = Object.keys(await fileLinks(kabir.locator("main")))[0] ?? "";
  const longZip2 = readZip(await (await meera.request.get(`${BASE}/instructor/assignments/${dfltId}/download`)).body());
  const longEntry2 = longZip2.find((e) => e.name.startsWith("24CS1004/"))?.name ?? "";
  check("a file name over 120 characters keeps its extension when stored and in the ZIP", /\.pdf$/.test(storedLong) && /\.pdf$/.test(longEntry2), `${storedLong.slice(-16)} | ${longEntry2.slice(-16)}`);

  /* ------------------- round 3: Unicode file names, end to end ------------------- */
  // T1-assign-17: Hindi and Tamil file names stay readable and distinguishable for the
  // student, the grader, the single download and the ZIP.
  const uniId = (await callAction(meera, "createAssignment", [{ ...base, title: `Unicode names ${run}`, maxFiles: 5 }], courseUrl)).location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  const ishaan = await signIn("24CS1005");
  const indic = ["निबंध.pdf", "सारांश.pdf", "தமிழ்.pdf"];
  await callFormAction(ishaan, "submitAssignment", [["assignmentId", uniId], ...indic.map((n, i) => ["files", file(n, pdf(`indic ${i}`), "application/pdf")])], `/student/assignments/${uniId}`);
  await ishaan.goto(`${BASE}/student/assignments/${uniId}`);
  const indicLinks = await fileLinks(ishaan.locator("main"));
  const indicHeader = decodeURIComponent((await ishaan.request.get(`${BASE}${indicLinks["निबंध.pdf"]}`)).headers()["content-disposition"]?.split("''")[1] ?? "");
  await meera.goto(`${BASE}/instructor/assignments/${uniId}`);
  const indicGrader = Object.keys(await fileLinks(meera.locator("main")));
  const indicZip = readZip(await (await meera.request.get(`${BASE}/instructor/assignments/${uniId}/download`)).body()).map((e) => e.name).filter((n) => n.startsWith("24CS1005/"));
  check(
    "Hindi and Tamil file names stay readable for student, grader, download and ZIP",
    indic.every((n) => n in indicLinks && indicGrader.includes(n) && indicZip.includes(`24CS1005/${n}`)) && indicHeader === "निबंध.pdf",
    `${Object.keys(indicLinks).join(", ")} | ${indicZip.join(", ")} | ${indicHeader}`,
  );
  // T1-assign-18: invisible characters that count as letters or marks (variation selector,
  // Hangul filler) must not make one file look exactly like another, or look nameless.
  const lookalikes = ["report.pdf", "report\uFE0F.pdf", "\u3164.pdf"];
  const visible = await signIn("24CS1006");
  await callFormAction(visible, "submitAssignment", [["assignmentId", uniId], ...lookalikes.map((n, i) => ["files", file(n, pdf(`look ${i}`), "application/pdf")])], `/student/assignments/${uniId}`);
  await meera.goto(`${BASE}/instructor/assignments/${uniId}`);
  await fileLinks(meera.locator("main")); // waits until the streamed file links are in
  const graderNames = (await meera.locator('main a[href^="/files/"] .truncate').allTextContents()).filter((n) => /report|\.pdf/.test(n) && !indic.includes(n));
  const looks = graderNames.map((n) => n.replace(/\p{Default_Ignorable_Code_Point}/gu, ""));
  check(
    "the grader can tell look-alike file names apart (no invisible characters kept)",
    looks.length === 3 && new Set(looks).size === 3 && !looks.includes(".pdf"),
    JSON.stringify(graderNames),
  );
  for (const p of [ananya, arjun, diya, kabir, ta, rahul, admin, anon, ishaan, visible]) await p.context().close();
} catch (err) {
  check("unexpected error", false, err.message.split("\n")[0]);
  if (meera) console.log("URL at failure:", meera.url());
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
