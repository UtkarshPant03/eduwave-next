# Deployment

Everything below uses free, open-source software. Nothing requires a paid service.

## Modes (`EDUWAVE_ENV`)

| Mode | When | Database | Sample data | HTTPS |
|---|---|---|---|---|
| `development` | `npm run dev` (default) | PGlite | allowed | not needed |
| `local` | a production build on one machine: tests, labs, demos | PGlite or PostgreSQL | allowed | not needed |
| `production` | the default whenever `NODE_ENV=production` | **PostgreSQL required** | **refused** | **required** (`APP_URL=https://…`) |

**Production is secure by default.** The server refuses to start with an unsafe configuration and prints why. It never silently falls back to the local database.

## Requirements

| Component | Minimum |
|---|---|
| Node.js | 20 or newer (tested on 22) |
| PostgreSQL | 15 or newer (tested on 17 and 18) |
| Reverse proxy | Nginx or Caddy, for HTTPS |
| Sizing | One app server with 2 vCPU / 4 GB RAM is comfortable for a department of a few thousand students. Files are stored in PostgreSQL, so size its disk for uploads (8 MB cap per file). |

## Production install

The example uses Ubuntu, Caddy and systemd. Any equivalent works.

```bash
# 1. Database (as postgres)
createuser --pwprompt eduwave_app
createdb --owner eduwave_app eduwave

# 2. App
git clone https://github.com/<you>/eduwave-next.git /opt/eduwave && cd /opt/eduwave
npm ci
cp .env.production.example /etc/eduwave/eduwave.env   # fill in real values; chmod 600
set -a; . /etc/eduwave/eduwave.env; set +a
npm run build
npm run db:migrate
npm run create-admin -- it.office@example.edu "Office of Academic IT"   # prints a one-time password
```

```ini
# /etc/systemd/system/eduwave.service
[Unit]
Description=eduWave LMS
After=network.target

[Service]
WorkingDirectory=/opt/eduwave
EnvironmentFile=/etc/eduwave/eduwave.env
ExecStart=/usr/bin/npm start -- -p 3000
User=eduwave
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```caddyfile
# /etc/caddy/Caddyfile: automatic HTTPS (Let's Encrypt, free)
lms.example.edu {
  reverse_proxy 127.0.0.1:3000
}
```

Set `TRUSTED_PROXY_HOPS=1` when exactly one proxy (Caddy or Nginx) sits in front of the app.

**Never run `npm run db:seed` in production.** It refuses, and the app also refuses to start if the sample accounts exist.

## Updating

```bash
npm run db:backup                     # always first
git pull && npm ci && npm run build
npm run db:migrate                    # stops without changes if existing data violates a new rule (see docs/DATABASE.md)
systemctl restart eduwave
```

## Backups

- **Schedule:** run `npm run db:backup` nightly with cron or systemd timers. It needs the free PostgreSQL client tools (`pg_dump`).
- **Copy off the server:** a backup on the same disk is lost with the disk.
- **Test it:** restore on a spare machine once per term. Details are in `docs/DATABASE.md`.

## Optional services

| Service | How to enable | Notes |
|---|---|---|
| Email (SMTP) | Set `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS`. | Any SMTP server works. |
| Video (Jitsi) | Self-host Jitsi and set `JITSI_DOMAIN`; add the token and event settings for moderated classes and attendance capture. | See "Self-hosted Jitsi" below. Off by default (public meet.jit.si links). |
| AI (Ollama) | Set `OLLAMA_URL` **before building**. | The navigation is prerendered at build time. |

## Self-hosted Jitsi (live classes with tokens and attendance capture, 5.0)

**Status: built and tested locally with fake events only. eduWave has never been connected to a real Jitsi server** (decision D5 is open: the university has none yet). Everything below comes from the official Jitsi documentation and from reading the Prosody plugin source code on 2026-11-28 (`jitsi/jitsi-meet` `master` at commit `f6e06d3a`, and `jitsi-contrib/prosody-plugins` `main`). Plugin code changes over time: check the files installed on your server against the sources before relying on them. Points that could not be confirmed are listed at the end of this section and marked as assumptions in the code.

### What you get

| Setting | Live classes |
|---|---|
| Nothing set (default) | Public `meet.jit.si` links, as before 5.0. No tokens, no moderation, no attendance capture. |
| `JITSI_DOMAIN` only | Links to your server without tokens, as before 5.0. |
| `JITSI_DOMAIN` + `JITSI_APP_ID` + `JITSI_APP_SECRET` + `JITSI_EVENTS_SECRET` | The server makes the join link at click time with a signed token (enrolled students and course staff only, inside the joining window, one room, course staff as moderators), and your Jitsi server reports who joined and left, so staff get a session history and an attendance proposal. |

Production refuses to start with a half-configured setup (some but not all of the three secrets, no `JITSI_DOMAIN`, a public Jitsi service as `JITSI_DOMAIN`, or the same value for both secrets).

### eduWave settings

```ini
JITSI_DOMAIN=meet.example.edu                 # your Jitsi host name (lower case)
JITSI_APP_ID=eduwave                          # = Prosody app_id; tokens carry it as iss
JITSI_APP_SECRET=<64 random characters>       # = Prosody app_secret (HS256 key); never sent anywhere
JITSI_EVENTS_SECRET=<other 64 random chars>   # = the bearer secret in event_sync's api_headers
# JITSI_AUDIENCE=jitsi                        # optional; = the token's aud; put it in asap_accepted_audiences
# JITSI_STAFF_LOBBY_BYPASS=true               # optional; only with the contrib token_lobby_bypass module (see Lobby)
```

Generate secrets with e.g. `openssl rand -hex 32`. Restart eduWave after changing them.

### 1. Jitsi with token authentication

Install Jitsi Meet from the official Debian/Ubuntu packages (Jitsi handbook, devops guide), then the `jitsi-meet-tokens` package, which asks for an "Application ID" and an "Application Secret" (use `JITSI_APP_ID` and `JITSI_APP_SECRET`). It writes the token settings into Prosody ([handbook: token authentication](https://jitsi.github.io/handbook/docs/devops-guide/token-authentication), [lib-jitsi-meet `doc/tokens.md`](https://github.com/jitsi/lib-jitsi-meet/blob/master/doc/tokens.md)). The resulting Prosody configuration should look like this; set the accepted issuer and audience **explicitly** (the code's audience default is `'*'`, and the token documentation asks you to set both):

```lua
VirtualHost "meet.example.edu"
    authentication = "token"
    app_id = "eduwave"                    -- JITSI_APP_ID
    app_secret = "<JITSI_APP_SECRET>"
    allow_empty_token = false             -- see the note below
    asap_accepted_issuers = { "eduwave" }
    asap_accepted_audiences = { "jitsi" } -- JITSI_AUDIENCE (default jitsi)

