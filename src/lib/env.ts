/**
 * Environment configuration: one validated source of truth for every setting.
 *
 * Deployment modes (EDUWAVE_ENV):
 * - development  default for `npm run dev`. PGlite, sample data, HTTP all allowed.
 * - local        a production BUILD on one machine (tests, teaching labs, demos):
 *                PGlite and sample data allowed. Must be chosen explicitly.
 * - production   default whenever NODE_ENV=production. Requires PostgreSQL
 *                (DATABASE_URL), an https APP_URL and a complete SMTP config if any
 *                SMTP setting is given; refuses sample accounts (see instrumentation.ts).
 *
 * Secure by default: a production build never silently falls back to the local
 * database or to development settings. Choosing `local` is a deliberate act.
 *
 * Not marked "server-only" because the CLI scripts (migrate, seed, backup) use it too;
 * it is never imported by client components.
 */
import { z } from "zod";

export type DeploymentMode = "development" | "local" | "production";

// Treat empty strings ("DATABASE_URL=" in .env files) as "not set".
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const envSchema = z.object({
  EDUWAVE_ENV: optional(z.enum(["development", "local", "production"])),
  DATABASE_URL: optional(z.string().regex(/^postgres(ql)?:\/\//, "must start with postgres:// or postgresql://")),
  PGLITE_DIR: optional(z.string()),
  APP_URL: optional(z.url({ protocol: /^https?$/ })),
  APP_TIME_ZONE: optional(z.string()),
  TRUSTED_PROXY_HOPS: z.preprocess((v) => (v === "" || v == null ? 0 : v), z.coerce.number().int().min(0).max(5)),
  SMTP_HOST: optional(z.string()),
  SMTP_PORT: optional(z.coerce.number().int().min(1).max(65535)),
  SMTP_USER: optional(z.string()),
  SMTP_PASS: optional(z.string()),
  SMTP_FROM: optional(z.string()),
  OLLAMA_URL: optional(z.url({ protocol: /^https?$/ })),
  OLLAMA_MODEL: optional(z.string()),
  JITSI_DOMAIN: optional(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "must be a host name like meet.example.edu")),
  // 5.0: the university's own Jitsi with token authentication and server events
  // (docs/DEPLOYMENT.md "Self-hosted Jitsi"). All three together, or none.
  JITSI_APP_ID: optional(z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, "must be the Jitsi application id (letters, digits, . _ -)")),
  JITSI_APP_SECRET: optional(z.string().min(32, "must be at least 32 characters (the shared HS256 secret)").max(512)),
  JITSI_EVENTS_SECRET: optional(z.string().min(32, "must be at least 32 characters (the bearer secret of incoming Jitsi events)").max(512)),
  // Token audience (aud). Default "jitsi"; must be in Prosody's asap_accepted_audiences.
  JITSI_AUDIENCE: optional(z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/, "must be a short identifier such as jitsi")),
  // Adds lobby_bypass to staff tokens (only for the contrib token_lobby_bypass module).
  JITSI_STAFF_LOBBY_BYPASS: optional(z.enum(["true", "false"], "must be true or false")),
  // 5.1: the whiteboard relay (docs/DEPLOYMENT.md "Whiteboard relay"). Both, or neither: without
  // them boards work as before (single-user editing and saving, no live collaboration).
  WHITEBOARD_RELAY_URL: optional(z.url({ protocol: /^https?$/, message: "must be the relay's public http(s) address, e.g. https://board.example.edu" })),
  WHITEBOARD_RELAY_SECRET: optional(z.string().min(32, "must be at least 32 characters (the relay token signing secret)").max(512)),
});

export type ServerEnv = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(public problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "EnvError";
  }
}

let cached: ServerEnv | undefined;

