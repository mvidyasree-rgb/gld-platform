// Stakeholder decisions of 2026-12-17:
//  1. plain-text document copies are deleted (encrypted originals and records preserved);
//  2. a lawyer keeps access for exactly 7 days after a ticket is closed, then loses it everywhere;
//  3. sandbox payments for UAT (GLD_PAYMENTS=sandbox), no live payments;
//  5. a service with no price configured is free for now: no payment, no invoice;
//  7. Singapore answers search GLD's Singapore knowledge base and cite what they used.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { resolveRuntime, RuntimeConfigError } from "../src/gld/runtime.js";
import { SqliteVaultStore } from "../src/gld/db.js";
import { systemCtx } from "../src/gld/core.js";
import { ATTORNEY_ACCESS_DAYS_AFTER_CLOSE } from "../src/gld/services/tickets.js";
import { loadSgKnowledge, searchSgKnowledge } from "../src/gld/knowledge/sg_kb.js";
import { CleanupRefused, plaintextCleanup } from "../src/gld/maintenance/plaintext_cleanup.js";
import type { AnswerGenerator } from "../src/ai_answer/index.js";
import { createTestCustomer } from "./helpers/accounts.js";

const START = new Date("2026-12-17T09:00:00Z");
const PW = "a long test password for decisions";
const KEYS = { GLD_DATA_KEY: "3".repeat(64), GLD_URL_SECRET: "4".repeat(64) };
const DAY = 86_400_000;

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
async function as(base: string, email: string, password = DEMO_PASSWORD) {
  const c = new Client(base);
  const r = await c.post("/auth/login", { email, password });
  expect(r.status, `sign in ${email}`).toBe(200);
  return c;
}
/** Creates a matter (optionally with a document), answers its questions and analyses it. */
async function analysed(c: Client, description: string, answers: Record<string, string> = {}, document?: { title: string; filename: string; text: string }) {
  const created = await c.post("/matters", { description, ...(document ? { document } : {}) });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  let m = created.body;
  for (let i = 0; i < 8 && m.triage.missing_info.length; i++) {
    const qs = m.triage.missing_info as any[];
    const r = await c.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(qs.map((q) => [q.id, answers[q.id] ?? q.options?.[0] ?? "Not sure"])) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    m = r.body;
  }
  const a = await c.post(`/matters/${m.id}/analyse`);
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  return { m, answer: a.body.answer };
}

