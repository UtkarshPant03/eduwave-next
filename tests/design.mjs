/**
 * Redesign regression checks (DESIGN_PLAN.md §5.1, §5.2, §4.8, §4.9, §7 Phase 2): the things the
 * Bright Notebook student home, course page and phone navigation must keep doing, which the
 * other suites don't cover.
 *
 *  - Dashboard: greeting H1, ONE "Up next" item, "Coming up" de-duplicated against it, no
 *    focus timer or task list (they live on Tools, which still works).
 *  - Phone bottom tab bar (< 1024 px, students only): 5 labelled targets of at least 44 px inside
 *    the viewport, aria-current on the active tab, navigation, nothing in <main> hidden under it.
 *  - "More" sheet: a modal dialog with the remaining pages, the theme and Sign out; focus moves
 *    in, Escape closes it and returns focus, following a link closes it, Sign out signs out.
 *  - Continue (course hero and dashboard course card): opens the Content tab, the item's week,
 *    and moves focus to the item, which ends up on screen.
 *  - Completion toggle: the week's "x of y" count updates, the state survives a reload, and
 *    under reduced motion the check-draw animation is instant.
 *  - Focus is visible on the assignment file picker (WCAG 2.4.7).
 *  - Form fields on the Tools page (light) and the instructor dashboard (dark) keep a 3:1
 *    boundary against their surface (WCAG 1.4.11).
 *
 * Uses student 24CS1005 (no other suite changes her course progress) and works on the data the
 * earlier CI suites leave behind. Run against a seeded database and a server from the same build:
 *   EDUWAVE_ENV=local npm start -- -p 3100   ->   npm run test:design
 */
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const STUDENT = process.env.DESIGN_STUDENT ?? "24CS1005";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`);
};
const note = (text) => console.log(`note  ${text}`);
const seen = (loc, timeout = 10000) => loc.first().waitFor({ timeout }).then(() => true, () => false);
const vis = (loc) => loc.filter({ visible: true }).first();
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });

async function signIn(id, viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, ...extra });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email or student ID").fill(id);
  await page.getByLabel("Password", { exact: true }).fill("eduwave2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}
const PHONE = { width: 360, height: 800 };
/**
 * Visible text-like fields whose boundary is under 3:1 against the surface behind them
 * (WCAG 1.4.11): neither the border nor the field's own fill stands out. Colours go through a
 * canvas so any CSS colour syntax (rgb, oklch, color-mix) is compared as sRGB.
 */
const weakControlBorders = (page) =>
  page.evaluate(() => {
    const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const behind = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) return c; } return [255, 255, 255, 255]; };
    const fields = [...document.querySelectorAll("input, select, textarea")].filter((el) => {
      if (/^(hidden|checkbox|radio|file|range|color|submit|button)$/.test(el.type)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 8 && r.height > 8 && getComputedStyle(el).visibility !== "hidden" && +getComputedStyle(el).opacity > 0.1;
    });
    const weak = [];
    for (const el of fields) {
      const s = getComputedStyle(el);
      const bg = behind(el);
      const border = parseFloat(s.borderTopWidth) > 0 ? ratio(rgba(s.borderTopColor), bg) : 0;
      const fill = rgba(s.backgroundColor);
      const filled = fill[3] > 0 ? ratio(fill, bg) : 0;
      if (Math.max(border, filled) < 3) weak.push(`${el.getAttribute("aria-label") || el.name || el.labels?.[0]?.textContent?.trim() || "unnamed"} (${el.type}) border ${border.toFixed(2)}:1`);
    }
    return weak;
  });
const tabbar = (page) => page.locator("nav.ew-tabbar");

let page;
try {
  /* ------------------------------ dashboard (phone) ------------------------------ */
  page = await signIn(STUDENT, PHONE, { isMobile: true, hasTouch: true });
  await page.waitForLoadState("networkidle");
  check("dashboard: greeting is the page H1", await seen(vis(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), / }))));
  const upNext = page.locator("section[aria-labelledby=up-next-h]").filter({ visible: true });
  check("dashboard: one Up next region", (await upNext.count()) === 1, `${await upNext.count()} regions`);
  const comingUp = page.locator("section[aria-labelledby=coming-up-h]").filter({ visible: true });
  check("dashboard: Coming up region with an Open calendar link", (await comingUp.count()) === 1 && (await seen(comingUp.getByRole("link", { name: "Open calendar" }))));
  const upHref = await upNext.locator('a[href^="/student/assignments/"], a[href^="/student/quizzes/"]').first().getAttribute("href").catch(() => null);
  const comingHrefs = await comingUp.locator("li a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  check("dashboard: the Up next item is not repeated in Coming up", !upHref || !comingHrefs.includes(upHref), `up next ${upHref}; coming up ${comingHrefs.length} rows`);
  check(
    "dashboard: focus timer and task list moved off the dashboard",
    (await page.getByLabel("New task").count()) === 0 && (await page.getByRole("heading", { name: "Study timer" }).count()) === 0,
  );
  const cont = upNext.getByRole("link", { name: /^Continue/ });
  if (await cont.count()) {
    const b = await cont.first().boundingBox();
    if (b.y + b.height > 640 - 56) note(`at 360x640 the Up next Continue button ends at ${Math.round(b.y + b.height)} px; the tab bar starts at 584 px (DESIGN_PLAN.md §5.1 wants it on the first screen)`);
  }

  /* ------------------------------ phone tab bar ------------------------------ */
  const items = tabbar(page).locator(":scope > ul > li > a, :scope > ul > li > button");
  const boxes = [];
  for (let i = 0; i < (await items.count()); i++) boxes.push({ label: (await items.nth(i).innerText()).trim(), box: await items.nth(i).boundingBox() });
  check("tab bar: Home, Courses, Calendar, Grades, More", boxes.map((b) => b.label).join(",") === "Home,Courses,Calendar,Grades,More", boxes.map((b) => b.label).join(","));
  const small = boxes.filter(({ box }) => !box || box.width < 44 || box.height < 44 || box.x < 0 || box.x + box.width > PHONE.width + 0.5 || box.y + box.height > PHONE.height + 0.5);
  check("tab bar: every target at least 44x44 px and inside the 360x800 viewport", small.length === 0, small.map((s) => `${s.label} ${JSON.stringify(s.box)}`).join("; "));
  check("tab bar: Home is aria-current on the dashboard", /Home/.test(await tabbar(page).locator('[aria-current="page"]').innerText().catch(() => "")));
  let navOk = true;
  for (const [label, path] of [["Courses", "/student/courses"], ["Calendar", "/student/calendar"], ["Grades", "/student/grades"], ["Home", "/student"]]) {
    await tabbar(page).getByRole("link", { name: label }).click();
    await page.waitForURL((u) => u.pathname === path);
    navOk &&= await page
      .waitForFunction((l) => document.querySelector('nav.ew-tabbar [aria-current="page"]')?.textContent?.includes(l), label, { timeout: 5000 })
      .then(() => true, () => false);
  }
  check("tab bar: Courses, Calendar, Grades and Home navigate and move aria-current", navOk);
  await page.waitForLoadState("networkidle");
  const lastCovered = await page.locator("main a, main button").filter({ visible: true }).last().evaluate((el) => {
    el.scrollIntoView({ block: "end" });
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit && (hit === el || el.contains(hit)) ? null : `${el.textContent.trim().slice(0, 30)} is under ${hit?.closest("nav")?.className.slice(0, 30) ?? hit?.tagName}`;
  });
  check("tab bar: the last control in <main> can scroll clear of the bar", !lastCovered, lastCovered ?? "");

  /* ------------------------------ More sheet ------------------------------ */
  const more = tabbar(page).getByRole("button", { name: "More" });
  await more.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "More" });
  const opened = await seen(sheet, 5000);
  const listed = [];
  for (const l of ["Course catalogue", "Focus timer and tasks", "Whiteboards", "Profile & security"]) if (!(await seen(sheet.getByRole("link", { name: l }), 2000))) listed.push(l);
  if (!(await seen(sheet.getByRole("button", { name: /^Theme/ }), 2000))) listed.push("Theme");
  if (!(await seen(sheet.getByRole("button", { name: "Sign out" }), 2000))) listed.push("Sign out");
  check("More sheet: opens and lists the other pages, the theme and Sign out", opened && listed.length === 0, listed.length ? `missing ${listed.join(", ")}` : "");
  check("More sheet: is modal and takes focus", await page.evaluate(() => { const d = document.querySelector("dialog[open]"); return !!d && d.matches(":modal") && d.contains(document.activeElement); }));
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" }).catch(() => {});
  await page.waitForTimeout(300);
  check(
    "More sheet: Escape closes it and returns focus to More (aria-expanded false)",
    !(await sheet.isVisible()) && (await page.evaluate(() => document.activeElement?.textContent?.trim())) === "More" && (await more.getAttribute("aria-expanded")) === "false",
  );
  await more.click();
  await sheet.getByRole("link", { name: "Focus timer and tasks" }).click();
  await page.waitForURL(/\/student\/tools$/);
  await page.waitForTimeout(300);
  check("More sheet: following a link navigates and closes the sheet", !(await sheet.isVisible()));
  const task = `Design suite task ${Date.now().toString().slice(-5)}`;
  await vis(page.getByLabel("New task")).fill(task);
  await vis(page.getByLabel("New task")).press("Enter");
  check(
    "Tools page: the study timer and the task list still work",
    (await seen(vis(page.getByRole("heading", { name: "Study timer" })))) && (await seen(vis(page.getByText(task)))),
  );
  const weakTools = await weakControlBorders(page);
  check("Tools page: form fields have a 3:1 boundary (WCAG 1.4.11), light", weakTools.length === 0, weakTools.join("; "));

  /* ------------------------------ Continue ------------------------------ */
  await page.goto(`${BASE}/student/courses`);
  const course = await page.locator('a[href^="/student/courses/"]').filter({ hasText: "Data Structures" }).first().getAttribute("href");
  await page.goto(BASE + course);
  await page.waitForLoadState("networkidle");
  const heroContinue = page.locator("header a[href^='#item-']").filter({ visible: true });
  if (await heroContinue.count()) {
    await vis(page.getByRole("tab", { name: /Grades/ })).click();
    const id = (await heroContinue.first().getAttribute("href")).slice(1);
    await heroContinue.first().click();
    const focused = await page.waitForFunction((i) => document.activeElement?.id === i, id, { timeout: 8000 }).then(() => true, () => false);
    await page.waitForTimeout(1500); // let the smooth scroll finish
    const state = await page.evaluate((i) => {
      const el = document.getElementById(i);
      const r = el.getBoundingClientRect();
      return { onScreen: r.top >= 0 && r.bottom <= innerHeight, weekOpen: el.closest("details")?.open !== false, content: document.getElementById("tab-content")?.getAttribute("aria-selected") };
    }, id);
    check("course page: Continue opens Content and the week, focuses the item on screen", focused && state.onScreen && state.weekOpen && state.content === "true", JSON.stringify({ focused, ...state }));
  } else note("course page: no Continue button (every activity done); Continue check skipped");

  await page.goto(`${BASE}/student`);
  await page.waitForLoadState("networkidle");
  const cardLink = page.locator(`a[href^="${course}#item-"]`).filter({ hasText: /^(Continue|Start) ·/ }).filter({ visible: true });
  if (await cardLink.count()) {
    const id = (await cardLink.first().getAttribute("href")).split("#")[1];
    await cardLink.first().click();
    const focused = await page.waitForFunction((i) => document.activeElement?.id === i, id, { timeout: 10000 }).then(() => true, () => false);
    check("dashboard: the course card's Continue link lands on and focuses the item", focused);
  } else note("dashboard: no Continue link on the CS201 card; check skipped");

  /* ------------------------------ completion toggle ------------------------------ */
  await page.goto(BASE + course);
  await page.waitForLoadState("networkidle");
  const box = page.locator('details[open] [role=checkbox][aria-checked="false"]').filter({ visible: true }).first();
  if (await box.count()) {
    const itemId = await box.evaluate((b) => b.closest("li").id);
    // By item id: once ticked, `box` would re-resolve to the next unticked material.
    const summary = page.locator(`details:has(#${itemId}) > summary`);
    const count = async () => (await summary.innerText()).match(/(\d+) of (\d+)/)?.[0];
    const before = await count();
    await box.click();
    const after = await page
      .waitForFunction(([sel, b]) => document.getElementById(sel)?.closest("details")?.querySelector("summary")?.textContent.match(/\d+ of \d+/)?.[0] !== b, [itemId, before], { timeout: 8000 })
      .then(() => count(), () => count());
    check("completion: ticking a material updates the week count", before !== after, `${before} -> ${after}`);
    await page.reload();
    await page.waitForLoadState("networkidle");
    const persisted = await page.locator(`#${itemId} [role=checkbox]`).getAttribute("aria-checked");
    check("completion: the tick survives a reload", persisted === "true");
    // Restore, so a re-run starts from the same state.
    await page.evaluate((i) => { const d = document.getElementById(i).closest("details"); if (d) d.open = true; }, itemId);
    await page.locator(`#${itemId} [role=checkbox]`).click();
    await page.waitForTimeout(1500);
  } else note("completion: no unticked material in the open week; count check skipped");

  /* ------------------------------ sign out from More ------------------------------ */
  await page.goto(`${BASE}/student`);
  await tabbar(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/student"));
  await page.goto(`${BASE}/student`);
  check("More sheet: Sign out ends the session", await page.waitForURL((u) => u.pathname.startsWith("/login"), { timeout: 10000 }).then(() => true, () => false));
  await page.context().close();

  /* ------------------------------ reduced motion ------------------------------ */
  page = await signIn(STUDENT, { width: 1366, height: 900 }, { reducedMotion: "reduce" });
  await page.goto(BASE + course);
  await page.waitForLoadState("networkidle");
  const rbox = page.locator('details[open] [role=checkbox][aria-checked="false"]').filter({ visible: true }).first();
  if (await rbox.count()) {
    const itemId = await rbox.evaluate((b) => b.closest("li").id);
    await rbox.click();
    await page.waitForTimeout(30);
    const long = await page.evaluate(() =>
      document.getAnimations().filter((a) => { const t = a.effect?.getComputedTiming?.() ?? {}; return t.iterations === Infinity || t.duration > 1; }).map((a) => a.animationName || a.transitionProperty),
    );
    check("reduced motion: the completion tick has no running animation", long.length === 0, long.join(", "));
    await page.waitForTimeout(1200);
    // The week may have collapsed (it is no longer the current one): open it to undo the tick.
    await page.evaluate((i) => { const d = document.getElementById(i).closest("details"); if (d) d.open = true; }, itemId);
    await page.locator(`#${itemId} [role=checkbox]`).click();
    await page.waitForTimeout(1200);
  } else note("reduced motion: no unticked material; check skipped");

  /* ------------------------------ desktop and staff ------------------------------ */
  check("desktop: no tab bar at 1366 px", !(await tabbar(page).isVisible()));
  check("desktop: the sidebar links to Focus timer and tasks", await seen(vis(page.locator("aside nav").getByRole("link", { name: "Focus timer and tasks" }))));

  // Focus visible on the assignment file picker (the input itself is transparent).
  await page.goto(BASE + course);
  const lab = await page.locator('a[href^="/student/assignments/"]').filter({ hasText: "Lab 5" }).first().getAttribute("href");
  await page.goto(BASE + lab);
  await page.waitForLoadState("networkidle");
  const file = page.locator('input[type="file"]').first();
  if (await file.count()) {
    const look = () => file.evaluate((el) => {
      const pick = (e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join("|"); };
      const s = getComputedStyle(el);
      return { input: +s.opacity > 0.1 && s.outlineStyle !== "none" ? pick(el) : "invisible", label: el.closest("label") ? pick(el.closest("label")) : "" };
    });
    await page.evaluate(() => document.activeElement?.blur());
    const idle = await look();
    await file.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const focusedOn = await file.evaluate((el) => document.activeElement === el && el.matches(":focus-visible"));
    const active = await look();
    const visible = active.input !== "invisible" || active.label !== idle.label;
    check("assignment: keyboard focus on the file picker is visible (WCAG 2.4.7)", focusedOn && visible, focusedOn ? (visible ? "" : "the input is transparent and its drop zone doesn't change") : "Tab didn't reach the file input");
  }
  await page.context().close();

  page = await signIn("meera.iyer@eduwave.edu", PHONE, { isMobile: true, hasTouch: true, colorScheme: "dark" });
  await page.waitForLoadState("networkidle");
  const weakStaff = await weakControlBorders(page);
  check("instructor dashboard: form fields have a 3:1 boundary (WCAG 1.4.11), dark", weakStaff.length === 0, weakStaff.join("; "));
  check("staff phone: no student tab bar; the menu drawer opens", (await tabbar(page).count()) === 0 && (await vis(page.getByRole("button", { name: "Open menu" })).click().then(() => seen(vis(page.getByRole("button", { name: "Close menu" }))), () => false)));
  await page.context().close();
} catch (err) {
  check("unexpected error", false, err.message.split("\n")[0]);
  if (page) console.log("URL at failure:", page.url());
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
