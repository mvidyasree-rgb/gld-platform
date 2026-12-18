// Regressions for the remaining audit items after commit 70a9f07:
//   - organisation isolation of matters and documents between organisations with the same name;
//   - production mode: no demo data or demo password, no sandbox payments unless opted into, and the
//     customer can never choose a payment outcome;
//   - AI configuration from the environment, validated;
//   - risk-aware AI summaries that cannot lower GLD's deterministic risk;
//   - Singapore knowledge packs: status per provision, no unevidenced "lawyer reviewed";
//   - out-of-date legal values flagged, never shown as current;
//   - unpaid invoice: the claimed amount reaches the scenario and the demand letter;
//   - Singapore notice replies are not priced as a generic consultation.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo, seedNetwork } from "../src/gld/seed.js";
import { resolveRuntime } from "../src/gld/runtime.js";
import { hashPassword } from "../src/gld/auth.js";
import { AiProvider } from "../src/gld/ai.js";
import { DisabledPaymentAdapter, PAYMENTS_UNAVAILABLE } from "../src/gld/services/payments.js";
import { attachSources, type SourcedItem } from "../src/gld/services/country_law.js";
import { singaporeCpf } from "../src/gld/services/hiring.js";
import { classifyProvision, loadSgKnowledge } from "../src/gld/knowledge/sg_kb.js";
import type { AnswerGenerator } from "../src/ai_answer/index.js";
import { createTestCustomer } from "./helpers/accounts.js";

const NOW = new Date("2026-12-17T09:00:00Z");
const PW = "a long test password for readiness";
const KEYS = { GLD_DATA_KEY: "1".repeat(64), GLD_URL_SECRET: "2".repeat(64) };

class Client {
  cookie = "";
  constructor(private readonly base: string) {}
  async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${this.base}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b);
}

