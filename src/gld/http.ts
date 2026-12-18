// GLD HTTP API (/api/v1). Session cookie auth; every route checks the role, and services
// enforce organisation isolation. Mutating requests must carry `X-GLD-Request: 1` (a
// header a cross-site form cannot set), on top of the SameSite=Strict cookie.

import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { GldError, parse, requireRole, requireUser, type Ctx } from "./core.js";
import { LEGAL_AREA_LABELS, GLD_LEGAL_AREAS, supportedCountry } from "./model.js";
import type { Platform } from "./platform.js";
import { DEMO_LOGINS, DEMO_PASSWORD, SAMPLE_TERMINATION_LETTER, SAMPLE_VOICE_NOTE } from "./seed.js";
import { ProfileInputSchema } from "./services/attorneys.js";
import { DOC_KIND_LABELS } from "./services/vault.js";
import { extractText } from "./services/extract.js";
import { COUNTRY_LAW, compareCountries } from "./services/country_law.js";
import { loadSgKnowledge } from "./knowledge/sg_kb.js";

const MAX_BODY = 2 * 1024 * 1024;
const COOKIE = "gld_session";

export interface ApiResult {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
  raw?: { contentType: string; data: string; filename?: string };
}

async function readBody(req: IncomingMessage, limit = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new GldError("validation", `Request body too large (${Math.round(limit / 1024 / 1024)} MB limit).`);
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new GldError("validation", "Request body is not valid JSON.");
  }
}

function cookieToken(req: IncomingMessage): string | undefined {
  const raw = req.headers.cookie ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/** Simple sign-in throttle: 8 failures per email per 15 minutes. */
const failures = new Map<string, number[]>();
function throttle(email: string, now: number): void {
  const recent = (failures.get(email) ?? []).filter((t) => now - t < 15 * 60_000);
  failures.set(email, recent);
  if (recent.length >= 8) throw new GldError("forbidden", "Too many attempts. Try again in a few minutes.");
}

/** Per-IP limits for public account endpoints (forgot and reset password). */
const ipHits = new Map<string, number[]>();
function limitIp(key: string, max: number, windowMs: number): void {
  const now = Date.now();
  const recent = (ipHits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) throw new GldError("forbidden", "Too many requests from your network. Try again later.");
  recent.push(now);
  ipHits.set(key, recent);
}
/** The client's address. Behind Caddy (GLD_TRUST_PROXY=1) it is the last X-Forwarded-For hop. */
function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const forwarded = trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean).at(-1) : undefined;
  return forwarded || req.socket.remoteAddress || "unknown";
}

export interface ApiOptions {
  demo: boolean;
  secureCookies: boolean;
  /** @deprecated Self-service sign-up was removed (accounts are created by a PYNK Admin); ignored. */
  signup?: boolean;
  trustProxy?: boolean;
}

const ExtractSchema = z.object({ filename: z.string().trim().min(1).max(255), data_base64: z.string().min(1).max(14 * 1024 * 1024) }).strict();
const TextDocSchema = z.object({ title: z.string().trim().min(1).max(300), filename: z.string().trim().min(1).max(255), text: z.string().min(1).max(400_000), mime_type: z.string().max(150).optional() }).strict();
const checkedCountryParam = (c: string): string => {
  const country = supportedCountry(c);
  if (!country) throw new GldError("validation", `"${c.slice(0, 60)}" isn't a country GLD covers.`);
  return country;
};