// ------------------------------------------------------------------ 2. lawyer access after closure
describe("a lawyer keeps access for exactly 7 days after the ticket is closed", () => {
  let clock = START;
  let p: Platform;
  let srv: { server: Server; base: string };
  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    await seedDemo(p);
    srv = await serve(p);
    createTestCustomer(p, { organisation: "Closure Test Pvt Ltd", country: "India", name: "Closure Owner", email: "owner@closure.example", password: PW });
  });
  afterAll(() => srv.server.close());

  it("before closure, during the 7 days, and after expiry on every route", async () => {
    expect(ATTORNEY_ACCESS_DAYS_AFTER_CLOSE).toBe(7);
    const customer = await as(srv.base, "owner@closure.example", PW);
    let meera = await as(srv.base, "meera@counsel.example"); // att-krishnan
    const { m } = await analysed(customer, "Our employee in Bengaluru, India was dismissed after six years. We need advice on notice pay and severance. Ref CLOSE7.", {}, { title: "Termination letter CLOSE7", filename: "termination-CLOSE7.txt", text: "Termination of employment. Employee in Bengaluru, India. Confidential reference CLOSE7." });
    const q = await customer.post(`/matters/${m.id}/quote`, { attorney_id: "att-krishnan" });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const ticketId = (await customer.post(`/quotes/${q.body.id}/accept`)).body.ticket.id as string;
    expect((await customer.post(`/tickets/${ticketId}/pay`, { scenario: "succeed" })).body.ticket.status).toBe("open");
    const docId = (await customer.get(`/matters/${m.id}`)).body.documents[0].id as string;

    // Sessions last 12 hours, so everyone signs in again after the clock moves.
    const canUse = async () => (meera = await as(srv.base, "meera@counsel.example"), {
      ticket: (await meera.get(`/tickets/${ticketId}`)).status,
      doc: (await meera.get(`/documents/${docId}`)).status,
      link: (await meera.post(`/documents/${docId}/link`)).status,
      listed: JSON.stringify((await meera.get("/documents")).body).includes(docId),
      searched: JSON.stringify((await meera.get("/documents?q=CLOSE7")).body).includes(docId),
      tickets: JSON.stringify((await meera.get("/tickets")).body).includes(ticketId),
    });
    const open = { ticket: 200, doc: 200, link: 200, listed: true, searched: true, tickets: true };

    await meera.post(`/tickets/${ticketId}/acknowledge`, { confidentiality: true, conflict: false });
    // Before closure.
    expect(await canUse()).toEqual(open);
    await meera.post(`/tickets/${ticketId}/start`);
    expect((await meera.post(`/tickets/${ticketId}/resolve`, { summary: "Retrenchment rules apply to this dismissal.", advice: "Treat the dismissal as retrenchment and pay notice and severance as set out." })).status).toBe(200);
    expect(await canUse()).toEqual(open);
    // Closed by the customer: the 7 days start.
    const closed = await customer.post(`/tickets/${ticketId}/close`);
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const closedAt = Date.parse(p.tickets.tickets.get(ticketId)!.closed_at!);
    expect(await canUse()).toEqual(open);
    clock = new Date(closedAt + 3 * DAY);
    expect(await canUse()).toEqual(open);
    clock = new Date(closedAt + 7 * DAY - 60_000); // one minute before the end
    expect(await canUse()).toEqual(open);
    expect(p.vault.docs.get(docId)!.shared_with_attorneys).toContain("att-krishnan");
    const link = (await meera.post(`/documents/${docId}/link`)).body.url as string;

    // Expired: exactly 7 days after closure, refused on every route, including an earlier link.
    clock = new Date(closedAt + 7 * DAY);
    expect(await canUse()).toEqual({ ticket: 404, doc: 404, link: 404, listed: false, searched: false, tickets: false });
    const dl = await fetch(`${srv.base}${link}`, { headers: { cookie: meera.cookie } });
    expect(dl.status).not.toBe(200);
    expect(await dl.text()).not.toContain("CLOSE7");
    expect((await meera.post(`/tickets/${ticketId}/messages`, { body: "one more thing" })).status).toBe(404);
    expect((await meera.get(`/matters/${m.id}`)).status).toBe(404);
    // The share is removed and the revocation recorded (not only hidden).
    expect(p.vault.docs.get(docId)!.shared_with_attorneys).not.toContain("att-krishnan");
    const admin = await as(srv.base, "ops@gld.example");
    const customerNow = await as(srv.base, "owner@closure.example", PW);
    const audit = (await admin.get("/admin/audit")).body as any[];
    expect(audit.some((l) => l.action === "document.unshared" && l.target.id === docId && /7 days after ticket/.test(l.detail))).toBe(true);
    // The customer and the admin keep access; the lawyer's earnings still count the paid ticket.
    expect((await customerNow.get(`/documents/${docId}`)).status).toBe(200);
    expect((await customerNow.get(`/tickets/${ticketId}`)).status).toBe(200);
    expect((await admin.get(`/tickets/${ticketId}`)).status).toBe(200);
    const earnings = (await meera.get("/overview")).body.earnings.by_currency;
    expect(Object.values(earnings).reduce((n: number, e: any) => n + e.tickets, 0)).toBeGreaterThan(0);
  });

  it("the 7-day rule is enforced at read time even before the share list is cleared", () => {
    const t = { attorney_id: "att-krishnan", closed_at: new Date(START.getTime()).toISOString() } as any;
    expect(p.tickets.attorneyAccessOpen(t, new Date(START.getTime() + 7 * DAY - 1))).toBe(true);
    expect(p.tickets.attorneyAccessOpen(t, new Date(START.getTime() + 7 * DAY))).toBe(false);
    expect(p.tickets.attorneyAccessOpen({ attorney_id: "att-krishnan", closed_at: null } as any, new Date(START.getTime() + 999 * DAY))).toBe(true);
  });
});

