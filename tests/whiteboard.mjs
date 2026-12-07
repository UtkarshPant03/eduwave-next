/**
 * 5.1 (SPEC-9 criterion 7): live whiteboard collaboration through a RUNNING relay, in real
 * browsers. Two browser contexts (the instructor and a student) open the same course board:
 * - a stroke drawn by one appears for the other (the relay's frame arrives and the student's
 *   canvas changes);
 * - on a view-only board the student gets no drawing tools, and the relay refuses their edits:
 *   a scene update sent with their own (view-only) token never reaches the instructor, while the
 *   same message with the instructor's token does (control);
 * - an invalid, a tampered (view-only turned into edit) and an expired token are refused by the
 *   relay when presented from the browser (a valid token is accepted: control); another origin
 *   is refused.
 *
 * Needs the app BUILT and started with WHITEBOARD_RELAY_URL and WHITEBOARD_RELAY_SECRET (the CSP's
 * connect-src gets the relay's origin at build time), and `npm run relay` with the same secret,
 * RELAY_PORT matching the URL and RELAY_ALLOWED_ORIGINS = the app's origin. The test reads the
 * same two variables (it signs the EXPIRED token with the secret; use a test-only secret):
 *   WHITEBOARD_RELAY_URL=http://localhost:3010 WHITEBOARD_RELAY_SECRET=<test secret> npm run build
 *   ... RELAY_PORT=3010 RELAY_ALLOWED_ORIGINS=http://localhost:3100 npm run relay &
 *   ... EDUWAVE_ENV=local npm start -- -p 3100 &
 *   BASE_URL=http://localhost:3100 npm run test:whiteboard
 * Uses the seeded CS201 boards; it doesn't change what the other suites check.
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const RELAY = process.env.WHITEBOARD_RELAY_URL;
const SECRET = process.env.WHITEBOARD_RELAY_SECRET;
const PW = "eduwave2026";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const seen = (loc, timeout = 15000) => loc.first().waitFor({ timeout }).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!RELAY || !SECRET) {
  console.error("Set WHITEBOARD_RELAY_URL and WHITEBOARD_RELAY_SECRET (the values the app was built and started with, and the relay uses).");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")).node;
const actionId = (name) => Object.entries(manifest).find(([, v]) => v.exportedName === name)?.[0];
async function callAction(page, name, args, path) {
  const res = await page.request.post(`${BASE}${path}`, {
    headers: { "Next-Action": actionId(name), "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: BASE },
    data: JSON.stringify(args),
    maxRedirects: 0,
  });
  return { status: res.status(), text: await res.text() };
}
/** The relay ticket the app gives this user for this board (the same action the board page calls). */
async function ticketOf(page, boardId, path) {
  const r = await callAction(page, "boardRelayToken", [boardId], path);
  return { token: r.text.match(/"token":"([A-Za-z0-9_.-]+)"/)?.[1] ?? null, edit: r.text.match(/"edit":(true|false)/)?.[1] ?? null };
}

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
/** An HS256 token signed with the relay secret (to build an EXPIRED but otherwise valid one). */
function signed(claims) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url")}`;
}

/**
 * Opens a raw Socket.IO (Engine.IO v4) WebSocket to the relay FROM THE PAGE (the page's origin
 * and CSP apply), presents `token` and reports whether the relay accepted it ("40") or refused
 * it ("44"). If accepted and `board`/`payload` are given, joins the board and sends the payload
 * as a scene broadcast, then stays connected for `holdMs`.
 */