export async function handleGldApi(p: Platform, req: IncomingMessage, url: URL, options: ApiOptions): Promise<ApiResult> {
  const method = req.method ?? "GET";
  const path = url.pathname.replace(/^\/api\/v1/, "") || "/";
  const token = cookieToken(req);
  const ctx: Ctx = p.auth.resolve(token);
  if (method !== "GET" && req.headers["x-gld-request"] !== "1") throw new GldError("forbidden", "Missing request header.");
  // File conversion carries a base64 file (up to 10 MB, about 13.4 MB encoded); everything else is small JSON.
  if (path === "/extract" && !ctx.user) throw new GldError("unauthenticated", "Sign in to continue.");
  const body = method === "GET" ? {} : await readBody(req, path === "/extract" ? 14 * 1024 * 1024 : MAX_BODY);
  const seg = path.split("/").filter(Boolean);
  const is = (m: string, pattern: string): boolean => {
    if (m !== method) return false;
    const ps = pattern.split("/").filter(Boolean);
    return ps.length === seg.length && ps.every((x, i) => x.startsWith(":") || x === seg[i]);
  };
  const ok = (b: unknown, status = 200): ApiResult => ({ status, body: b });
  const b = body as Record<string, unknown>;
  const sessionCookie = (t: string) => `${COOKIE}=${encodeURIComponent(t)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}${options.secureCookies ? "; Secure" : ""}`;
  const ip = () => clientIp(req, options.trustProxy ?? false);

  // ---------------------------------------------------------------- self-service accounts
  // `signup` stays in the reply (always false) for older pages: there is no self-service sign-up.
  if (is("GET", "/auth/config")) return ok({ signup: false, email_connected: false, password_min: 12 });
  // Self-service sign-up was removed: only a signed-in PYNK Admin creates accounts (POST /admin/users).
  // The old addresses answer clearly instead of falling through to a sign-in error.
  if (is("POST", "/auth/signup/business") || is("POST", "/auth/signup/attorney")) {
    throw new GldError("forbidden", "Accounts are created by a PYNK Admin. Ask your Pynk Counsel administrator for access.");
  }
  if (is("POST", "/auth/forgot")) {
    limitIp(`forgot:${ip()}`, 5, 15 * 60_000);
    return ok(await p.accounts.requestReset(body));
  }
  if (is("POST", "/auth/reset")) {
    limitIp(`reset:${ip()}`, 10, 15 * 60_000);
    return ok(p.accounts.resetPassword(body));
  }

  // ---------------------------------------------------------------- auth
  if (is("POST", "/auth/login")) {
    const email = String(b.email ?? "").toLowerCase();
    throttle(email, Date.now());
    try {
      const s = p.auth.signIn(body);
      p.audit.record({ user: s.user }, "auth.signed_in", { type: "user", id: s.user.id, label: s.user.email }, "Signed in.", s.user.org_id);
      return { status: 200, body: { user: s.user }, headers: { "set-cookie": sessionCookie(s.token) } };
    } catch (error) {
      failures.get(email)?.push(Date.now()) ?? failures.set(email, [Date.now()]);
      throw error;
    }
  }
  if (is("POST", "/auth/logout")) {
    p.auth.signOut(token);
    return { status: 200, body: { ok: true }, headers: { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` } };
  }
  if (is("GET", "/demo")) {
    return ok(options.demo ? { enabled: true, password: DEMO_PASSWORD, logins: DEMO_LOGINS, samples: { termination_letter: SAMPLE_TERMINATION_LETTER, voice_note: SAMPLE_VOICE_NOTE } } : { enabled: false });
  }
  if (is("GET", "/meta")) return ok({ legal_areas: GLD_LEGAL_AREAS.map((a) => ({ id: a, label: LEGAL_AREA_LABELS[a] })), doc_kinds: DOC_KIND_LABELS, payments: { mode: p.runtime.payments, outcome_selectable: p.runtime.paymentOutcomeSelectable } });

  // Signed-in check that never fails, so the sign-in page loads without a 401.
  if (is("GET", "/session")) return ok({ signed_in: !!ctx.user });

  const user = requireUser(ctx);
  // The 7-day attorney access rule is enforced on every read; this also clears expired shares.
  if (user.role === "attorney" || user.role === "admin") p.tickets.expireClosedAccess();
  // An account created by a PYNK Admin has a temporary password: until the user chooses their own,
  // only their profile and the password change are available (sign-out is handled above).
  if (user.must_change_password && !is("GET", "/me") && !is("POST", "/me/password")) {
    throw new GldError("forbidden", "Change your temporary password to continue.");
  }

  if (is("POST", "/extract")) {
    const d = parse(ExtractSchema, body, "file");
    return ok(await extractText(d.filename, d.data_base64));
  }
  if (is("GET", "/countries/compare")) {
    const wanted = (url.searchParams.get("c") ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    return ok(compareCountries(wanted.length ? wanted : Object.keys(COUNTRY_LAW)));
  }
  if (is("POST", "/countries/ask")) {
    const u = requireRole(ctx, "customer", "admin");
    const result = await p.countryAsk.ask(u.id, body);
    // The question itself may be confidential, so the log keeps only who asked and where.
    p.audit.record(ctx, "countries.asked", { type: "user", id: u.id, label: u.name }, `Asked a question across ${result.answers.map((a) => a.country).join(", ")} (${result.engine}).`, u.org_id ?? null);
    return ok(result);
  }
  if (is("POST", "/me/password")) return ok(p.accounts.changePassword(ctx, body, token));
  if (is("GET", "/me")) {
    const org = user.org_id ? p.orgs.get(user.org_id) : null;
    const sub = user.org_id ? p.subscriptions.list({ org_id: user.org_id })[0] ?? null : null;
    const unread = p.notifications.list(ctx, 200).filter((n) => !n.read).length;
    const attorney = user.attorney_id ? p.matching.profiles.get(user.attorney_id) ?? null : null;
    return ok({ user, organisation: org, subscription: sub, attorney, unread, ai: p.ai.status() });
  }

  // ---------------------------------------------------------------- notifications
  if (is("GET", "/notifications")) return ok(p.notifications.list(ctx));
  if (is("POST", "/notifications/read")) {
    p.notifications.markRead(ctx, typeof b.id === "string" ? b.id : "all");
    return ok({ ok: true });
  }

  // ---------------------------------------------------------------- overview (role-aware)
  if (is("GET", "/overview")) return ok(await overview(p, ctx));

  // ---------------------------------------------------------------- matters
  if (is("POST", "/matters")) return ok(await p.matters.create(ctx, body), 201);
  if (is("GET", "/matters")) return ok(p.matters.list(ctx, { ...(url.searchParams.get("org_id") ? { org_id: url.searchParams.get("org_id")! } : {}), ...(url.searchParams.get("status") ? { status: url.searchParams.get("status")! } : {}) }).map(matterSummary));
  if (is("GET", "/matters/:id")) {
    const m = p.matters.get(ctx, seg[1]!);
    return ok({ matter: m, documents: p.vault.list(ctx, { matter_id: m.id }), ticket: m.ticket_id ? await p.tickets.view(ctx, m.ticket_id).catch(() => null) : null, pending: pendingTicket(p, m.id) });
  }
  if (is("POST", "/matters/:id/documents")) {
    const many = b && Array.isArray(b.documents);
    return ok(await p.matters.addDocument(ctx, seg[1]!, many ? parse(z.object({ documents: z.array(TextDocSchema).min(1).max(10) }).strict(), body, "documents").documents : parse(TextDocSchema, body, "document")));
  }
  if (is("POST", "/matters/:id/documents/:doc/remove")) return ok(await p.matters.removeDocument(ctx, seg[1]!, seg[3]!));
  if (is("POST", "/matters/:id/answers")) return ok(await p.matters.answer(ctx, seg[1]!, body));
  if (is("POST", "/matters/:id/facts")) return ok(await p.matters.editFacts(ctx, seg[1]!, body));
  if (is("POST", "/matters/:id/analyse")) return ok(await p.matters.analyse(ctx, seg[1]!));
  if (is("POST", "/matters/:id/save")) return ok(p.matters.save(ctx, seg[1]!));
  if (is("GET", "/matters/:id/attorneys")) {
    const m = p.matters.get(ctx, seg[1]!);
    if (!m.triage?.country) throw new GldError("validation", "The matter needs a jurisdiction first.");
    // Attorney matching opens only from the AI analysis of this matter.
    if (!m.answer) throw new GldError("conflict", "Run the AI analysis first. Attorney matching starts from its recommendation.");
    const country = url.searchParams.get("country") ? checkedCountryParam(url.searchParams.get("country")!) : m.triage.country;
    const region = url.searchParams.get("region")?.trim().slice(0, 100) || null;
    const recs = await p.matching.recommend({ country, legal_area: m.triage.legal_area, ...(region ? { region } : {}) });
    p.audit.record(ctx, "matching.recommended", { type: "matter", id: m.id, label: m.number }, recs.length ? `${country}${region ? `, ${region}` : ""}: ${recs.map((r) => `${r.name} ${r.score}%`).join(", ")}.` : `No verified attorney available in ${country}.`, m.org_id);
    return ok({ country, region, matter_country: m.triage.country, legal_area: m.triage.legal_area_label, countries: p.matching.countries(m.triage.legal_area), regions: p.matching.regions(country, m.triage.legal_area), recommendations: recs });
  }
  if (is("POST", "/matters/:id/quote")) {
    requireRole(ctx, "customer");
    const m = p.matters.get(ctx, seg[1]!);
    if (!m.answer) throw new GldError("conflict", "Run the AI analysis first. Attorney matching starts from its recommendation.");
    const attorneyId = parse(z.object({ attorney_id: z.string().min(1).max(100) }).strict(), body, "quote request").attorney_id;
    return ok(await p.rates.quote(ctx, m, attorneyId), 201);
  }
  if (is("POST", "/quotes/:id/accept")) return ok(await p.tickets.open(ctx, seg[1]!), 201);

  // ---------------------------------------------------------------- tickets
  if (is("GET", "/tickets")) return ok(await p.tickets.list(ctx, { ...(url.searchParams.get("status") ? { status: url.searchParams.get("status")! } : {}), ...(url.searchParams.get("org_id") ? { org_id: url.searchParams.get("org_id")! } : {}) }));
  if (is("GET", "/tickets/:id")) return ok(await p.tickets.view(ctx, seg[1]!));
  if (is("POST", "/tickets/:id/pay")) return ok(await p.tickets.pay(ctx, seg[1]!, body));
  if (is("POST", "/tickets/:id/start")) return ok(await p.tickets.start(ctx, seg[1]!));
  if (is("POST", "/tickets/:id/messages")) return ok(await p.tickets.message(ctx, seg[1]!, body));
  if (is("POST", "/tickets/:id/request-info")) return ok(await p.tickets.requestInfo(ctx, seg[1]!, body));
  if (is("POST", "/tickets/:id/attachments")) return ok(await p.tickets.attach(ctx, seg[1]!, parse(TextDocSchema, body, "attachment")));
  if (is("POST", "/tickets/:id/resolve")) return ok(await p.tickets.resolve(ctx, seg[1]!, body));
  if (is("POST", "/tickets/:id/close")) return ok(await p.tickets.close(ctx, seg[1]!));
  if (is("POST", "/tickets/:id/acknowledge")) return ok(await p.tickets.acknowledge(ctx, seg[1]!, body));
  // Lawyer feedback on a Singapore answer's sources (assigned attorney edits; admins read).
  if (is("GET", "/tickets/:id/source-feedback")) return ok(p.learnedCases.forTicket(ctx, seg[1]!));
  if (is("POST", "/tickets/:id/source-feedback")) return ok(p.learnedCases.save(ctx, seg[1]!, body));
  if (is("POST", "/tickets/:id/disputes")) return ok(await p.tickets.dispute(ctx, seg[1]!, body), 201);
  if (is("POST", "/tickets/:id/reassign")) return ok(await p.tickets.reassign(ctx, seg[1]!, String(b.attorney_id ?? "")));

  // ---------------------------------------------------------------- documents
  if (is("GET", "/documents")) return ok(p.vault.list(ctx, { ...(url.searchParams.get("q") ? { q: url.searchParams.get("q")! } : {}), ...(url.searchParams.get("org_id") ? { org_id: url.searchParams.get("org_id")! } : {}) }));
  if (is("POST", "/documents")) {
    requireRole(ctx, "customer");
    return ok(await p.vault.upload(ctx, user.org_id!, parse(TextDocSchema, body, "document")), 201);
  }
  if (is("GET", "/documents/alerts")) {
    requireRole(ctx, "customer");
    return ok(p.vault.alerts(ctx, user.org_id!));
  }
  if (is("GET", "/documents/:id")) return ok(p.vault.content(ctx, seg[1]!));
  if (is("POST", "/documents/:id/link")) return ok(p.vault.signedUrl(ctx, seg[1]!));
  if (is("GET", "/records")) {
    requireRole(ctx, "customer");
    return ok(await p.vault.advice(ctx, user.org_id!, await p.tickets.adviceRecordIds(ctx, user.org_id!)));
  }

  // ---------------------------------------------------------------- billing
  if (is("GET", "/billing")) {
    requireRole(ctx, "customer");
    const quotes = p.rates.quotes.list({ org_id: user.org_id! });
    return ok({ subscription: p.subscriptions.list({ org_id: user.org_id! })[0] ?? null, payments: p.payments.list(user.org_id!).map((x) => ({ ...x, quote: quotes.find((q) => q.id === x.quote_id) ?? null })), adapter: { label: p.payments.adapter.label, mode: p.payments.adapter.mode } });
  }

  // ---------------------------------------------------------------- attorney
  if (is("POST", "/attorney/availability")) {
    const u = requireRole(ctx, "attorney");
    p.matching.setAvailability(ctx, u.attorney_id!, String(b.status) as never);
    return ok({ ok: true });
  }
  if (is("GET", "/attorney/profile")) {
    const u = requireRole(ctx, "attorney");
    return ok(p.matching.list().find((a) => a.id === u.attorney_id) ?? null);
  }

  // ---------------------------------------------------------------- admin
  if (seg[0] === "admin") {
    requireRole(ctx, "admin");
    // Singapore knowledge packs with each provision's verification status (review only; not used in answers).
    if (is("GET", "/admin/knowledge/sg")) return ok(loadSgKnowledge(p.now()));
    // Law source watcher: what changed in the official sources, and the admin's review of each change.
    if (is("GET", "/admin/source-watch")) return ok(p.sourceWatch.overview());
    if (is("GET", "/admin/source-watch/:id")) {
      const s = p.sourceWatch.sources.get(seg[2]!);
      if (!s) throw new GldError("not_found", "No such source.");
      return ok(s);
    }
    if (is("POST", "/admin/source-watch/run")) {
      // Runs in the background (about a minute for every source); the page shows the result when done.
      if (p.sourceWatch.running) return ok({ started: false, running: true }, 202);
      p.audit.record(ctx, "source_watch.started", { type: "source_watch", id: "all", label: "Law sources" }, b.all ? "Check of every source started by an admin." : "Check of the sources due started by an admin.", null);
      void p.sourceWatch.run({ all: b.all === true }).catch((e) => console.error("Source watch failed:", e));
      return ok({ started: true, running: true }, 202);
    }
    // Learned cases: lawyer feedback the research agent is shown for similar questions.
    if (is("GET", "/admin/learned-cases")) return ok(p.learnedCases.list(ctx));
    if (is("POST", "/admin/learned-cases/:id/disable")) return ok(p.learnedCases.setStatus(ctx, seg[2]!, "disabled", body));
    if (is("POST", "/admin/learned-cases/:id/enable")) return ok(p.learnedCases.setStatus(ctx, seg[2]!, "active", body));
    if (is("POST", "/admin/source-watch/:id/review")) return ok(p.sourceWatch.review(ctx, seg[2]!, body));
    if (is("GET", "/admin/users")) {
      const orgName = new Map(p.orgs.list().map((o) => [o.id, o.name]));
      const users = p.auth
        .listUsers()
        .sort((x, y) => y.created_at.localeCompare(x.created_at))
        .map((u) => ({ ...u, organisation: u.org_id ? (orgName.get(u.org_id) ?? null) : null, verification: u.attorney_id ? (p.matching.profiles.get(u.attorney_id)?.verification.status ?? null) : null }));
      return ok({ users, requests: p.accounts.listRequests(ctx) });
    }
    // Create a customer, attorney or admin login with a temporary password, returned once (responses are no-store).
    if (is("POST", "/admin/users")) return ok(p.accounts.createUserByAdmin(ctx, body), 201);
    if (is("POST", "/admin/users/:id/reset-link")) return ok(p.accounts.issueResetLink(ctx, seg[2]!), 201);
    if (is("POST", "/admin/reset-requests/:id/dismiss")) return ok(p.accounts.dismissRequest(ctx, seg[2]!));
    if (is("GET", "/admin/customers")) {
      return ok(
        p.orgs.list().map((o) => ({
          ...o,
          subscription: p.subscriptions.list({ org_id: o.id })[0] ?? null,
          users: p.auth.listUsers({ org_id: o.id }),
          matters: p.matters.matters.count({ org_id: o.id }),
          tickets: p.tickets.tickets.list({ org_id: o.id }).filter((t) => t.status !== "cancelled").length,
          documents: p.vault.docs.count({ org_id: o.id }),
        })),
      );
    }
    if (is("GET", "/admin/matters/:id/trace")) {
      const m = p.matters.get(ctx, seg[2]!);
      const ticketIds = p.tickets.tickets.list({ ref: m.id }).map((t) => t.id);
      const audit = [...p.audit.list({ target_id: m.id }), ...ticketIds.flatMap((id) => p.audit.list({ target_id: id }))].sort((a, c) => a.created_at.localeCompare(c.created_at));
      return ok({ matter: m, runs: p.runs.runs.list({ ref: m.id }), audit, documents: p.vault.list(ctx, { matter_id: m.id }), tickets: await Promise.all(ticketIds.map((id) => p.tickets.view(ctx, id))), quotes: p.rates.quotes.list({ ref: m.id }) });
    }
    if (is("GET", "/admin/attorneys")) return ok(p.matching.list().map((a) => ({ ...a, user: p.auth.userForAttorney(a.id) ?? null, tickets: p.tickets.tickets.list({ owner_id: a.id }).filter((t) => t.esc_ticket_id).length })));
    if (is("POST", "/admin/attorneys")) return ok(p.matching.addProfile(ctx, parse(ProfileInputSchema, body, "attorney")), 201);
    if (is("POST", "/admin/attorneys/:id/verify")) {
      const profile = p.matching.verify(ctx, seg[2]!, b.decision === "rejected" ? "rejected" : "verified", String(b.note ?? ""));
      // A suspended attorney loses access at once; the admins are told which tickets to reassign.
      const tickets_to_reassign = profile.verification.status === "rejected" ? await p.tickets.attorneyDeactivated(ctx, seg[2]!) : [];
      return ok({ ...profile, tickets_to_reassign });
    }
    if (is("GET", "/admin/matching")) {
      const country = url.searchParams.get("country") ?? "India";
      const area = (url.searchParams.get("legal_area") ?? "employment") as never;
      return ok({ country, legal_area: area, recommendations: await p.matching.recommend({ country, legal_area: area }) });
    }
    if (is("GET", "/admin/payments")) return ok({ payments: p.payments.list(), adapter: { label: p.payments.adapter.label, mode: p.payments.adapter.mode } });
    if (is("GET", "/admin/ai-services")) {
      const runs = p.runs.runs.list();
      const byService = new Map<string, { runs: number; errors: number; avg_ms: number }>();
      for (const r of runs) {
        const s = byService.get(r.service) ?? { runs: 0, errors: 0, avg_ms: 0 };
        s.avg_ms = (s.avg_ms * s.runs + r.duration_ms) / (s.runs + 1);
        s.runs++;
        if (r.status === "error") s.errors++;
        byService.set(r.service, s);
      }
      return ok({ contracts: p.contracts.map((c) => ({ name: c.name, version: c.version, description: c.description, operations: Object.keys(c.operations) })), stats: Object.fromEntries(byService), recent: runs.slice(-30).reverse(), providers: p.ai.status(), research: p.research.providers.map((r) => ({ id: r.id, label: r.label, kind: r.kind, connected: r.connected() })), integrations: p.integrations() });
    }
    if (is("GET", "/admin/rate-cards")) return ok(p.rates.list());
    if (is("POST", "/admin/rate-cards")) return ok(p.rates.upsert(ctx, body as never), 201);
    if (is("POST", "/admin/rate-cards/:id")) return ok(p.rates.upsert(ctx, body as never, seg[2]!));
    if (is("GET", "/admin/audit")) return ok(p.audit.list({ ...(url.searchParams.get("org_id") ? { org_id: url.searchParams.get("org_id")! } : {}), ...(url.searchParams.get("target") ? { target_id: url.searchParams.get("target")! } : {}), limit: 300 }));
    if (is("GET", "/admin/disputes")) return ok(p.tickets.disputes.list().reverse());
    if (is("POST", "/admin/disputes/:id/resolve")) return ok(p.tickets.resolveDispute(ctx, seg[2]!, String(b.resolution ?? "")));
    if (is("GET", "/admin/settings")) return ok({ integrations: p.integrations(), secrets: p.secrets.source, database: p.db.file === ":memory:" ? "in memory" : p.db.file });
  }

  throw new GldError("not_found", "Not found.");
}

function matterSummary(m: ReturnType<Platform["matters"]["list"]>[number]) {
  return {
    id: m.id,
    number: m.number,
    org_id: m.org_id,
    title: m.title,
    status: m.status,
    channel: m.channel,
    legal_area: m.triage?.legal_area_label ?? null,
    country: m.triage?.country ?? null,
    risk: m.answer?.risk.level ?? m.triage?.risk_level ?? null,
    confidence: m.answer?.confidence.level ?? null,
    urgency: m.triage?.urgency ?? null,
    ticket_id: m.ticket_id,
    saved: m.saved,
    created_at: m.created_at,
    updated_at: m.updated_at,
  };
}

function pendingTicket(p: Platform, matterId: string) {
  const t = p.tickets.tickets.list({ ref: matterId }).find((x) => x.status === "payment_pending");
  if (!t) return null;
  return { ticket: t, quote: p.rates.quotes.get(t.quote_id) ?? null, attorney: p.matching.profiles.get(t.attorney_id)?.name ?? null };
}

async function overview(p: Platform, ctx: Ctx) {
  const u = requireUser(ctx);
  const now = p.now().getTime();
  if (u.role === "customer") {
    const matters = p.matters.list(ctx);
    const tickets = await p.tickets.list(ctx);
    return {
      role: "customer",
      matters: matters.slice(0, 6).map(matterSummary),
      counts: {
        matters: matters.length,
        open_matters: matters.filter((m) => !["closed"].includes(m.status)).length,
        active_tickets: tickets.filter((t) => ["open", "in_progress", "awaiting_client"].includes(t.status)).length,
        awaiting_you: tickets.filter((t) => t.status === "awaiting_client" || t.status === "payment_pending").length,
        documents: p.vault.docs.count({ org_id: u.org_id! }),
      },
      tickets: tickets.slice(0, 5),
      alerts: p.vault.alerts(ctx, u.org_id!),
    };
  }
  if (u.role === "attorney") {
    const tickets = await p.tickets.list(ctx);
    const quotes = tickets.map((t) => t.quote).filter((q) => q !== null);
    // Earnings count every paid ticket, including closed ones whose 7-day access has ended.
    const paid = p.tickets.tickets
      .list({ owner_id: u.attorney_id! })
      .filter((t) => t.esc_ticket_id && p.payments.forTicket(t.id).some((x) => x.status === "succeeded"))
      .map((t) => ({ quote: p.rates.quotes.get(t.quote_id) ?? null }))
      .filter((t) => t.quote);
    const share = p.matching.profiles.get(u.attorney_id!)?.payout_share_percent ?? 80;
    const byCurrency: Record<string, { gross_minor: number; payout_minor: number; tickets: number }> = {};
    for (const t of paid) {
      const q = t.quote!;
      const e = (byCurrency[q.currency] ??= { gross_minor: 0, payout_minor: 0, tickets: 0 });
      const net = q.escalation_quote.subtotal_minor;
      e.gross_minor += net;
      e.payout_minor += Math.round((net * share) / 100);
      e.tickets++;
    }
    void quotes;
    return {
      role: "attorney",
      queue: tickets.filter((t) => t.status === "open"),
      active: tickets.filter((t) => ["in_progress", "awaiting_client"].includes(t.status)),
      done: tickets.filter((t) => ["resolved", "closed"].includes(t.status)),
      counts: {
        new: tickets.filter((t) => t.status === "open").length,
        in_progress: tickets.filter((t) => t.status === "in_progress").length,
        awaiting_client: tickets.filter((t) => t.status === "awaiting_client").length,
        resolved: tickets.filter((t) => ["resolved", "closed"].includes(t.status)).length,
        due_24h: tickets.filter((t) => t.sla && !t.sla.paused && t.sla.met === null && t.sla.minutes_remaining <= 24 * 60).length,
      },
      earnings: { share_percent: share, by_currency: byCurrency },
    };
  }
  // admin
  const matters = p.matters.list(ctx);
  const tickets = await p.tickets.list(ctx);
  const payments = p.payments.list();
  const revenue: Record<string, number> = {};
  for (const x of payments.filter((y) => y.status === "succeeded")) revenue[x.currency] = (revenue[x.currency] ?? 0) + x.amount_minor;
  const answered = matters.filter((m) => m.answer).length;
  const escalated = tickets.length;
  const resolvedT = tickets.filter((t) => t.sla && t.sla.met !== null);
  const runs = p.runs.runs.list();
  return {
    role: "admin",
    kpis: {
      customers: p.orgs.count(),
      active_subscriptions: p.subscriptions.list({ status: "active" }).length,
      matters: matters.length,
      ai_answers: answered,
      escalation_rate: answered ? Math.round((escalated / answered) * 100) : 0,
      payment_pending: tickets.filter((t) => t.status === "payment_pending").length,
      active_tickets: tickets.filter((t) => ["open", "in_progress", "awaiting_client"].includes(t.status)).length,
      resolved_tickets: tickets.filter((t) => ["resolved", "closed"].includes(t.status)).length,
      sla_on_time: resolvedT.length ? Math.round((resolvedT.filter((t) => t.sla!.met).length / resolvedT.length) * 100) : null,
      sla_breached: tickets.filter((t) => t.sla?.breached).length,
      attorneys_verified: p.matching.profiles.list({ status: "verified" }).length,
      attorneys_pending: p.matching.profiles.list({ status: "pending" }).length,
      ai_runs: runs.length,
      ai_errors: runs.filter((r) => r.status === "error").length,
      disputes_open: p.tickets.disputes.list({ status: "open" }).length,
      revenue,
    },
    matters: matters.slice(0, 8).map(matterSummary),
    tickets: tickets.slice(0, 8),
    audit: p.audit.list({ limit: 12 }),
    now,
  };
}
