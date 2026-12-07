/**
 * Security regression tests: each check replays an attack from the production audit
 * (docs/PRODUCTION_AUDIT.md) and expects it to fail.
 *
 * Some attacks call Server Actions directly with crafted arguments, exactly as an attacker
 * would (action ids are public: they ship in the client bundle). We read the ids from the
 * build's server-reference-manifest.json, so run this against a server started from the
 * same build:
 *
 *   rm -rf .pglite && npm run db:migrate && npm run db:seed && npm run build
 *   EDUWAVE_ENV=local npm start -- -p 3100
 *   npm run test:security
 */
import { readFileSync } from "node:fs";
import { mkdtempSync, writeFileSync } from "node:fs";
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
const actionId = (name) => Object.entries(manifest).find(([, v]) => v.exportedName === name)?.[0];

/** Calls a Server Action with arbitrary arguments, using the page's session cookie. */
async function callAction(page, name, args, path) {
  const id = actionId(name);
  if (!id) throw new Error(`action ${name} not found in manifest`);
  const res = await page.request.post(`${BASE}${path}`, {
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: BASE },
    data: JSON.stringify(args),
    maxRedirects: 0,
  });
  return { status: res.status(), text: await res.text() };
}

/**
 * A form action (prevState, FormData). React encodes the FormData as multipart fields
 * "_1_<name>" referenced by "$K1"; the fields must precede the root "0".
 */
