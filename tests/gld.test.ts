import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RICH_SOURCES } from "../src/web/fixtures.js";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, SAMPLE_TERMINATION_LETTER, seedDemo } from "../src/gld/seed.js";
import { TriageService } from "../src/gld/services/triage.js";
import { ResearchService, SampleLibraryProvider, UnconnectedProvider } from "../src/gld/services/research.js";
import { AiProvider } from "../src/gld/ai.js";
import { systemCtx } from "../src/gld/core.js";

const NOW = new Date("2026-12-14T09:00:00Z");
const now = () => NOW;

describe("TriageService", () => {
  const triage = new TriageService(now);

  it("extracts the structured matter from an Indian termination letter", () => {
    const t = triage.analyse({ documents: [{ title: "Termination letter", text: SAMPLE_TERMINATION_LETTER }], entities: ["Acme Technologies India Private Limited"] });
    expect(t.country).toBe("India");
    expect(t.legal_area).toBe("employment");
    const facts = Object.fromEntries(t.facts.map((f) => [f.key, f.value]));
    expect(facts.party_employee).toBe("Rohan Mehta");
    expect(facts.tenure).toBe("6 years");
    expect(facts.date_employment_start).toBe("1 December 2020");
    expect(facts.date_termination_date).toBe("31 December 2026");
    expect(t.missing_info.map((q) => q.id)).toEqual(["notice_given", "severance"]);
    expect(t.provenance.engine).toBe("rules");
  });

  it("records answers as answers, not as facts found in the document", () => {
    const t = triage.analyse({ documents: [{ title: "Termination letter", text: SAMPLE_TERMINATION_LETTER }], answers: { notice_given: "Paid in lieu of notice", severance: "No" } });
    expect(t.missing_info).toEqual([]);
    const sev = t.facts.find((f) => f.key === "severance")!;
    expect(sev).toMatchObject({ value: "No", source: "answer" });
  });

  it("asks for the country when it can't tell, and honours corrections", () => {
    const t = triage.analyse({ description: "Our supplier is late delivering and we want to end the contract." });
    expect(t.country).toBeNull();
    expect(t.missing_info[0]!.id).toBe("country");
    const fixed = triage.analyse({ description: "Our supplier is late delivering and we want to end the contract.", overrides: { country: "Germany" } });
    expect(fixed.country).toBe("Germany");
    expect(fixed.facts.find((f) => f.key === "country")!.source).toBe("customer");
  });

  it("rejects empty input", () => {
    expect(() => triage.analyse({ description: "hi" })).toThrow(/Invalid triage input/);
  });
});

describe("ResearchService", () => {
  it("labels sample research as unverified and never invents URLs", async () => {
    const r = new ResearchService([new UnconnectedProvider("live", "Live provider"), new SampleLibraryProvider(now, RICH_SOURCES)], now);
    expect(r.active().kind).toBe("sample");
    const out = await r.research({ question: "Termination of an engineer after six years: notice and severance?", jurisdictions: ["India"], legal_area: "employment" });
    expect(out.provenance).toMatchObject({ engine: "sample-data", verified: false });
    expect(out.applicable_laws.map((l) => l.citation)).toContain("Industrial Disputes Act, 1947, s.25F");
    expect(out.applicable_laws.every((l) => l.url === null)).toBe(true);
    expect(out.limitations.join(" ")).toMatch(/sample source library/);
  });

  it("reports a gap instead of making up law for an uncovered jurisdiction", async () => {
    const r = new ResearchService([new SampleLibraryProvider(now, RICH_SOURCES)], now);
    const out = await r.research({ question: "Can we change shift patterns for warehouse staff?", jurisdictions: ["Brazil"], legal_area: "employment" });
    expect(out.applicable_laws).toEqual([]);
    expect(out.gaps).toContain("Brazil");
  });
});

describe("AI provider", () => {
  it("uses rules without credentials and falls back (visibly) when Claude fails", async () => {
    const none = new AiProvider({ env: {} });
    expect(none.status()[0]!.configured).toBe(false);
    expect((await none.summarise({ question: "q", country: null, context: "", fallback: "F" })).provenance.engine).toBe("rules");
    const failing = new AiProvider({ claude: { generate: async () => { throw new Error("401 invalid key"); } } });
    const r = await failing.summarise({ question: "q", country: null, context: "", fallback: "F" });
    expect(r).toMatchObject({ text: "F", error: "401 invalid key" });
    // Customer-facing labels never name the AI provider; the error is kept for operators.
    expect(r.provenance.label).toMatch(/AI model was unavailable/);
    expect(r.provenance.label).not.toMatch(/Claude|Gemini/);
    const ok = new AiProvider({ claude: { generate: async () => "Claude summary" } });
    expect((await ok.summarise({ question: "q", country: "India", context: "", fallback: "F" })).provenance.engine).toBe("claude");
  });
});