async function serve(platform: Platform): Promise<{ server: Server; base: string }> {
  const server = createGldServer({ platform, bench: false });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
async function signIn(base: string, email: string, password: string) {
  const c = new Client(base);
  const r = await c.post("/auth/login", { email, password });
  return { c, r };
}

/** Creates a matter and answers its questions (given answers first, else the first option). */
async function matter(c: Client, description: string, answers: Record<string, string> = {}) {
  const created = await c.post("/matters", { description });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  let m = created.body;
  const asked: string[] = [];
  for (let i = 0; i < 8 && m.triage.missing_info.length; i++) {
    const qs = m.triage.missing_info as any[];
    asked.push(...qs.map((q) => q.id));
    const a = Object.fromEntries(qs.map((q) => [q.id, answers[q.id] ?? q.options?.[0] ?? "Not sure"]));
    const r = await c.post(`/matters/${m.id}/answers`, { answers: a });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    m = r.body;
  }
  return { m, asked };
}

async function toPaymentPending(c: Client) {
  const { m } = await matter(c, "Our employee in Bengaluru, India was dismissed after six years. We need advice on notice pay and severance.");
  expect((await c.post(`/matters/${m.id}/analyse`)).status).toBe(200);
  const q = await c.post(`/matters/${m.id}/quote`, { attorney_id: "att-krishnan" });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const accepted = await c.post(`/quotes/${q.body.id}/accept`);
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
  return accepted.body.ticket.id as string;
}

// ------------------------------------------------------------------ organisation isolation
describe("organisations with the same name cannot see each other's matters or documents", () => {
  let p: Platform;
  let srv: { server: Server; base: string };
  beforeAll(async () => {
    p = createPlatform({ now: () => NOW, claude: null, research: null });
    await seedDemo(p);
    srv = await serve(p);
    for (const k of ["a", "b"]) createTestCustomer(p, { organisation: "Twin Name Pvt Ltd", country: "India", name: `Owner ${k}`, email: `owner@twin-${k}.example`, password: PW });
  });
  afterAll(() => srv.server.close());

  it("matters, documents, search and downloads are scoped to the organisation id", async () => {
    const a = (await signIn(srv.base, "owner@twin-a.example", PW)).c;
    const b = (await signIn(srv.base, "owner@twin-b.example", PW)).c;
    const mk = async (c: Client, marker: string) => {
      const r = await c.post("/matters", { description: `Advice on a supplier contract in India. ${marker}`, document: { title: `Contract ${marker}`, filename: `c-${marker}.txt`, text: `Supply agreement, Mumbai, India. Secret ${marker}.` } });
      expect(r.status).toBe(201);
      const docs = (await c.get(`/matters/${r.body.id}`)).body.documents as any[];
      return { matter: r.body.id as string, doc: docs[0].id as string };
    };
    const ma = await mk(a, "TWINSECRETA");
    const mb = await mk(b, "TWINSECRETB");
    expect(p.orgs.get(p.auth.findByEmail("owner@twin-a.example")!.org_id!)!.name).toBe(p.orgs.get(p.auth.findByEmail("owner@twin-b.example")!.org_id!)!.name);

    for (const [c, other] of [[a, mb], [b, ma]] as const) {
      expect((await c.get(`/matters/${other.matter}`)).status).toBe(404);
      expect([403, 404]).toContain((await c.get(`/documents/${other.doc}`)).status);
      expect([403, 404]).toContain((await c.post(`/documents/${other.doc}/link`)).status);
      expect(JSON.stringify((await c.get("/matters")).body)).not.toContain(other.matter);
      expect(JSON.stringify((await c.get("/documents")).body)).not.toContain(other.doc);
    }
    expect(JSON.stringify((await a.get("/documents/search?q=TWINSECRETB")).body)).not.toContain("TWINSECRETB");
    expect(JSON.stringify((await b.get("/documents/search?q=TWINSECRETA")).body)).not.toContain("TWINSECRETA");
  });
});

// ------------------------------------------------------------------ runtime configuration
describe("runtime configuration", () => {
  it("defaults: sandbox outside production, payments disabled in production", () => {
    expect(resolveRuntime({})).toMatchObject({ production: false, payments: "sandbox", paymentOutcomeSelectable: true, demo: true });
    expect(resolveRuntime({ GLD_MODE: "production" })).toMatchObject({ production: true, payments: "disabled", paymentOutcomeSelectable: false, demo: false });
    expect(resolveRuntime({ GLD_MODE: "production", GLD_PAYMENTS: "sandbox" })).toMatchObject({ payments: "sandbox", paymentOutcomeSelectable: false });
    expect(resolveRuntime({ GLD_MODE: "production", GLD_PAYMENTS: "sandbox" }).warnings.join(" ")).toMatch(/without real payment/);
  });
  it("rejects invalid or unsupported settings instead of guessing", () => {
    expect(() => resolveRuntime({ GLD_PAYMENTS: "stripe" })).toThrow(/no live payment provider/);
    expect(() => resolveRuntime({ GLD_PAYMENTS: "live" })).toThrow(/GLD_PAYMENTS/);
    expect(() => resolveRuntime({ GLD_MODE: "prod" })).toThrow(/GLD_MODE/);
    expect(() => createPlatform({ env: { GLD_PAYMENTS: "live" } })).toThrow(/GLD_PAYMENTS/);
  });
  it("AI model and writer come from the environment and are validated", () => {
    const ai = new AiProvider({ env: { ANTHROPIC_API_KEY: "test-key-not-used", GLD_CLAUDE_MODEL: "claude-sonnet-5-5" } });
    expect(ai.claudeModel).toBe("claude-sonnet-5-5");
    expect(ai.status()[0]!.label).toContain("claude-sonnet-5-5");
    expect(new AiProvider({ env: {} }).claudeModel).toBe("claude-opus-5-5");
    expect(new AiProvider({ env: {} }).active).toBe("rules");
    expect(() => new AiProvider({ env: { GLD_CLAUDE_MODEL: "not a model; rm -rf" } })).toThrow(/GLD_CLAUDE_MODEL/);
    expect(() => new AiProvider({ env: { GEMINI_MODEL: "bad model" } })).toThrow(/GEMINI_MODEL/);
    expect(() => new AiProvider({ env: { GLD_AI: "openai" } })).toThrow(/GLD_AI/);
  });
});

// ------------------------------------------------------------------ production mode
describe("production mode", () => {
  let p: Platform;
  let srv: { server: Server; base: string };
  beforeAll(async () => {
    p = createPlatform({ now: () => NOW, claude: null, research: null, env: { GLD_MODE: "production", ...KEYS } });
    seedNetwork(p);
    createTestCustomer(p, { organisation: "Prod Customer Ltd", country: "India", name: "Prod Owner", email: "owner@prod.example", password: PW });
    srv = await serve(p);
  });
  afterAll(() => srv.server.close());

  it("never loads demo data or serves demo logins", async () => {
    await expect(seedDemo(p)).rejects.toThrow(/production/);
    expect(() => createGldServer({ platform: p, demo: true, bench: false })).toThrow(/production/);
    const demo = await new Client(srv.base).get("/demo");
    expect(demo.body.enabled).not.toBe(true);
    expect(JSON.stringify(demo.body)).not.toContain(DEMO_PASSWORD);
    expect(p.auth.findByEmail("ananya@acme.example")).toBeUndefined();
  });

  it("refuses the shared demo password, even for an account that has it", async () => {
    expect(() => p.auth.createUser({ email: "x@prod.example", name: "X", role: "customer", org_id: null, org_role: null, attorney_id: null, title: null, password: DEMO_PASSWORD })).toThrow(/demo password/);
    // An account carrying the demo password (e.g. a database copied from a demo) cannot sign in with it.
    const u = p.auth.findByEmail("owner@prod.example")!;
    p.auth.users.put({ ...p.auth.users.get(u.id)!, password_hash: hashPassword(DEMO_PASSWORD) });
    const { r } = await signIn(srv.base, "owner@prod.example", DEMO_PASSWORD);
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/demo password is not accepted/);
    p.auth.setPassword(u.id, PW);
    expect((await signIn(srv.base, "owner@prod.example", PW)).r.status).toBe(200);
  });

  it("has no sandbox payments: a ticket cannot be activated without a real provider", async () => {
    expect(p.payments.adapter).toBeInstanceOf(DisabledPaymentAdapter);
    const c = (await signIn(srv.base, "owner@prod.example", PW)).c;
    expect((await c.get("/meta")).body.payments).toEqual({ mode: "disabled", outcome_selectable: false });
    const ticket = await toPaymentPending(c);
    const paid = await c.post(`/tickets/${ticket}/pay`, { scenario: "succeed" });
    expect(paid.status).toBe(503);
    expect(paid.body.error).toBe(PAYMENTS_UNAVAILABLE);
    expect((await c.get(`/tickets/${ticket}`)).body.ticket.status).toBe("payment_pending");
  });
});