async function callFormAction(page, name, fields, path) {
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

const dir = mkdtempSync(join(tmpdir(), "eduwave-sec-"));
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const run = Date.now().toString().slice(-5);

async function signIn(identifier, password = PW) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email or student ID").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}
const hrefOf = (page, prefix, text) => page.locator(`a[href^="${prefix}"]`).filter({ hasText: text }).first().getAttribute("href");

let page;
try {
  /* ---------------- SEC-01: mass assignment in thread moderation ---------------- */
  page = await signIn("meera.iyer@eduwave.edu");
  await page.goto(`${BASE}/instructor/courses`);
  const cs201 = await hrefOf(page, "/instructor/courses/", "Data Structures");
  const cs204 = await hrefOf(page, "/instructor/courses/", "Database Management");
  await page.goto(`${BASE}${cs201}`);
  const threadPath = await hrefOf(page, `${cs201}/discussions/`, "recursion vs iteration");
  const threadId = threadPath.split("/").pop();
  await callAction(page, "moderateThread", [threadId, { courseId: cs204.split("/").pop(), title: `HACKED ${run}`, isAnnouncement: true, pinned: true }], threadPath);
  await page.goto(`${BASE}${threadPath}`);
  check(
    "SEC-01 moderateThread ignores extra fields (thread not moved/retitled)",
    (await seen(page.getByRole("heading", { name: /recursion vs iteration/ }))) && (await page.getByText(`HACKED ${run}`).count()) === 0,
  );

  /* ---------------- SEC-13: deleteActivity must not leak other courses' data ---------------- */
  const lab2Id = (await (async () => {
    await page.goto(`${BASE}${cs201}`);
    return hrefOf(page, "/instructor/assignments/", "Lab 2");
  })()).split("/").pop();
  const leak = await callAction(page, "deleteActivity", [cs204.split("/").pop(), "assignment", lab2Id], cs204);
  check("SEC-13 deleteActivity reveals nothing about another course's activity", !/students? ha(s|ve)/.test(leak.text) && /no longer exists/.test(leak.text));

  /* ---------------- privilege: instructor can't call admin actions ---------------- */
  await callAction(page, "setCoursePublished", [cs201.split("/").pop(), false], "/instructor");
  await page.context().close();
  const stu = await signIn("24CS1001");
  await stu.goto(`${BASE}${cs201.replace("/instructor/", "/student/")}`);
  check("instructor can't call an admin action (course stays published)", await seen(stu.getByRole("heading", { name: "Data Structures and Algorithms" })));

  /* ---------------- SEC-02: unpublished courses stay private ---------------- */
  await stu.goto(`${BASE}/student/calendar`);
  const before = await stu.getByText("CS204").count();
  const admin = await signIn("admin@eduwave.edu");
  await callAction(admin, "setCoursePublished", [cs204.split("/").pop(), false], "/admin/courses");
  await stu.goto(`${BASE}/student/calendar`);
  await stu.waitForLoadState("networkidle");
  const after = await stu.getByText("CS204").count();
  await callAction(admin, "setCoursePublished", [cs204.split("/").pop(), true], "/admin/courses");
  check("SEC-02 hidden course disappears from students' calendar", before > 0 && after === 0, `before ${before}, after ${after}`);

  /* ---------------- SEC-10 / SEC-09: uploads ---------------- */
  await stu.goto(`${BASE}${cs201.replace("/instructor/", "/student/")}`);
  const lab5 = await hrefOf(stu, "/student/assignments/", "Lab 5");
  await stu.goto(`${BASE}${lab5}`);
  const fakeDocx = join(dir, "notes.docx");
  writeFileSync(fakeDocx, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("not really an office document")]));
  await stu.locator('input[type="file"]').setInputFiles(fakeDocx);
  await stu.getByRole("button", { name: /submi/i }).click();
  check("SEC-10 a ZIP renamed to .docx is rejected", await seen(stu.getByText("The file's contents don't match its extension.")));
  const pdf = join(dir, "answer.pdf");
  writeFileSync(pdf, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  await stu.locator('input[type="file"]').setInputFiles(pdf);
  await stu.getByRole("button", { name: /submi/i }).click();
  await stu.getByText(/Submitted|updated/).first().waitFor();
  await stu.reload();
  const fileHref = await stu.getByRole("link", { name: /answer\.pdf/ }).first().getAttribute("href");
  await stu.context().close();
  const ins = await signIn("meera.iyer@eduwave.edu");
  const dl = await ins.request.get(`${BASE}${fileHref}`);
  check("SEC-09 a student's PDF downloads (attachment), never opens inline", dl.status() === 200 && /^attachment/.test(dl.headers()["content-disposition"] ?? ""), dl.headers()["content-disposition"]);
  await ins.context().close();

  /* ---------------- SEC-7a: university quiz extra time (4.10, SPEC-7 7a) ---------------- */
  // Seed: 24CS1012 (Aditya Kapoor) has 1.25× with a staff note and a reason (scripts/seed.ts).
  const NOTE = "Seat near the door if possible (sample)";
  const REASON = "Disability office letter (sample)";
  await admin.goto(`${BASE}/admin/users?q=24CS1012`);
  const s12Id = (await hrefOf(admin, "/admin/users/", "Aditya Kapoor")).split("/").pop();
  await admin.goto(`${BASE}/admin/users?q=24CS1011`);
  const s11Id = (await hrefOf(admin, "/admin/users/", "Priya Nair")).split("/").pop();
  // Crafted calls: a student (for themself), the HOD of CSE (no department role holds
  // accommodation.manage by default) and the CS201 teaching assistant.
  const refusals = [];
  for (const [who, path] of [["24CS1011", "/student"], ["meera.iyer@eduwave.edu", "/instructor"], ["karan.mehra@eduwave.edu", "/instructor"]]) {
    const p = await signIn(who);
    const set = await callFormAction(p, "saveAccommodation", [["studentId", s11Id], ["timeMultiplier", "3"], ["reason", `crafted ${run}`]], path);
    const rm = await callFormAction(p, "removeAccommodation", [["studentId", s12Id], ["reason", `crafted ${run}`]], path);
    refusals.push(/Student not found/.test(set.text) && /Student not found/.test(rm.text) ? null : `${who}: ${set.status} ${set.text.slice(-80)} / ${rm.text.slice(-80)}`);
    if (who.startsWith("karan")) {
      // The TA sees the multiplier on a CS201 quiz's results page, never the note or the reason.
      await p.goto(`${BASE}${cs201}`);
      await p.goto(`${BASE}${await hrefOf(p, "/instructor/quizzes/", "Quiz")}`);
      await seen(p.getByText(/University extra time/));
      // Visible text for the badge (React separates "Extra time " and the value in the HTML);
      // the page source and RSC payload for what must not be there.
      const badge = await seen(p.getByText("Extra time 1.25×"));
      const html = await p.content();
      refusals.push(badge && !html.includes(NOTE) && !html.includes(REASON) ? null : `TA: multiplier shown ${badge}, note/reason in page ${html.includes(NOTE) || html.includes(REASON)}`);
    }
    if (who.startsWith("meera")) {
      // An instructor (course.manage) sees the note on the overrides page, never the reason.
      await p.goto(`${BASE}${cs201}/overrides`);
      await seen(p.getByText("University extra time"));
      const html = await p.content();
      refusals.push(html.includes(NOTE) && !html.includes(REASON) ? null : "instructor: note missing or reason shown");
    }
    await p.context().close();
  }
  await admin.goto(`${BASE}/admin/users/${s11Id}`);
  const s11Untouched = await seen(admin.getByText("No extra time: this student has each quiz's own time limit."));
  await admin.goto(`${BASE}/admin/users/${s12Id}`);
  const s12Kept = (await seen(admin.getByText("Extra time 1.25×"))) && (await admin.getByRole("cell", { name: REASON }).count()) === 1;
  check(
    "SEC-7a crafted extra-time calls by a student, the HOD and the TA are refused; the TA sees no note, staff never see the reason",
    refusals.every((r) => r === null) && s11Untouched && s12Kept,
    [...refusals.filter(Boolean), s11Untouched ? "" : "24CS1011 changed", s12Kept ? "" : "24CS1012 changed"].filter(Boolean).join("; "),
  );
  // The student sees only that extra time applies (page and RSC payload): no note, reason or multiplier.
  const s12 = await signIn("24CS1012");
  await s12.goto(`${BASE}${cs201.replace("/instructor/", "/student/")}`);
  await s12.goto(`${BASE}${await hrefOf(s12, "/student/quizzes/", "Quiz")}`);
  const sawExtra = await seen(s12.getByText(/extra time applies/i));
  const s12Html = await s12.content();
  check("SEC-7a the student is told extra time applies, never the note, the reason or the multiplier", sawExtra && !s12Html.includes(NOTE) && !s12Html.includes(REASON) && !/1\.25\s*[×x]/.test(s12Html));
  await s12.context().close();
  // The administrator sets and removes extra time through the page; both are in the history.
  await admin.goto(`${BASE}/admin/users/${s11Id}`);
  const setForm = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Set extra time" }) });
  await setForm.getByLabel("Time multiplier").fill("1.5");
  await setForm.getByLabel("Note for staff (optional)").fill(`Rest break (test ${run})`);
  await setForm.getByLabel("Reason").fill(`Letter ${run}`);
  await setForm.getByRole("button", { name: "Set extra time" }).click();
  const setOk = await seen(admin.getByText("Extra time 1.5×"));
  await admin.reload();
  const rmForm = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Remove extra time" }) });
  await rmForm.getByLabel("Reason for removing").fill(`Ended ${run}`);
  await rmForm.getByRole("button", { name: "Remove extra time" }).click();
  const removed = await seen(admin.getByText("No extra time: this student has each quiz's own time limit."));
  await admin.reload();
  const historyKept = (await seen(admin.getByRole("cell", { name: `Letter ${run}` }))) && (await seen(admin.getByRole("cell", { name: `Ended ${run}` })));
  check("SEC-7a an administrator sets and removes extra time with reasons, and the history keeps both", setOk && removed && historyKept, `set ${setOk}, removed ${removed}, history ${historyKept}`);

  /* ---------------- SEC-07: temporary passwords can't be used past the account page ---------------- */
  await admin.goto(`${BASE}/admin/users`);
  await admin.getByRole("button", { name: "New user" }).click();
  const dlg = admin.locator("dialog[open]");
  await dlg.getByLabel("Full name").fill("Temp Person");
  await dlg.getByLabel("Email").fill(`temp.${run}@student.eduwave.edu`);
  await dlg.getByLabel("Student ID").fill(`26SEC${run}`);
  await dlg.getByRole("button", { name: "Create account" }).click();
  const temp = (await dlg.getByText(/Temporary password:/).first().innerText()).match(/Temporary password: (\S+)/)[1];
  const tp = await signIn(`26SEC${run}`, temp);
  const api = await tp.request.get(`${BASE}/api/notifications`);
  await tp.goto(`${BASE}/student/calendar`);
  // Streamed pages redirect on the client, just after goto() returns: wait for it.
  const bounced = await tp.waitForURL(/\/student\/account\?required=1/, { timeout: 10000 }).then(() => true, () => false);
  check("SEC-07 temp-password session can't use APIs or shared pages", api.status() === 401 && bounced, `api ${api.status()}, page ${new URL(tp.url()).pathname}`);

  /* ---------------- SEC-08: password change rotates the session ---------------- */
  const oldCookies = await tp.context().cookies();
  await tp.getByLabel("Current password").fill(temp);
  await tp.getByLabel("New password", { exact: true }).fill("a much better passphrase");
  await tp.getByLabel(/Confirm/).fill("a much better passphrase");
  await tp.getByRole("button", { name: /Change password|Save password|Update password/ }).click();
  await tp.waitForURL(`${BASE}/student`);
  const thief = await browser.newContext();
  await thief.addCookies(oldCookies);
  const tPage = await thief.newPage();
  await tPage.goto(`${BASE}/student`);
  check("SEC-08 the old session cookie is dead after a password change", await tPage.waitForURL(/\/login/, { timeout: 10000 }).then(() => true, () => false));
  await thief.close();
  await tp.context().close();

  /* ---------------- SEC-12 / SEC-03: failed sign-ins ---------------- */
  const secretLooking = `MyPassw0rd!${run}`;
  const anon = await (await browser.newContext({ extraHTTPHeaders: { "X-Forwarded-For": "6.6.6.6" } })).newPage();
  await anon.goto(`${BASE}/login`);
  await anon.getByLabel("Email or student ID").fill(secretLooking);
  await anon.getByLabel("Password", { exact: true }).fill("whatever");
  await anon.getByRole("button", { name: "Sign in" }).click();
  await anon.getByText("Incorrect email/ID or password.").waitFor();
  await admin.goto(`${BASE}/admin/audit?action=login_failed`);
  // The table streams in after the page shell: wait for it before reading the text.
  await admin.getByRole("cell", { name: "unknown account" }).first().waitFor({ timeout: 10000 }).catch(() => {});
  const auditText = await admin.locator("main").innerText();
  check("SEC-12 what was typed for an unknown account is not stored", !auditText.includes(secretLooking) && auditText.includes("unknown account"));
  check("SEC-03 a client-supplied X-Forwarded-For is not trusted", !auditText.includes("6.6.6.6"));
  await anon.context().close();
  await admin.context().close();
} catch (err) {
  check("unexpected error", false, err.message.split("\n")[0]);
  if (page) console.log("URL at failure:", page.url());
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
