/**
 * Phase 3 (4.6, SPEC-3): gradebook categories, weights, grade scale as data, overrides with
 * history, and grade release. Acceptance checks from the student's, the instructor's, the
 * TA's, another course's instructor's and an administrator's point of view. Permission
 * boundaries are replayed as crafted Server Action calls (ids from the build manifest) and
 * judged by their EFFECT (what the pages and the CSV show afterwards).
 *
 * Needs a FRESH seeded database (it checks CS201's seeded sample categories, the overridden
 * grade and the unreleased Lab 4) and a server started from the same build:
 *   rm -rf .pglite && npm run db:migrate && npm run db:seed && npm run build
 *   EDUWAVE_ENV=local npm start -- -p 3100   →   npm run test:gradebook
 */
import { readFileSync } from "node:fs";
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
async function callAction(page, name, args, path = "/instructor") {
  const res = await page.request.post(`${BASE}${path}`, {
    headers: { "Next-Action": actionId(name), "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: BASE },
    data: JSON.stringify(args),
    maxRedirects: 0,
  });
  return { status: res.status(), text: await res.text() };
}
/** A form action (prevState, FormData): React sends the fields as "_1_<name>" referenced by "$K1". */
async function callFormAction(page, name, fields, path = "/instructor") {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(`_1_${k}`, v);
  fd.append("0", JSON.stringify([null, "$K1"]));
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
const hrefOf = (page, prefix, text) => page.locator(`a[href^="${prefix}"]`).filter({ hasText: text }).first().getAttribute("href");
/** Visible text of a fully streamed page. */
async function textOf(page, path) {
  if (path) await page.goto(`${BASE}${path}`);
  await page.waitForLoadState("networkidle");
  return page.locator("main").innerText();
}
/** The raw HTML (including the RSC payload) a signed-in user is sent for a path. */
async function rawOf(page, path) {
  return (await page.request.get(`${BASE}${path}`)).text();
}
/** The 10-point scale every course starts with (the pre-4.6 GRADE_SCALE). */
const DEFAULT = [["O", 90, 10], ["A+", 80, 9], ["A", 70, 8], ["B+", 60, 7], ["B", 50, 6], ["C", 45, 5], ["P", 40, 4], ["F", 0, 0]];
const letterOf = (pct, scale = DEFAULT) => (pct == null ? "" : scale.find(([, min]) => Math.round(pct) >= min)?.[0] ?? "");
const near = (a, b, eps = 0.51) => a != null && b != null && Math.abs(a - b) <= eps;

/** The staff gradebook table as { headers: [...], rows: { "24CS1001": [cells...] } } (visible table only). */
async function readBook(page) {
  const table = page.locator("table").filter({ visible: true }).filter({ hasText: "Student" }).first();
  await table.waitFor();
  const headers = await table.locator("thead th").allInnerTexts();
  const rows = {};
  for (const tr of await table.locator("tbody tr").all()) {
    const cells = (await tr.locator("td").allInnerTexts()).map((c) => c.replace(/\s+/g, " ").trim());
    const sid = cells[0].match(/24CS\d{4}/)?.[0];
    if (sid) rows[sid] = cells;
  }
  return { headers, rows };
}
async function openGradebookTab(page, courseId) {
  await page.goto(`${BASE}/instructor/courses/${courseId}`);
  await page.getByRole("tab", { name: /Gradebook/ }).click();
  await page.locator("table").filter({ visible: true }).filter({ hasText: "Student" }).first().waitFor();
}
/** Parses a CSV line-wise (the export quotes every field). */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0]);
}
async function csvOf(page, courseId) {
  const res = await page.request.get(`${BASE}/instructor/courses/${courseId}/gradebook/export`);
  const rows = parseCsv(await res.text());
  const head = rows[0];
  const by = Object.fromEntries(rows.slice(1).map((r) => [r[0], Object.fromEntries(head.map((h, i) => [h, r[i]]))]));
  return { status: res.status(), head, rows: rows.slice(1), by };
}
/** Saves the setup "Total and categories" form with the given method and [name, weight] rows. */
async function saveSetup(page, courseId, method, cats) {
  await page.goto(`${BASE}/instructor/courses/${courseId}/gradebook/setup`);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save total and categories" }) }).filter({ visible: true });
  await form.getByRole("button", { name: "Save total and categories" }).waitFor();
  // Existing categories are edited in place (so their ids, and the items in them, are kept).
  while ((await form.getByLabel(/^Category \d+ name/).count()) > cats.length) await form.getByRole("button", { name: /^Remove category/ }).last().click();
  while ((await form.getByLabel(/^Category \d+ name/).count()) < cats.length) await form.getByRole("button", { name: "Add category" }).click();
  for (let i = 0; i < cats.length; i++) {
    await form.getByLabel(`Category ${i + 1} name`).fill(cats[i][0]);
    await form.getByLabel("Weight (%)").nth(i).fill(String(cats[i][1]));
  }
  await form.getByRole("radio", { name: method === "weighted" ? /Weighted categories/ : /Sum of points/ }).check();
  await form.getByRole("button", { name: "Save total and categories" }).click();
  return form;
}
/** The setup page's editable state (method, categories, scale, per-item category and release), as a string. */
async function setupState(page, courseId) {
  await page.goto(`${BASE}/instructor/courses/${courseId}/gradebook/setup`);
  const items = page.getByLabel(/^Category for /).filter({ visible: true });
  await items.first().waitFor();
  const method = (await page.getByRole("radio", { name: /Weighted categories/ }).filter({ visible: true }).isChecked()) ? "weighted" : "points";
  const vals = async (loc) => (await loc.evaluateAll((els) => els.map((e) => e.value))).join(",");
  const catNames = await vals(page.getByLabel(/^Category \d+ name/).filter({ visible: true }));
  const bandLetters = await vals(page.getByLabel(/^Letter of band/).filter({ visible: true }));
  const bandMins = await vals(page.getByLabel(/^From (%) for band/).filter({ visible: true }));
  const itemCats = await vals(items);
  const released = (await page.getByRole("checkbox", { name: /^Released for/ }).filter({ visible: true }).evaluateAll((els) => els.map((e) => (e.checked ? "1" : "0")))).join("");
  return JSON.stringify({ method, catNames, bandLetters, bandMins, itemCats, released });
}
/** [text, value] of a select's options, once they are rendered. */
async function optionPairs(select) {
  await select.locator("option").first().waitFor({ state: "attached" });
  return select.locator("option").evaluateAll((os) => os.map((o) => [o.textContent, o.value]));
}
async function result(loc) {
  // A toast (success) or the inline message (error); returns the text that appears first.
  const el = loc.page().locator('[role="status"], [role="alert"], [data-sonner-toast]').filter({ visible: true }).filter({ hasText: /\S/ });
  await el.first().waitFor({ timeout: 10000 }).catch(() => {});
  return (await el.allInnerTexts()).join(" | ");
}

