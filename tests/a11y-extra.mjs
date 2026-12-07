/**
 * Accessibility checks axe-core doesn't do (DESIGN_PLAN.md §4.8, §4.9, §4.11, §7 Phase 0.5).
 * Run from tests/a11y.mjs after the axe scans; each check reports the page and the element.
 *
 *  1. reflow     WCAG 1.4.10 + 1.4.12: at 320 px wide, with the text-spacing overrides and a
 *                Hindi pseudo-locale (a Devanagari word appended to every short label), the
 *                page must not scroll sideways. Tables and code blocks may scroll inside
 *                their own container; the page may not.
 *  2. focus-clip WCAG 2.4.7 / 2.4.13 (spirit): Tab through the page; the focus outline
 *                (box + offset + width) must not be cut off by an ancestor that clips
 *                (overflow other than visible).
 *  3. obscured   WCAG 2.4.11: at 683 x 384 (200% of 1366 x 768) and 320 x 256 (400% of
 *                1280 x 1024), every focused element must be at least partly visible
 *                (elementFromPoint on its centre and corners). Fully hidden fails;
 *                partly hidden is listed as advisory.
 *  4. motion     WCAG 2.3.3 / 2.2.2: under prefers-reduced-motion, no animation may loop
 *                forever or last longer than 1 ms. Probes the global CSS rule with the
 *                app's own animated classes plus whatever runs after a few interactions.
 *  5. focus-contrast  WCAG 2.4.13 / 1.4.11, light AND dark theme: Tab through the page; the
 *                focus indicator (outline, or a box-shadow ring) must be at least 3:1 against
 *                the colour next to it: the surface outside the element for an outset ring,
 *                the element's own fill for an inset ring (negative outline-offset).
 *  6. field-border    WCAG 1.4.11, light AND dark theme: every visible, enabled text field,
 *                select, textarea and file button must show its boundary at 3:1 against
 *                the surface around it (its border, or its fill if that differs enough).
 *                axe-core checks neither 5 nor 6.
 *
 * Known findings that belong to the UI before the redesign are listed in
 * tests/a11y-baseline.json (key -> reason) and reported as "baseline"; anything else fails.
 */
import fs from "node:fs";

const BASELINE = JSON.parse(fs.readFileSync(new URL("./a11y-baseline.json", import.meta.url), "utf8"));
const TAB_STOPS = Number(process.env.A11Y_TAB_STOPS ?? 60);

const TEXT_SPACING = `
  *, *::before, *::after { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }`;

async function signIn(page, base, id) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email or student ID").fill(id);
  await page.getByLabel("Password", { exact: true }).fill("eduwave2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
const hrefOf = (page, prefix, text) => page.locator(`a[href^="${prefix}"]`).filter({ hasText: text }).first().getAttribute("href");

/** Pages per account; the dynamic ones are discovered by link text like tests/a11y.mjs does. */
async function pageList(browser, base) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, base, "24CS1001");
  await page.goto(`${base}/student/courses`);
  const sCourse = await hrefOf(page, "/student/courses/", "Data Structures");
  await page.goto(base + sCourse);
  const sLab = await hrefOf(page, "/student/assignments/", "Lab 5");
  const sQuiz = await hrefOf(page, "/student/quizzes/", "Quiz 1");
  await ctx.close();
  const ictx = await browser.newContext();
  const ipage = await ictx.newPage();
  await signIn(ipage, base, "meera.iyer@eduwave.edu");
  await ipage.goto(`${base}/instructor/courses`);
  const iCourse = await hrefOf(ipage, "/instructor/courses/", "Data Structures");
  await ictx.close();
  return [
    { account: null, paths: ["/", "/login", "/accessibility", "/pseudo-locale"] },
    { account: "24CS1001", paths: ["/student", "/student/courses", sCourse, sLab, sQuiz, "/student/grades", "/student/calendar", "/student/catalog", "/student/tools"] },
    { account: "meera.iyer@eduwave.edu", paths: ["/instructor", iCourse, "/instructor/calendar"] },
    { account: "admin@eduwave.edu", paths: ["/admin", "/admin/users"] },
  ];
}

/** A short, stable description of the focused element (tag, role and visible name). */
const DESCRIBE = `(el) => {
  const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || el.getAttribute("name") || "").replace(/\\s+/g, " ").trim().slice(0, 40);
  const role = el.getAttribute("role");
  return el.tagName.toLowerCase() + (role ? "[role=" + role + "]" : "") + (name ? ' "' + name + '"' : "");
}`;