// ---------------------------------------------------------------- HTTP journeys
class Client {
  cookie = "";
  constructor(private readonly base: string) {}
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${this.base}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return { status: res.status, body: (await res.json()) as any };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b);
  async login(email: string) {
    const r = await this.post("/auth/login", { email, password: DEMO_PASSWORD });
    expect(r.status).toBe(200);
    return this;
  }
}

describe("GLD journeys over HTTP", () => {
  let p: Platform;
  let server: Server;
  let base: string;
  const as = (email: string) => new Client(base).login(email);
  const state: { matterId?: string; ticketId?: string; quoteId?: string; docId?: string } = {};

  beforeAll(async () => {
    p = createPlatform({ now, claude: null });
    await seedDemo(p);
    server = createGldServer({ platform: p });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("requires sign-in, the request header, and the right role", async () => {
    const anon = new Client(base);
    expect((await anon.get("/me")).status).toBe(401);
    expect((await anon.get("/session")).body).toEqual({ signed_in: false });
    expect((await anon.post("/auth/login", { email: "ananya@acme.example", password: "wrong" })).status).toBe(401);
    const c = await as("ananya@acme.example");
    expect((await c.call("POST", "/matters", { description: "A long enough description" }, { "x-gld-request": "" })).status).toBe(403);
    expect((await c.get("/admin/customers")).status).toBe(403);
    expect((await c.get("/overview")).body.role).toBe("customer");
  });

  it("Journey A: upload → triage → follow-ups → research → 11-section AI answer", async () => {
    const c = await as("ananya@acme.example");
    const created = await c.post("/matters", { description: "", document: { title: "Termination letter - Rohan Mehta", filename: "termination.txt", text: SAMPLE_TERMINATION_LETTER } });
    expect(created.status).toBe(201);
    const m = created.body;
    state.matterId = m.id;
    expect(m.channel).toBe("upload");
    expect(m.triage.missing_info.map((q: any) => q.id)).toEqual(["notice_given", "severance"]);
    expect(m.chat.at(-1).text).toMatch(/I need two more details/);
    const answered = await c.post(`/matters/${m.id}/answers`, { answers: { notice_given: "Paid in lieu of notice", severance: "No" } });
    expect(answered.body.triage.missing_info).toEqual([]);
    const done = await c.post(`/matters/${m.id}/analyse`);
    const a = done.body.answer;
    expect(done.body.status).toBe("answered");
    for (const key of ["executive_summary", "matter_overview", "important_facts", "applicable_laws", "legal_findings", "risk", "confidence", "next_steps", "supporting_documents", "limitations", "disclaimer"]) expect(a).toHaveProperty(key);
    expect(a.applicable_laws.length).toBeGreaterThan(0);
    expect(a.research.provenance.verified).toBe(false);
    expect(a.provenance.engine).toBe("rules");
    expect(a.confidence.level).not.toBe("high"); // capped for unverified sources
    expect(["low", "medium", "high", "critical"]).toContain(a.risk.level);
    expect(a.disclaimer).toMatch(/India/);
    expect(a.consult_fee).toEqual({ total_minor: 1_770_000, currency: "INR", sla_hours: 72 });
    state.docId = a.supporting_documents[0].id;
  });

  it("Journey B: AI-recommended consult → 5+ matches by region → quote → payment gate → active ticket", async () => {
    const c = await as("ananya@acme.example");
    const recs = await c.get(`/matters/${state.matterId}/attorneys`);
    expect(recs.body.recommendations.length).toBeGreaterThanOrEqual(5);
    expect(recs.body.recommendations.length).toBeLessThanOrEqual(6);
    expect(recs.body.recommendations.map((r: any) => r.attorney_id)).not.toContain("att-tan"); // unverified never matched
    expect(recs.body).not.toHaveProperty("indicative_fee"); // no attorney prices before the payment step
    expect(recs.body.regions).toContain("Bengaluru");
    for (const r of recs.body.recommendations) {
      expect(r).toMatchObject({ sample: true, countries: ["India"] });
      expect(r.score).toBeGreaterThan(0);
      expect(r.qualification).toBeTruthy();
      expect(r.years_experience).toBeGreaterThan(0);
      expect(JSON.stringify(r)).not.toMatch(/fee|rate_card|price/);
    }
    const local = await c.get(`/matters/${state.matterId}/attorneys?country=India&region=Bengaluru`);
    expect(local.body.recommendations[0]).toMatchObject({ attorney_id: "att-krishnan", regions: ["Bengaluru"] });
    expect(local.body.recommendations[0].reasons).toContain("Based in Bengaluru");
    expect((await c.get(`/matters/${state.matterId}/attorneys?country=Narnia`)).status).toBe(400);
    const q = await c.post(`/matters/${state.matterId}/quote`, { attorney_id: "att-krishnan" });
    expect(q.status).toBe(201);
    expect(q.body).toMatchObject({ total_minor: 1_770_000, currency: "INR", sla_hours: 72, complexity: "standard" });
    state.quoteId = q.body.id;
    const opened = await c.post(`/quotes/${q.body.id}/accept`);
    expect(opened.body.ticket.status).toBe("payment_pending");
    state.ticketId = opened.body.ticket.id;

    // Before payment: the attorney can't see it.
    const meera = await as("meera@counsel.example");
    expect((await meera.get(`/tickets/${state.ticketId}`)).status).toBe(404);

    // Card details are refused outright; a declined payment leaves the ticket pending.
    expect((await c.post(`/tickets/${state.ticketId}/pay`, { scenario: "succeed", card_number: "4242424242424242" })).status).toBe(400);
    const declined = await c.post(`/tickets/${state.ticketId}/pay`, { scenario: "decline" });
    expect(declined.body.payment.status).toBe("failed");
    expect(declined.body.ticket.status).toBe("payment_pending");
    const paid = await c.post(`/tickets/${state.ticketId}/pay`, { scenario: "succeed" });
    expect(paid.body.payment.status).toBe("succeeded");
    expect(paid.body.ticket.status).toBe("open");

    // Until Meera confirms confidentiality and no conflict, she sees only the parties.
    const locked = (await meera.get(`/tickets/${state.ticketId}`)).body;
    expect(locked.acknowledgement).toMatchObject({ required: true, at: null });
    expect(locked.acknowledgement.parties.length).toBeGreaterThan(0);
    expect(locked.ai).toBeNull();
    expect(locked.documents).toEqual([]);
    expect((await meera.get(`/documents/${state.docId}`)).status).toBe(404);
    expect((await meera.post(`/tickets/${state.ticketId}/start`)).status).toBe(409);
    const v = (await meera.post(`/tickets/${state.ticketId}/acknowledge`, { confidentiality: true, conflict: false })).body;
    expect(v.acknowledgement).toMatchObject({ required: false });
    expect(v.sla.hours).toBe(72);
    expect(v.ai.laws.length).toBeGreaterThan(0);
    expect(v.documents.map((d: any) => d.id)).toContain(state.docId);
    expect((await meera.get("/notifications")).body.some((n: any) => n.kind === "ticket.assigned")).toBe(true);
    expect((await c.get(`/matters/${state.matterId}`)).body.matter.status).toBe("escalated");
    expect((await c.post(`/quotes/${state.quoteId}/accept`)).status).toBe(409);
  });

  it("Journey C: brief → request info → customer reply → opinion → resolved and closed", async () => {
    const meera = await as("meera@counsel.example");
    const c = await as("ananya@acme.example");
    expect((await c.post(`/tickets/${state.ticketId}/start`)).status).toBe(403);
    await meera.post(`/tickets/${state.ticketId}/acknowledge`, { confidentiality: true, conflict: false });
    await meera.post(`/tickets/${state.ticketId}/start`);
    const asked = await meera.post(`/tickets/${state.ticketId}/request-info`, { body: "Is Rohan in a managerial or supervisory role?" });
    expect(asked.body.status).toBe("awaiting_client");
    expect(asked.body.sla.paused).toBe(true);
    const replied = await c.post(`/tickets/${state.ticketId}/messages`, { body: "He leads four engineers but has no hiring authority." });
    expect(replied.body.status).toBe("in_progress");
    const attached = await c.post(`/tickets/${state.ticketId}/attachments`, { title: "Appointment letter", filename: "appointment.txt", text: "Appointment letter: Senior Software Engineer, individual contributor." });
    // Sharing a document leaves a note in the thread and tells the attorney.
    const note = attached.body.messages.at(-1);
    expect(note.kind).toBe("system");
    expect(note.body).toBe('The client shared a document: "Appointment letter" (appointment.txt). It is saved in the client\'s Document Vault.');
    expect((await meera.get("/notifications")).body.some((n: any) => n.kind === "ticket.file" && n.body.includes("Appointment letter"))).toBe(true);
    const other = await as("jonas@counsel.example");
    expect((await other.post(`/tickets/${state.ticketId}/resolve`, { summary: "Not my ticket", advice: "An opinion from an attorney who is not assigned." })).status).toBe(404);
    const resolved = await meera.post(`/tickets/${state.ticketId}/resolve`, { summary: "Treat as retrenchment; pay notice, compensation and gratuity.", advice: "On these facts he is likely a workman under s.2(s), so s.25F applies: one month's notice or pay in lieu, and retrenchment compensation. Gratuity is payable after five years." });
    expect(resolved.body.status).toBe("resolved");
    expect(resolved.body.opinion.attorney_name).toBe("Adv. Meera Krishnan");
    // Saved to the customer's legal record, retrievable by the customer only.
    const records = (await c.get("/records")).body;
    expect(records.some((r: any) => r.source_type === "external_counsel" && r.advised_by === "Adv. Meera Krishnan")).toBe(true);
    const docs = (await c.get("/documents")).body;
    expect(docs.some((d: any) => d.doc_type === "opinion")).toBe(true);
    const closed = await c.post(`/tickets/${state.ticketId}/close`);
    expect(closed.body.status).toBe("closed");
  });

  it("Journey D: admin KPIs and full traceability for the matter", async () => {
    const admin = await as("ops@gld.example");
    const o = (await admin.get("/overview")).body;
    expect(o.kpis.customers).toBe(2);
    expect(o.kpis.revenue.INR).toBeGreaterThan(0);
    const trace = (await admin.get(`/admin/matters/${state.matterId}/trace`)).body;
    expect(trace.runs.map((r: any) => r.service)).toEqual(expect.arrayContaining(["TriageService", "ResearchService", "AIAnswerService"]));
    const actions = trace.audit.map((a: any) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["matter.created", "matter.analysed", "quote.issued", "payment.failed", "payment.succeeded", "ticket.activated", "ticket.info_requested", "ticket.resolved", "ticket.closed"]));
    expect((await admin.get("/admin/ai-services")).body.contracts).toHaveLength(11);
    const integ = (await admin.get("/admin/settings")).body.integrations;
    expect(integ.find((i: any) => i.id === "email").status).toBe("not_connected");
    expect(integ.find((i: any) => i.id === "claude").status).toBe("not_connected");
  });

  it("isolates tenants: another organisation sees none of Acme's data", async () => {
    const katrin = await as("katrin@northwind.example");
    expect((await katrin.get(`/matters/${state.matterId}`)).status).toBe(404);
    expect((await katrin.get(`/tickets/${state.ticketId}`)).status).toBe(404);
    expect((await katrin.get(`/documents/${state.docId}`)).status).toBe(404);
    expect((await katrin.post(`/documents/${state.docId}/link`)).status).toBe(404);
    expect((await katrin.get("/matters")).body.every((m: any) => m.org_id === "org-northwind")).toBe(true);
    expect((await katrin.get("/documents")).body.every((d: any) => d.org_id === "org-northwind")).toBe(true);
    expect((await katrin.post(`/matters/${state.matterId}/quote`, { attorney_id: "att-krishnan" })).status).toBe(404);
    const rahul = await as("rahul@counsel.example");
    expect((await rahul.get(`/documents/${state.docId}`)).status).toBe(404);
  });

  it("serves documents through signed links bound to the user", async () => {
    const c = await as("ananya@acme.example");
    const link = (await c.post(`/documents/${state.docId}/link`)).body.url as string;
    const ok = await fetch(`${base}${link}`, { headers: { cookie: c.cookie } });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toMatch(/Termination of employment/);
    expect((await fetch(`${base}${link.replace(/sig=.{4}/, "sig=AAAA")}`, { headers: { cookie: c.cookie } })).status).toBe(403);
    const katrin = await as("katrin@northwind.example");
    expect((await fetch(`${base}${link}`, { headers: { cookie: katrin.cookie } })).status).toBe(403);
  });

  it("prices quotes from admin rate cards", async () => {
    const admin = await as("ops@gld.example");
    const card = (await admin.get("/admin/rate-cards")).body.find((r: any) => r.country === "Germany" && r.matter_type === "question_review");
    const upd = await admin.post(`/admin/rate-cards/${card.id}`, { ...card, fee_minor: 50_000 });
    expect(upd.status).toBe(400); // unknown fields are rejected
    const { country, legal_area, matter_type, complexity, currency, sla_hours, scope, tax_percent, active } = card;
    expect((await admin.post(`/admin/rate-cards/${card.id}`, { country, legal_area, matter_type, complexity, currency, sla_hours, scope, tax_percent, active, fee_minor: 50_000 })).status).toBe(200);
    const katrin = await as("katrin@northwind.example");
    const m = (await katrin.post("/matters", { description: "Can we require warehouse staff in Munich to work Saturday shifts under German employment law?" })).body;
    await katrin.post(`/matters/${m.id}/analyse`);
    const q = await katrin.post(`/matters/${m.id}/quote`, { attorney_id: "att-becker" });
    expect(q.body.total_minor).toBe(59_500); // 500.00 EUR + 19% VAT
  });
});

describe("persistence", () => {
  it("keeps matters and encrypted documents across restarts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gld-"));
    const file = join(dir, "gld.sqlite");
    try {
      const p1 = createPlatform({ dbFile: file, now, claude: null, env: {} });
      await seedDemo(p1);
      const ctx = { user: p1.auth.getUser("usr-ananya")! };
      const m = await p1.matters.create(ctx, { description: "", document: { title: "Letter", filename: "l.txt", text: SAMPLE_TERMINATION_LETTER } });
      const raw = p1.vault.docs.get(m.document_ids[0]!)!.content_enc;
      expect(raw).not.toContain("Rohan");
      p1.close();
      const p2 = createPlatform({ dbFile: file, now, claude: null, env: {} });
      await seedDemo(p2); // no-op once seeded
      expect(p2.matters.get(ctx, m.id).title).toBe("Letter");
      expect(p2.vault.content(ctx, m.document_ids[0]!).text).toContain("Rohan Mehta");
      expect(p2.orgs.count()).toBe(2);
      expect(p2.auth.signIn({ email: "ananya@acme.example", password: DEMO_PASSWORD }).user.id).toBe("usr-ananya");
      p2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("only matches verified attorneys", async () => {
    const p = createPlatform({ now, claude: null });
    await seedDemo(p);
    expect((await p.matching.recommend({ country: "Singapore", legal_area: "corporate" })).length).toBe(0);
    p.matching.verify({ user: p.auth.getUser("usr-ops")! }, "att-tan", "verified", "Checked");
    expect((await p.matching.recommend({ country: "Singapore", legal_area: "corporate" }))[0]!.attorney_id).toBe("att-tan");
    expect(() => p.matching.verify(systemCtx, "att-tan", "rejected", "")).toThrow();
    p.close();
  });
});

describe("production mode", () => {
  it("creates the first admin only from strong env settings, and can turn the bench off", async () => {
    const { bootstrapAdmin } = await import("../src/gld/server.js");
    const p = createPlatform({ now, claude: null });
    expect(() => bootstrapAdmin(p, {})).toThrow(/GLD_ADMIN_EMAIL/);
    expect(() => bootstrapAdmin(p, { GLD_ADMIN_EMAIL: "ops@corp.example", GLD_ADMIN_PASSWORD: "short" })).toThrow(/12 characters/);
    expect(bootstrapAdmin(p, { GLD_ADMIN_EMAIL: "ops@corp.example", GLD_ADMIN_PASSWORD: "a-long-password" })).toBe("ops@corp.example");
    expect(bootstrapAdmin(p, { GLD_ADMIN_EMAIL: "other@corp.example", GLD_ADMIN_PASSWORD: "a-long-password" })).toBeNull();
    const server = createGldServer({ platform: p, demo: false, secureCookies: true, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/bench`)).status).toBe(404);
      expect(await (await fetch(`${base}/api/v1/demo`)).json()).toEqual({ enabled: false });
      const login = await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-gld-request": "1" }, body: JSON.stringify({ email: "ops@corp.example", password: "a-long-password" }) });
      expect(login.headers.get("set-cookie")).toMatch(/; Secure/);
    } finally {
      await new Promise((r) => server.close(r));
      p.close();
    }
  });
});