// ------------------------------------------------------------------ 5. services without a price
describe("a service with no price configured is free for now", () => {
  let p: Platform;
  let srv: { server: Server; base: string };
  let sg: Client;
  beforeAll(async () => {
    p = createPlatform({ now: () => START, claude: null, research: null });
    await seedDemo(p);
    srv = await serve(p);
    createTestCustomer(p, { organisation: "Free Service Pte Ltd", country: "Singapore", name: "Free Owner", email: "owner@free.example", password: PW });
    sg = await as(srv.base, "owner@free.example", PW);
  });
  afterAll(() => srv.server.close());

  it("starts the consultation at once with no payment, payment request or invoice", async () => {
    const cards = JSON.stringify(p.rates.cards.list());
    const { m } = await analysed(sg, "We received a letter of demand from a supplier's lawyers in Singapore claiming S$40,000. We must reply within 14 days.", { country: "Singapore" });
    const q = await sg.post(`/matters/${m.id}/quote`, { attorney_id: "att-lim" }); // licensed in Singapore
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    expect(q.body).toMatchObject({ free: true, total_minor: 0, rate_card_id: null });
    expect(q.body.scope).toMatch(/free for now/);
    const accepted = await sg.post(`/quotes/${q.body.id}/accept`);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
    expect(accepted.body.payment).toBeNull();
    const ticketId = accepted.body.ticket.id as string;
    const view = (await sg.get(`/tickets/${ticketId}`)).body;
    expect(view.status).toBe("open");
    expect(view.payments).toEqual([]);
    expect(p.payments.forTicket(ticketId)).toEqual([]);
    expect(p.payments.payments.list()).not.toContainEqual(expect.objectContaining({ ticket_id: ticketId }));
    const pay = await sg.post(`/tickets/${ticketId}/pay`, { scenario: "succeed" });
    expect(pay.status).toBe(409);
    expect(pay.body.error).toMatch(/free for now/);
    // The lawyer is assigned and the ticket is active, as for a paid one.
    const t = p.tickets.tickets.get(ticketId)!;
    expect(t.attorney_id).toBe("att-lim");
    expect(t.esc_ticket_id).toEqual(expect.any(String));
    expect(t.payment_id).toBeNull();
    // Existing rate cards are untouched.
    expect(JSON.stringify(p.rates.cards.list())).toBe(cards);
  });

  it("priced services keep their price and still require payment", async () => {
    const india = await as(srv.base, "ananya@acme.example");
    const { m } = await analysed(india, "Our employee in Bengaluru, India was dismissed after six years. We need advice on notice pay and severance.");
    const q = await india.post(`/matters/${m.id}/quote`, { attorney_id: "att-krishnan" });
    expect(q.status).toBe(201);
    expect(q.body.free).toBeUndefined();
    expect(q.body.rate_card_id).toEqual(expect.any(String));
    expect(q.body.total_minor).toBeGreaterThan(0);
    const accepted = await india.post(`/quotes/${q.body.id}/accept`);
    expect(accepted.body.ticket.status).toBe("payment_pending");
    expect(accepted.body.payment).not.toBeNull();
  });
});

// ------------------------------------------------------------------ 3. sandbox payments for UAT
describe("UAT runs sandbox payments; there is no live payment processing", () => {
  it("GLD_PAYMENTS=sandbox enables sandbox payments, including in production mode", async () => {
    expect(resolveRuntime({ GLD_MODE: "production", GLD_PAYMENTS: "sandbox" }).payments).toBe("sandbox");
    expect(resolveRuntime({ GLD_MODE: "production" }).payments).toBe("disabled");
    expect(() => resolveRuntime({ GLD_PAYMENTS: "live" })).toThrow(RuntimeConfigError);
    const p = createPlatform({ now: () => START, claude: null, research: null, env: { ...KEYS, GLD_MODE: "production", GLD_PAYMENTS: "sandbox" } });
    try {
      expect(p.runtime.payments).toBe("sandbox");
      expect(p.payments.adapter.connected()).toBe(true);
      expect(p.payments.adapter.constructor.name).toBe("SandboxPaymentAdapter");
    } finally {
      p.close();
    }
  });
});