/** Parsed and type-checked settings. Throws EnvError listing every malformed value. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) throw new EnvError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  return (cached = parsed.data);
}

export function deploymentMode(): DeploymentMode {
  return serverEnv().EDUWAVE_ENV ?? (process.env.NODE_ENV === "production" ? "production" : "development");
}

/** Problems that make the current settings unsafe for the current mode (empty = OK). */
export function configurationProblems(): string[] {
  let env: ServerEnv;
  try {
    env = serverEnv();
  } catch (err) {
    return err instanceof EnvError ? err.problems : [String(err)];
  }
  if (deploymentMode() !== "production") return [];

  const problems: string[] = [];
  if (!env.DATABASE_URL)
    problems.push("DATABASE_URL is required in production (PostgreSQL). For a single-machine test or lab, set EDUWAVE_ENV=local instead.");
  if (!env.APP_URL) problems.push("APP_URL is required in production (the public https address, used in email links).");
  else if (!env.APP_URL.startsWith("https://")) problems.push("APP_URL must use https:// in production (cookies are Secure-only).");
  const smtp = [env.SMTP_HOST, env.SMTP_USER, env.SMTP_PASS];
  if (smtp.some(Boolean) && !smtp.every(Boolean))
    problems.push("SMTP is partly configured: set SMTP_HOST, SMTP_USER and SMTP_PASS together (or none of them).");
  problems.push(...jitsiProblems(env));
  problems.push(...whiteboardProblems(env));
  if (env.WHITEBOARD_RELAY_URL && !env.WHITEBOARD_RELAY_URL.startsWith("https://"))
    problems.push("WHITEBOARD_RELAY_URL must use https:// in production (relay tokens travel over this connection).");
  return problems;
}

/**
 * A half-configured whiteboard relay (5.1): the address and the secret go together. Production
 * refuses to start otherwise; in development the relay is simply treated as not configured.
 */
export function whiteboardProblems(env: Pick<ServerEnv, "WHITEBOARD_RELAY_URL" | "WHITEBOARD_RELAY_SECRET" | "JITSI_APP_SECRET" | "JITSI_EVENTS_SECRET">): string[] {
  const problems: string[] = [];
  if (Boolean(env.WHITEBOARD_RELAY_URL) !== Boolean(env.WHITEBOARD_RELAY_SECRET))
    problems.push("The whiteboard relay is partly configured: set WHITEBOARD_RELAY_URL and WHITEBOARD_RELAY_SECRET together (or neither, for boards without live collaboration).");
  if (env.WHITEBOARD_RELAY_SECRET && (env.WHITEBOARD_RELAY_SECRET === env.JITSI_APP_SECRET || env.WHITEBOARD_RELAY_SECRET === env.JITSI_EVENTS_SECRET))
    problems.push("WHITEBOARD_RELAY_SECRET must differ from the Jitsi secrets (each secret signs or proves one thing only).");
  return problems;
}

/** Jitsi settings, as read from the environment (see src/lib/jitsi/config.ts). */
export type JitsiEnv = Pick<ServerEnv, "JITSI_DOMAIN" | "JITSI_APP_ID" | "JITSI_APP_SECRET" | "JITSI_EVENTS_SECRET" | "JITSI_AUDIENCE" | "JITSI_STAFF_LOBBY_BYPASS">;

/** Public Jitsi services: they don't accept our tokens and never send us events. */
const PUBLIC_JITSI = /(^|\.)(jit\.si|8x8\.vc)$/i;

/**
 * A half-configured Jitsi setup (5.0). Nothing set = public meet.jit.si links as before;
 * JITSI_DOMAIN alone = links to that server without tokens, as before. The token and event
 * settings must be complete, or none of them. Production refuses to start otherwise; in
 * development the setup is simply treated as not configured (src/lib/jitsi/config.ts).
 */
export function jitsiProblems(env: JitsiEnv): string[] {
  const secrets = [env.JITSI_APP_ID, env.JITSI_APP_SECRET, env.JITSI_EVENTS_SECRET];
  const any = secrets.some(Boolean) || Boolean(env.JITSI_AUDIENCE) || Boolean(env.JITSI_STAFF_LOBBY_BYPASS);
  if (!any) return [];
  const problems: string[] = [];
  if (!secrets.every(Boolean))
    problems.push("Jitsi tokens are partly configured: set JITSI_APP_ID, JITSI_APP_SECRET and JITSI_EVENTS_SECRET together (or none of them, to keep public meet.jit.si links).");
  if (!env.JITSI_DOMAIN) problems.push("JITSI_DOMAIN is required with the Jitsi token settings: the host name of the university's own Jitsi server.");
  else if (PUBLIC_JITSI.test(env.JITSI_DOMAIN))
    problems.push(`JITSI_DOMAIN=${env.JITSI_DOMAIN} is a public Jitsi service: it doesn't accept the university's tokens or send attendance events. Use your own server.`);
  if (env.JITSI_APP_SECRET && env.JITSI_EVENTS_SECRET && env.JITSI_APP_SECRET === env.JITSI_EVENTS_SECRET)
    problems.push("JITSI_EVENTS_SECRET must differ from JITSI_APP_SECRET (the events secret is sent with every event request; the token signing secret must never be sent anywhere).");
  return problems;
}
