/**
 * Performance budget probe (DESIGN_PLAN.md §4.4, §8): LCP, CLS, total transfer and font
 * bytes on a throttled mid-range Android profile (about 4 Mbps down, 114 ms RTT, 4x CPU
 * slowdown, 360 x 800 viewport). Each page is loaded cold (new browser context) RUNS times
 * and the median is reported.
 *
 * This is a measuring tool, not a CI gate: numbers depend on the machine. Record the output
 * before and after a visual change (for example a new font) and compare; the budget is
 * "no more than 10% worse" on LCP and transfer, and <= 100 KB of WOFF2 on a first view.
 *
 *   npm run build && npm start -- -p 3100     (seeded database)
 *   npm run test:perf                         (RUNS=3 by default; JSON=1 prints JSON)
 */
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const RUNS = Number(process.env.RUNS ?? 3);
const PROFILE = { latency: 114, downloadThroughput: (4 * 1024 * 1024) / 8, uploadThroughput: (1 * 1024 * 1024) / 8, cpu: 4 };

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });

// Sign in once without throttling and reuse the session cookie for the student pages.
async function sessionFor(id) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email or student ID").fill(id);
  await page.getByLabel("Password", { exact: true }).fill("eduwave2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto(`${BASE}/student/courses`);
  const course = await page.locator('a[href^="/student/courses/"]').filter({ hasText: "Data Structures" }).first().getAttribute("href");
  await page.goto(BASE + course);
  const quiz = await page.locator('a[href^="/student/quizzes/"]').filter({ hasText: "Quiz 1" }).first().getAttribute("href");
  const state = await ctx.storageState();
  await ctx.close();
  return { state, course, quiz };
}

async function measure(path, state) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: state });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: PROFILE.latency, downloadThroughput: PROFILE.downloadThroughput, uploadThroughput: PROFILE.uploadThroughput });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: PROFILE.cpu });
  // Encoded (on-the-wire) bytes per response, from the protocol (resource timing hides
  // transferSize for some responses).
  const bytes = new Map();
  const urls = new Map();
  cdp.on("Network.responseReceived", (e) => urls.set(e.requestId, { url: e.response.url, type: e.type }));
  cdp.on("Network.loadingFinished", (e) => bytes.set(e.requestId, e.encodedDataLength));
  await page.addInitScript(() => {
    window.__lcp = 0;
    window.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(BASE + path, { waitUntil: "load", timeout: 120_000 });
  await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => {});
  const { lcp, cls } = await page.evaluate(() => ({ lcp: window.__lcp, cls: window.__cls }));
  let total = 0, font = 0;
  for (const [id, n] of bytes) {
    total += n;
    const u = urls.get(id);
    if (u && (u.type === "Font" || /\.woff2?($|\?)/.test(u.url))) font += n;
  }
  await ctx.close();
  return { lcp, cls, total, font };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const s = await sessionFor("24CS1001");
const pages = [
  ["/login", undefined],
  ["/student", s.state],
  [s.course, s.state],
  [s.quiz, s.state],
  ["/student/grades", s.state],
];
const results = [];
for (const [path, state] of pages) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(path, state));
  const r = {
    page: path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ":id"),
    lcpMs: Math.round(median(runs.map((x) => x.lcp))),
    cls: Number(median(runs.map((x) => x.cls)).toFixed(3)),
    transferKB: Math.round(median(runs.map((x) => x.total)) / 1024),
    fontKB: Number((median(runs.map((x) => x.font)) / 1024).toFixed(1)),
  };
  results.push(r);
}
await browser.close();

if (process.env.JSON) console.log(JSON.stringify(results, null, 2));
else {
  console.log(`Profile: ${PROFILE.latency} ms RTT, 4 Mbps down, ${PROFILE.cpu}x CPU, 360x800, cold cache, median of ${RUNS}`);
  console.log("page".padEnd(34) + "LCP ms".padStart(8) + "CLS".padStart(8) + "transfer KB".padStart(13) + "font KB".padStart(10));
  for (const r of results) console.log(r.page.padEnd(34) + String(r.lcpMs).padStart(8) + String(r.cls).padStart(8) + String(r.transferKB).padStart(13) + String(r.fontKB).padStart(10));
}
