/**
 * Whiteboard relay process (5.1): `npm run relay`.
 *
 * A separate Node process because Next.js route handlers can't hold WebSocket connections. Run it
 * next to the app, behind the same reverse proxy with TLS (docs/DEPLOYMENT.md "Whiteboard relay").
 * Settings (src/lib/whiteboard/relay-config.ts):
 *   WHITEBOARD_RELAY_SECRET   required, the same value as the app's (>= 32 characters)
 *   RELAY_HOST / RELAY_PORT   where to listen (default 127.0.0.1:3010, i.e. only the proxy can reach it)
 *   RELAY_ALLOWED_ORIGINS     the app's origin(s); defaults to APP_URL (http://localhost:3000 in development)
 *   RELAY_MAX_MESSAGE_BYTES, RELAY_MAX_CONNECTIONS, RELAY_MAX_PER_BOARD   limits
 *
 * The app enables live collaboration when WHITEBOARD_RELAY_URL and WHITEBOARD_RELAY_SECRET are set;
 * without them boards work exactly as before (single-user editing and saving).
 */
import { createRelay } from "../src/lib/whiteboard/relay";
import { relayConfigFrom } from "../src/lib/whiteboard/relay-config";

const STATS_EVERY_MS = 5 * 60_000;

async function main() {
  const result = relayConfigFrom(process.env);
  if ("problems" in result) {
    console.error(`Whiteboard relay: invalid configuration:\n  - ${result.problems.join("\n  - ")}`);
    process.exit(1);
  }
  const { config } = result;
  const relay = createRelay(config);
  await relay.listen();
  // No secrets, user data or board ids in logs: where it listens, and counts.
  console.log(`[relay] listening on ${config.host}:${config.port} (allowed origins: ${config.allowedOrigins.join(", ")})`);
  const stats = setInterval(() => {
    const s = relay.stats();
    console.log(`[relay] ${s.connections} connection(s) on ${s.boards} board(s)`);
  }, STATS_EVERY_MS);
  stats.unref();

  const stop = (signal: string) => {
    console.log(`[relay] ${signal}: closing`);
    void relay.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}

void main();
