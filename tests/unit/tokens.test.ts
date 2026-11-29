/**
 * Colour-token tests for the "Bright Notebook" design (DESIGN_PLAN.md §4.1-4.3, §7).
 * A port of p3-team/design/tokens/check-tokens.mjs that reads the same JSON, copied into the
 * app as src/lib/tokens.json. A token change can't merge if it breaks any of:
 *  - every text pairing >= 4.5:1 and every UI pairing (borders, rings, bars) >= 3:1 (WCAG 1.4.3, 1.4.11)
 *  - every course solid >= 10 CIEDE2000 from the primary under normal, protan and deutan vision
 *  - every status tint >= 10 CIE76 from the nearest course tint (status never reads as a course)
 *  - the only course pair closer than 10 under CVD is listed in CVD_CONFLICTS (remapped per student)
 *  - globals.css uses exactly the token values (no drift between CSS and JSON)
 * Run: npm run test:unit
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import T from "../../src/lib/tokens.json";
import { COURSE_COLORS, CVD_CONFLICTS, displayColors } from "../../src/lib/course-colors";

type Hex = string;
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lin = (h: Hex) => [1, 3, 5].map((i) => toLin(parseInt(h.slice(i, i + 2), 16) / 255));
const lum = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const ratio = (a: Hex, b: Hex) => {
  const [x, y] = [lum(lin(a)), lum(lin(b))].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const lab = ([r, g, b]: number[]) => {
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
};
const de76 = (a: Hex, b: Hex) => {
  const p = lab(lin(a)), q = lab(lin(b));
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
// Machado, Oliveira & Fernandes (2009), severity 1.0.
const CVD: Record<string, number[][]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const sim = (h: Hex, t: string) => {
  const v = lin(h);
  return CVD[t].map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2])));
};
function de2000([L1, a1, b1]: number[], [L2, a2, b2]: number[]) {
  const r = Math.PI / 180, C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2, C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  let h1 = Math.atan2(b1, a1p) / r, h2 = Math.atan2(b2, a2p) / r;
  if (h1 < 0) h1 += 360;
  if (h2 < 0) h2 += 360;
  const dL = L2 - L1, dC = C2p - C1p;
  let dh = h2 - h1;
  if (C1p * C2p === 0) dh = 0; else if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * r) / 2);
  const Lb = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hb = h1 + h2;
  if (C1p * C2p !== 0) hb = Math.abs(h1 - h2) > 180 ? (h1 + h2 + 360) / 2 : (h1 + h2) / 2;
  const Tt = 1 - 0.17 * Math.cos((hb - 30) * r) + 0.24 * Math.cos(2 * hb * r) + 0.32 * Math.cos((3 * hb + 6) * r) - 0.2 * Math.cos((4 * hb - 63) * r);
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2), SC = 1 + 0.045 * Cbp, SH = 1 + 0.015 * Cbp * Tt;
  const RT = -2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hb - 275) / 25) ** 2)) * r);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}
const cvdDE = (a: Hex, b: Hex, t: string) => de2000(lab(sim(a, t)), lab(sim(b, t)));

const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];
const themes = T.themes as Record<Theme, Record<string, Hex>>;
const courses = T.courses as unknown as Record<string, { label: string; pattern: string } & Record<Theme, { solid: Hex; on: Hex; tint: Hex; ink: Hex }>>;
const courseKeys = Object.keys(courses).filter((k) => !k.startsWith("$"));
const STATUS = ["success", "warning", "danger"];

/** Every pairing the design relies on, with its WCAG minimum (same list as check-tokens.mjs). */
function pairings(theme: Theme) {
  const c = themes[theme];
  const out: [label: string, fg: Hex, bg: Hex, min: number][] = [];
  const surfaces: Record<string, Hex> = { bg: c.background, surface: c.surface, "surface-2": c["surface-2"], panel: c.panel };
  for (const [n, s] of Object.entries(surfaces)) {
    out.push([`foreground on ${n}`, c.foreground, s, 4.5], [`muted on ${n}`, c.muted, s, 4.5], [`accent on ${n}`, c.accent, s, 4.5]);
    out.push([`border-input vs ${n}`, c["border-input"], s, 3], [`ring vs ${n}`, c.ring, s, 3]);
  }
  out.push(
    ["on-primary on primary", c["on-primary"], c.primary, 4.5],
    ["on-primary on primary-hover", c["on-primary"], c["primary-hover"], 4.5],
    ["primary-ink on primary-tint", c["primary-ink"], c["primary-tint"], 4.5],
    ["primary-ink on surface", c["primary-ink"], c.surface, 4.5],
    ["foreground on primary-tint", c.foreground, c["primary-tint"], 4.5],
    ["muted on primary-tint", c.muted, c["primary-tint"], 4.5],
    ["foreground on selection", c.foreground, c.selection, 4.5],
    ["on-sun on sun", c["on-sun"], c.sun, 4.5],
    ["sun-ink on surface", c["sun-ink"], c.surface, 4.5],
    ["border-input vs primary-tint", c["border-input"], c["primary-tint"], 3],
    ["primary vs bg", c.primary, c.background, 3],
    ["primary vs surface", c.primary, c.surface, 3],
    ["primary vs track", c.primary, c.track, 3],
  );
  for (const s of STATUS) {
    out.push(
      [`${s} on surface`, c[s], c.surface, 4.5],
      [`${s} on bg`, c[s], c.background, 4.5],
      [`${s}-ink on ${s}-tint`, c[`${s}-ink`], c[`${s}-tint`], 4.5],
      [`foreground on ${s}-tint`, c.foreground, c[`${s}-tint`], 4.5],
      [`muted on ${s}-tint`, c.muted, c[`${s}-tint`], 4.5],
      [`border-input vs ${s}-tint`, c["border-input"], c[`${s}-tint`], 3],
      [`${s} vs track`, c[s], c.track, 3],
    );
    if (c[`on-${s}`]) out.push([`on-${s} on ${s}`, c[`on-${s}`], c[s], 4.5]);
  }
  for (const k of courseKeys) {
    const p = courses[k][theme];
    out.push(
      [`${k}: on on solid`, p.on, p.solid, 4.5],
      [`${k}: ink on tint`, p.ink, p.tint, 4.5],
      [`${k}: ink on surface`, p.ink, c.surface, 4.5],
      [`${k}: foreground on tint`, c.foreground, p.tint, 4.5],
      [`${k}: muted on tint`, c.muted, p.tint, 4.5],
      [`${k}: solid vs surface`, p.solid, c.surface, 3],
      [`${k}: solid vs track`, p.solid, c.track, 3],
      [`${k}: border-input vs tint`, c["border-input"], p.tint, 3],
    );
  }
  (T.avatars as Record<Theme, Hex[]>)[theme].forEach((a, i) => out.push([`avatar ${i + 1}`, c.foreground, a, 4.5]));
  return out;
}