// ------------------------------------------------------------------ 7. Singapore knowledge base
describe("Singapore answers use and cite GLD's Singapore knowledge base", () => {
  const prompts: string[] = [];
  const recorder: AnswerGenerator = { async generate(req) { prompts.push(req.question); return "Summary from the model for this matter."; } };
  let srv: { server: Server; base: string };
  let sg: Client;
  const kb = loadSgKnowledge(START).provisions;
  beforeAll(async () => {
    const p = createPlatform({ now: () => START, claude: recorder, research: null });
    await seedDemo(p);
    srv = await serve(p);
    createTestCustomer(p, { organisation: "Merlion Data Pte Ltd", country: "Singapore", name: "Merlion Owner", email: "owner@merlion.example", password: PW });
    sg = await as(srv.base, "owner@merlion.example", PW);
  });
  afterAll(() => srv.server.close());

  it("retrieval finds the relevant provisions and nothing for unrelated questions", () => {
    const ids = (q: string) => searchSgKnowledge(q, START).map((m) => m.provision.id);
    expect(ids("How much CPF do I need to pay for my new employee in Singapore who is a citizen?")[0]).toBe("cpf-who-must-contribute");
    expect(ids("We had a data breach of customer personal data in Singapore. Do we need to notify PDPC?")).toEqual(expect.arrayContaining(["data-breach-notification", "data-breach-assessment"]));
    expect(ids("What is the notice period for an employee resigning in Singapore?")).toContain("notice-contractual");
    expect(ids("How do I register a trademark in Singapore?")).toEqual([]);
    expect(ids("Our customer in Singapore owes us money on an invoice.")).toEqual([]);
    // Generic words alone never match.
    expect(ids("Singapore employee employer salary contract notice")).toEqual([]);
    expect(searchSgKnowledge("cpf personal data notify pdpc employment pass work permit notice period", START).length).toBeLessThanOrEqual(5);
  });

  it("cites the provisions used, exactly as in the knowledge base, and never as lawyer reviewed", async () => {
    const { answer } = await analysed(sg, "We had a data breach of customer personal data in Singapore last week. Do we need to notify PDPC and the affected customers?", { country: "Singapore" });
    const sources = answer.knowledge_sources as any[];
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.map((s) => s.ref)).toEqual(sources.map((_, i) => `SG-${i + 1}`));
    expect(sources.map((s) => s.provision_id)).toContain("data-breach-notification");
    for (const s of sources) {
      const prov = kb.find((k) => k.id === s.provision_id)!;
      expect(prov, s.provision_id).toBeDefined();
      // Nothing invented: every field comes from the pack.
      expect(s).toMatchObject({ title: prov.title, basis: prov.basis, url: prov.url, section: prov.section_cited, source_checked_on: prov.source_checked_on, status: prov.status_note });
      expect(s.document).toBe(`Singapore knowledge base, ${prov.pack}.json`);
      expect(prov.status).not.toBe("lawyer_reviewed");
      expect(s.status).not.toMatch(/^Reviewed by/);
    }
    expect(answer.knowledge_note).toMatch(/not been reviewed by a qualified Singapore lawyer/);
    expect(answer.limitations).toContain(answer.knowledge_note);
    // The model is given the numbered extracts to cite.
    const prompt = prompts.at(-1)!;
    expect(prompt).toContain("[SG-1]");
    expect(prompt).toContain(sources[0].title);
  });

  it("says plainly when no Singapore source was found", async () => {
    const { answer } = await analysed(sg, "How do I register a trademark for my company's brand name in Singapore?", { country: "Singapore" });
    expect(answer.knowledge_sources).toEqual([]);
    expect(answer.knowledge_note).toMatch(/could not be verified against the available Singapore knowledge base/);
    expect(answer.knowledge_note).toMatch(/not as confirmed Singapore law/);
    expect(prompts.at(-1)).toMatch(/no provision in GLD's Singapore knowledge base matched/);
    expect(prompts.at(-1)).not.toContain("[SG-1]");
  });

  it("keeps GLD's risk classification and lawyer-review warning", async () => {
    const { answer } = await analysed(sg, "We received a court summons from the Singapore State Courts about an employee we dismissed without notice, who claims wrongful dismissal. The hearing is in 3 days and we must respond urgently.", { country: "Singapore" });
    expect((answer.knowledge_sources as any[]).length).toBeGreaterThan(0);
    expect(["high", "critical"]).toContain(answer.risk.level);
    expect(answer.attorney_recommended).toBe(true);
    expect(answer.executive_summary).toMatch(/^(High|Critical) risk\. A qualified lawyer should review this matter/);
  });

  it("other countries' answers are unchanged: no Singapore sources or note", async () => {
    const india = await as(srv.base, "ananya@acme.example");
    const { answer } = await analysed(india, "Do we need to register for provident fund (EPF) contributions for new employees in Bengaluru, India?", { country: "India" });
    expect(answer.knowledge_sources).toBeUndefined();
    expect(answer.knowledge_note).toBeUndefined();
    expect(prompts.at(-1)).not.toContain("[SG-");
  });
});

