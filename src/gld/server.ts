// Global Legal Desk web server. Built-in node:http, no extra dependencies.
//
//   npm run web               http://127.0.0.1:3000   (data in data/gld.sqlite, persists)
//   npm run web -- --memory   fresh in-memory demo
//   npm run web -- --reset    delete the local database and start again
//
// GLD is served at / with its API at /api/v1. The original module test bench is still
// available at /bench (its API stays at /api/*).

import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { createWebServer } from "../web/server.js";
import { EscalationError, EscalationValidationError } from "../attorney_escalation/index.js";
import { GldError } from "./core.js";
import { handleGldApi } from "./http.js";
import { createPlatform, type Platform, type PlatformOptions } from "./platform.js";
import { seedDemo } from "./seed.js";

export interface GldServerOptions {
  platform: Platform;
  /** Show demo logins and samples (default: on, except in production, where it is refused). */
  demo?: boolean;
  secureCookies?: boolean;
  /** The bench's request handler; defaults to a fresh bench server. `false` turns the bench off (production). */
  bench?: Server | false;
  /** @deprecated Self-service sign-up was removed (accounts are created by a PYNK Admin); ignored. */
  signup?: boolean;
  /** Trust X-Forwarded-For from a reverse proxy (Caddy) for rate limits. */
  trustProxy?: boolean;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), geolocation=(), microphone=(self)",
};

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS, ...headers });
  res.end(JSON.stringify(body));
}

export function createGldServer(options: GldServerOptions): Server {
  const page = () => readFileSync(new URL("./public/index.html", import.meta.url), "utf8");
  const html = page();
  // Demo logins and samples are never served by a production platform.
  if (options.demo && options.platform.runtime.production) throw new Error("Demo mode cannot be enabled in production mode (GLD_MODE=production).");
  const demo = options.demo ?? !options.platform.runtime.production;
  const bench = options.bench === false ? null : (options.bench ?? createWebServer());
  const benchHandler = bench ? (bench.listeners("request")[0] as (req: IncomingMessage, res: ServerResponse) => void) : null;
  const p = options.platform;

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          ...SECURITY_HEADERS,
          "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        });
        res.end(process.env.GLD_DEV ? page() : html);
        return;
      }
      if (req.method === "GET" && /^\/assets\/[a-z0-9_-]+\.(js|css|svg|png)$/.test(url.pathname)) {
        const name = url.pathname.slice(8);
        const fileUrl = new URL(`./public/${name}`, import.meta.url);
        if (!existsSync(fileUrl)) return send(res, 404, { error: "Not found." });
        const type = name.endsWith(".js") ? "text/javascript; charset=utf-8" : name.endsWith(".css") ? "text/css; charset=utf-8" : name.endsWith(".png") ? "image/png" : "image/svg+xml; charset=utf-8";
        res.writeHead(200, { "content-type": type, "cache-control": name.endsWith(".png") ? "public, max-age=86400" : "no-cache", ...SECURITY_HEADERS });
        res.end(readFileSync(fileUrl));
        return;
      }
      if (url.pathname === "/api/v1/health") return send(res, 200, { ok: true });
      if (url.pathname.startsWith("/api/v1/")) {
        const out = await handleGldApi(p, req, url, { demo, secureCookies: options.secureCookies ?? false, trustProxy: options.trustProxy ?? false });
        return send(res, out.status, out.body, out.headers);
      }
      if (req.method === "GET" && url.pathname.startsWith("/files/")) {
        const ctx = p.auth.resolve(cookieOf(req));
        const file = p.vault.download(ctx, url.pathname.slice(7), Number(url.searchParams.get("exp")), url.searchParams.get("sig") ?? "");
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${file.filename.replace(/[^\w.\- ]/g, "_")}"`, "cache-control": "no-store", ...SECURITY_HEADERS });
        res.end(file.text);
        return;
      }
      // The original module test bench.
      if (benchHandler && (url.pathname === "/bench" || url.pathname === "/bench/")) {
        req.url = "/";
        return benchHandler(req, res);
      }
      if (benchHandler && url.pathname.startsWith("/api/")) return benchHandler(req, res);
      send(res, 404, { error: "Not found." });
    } catch (error) {
      const e = asGldError(error);
      if (e) return send(res, e.status, { error: e.message, code: e.code, ...(e.issues ? { issues: e.issues } : {}) });
      console.error(error);
      send(res, 500, { error: "Internal server error." });
    }
  });
}

function cookieOf(req: IncomingMessage): string | undefined {
  const m = (req.headers.cookie ?? "").match(/(?:^|;\s*)gld_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]!) : undefined;
}

export async function startPlatform(options: PlatformOptions & { seed?: boolean } = {}): Promise<Platform> {
  const p = createPlatform(options);
  if (options.seed ?? true) await seedDemo(p);
  return p;
}

/**
 * Errors the API can explain to the user. The attorney-escalation engine raises its own error types
 * for state rules (for example, starting a ticket twice); they become 4xx responses, not 500s.
 */