async function reflow(page) {
  await page.addStyleTag({ content: TEXT_SPACING });
  return page.evaluate(() => {
    // Hindi pseudo-locale: lengthen every short label the way a translation would.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const t = n.textContent.trim();
      const p = n.parentElement;
      if (!p || t.length < 2 || t.length > 30 || p.closest("script,style,noscript,textarea,code,pre")) continue;
      n.textContent = n.textContent + " प्रगति";
    }
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= vw + 1) return [];
    // Report the outermost elements that stick out and aren't inside a scrolling container.
    const out = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= vw + 1) continue;
      let a = el.parentElement, scrolls = false;
      while (a && a !== document.body) {
        const s = getComputedStyle(a);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { scrolls = true; break; }
        a = a.parentElement;
      }
      if (scrolls) continue;
      if (out.some((o) => o.el.contains(el))) continue;
      out.push({ el, right: Math.round(r.right) });
    }
    return out.slice(0, 5).map((o) => `${o.el.tagName.toLowerCase()}.${String(o.el.className).split(" ").slice(0, 3).join(".")} ends at ${o.right}px (viewport ${vw}px)`);
  });
}

/** Tabs through the page and calls `probe` (a function source string) on each focused element. */
async function tabThrough(page, probe, stops = TAB_STOPS) {
  const seen = new Set();
  const results = [];
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const describe = ${DESCRIBE};
      const probe = ${probe};
      return { desc: describe(el), result: probe(el) };
    })()`);
    if (!r) break;
    if (seen.has(r.desc)) { if (seen.size > 3 && [...seen][0] === r.desc) break; continue; }
    seen.add(r.desc);
    if (r.result) results.push(`${r.desc}: ${r.result}`);
  }
  return results;
}

const CLIP_PROBE = `(el) => {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null; // visually hidden (skip links show their own box)
  let grow;
  if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) grow = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
  else if (s.boxShadow !== "none") grow = 2; // ring-2 style indicators
  else return null; // no indicator drawn on the element itself (listed by the manual pass, not here)
  const box = { l: r.left - grow, t: r.top - grow, r: r.right + grow, b: r.bottom + grow };
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    const as = getComputedStyle(a);
    if (as.overflowX === "visible" && as.overflowY === "visible") continue;
    const ar = a.getBoundingClientRect();
    const clip = { l: ar.left + a.clientLeft, t: ar.top + a.clientTop };
    clip.r = clip.l + a.clientWidth;
    clip.b = clip.t + a.clientHeight;
    const cut = [box.l < clip.l - 0.5 && "left", box.t < clip.t - 0.5 && "top", box.r > clip.r + 0.5 && "right", box.b > clip.b + 0.5 && "bottom"].filter(Boolean);
    if (cut.length) return "ring cut on the " + cut.join("/") + " by " + a.tagName.toLowerCase() + "." + String(a.className).split(" ").slice(0, 3).join(".");
  }
  return null;
}`;

const OBSCURED_PROBE = `(el) => {
  const b = el.getBoundingClientRect();
  if (b.width < 4 || b.height < 4) return null;
  // Only the part inside the viewport can be seen (a focused scroll region may be taller than it).
  const r = { left: Math.max(b.left, 0), top: Math.max(b.top, 0), right: Math.min(b.right, innerWidth), bottom: Math.min(b.bottom, innerHeight) };
  if (r.right - r.left < 4 || r.bottom - r.top < 4) return "HIDDEN";
  r.width = r.right - r.left;
  r.height = r.bottom - r.top;
  const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
  let visible = 0;
  for (const [x, y] of pts) {
    const hit = document.elementFromPoint(x, y);
    if (hit && (el === hit || el.contains(hit) || hit.contains(el))) visible++;
  }
  return visible === 0 ? "HIDDEN" : visible < pts.length ? "PARTLY" : null;
}`;

/**
 * Colour helpers injected into the page (as source): any CSS colour -> [r, g, b, a] through a
 * 1x1 canvas (so oklab(), color-mix() results and alpha all work), the effective background
 * behind an element (its own and its ancestors' fills composited), and the WCAG ratio.
 */
const COLOUR_LIB = `
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const g = cv.getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = "rgba(0,0,0,0)"; g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const bgOf = (el) => {
    const layers = [];
    for (let a = el; a; a = a.parentElement) {
      const c = rgba(getComputedStyle(a).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let out = [255, 255, 255, 1];
    for (const l of layers.reverse()) out = over(l, out);
    return out;
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const css = (c) => "rgb(" + c.slice(0, 3).map(Math.round).join(",") + ")";
`;

const FOCUS_CONTRAST_PROBE = `(el) => {
  ${COLOUR_LIB}
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  // The element that draws the indicator: the focused element, or the label card around a
  // native option input (quiz options draw the ring on the label).
  let host = el, s = getComputedStyle(el);
  const drawn = (st) => (st.outlineStyle !== "none" && parseFloat(st.outlineWidth) > 0) || st.boxShadow !== "none";
  if (!drawn(s)) { const l = el.closest("label"); if (l && drawn(getComputedStyle(l))) { host = l; s = getComputedStyle(l); } else return null; }
  let colour, inset;
  if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) {
    colour = s.outlineColor;
    inset = parseFloat(s.outlineOffset) < 0;
  } else {
    // A box-shadow ring. Tailwind stacks several shadows (inset, ring offset, ring, shadow)
    // and the unused ones are transparent, so use the first VISIBLE shadow in the list.
    // (Doubled backslashes: this is source inside a template literal.)
    const shadows = s.boxShadow.split(/,(?![^(]*\\))/);
    // Ring-like only (no blur, a positive spread), so an elevation shadow never passes as one.
    const ringLike = (sh, c) => { const n = sh.replace(c, "").match(/-?[\\d.]+px/g) ?? []; return n.length === 4 && parseFloat(n[2]) === 0 && parseFloat(n[3]) > 0; };
    const shown = shadows.map((sh) => [sh, sh.match(/(rgba?|oklab|oklch|color|lab|lch|hsla?)\\([^)]*\\)/)?.[0]]).find(([sh, c]) => c && rgba(c)[3] > 0 && ringLike(sh, c));
    if (!shown) return "focus indicator is transparent";
    colour = shown[1];
    inset = /\\binset\\b/.test(shown[0]);
  }
  const ring = rgba(colour);
  if (ring[3] === 0) return "focus indicator is transparent";
  const behind = inset ? bgOf(host) : bgOf(host.parentElement ?? host);
  const solid = over(ring, behind);
  const k = ratio(solid, behind);
  return k < 3 ? "focus ring " + k.toFixed(2) + ":1 " + css(solid) + " on " + css(behind) : null;
}`;

/** Every visible, enabled field on the page whose boundary is under 3:1 (WCAG 1.4.11). */
async function fieldBorders(page) {
  return page.evaluate(`(() => {
    ${COLOUR_LIB}
    const out = [];
    const fields = document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=color]), select, textarea');
    for (const el of fields) {
      if (el.disabled) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 4 || b.height < 4 || el.closest("[hidden],[inert]")) continue;
      const st = getComputedStyle(el);
      if (st.visibility === "hidden" || parseFloat(st.opacity) < 0.1) continue;
      // A file input shows its edge on the button part.
      const box = el.type === "file" ? getComputedStyle(el, "::file-selector-button") : st;
      const around = bgOf(el.parentElement ?? el);
      const fill = el.type === "file" ? over(rgba(box.backgroundColor), around) : bgOf(el);
      let best = ratio(fill, around), seen = "fill " + css(fill);
      for (const side of ["Top", "Right", "Bottom", "Left"]) {
        if (box["border" + side + "Style"] === "none" || parseFloat(box["border" + side + "Width"]) <= 0) continue;
        const c = over(rgba(box["border" + side + "Color"]), around);
        const k = ratio(c, around);
        if (k > best) { best = k; seen = "border " + css(c); }
      }
      if (best < 3) {
        const name = (el.getAttribute("aria-label") || el.getAttribute("name") || el.getAttribute("placeholder") || "").slice(0, 30);
        out.push(el.tagName.toLowerCase() + "[" + (el.type || "") + "]" + (name ? ' "' + name + '"' : "") + ": " + seen + " " + best.toFixed(2) + ":1 on " + css(around));
      }
    }
    return [...new Set(out)];
  })()`);
}

async function motion(page) {
  // Interact a little (focus and hover move transitions), then add the app's own animated classes.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.mouse.move(200, 200);
  return page.evaluate(async () => {
    const probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.innerHTML = '<div class="skeleton" style="width:10px;height:10px"></div><div class="animate-spin" style="width:10px;height:10px"></div><div class="animate-pop" style="width:10px;height:10px"></div><div class="animate-pulse" style="width:10px;height:10px"></div><div class="animate-shimmer" style="width:10px;height:10px"></div>';
    document.body.appendChild(probe);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bad = [];
    for (const a of document.getAnimations()) {
      const t = a.effect?.getComputedTiming?.();
      if (!t) continue;
      const target = a.effect.target;
      const what = (a.animationName || a.transitionProperty || "animation") + " on " + (target ? target.tagName.toLowerCase() + "." + String(target.className).split(" ").slice(0, 2).join(".") : "?");
      if (t.iterations === Infinity) bad.push(what + " loops forever");
      else if (typeof t.duration === "number" && t.duration > 1) bad.push(what + " lasts " + Math.round(t.duration) + " ms");
    }
    probe.remove();
    return [...new Set(bad)];
  });
}

export async function runExtraChecks(browser, base) {
  const lists = await pageList(browser, base);
  const found = []; // { check, page, detail, advisory }
  const pathLabel = (p) => p.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":id");

  const configs = [
    { check: "reflow", viewport: { width: 320, height: 640 }, run: async (page) => (await reflow(page)).map((d) => ({ detail: d })) },
    { check: "focus-clip", viewport: { width: 1366, height: 900 }, run: async (page) => (await tabThrough(page, CLIP_PROBE)).map((d) => ({ detail: d })) },
    ...[{ width: 683, height: 384 }, { width: 320, height: 256 }].map((viewport) => ({
      check: `obscured ${viewport.width}x${viewport.height}`,
      viewport,
      run: async (page) =>
        (await tabThrough(page, OBSCURED_PROBE, 40)).map((d) => ({ detail: d.replace(/: (HIDDEN|PARTLY)$/, ""), advisory: d.endsWith("PARTLY") })),
    })),
    { check: "motion", viewport: { width: 1366, height: 900 }, run: async (page) => (await motion(page)).map((d) => ({ detail: d })) },
    // Colour regressions are the redesign's likeliest ones, and they differ per theme.
    ...["light", "dark"].flatMap((theme) => [
      { check: `focus-contrast ${theme}`, theme, viewport: { width: 1366, height: 900 }, run: async (page) => (await tabThrough(page, FOCUS_CONTRAST_PROBE)).map((d) => ({ detail: d })) },
      { check: `field-border ${theme}`, theme, viewport: { width: 1366, height: 900 }, run: async (page) => (await fieldBorders(page)).map((d) => ({ detail: d })) },
    ]),
  ];

  for (const cfg of configs) {
    for (const { account, paths } of lists) {
      const ctx = await browser.newContext({ viewport: cfg.viewport, reducedMotion: "reduce", colorScheme: cfg.theme ?? "light" });
      const page = await ctx.newPage();
      if (account) await signIn(page, base, account);
      for (const p of paths) {
        await page.goto(base + p);
        await page.waitForLoadState("networkidle");
        for (const f of await cfg.run(page)) found.push({ check: cfg.check, page: pathLabel(p), ...f });
      }
      await ctx.close();
    }
  }

  let failures = 0;
  const used = new Set();
  console.log("\nExtra checks (reflow + text spacing + Hindi pseudo-locale, focus clipping, focus obscured, reduced motion, focus and field contrast in both themes):");
  for (const f of found) {
    const key = `${f.check} | ${f.page} | ${f.detail}`;
    const known = BASELINE[key];
    if (known) used.add(key);
    const tag = f.advisory ? "note" : known ? "baseline" : "FAIL";
    if (tag === "FAIL") failures++;
    console.log(`  ${tag.padEnd(8)} ${key}${known ? `  (${known})` : ""}`);
  }
  for (const key of Object.keys(BASELINE).filter((k) => !k.startsWith("$") && !used.has(k))) console.log(`  fixed    ${key}  (remove it from tests/a11y-baseline.json)`);
  console.log(found.length ? `  ${failures} failing, ${found.filter((f) => f.advisory).length} advisory, ${used.size} baseline` : "  No findings.");
  return { failures };
}