// ------------------------------------------------------------------ 1. plaintext cleanup
describe("plain-text document copies are removed; encrypted originals and records are preserved", () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** A file database with documents whose doc_vault records hold plain-text copies, as before encryption. */
  async function legacyDb() {
    const dir = mkdtempSync(join(tmpdir(), "gld-cleanup-test-"));
    dirs.push(dir);
    const file = join(dir, "gld.sqlite");
    const p = createPlatform({ dbFile: file, now: () => START, claude: null, research: null, env: KEYS });
    await seedDemo(p);
    const orgId = p.orgs.list()[0]!.id;
    for (const n of [1, 2, 3]) await p.vault.upload(systemCtx, orgId, { title: `Agreement ${n}`, filename: `agreement-${n}.txt`, text: `Services agreement ${n}. PLAINTEXT-MARKER-${n} confidential terms.` });
    const store = new SqliteVaultStore(p.db, p.secrets);
    const docs = p.vault.docs.list();
    const put = p.db.db.prepare("UPDATE vault_records SET data = ? WHERE id = ?");
    for (const d of docs.filter((x) => /PLAINTEXT-MARKER/.test(p.secrets.decrypt(x.content_enc)))) {
      const rec = (await store.get(d.vault_record_id!))!;
      const text = p.secrets.decrypt(d.content_enc);
      // Agreement 3's copy differs from its original: it must be kept (encrypted), not deleted.
      put.run(JSON.stringify({ ...rec, content: text.includes("MARKER-3") ? `${text} EDITED-COPY-MARKER` : text }), d.vault_record_id!);
    }
    // A legacy opinion record (not a document copy): kept, encrypted in place.
    const opinion = { ...(await store.get(docs[0]!.vault_record_id!))!, id: "legacy-opinion-1", advice: "LEGACY-ADVICE-MARKER pay notice and severance." };
    delete (opinion as any).sealed;
    p.db.db.prepare("INSERT INTO vault_records (id, org_id, owner_id, status, ref, created_at, updated_at, data) VALUES (?, NULL, NULL, NULL, NULL, ?, ?, ?)").run("legacy-opinion-1", START.toISOString(), START.toISOString(), JSON.stringify(opinion));
    return { dir, file, p, store };
  }
  const rawText = (p: Platform) => (p.db.db.prepare("SELECT data FROM vault_records").all() as { data: string }[]).map((r) => r.data).join("\n");

  it("a dry run reports and changes nothing", async () => {
    const { p } = await legacyDb();
    const before = rawText(p);
    const r = await plaintextCleanup(p.db, p.secrets, p.vault.docs.list());
    expect(r).toMatchObject({ applied: false, plaintext_records: 4, copies_removed: 2, encrypted_in_place: 4 });
    expect(r.documents_ok).toBe(r.documents);
    expect(rawText(p)).toBe(before);
    p.close();
  });

  it("refuses with the wrong keys and changes nothing", async () => {
    const { file, p } = await legacyDb();
    const before = rawText(p);
    p.close();
    const wrong = createPlatform({ dbFile: file, now: () => START, claude: null, research: null, env: { GLD_DATA_KEY: "5".repeat(64), GLD_URL_SECRET: "6".repeat(64) } });
    await expect(plaintextCleanup(wrong.db, wrong.secrets, wrong.vault.docs.list(), true)).rejects.toThrow(CleanupRefused);
    expect(rawText(wrong)).toBe(before);
    wrong.close();
  });

  it("removes identical copies, encrypts the rest, and every document still opens", async () => {
    const { file, p, store } = await legacyDb();
    const ids = (p.db.db.prepare("SELECT id FROM vault_records ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    const docCount = p.vault.docs.list().length;
    const r = await plaintextCleanup(p.db, p.secrets, p.vault.docs.list(), true);
    expect(r).toMatchObject({ applied: true, copies_removed: 2, encrypted_in_place: 4 });
    expect(r.notes).toEqual([expect.objectContaining({ note: expect.stringMatching(/differs from the encrypted original/) })]);
    // Records and documents preserved.
    expect((p.db.db.prepare("SELECT id FROM vault_records ORDER BY id").all() as { id: string }[]).map((x) => x.id)).toEqual(ids);
    expect(p.vault.docs.list().length).toBe(docCount);
    // No plain text left in the table, nor in the database file.
    expect(rawText(p)).not.toMatch(/PLAINTEXT-MARKER|LEGACY-ADVICE-MARKER|EDITED-COPY-MARKER/);
    // Encrypted documents still open, search still works, the kept records read back.
    const admin = { user: p.auth.users.list().find((u) => u.role === "admin")! } as any;
    for (const d of p.vault.docs.list()) expect(p.vault.content(admin, d.id).text.length).toBeGreaterThan(0);
    expect(p.vault.list(admin, { q: "PLAINTEXT-MARKER-1" }).length).toBe(1);
    expect((await store.get("legacy-opinion-1") as any).advice).toMatch(/LEGACY-ADVICE-MARKER/);
    // Running again finds nothing to do.
    expect((await plaintextCleanup(p.db, p.secrets, p.vault.docs.list(), true)).plaintext_records).toBe(0);
    p.close();
    expect(readFileSync(file).toString("latin1")).not.toMatch(/PLAINTEXT-MARKER|LEGACY-ADVICE-MARKER/);
  });

  it("the command backs up and verifies before cleaning up", async () => {
    const { dir, file, p } = await legacyDb();
    p.close();
    const env = { ...process.env, ...KEYS, GLD_DB: file };
    const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const dry = execFileSync(process.execPath, [tsx, "scripts/gld-cleanup-plaintext.ts"], { env, encoding: "utf8" });
    expect(dry).toMatch(/Dry run: nothing changed/);
    expect(existsSync(join(dir, "backups"))).toBe(false);
    const out = execFileSync(process.execPath, [tsx, "scripts/gld-cleanup-plaintext.ts", "--apply"], { env, encoding: "utf8" });
    expect(out).toMatch(/Backup written and verified/);
    expect(out).toMatch(/plain-text document copies removed: 2/);
    const backups = readdirSync(join(dir, "backups"));
    expect(backups).toEqual([expect.stringMatching(/^gld-pre-cleanup-\d{8}T\d{6}Z\.sqlite$/)]);
    // The backup is the pre-cleanup state (so it can be restored); the live file is clean.
    expect(readFileSync(join(dir, "backups", backups[0]!)).toString("latin1")).toMatch(/PLAINTEXT-MARKER/);
    expect(readFileSync(file).toString("latin1")).not.toMatch(/PLAINTEXT-MARKER/);
    const after = createPlatform({ dbFile: file, now: () => START, claude: null, research: null, env: KEYS });
    for (const d of after.vault.docs.list()) expect(() => after.secrets.decrypt(d.content_enc)).not.toThrow();
    after.close();
  }, 60_000);
});