let page;
try {
  const meera = await signIn("meera.iyer@eduwave.edu"); // CS201 + CS204 instructor
  const ta = await signIn("karan.mehra@eduwave.edu"); // CS201 teaching assistant
  const rahul = await signIn("rahul.verma@eduwave.edu"); // MA202 only
  const admin = await signIn("admin@eduwave.edu");
  const ananya = await signIn("24CS1001");
  const diya = await signIn("24CS1003"); // seeded override on Quiz 1; submitted Lab 4
  const kabir = await signIn("24CS1004");
  const aisha = await signIn("24CS1009");
  const anon = await (await browser.newContext()).newPage();
  page = meera;

  await meera.goto(`${BASE}/instructor/courses`);
  const cs201Url = await hrefOf(meera, "/instructor/courses/", "Data Structures");
  const cs204Url = await hrefOf(meera, "/instructor/courses/", "Database");
  const cs201 = cs201Url.split("/").pop();
  const cs204 = cs204Url.split("/").pop();
  await meera.goto(BASE + cs201Url);
  const lab2 = (await hrefOf(meera, "/instructor/assignments/", /Lab 2:/)).split("/").pop();
  const lab4 = (await hrefOf(meera, "/instructor/assignments/", /Lab 4:/)).split("/").pop();
  const quiz1 = (await hrefOf(meera, "/instructor/quizzes/", "Quiz 1")).split("/").pop();
  await meera.goto(BASE + cs204Url);
  const ws3 = (await hrefOf(meera, "/instructor/assignments/", /SQL worksheet 3/)).split("/").pop();

  /* ====================== criterion 9: the CS201 seed (sample data) ====================== */
  await openGradebookTab(meera, cs201);
  let book = await readBook(meera);
  const head = book.headers.map((h) => h.replace(/\s+/g, " ").trim());
  check(
    "seed: CS201 shows its sample categories with their weights",
    head.some((h) => /^Labs \(sample\) 60%$/.test(h)) && head.some((h) => /^Quizzes \(sample\) 40%$/.test(h)),
    head.join(" | "),
  );
  check("seed: the course total is labelled as a weighted total", head.some((h) => /^weighted total$/i.test(h)) && head.some((h) => /^grade$/i.test(h)));
  check("seed: every item shows its category (3 labs, 3 quizzes)", head.filter((h) => /\/\d+ Labs \(sample\)/.test(h)).length === 3 && head.filter((h) => /\/\d+ Quizzes \(sample\)/.test(h)).length === 3, head.join(" | "));
  check(
    "seed: exactly one item is unreleased and it is marked for staff (Lab 4)",
    (await meera.locator("thead th").filter({ visible: true }).filter({ hasText: "Not released" }).count()) === 1 &&
      (await meera.locator("thead th").filter({ visible: true }).filter({ hasText: "Not released" }).first().innerText()).includes("Lab 4"),
  );
  const overrideMarks = meera.locator("tbody span").filter({ visible: true }).filter({ hasText: /^override$/ });
  check("seed: exactly one overridden value is marked in the gradebook (Diya, Quiz 1)", (await overrideMarks.count()) === 1 && /24CS1003/.test(await overrideMarks.first().locator("xpath=ancestor::tr").innerText()));
  const diyaMarkTitle = (await overrideMarks.first().getAttribute("title")) ?? "";
  check("seed: the override marker names the calculated value", /^Calculated value: /.test(diyaMarkTitle));

  // The weighted total, recomputed from what the table shows: Σ(weight × category %) re-normalised.
  const itemCols = head.map((h, i) => ({ h, i })).filter(({ h }) => /\/\d+/.test(h));
  const cat = (h) => (/Lab/.test(h) ? "L" : "Q");
  const poss = (h) => Number(h.match(/\/(\d+)/)[1]);
    let wrong = [];
  for (const [sid, cells] of Object.entries(book.rows)) {
    const sums = { L: [0, 0], Q: [0, 0] };
    for (const { h, i } of itemCols) {
      const v = cells[i];
      if (/override/.test(v) || /^\d+(\.\d+)?$/.test(v) || /missing/.test(v)) {
        const n = parseFloat(v);
        // Diya's overridden cell counts with the overridden value (the number before "override").
        sums[cat(h)][0] += Number.isNaN(n) ? 0 : n;
        sums[cat(h)][1] += poss(h);
      }
    }
    const parts = [["L", 60], ["Q", 40]].filter(([k]) => sums[k][1] > 0);
    const w = parts.reduce((s, [, x]) => s + x, 0);
    const pct = w ? parts.reduce((s, [k, x]) => s + (x * (sums[k][0] / sums[k][1]) * 100) / w, 0) : null;
    const shown = parseFloat(cells[cells.length - 2]);
    const letter = cells[cells.length - 1].replace(/override/, "").trim();
    if (!near(shown, pct) || letter !== letterOf(pct)) wrong.push(`${sid}: shows ${cells[cells.length - 2]} ${letter}, expected ${pct?.toFixed(1)} ${letterOf(pct)}`);
  }
  check("weighted total and letter of all 12 students equal an independent calculation (spec 2)", Object.keys(book.rows).length === 12 && wrong.length === 0, wrong.join("; "));
  check(
    "Ananya: 90% labs, 90% quizzes → 90% 'O'; Diya (override 5 on Quiz 1): 85% 'A+'",
    /90%\D+90%\D+90% O$/.test(book.rows["24CS1001"].slice(-4).join(" ")) && /85% A\+/.test(book.rows["24CS1003"].slice(-2).join(" ")),
    book.rows["24CS1001"].slice(-4).join(" ") + " / " + book.rows["24CS1003"].slice(-2).join(" "),
  );

  // CSV (criterion 6).
  let csv = await csvOf(meera, cs201);
  check(
    "CSV: item headers name the category, unreleased items are marked, category columns, weighted percent, grade, overridden",
    csv.status === 200 &&
      csv.head.some((h) => /^Lab 4: Binary search trees \(\/20\) \[Labs \(sample\)\] \[not released\]$/.test(h)) &&
      csv.head.includes("Labs (sample) % (weight 60%)") && csv.head.includes("Quizzes (sample) % (weight 40%)") &&
      csv.head.includes("Weighted percent") && csv.head.at(-2) === "Grade" && csv.head.at(-1) === "Overridden",
    csv.head.join(" | "),
  );
  const dRow = csv.by["24CS1003"];
  check(
    "CSV: the overridden value counts, is listed in 'Overridden', and the letter follows the scale",
    dRow?.["Overridden"] === "Quiz 1: Complexity analysis" && dRow?.["Quiz 1: Complexity analysis (/5) [Quizzes (sample)]"] === "5" && dRow?.["Grade"] === "A+" && dRow?.["Weighted percent"] === "85" && dRow?.["Labs (sample) % (weight 60%)"] === "75",
    JSON.stringify(dRow),
  );
  check("CSV: other students have an empty 'Overridden' column", csv.rows.filter((r) => r[0] !== "24CS1003").every((r) => r.at(-1) === ""));
  check("CSV: the history (reasons) is not exported", !JSON.stringify(csv.rows).includes("Sample data"));
  const studentCsv = await diya.request.get(`${BASE}/instructor/courses/${cs201}/gradebook/export`);
  const anonCsv = await anon.request.get(`${BASE}/instructor/courses/${cs201}/gradebook/export`, { maxRedirects: 0 });
  const rahulCsv = await rahul.request.get(`${BASE}/instructor/courses/${cs201}/gradebook/export`);
  const taCsv = await ta.request.get(`${BASE}/instructor/courses/${cs201}/gradebook/export`);
  check(
    "CSV: a student, a signed-out visitor and another course's instructor get no CSV; the TA (grade.view) does",
    ![studentCsv, anonCsv, rahulCsv].some((r) => (r.headers()["content-type"] ?? "").includes("csv") && r.status() === 200) && taCsv.status() === 200,
    `${studentCsv.status()}/${anonCsv.status()}/${rahulCsv.status()}/${taCsv.status()}`,
  );

  /* ====================== criterion 5: release, student view ====================== */
  await diya.goto(`${BASE}/student/courses/${cs201}`);
  await diya.getByRole("tab", { name: /Grades/ }).click();
  const gradesCard = diya.locator("main");
  await gradesCard.getByText("Your grades").first().waitFor();
  const gText = await gradesCard.innerText();
  const lab4Row = diya.getByRole("row").filter({ hasText: "Lab 4: Binary search trees" }).filter({ visible: true });
  check("student: the unreleased item shows 'Not released' and no score", (await lab4Row.innerText()).includes("Not released") && /–\s*\/\s*20/.test(await lab4Row.innerText()));
  check("student: total A+ 85% (unreleased Lab 4 excluded); category breakdown 75% / 100% with weights", /A\+ · 85%/.test(gText) && /Labs \(sample\)\s*Weight 60%\s*75%/.test(gText) && /Quizzes \(sample\)\s*Weight 40%\s*100%/.test(gText), gText.slice(0, 400));
  check("student: overridden value is marked and the course page says so, without any reason", /5 \/ 5\s*\(adjusted by your instructor\)/.test(gText) && !gText.includes("ambiguous"));
  check("student: the course's grade scale is listed", /O \(10\)\s*≥ 90%/.test(gText) && /F \(0\)\s*≥ 0%/.test(gText));
  const rawCourse = await rawOf(diya, `/student/courses/${cs201}`);
  check("student: the override reason never reaches the page source or RSC payload", !rawCourse.includes("ambiguous") && !rawCourse.includes("Sample data:"));

  // Staff grades Lab 4 for Diya while it is unreleased (grade 17, feedback with a unique marker).
  const fbMarker = `FB-${run}-SECRET`;
  await meera.goto(`${BASE}/instructor/assignments/${lab4}`);
  let row = meera.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await row.evaluate((d) => d.open))) await row.locator("summary").first().click();
  await row.getByLabel(/Points/).fill("17");
  await row.getByLabel("Feedback").fill(`Well done ${fbMarker}`);
  await row.getByRole("button", { name: "Save grade" }).click();
  check(
    "instructor grades an unreleased item: told the student is not notified",
    await seen(meera.getByText("Grade saved. Grades for this assignment aren't released yet, so the student hasn't been notified.")),
  );
  await row.getByLabel("Add files for the student").setInputFiles([{ name: `fb-${run}.txt`, mimeType: "text/plain", buffer: Buffer.from("secret feedback file") }]);
  await row.getByRole("button", { name: "Attach files" }).click();
  check("instructor attaches a feedback file to the graded, unreleased submission", await seen(meera.getByText("Feedback file attached.")));
  await meera.reload();
  row = meera.locator("details").filter({ hasText: "24CS1003" }).filter({ visible: true }).first();
  if (!(await row.evaluate((d) => d.open))) await row.locator("summary").first().click();
  const fbHref = await row.locator(`a[href*="/files/"]`).filter({ hasText: `fb-${run}.txt` }).first().getAttribute("href").catch(() => null);

  await openGradebookTab(meera, cs201);
  book = await readBook(meera);
  const dStaff = book.rows["24CS1003"];
  check("staff view counts the unreleased grade at once (Lab 4 = 17, labs (15+17)/40 = 80%, total 0.6×80 + 0.4×100 = 88% A+)", dStaff.includes("17") && dStaff.slice(-4).join(" ") === "80% 100% 88% A+", dStaff.join(" | "));

  const leakPaths = [`/student/assignments/${lab4}`, `/student/courses/${cs201}`, "/student", "/student/grades", "/student/calendar", `/student/courses`];
  const leaks = [];
  for (const p of leakPaths) {
    await diya.goto(`${BASE}${p}`);
    await diya.waitForLoadState("networkidle");
    const html = await rawOf(diya, p);
    if (html.includes(fbMarker) || html.includes(`fb-${run}`)) leaks.push(`${p}: feedback text/file name`);
    if (/\\?"grade\\?":17\b/.test(html) || /\b17\s*\/\s*20\b/.test(html)  ) leaks.push(`${p}: grade 17`);
  }
  check("student: grade and feedback of an unreleased assignment never reach the page source / RSC payload", leaks.length === 0, leaks.join("; "));
  const dLab4 = await textOf(diya, `/student/assignments/${lab4}`);
  check(
    "student: the assignment page says 'Not released', has no grade, no feedback, no feedback files",
    /Not released/.test(dLab4) && !/Feedback/.test(dLab4.replace(/Not released:[^\n]*feedback[^\n]*/i, "")) && !dLab4.includes("Files from your grader"),
    dLab4.slice(0, 300),
  );
  const notes = await (await diya.request.get(`${BASE}/api/notifications`)).json();
  const lab4Notes = notes.items.filter((n) => /Lab 4/.test(`${n.title} ${n.body ?? ""}`));
  check("student: no 'graded' notification (nor the 17 / 20) for the unreleased grade", !lab4Notes.some((n) => /graded|17 \/ 20/.test(`${n.title} ${n.body ?? ""}`)), JSON.stringify(lab4Notes.map((n) => [n.title, n.body])));
  check(
    "student: no notification mentions feedback added to the unreleased Lab 4 (spec 5: notifications)",
    !notes.items.some((n) => /feedback file added/i.test(n.title) && /Lab 4/.test(n.body ?? "")),
    notes.items.filter((n) => /feedback/i.test(n.title)).map((n) => `${n.title} / ${n.body}`).join("; "),
  );
  if (fbHref) {
    const dl = await diya.request.get(BASE + fbHref);
    check("student: the feedback file of an unreleased assignment can't be downloaded", dl.status() === 404, `status ${dl.status()}`);
  } else check("student: the feedback file of an unreleased assignment can't be downloaded", false, "feedback link not found on the grading page");
  await textOf(diya, `/student/courses/${cs201}`);
  await diya.getByRole("tab", { name: /Grades/ }).click();
  check("student: the total is still 85% while staff already count Lab 4", /A\+ · 85%/.test(await diya.locator("main").innerText()));

  // Release it: students are notified, the grade, feedback and file appear.
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  const relBox = () => meera.getByRole("checkbox", { name: /Released for Lab 4/ }).filter({ visible: true });
  await relBox().waitFor();
  const wasChecked = await relBox().isChecked();
  await relBox().check();
  await meera.getByRole("button", { name: "Save items" }).filter({ visible: true }).click();
  const relMsg = await seen(meera.getByText("Saved. Students were notified that grades for 1 item were released.", { exact: false }), 6000);
  check("release: staff are told that students were notified (a confirmation is shown after a save that changed something)", wasChecked === false && relMsg);
  const notes2 = await (await diya.request.get(`${BASE}/api/notifications`)).json();
  check("release: the student gets a 'grades released' notification for the item", notes2.items.some((n) => /CS201: grades released/.test(n.title) && /Lab 4/.test(n.body ?? "")), JSON.stringify(notes2.items.slice(0, 3).map((n) => n.title)));
  const notesArjun = await (await (await signIn("24CS1002")).request.get(`${BASE}/api/notifications`)).json();
  check("release: other enrolled students are notified too", notesArjun.items.some((n) => /CS201: grades released/.test(n.title)));
  const after = await textOf(diya, `/student/assignments/${lab4}`);
  check("release: the student now sees 17 / 20 and the feedback", /17 \/ 20/.test(after) && after.includes(fbMarker), after.slice(0, 300));
  if (fbHref) check("release: the feedback file is downloadable by the student", (await diya.request.get(BASE + fbHref)).status() === 200);
  await diya.goto(`${BASE}/student/courses/${cs201}`);
  await diya.getByRole("tab", { name: /Grades/ }).click();
  await diya.getByText("Your grades").first().waitFor();
  const dAfter = await diya.locator("main").innerText();
  check("release: the student's total now includes it (Labs 80% → total 88% A+)", /A\+ · 88%/.test(dAfter) && /Labs \(sample\)\s*Weight 60%\s*80%/.test(dAfter), dAfter.slice(0, 200));

  // Unreleased quiz: score, answers and explanations stay on the server.
  const aQuiz = await textOf(ananya, `/student/quizzes/${quiz1}`);
  const aQuizRawBefore = await rawOf(ananya, `/student/quizzes/${quiz1}`);
  check("quiz released (default): the student sees the score and the answer explanations", /4 \/ 5/.test(aQuiz) && aQuizRawBefore.includes("Each comparison halves the search range."));
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  await meera.getByRole("checkbox", { name: /Released for Quiz 1/ }).filter({ visible: true }).uncheck();
  await meera.getByRole("button", { name: "Save items" }).filter({ visible: true }).click();
  await meera.waitForTimeout(1500);
  const aQuizRaw = await rawOf(ananya, `/student/quizzes/${quiz1}`);
  const aQuiz2 = await textOf(ananya, `/student/quizzes/${quiz1}`);
  check(
    "quiz unreleased: the page says 'Not released', no score, no answers, no explanations",
    /Not released/.test(aQuiz2) && !/\b4 \/ 5\b/.test(aQuiz2) && !aQuiz2.includes("Each comparison halves") && !/Answers and explanations are shown below/.test(aQuiz2),
    aQuiz2.slice(0, 300),
  );
  check(
    "quiz unreleased: score, answer key and explanations are not in the page source / RSC payload",
    !aQuizRaw.includes("Each comparison halves the search range.") && !/\\?"score\\?":4\b/.test(aQuizRaw) && !/\\?"correctIndex\\?"/.test(aQuizRaw) && !/\b4 \/ 5\b/.test(aQuizRaw),
    ["halves", /\\?"score\\?":4\b/, /correctIndex/].map((x) => String(typeof x === "string" ? aQuizRaw.includes(x) : x.test(aQuizRaw))).join(","),
  );
  await ananya.goto(`${BASE}/student/courses/${cs201}`);
  await ananya.getByRole("tab", { name: /Grades/ }).click();
  const aG = await ananya.locator("main").innerText();
  check("quiz unreleased: the grades tab shows Not released, excluded from the total (Quizzes 100% from Quiz 3, total 94%)", /Quiz 1: Complexity analysis[\s\S]*?Not released/.test(aG) && /O · 94%/.test(aG), aG.slice(0, 300));
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  await meera.getByRole("checkbox", { name: /Released for Quiz 1/ }).filter({ visible: true }).check();
  await meera.getByRole("button", { name: "Save items" }).filter({ visible: true }).click();
  await meera.waitForTimeout(1500);
  const aQuizBack = await textOf(ananya, `/student/quizzes/${quiz1}`);
  check("quiz re-released: score and explanations are back", /4 \/ 5/.test(aQuizBack) && !/Not released/.test(aQuizBack));

  /* ====================== criterion 1/2: categories and weights (UI + server) ====================== */
  // CS204 starts in points mode with the default scale and no categories.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  await meera.getByRole("radio", { name: /Sum of points/ }).filter({ visible: true }).waitFor();
  await meera.getByRole("button", { name: "Save grade scale" }).filter({ visible: true }).waitFor();
  const setupText = await meera.locator("main").innerText();
  check(
    "CS204 defaults: 'Sum of points' selected, no categories, no pre-filled category names",
    (await meera.getByRole("radio", { name: /Sum of points/ }).filter({ visible: true }).isChecked()) && (await meera.getByLabel(/^Category \d+ name/).filter({ visible: true }).count()) === 0 && /No categories yet/.test(setupText),
  );
  const bandCount = await meera.getByLabel(/^Letter of band/).filter({ visible: true }).count();
  const bandVals = [];
  for (let i = 1; i <= bandCount; i++) bandVals.push([await meera.getByLabel(`Letter of band ${i}`).filter({ visible: true }).inputValue(), Number(await meera.getByLabel(`From (%) for band ${i}`).filter({ visible: true }).inputValue()), Number(await meera.getByLabel(`Grade points for band ${i}`).filter({ visible: true }).inputValue())]);
  check("CS204 default grade scale equals the pre-4.6 10-point scale", JSON.stringify(bandVals) === JSON.stringify(DEFAULT), JSON.stringify(bandVals));
  check("category placeholder is an example, not policy", await seen(meera.getByRole("button", { name: "Add category" }).filter({ visible: true })));
  await meera.getByRole("button", { name: "Add category" }).filter({ visible: true }).click();
  check("the category name field shows an 'e.g.' placeholder", /^e\.g\./.test((await meera.getByLabel("Category 1 name").filter({ visible: true }).getAttribute("placeholder")) ?? ""));

  // Weighted without categories; weights not totalling 100; duplicate names.
  let form = await saveSetup(meera, cs204, "weighted", []);
  check("server: weighted mode needs at least one category", /at least one category/.test(await result(form)));
  form = await saveSetup(meera, cs204, "weighted", [["Internal", 30], ["External", 50]]);
  check("server: weights must total 100 in weighted mode (80 refused)", /must total 100% \(they total 80%\)/.test(await result(form)));
  form = await saveSetup(meera, cs204, "weighted", [["Internal", 30], ["internal", 70]]);
  check("server: duplicate category names (case-insensitive) are refused", /same name/.test(await result(form)));
  form = await saveSetup(meera, cs204, "weighted", [["Internal", 60], ["External", 40]]);
  check(
    "server: switching to weighted is refused while an assignment has no category, naming it",
    /Put every assignment and quiz in a category[\s\S]*SQL worksheet 3: joins/.test(await result(form)),
  );
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  check("a refused switch changes nothing (still points mode, no categories saved)", (await meera.getByRole("radio", { name: /Sum of points/ }).filter({ visible: true }).isChecked()) && (await meera.getByLabel(/^Category \d+ name/).filter({ visible: true }).count()) === 0);
  // Points mode with categories is allowed (and weights need not total 100 there).
  form = await saveSetup(meera, cs204, "points", [["Internal", 60], ["External", 40]]);
  check("categories can be saved in points mode first", /Saved\. The course total is the sum of points\./.test(await result(form)));
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  await meera.getByLabel("Category for SQL worksheet 3: joins").filter({ visible: true }).selectOption({ label: "Internal" });
  await meera.getByRole("button", { name: "Save items" }).filter({ visible: true }).click();
  await meera.waitForTimeout(1500);
  form = await saveSetup(meera, cs204, "weighted", [["Internal", 33.3], ["External", 33.3], ["Practical", 33.3]]);
  check("server: 99.9% is refused (rounding does not let it through)", /they total 99\.9%/.test(await result(form)));
  form = await saveSetup(meera, cs204, "weighted", [["Internal", 33.3], ["External", 33.3], ["Practical", 33.4]]);
  check("server: 33.3 + 33.3 + 33.4 = 100 is accepted (float sums are rounded)", /now uses weighted categories/.test(await result(form)));
  // Each category id (read from the item selects) for the crafted calls below.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const catOpts = await optionPairs(meera.getByLabel("Category for SQL worksheet 3: joins").filter({ visible: true }));
  const catId = Object.fromEntries(catOpts);
  check("in weighted mode the item category select has no 'None' option", !catOpts.some(([t]) => t === "None") && Object.keys(catId).join() === "Internal,External,Practical", JSON.stringify(catOpts.map((o) => o[0])));
  check("CS204 now lists three categories", Object.keys(catId).length === 3);

  // Builders: category choice is required in weighted mode, validated on the server.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/assignments/new`);
  const catSel = meera.getByLabel("Gradebook category").filter({ visible: true });
  await catSel.waitFor();
  const optTexts = (await catSel.locator("option").allInnerTexts()).join();
  check("assignment builder: the category select is required (no None) in weighted mode", optTexts === "Internal,External,Practical" && (await catSel.getAttribute("required")) !== null, optTexts);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/quizzes/new`);
  check("quiz builder: the category select appears too", await seen(meera.getByLabel("Gradebook category").filter({ visible: true })));
  const due = new Date(Date.now() + 5 * 86_400_000).toISOString();
  const mk = (extra) => [{ courseId: cs204, title: `Crafted ${run}`, instructions: "x", sectionId: "", dueAt: due, maxPoints: 10, lateDays: 0, maxFiles: 1, ...extra }];
  const noCat = await callAction(meera, "createAssignment", mk({}), "/instructor");
  check("server: a new assignment without a category is refused in weighted mode", noCat.text.includes("This course uses weighted categories: choose a gradebook category."), noCat.text.slice(0, 200));
  // A category id from another course.
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  const csCat = await optionPairs(meera.getByLabel("Category for Lab 2: Singly linked list").filter({ visible: true }));
  const cs201Cat = Object.fromEntries(csCat);
  const foreign = await callAction(meera, "createAssignment", mk({ gradeCategoryId: cs201Cat["Labs (sample)"] }), "/instructor");
  check("server: a category of another course is refused", foreign.text.includes("That gradebook category doesn't exist in this course."), foreign.text.slice(0, 200));
  const okCat = await callAction(meera, "createAssignment", mk({ title: `Crafted ok ${run}`, gradeCategoryId: catId.External }), "/instructor");
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  check("server: with a valid category the assignment is created in it", (await meera.getByLabel(`Category for Crafted ok ${run}`).filter({ visible: true }).inputValue().catch(() => "")) === catId.External, okCat.text.slice(0, 120));

  // Removing a category in weighted mode is refused while items use it.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const rmForm = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save total and categories" }) }).filter({ visible: true });
  await rmForm.getByRole("button", { name: "Remove category External" }).click();
  await rmForm.getByLabel("Weight (%)").nth(0).fill("50");
  await rmForm.getByLabel("Weight (%)").nth(1).fill("50");
  await rmForm.getByRole("button", { name: "Save total and categories" }).click();
  const rmMsg = await result(rmForm);
  check("removing a category that still has items is refused in weighted mode (they would lose their category), naming the item", /Put every assignment and quiz in a category[\s\S]*Crafted ok/.test(rmMsg), rmMsg);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  await rmForm.getByRole("button", { name: "Save total and categories" }).waitFor();
  check("the refused removal changed nothing (3 categories remain)", (await meera.getByLabel(/^Category \d+ name/).filter({ visible: true }).count()) === 3);

  // Crafted setup calls from people who may not change it (effect checked on Meera's setup page).
  const setupBefore = await setupState(meera, cs204);
  const scaleBefore = await setupState(meera, cs201);
  const evil = { courseId: cs204, method: "points", categories: [{ name: "Hacked", weight: 5 }] };
  await callAction(ta, "saveGradebookSetup", [evil]);
  await callAction(rahul, "saveGradebookSetup", [evil]);
  await callAction(diya, "saveGradebookSetup", [evil], "/student");
  await callAction(anon, "saveGradebookSetup", [evil], "/");
  await callAction(admin, "saveGradebookSetup", [evil], "/admin");
  await callAction(ta, "saveGradeScale", [{ courseId: cs201, bands: [{ letter: "Z", label: "", min: 0, points: 10 }] }]);
  await callAction(rahul, "saveGradeScale", [{ courseId: cs201, bands: [{ letter: "Z", label: "", min: 0, points: 10 }] }]);
  await callAction(diya, "saveGradeScale", [{ courseId: cs201, bands: [{ letter: "Z", label: "", min: 0, points: 10 }] }], "/student");
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const setupAfter = await setupState(meera, cs204);
  const scaleAfter = await setupState(meera, cs201);
  check("crafted: a TA, another course's instructor, a student, a visitor and an admin cannot change the categories or method (CS204)", setupAfter === setupBefore && !setupAfter.includes("Hacked"), setupAfter);
  check("crafted: nor the grade scale (CS201)", scaleAfter === scaleBefore && !scaleAfter.includes("Z"), scaleAfter);
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  check("crafted: the CS201 scale is still the default", (await meera.getByLabel("Letter of band 1").filter({ visible: true }).inputValue()) === "O" && (await meera.getByLabel(/^Letter of band/).filter({ visible: true }).count()) === 8);
  // Same for item release/category via crafted form calls.
  await callFormAction(ta, "saveGradeItems", [["courseId", cs201], ["item", `assignment:${lab2}`], [`category:${lab2}`, cs201Cat["Quizzes (sample)"]]]);
  await callFormAction(diya, "saveGradeItems", [["courseId", cs201], ["item", `assignment:${lab2}`], [`category:${lab2}`, cs201Cat["Quizzes (sample)"]]], "/student");
  await callFormAction(rahul, "saveGradeItems", [["courseId", cs201], ["item", `assignment:${lab2}`], [`category:${lab2}`, cs201Cat["Quizzes (sample)"]]]);
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  check(
    "crafted: a TA, a student and another instructor cannot change item categories or release (Lab 2 stays in Labs and released)",
    (await meera.getByLabel("Category for Lab 2: Singly linked list").filter({ visible: true }).inputValue()) === cs201Cat["Labs (sample)"] &&
      (await meera.getByRole("checkbox", { name: /Released for Lab 2/ }).filter({ visible: true }).isChecked()),
  );
  // Crafted: a course manager sending another course's item id changes nothing there.
  await callFormAction(meera, "saveGradeItems", [["courseId", cs201], ["item", `assignment:${ws3}`], [`category:${ws3}`, ""]]);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  check("crafted: saving a foreign item id through another course changes nothing", (await meera.getByLabel("Category for SQL worksheet 3: joins").filter({ visible: true }).inputValue()) === catId.Internal);

  /* ====================== criterion 3: grade scale as data ====================== */
  // CS204 has nothing graded yet: give Aisha (24CS1009) 27/30 on SQL worksheet 3 by override later; first validate the editor.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const scaleForm = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save grade scale" }) }).filter({ visible: true });
  const setBand = async (i, letter, min, points) => {
    await scaleForm.getByLabel(`Letter of band ${i}`).fill(letter);
    await scaleForm.getByLabel(`From (%) for band ${i}`).fill(String(min));
    await scaleForm.getByLabel(`Grade points for band ${i}`).fill(String(points));
  };
  const saveScale = async () => { await scaleForm.getByRole("button", { name: "Save grade scale" }).click(); return result(scaleForm); };
  await setBand(2, "A+", 90, 9); // equal to the band above (O: 90)
  check("scale: minimums must go down strictly (editor)", /Minimums must go down strictly/.test(await saveScale()));
  await setBand(2, "A+", 80, 9);
  await setBand(2, "O", 80, 9); // duplicate letter
  check("scale: letters must be unique (editor)", /used twice/.test(await saveScale()));
  await setBand(2, "A+", 80, 9);
  await setBand(8, "F", 5, 0); // lowest band not at 0
  check("scale: one band must start at 0 (editor)", /must start at 0%/.test(await saveScale()));
  await setBand(8, "F", 0, 0);
  // Server-side validation with crafted calls (the same rules, the editor bypassed).
  const bandsOk = DEFAULT.map(([letter, min, points]) => ({ letter, label: "", min, points }));
  const tryScale = async (bands) => (await callAction(meera, "saveGradeScale", [{ courseId: cs204, bands }])).text;
  check("server: ascending minimums refused", /Minimums must go down strictly/.test(await tryScale([...bandsOk].reverse())));
  check("server: no band at 0 refused", /lowest band must start at 0/.test(await tryScale(bandsOk.slice(0, 7))));
  check("server: duplicate letters (case-insensitive) refused", /used twice/.test(await tryScale([{ letter: "A", label: "", min: 50, points: 5 }, { letter: "a", label: "", min: 0, points: 0 }])));
  check("server: negative points refused", /between 0 and 100/.test(await tryScale([{ letter: "A", label: "", min: 50, points: -1 }, { letter: "F", label: "", min: 0, points: 0 }])));
  check("server: fractional / out-of-range minimums refused", /whole number from 0 to 100/.test(await tryScale([{ letter: "A", label: "", min: 50.5, points: 5 }, { letter: "F", label: "", min: 0, points: 0 }])) && /whole number from 0 to 100/.test(await tryScale([{ letter: "A", label: "", min: 101, points: 5 }, { letter: "F", label: "", min: 0, points: 0 }])));
  check("server: an empty scale and more than 20 bands are refused", /at least one band/i.test(await tryScale([])) && /At most 20 bands/.test(await tryScale(Array.from({ length: 21 }, (_, i) => ({ letter: `L${i}`, label: "", min: 100 - i * 4 > 0 ? 100 - i * 4 : 0, points: 1 })))));
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  await meera.getByLabel("Letter of band 1").filter({ visible: true }).waitFor();
  check("none of the invalid scales was saved", (await meera.getByLabel(/^Letter of band/).filter({ visible: true }).count()) === 8 && (await meera.getByLabel("Letter of band 1").filter({ visible: true }).inputValue()) === "O");

  /* ====================== criterion 4: item overrides with history (CS204, points/weighted) ====================== */
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const itemForm = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save override" }) }).filter({ visible: true });
  const studentOpt = async (f, sid) => {
    await f.locator("select[name=studentId] option").nth(1).waitFor({ state: "attached" });
    return f.locator("select[name=studentId] option").evaluateAll((os, id) => os.find((o) => o.textContent.includes(id))?.value, sid);
  };
  const aishaId = await studentOpt(itemForm, "24CS1009");
  const submitItem = async (sid, points, reason) => {
    await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
    const f = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save override" }) }).filter({ visible: true });
    await f.locator("select[name=studentId]").selectOption(await studentOpt(f, sid));
    await f.locator("select[name=item]").selectOption({ label: "SQL worksheet 3: joins (out of 30)" });
    await f.getByLabel("Points that count").fill(String(points));
    await f.getByLabel("Reason").fill(reason);
    await f.getByRole("button", { name: "Save override" }).click();
    return result(f);
  };
  check("override: the reason field is required in the form", (await meera.locator("textarea[name=reason]").filter({ visible: true }).first().getAttribute("required")) !== null);
  const reasonField = async (reason) => (await callFormAction(meera, "setItemOverride", [["courseId", cs204], ["studentId", aishaId], ["item", `assignment:${ws3}`], ["points", "27"], ["reason", reason]])).text;
  check("server: a missing, blank or too short reason is refused (the browser check bypassed)", /Give a reason/.test(await reasonField("")) && /Give a reason/.test(await reasonField("   ")) && /Give a reason/.test(await reasonField("x")));
  check("override: above the item's maximum is refused", /At most 30 points/.test(await submitItem("24CS1009", 31, "Too many points")));
  const okOv = await submitItem("24CS1009", 27, `Lab report re-marked after appeal ${run}`);
  check("override: an item override with a reason is saved", /Override saved/.test(okOv), okOv);
  await openGradebookTab(meera, cs204);
  book = await readBook(meera);
  const aRow = book.rows["24CS1009"];
  check("override: marked in the gradebook, counted (27/30 = 90% → 'O')", aRow.some((c) => /^27\s*override$/.test(c)) && /90%/.test(aRow.join(" ")) && aRow.at(-1) === "O", aRow.join(" | "));
  csv = await csvOf(meera, cs204);
  check("override: CSV lists it in the Overridden column and uses 27", csv.by["24CS1009"]?.Overridden === "SQL worksheet 3: joins" && Object.entries(csv.by["24CS1009"]).some(([h, v]) => /SQL worksheet 3/.test(h) && v === "27"), JSON.stringify(csv.by["24CS1009"]));
  // Student: sees the adjusted value, never the reason.
  await aisha.goto(`${BASE}/student/courses`);
  await aisha.getByText("Database Management Systems").first().click();
  await aisha.waitForURL(/courses\/[0-9a-f-]{36}/);
  const aishaPath = new URL(aisha.url()).pathname;
  await aisha.getByRole("tab", { name: /Grades/ }).click();
  await aisha.getByText("Your grades").first().waitFor();
  const aishaGrades = await aisha.locator("main").innerText();
  check("override: the student sees 27 / 30 'adjusted by your instructor' and the resulting grade, not the reason", /27 \/ 30\s*\(adjusted by your instructor\)/.test(aishaGrades) && /O · 90%/.test(aishaGrades) && !aishaGrades.includes("re-marked") && !(await rawOf(aisha, aishaPath)).includes("re-marked after appeal"));
  // Change it (new reason), then the history keeps both.
  await submitItem("24CS1009", 24, `Second look: the code did not compile ${run}`);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const hist = await meera.locator("table").filter({ visible: true }).filter({ hasText: "Change" }).first().innerText();
  check(
    "history: both the first override and the change are listed with reasons, old → new, and who",
    /– → 27/.test(hist) && /27 → 24/.test(hist) && hist.includes(`appeal ${run}`) && hist.includes(`did not compile ${run}`) && /Dr\. Meera Iyer/.test(hist),
    hist.slice(0, 400),
  );
  check("history: the active list shows only the current value with its reason", (await meera.locator("table").filter({ visible: true }).filter({ hasText: "Reason for removing" }).first().innerText()).includes("24"));
  // T1-gradebook-6 (round 2): the active list also shows the calculated value the override replaces,
  // so staff don't need the gradebook hover title to see what the student had.
  const aishaActive = await meera.locator("table").filter({ visible: true }).filter({ hasText: "Reason for removing" }).first().locator("tr").filter({ hasText: "24CS1009" }).filter({ hasText: "SQL worksheet 3" }).first().innerText().catch(() => "");
  check("active overrides: the calculated value is shown beside the override (out of 30)", /Calculated: (\d+(\.\d+)?|–) \/ 30/.test(aishaActive), aishaActive.replace(/\s+/g, " ").slice(0, 200));
  // Round 3: Aisha has no graded work there ('–'), so also check a real number. The seeded Diya
  // override on CS201 Quiz 1 must show the same calculated value as the gradebook marker's title.
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  await meera.waitForLoadState("networkidle");
  const diyaActive = (await meera.locator("table").filter({ visible: true }).filter({ hasText: "Reason for removing" }).first().locator("tr").filter({ hasText: "24CS1003" }).filter({ hasText: "Quiz 1" }).first().innerText().catch(() => "")).replace(/\s+/g, " ");
  const diyaCalc = diyaMarkTitle.match(/Calculated value: (\d+(\.\d+)?)/)?.[1];
  check(
    "active overrides: a real calculated value matches the gradebook marker (Diya, Quiz 1, out of 5)",
    diyaCalc != null && diyaActive.includes(`Calculated: ${diyaCalc} / 5`),
    `marker '${diyaMarkTitle}'; row ${diyaActive.slice(0, 200)}`,
  );
  // TA: item override allowed (grade.edit); no course-total card; no setup link.
  await ta.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const taText = await textOf(ta);
  check("TA: can open the overrides page, sees 'Override an item' but not 'Override a course total'", /Override an item/.test(taText) && !/Override a course total/.test(taText));
  await ta.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  check("TA: the setup page is not available (404)", await seen(ta.getByText(/not found|404|couldn.t find/i)) || !/Gradebook setup/.test(await ta.locator("main").innerText()));
  await ta.goto(`${BASE}/instructor/courses/${cs201}`);
  await ta.getByRole("tab", { name: /Gradebook/ }).click();
  check("TA: the gradebook tab has Overrides and Export but no 'Gradebook setup' link", (await ta.getByRole("link", { name: "Overrides" }).filter({ visible: true }).count()) === 1 && (await ta.getByRole("link", { name: /Gradebook setup/ }).filter({ visible: true }).count()) === 0);
  // TA sets an item override on CS201 through the UI.
  await ta.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const tf = ta.locator("form").filter({ has: ta.getByRole("button", { name: "Save override" }) }).filter({ visible: true });
  await tf.locator("select[name=studentId]").selectOption(await studentOpt(tf, "24CS1012"));
  await tf.locator("select[name=item]").selectOption({ label: "Lab 2: Singly linked list (out of 20)" });
  await tf.getByLabel("Points that count").fill("15");
  await tf.getByLabel("Reason").fill(`TA: plagiarism penalty ${run}`);
  await tf.getByRole("button", { name: "Save override" }).click();
  check("TA: an item override with a reason is saved", /Override saved/.test(await result(tf)));
  await ta.reload();
  check("TA: the history shows the TA as the one who set it", /Karan Mehra/.test(await textOf(ta)), (await ta.locator("main").innerText()).slice(-400));
  // TA crafted: course-total override and removal of a course override.
  const aditya = await studentOpt(tf, "24CS1012");
  await callFormAction(ta, "setCourseOverride", [["courseId", cs201], ["studentId", aditya], ["percent", "99"], ["letter", ""], ["reason", "ta tries a course override"]]);
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  check("TA crafted: a course-total override is refused (needs course.manage)", !(await meera.locator("main").innerText()).includes("ta tries a course override"));
  // Student crafted.
  await callFormAction(diya, "setItemOverride", [["courseId", cs201], ["studentId", aditya], ["item", `assignment:${lab2}`], ["points", "20"], ["reason", "student tries"]], "/student");
  await callFormAction(diya, "setCourseOverride", [["courseId", cs201], ["studentId", aditya], ["percent", "100"], ["letter", ""], ["reason", "student tries course"]], "/student");
  await callFormAction(rahul, "setItemOverride", [["courseId", cs201], ["studentId", aditya], ["item", `assignment:${lab2}`], ["points", "20"], ["reason", "other instructor tries"]]);
  await callFormAction(anon, "setItemOverride", [["courseId", cs201], ["studentId", aditya], ["item", `assignment:${lab2}`], ["points", "20"], ["reason", "visitor tries"]], "/");
  await callFormAction(admin, "setItemOverride", [["courseId", cs201], ["studentId", aditya], ["item", `assignment:${lab2}`], ["points", "20"], ["reason", "admin tries"]], "/admin");
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const ovPage = await textOf(meera);
  check("crafted: a student, another course's instructor, a visitor and an admin cannot create overrides", !/student tries|other instructor tries|visitor tries|admin tries/.test(ovPage) && /TA: plagiarism penalty/.test(ovPage), ovPage.match(/(student tries|other instructor tries|visitor tries|admin tries)/g)?.join(","));
  // Item in another course / student not enrolled.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const f4 = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save override" }) }).filter({ visible: true });
  const kabirId = await studentOpt(f4, "24CS1004");
  // 24CS1012 (Aditya) is enrolled in CS201 but not in CS204.
  const notEnrolled = await callFormAction(meera, "setItemOverride", [["courseId", cs204], ["studentId", aditya], ["item", `assignment:${ws3}`], ["points", "5"], ["reason", "not enrolled student"]]);
  check("server: an override for a student who isn't enrolled is refused", /isn't enrolled/.test(notEnrolled.text), notEnrolled.text.slice(0, 200));
  const foreignItem = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", aditya], ["item", `assignment:${ws3}`], ["points", "5"], ["reason", "item of another course"]]);
  check("server: an item of another course is refused", /isn't in this course/.test(foreignItem.text), foreignItem.text.slice(0, 200));
  const negative = await callFormAction(meera, "setItemOverride", [["courseId", cs201], ["studentId", aditya], ["item", `assignment:${lab2}`], ["points", "-1"], ["reason", "negative points"]]);
  check("server: negative points refused", /can't be negative/.test(negative.text), negative.text.slice(0, 200));

  /* ====================== course-total override ====================== */
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const submitCourse = async (sid, percent, letter, reason) => {
    await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
    const f = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save course override" }) }).filter({ visible: true });
    await f.locator("select[name=studentId]").selectOption(await studentOpt(f, sid));
    if (percent != null) await f.getByLabel("Percentage (optional)").fill(String(percent));
    if (letter) await f.locator("select[name=letter]").selectOption(letter);
    await f.getByLabel("Reason").fill(reason);
    await f.getByRole("button", { name: "Save course override" }).click();
    return result(f);
  };
  check("course override: neither percentage nor letter is refused", /Enter a percentage, choose a letter, or both/.test(await submitCourse("24CS1004", null, null, "nothing chosen")));
  check("server: a course override without a reason is refused", /Give a reason/.test((await callFormAction(meera, "setCourseOverride", [["courseId", cs204], ["studentId", kabirId], ["percent", "70"], ["letter", ""], ["reason", ""]])).text));
  check("server: a course percentage above 100 or below 0 is refused", /0 to 100/.test((await callFormAction(meera, "setCourseOverride", [["courseId", cs204], ["studentId", kabirId], ["percent", "101"], ["letter", ""], ["reason", "too high"]])).text) && /0 to 100/.test((await callFormAction(meera, "setCourseOverride", [["courseId", cs204], ["studentId", kabirId], ["percent", "-1"], ["letter", ""], ["reason", "too low"]])).text));
  const co = await submitCourse("24CS1004", 72, null, `Condonation per department decision ${run}`);
  check("course override: a percentage with a reason is saved", /Course total override saved/.test(co), co);
  await openGradebookTab(meera, cs204);
  book = await readBook(meera);
  const kRow = book.rows["24CS1004"];
  check("course override: the gradebook shows 72% with letter 'A' (from the scale) and an override marker", /72%/.test(kRow.join(" ")) && kRow.at(-1).startsWith("A") && /override/.test(kRow.at(-1)), kRow.join(" | "));
  await kabir.goto(`${BASE}/student/courses`);
  await kabir.getByText("Database Management Systems").first().click();
  await kabir.waitForURL(/courses\/[0-9a-f-]{36}/);
  const kabirPath = new URL(kabir.url()).pathname;
  await kabir.getByRole("tab", { name: /Grades/ }).click();
  await kabir.getByText("Your grades").first().waitFor();
  const kg = await kabir.locator("main").innerText();
  check("course override: the student sees 'A · 72%' and that the instructor set it; reason not shown or sent", /A · 72%/.test(kg) && /Your course total was set by your instructor/.test(kg) && !(await rawOf(kabir, kabirPath)).includes("Condonation"), kg.slice(0, 200));
  const kabirGrades = await textOf(kabir, "/student/grades");
  check("course override: the grades overview shows the overridden letter and percentage", /72%/.test(kabirGrades) && /\bA\b/.test(kabirGrades));
  // Letter-only override.
  const lo = await submitCourse("24CS1005", null, "B", `Letter fixed by exam board ${run}`);
  check("course override: a letter alone is saved", /Course total override saved/.test(lo), lo);
  // Letter not in scale, crafted.
  const badLetter = await callFormAction(meera, "setCourseOverride", [["courseId", cs204], ["studentId", kabirId], ["percent", ""], ["letter", "Z"], ["reason", "not in scale"]]);
  check("server: a letter outside the course's scale is refused", /isn't a letter of this course's grade scale|isn.t a letter/.test(badLetter.text), badLetter.text.slice(0, 200));
  // Scale change follows the letters; a letter in use can't be dropped.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const bandsNoB = DEFAULT.filter(([l]) => l !== "B").map(([letter, min, points]) => ({ letter, label: "", min, points }));
  const dropA = await callAction(meera, "saveGradeScale", [{ courseId: cs204, bands: bandsNoB }]);
  check("scale: a letter used by a course-total override can't be removed", /used by a course-total override/.test(dropA.text), dropA.text.slice(0, 200));
  // Edit the scale in the UI: O now starts at 95, A+ at 85, A+ worth 9.5 points.
  const newScale = [["O", 95, 10], ["A+", 85, 9.5], ["A", 70, 7.5], ["B+", 60, 7], ["B", 50, 6], ["C", 45, 5], ["P", 40, 4], ["F", 0, 0]];
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const sf = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save grade scale" }) }).filter({ visible: true });
  for (const [i, [l, m, p]] of newScale.entries()) {
    await sf.getByLabel(`Letter of band ${i + 1}`).fill(l);
    await sf.getByLabel(`From (%) for band ${i + 1}`).fill(String(m));
    await sf.getByLabel(`Grade points for band ${i + 1}`).fill(String(p));
  }
  await sf.getByRole("button", { name: "Save grade scale" }).click();
  check("scale: staff edit the scale (O from 95, A+ from 85, A+ = 9.5 points)", /Grade scale saved/.test(await result(sf)));
  await openGradebookTab(meera, cs204);
  book = await readBook(meera);
  // Aisha's worksheet override is now 24/30 = 80%: 'A+' on the default scale, 'A' on the new one (A+ starts at 85).
  check("scale: the gradebook letters follow the new scale (Aisha 80% was 'A+', is now 'A')", /^A\b/.test(book.rows["24CS1009"].at(-1)) && !/^A\+/.test(book.rows["24CS1009"].at(-1)), book.rows["24CS1009"].join(" | "));
  csv = await csvOf(meera, cs204);
  check("scale: the CSV letter follows the new scale", csv.by["24CS1009"]?.Grade === "A", csv.by["24CS1009"]?.Grade);
  await aisha.goto(`${BASE}${aishaPath}`);
  await aisha.getByRole("tab", { name: /Grades/ }).click();
  await aisha.getByText("Your grades").first().waitFor();
  const aishaScale = await aisha.locator("main").innerText();
  check("scale: the student's course page shows the new letter and scale (A+ ≥ 85%, O ≥ 95%)", /\bA · 80%/.test(aishaScale) && /O \(10\)\s*≥ 95%/.test(aishaScale) && /A\+ \(9\.5\)\s*≥ 85%/.test(aishaScale), aishaScale.slice(0, 200));
  const ag = await textOf(aisha, "/student/grades");
  // CS201 (4 credits, 'O' = 10) and CS204 (4 credits, 'A' = 7.5 on the edited scale): (40 + 30) / 8 = 8.75.
  check("scale: the GPA uses each course's own grade points (CS201 O = 10, CS204 A = 7.5 → 8.75)", /8\.75/.test(ag), ag.slice(0, 300));
  check("scale: a student with courses on different scales is told so instead of one scale card", /use different grade scales/.test(await textOf(aisha, "/student/grades")), "");
  // Default scale restore.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  const sf2 = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save grade scale" }) }).filter({ visible: true });
  await sf2.getByRole("button", { name: "Use the default 10-point scale" }).click();
  await sf2.getByRole("button", { name: "Save grade scale" }).click();
  check("scale: 'Use the default' restores the 10-point scale", /Grade scale saved/.test(await result(sf2)));
  await openGradebookTab(meera, cs204);
  book = await readBook(meera);
  check("scale: letters are back (Aisha 80% → A+)", book.rows["24CS1009"].at(-1).startsWith("A+"), book.rows["24CS1009"].join(" | "));

  /* ====================== removing overrides, history is kept ====================== */
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const rowK = meera.locator("tr").filter({ visible: true }).filter({ hasText: "24CS1004" }).filter({ hasText: "Condonation" });
  await rowK.getByLabel("Reason for removing").waitFor();
  const kabirOv = await rowK.locator('input[name="overrideId"]').getAttribute("value");
  check("removal: the reason field is required in the form", (await rowK.getByLabel("Reason for removing").getAttribute("required")) !== null);
  check("server: removing without a reason is refused", /Give a reason/.test((await callFormAction(meera, "removeOverride", [["overrideId", kabirOv], ["reason", " "]])).text));
  await rowK.getByLabel("Reason for removing").fill(`Decision reversed ${run}`);
  await rowK.getByRole("button", { name: "Remove override" }).click();
  // The row (and its form) disappears when the page refreshes: the confirmation must still be shown.
  const removedToast = await seen(meera.getByText("Override removed. The calculated value counts again.").filter({ visible: true }), 5000);
  await meera.reload();
  const hist2 = await textOf(meera);
  check("removal: the override is removed (it leaves the active list)", !hist2.split("History")[0].includes("Condonation"), hist2.slice(0, 200));
  check("removal: staff get a confirmation that the override was removed", removedToast);
  const histTable = await meera.locator("table").filter({ visible: true }).filter({ hasText: "Change" }).first().innerText();
  check("removal: the history keeps the override and its removal (72% → removed) with both reasons and the removing user", /72% → removed/.test(histTable) && histTable.includes("Condonation") && histTable.includes(`Decision reversed ${run}`), histTable.slice(0, 500));
  check("server: removing the same override again is refused", /already removed/.test((await callFormAction(meera, "removeOverride", [["overrideId", kabirOv], ["reason", "again, to be sure"]])).text));
  await openGradebookTab(meera, cs204);
  book = await readBook(meera);
  check("removal: the calculated total counts again (Kabir has nothing graded: '–')", !/override/.test(book.rows["24CS1004"].join(" ")) && book.rows["24CS1004"].at(-1) === "–", book.rows["24CS1004"].join(" | "));
  // Re-applying after a removal works and the history keeps growing.
  const again = await submitCourse("24CS1004", 55, null, `Second decision ${run}`);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const hist3 = await textOf(meera);
  const histRows = hist3.split("History")[1] ?? "";
  check("re-override after a removal: allowed; the history keeps the first override, its removal and the new value", /Course total override saved/.test(again) && /72% → removed/.test(histRows) && /– → 55%/.test(histRows) && histRows.includes(`Second decision ${run}`), again);

  // A course-total override in CS201 (TA's course): the TA can't remove it (needs course.manage).
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const cf = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save course override" }) }).filter({ visible: true });
  await cf.locator("select[name=studentId]").selectOption(await studentOpt(cf, "24CS1010"));
  await cf.getByLabel("Percentage (optional)").fill("70");
  await cf.getByLabel("Reason").fill(`Moderation ${run}`);
  await cf.getByRole("button", { name: "Save course override" }).click();
  check("course override in CS201 saved", /Course total override saved/.test(await result(cf)));
  await meera.reload();
  const cs201Ov = await meera.locator("tr").filter({ visible: true }).filter({ hasText: "24CS1010" }).filter({ hasText: `Moderation ${run}` }).first().locator('input[name="overrideId"]').getAttribute("value");
  await callFormAction(ta, "removeOverride", [["overrideId", cs201Ov], ["reason", "ta removal attempt"]]);
  await callFormAction(diya, "removeOverride", [["overrideId", cs201Ov], ["reason", "student removal attempt"]], "/student");
  await callFormAction(rahul, "removeOverride", [["overrideId", cs201Ov], ["reason", "other instructor removal attempt"]]);
  await meera.reload();
  check("crafted: a TA, a student and another instructor cannot remove a course-total override", (await textOf(meera)).split("History")[0].includes(`Moderation ${run}`));
  await ta.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const taSeesCourse = ta.locator("tr").filter({ visible: true }).filter({ hasText: `Moderation ${run}` });
  await taSeesCourse.first().waitFor();
  check("TA: sees the course-total override in the list but is told only course managers can remove it", /Course managers only/.test(await taSeesCourse.first().innerText()));
  // The TA removes the item override she set (grade.edit).
  const taRow = ta.locator("tr").filter({ visible: true }).filter({ hasText: "24CS1012" }).filter({ hasText: "plagiarism" });
  await taRow.getByLabel("Reason for removing").fill(`TA removes it ${run}`);
  await taRow.getByRole("button", { name: "Remove override" }).click();
  await ta.waitForTimeout(1500);
  await ta.reload();
  const taAfter = await textOf(ta);
  check("TA: can remove an item override with a reason (grade.edit); history shows the removal", !taAfter.split("History")[0].includes("plagiarism") && taAfter.includes(`TA removes it ${run}`), taAfter.slice(-300));

  /* ====================== overrides on an unreleased item stay hidden ====================== */
  // Release Lab 4 again? It is released now. Unrelease Lab 4 and override Diya's Lab 4: student must not see it.
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  await meera.getByRole("checkbox", { name: /Released for Lab 4/ }).filter({ visible: true }).uncheck();
  await meera.getByRole("button", { name: "Save items" }).filter({ visible: true }).click();
  await meera.waitForTimeout(1500);
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const fo = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save override" }) }).filter({ visible: true });
  await fo.locator("select[name=studentId]").selectOption(await studentOpt(fo, "24CS1003"));
  await fo.locator("select[name=item]").selectOption({ label: "Lab 4: Binary search trees (out of 20)" });
  await fo.getByLabel("Points that count").fill("13");
  await fo.getByLabel("Reason").fill(`Hidden override reason ${run}`);
  await fo.getByRole("button", { name: "Save override" }).click();
  await result(fo);
  const dh = await rawOf(diya, `/student/courses/${cs201}`);
  await textOf(diya, `/student/courses/${cs201}`);
  check("an override on an unreleased item never reaches the student (value and reason absent)", !dh.includes(`Hidden override reason ${run}`) && !/\b13 \/ 20\b/.test(dh) && !/\\?"earned\\?":13\b/.test(dh));
  // release again so the rest of the suite sees the default
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  await meera.getByRole("checkbox", { name: /Released for Lab 4/ }).filter({ visible: true }).check();
  await meera.getByRole("button", { name: "Save items" }).filter({ visible: true }).click();
  await meera.waitForTimeout(1500);

  /* ====================== criterion 7: nothing changes for points-mode courses ====================== */
  // MA202 (Rahul) and HS101 (coordinated by Sara) were never configured: points mode, default scale, all released.
  await rahul.goto(`${BASE}/instructor/courses`);
  const ma202 = (await hrefOf(rahul, "/instructor/courses/", /Probability/)).split("/").pop();
  await openGradebookTab(rahul, ma202);
  const ma = await readBook(rahul);
  const maHead = ma.headers.map((h) => h.replace(/\s+/g, " ").trim().toLowerCase());
  check("MA202 (never configured): 'Total' column, no category columns, no weighted total", maHead.includes("total") && !maHead.includes("weighted total") && maHead.at(-1) === "grade" && !(await rahul.locator("thead th").filter({ visible: true }).filter({ hasText: "Not released" }).count()));
  const maCsv = await csvOf(rahul, ma202);
  check("MA202 CSV: same columns as before 4.6 plus the Overridden column (Points, Possible, Percent, Grade)", maCsv.head.slice(-5).join() === "Points,Possible,Percent,Grade,Overridden", maCsv.head.join("|"));
  // Points mode with categories defined (CS204) uses the plain sum, not the weights.
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/setup`);
  form = await saveSetup(meera, cs204, "points", [["Internal", 60], ["External", 40]]);
  await result(form);
  csv = await csvOf(meera, cs204);
  check("points mode with categories: the total is the plain points percentage (Aisha 24/30 = 80), column 'Percent'", csv.head.includes("Percent") && !csv.head.includes("Weighted percent") && csv.by["24CS1009"]?.Percent === "80" && csv.by["24CS1009"]?.Points === "24" && csv.by["24CS1009"]?.Possible === "30", JSON.stringify(csv.by["24CS1009"]));

  /* ====================== hostile text in category names and reasons ====================== */
  const hostile = [["=SUM(1+1)", 60], ["<img src=x onerror=window.__gbxss=1>", 40]];
  form = await saveSetup(meera, cs204, "points", hostile);
  check("category names may contain formula and HTML characters (stored as text)", /Saved\./.test(await result(form)));
  csv = await csvOf(meera, cs204);
  check("CSV: a category name starting with = is neutralised (no formula injection)", csv.head.some((h) => h.includes("SUM(1+1)")) && !csv.head.some((h) => /^[=+\-@]/.test(h)), csv.head.filter((h) => /SUM/.test(h)).join("|"));
  await openGradebookTab(meera, cs204);
  const bookText = await meera.locator("main").innerText();
  check("an HTML category name is shown as text and not executed", bookText.includes("<img src=x onerror=window.__gbxss=1>") && (await meera.evaluate(() => window.__gbxss)) === undefined);
  const htmlReason = await callFormAction(meera, "setItemOverride", [["courseId", cs204], ["studentId", aishaId], ["item", `assignment:${ws3}`], ["points", "24"], ["reason", "<script>window.__gbxss=2</script> reason"]]);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  const reasonsText = await textOf(meera);
  check("an HTML reason is shown as text on the overrides page and not executed", /<script>window\.__gbxss=2<\/script> reason/.test(reasonsText) && (await meera.evaluate(() => window.__gbxss)) === undefined, htmlReason.text.slice(-120));

  /* ====================== audit log ====================== */
  const auditOverride = await textOf(admin, "/admin/audit?action=grade_overridden");
  const auditSetup = await textOf(admin, "/admin/audit?action=gradebook_changed");
  check(
    "the audit log records overrides (student, who set it, what) and gradebook changes",
    /grade overridden/.test(auditOverride) && /Dr\. Meera Iyer/.test(auditOverride) && /Karan Mehra/.test(auditOverride) && /CS204[\s\S]*set to 27/.test(auditOverride) && /gradebook changed/.test(auditSetup) && /CS204[^\n]*total method/.test(auditSetup),
    auditOverride.slice(0, 300),
  );

  /* ====================== admin and department ====================== */
  await admin.goto(`${BASE}/instructor/courses/${cs201}/gradebook/setup`);
  await admin.waitForLoadState("networkidle");
  check("admin: the instructor setup page redirects the administrator away (admins use the admin console)", !new URL(admin.url()).pathname.includes("/gradebook/setup"), admin.url());
  await admin.goto(`${BASE}/admin/courses`);
  await admin.getByText("CS201").first().click();
  await admin.waitForURL(/admin\/courses\/[0-9a-f-]{36}/);
  const adminCourse = await textOf(admin);
  check("admin: the course page does not expose any student's grades or overrides", !/Sample data|Labs \(sample\)/.test(adminCourse) && !(await admin.content()).includes("ambiguous"));

  /* ============ quiz overrides (LAST: on PGlite a quiz override hangs the whole server, see finding) ============ */
  // Assignments refuse lowering the maximum below a grade/override (trigger + action); a quiz should too.
  await meera.goto(`${BASE}/instructor/courses/${cs201}`);
  const quiz4 = (await hrefOf(meera, "/instructor/quizzes/", "Quiz 4")).split("/").pop();
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  const fq = meera.locator("form").filter({ has: meera.getByRole("button", { name: "Save override" }) }).filter({ visible: true });
  await fq.locator("select[name=studentId]").selectOption(await studentOpt(fq, "24CS1003"));
  await fq.locator("select[name=item]").selectOption({ label: "Quiz 4: Stacks and queues (out of 2)" });
  await fq.getByLabel("Points that count").fill("2");
  await fq.getByLabel("Reason").fill(`Full marks by decision ${run}`);
  await fq.getByRole("button", { name: "Save override" }).click();
  const quizOv = await result(fq);
  check("quiz override up to the quiz maximum (2 of 2) is saved (the request must come back)", /Override saved/.test(quizOv), quizOv || "no response within 10 s: the server is stuck");
  if (/Override saved/.test(quizOv)) {
  await meera.goto(`${BASE}/instructor/quizzes/${quiz4}/edit`);
  await meera.getByRole("button", { name: "Delete" }).filter({ visible: true }).first().click();
  await meera.getByRole("button", { name: "Save changes" }).filter({ visible: true }).click();
  const quizEditMsg = await result(meera.locator("main"));
  await openGradebookTab(meera, cs201);
  const headQ4 = (await readBook(meera)).headers.map((h) => h.replace(/\s+/g, " ").trim()).find((h) => /^Quiz 4/.test(h)) ?? "";
  const possibleNow = Number(headQ4.match(/\/(\d+)/)?.[1] ?? 0);
  check(
    "a quiz's maximum can't be lowered below an override already given (Quiz 4: override 2, maximum now " + possibleNow + ")",
    possibleNow >= 2 || /override|maximum|can't/i.test(quizEditMsg),
    `edit message: ${quizEditMsg || "none"}; header ${headQ4}`,
  );
  // Round 2 (T1-gradebook-7): Quiz 4 has no attempts, only the override (kept with its history,
  // ON DELETE RESTRICT). Deleting it is refused, which is right, but the refusal must name the
  // real reason: "Students have work in this activity" sends staff looking for work that isn't there.
  const del = await callAction(meera, "deleteActivity", [cs201, "quiz", quiz4]);
  await meera.goto(`${BASE}/instructor/courses/${cs201}`);
  await meera.waitForLoadState("networkidle");
  const stillThere = (await meera.locator(`a[href^="/instructor/quizzes/${quiz4}"]`).count()) > 0;
  const delMsg = del.text.match(/"error":"([^"]*)"/)?.[1] ?? "";
  check("deleting a quiz with no attempts but a gradebook override is refused, and the message names the override", stillThere && /override/i.test(delMsg), `${del.status} ${delMsg}; still listed: ${stillThere}`);
  } else check("a quiz's maximum can't be lowered below an override already given", false, "not testable: the quiz override could not be saved");

  // Round 3 (T1-gradebook-7, assignment path): an assignment nobody submitted, whose only
  // override was set and then removed, is refused with the override reason, not "students have work".
  await meera.goto(`${BASE}/instructor/courses/${cs204}`);
  await meera.waitForLoadState("networkidle");
  const craftedId = (await hrefOf(meera, "/instructor/assignments/", `Crafted ok ${run}`))?.split("/").pop();
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  await meera.waitForLoadState("networkidle");
  const aishaUid = await meera.locator("select[name=studentId] option").filter({ hasText: "24CS1009" }).first().getAttribute("value");
  const setA = await callFormAction(meera, "setItemOverride", [["courseId", cs204], ["studentId", aishaUid], ["item", `assignment:${craftedId}`], ["points", "5"], ["reason", `Delete probe ${run}`]]);
  await meera.goto(`${BASE}/instructor/courses/${cs204}/gradebook/overrides`);
  await meera.waitForLoadState("networkidle");
  const rowA = meera.locator("table").filter({ visible: true }).filter({ hasText: "Reason for removing" }).first().locator("tr").filter({ hasText: `Crafted ok ${run}` }).first();
  const ovA = await rowA.locator('input[name="overrideId"]').getAttribute("value").catch(() => null);
  const rmA = ovA ? await callFormAction(meera, "removeOverride", [["overrideId", ovA], ["reason", `Delete probe removed ${run}`]]) : { text: "no override row" };
  const delA = await callAction(meera, "deleteActivity", [cs204, "assignment", craftedId]);
  await meera.goto(`${BASE}/instructor/courses/${cs204}`);
  await meera.waitForLoadState("networkidle");
  const aStill = (await meera.locator(`a[href^="/instructor/assignments/${craftedId}"]`).count()) > 0;
  const delAMsg = delA.text.match(/"error":"([^"]*)"/)?.[1] ?? "";
  check(
    "deleting an unsubmitted assignment whose override was removed is refused, naming the override (not student work)",
    /Override saved/.test(setA.text) && /"success":"Override removed/.test(rmA.text) && aStill && /override/i.test(delAMsg) && !/Students have work/i.test(delAMsg),
    `${delA.status} ${delAMsg}; still listed: ${aStill}; remove: ${rmA.text.match(/"(success|error)":"([^"]*)"/)?.[2] ?? rmA.text.slice(0, 120)}`,
  );

  // T1-gradebook-6 (dev 2, migration 0016): the history keeps the calculated value the gradebook
  // used at the moment of the change, so a first override reads "calculated x → 3" instead of
  // "– → 3", and a removal keeps the value that counts again. Ananya's graded CS201 Quiz 1 is used
  // (a real number); the override is removed again at the end, so later suites see the seed.
  await openGradebookTab(meera, cs201);
  const b201 = await readBook(meera);
  const q1Col = b201.headers.findIndex((h) => /Quiz 1/.test(h));
  const ananyaQ1 = b201.rows["24CS1001"]?.[q1Col] ?? "";
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  await meera.waitForLoadState("networkidle");
  const q1Item = await meera.locator("select[name=item] option").filter({ hasText: /^Quiz 1/ }).first().getAttribute("value");
  const ananyaUid = await meera.locator("select[name=studentId] option").filter({ hasText: "24CS1001" }).first().getAttribute("value");
  const calcFields = (points, reason) => [["courseId", cs201], ["studentId", ananyaUid], ["item", q1Item], ["points", points], ["reason", reason]];
  const firstCalc = await callFormAction(meera, "setItemOverride", calcFields("3", `Calculated probe ${run}`));
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  await meera.waitForLoadState("networkidle");
  const calcRow = meera.locator("table").filter({ visible: true }).filter({ hasText: "Reason for removing" }).first().locator("tr").filter({ hasText: `Calculated probe ${run}` }).first();
  const calcOv = await calcRow.locator('input[name="overrideId"]').getAttribute("value").catch(() => null);
  const rmCalc = calcOv ? await callFormAction(meera, "removeOverride", [["overrideId", calcOv], ["reason", `Calculated probe removed ${run}`]]) : { text: "no override row" };
  await meera.goto(`${BASE}/instructor/courses/${cs201}/gradebook/overrides`);
  await meera.waitForLoadState("networkidle");
  const histCard = meera.locator("table").filter({ visible: true }).filter({ hasText: "Change" }).first();
  const firstRow = (await histCard.locator("tr").filter({ hasText: `Calculated probe ${run}` }).first().innerText().catch(() => "")).replace(/\s+/g, " ");
  const removeRow = (await histCard.locator("tr").filter({ hasText: `Calculated probe removed ${run}` }).first().innerText().catch(() => "")).replace(/\s+/g, " ");
  check(
    "history: a first override shows the calculated value it replaced (calculated x → 3), the same as the gradebook showed",
    /^\d+(\.\d+)?$/.test(ananyaQ1) && /Override saved/.test(firstCalc.text) && firstRow.includes(`calculated ${ananyaQ1} → 3`),
    `gradebook '${ananyaQ1}'; row: ${firstRow.slice(0, 200)}`,
  );
  check(
    "history: a removal keeps the calculated value that counts again (3 → removed, calculated then x)",
    /"success":"Override removed/.test(rmCalc.text) && removeRow.includes("3 → removed") && removeRow.includes(`Calculated then: ${ananyaQ1}`),
    `row: ${removeRow.slice(0, 200)}`,
  );

} catch (err) {
  check("unexpected error", false, String(err.message).split("\n")[0]);
  if (page) console.log("URL at failure:", page.url());
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