Component "conference.meet.example.edu" "muc"
    modules_enabled = { "token_verification"; "token_affiliation"; }
```

- `allow_empty_token`: the verifier code refuses a connection without a token unless this is true; the token documentation describes the option differently (tokens checked only when supplied). Check on your version that a connection without a token is refused.
- Authentication must stay **disabled in `jicofo.conf`** while token authentication is on ([handbook](https://jitsi.github.io/handbook/docs/devops-guide/token-authentication)).
- **Do not configure the guest (`anonymousdomain`) VirtualHost**: every participant must bring a token ([tokens.md](https://github.com/jitsi/lib-jitsi-meet/blob/master/doc/tokens.md)).
- **Do not enable `muc_allowners`**: it makes every token holder a moderator ([source](https://github.com/jitsi/jitsi-meet/blob/master/resources/prosody-plugins/mod_muc_allowners.lua)).
- **Moderators.** eduWave gives course staff `context.user.affiliation = "owner"` and students `"member"`. The official [`mod_token_affiliation`](https://github.com/jitsi/jitsi-meet/blob/master/resources/prosody-plugins/mod_token_affiliation.lua) turns `owner` into moderator rights. If your Jitsi packages don't ship it (not confirmed, see below), use the contrib [`token_affiliation_legacy`](https://github.com/jitsi-contrib/prosody-plugins/tree/main/token_affiliation_legacy) instead, which reads the same `affiliation` values; its README also says to set `wait_for_host_disable_auto_owners = true` and to turn off Jicofo's auto-owner (`hocon -f /etc/jitsi/jicofo/jicofo.conf set jicofo.conference.enable-auto-owner false`), so that the first person in the room (possibly a student) doesn't become moderator.

**The token eduWave signs** (HS256 with `JITSI_APP_SECRET`; code: `src/lib/jitsi/token.ts`):

| Claim | Value | Why |
|---|---|---|
| `iss` | `JITSI_APP_ID` | Must be in `asap_accepted_issuers`. |
| `aud` | `JITSI_AUDIENCE` (default `jitsi`), a single string | Must be in `asap_accepted_audiences`; compared with `==`, so never an array. |
| `sub` | `JITSI_DOMAIN`, lower case | With `room`, restricts the token to one room on this domain. |
| `room` | the live class's room name, lower case | One room only (never `*`); Prosody lower-cases room names. |
| `exp` | scheduled end + 15 minutes | The verifier checks it only if present and allows no clock difference, so eduWave always sends it. |
| `nbf` / `iat` | now − 60 s / now | No clock-skew allowance exists, so `nbf` is set a minute in the past. |
| `context.user` | `id` (eduWave user id), `name`, `affiliation` (`owner` for staff, `member` for students) | All strings, as the token documentation requires. No email. The `id` is what the events below report back. |

The browser opens `https://<JITSI_DOMAIN>/<room>?jwt=<token>` (the documented URL parameter). The link is made by `GET /live/<id>/join` when the user clicks; it is never part of a page. Keep the Jitsi and eduWave clocks synchronised (NTP): a token made by a server whose clock runs more than a minute ahead is "not yet valid".

