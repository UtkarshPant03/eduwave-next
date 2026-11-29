# Architecture

eduWave is a single Next.js 16 application: server-rendered React with Server Actions, backed by PostgreSQL. There are no microservices and no client-side data stores.

```
Browser ──HTTPS──▶ reverse proxy (Caddy/Nginx) ──▶ Next.js server ──▶ PostgreSQL
                                                     │
                                                     ├─ optional: SMTP server (email)
                                                     ├─ optional: Ollama (AI, server-side only)
                                                     └─ link-out: Jitsi (video, opens in a new tab)
                                                          optional (5.0): the university's own Jitsi
                                                          ◀── event_sync webhooks (POST /api/live/events/...)
Browser ──WSS───▶ reverse proxy ──▶ whiteboard relay (5.1, optional, `npm run relay`): forwards board messages,
                                    stores nothing; the board is saved through the app's save action
```

**Live classes (5.0).** Without Jitsi token settings, pages link straight to a public Jitsi room, as before. With them, pages link to `GET /live/[id]/join`, which re-checks membership, restrictions and the joining window and redirects to `https://<JITSI_DOMAIN>/<room>?jwt=<token>` (an HS256 token made at that moment, `src/lib/jitsi/token.ts`). The Jitsi server's `event_sync` plugin posts room and occupant events to `/api/live/events/...` (bearer secret); one adapter module (`src/lib/jitsi/event-sync.ts`) turns them into typed events, `src/lib/data/live.ts` stores each once and builds participation intervals, and pure functions (`src/lib/jitsi/participation.ts`) compute minutes and attendance proposals. Nothing a browser sends counts as attendance.

## Whiteboard collaboration (5.1)

SPEC-9 criterion 1 asks for a comparison of Excalidraw's room server with a Yjs relay before choosing one. The facts below come from the projects' own repositories, raw source files, the GitHub API, the npm registry and official documentation, collected on 2026-11-28 (`p3-team/RESEARCH-collab.md` in the team folder has the full notes). Nothing here was load-tested.