describe("production mode with GLD_PAYMENTS=sandbox (UAT)", () => {
  let p: Platform;
  let srv: { server: Server; base: string };
  beforeAll(async () => {
    p = createPlatform({ now: () => NOW, claude: null, research: null, env: { GLD_MODE: "production", GLD_PAYMENTS: "sandbox", ...KEYS } });
    seedNetwork(p);
    createTestCustomer(p, { organisation: "UAT Customer Ltd", country: "India", name: "UAT Owner", email: "owner@uat.example", password: PW });
    srv = await serve(p);
  });
  afterAll(() => srv.server.close());

  it("the customer cannot choose the payment outcome", async () => {
    const c = (await signIn(srv.base, "owner@uat.example", PW)).c;
    expect((await c.get("/meta")).body.payments).toEqual({ mode: "sandbox", outcome_selectable: false });
    const ticket = await toPaymentPending(c);
    const declined = await c.post(`/tickets/${ticket}/pay`, { scenario: "decline" });
    expect(declined.status).toBe(400);
    expect(declined.body.error).toMatch(/outcome cannot be chosen/);
    expect((await c.get(`/tickets/${ticket}`)).body.ticket.status).toBe("payment_pending");
    expect((await c.post(`/tickets/${ticket}/pay`, { scenario: "succeed" })).body.ticket.status).toBe("open");
  });
});