describe("Bright Notebook tokens", () => {
  it("has the same roles in both themes and 8 course keys matching the database values", () => {
    assert.deepEqual(Object.keys(themes.light).sort(), Object.keys(themes.dark).sort());
    assert.deepEqual([...courseKeys].sort(), [...COURSE_COLORS].sort());
  });

  for (const theme of THEMES) {
    it(`meets WCAG contrast for every pairing (${theme})`, () => {
      const fails = pairings(theme)
        .map(([label, fg, bg, min]) => ({ label, r: ratio(fg, bg), min }))
        .filter((p) => p.r < p.min)
        .map((p) => `${p.label} ${p.r.toFixed(2)} < ${p.min}`);
      assert.deepEqual(fails, []);
    });

    it(`keeps every course solid >= 10 (CIEDE2000) from the primary under CVD (${theme})`, () => {
      const P = themes[theme].primary;
      const close = courseKeys.flatMap((k) =>
        ["normal", "protan", "deutan"].filter((t) => cvdDE(courses[k][theme].solid, P, t) < 10).map((t) => `${k} (${t})`),
      );
      assert.deepEqual(close, []);
    });

    it(`keeps status tints >= 10 (CIE76) from every course tint (${theme})`, () => {
      const close = STATUS.flatMap((s) =>
        courseKeys.filter((k) => de76(themes[theme][`${s}-tint`], courses[k][theme].tint) < 10).map((k) => `${s}/${k}`),
      );
      assert.deepEqual(close, []);
    });
  }

  it("lists every course pair that collapses under CVD in CVD_CONFLICTS", () => {
    const pairs = new Set<string>();
    for (const theme of THEMES)
      for (let i = 0; i < courseKeys.length; i++)
        for (let j = i + 1; j < courseKeys.length; j++) {
          const a = courses[courseKeys[i]][theme].solid, b = courses[courseKeys[j]][theme].solid;
          if (Math.min(...["normal", "protan", "deutan"].map((t) => cvdDE(a, b, t))) < 10) pairs.add([courseKeys[i], courseKeys[j]].sort().join("/"));
        }
    assert.deepEqual([...pairs].sort(), CVD_CONFLICTS.map((p) => [...p].sort().join("/")).sort());
  });

  it("displayColors keeps stored keys unless a course collides under CVD with an earlier one", () => {
    const seed = [{ id: "a", color: "indigo" }, { id: "b", color: "violet" }, { id: "c", color: "amber" }, { id: "d", color: "teal" }];
    assert.deepEqual([...displayColors(seed).values()], ["indigo", "violet", "amber", "teal"]);
    // sky after violet collides (magenta/sky ~8 under protan and deutan): remapped to the first free, non-clashing key.
    const clash = displayColors([{ id: "a", color: "violet" }, { id: "b", color: "sky" }, { id: "c", color: "indigo" }]);
    assert.equal(clash.get("a"), "violet");
    assert.notEqual(clash.get("b"), "sky");
    assert.ok(!["violet", "indigo"].includes(clash.get("b")!), "remapped key is unused by earlier courses");
    assert.equal(clash.get("c"), "indigo");
    // Deterministic, and unknown stored values fall back to indigo as before.
    assert.deepEqual(displayColors([{ id: "x", color: "chartreuse" }]).get("x"), "indigo");
  });

  it("globals.css uses exactly the token values (light, both dark scopes, every course block)", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8").toLowerCase();
    // Each theme block: collect the custom properties it declares.
    const blockAfter = (marker: string) => {
      const i = css.indexOf(marker);
      assert.ok(i >= 0, `missing block ${marker}`);
      return css.slice(i, css.indexOf("}", css.indexOf("{", i)));
    };
    const props = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
    const scopes: [Theme, string][] = [["light", "/* tokens: light */"], ["dark", "/* tokens: dark (os) */"], ["dark", "/* tokens: dark (toggle) */"]];
    const alias: Record<string, string> = { primary: "brand" }; // --brand stays the primary's name in existing classes
    for (const [theme, marker] of scopes) {
      const got = props(blockAfter(marker));
      for (const [role, hex] of Object.entries(themes[theme])) {
        const name = got[role] ? role : alias[role];
        assert.equal(got[name], hex.toLowerCase(), `${marker} --${role}`);
      }
      (T.avatars as Record<Theme, Hex[]>)[theme].forEach((hex, i) => assert.equal(got[`avatar-${i + 1}`], hex.toLowerCase(), `${marker} --avatar-${i + 1}`));
    }
    for (const [theme, marker] of [["light", "/* courses: light */"], ["dark", "/* courses: dark (os) */"], ["dark", "/* courses: dark (toggle) */"]] as [Theme, string][]) {
      const start = css.indexOf(marker);
      assert.ok(start >= 0, `missing ${marker}`);
      const section = css.slice(start, css.indexOf("/* end courses */", start));
      for (const k of courseKeys) {
        const m = section.match(new RegExp(`\\[data-course="${k}"\\][^{]*\\{([^}]*)\\}`));
        assert.ok(m, `${marker}: no rule for ${k}`);
        const got = props(m[1]);
        const want = courses[k][theme];
        assert.deepEqual({ solid: got["c-solid"], on: got["c-on"], tint: got["c-tint"], ink: got["c-ink"] }, Object.fromEntries(Object.entries(want).map(([r, h]) => [r, h.toLowerCase()])), `${marker} ${k}`);
      }
    }
    // Every key has its pattern (the second, non-colour identity cue, DESIGN_PLAN.md §4.3).
    for (const k of courseKeys) assert.match(css, new RegExp(`\\[data-course="${k}"\\] \\{ --c-pat: url\\(`), `no pattern for ${k}`);
  });
});