| | **A. excalidraw-room** (Excalidraw's own relay) | **B. Yjs relay**: `@y/websocket-server` + `y-websocket` + `y-excalidraw` binding | **B′. Hocuspocus** (another Yjs backend) |
|---|---|---|---|
| Licence | MIT ([repo](https://github.com/excalidraw/excalidraw-room), [package.json](https://raw.githubusercontent.com/excalidraw/excalidraw-room/master/package.json)) | All MIT ([@y/websocket-server](https://registry.npmjs.org/@y/websocket-server), [y-websocket 3.1.0](https://registry.npmjs.org/y-websocket/3.1.0), [yjs](https://registry.npmjs.org/yjs), [y-excalidraw](https://registry.npmjs.org/y-excalidraw)). `y-redis` is AGPL-3.0 ([repo](https://github.com/yjs/y-redis)), so not used | MIT core ([repo](https://github.com/ueberdosis/hocuspocus)); licences of optional extensions not checked |
| Maintenance | Effectively unmaintained: last commit 2023-12-15; issue [#374](https://github.com/excalidraw/excalidraw-room/issues/374) "Status of this project" (2025-05-21) has no maintainer reply. About 150 lines ([src/index.ts](https://raw.githubusercontent.com/excalidraw/excalidraw-room/master/src/index.ts)), so we would own the code anyway | `y-websocket` 3.1.0 (2026-08-06), v4 in release candidates; `@y/websocket-server` 0.1.5 (2026-02-18), whose [README](https://github.com/yjs/y-websocket-server) calls it a basic backend, **not production-ready**, and which depends on a Yjs 14 prerelease; `y-excalidraw` last released 2024-12-10 | Active: v4.9.0 released 2026-11-20 ([releases](https://github.com/ueberdosis/hocuspocus/releases)) |
| Adding authentication | Upstream has none (any client joins any room and broadcasts to it). Socket.IO documents token-on-connect: client `auth` option, server `io.use` middleware, `connect_error` ([middlewares](https://socket.io/docs/v4/middlewares/)) | Check the HTTP `upgrade` request before accepting (only a comment in [server.js](https://raw.githubusercontent.com/yjs/y-websocket-server/main/src/server.js)); no read-only mode, so a view-only user's updates must be filtered by our own code | Built in: `onAuthenticate`, and `connection.readOnly` ([hooks](https://tiptap.dev/docs/hocuspocus/server/hooks)) |
| Persistence | None: the server forwards messages; Excalidraw's own app saves from the client ([Collab.tsx](https://raw.githubusercontent.com/excalidraw/excalidraw/master/excalidraw-app/collab/Collab.tsx)) | A full `Y.Doc` per room in memory; optional `bindState`/`writeState` hooks or an HTTP callback ([utils.js](https://raw.githubusercontent.com/yjs/y-websocket-server/main/src/utils.js)) | `onLoadDocument` / debounced `onStoreDocument` (server-side saving) |
| Resource use | Stateless apart from room membership; Socket.IO memory grows linearly with clients ([memory usage](https://socket.io/docs/v4/memory-usage/), charts only, no per-connection figure); messages capped by `maxHttpBufferSize`, default 1 MB ([options](https://socket.io/docs/v4/server-options/)); no rate limiting upstream | Every open document in memory; **without persistence, documents are never freed** after the last client leaves (`closeConn` in utils.js); no `maxPayload`, so the `ws` default of 100 MiB applies ([ws.md](https://github.com/websockets/ws/blob/master/doc/ws.md)); no rate limiting | Per-document memory like B; rate limiting not checked |
| Fit with Excalidraw | The protocol Excalidraw's own app uses; the client merges with `reconcileElements`, `restoreElements` and `updateScene({ captureUpdate: CaptureUpdateAction.NEVER })`, all exported by 0.18.1 ([index.d.ts](https://unpkg.com/@excalidraw/excalidraw@0.18.1/dist/types/excalidraw/index.d.ts), [API docs](https://plus.excalidraw.com/docs/sdk/excalidraw/api/props/excalidraw-api)) | Needs `y-excalidraw`, which declares `@excalidraw/excalidraw ^0.17.6` only (eduWave uses 0.18.1), or our own binding | Same binding question as B |

**Choice: A, rewritten as an eduWave-owned Socket.IO relay that speaks excalidraw-room's protocol, with Excalidraw's own reconciliation on the client.**
- *Fit:* it uses exactly the APIs Excalidraw 0.18.1 exports for this, without a third-party binding pinned to 0.17.
- *Authentication and view-only:* Socket.IO's documented `auth` / `io.use` flow gives token-on-connect; view-only is enforced by dropping one event type per socket.
- *No state on the relay:* a restart loses nothing; the database stays the source of truth through the existing (debounced) save action.
- *Risks accepted:* upstream is unmaintained (we own about 200 lines of relay instead); merging is per element, last writer wins by version, so two people editing the **same** shape at the same moment can see one edit lost (not a CRDT; acceptable for a classroom board).
- *When to switch:* if the server itself must hold and save the merged board (saves that don't depend on any client), use **Hocuspocus** rather than `@y/websocket-server`, and budget for an Excalidraw 0.18 binding.

**Not confirmed** (kept as assumptions, marked in the code): per-connection memory/CPU of either relay; whether `y-excalidraw` 2.0.12 works with Excalidraw 0.18.1; wire compatibility of a Yjs 14 server with Yjs 13 clients; third-party claims in issue #374 (a Go drop-in with a 5 MB buffer); whether Excalidraw will maintain excalidraw-room or which relay its hosted service runs; Hocuspocus extension licences, its SQLite extension and YHub's licence and maturity; whether Hocuspocus has rate limiting; `restoreElements` line by line in 0.18.1 (the `reconcileElements` rule *was* checked in the 0.18.1 bundle: local wins on higher version, or equal version with a strictly lower `versionNonce`); and whether dropping Excalidraw's room-key encryption is acceptable under university policy (a policy question).

**How it works in eduWave.**
- `src/lib/whiteboard/token.ts`: the app signs a relay token (HS256, `WHITEBOARD_RELAY_SECRET`, 5 minutes) for one board and one user, saying whether they may draw. It is made by a Server Action at connect/renew time, never embedded in a page.
- `src/lib/whiteboard/relay.ts` + `scripts/whiteboard-relay.ts`: the relay. It verifies the token in `io.use`, binds the socket to that board (any other room closes it), drops scene and cursor messages from view-only sockets, stamps cursor names from the token, applies message size, rate and connection limits, closes sockets whose token expired without renewal, and logs only counts.
- `src/components/client/whiteboard-collab.ts`: the browser side (Excalidraw's own collaboration glue is not in the npm package). Remote messages are restored and reconciled; local changes are sent as the elements whose version grew, plus a full scene every 20 s and to newcomers; cursors are volatile messages.
- **Saving:** each editor's client saves its own reconciled scene after a local change; `saveBoard` merges it with the stored scene per element under a row lock (`src/lib/whiteboard/merge.ts`, same rule as `reconcileElements`, deleted elements kept 24 hours). So the stored board is "the per-element last-writer-wins merge of every save", which is what connected clients converge to.
- **Permissions** (`src/lib/whiteboard/permissions.ts`): one pure function decides open / draw / manage for the page, the save action and the token.

## Request path

1. **`src/proxy.ts`** (optimistic): redirects visitors without a session cookie to `/login`. It is not the security boundary.
2. **Page / Server Action / route handler** calls the **Data Access Layer** (`src/lib/auth/dal.ts`):
   - `getCurrentUser` validates the session: the hashed token is looked up and the expiry and the `active` flag are checked.
   - `requireAdmin`, `requireInstructor` and `requireStudent` add the role check and the forced password change.
   - `getActiveUser` is the route-handler variant: it returns null instead of redirecting.
3. **Course access** (`src/lib/access.ts`): `courseForInstructor` (owner), `courseForStudent` (enrolled + published), `courseForMember`. Denial is a 404.
4. **Read layer** (`src/lib/data/*.ts`): typed Drizzle queries per domain. Callers pass an already-authorised user or course.
5. **Write layer** (`src/app/actions/*.ts`): every action validates input (Zod) → authorises → writes, inside a transaction when several rows must agree → notifies.
6. **Database** (`docs/DATABASE.md`): constraints and triggers enforce the academic rules even if steps 2–5 had a bug.

## Directory map

| Path | Purpose |
|---|---|
| `src/db/schema.ts`, `drizzle/` | Schema, constraints, migrations |
| `src/lib/env.ts`, `src/lib/startup-checks.ts`, `src/instrumentation.ts` | Configuration validation and production refusal; structured error logging |
| `src/lib/auth/*` | Sessions, passwords, throttling, Data Access Layer |
| `src/lib/access.ts` | Course-level authorization |
| `src/lib/quiz-engine.ts` | Timer, shuffling, locked finalisation, expired-attempt sweep |
| `src/lib/grading.ts`, `src/lib/data/gradebook.ts` | Grade policy (pure functions) and the gradebook matrix |
| `src/lib/uploads.ts`, `src/app/files/[fileId]/route.ts` | Upload validation (extension, magic bytes, OOXML structure) and access-controlled download |
| `src/lib/audit.ts`, `src/lib/notify.ts` | Audit log (with actor and trusted IP); in-app and email notifications |
| `src/lib/live.ts`, `src/lib/jitsi/*`, `src/lib/data/live.ts` | Live classes: joining window, Jitsi configuration, join tokens, the event_sync adapter (all webhook-format assumptions in one file), participation maths (5.0) |
| `src/lib/whiteboard/*`, `scripts/whiteboard-relay.ts`, `src/components/client/whiteboard-collab.ts` | Whiteboard collaboration (5.1): relay tokens, permissions, the save merge, the relay and its protocol, the browser client |
| `src/app/{admin,instructor,student}` | Role areas; each has `loading.tsx`, `error.tsx` and `not-found.tsx` |
| `src/components/ui.tsx`, `src/app/globals.css` | Design system: tokens and primitives |
| `scripts/` | migrate, seed (development only), create-admin, backup, restore |
| `tests/` | db-integrity, e2e, stability, security, a11y, smtp-catcher |

## Design decisions

| Decision | Reason | Trade-off |
|---|---|---|
| Server Actions instead of a REST API | One codebase, type-safe calls, built-in Origin checks (CSRF) | Action ids are public, so every action must validate and authorise its own input (tested in `tests/security.mjs`). |
| Files stored in PostgreSQL (`bytea`) | Zero extra infrastructure; backups include files | Database size grows with uploads. The download path authorises on metadata before reading the content, so a storage abstraction can later move contents to S3/MinIO without changing callers. |
| PGlite for development | Zero-install teaching labs | One process per data directory; never allowed in production. |
| Partial prerendering (`cacheComponents`) | Fast navigation; static shells | `notFound()` inside a streamed page returns HTTP 200 with `noindex`; the CSP needs `'unsafe-inline'` (see `docs/SECURITY.md`). |
| Database-level integrity | Rules hold regardless of code paths | Schema changes need hand-checked migrations (`docs/DATABASE.md`). |
| Live-class attendance from server webhooks, not the browser (5.0) | Clients can't fake presence; the Jitsi server is the only witness | Depends on a self-hosted Jitsi with the contrib event_sync plugin (static bearer secret, no signing, lost events not replayed); off until D5 provides one. |
| A separate, stateless whiteboard relay (5.1) | Next.js route handlers can't hold WebSockets; a relay without board state can restart freely and keeps the database the source of truth | One more process to run and secure; per-element last-writer-wins merging, not a CRDT; payloads rely on TLS instead of end-to-end encryption. |

## Target module boundaries (modular monolith)

eduWave stays **one deployable application**. Code is organised progressively into domain modules, each owning its schema tables, read queries, Server Actions and authorisation rules. Today, actions are grouped by role (`actions/instructor.ts` spans six domains).

| Domain | Today | Target location |
|---|---|---|
| Identity & access | `lib/auth/*`, `actions/auth.ts`, `access.ts` | `modules/identity` (+ capability map, `can()`) |
| Institution (departments … sections) | — | `modules/institution` (Phase 2) |
| Courses & content | `actions/instructor.ts` (sections, resources, enrolment), `lib/data/courses.ts` | `modules/courses` |
| Assignments | `actions/instructor.ts` + `student.ts` | `modules/assignments` |
| Assessments (quizzes, question bank) | `actions/*`, `quiz-engine.ts`, `data/assessments.ts` | `modules/assessments` |
| Gradebook | `grading.ts`, `data/gradebook.ts` | `modules/gradebook` |
| Attendance | — | `modules/attendance` (Phase 3) |
| Communication | `actions/community.ts`, `notify.ts` | `modules/communication` |
| Live classroom / whiteboard | `live.ts`, `lib/jitsi/*`, `data/live.ts`, `actions/live.ts`, `actions/boards.ts`, `lib/whiteboard/*` | `modules/classroom` |
| AI | `lib/ai.ts`, `api/ai/chat` | `modules/ai` (service interface; Ollama adapter) |

**Moving code.** A domain moves when it is next changed for a feature, with its tests. There is no big-bang refactor, and each move keeps the public action names, so the UI and tests don't change.

**Rule.** A module may call another module only through its exported functions. Pages never query tables directly; they use the module's read functions.
