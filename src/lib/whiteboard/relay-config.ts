/**
 * Settings of the whiteboard relay process (5.1, scripts/whiteboard-relay.ts). Pure: takes the
 * environment as a record, so it is unit-tested without process.env. docs/DEPLOYMENT.md
 * ("Whiteboard relay") explains each setting.
 */
import { z } from "zod";

export type RelayConfig = {
  secret: string;
  host: string;
  port: number;
  /** Browser origins allowed to connect (the app's public origin). */
  allowedOrigins: string[];
  /** Largest single message (Socket.IO maxHttpBufferSize). A message above it closes the socket. */
  maxMessageBytes: number;
  maxConnections: number;
  maxPerBoard: number;
};

const int = (min: number, max: number, fallback: number) =>
  z.preprocess((v) => (v === "" || v == null ? fallback : v), z.coerce.number().int().min(min).max(max));

const schema = z.object({
  WHITEBOARD_RELAY_SECRET: z.string("WHITEBOARD_RELAY_SECRET is required (the same value as the app's).").min(32, "WHITEBOARD_RELAY_SECRET must be at least 32 characters.").max(512),
  RELAY_HOST: z.preprocess((v) => (v === "" || v == null ? "127.0.0.1" : v), z.string().min(1)),
  RELAY_PORT: int(1, 65535, 3010),
  RELAY_ALLOWED_ORIGINS: z.string().optional(),
  APP_URL: z.string().optional(),
  // Must fit the largest board (2 MB scene, images included) plus the message envelope.
  RELAY_MAX_MESSAGE_BYTES: int(100_000, 10_000_000, 2_500_000),
  RELAY_MAX_CONNECTIONS: int(1, 100_000, 2000),
  RELAY_MAX_PER_BOARD: int(2, 5000, 200),
  EDUWAVE_ENV: z.string().optional(),
  NODE_ENV: z.string().optional(),
});

function origin(value: string): string | null {
  try {
    const u = new URL(value.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

export function relayConfigFrom(env: Record<string, string | undefined>): { config: RelayConfig } | { problems: string[] } {
  const parsed = schema.safeParse(env);
  if (!parsed.success) return { problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const e = parsed.data;
  const production = (e.EDUWAVE_ENV ?? (e.NODE_ENV === "production" ? "production" : "development")) === "production";
  const listed = e.RELAY_ALLOWED_ORIGINS ? e.RELAY_ALLOWED_ORIGINS.split(",").filter((s) => s.trim()) : e.APP_URL ? [e.APP_URL] : production ? [] : ["http://localhost:3000"];
  const allowedOrigins = listed.map(origin);
  const problems: string[] = [];
  if (allowedOrigins.length === 0) problems.push("RELAY_ALLOWED_ORIGINS (or APP_URL) is required in production: the app's public origin, e.g. https://lms.example.edu.");
  if (allowedOrigins.some((o) => o === null)) problems.push("RELAY_ALLOWED_ORIGINS must be a comma-separated list of http(s) origins.");
  if (production && allowedOrigins.some((o) => o && !o.startsWith("https://"))) problems.push("In production the allowed origins must use https://.");
  if (problems.length) return { problems };
  return {
    config: {
      secret: e.WHITEBOARD_RELAY_SECRET,
      host: e.RELAY_HOST,
      port: e.RELAY_PORT,
      allowedOrigins: allowedOrigins as string[],
      maxMessageBytes: e.RELAY_MAX_MESSAGE_BYTES,
      maxConnections: e.RELAY_MAX_CONNECTIONS,
      maxPerBoard: e.RELAY_MAX_PER_BOARD,
    },
  };
}