// ------------------------------------------------------------------ AI risk and the summary
describe("AI summaries follow GLD's deterministic risk", () => {
  const seen: { question: string; risk: string }[] = [];
  // A model that always plays the risk down.
  const downplaying: AnswerGenerator = { async generate(req, triage) { seen.push({ question: req.question, risk: triage.risk_level }); return "This is low risk and routine; you can handle it yourself without a lawyer."; } };
  let srv: { server: Server; base: string };
  let c: Client;
  beforeAll(async () => {
    const p = createPlatform({ now: () => NOW, claude: downplaying, research: null });
    await seedDemo(p);
    srv = await serve(p);
    c = (await signIn(srv.base, "ananya@acme.example", DEMO_PASSWORD)).c;
  });
  afterAll(() => srv.server.close());

  it("a high-risk matter is sent to the model as high risk and the summary leads with lawyer review", async () => {
    const { m } = await matter(c, "We received a court summons from the Bengaluru labour court about a dismissed employee. The hearing is in 3 days and we must respond urgently.", { country: "India" });
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(["high", "critical"]).toContain(a.risk.level);
    const last = seen.at(-1)!;
    expect(last.risk).toBe("high");
    expect(last.question).toMatch(/Risk assessed by GLD's rules \(authoritative; do not describe it as lower\): (high|critical)\. Lawyer review required: yes/);
    expect(a.executive_summary).toMatch(/^(High|Critical) risk\. A qualified lawyer should review this matter before you act on it\. This is low risk/);
    expect(a.attorney_recommended).toBe(true);
  });

  it("does not repeat the warning when the model already opens with it", async () => {
    const before = seen.length;
    downplaying.generate = async (req, triage) => { seen.push({ question: req.question, risk: triage.risk_level }); return "A qualified lawyer must review the matter before anyone acts on it. The notice sets a short deadline."; };
    try {
      const { m } = await matter(c, "We received a court summons from the Bengaluru labour court about a dismissed employee. The hearing is in 3 days and we must respond urgently.", { country: "India" });
      const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
      expect(seen.length).toBeGreaterThan(before);
      expect(a.executive_summary).toMatch(/^(High|Critical) risk\. A qualified lawyer must review the matter before anyone acts on it\./);
      expect(a.executive_summary.match(/lawyer (?:must|should) review/gi)).toHaveLength(1);
    } finally {
      downplaying.generate = async (req, triage) => { seen.push({ question: req.question, risk: triage.risk_level }); return "This is low risk and routine; you can handle it yourself without a lawyer."; };
    }
  });

  it("a low-risk question is not given the warning", async () => {
    const { m } = await matter(c, "What is the standard probation period that companies in India commonly use for new office staff?", { country: "India" });
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    if (a.risk.level === "low" || a.risk.level === "medium") {
      if (!m.triage.attorney_review_required) expect(a.executive_summary).not.toMatch(/A qualified lawyer should review/);
    }
    expect(seen.at(-1)!.question).toMatch(/Risk assessed by GLD's rules/);
  });
});

// ------------------------------------------------------------------ Singapore knowledge and expiry
describe("Singapore knowledge packs", () => {
  it("123 provisions; none lawyer reviewed; two announced but not in force", () => {
    const kb = loadSgKnowledge(NOW);
    expect(kb.provisions).toHaveLength(123);
    expect(kb.counts.lawyer_reviewed).toBe(0);
    expect(kb.counts.not_yet_in_force).toBe(2);
    expect(kb.counts.source_checked + kb.counts.not_yet_in_force).toBe(123);
    expect(kb.provisions.every((p) => p.lawyer_reviewed === null)).toBe(true);
  });
  it("after 180 days every provision needs re-verification", () => {
    const kb = loadSgKnowledge(new Date("2027-07-01T00:00:00Z"));
    expect(kb.counts.reverify).toBe(123);
    expect(kb.counts.source_checked).toBe(0);
  });
  it("a lawyer review counts only with the reviewer and the date", () => {
    const base = { id: "x", title: "x", rule: "x", basis: "x", url: "https://example.org", effective_from: null, verification: { source_checked: { status: "yes", on: "2026-12-15" }, link_checked: { status: "ok" }, section_cited: { status: "no" } } };
    expect(classifyProvision({ ...base, verification: { ...base.verification, lawyer_reviewed: { status: "yes", reviewer: null, on: null } } }, null, NOW).status).toBe("source_checked");
    expect(classifyProvision({ ...base, verification: { ...base.verification, lawyer_reviewed: { status: "yes", reviewer: "A. Lawyer", on: "2026-12-16" } } }, null, NOW).status).toBe("lawyer_reviewed");
    expect(classifyProvision({ ...base, valid_until: "2026-12-01", verification: { ...base.verification, lawyer_reviewed: { status: "no" } } }, null, NOW).status).toBe("expired");
  });
  it("is visible to admins only", async () => {
    const p = createPlatform({ now: () => NOW, claude: null, research: null });
    await seedDemo(p);
    const srv = await serve(p);
    try {
      const admin = (await signIn(srv.base, "ops@gld.example", DEMO_PASSWORD)).c;
      const r = await admin.get("/admin/knowledge/sg");
      expect(r.status).toBe(200);
      expect(r.body.provisions).toHaveLength(123);
      const customer = (await signIn(srv.base, "ananya@acme.example", DEMO_PASSWORD)).c;
      expect((await customer.get("/admin/knowledge/sg")).status).toBe(403);
    } finally {
      srv.server.close();
    }
  });
});

describe("out-of-date legal values are never shown as current", () => {
  const item: SourcedItem = { topic: "CPF contributions", detail: "CPF applies.", status: "required", basis: null };
  it("a Singapore point checked more than 180 days ago is marked for re-verification", () => {
    const fresh = attachSources("Singapore", [item], NOW)[0]!;
    expect(fresh.reverify).toBeUndefined();
    expect(fresh.detail).toBe("CPF applies.");
    const old = attachSources("Singapore", [item], new Date("2027-07-01T00:00:00Z"))[0]!;
    expect(old.reverify).toBe(true);
    expect(old.detail).toMatch(/Re-verify before relying on this: it was last checked against the official source on 2026-12-17/);
  });
  it("CPF rates are not shown after the last rate table GLD holds", () => {
    const base = "CPF must be paid. CPF Board's rates from 1 January 2026, for monthly wages above S$750: 17% from you and 20% from the employee. Rates for employees above 55 to 65 rise again from 1 January 2027 (see table). ";
    expect(singaporeCpf(base, {}, NOW)).toContain("17%");
    const later = singaporeCpf(base, { sg_age_band: "55 or below" }, new Date("2028-01-02T00:00:00Z"));
    expect(later).not.toMatch(/\d+%/);
    expect(later).toMatch(/rate tables for 2026 and 2027 only/);
  });
});

// ------------------------------------------------------------------ scenarios and pricing
describe("unpaid invoice and Singapore notice pricing", () => {
  let p: Platform;
  let srv: { server: Server; base: string };
  let c: Client;
  beforeAll(async () => {
    p = createPlatform({ now: () => NOW, claude: null, research: null });
    await seedDemo(p);
    srv = await serve(p);
    createTestCustomer(p, { organisation: "Lion City Trading Pte Ltd", country: "Singapore", name: "SG Owner", email: "owner@lioncity.example", password: PW });
    c = (await signIn(srv.base, "owner@lioncity.example", PW)).c;
  });
  afterAll(() => srv.server.close());

  it("the amount claimed in the description reaches the scenario and the demand letter", async () => {
    const { m, asked } = await matter(c, "Our customer in Singapore owes us S$12,500 on invoice INV-77 and is refusing to pay the invoice that is due.", { country: "Singapore" });
    expect(m.triage.document_request?.issue).toBe("unpaid_invoice");
    expect(asked).not.toContain("amount");
    expect(m.triage.facts.find((f: any) => f.key === "amount")?.value).toBe("S$12,500");
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    const letters = [a.sample_contract, ...(a.additional_drafts ?? [])].map((d: any) => d?.text ?? "").join("\n");
    expect(letters).toContain("S$12,500");
    expect(letters).not.toContain("[amount and currency]");
  });

  it("a customer's correction of the amount replaces it in the letter", async () => {
    const { m } = await matter(c, "Our customer in Singapore owes us S$12,500 on invoice INV-78 and is refusing to pay the invoice that is due.", { country: "Singapore" });
    const fixed = await c.post(`/matters/${m.id}/facts`, { facts: { amount: "S$13,000" } });
    expect([200, 201]).toContain(fixed.status);
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    const letters = [a.sample_contract, ...(a.additional_drafts ?? [])].map((d: any) => d?.text ?? "").join("\n");
    expect(letters).toContain("S$13,000");
  });

  it("an answered amount is still used when the description has none", async () => {
    const { m, asked } = await matter(c, "My customer in Singapore is refusing to pay the invoice that is due.", { country: "Singapore", amount: "SGD 8,000" });
    expect(asked).toContain("amount");
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(JSON.stringify(a.sample_contract)).toContain("SGD 8,000");
  });

  // Stakeholder decision (2026-12-17) changed this outcome: a service with no price configured is
  // now provided free for now, instead of being refused with "GLD will prepare a custom quote".
  // What is still checked: no price is invented and the notice is not priced as a consultation.
  it("a Singapore legal notice reply is not priced as a generic consultation: it is free for now", async () => {
    const { m } = await matter(c, "We received a letter of demand from a supplier's lawyers in Singapore claiming S$40,000. We must reply within 14 days.", { country: "Singapore" });
    expect(m.triage.matter_type).toBe("notice_response");
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(a.consult_fee ?? null).toBeNull();
    const q = await c.post(`/matters/${m.id}/quote`, { attorney_id: "att-krishnan" });
    expect(q.status).toBe(201);
    expect(q.body).toMatchObject({ free: true, total_minor: 0, rate_card_id: null });
    expect(q.body.escalation_quote.matter_type).toBe("notice_response");
    expect(q.body.escalation_quote.total_minor).toBe(0);
  });
});