export function asGldError(error: unknown): GldError | null {
  if (error instanceof GldError) return error;
  if (error instanceof EscalationValidationError) return new GldError("validation", error.message, error.issues);
  if (error instanceof EscalationError) {
    const code = error.code === "not_found" ? "not_found" : error.code === "forbidden" || error.code === "not_assigned" ? "forbidden" : "conflict";
    const friendly = error.code === "invalid_transition" ? friendlyTransition(error.message) : error.message;
    return new GldError(code, friendly);
  }
  return null;
}
function friendlyTransition(message: string): string {
  if (/is (resolved|closed|cancelled)\.?$/.test(message)) return `This ticket is ${/is (\w+)\.?$/.exec(message)![1]}, so it can't be changed any more.`;
  const m = /cannot move from (\w+) to (\w+)/.exec(message);
  if (m && m[1] === m[2]) return `This ticket is already ${m[1]!.replace(/_/g, " ")}.`;
  if (m) return `This ticket is ${m[1]!.replace(/_/g, " ")}, so it can't move to ${m[2]!.replace(/_/g, " ")}.`;
  return message;
}

/** Creates the first admin from GLD_ADMIN_EMAIL / GLD_ADMIN_PASSWORD when no admin exists yet. */
export function bootstrapAdmin(p: Platform, env: NodeJS.ProcessEnv = process.env): string | null {
  if (p.auth.users.list({ status: "admin" }).length) return null;
  const email = env.GLD_ADMIN_EMAIL?.trim();
  const password = env.GLD_ADMIN_PASSWORD ?? "";
  if (!email) throw new Error("No admin account exists. Set GLD_ADMIN_EMAIL and GLD_ADMIN_PASSWORD for the first start.");
  if (password.length < 12) throw new Error("GLD_ADMIN_PASSWORD must be at least 12 characters.");
  p.auth.createUser({ email, name: env.GLD_ADMIN_NAME?.trim() || "GLD Administrator", role: "admin", org_id: null, org_role: null, attorney_id: null, title: "GLD Operations", password });
  return email;
}

/**
 * Whether the law source watcher runs on a timer: GLD_SOURCE_WATCH "on" or "off". Default: on in
 * production mode (UAT and live), off for local development and tests. Admins can always start a
 * check by hand from Law sources.
 */
export function sourceWatchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env.GLD_SOURCE_WATCH?.trim().toLowerCase();
  if (v === "on" || v === "off") return v === "on";
  if (v) throw new Error(`GLD_SOURCE_WATCH="${v}" is not supported; use "on" or "off".`);
  return env.GLD_MODE === "production";
}

/** Checks the sources that are due a few minutes after start, then once a day (each source weekly). */
export function startSourceWatch(platform: Platform, log: (msg: string) => void = console.log): () => void {
  const tick = () => {
    platform.sourceWatch
      .run()
      .then((r) => { if (r.checked) log(`Law sources: ${r.checked} checked, ${r.changed.length} changed, ${r.broken.length} not reachable.`); })
      .catch((e) => console.error("Law source check failed:", e));
  };
  const first = setTimeout(tick, 3 * 60_000);
  const daily = setInterval(tick, 24 * 3_600_000);
  first.unref();
  daily.unref();
  return () => { clearTimeout(first); clearInterval(daily); };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const production = process.env.GLD_MODE === "production";
  const memory = args.includes("--memory");
  const file = process.env.GLD_DB ?? "data/gld.sqlite";
  if (production && (memory || args.includes("--reset"))) throw new Error("--memory and --reset are not allowed in production mode.");
  if (production && !(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET)) throw new Error("Production mode needs GLD_DATA_KEY and GLD_URL_SECRET (32 bytes each, hex).");
  if (args.includes("--reset") && existsSync(file)) {
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
    console.log(`Reset ${file}.`);
  }
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  const platform = await startPlatform({ dbFile: memory ? ":memory:" : file, seed: !production });
  for (const w of platform.runtime.warnings) console.warn(`Warning: ${w}`);
  if (production && platform.ai.active === "gemini") console.warn("Warning: the Gemini free tier is the active AI writer in production mode. Google may use inputs to improve its products; use test data only, or configure a paid provider (ANTHROPIC_API_KEY) before real clients use GLD.");
  if (production) {
    const created = bootstrapAdmin(platform);
    if (created) console.log(`Created the first admin account: ${created}`);
  }
  const watching = sourceWatchEnabled(process.env);
  if (watching) startSourceWatch(platform);
  const server = createGldServer({ platform, demo: !production, secureCookies: production && process.env.GLD_SECURE_COOKIES !== "0", trustProxy: process.env.GLD_TRUST_PROXY === "1", ...(production ? { bench: false as const } : {}) });
  server.listen(port, host, () => {
    console.log(`Global Legal Desk on http://${host}:${port}${production ? "  (production mode)" : "  (bench: /bench)"}`);
    console.log(`Data: ${memory ? "in memory" : file}. AI: ${platform.ai.active === "rules" ? "rules engine (no AI model configured)" : platform.ai.active === "gemini" ? "Gemini" : "Claude"}. Payments: ${platform.runtime.payments}. Law source watcher: ${watching ? "on (daily, each source weekly)" : "off"}. Research agent: ${platform.researchAgent ?? "off (keyword search)"}. Contract review agent: ${platform.contractAgent ?? "off (rules only)"}.`);
  });
  const stop = () => server.close(() => { platform.close(); process.exit(0); });
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