### 2. Lobby (server configuration, not eduWave code)

The lobby lets moderators admit people one by one. It is configured on the Jitsi server ([`mod_muc_lobby_rooms.lua` header](https://github.com/jitsi/jitsi-meet/blob/master/resources/prosody-plugins/mod_muc_lobby_rooms.lua); [handbook token setup](https://jitsi.github.io/handbook/docs/devops-guide/token-authentication)):

```lua
VirtualHost "meet.example.edu"
    modules_enabled = { "muc_lobby_rooms"; "persistent_lobby"; }
    lobby_muc = "lobby.meet.example.edu"
    main_muc  = "conference.meet.example.edu"

Component "lobby.meet.example.edu" "muc"
    storage = "memory"
    muc_room_cache_size = 1000
    restrict_room_creation = true
    muc_room_locking = false
    muc_room_default_public_jids = true

Component "conference.meet.example.edu" "muc"
    modules_enabled = { "token_verification"; "token_affiliation"; "token_lobby_bypass"; "muc_wait_for_host"; }
```

- A moderator turns the lobby on in the meeting (it makes the room members-only); waiting people appear to moderators, who admit or reject them.
- **With the lobby on, a moderator token alone does not get staff past the lobby**: the official affiliation module only upgrades users who were admitted or let through by a bypass plugin. Install the contrib [`token_lobby_bypass`](https://github.com/jitsi-contrib/prosody-plugins/tree/main/token_lobby_bypass) module and set `JITSI_STAFF_LOBBY_BYPASS=true`, so staff tokens carry `context.user.lobby_bypass: true`. This is a **boolean**, while the token documentation says `context.user` fields must be strings; whether that breaks other modules on your version is **not confirmed**, so the setting is off by default. Test it with one staff account first.
- To have the lobby on in every class from the start, the contrib [`lobby_autostart`](https://github.com/jitsi-contrib/prosody-plugins/tree/main/lobby_autostart) module exists; its README warns to enable a moderator bypass first, or everyone is stuck in the lobby.
- `muc_wait_for_host` makes participants wait until a host (an authenticated user) joins. How it and `persistent_lobby` behave with JWT moderators was not read from source.

### 3. Participant events → attendance

Install the jitsi-contrib [`event_sync`](https://github.com/jitsi-contrib/prosody-plugins/tree/main/event_sync) plugin ([README](https://github.com/jitsi-contrib/prosody-plugins/blob/main/event_sync/README.md), [source](https://github.com/jitsi-contrib/prosody-plugins/blob/main/event_sync/mod_event_sync_component.lua)): copy `mod_event_sync_component.lua` to `/usr/share/jitsi-meet/prosody-plugins/` and add a component, then restart Prosody:

```lua
Component "esync.meet.example.edu" "event_sync_component"
    muc_component = "conference.meet.example.edu"
    breakout_component = "breakout.meet.example.edu"
    api_prefix = "https://lms.example.edu/api/live"     -- your APP_URL + /api/live
    api_headers = { ["Authorization"] = "Bearer <JITSI_EVENTS_SECRET>"; }
    api_retry_count = 3                                  -- (the header comment says retry_count; the code reads api_retry_count)
    include_user_info = false
    include_presence_fallback = false                    -- keep off: names from presence are user-controlled
```

The plugin then POSTs JSON to `https://lms.example.edu/api/live/events/room/created`, `/room/destroyed`, `/occupant/joined` and `/occupant/left`. eduWave:

- answers **404** unless the four settings are complete, **401** without the exact bearer secret (compared in constant time), **404** for a room that isn't a live class, **400** for a malformed body (none of these are retried by the plugin), **200** otherwise;
- stores each event **once**: the plugin sends no event id, so eduWave builds a key from event kind, meeting id (or room), breakout room, occupant JID and the event's own times. Retries and replays change nothing;
- identifies people by `occupant.id`, which is the token's `context.user.id` (the eduWave user id), never by the display name; only members of the course are counted;
- doesn't depend on arrival order ("left" carries the join time too), and fills a lost "left" from the room-destroyed event's list of all occupants;
- counts time in breakout rooms (moves arrive as left/joined pairs) and merges overlapping connections; time in the lobby isn't reported by the plugin and doesn't count.

**The plugin's only authentication is that static header**: no signature, no timestamp, no nonce. Use HTTPS for `api_prefix`, keep `JITSI_EVENTS_SECRET` private (it is stored in the Prosody configuration: protect that file), and rotate it if it leaks. If the eduWave server is reachable only from the Jitsi server for `/api/live/`, restrict that path in the reverse proxy as well.

**Lost events.** The plugin retries only on connection failure or HTTP 5xx (3 times, 1 s apart); timeouts are dropped, and nothing survives a Prosody restart. A lost room-destroyed event leaves the last interval open: it is counted up to the class's scheduled end plus 15 minutes and shown as "estimated". Older copies of the plugin send no `meeting_id`; the room JID is used instead.

**Testing without a Jitsi server.** Start eduWave with test values for the four settings and run `npm run live:fake-events -- --room <room shown on the live class's history page> --join <user id>@0-45 ...` (options in `scripts/live-fake-events.ts`); `--duplicate` and `--shuffle` show that repeats and arrival order don't matter.

### Not confirmed (assumptions, marked in the code)

1. Whether the official `mod_token_affiliation` ships in the stable Debian packages (its import commit says "Intended for testing purposes"). Fallback: contrib `token_affiliation_legacy`.
2. Whether a boolean `context.user.lobby_bypass` causes errors in other modules (the token docs say all `context.user` fields must be strings).
3. What happens to a meeting that is already running when the token's `exp` passes (a reconnect afterwards is probably refused).
4. Whether `exp` is mandatory (the library checks it only if present; eduWave always sends it).
5. That an array `aud` fails (inferred from `==`; eduWave sends a string).
6. Whether any clock-skew leeway exists anywhere (none was found; eduWave sets `nbf` a minute in the past).
7. Jicofo's `enable-auto-owner` default, and whether the official affiliation module needs it disabled.
8. How `muc_wait_for_host` and `persistent_lobby` behave with JWT moderators.
9. Whether `occupant_jid` changes when a user reconnects (eduWave merges by user id, so either way is handled).
10. Whether missing `name`, `email` and `id` are omitted or sent as `null` (both are accepted).
11. That the plugin's timestamps (Lua `os.time()`) are Unix epoch seconds (values in milliseconds are refused).
12. docker-jitsi-meet environment-variable equivalents (not researched).
13. Other webhook mechanisms, such as 8x8 JaaS's signed webhooks (not researched; they don't apply to a self-hosted Prosody).

## Production checklist

| Check | Requirement |
|---|---|
| Database | `EDUWAVE_ENV=production` and a `DATABASE_URL` pointing at PostgreSQL with a dedicated role. |
| Address | `APP_URL` uses `https://`, and the proxy terminates TLS. |
| Client IPs | `TRUSTED_PROXY_HOPS` matches the number of proxies you run. |
| Accounts | The first admin was created with `create-admin`, and no sample data exists. |
| Backups | Nightly, copied off-site, with a tested restore. |
| Server | OS packages are updated, and the database port is not exposed to the internet. |
| CI | Green on the deployed commit (`.github/workflows/ci.yml`). |
| Jitsi (if used) | All four `JITSI_*` settings or none; HTTPS for the event endpoint; NTP on both servers; a test class joined by one student and one staff account before term. |

## Not provided (yet)

- **Docker image:** not provided, because no Docker environment was available to test one. The systemd steps above are verified only to the extent described in `docs/TESTING.md`.
- **Horizontal scaling:** several app instances can share one PostgreSQL database. Sessions and rate limits live in the database, so no sticky sessions are needed. This has not been load-tested.
