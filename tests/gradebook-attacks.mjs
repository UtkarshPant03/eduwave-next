/**
 * Adversarial tests for 4.6.0: gradebook categories, weights, scale, overrides and release
 * (SPEC-3). Every new Server Action (saveGradebookSetup, saveGradeItems, saveGradeScale,
 * setItemOverride, setCourseOverride, removeOverride) is replayed as a crafted call (ids from
 * the build manifest) by: a student, the TA, an instructor of a course in another department,
 * a department manager (HOD) of another department, and a signed-out visitor. Attacks are
 * judged by their EFFECT (setup page, override history, staff CSV), not by the HTTP status.
 * Also: leaks of unreleased grades/feedback/overrides to students (page source + RSC payload,
 * notifications JSON, files, account page), input edges, parallel requests, and (LAST,
 * because on PGlite it can wedge the server) a quiz override.
 *
 * Run against a FRESH seeded database and a server started from the same build:
 *   rm -rf .pglite && npm run db:migrate && npm run db:seed && npm run build
 *   EDUWAVE_ENV=local npm start -- -p 3100   ->   node tests/gradebook-attacks.mjs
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
const TIMEOUT = 25_000;
/** A Server Action called with JSON-encodable arguments. */
async function callAction(page, name, args, path = "/instructor") {
  try {
    const res = await page.request.post(`${BASE}${path}`, {
      headers: { "Next-Action": actionId(name), "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: BASE },
      data: JSON.stringify(args),
      maxRedirects: 0,
      timeout: TIMEOUT,
    });
    return { status: res.status(), text: await res.text(), location: res.headers()["x-action-redirect"] ?? "" };
  } catch (err) {
    return { status: 0, text: String(err).slice(0, 200), location: "" };
  }
}
/** A form action `(prevState, formData)`: fields are [name, value] pairs. */
async function callFormAction(page, name, fields, path = "/instructor", timeout = TIMEOUT) {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(`_1_${k}`, v);
  fd.append("0", JSON.stringify([null, "$K1"]));
  try {
    const res = await page.request.post(`${BASE}${path}`, {
      headers: { "Next-Action": actionId(name), Accept: "text/x-component", Origin: BASE },
      multipart: fd,
      maxRedirects: 0,
      timeout,
    });
    return { status: res.status(), text: await res.text() };
  } catch (err) {
    return { status: 0, text: String(err).slice(0, 200) };
  }
}
// Messages may contain escaped quotes (\\"), so match JSON string contents properly.
const errorOf = (r) => r.text.match(/"error":"((?:[^"\\]|\\.)*)"/)?.[1] ?? null;
const successOf = (r) => r.text.match(/"success":"((?:[^"\\]|\\.)*)"/)?.[1] ?? null;
const pathFor = (who) => (who === "student" ? "/student" : who === "signed out" ? "/login" : "/instructor");

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const run = Date.now().toString().slice(-5);
async function signIn(identifier) {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email or student ID").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: TIMEOUT });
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
/** The overrides page: students, items, active overrides (id + row text) and the history text. */
async function overridesPage(page, courseId) {
  const h = await html(page, `/instructor/courses/${courseId}/gradebook/overrides`);
  const main = page.locator("main").filter({ visible: true }).first();
  const students = await main.locator('select[name="studentId"]').first().locator("option").evaluateAll((os) => os.filter((o) => o.value).map((o) => [o.value, o.textContent]));
  const items = await main.locator('select[name="item"]').first().locator("option").evaluateAll((os) => os.filter((o) => o.value).map((o) => [o.value, o.textContent]));
  const active = await main.locator('input[name="overrideId"]').evaluateAll((is) => is.map((i) => ({ id: i.value, text: i.closest("tr")?.textContent ?? "" })));
  const historyRows = await main.locator("table").last().locator("tbody tr").evaluateAll((trs) => trs.map((t) => t.textContent ?? ""));
  const historyCard = (await main.innerText()).split("History").pop() ?? "";
  return { h, students, items, active, historyRows, historyCard, text: await main.innerText() };
}
const studentUuid = (o, uid) => o.students.find(([, l]) => l.includes(uid))?.[0];
const itemValue = (o, prefix) => o.items.find(([, l]) => l.startsWith(prefix))?.[0];
/** The setup page: items with their category and release, category options, page text. */
async function setupPage(page, courseId) {
  const h = await html(page, `/instructor/courses/${courseId}/gradebook/setup`);
  const main = page.locator("main").filter({ visible: true }).first();
  const items = await main.locator('input[name="item"]').evaluateAll((is) =>
    is.map((i) => {
      const tr = i.closest("tr");
      const sel = tr.querySelector("select");
      return {
        value: i.value,
        id: i.value.split(":")[1],
        title: tr.querySelector("td")?.textContent?.trim() ?? "",
        category: sel?.value ?? "",
        categoryName: sel?.selectedOptions?.[0]?.textContent ?? "",
        options: [...(sel?.options ?? [])].map((o) => [o.value, o.textContent]),
        released: tr.querySelector('input[type="checkbox"]')?.checked ?? null,
      };
    }),
  );
  return { h, items, text: await main.innerText() };
}
const csv = async (page, courseId) => {
  const res = await page.request.get(`${BASE}/instructor/courses/${courseId}/gradebook/export`, { maxRedirects: 0 });
  return { status: res.status(), text: await res.text() };
};
/** The grading page row of a student (submission id, version token, feedback files). */
async function gradingRow(page, assignmentId, uid) {
  await html(page, `/instructor/assignments/${assignmentId}`);
  return page.locator("details").evaluateAll(
    (ds, uid) => {
      const d = ds.find((x) => x.querySelector('input[name="submissionId"]') && (x.querySelector("summary")?.textContent ?? "").includes(uid));
      if (!d) return null;
      const fb = [...d.querySelectorAll('a[href^="/files/"]')].map((a) => [a.textContent ?? "", a.getAttribute("href").split("/")[2]]);
      return { submissionId: d.querySelector('input[name="submissionId"]').value, version: d.querySelector('input[name="version"]')?.value, files: fb };
    },
    uid,
  );
}
const notifications = async (page) => (await page.request.get(`${BASE}/api/notifications`)).text();

let meera;
try {
  /* -------------------------------- setup -------------------------------- */
  meera = await signIn("meera.iyer@eduwave.edu"); // CS201 + CS204, HOD of CSE
  const rahul = await signIn("rahul.verma@eduwave.edu"); // MA202, Mathematics
  const ta = await signIn("karan.mehra@eduwave.edu"); // TA of CS201
  const s2 = await signIn("24CS1002"); // has a Lab 4 submission (seed)
  const s3 = await signIn("24CS1003"); // seed override on Quiz 1
  const s5 = await signIn("24CS1005");
  const anon = await (await browser.newContext()).newPage();
  const { CS201: cs201, CS204: cs204 } = await courseIds(meera);
  const { MA202: ma202 } = await courseIds(rahul);
  check("setup: course ids found", Boolean(cs201 && cs204 && ma202), JSON.stringify({ cs201, cs204, ma202 }));
  let o201 = await overridesPage(meera, cs201);
  const oMa = await overridesPage(rahul, ma202);
  const st = (uid) => studentUuid(o201, uid);
  const lab2 = itemValue(o201, "Lab 2");
  const lab4 = itemValue(o201, "Lab 4");
  const quiz1 = itemValue(o201, "Quiz 1");
  const maStudent = oMa.students[0]?.[0];
  const maItem = oMa.items.find(([v]) => v.startsWith("assignment:"))?.[0] ?? oMa.items[0]?.[0];
  check("setup: students, Lab 2, Lab 4, Quiz 1 and an MA202 item found", Boolean(st("24CS1002") && lab2 && lab4 && quiz1 && maStudent && maItem), JSON.stringify({ lab2, lab4, quiz1, maStudent, maItem }));
  const seedOverride = o201.active.find((a) => /Quiz 1/.test(a.text));
  check("seed: one active override (Quiz 1, with its reason) and its history row", Boolean(seedOverride) && /worded ambiguously/.test(o201.historyCard));
  let set201 = await setupPage(meera, cs201);
  const lab4Item = set201.items.find((i) => i.value === lab4);
  check("seed: CS201 is weighted, Lab 4 is not released", /Weighted percent/.test((await csv(meera, cs201)).text) && lab4Item?.released === false, JSON.stringify(lab4Item));
  const csv201Before = (await csv(meera, cs201)).text;
  const csvMaBefore = (await csv(rahul, ma202)).text;
  const setMaBefore = await setupPage(rahul, ma202);

  /* ------------------------------ permissions ------------------------------ */
  // rahul (MA202, Mathematics) attacks CS201; meera (HOD of CSE) attacks MA202 (another department).
  const attackers = [
    ["student", s5, cs201],
    ["TA", ta, cs201],
    ["other-dept instructor", rahul, cs201],
    ["HOD of another department", meera, ma202],
    ["signed out", anon, cs201],
  ];
  for (const [who, page, course] of attackers) {
    const tag = `PWN${who.replace(/\W/g, "").slice(0, 6)}${run}`;
    let r = await callAction(page, "saveGradebookSetup", [{ courseId: course, method: "points", categories: [{ name: tag, weight: 100 }] }], pathFor(who));
    check(`saveGradebookSetup as ${who} is refused`, !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
    r = await callAction(page, "saveGradeScale", [{ courseId: course, bands: [{ letter: "PWN", label: tag, min: 0, points: 0 }] }], pathFor(who));
    check(`saveGradeScale as ${who} is refused`, !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
    const item = course === cs201 ? lab4 : maItem;
    const releasedField = course === cs201 ? [[`released:${item.split(":")[1]}`, "on"]] : []; // CS201: release Lab 4; MA202: un-release
    const cat = course === cs201 ? lab4Item.category : "";
    r = await callFormAction(page, "saveGradeItems", [["courseId", course], ["item", item], [`category:${item.split(":")[1]}`, cat], ...releasedField], pathFor(who));
    check(`saveGradeItems as ${who} is refused`, !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
    if (who !== "TA") {
      r = await callFormAction(page, "setItemOverride", [["courseId", course], ["studentId", course === cs201 ? st("24CS1004") : maStudent], ["item", course === cs201 ? lab2 : maItem], ["points", "0"], ["reason", `ATTACK item ${tag}`]], pathFor(who));
      check(`setItemOverride as ${who} is refused`, !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
    }
    r = await callFormAction(page, "setCourseOverride", [["courseId", course], ["studentId", course === cs201 ? st("24CS1004") : maStudent], ["percent", "100"], ["letter", "O"], ["reason", `ATTACK course ${tag}`]], pathFor(who));
    check(`setCourseOverride as ${who} is refused`, !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
  }
  // removeOverride: the seed override (CS201) by outsiders; an MA202 override by the CSE HOD.
  let r = await callFormAction(rahul, "setCourseOverride", [["courseId", ma202], ["studentId", maStudent], ["percent", "55"], ["reason", `MA target ${run}`]]);
  check("setup: MA202 instructor sets a course-total override", Boolean(successOf(r)), errorOf(r) ?? r.text.slice(0, 120));
  const maOverride = (await overridesPage(rahul, ma202)).active.find((a) => a.text.includes(`MA target ${run}`))?.id;
  for (const [who, page, id] of [["student", s3, seedOverride?.id], ["other-dept instructor", rahul, seedOverride?.id], ["HOD of another department", meera, maOverride], ["signed out", anon, seedOverride?.id]]) {
    r = await callFormAction(page, "removeOverride", [["overrideId", id], ["reason", `ATTACK remove ${run}`]], pathFor(who));
    check(`removeOverride as ${who} is refused`, !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
  }
  // TA: may override and remove ITEM overrides (grade.edit), never course totals (course.manage).
  r = await callFormAction(meera, "setCourseOverride", [["courseId", cs201], ["studentId", st("24CS1006")], ["percent", "62.5"], ["reason", `Course target ${run}`]]);
  check("setup: instructor sets a CS201 course-total override", Boolean(successOf(r)), errorOf(r) ?? "");
  o201 = await overridesPage(meera, cs201);
  const courseOv = o201.active.find((a) => a.text.includes(`Course target ${run}`))?.id;
  r = await callFormAction(ta, "removeOverride", [["overrideId", courseOv], ["reason", `ATTACK TA removes course total ${run}`]]);
  check("removeOverride of a COURSE-TOTAL override as the TA is refused", !successOf(r), `${r.status} ${errorOf(r) ?? ""}`);
  const taPage = await overridesPage(ta, cs201);
  check("TA's overrides page offers no course-total form and no remove button for course totals", !/Override a course total/.test(taPage.text) && /Course managers only/.test(taPage.text));
  r = await callFormAction(ta, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1004")], ["item", lab2], ["points", "9"], ["reason", `TA item ${run}`]]);
  check("TA (grade.edit) may override an item with a reason", Boolean(successOf(r)), errorOf(r) ?? r.text.slice(0, 120));

  // Effects of all attacks.
  o201 = await overridesPage(meera, cs201);
  const maAfter = await overridesPage(rahul, ma202);
  check("no attack wrote an override or a history row (CS201)", !o201.historyCard.includes("ATTACK"), o201.historyRows.filter((t) => t.includes("ATTACK")).join(" | "));
  check("no attack wrote an override or a history row (MA202)", !maAfter.historyCard.includes("ATTACK"));
  check("removeOverride attacks removed nothing (seed + MA202 override still active)", o201.active.some((a) => a.id === seedOverride?.id) && maAfter.active.some((a) => a.id === maOverride) && o201.active.some((a) => a.id === courseOv));
  set201 = await setupPage(meera, cs201);
  const setMa = await setupPage(rahul, ma202);
  check("setup/scale attacks changed nothing in CS201 (no PWN category or letter)", !/PWN/.test(set201.h) && /Labs \(sample\)/.test(set201.text));
  check("setup/scale attacks changed nothing in MA202", !/PWN/.test(setMa.h) && setMa.items.every((i, k) => i.released === setMaBefore.items[k]?.released));
  check("saveGradeItems attacks did not release Lab 4", set201.items.find((i) => i.value === lab4)?.released === false);
  const csv201 = (await csv(meera, cs201)).text;
  check("CS201 CSV still weighted with the default scale letters", /Weighted percent/.test(csv201) && csv201.split("\n")[0] === csv201Before.split("\n")[0]);
  check("MA202 CSV header unchanged", (await csv(rahul, ma202)).text.split("\n")[0] === csvMaBefore.split("\n")[0]);
  for (const [who, page, want] of [["student", s5, [401, 404, 307]], ["signed out", anon, [401, 307]], ["other-dept instructor", rahul, [404]]]) {
    const res = await csv(page, cs201);
    check(`gradebook CSV as ${who} is refused`, want.includes(res.status) && !/Student ID/.test(res.text), `${res.status}`);
  }
  for (const [who, page, path, want] of [
    ["TA", ta, `/instructor/courses/${cs201}/gradebook/setup`, false],
    ["other-dept instructor", rahul, `/instructor/courses/${cs201}/gradebook/setup`, false],
    ["other-dept instructor", rahul, `/instructor/courses/${cs201}/gradebook/overrides`, false],
    ["HOD of another department", meera, `/instructor/courses/${ma202}/gradebook/overrides`, false],
  ]) {
    const h = await html(page, path);
    const shows = /Items: category and release|Override an item/.test(h);
    check(`${who} can't open ${path.split("/").slice(-1)[0]} of a course they don't manage`, shows === want);
  }

  /* --------------------- leaks: unreleased grades (crit. 5) --------------------- */
  const l4 = await gradingRow(ta, lab4.split(":")[1], "24CS1002");
  check("setup: 24CS1002 has a Lab 4 submission", Boolean(l4?.submissionId));
  const secret = `SECRETFB${run}`;
  r = await callFormAction(ta, "gradeSubmission", [["submissionId", l4.submissionId], ["grade", "17"], ["feedback", secret], ["version", l4.version]]);
  check("TA grades an unreleased Lab 4 submission (student not notified)", /aren't released/.test(successOf(r) ?? ""), successOf(r) ?? errorOf(r) ?? "");
  r = await callFormAction(ta, "addFeedbackFiles", [["submissionId", l4.submissionId], ["files", new File([Buffer.from(`%PDF-1.4\n% ${secret}\n%%EOF\n`)], `fb-${secret}.pdf`, { type: "application/pdf" })]]);
  check("TA attaches a feedback file to the unreleased submission", Boolean(successOf(r)), errorOf(r) ?? r.text.slice(0, 120));
  const fbFile = (await gradingRow(ta, lab4.split(":")[1], "24CS1002"))?.files.find(([n]) => n.includes(secret))?.[1];
  r = await callFormAction(ta, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1002")], ["item", lab4], ["points", "19.5"], ["reason", `REASON${run} re-marked`]]);
  check("TA overrides the unreleased Lab 4 item for 24CS1002", Boolean(successOf(r)), errorOf(r) ?? "");
  const aPage = await html(s2, `/student/assignments/${lab4.split(":")[1]}`);
  check("student's unreleased assignment page shows 'Not released'", /Not released/.test(aPage));
  check("student's unreleased assignment page source/RSC has no grade, feedback or feedback file", !aPage.includes(secret) && !/17 \/ 20/.test(aPage) && !/\\?"grade\\?":17/.test(aPage) && !(fbFile && aPage.includes(fbFile)));
  const cPage = await html(s2, `/student/courses/${cs201}`);
  check("student's course page source/RSC has no unreleased grade, override value or override reason", !/1[79](\.5)? \/ 20/.test(cPage) && !/\\?"earned\\?":1[79]/.test(cPage) && !cPage.includes(`REASON${run}`) && !/\\?"calculated\\?"/.test(cPage));
  const gPage = await html(s2, "/student/grades");
  check("student's grades page source has no override reason", !gPage.includes(`REASON${run}`) && !gPage.includes(secret));
  if (fbFile) check("student can't download the unreleased feedback file", (await s2.request.get(`${BASE}/files/${fbFile}`, { maxRedirects: 0 })).status() === 404);
  const notes = await notifications(s2);
  check("notifications JSON has no unreleased grade or feedback", !/17 \/ 20/.test(notes) && !notes.includes(secret) && !/Lab 4[^"]*graded/.test(notes));
  check("no notification tells the student about an unreleased item's feedback file", !/feedback file added","body":"Lab 4/i.test(notes), notes.match(/[^{]*feedback file added[^}]*/i)?.[0] ?? "");
  const acct = await html(s2, "/student/account");
  check("student's account page doesn't reveal that an unreleased grade was overridden (nor the staff member's IP)", !/grade_overridden|grade overridden/i.test(acct), (await s2.locator("main").filter({ visible: true }).first().innerText()).split("Recent activity")[1]?.slice(0, 200).replace(/\n/g, " | ") ?? "");
  const s3Page = await html(s3, `/student/courses/${cs201}`);
  check("seed override: the student sees '(adjusted by your instructor)' but not the reason or calculated value", /adjusted by your instructor/.test(s3Page) && !/worded ambiguously/.test(s3Page) && !/\\?"calculated\\?"/.test(s3Page));
  // Quiz 1 un-released: no score, no key, no per-question correctness.
  set201 = await setupPage(meera, cs201);
  const q1Item = set201.items.find((i) => i.value === quiz1);
  r = await callFormAction(meera, "saveGradeItems", [["courseId", cs201], ["item", quiz1], [`category:${quiz1.split(":")[1]}`, q1Item.category]]);
  check("instructor un-releases Quiz 1", Boolean(successOf(r)), errorOf(r) ?? "");
  const qPage = await html(s3, `/student/quizzes/${quiz1.split(":")[1]}`);
  check("unreleased quiz: no score, answer key or per-question correctness in the student's payload", !/\\?"score\\?":\d/.test(qPage) && !/\\?"correct\\?":(true|false)/.test(qPage) && !/\\?"correctIndex\\?":\d/.test(qPage), qPage.match(/.{40}\\?"score\\?":\d.{20}/)?.[0] ?? "");
  const s3Course = await html(s3, `/student/courses/${cs201}`);
  check("unreleased quiz: the seed override value (5) is not in the student's course payload", !/\\?"earned\\?":5\b/.test(s3Course));
  r = await callFormAction(meera, "saveGradeItems", [["courseId", cs201], ["item", quiz1], [`category:${quiz1.split(":")[1]}`, q1Item.category], [`released:${quiz1.split(":")[1]}`, "on"]]);
  check("re-releasing Quiz 1 notifies students", /notified/.test(successOf(r) ?? ""), successOf(r) ?? errorOf(r) ?? "");
  check("students get a 'grades released' notification", /grades released/.test(await notifications(s3)));

  /* ------------------------------ input edges ------------------------------ */
  const io = (fields) => callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1007")], ["item", lab2], ...fields]);
  for (const [label, points, reason] of [
    ["negative points", "-1", "valid reason"],
    ["points above the maximum", "1000", "valid reason"],
    ["NaN points", "NaN", "valid reason"],
    ["Infinity points", "Infinity", "valid reason"],
    ["huge exponent", "1e400", "valid reason"],
    ["empty points", "", "valid reason"],
    ["blank reason", "5", "     "],
    ["2-char reason", "5", "ab"],
    ["1001-char reason", "5", "x".repeat(1001)],
  ]) {
    r = await io([["points", points], ["reason", reason]]);
    check(`setItemOverride refuses ${label}`, !successOf(r) && r.status > 0 && r.status < 500 && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  }
  for (const [label, fields] of [
    ["an item of another course", [["studentId", st("24CS1007")], ["item", maItem]]],
    ["a malformed item", [["studentId", st("24CS1007")], ["item", "assignment:../../x"]]],
    ["a quiz id passed as an assignment", [["studentId", st("24CS1007")], ["item", `assignment:${quiz1.split(":")[1]}`]]],
    ["a student who isn't enrolled", [["studentId", "00000000-0000-4000-8000-000000000000"], ["item", lab2]]],
  ]) {
    r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ...fields, ["points", "1"], ["reason", "valid reason"]]);
    check(`setItemOverride refuses ${label}`, !successOf(r) && r.status > 0 && r.status < 500, `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  }
  const uni = `परीक्षा पुनर्मूल्यांकन 🎓 <b>x</b> ${run}`;
  r = await io([["points", "7.005"], ["reason", uni]]);
  o201 = await overridesPage(meera, cs201);
  check("unicode/HTML reason is stored verbatim and shown as text (points rounded to 2 decimals)", Boolean(successOf(r)) && o201.historyCard.includes(uni) && o201.active.some((a) => a.text.includes(uni) && /7\.01/.test(a.text)), errorOf(r) ?? "");
  const co = (fields) => callFormAction(meera, "setCourseOverride", [["courseId", cs201], ["studentId", st("24CS1007")], ...fields]);
  for (const [label, fields] of [
    ["neither percent nor letter", [["percent", ""], ["letter", ""], ["reason", "valid reason"]]],
    ["percent above 100", [["percent", "100.01"], ["reason", "valid reason"]]],
    ["negative percent", [["percent", "-0.5"], ["reason", "valid reason"]]],
    ["a letter not in the scale", [["letter", "Z"], ["reason", "valid reason"]]],
    ["a letter in the wrong case", [["letter", "a+"], ["reason", "valid reason"]]],
    ["text percent", [["percent", "ninety"], ["reason", "valid reason"]]],
  ]) {
    r = await co(fields);
    check(`setCourseOverride refuses ${label}`, !successOf(r) && r.status > 0 && r.status < 500 && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  }
  r = await callFormAction(meera, "removeOverride", [["overrideId", courseOv], ["reason", "  "]]);
  check("removeOverride needs a reason", !successOf(r) && Boolean(errorOf(r)));
  r = await callFormAction(meera, "removeOverride", [["overrideId", courseOv], ["reason", `Removed ${run}`]]);
  const r2 = await callFormAction(meera, "removeOverride", [["overrideId", courseOv], ["reason", `Removed again ${run}`]]);
  o201 = await overridesPage(meera, cs201);
  check("removeOverride works once; a second removal is refused and writes no history", Boolean(successOf(r)) && /already removed/.test(errorOf(r2) ?? "") && o201.historyCard.includes(`Removed ${run}`) && !o201.historyCard.includes(`Removed again ${run}`));
  r = await callFormAction(meera, "removeOverride", [["overrideId", "not-a-uuid"], ["reason", "valid reason"]]);
  check("removeOverride refuses a malformed id without a server error", !successOf(r) && r.status < 500, `${r.status}`);

  // Scale edges (CS204, points mode).
  const scale = (bands) => callAction(meera, "saveGradeScale", [{ courseId: cs204, bands }]);
  const B = (letter, min, points = 1, label = "") => ({ letter, label, min, points });
  for (const [label, bands] of [
    ["no bands", []],
    ["21 bands", Array.from({ length: 21 }, (_, i) => B(`L${i}`, 100 - i * 5 < 0 ? 0 : 100 - i * 5))],
    ["ascending minimums", [B("F", 0), B("A", 50)]],
    ["equal minimums", [B("A", 50), B("B", 50), B("F", 0)]],
    ["no band starting at 0", [B("A", 50), B("F", 10)]],
    ["duplicate letters (case-insensitive)", [B("A", 50), B("a", 0)]],
    ["a fractional minimum", [B("A", 50.5), B("F", 0)]],
    ["a minimum above 100", [B("A", 101), B("F", 0)]],
    ["negative grade points", [B("A", 50, -1), B("F", 0)]],
    ["grade points above 100", [B("A", 50, 101), B("F", 0)]],
    ["a 9-character letter", [B("ABCDEFGHI", 50), B("F", 0)]],
    ["a blank letter", [B("   ", 50), B("F", 0)]],
    ["a 41-character label", [B("A", 50, 1, "x".repeat(41)), B("F", 0)]],
    ["a non-numeric minimum", [B("A", "fifty"), B("F", 0)]],
  ]) {
    r = await scale(bands);
    check(`saveGradeScale refuses ${label}`, !successOf(r) && r.status > 0 && r.status < 500 && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  }
  r = await scale([B("Ä+", 75, 9.5, "Sehr gut ✓"), B("P", 33, 4), B("F", 0, 0)]);
  const set204 = await setupPage(meera, cs204);
  check("saveGradeScale accepts a unicode 3-band custom scale", Boolean(successOf(r)) && set204.h.includes("Ä+") && set204.h.includes("Sehr gut ✓"), errorOf(r) ?? "");
  const o204 = await overridesPage(meera, cs204);
  r = await callFormAction(meera, "setCourseOverride", [["courseId", cs204], ["studentId", o204.students[0][0]], ["letter", "Ä+"], ["reason", `Letter target ${run}`]]);
  check("course override can use a custom unicode letter", Boolean(successOf(r)), errorOf(r) ?? "");
  r = await scale([B("A", 75, 9), B("F", 0, 0)]);
  check("saveGradeScale refuses to drop a letter used by a course-total override", !successOf(r) && /used by a course-total override/.test(errorOf(r) ?? ""), errorOf(r) ?? "");

  // Setup edges (CS204).
  const setup = (method, categories, course = cs204) => callAction(meera, "saveGradebookSetup", [{ courseId: course, method, categories }]);
  for (const [label, method, cats] of [
    ["weights totalling 99.99", "weighted", [{ name: "A", weight: 33.33 }, { name: "B", weight: 33.33 }, { name: "C", weight: 33.33 }]],
    ["weights totalling 100.01", "weighted", [{ name: "A", weight: 50.01 }, { name: "B", weight: 50 }]],
    ["no categories in weighted mode", "weighted", []],
    ["duplicate names (case/space-insensitive)", "points", [{ name: "Labs", weight: 0 }, { name: " labs ", weight: 0 }]],
    ["a 61-character name", "points", [{ name: "n".repeat(61), weight: 0 }]],
    ["a blank name", "points", [{ name: "   ", weight: 0 }]],
    ["a negative weight", "points", [{ name: "A", weight: -1 }]],
    ["a weight above 100", "points", [{ name: "A", weight: 101 }]],
    ["21 categories", "points", Array.from({ length: 21 }, (_, i) => ({ name: `C${i}`, weight: 0 }))],
    ["an unknown method", "letters", [{ name: "A", weight: 100 }]],
    ["a category id of ANOTHER course", "points", [{ id: set201.items[0].category, name: "Stolen", weight: 0 }]],
  ]) {
    r = await setup(method, cats);
    check(`saveGradebookSetup refuses ${label}`, !successOf(r) && r.status > 0 && r.status < 500 && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  }
  check("refused CS201 category id wasn't moved/renamed", (await setupPage(meera, cs201)).text.includes("Labs (sample)") && !(await setupPage(meera, cs204)).text.includes("Stolen"));
  r = await setup("weighted", [{ name: `Only ${run}`, weight: 100 }]);
  const s204b = await setupPage(meera, cs204);
  check("switching to weighted with uncategorised items is refused and rolled back (no category created)", !successOf(r) && /category/.test(errorOf(r) ?? "") && !s204b.text.includes(`Only ${run}`), errorOf(r) ?? "");
  r = await callFormAction(meera, "saveGradeItems", [["courseId", "not-a-uuid"], ["item", lab2]]);
  check("saveGradeItems with a malformed course id fails cleanly (no 500)", !successOf(r) && r.status > 0 && r.status < 500, `${r.status}`);
  r = await callFormAction(meera, "saveGradeItems", [["courseId", cs201], ["item", lab2], [`category:${lab2.split(":")[1]}`, setMaBefore.items[0]?.options.find(([v]) => v)?.[0] ?? "00000000-0000-4000-8000-000000000000"]]);
  check("saveGradeItems refuses a category that isn't this course's", !successOf(r) && r.status < 500);
  r = await callFormAction(meera, "saveGradeItems", [["courseId", cs201], ["item", maItem], [`category:${maItem.split(":")[1]}`, ""]]);
  const setMaAfter = await setupPage(rahul, ma202);
  check("saveGradeItems ignores another course's item (MA202 item unchanged)", setMaAfter.items.every((i, k) => i.released === setMaBefore.items[k]?.released && i.category === setMaBefore.items[k]?.category));

  /* ------------------------------ concurrency ------------------------------ */
  const before = (await overridesPage(meera, cs201)).historyRows.length;
  const values = ["1", "2", "3", "4", "5"];
  const par = await Promise.all(values.map((p) => callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1008")], ["item", lab2], ["points", p], ["reason", `Parallel ${p} ${run}`]])));
  o201 = await overridesPage(meera, cs201);
  const finalRow = o201.active.filter((a) => /24CS1008/.test(a.text) && /Lab 2/.test(a.text));
  check("5 parallel overrides of one target: all succeed, ONE active row, 5 history rows", par.every((x) => successOf(x)) && finalRow.length === 1 && o201.historyRows.length - before === 5, `${par.map((x) => x.status).join(",")} active=${finalRow.length} +hist=${o201.historyRows.length - before}`);
  // Double submit of the setup form adding the same NEW category.
  const dbl = await Promise.all([0, 1, 2].map(() => setup("points", [{ name: `Twice ${run}`, weight: 0 }])));
  const s204c = await setupPage(meera, cs204);
  check("double-submitted setup: no server error (each request gets a success or a message)", dbl.every((x) => x.status > 0 && x.status < 500 && (successOf(x) || errorOf(x))), dbl.map((x) => `${x.status}:${successOf(x) ?? errorOf(x) ?? x.text.slice(0, 60)}`).join(" | "));
  check("double-submitted setup creates the category once", s204c.items[0]?.options.filter(([, n]) => n === `Twice ${run}`).length === 1);
  // Race: items created while the course switches to weighted must never end up uncategorised.
  const catId = s204c.items[0]?.options.find(([, n]) => n === `Twice ${run}`)?.[0];
  const all = s204c.items.flatMap((i) => [["item", i.value], [`category:${i.id}`, catId], ...(i.released ? [[`released:${i.id}`, "on"]] : [])]);
  r = await callFormAction(meera, "saveGradeItems", [["courseId", cs204], ...all]);
  check("setup: every CS204 item put in one category", Boolean(successOf(r)), errorOf(r) ?? "");
  const due = new Date(Date.now() + 5 * 86_400_000).toISOString();
  const race = await Promise.all([
    ...Array.from({ length: 6 }, (_, i) => callAction(meera, "createAssignment", [{ courseId: cs204, sectionId: "", title: `Race ${i} ${run}`, instructions: "x", dueAt: due, maxPoints: 10, lateDays: 0, maxFiles: 1 }])),
    setup("weighted", [{ id: catId, name: `Twice ${run}`, weight: 100 }]),
    ...Array.from({ length: 6 }, (_, i) => callAction(meera, "createAssignment", [{ courseId: cs204, sectionId: "", title: `Race ${i + 6} ${run}`, instructions: "x", dueAt: due, maxPoints: 10, lateDays: 0, maxFiles: 1 }])),
  ]);
  const s204d = await setupPage(meera, cs204);
  const isWeighted = /Weighted percent/.test((await csv(meera, cs204)).text);
  const uncategorised = s204d.items.filter((i) => !i.category).map((i) => i.title);
  check("race: a weighted course never holds an uncategorised item", !isWeighted || uncategorised.length === 0, `weighted=${isWeighted} uncategorised=${JSON.stringify(uncategorised)} setup=${successOf(race[6]) ?? errorOf(race[6])}`);

  /* -------------- LAST: a quiz override (can wedge a PGlite server) -------------- */
  const t0 = Date.now();
  r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1009")], ["item", quiz1], ["points", "1"], ["reason", `Quiz override ${run}`]], "/instructor", 20_000);
  check("an item override on a QUIZ completes (within 20 s)", Boolean(successOf(r)), `${r.status} after ${Date.now() - t0} ms: ${errorOf(r) ?? r.text.slice(0, 80)}`);
  const alive = await (await browser.newContext()).newPage();
  let up = false;
  try {
    await alive.goto(`${BASE}/login`);
    await alive.getByLabel("Email or student ID").fill("24CS1011");
    await alive.getByLabel("Password", { exact: true }).fill(PW);
    await alive.getByRole("button", { name: "Sign in" }).click();
    await alive.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
    up = true;
  } catch {}
  check("the app still serves sign-ins after a quiz override", up);

  /* ---------------- round 2: attacks on the round 1 fixes (quiz overrides etc.) ---------------- */
  o201 = await overridesPage(meera, cs201);
  const quiz3 = itemValue(o201, "Quiz 3"); // random-question quiz: possible = picks x points
  const quiz4 = itemValue(o201, "Quiz 4"); // opens later: nobody has attempted it
  // The item regex accepts any 36 characters of [0-9a-f-]; ids that aren't UUIDs must be refused, not crash.
  for (const bad of [`assignment:${"-".repeat(36)}`, `quiz:${"f".repeat(36)}`]) {
    r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1010")], ["item", bad], ["points", "1"], ["reason", "valid reason"]]);
    check(`setItemOverride refuses the non-UUID item "${bad.slice(0, 14)}..." with a message (no server error)`, !successOf(r) && r.status > 0 && r.status < 500 && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 120).replace(/\n/g, " ")}`);
  }
  r = await io([["points", "   "], ["reason", "valid reason"]]);
  check("setItemOverride refuses whitespace-only points", !successOf(r) && /Enter the points/.test(errorOf(r) ?? ""), `${r.status} ${errorOf(r) ?? ""}`);
  r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1010")], ["item", quiz3], ["points", "5.01"], ["reason", "valid reason"]]);
  check("random-question quiz: an override above its possible points (5) is refused", !successOf(r) && /At most 5 points/.test(errorOf(r) ?? ""), `${r.status} ${errorOf(r) ?? ""}`);
  r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1010")], ["item", quiz3], ["points", "5"], ["reason", `Quiz 3 full ${run}`]]);
  check("random-question quiz: an override equal to its possible points is saved", Boolean(successOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  // Parallel quiz overrides (the deadlock class of T2-gradebook-1 under load).
  const hBefore = (await overridesPage(meera, cs201)).historyRows.length;
  const tq = Date.now();
  const parQ = await Promise.all(["0.5", "1", "1.5", "2", "0"].map((p) => callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1010")], ["item", quiz4], ["points", p], ["reason", `ParQ ${p} ${run}`]], "/instructor", 30_000)));
  o201 = await overridesPage(meera, cs201);
  const q4Rows = o201.active.filter((a) => /24CS1010/.test(a.text) && /Quiz 4/.test(a.text));
  check("5 parallel QUIZ overrides of one target all come back: one active row, 5 history rows", parQ.every((x) => successOf(x)) && q4Rows.length === 1 && o201.historyRows.length - hBefore === 5, `${parQ.map((x) => x.status).join(",")} in ${Date.now() - tq} ms, active=${q4Rows.length} +hist=${o201.historyRows.length - hBefore}`);
  // Removing that override and deleting the never-attempted quiz: the refusal (if any) must be true.
  r = await callFormAction(meera, "removeOverride", [["overrideId", q4Rows[0]?.id ?? ""], ["reason", `Mistake ${run}`]]);
  check("setup: the Quiz 4 override is removed", Boolean(successOf(r)), errorOf(r) ?? "");
  r = await callAction(meera, "deleteActivity", [cs201, "quiz", quiz4.split(":")[1]]);
  const delMsg = errorOf(r) ?? "";
  check(
    "deleting a quiz nobody attempted, whose only override was removed, is not refused with a false 'students have work' message",
    r.status > 0 && r.status < 500 && !/Students have work/i.test(delMsg),
    `${r.status} ${delMsg || "deleted"}`,
  );

  /* ---------------- round 3: attacks on the round 2 fixes ---------------- */
  // An unhandled server exception comes back as an RSC error row with a numeric digest.
  const crashed = (x) => /:E\{"digest":"\d+"/.test(x.text);
  // Item ids are parsed as real UUIDs: near-misses are refused with a message, never a crash;
  // an upper-case UUID of a real item is the same item (no second override row).
  const lab2Id = lab2.split(":")[1];
  for (const bad of [`assignment:${lab2Id}\n`, `assignment: ${lab2Id}`, `assignment:${lab2Id}:x`, `assignment:{${lab2Id}}`, `Assignment:${lab2Id}`, `assignment:${"a".repeat(50_000)}`]) {
    r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1011")], ["item", bad], ["points", "1"], ["reason", "valid reason"]]);
    check(`setItemOverride refuses the near-UUID item ${JSON.stringify(bad.slice(0, 20))}... with a message`, !successOf(r) && !crashed(r) && /Choose an assignment or quiz/.test(errorOf(r) ?? ""), `${r.status} ${errorOf(r) ?? r.text.slice(0, 80)}`);
  }
  r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1011")], ["item", "assignment:00000000-0000-0000-0000-000000000000"], ["points", "1"], ["reason", "valid reason"]]);
  check("setItemOverride with the nil UUID is refused as not in this course (no crash)", !successOf(r) && !crashed(r) && /isn't in this course/.test(errorOf(r) ?? ""), `${r.status} ${errorOf(r) ?? ""}`);
  r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1011")], ["item", `assignment:${lab2Id}`], ["points", "2"], ["reason", `Lower ${run}`]]);
  const r2u = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1011")], ["item", `assignment:${lab2Id.toUpperCase()}`], ["points", "3"], ["reason", `Upper ${run}`]]);
  o201 = await overridesPage(meera, cs201);
  const lab2s11 = o201.active.filter((a) => /24CS1011/.test(a.text) && /Lab 2/.test(a.text));
  check("an upper-case UUID of Lab 2 updates the same override row (one active row, value 3)", Boolean(successOf(r) && successOf(r2u)) && lab2s11.length === 1 && /\D3\s*Calculated/.test(lab2s11[0]?.text ?? ""), JSON.stringify(lab2s11.map((a) => a.text.slice(0, 90))));
  // deleteActivity on an ASSIGNMENT nobody submitted: an override (active or removed) is named in the refusal.
  const lab2Cat = (await setupPage(meera, cs201)).items.find((i) => i.value === lab2)?.category ?? "";
  r = await callAction(meera, "createAssignment", [{ courseId: cs201, title: `R3 probe ${run}`, instructions: "Probe", dueAt: due, maxPoints: 10, lateDays: 0, maxFiles: 1, gradeCategoryId: lab2Cat }]);
  const probeId = r.location.match(/assignments\/([0-9a-f-]{36})/)?.[1];
  check("setup: a fresh CS201 assignment is created", Boolean(probeId), `${r.status} ${r.location} ${errorOf(r) ?? ""}`);
  if (probeId) {
    r = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", st("24CS1011")], ["item", `assignment:${probeId}`], ["points", "7"], ["reason", `R3 ${run}`]]);
    o201 = await overridesPage(meera, cs201);
    const probeRow = o201.active.find((a) => a.text.includes(`R3 probe ${run}`));
    check("the override of an unsubmitted assignment shows its calculated value as none (– / 10)", Boolean(successOf(r)) && /Calculated:\s*–\s*\/\s*10/.test(probeRow?.text ?? ""), probeRow?.text?.slice(0, 120) ?? "no row");
    r = await callAction(meera, "deleteActivity", [cs201, "assignment", probeId]);
    check("deleting an unsubmitted assignment with an ACTIVE override is refused and names the override", /gradebook override was recorded for this assignment \(1 student\)/.test(errorOf(r) ?? ""), `${r.status} ${errorOf(r) ?? ""}`);
    r = await callFormAction(meera, "removeOverride", [["overrideId", probeRow?.id ?? ""], ["reason", `R3 remove ${run}`]]);
    const del = await callAction(meera, "deleteActivity", [cs201, "assignment", probeId]);
    check("after removing it, the refusal still names the override (not 'students have work')", Boolean(successOf(r)) && /gradebook override was recorded/.test(errorOf(del) ?? "") && !/Students have work/i.test(errorOf(del) ?? ""), `${del.status} ${errorOf(del) ?? ""}`);
  }
  // deleteActivity with a crafted kind or id: a clean refusal, never an unhandled server error.
  for (const [kind, id, label] of [
    ["toString", lab2Id, "kind 'toString'"],
    ["__proto__", lab2Id, "kind '__proto__'"],
    ["constructor", lab2Id, "kind 'constructor'"],
    ["quiz", "not-a-uuid", "a malformed id"],
  ]) {
    r = await callAction(meera, "deleteActivity", [cs201, kind, id]);
    check(`deleteActivity with ${label} is refused cleanly (no server error)`, r.status > 0 && r.status < 500 && !crashed(r) && Boolean(errorOf(r)), `${r.status} ${errorOf(r) ?? r.text.slice(0, 120).replace(/\n/g, " ")}`);
  }
  o201 = await overridesPage(meera, cs201);
  check("crafted deleteActivity calls deleted nothing (Lab 2 still listed)", Boolean(itemValue(o201, "Lab 2")));

  const taAcct = await html(ta, "/instructor/account");
  check("the TA's own Recent activity still lists their sign-ins (audit filter regression)", /Signed in/.test((await ta.locator("main").filter({ visible: true }).first().innerText()).split("Recent activity")[1] ?? "") && !/grade_overridden/.test(taAcct));
} catch (err) {
  check("suite ran without an unexpected error", false, String(err?.stack ?? err));
} finally {
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