function relayFromPage(page, { token, board = null, payload = null, holdMs = 1500 }) {
  return page.evaluate(
    ({ url, token, board, payload, holdMs }) =>
      new Promise((resolve) => {
        const u = new URL(url);
        const ws = new WebSocket(`${u.protocol === "https:" ? "wss" : "ws"}://${u.host}/socket.io/?EIO=4&transport=websocket`);
        const out = { opened: false, result: null, message: "" };
        const done = () => {
          try {
            ws.close();
          } catch {}
          resolve(out);
        };
        const timer = setTimeout(done, 8000);
        ws.onmessage = (e) => {
          const m = String(e.data);
          if (m === "2") return ws.send("3"); // Engine.IO ping
          if (m.startsWith("0")) {
            out.opened = true;
            return ws.send(`40${JSON.stringify({ token })}`);
          }
          if (m.startsWith("44")) {
            out.result = "refused";
            out.message = m.slice(2, 200);
            clearTimeout(timer);
            return done();
          }
          if (m.startsWith("40")) {
            out.result = "accepted";
            clearTimeout(timer);
            if (board) ws.send(`42${JSON.stringify(["join-room", board])}`);
            if (board && payload) setTimeout(() => ws.send(`42${JSON.stringify(["server-broadcast", board, payload])}`), 400);
            setTimeout(done, holdMs);
          }
        };
        ws.onerror = () => {
          out.message = out.message || "websocket error";
        };
        ws.onclose = () => resolve(out);
      }),
    { url: RELAY, token, board, payload, holdMs },
  );
}

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
/** Signs in a fresh browser context; records every WebSocket frame the page receives. */
async function signIn(identifier) {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  page.frames_ = [];
  page.on("websocket", (ws) => ws.on("framereceived", (f) => page.frames_.push(String(f.payload))));
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email or student ID").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}
const boardHref = async (page, prefix, title) => {
  await page.goto(`${BASE}${prefix}`);
  return page.locator(`a[href^="${prefix}/"]`).filter({ hasText: title }).first().getAttribute("href", { timeout: 15000 });
};
/** The static canvas holds the drawing only (remote cursors are on the interactive canvas). */
const drawingPixels = (page) =>
  page.evaluate(() => {
    const c = document.querySelector("canvas.excalidraw__canvas.static") ?? document.querySelector(".excalidraw canvas");
    return c ? c.toDataURL() : "";
  });
const broadcasts = (page, from = 0) => page.frames_.slice(from).filter((f) => f.startsWith('42["client-broadcast"'));
const element = (id) => ({ id, type: "rectangle", x: 600, y: 300, width: 80, height: 40, angle: 0, version: 1, versionNonce: 7, isDeleted: false, seed: 1, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, boundElements: null, updated: Date.now(), link: null, locked: false });

let meera;
let student;
try {
  /* ------------------------------ relay reachable, origin enforced ------------------------------ */
  const handshake = (origin) => fetch(`${RELAY}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: origin } }).then((r) => r.status, () => 0);
  const [okStatus, evilStatus] = await Promise.all([handshake(BASE), handshake("http://evil.example")]);
  check("the relay is running and answers the app's origin", okStatus === 200, `status ${okStatus}`);
  check("the relay refuses a handshake from another origin", evilStatus >= 400 || evilStatus === 0, `status ${evilStatus}`);

  /* ------------------------------ collaborative board: two browsers ------------------------------ */
  meera = await signIn("meera.iyer@eduwave.edu");
  const collabHref = await boardHref(meera, "/instructor/boards", "Class whiteboard: hashing");
  const collabId = collabHref.split("/").pop();
  await meera.goto(`${BASE}${collabHref}`);
  check("the instructor's course board goes live", await seen(meera.getByText(/Live: (only you|\d+ people)/)));

  student = await signIn("24CS1001");
  await student.goto(`${BASE}/student/boards/${collabId}`);
  const bothLive = (await seen(student.getByText("Live: 2 people"))) && (await seen(meera.getByText("Live: 2 people")));
  check("the student joins the same board: both see 2 people live", bothLive);
  const studentTools = await seen(student.getByTestId("toolbar-freedraw"));
  check("on a collaborative board the student has the drawing tools", studentTools);

  // The instructor draws a freehand stroke; the student's browser receives it and draws it.
  await sleep(1500); // let the newcomer's initial scene settle
  const before = await drawingPixels(student);
  const from = student.frames_.length;
  // Excalidraw's tool is a radio input covered by its icon: click the label, as a user does.
  await meera.locator('label:has([data-testid="toolbar-freedraw"])').click();
  const box = await meera.locator(".excalidraw").first().boundingBox();
  const x0 = box.x + box.width * 0.55;
  const y0 = box.y + box.height * 0.6;
  await meera.mouse.move(x0, y0);
  await meera.mouse.down();
  for (let i = 1; i <= 20; i++) await meera.mouse.move(x0 + i * 8, y0 + Math.sin(i / 2) * 30, { steps: 2 });
  await meera.mouse.up();
  let arrived = false;
  for (let i = 0; i < 40 && !arrived; i++) {
    arrived = broadcasts(student, from).some((f) => f.includes('"SCENE_UPDATE"') && f.includes('"freedraw"'));
    if (!arrived) await sleep(250);
  }
  check("a stroke drawn by the instructor reaches the student's browser through the relay", arrived);
  await sleep(800);
  const after = await drawingPixels(student);
  check("the stroke appears on the student's canvas", before !== "" && after !== "" && before !== after);

  /* ------------------------------ view-only board ------------------------------ */
  const viewHref = await boardHref(meera, "/instructor/boards", "Lecture board: binary search trees");
  const viewId = viewHref.split("/").pop();
  await meera.goto(`${BASE}${viewHref}`);
  await student.goto(`${BASE}/student/boards/${viewId}`);
  await seen(student.getByText(/Live: /));
  await seen(meera.getByText("Live: 2 people"));
  await sleep(1000);
  const toolCount = await student.getByTestId("toolbar-freedraw").filter({ visible: true }).count();
  const rectCount = await student.getByTestId("toolbar-rectangle").filter({ visible: true }).count();
  check("a view-only student gets no drawing tools", toolCount === 0 && rectCount === 0, `freedraw ${toolCount}, rectangle ${rectCount}`);

  const viewTicket = await ticketOf(student, viewId, "/student");
  const meeraTicket = await ticketOf(meera, viewId, "/instructor");
  check("the app issues the student a view-only relay ticket for it", viewTicket.token != null && viewTicket.edit === "false", JSON.stringify(viewTicket.edit));

  // The student's own view-only token: the relay drops the scene update; the instructor never gets it.
  const viewOnlyId = `wb-viewonly-${randomUUID()}`;
  const meeraFrom = meera.frames_.length;
  const sentAsStudent = await relayFromPage(student, { token: viewTicket.token, board: viewId, payload: { type: "SCENE_UPDATE", elements: [element(viewOnlyId)] } });
  await sleep(1500);
  const leaked = broadcasts(meera, meeraFrom).some((f) => f.includes(viewOnlyId));
  check("the relay refuses a view-only student's edit (connected, but the update never reaches the instructor)", sentAsStudent.result === "accepted" && !leaked, `${sentAsStudent.result} ${sentAsStudent.message}, leaked ${leaked}`);
  // Control: the same message with an editor's token does reach the other browser.
  const controlId = `wb-control-${randomUUID()}`;
  const studentFrom = student.frames_.length;
  const sentAsMeera = await relayFromPage(meera, { token: meeraTicket.token, board: viewId, payload: { type: "SCENE_UPDATE", elements: [element(controlId)] } });
  let controlArrived = false;
  for (let i = 0; i < 20 && !controlArrived; i++) {
    controlArrived = broadcasts(student, studentFrom).some((f) => f.includes(controlId));
    if (!controlArrived) await sleep(250);
  }
  check("control: the same update with the instructor's token reaches the student", sentAsMeera.result === "accepted" && controlArrived, `${sentAsMeera.result} ${sentAsMeera.message}`);

  /* ------------------------------ bad tokens, presented from the browser ------------------------------ */
  const invalid = await relayFromPage(student, { token: "not-a-token" });
  check("an invalid token is refused by the relay (from the browser)", invalid.opened && invalid.result === "refused", `${invalid.result} ${invalid.message}`);
  const missing = await relayFromPage(student, { token: undefined });
  check("a connection without a token is refused", missing.opened && missing.result === "refused", `${missing.result} ${missing.message}`);
  // The student's view-only token with "edit" switched to true: the signature no longer matches.
  const [h, body, sig] = viewTicket.token.split(".");
  const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const tampered = await relayFromPage(student, { token: `${h}.${b64({ ...claims, edit: true })}.${sig}` });
  check("a tampered token (view-only changed to edit) is refused", tampered.opened && tampered.result === "refused", `${tampered.result} ${tampered.message}`);
  const now = Math.floor(Date.now() / 1000);
  const expiredToken = signed({ ...claims, iat: now - 600, nbf: now - 630, exp: now - 300 });
  const expired = await relayFromPage(student, { token: expiredToken });
  // Control for the signer: the same claims signed the same way but still valid are accepted, so the
  // refusal above is about the expiry (the relay doesn't tell the client why: always "unauthorized").
  const validSigned = await relayFromPage(student, { token: signed({ ...claims, iat: now, nbf: now - 30, exp: now + 240 }), holdMs: 200 });
  check("an expired token (correctly signed) is refused by the relay (from the browser)", expired.opened && expired.result === "refused" && validSigned.result === "accepted", `expired: ${expired.result} ${expired.message}; same signer, not expired: ${validSigned.result}`);
  const fresh = await relayFromPage(student, { token: (await ticketOf(student, viewId, "/student")).token, holdMs: 200 });
  check("control: a fresh valid token from the app is accepted", fresh.result === "accepted", `${fresh.result} ${fresh.message}`);
} catch (err) {
  check("unexpected error", false, err.message.split("\n")[0]);
  for (const p of [meera, student]) if (p) console.log("URL at failure:", p.url());
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
