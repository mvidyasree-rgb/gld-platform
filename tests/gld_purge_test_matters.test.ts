// Removing synthetic QA test matters: everything that belongs to them goes, nothing else is touched,
// the audit log is kept, and anything that isn't a test organisation is refused.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { PurgeRefused, purgeTestMatters } from "../src/gld/maintenance/purge_test_matters.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password for the purge";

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

describe("purging synthetic test matters", () => {
  let p: Platform;
  let server: Server;
  let base: string;
  const as = async (email: string, password = DEMO_PASSWORD) => {
    const c = new Client(base);
    expect((await c.post("/auth/login", { email, password })).status).toBe(200);
    return c;
  };
  /** A matter with a document, a paid ticket, a lawyer's opinion and notifications. */
  const fullMatter = async (email: string, marker: string) => {
    const c = await as(email, PW);
    let m = (await c.post("/matters", { description: `Our employee in Bengaluru, India was dismissed after six years. Advice on notice pay and severance. Ref ${marker}.`, document: { title: `Letter ${marker}`, filename: `letter-${marker}.txt`, text: `Termination of employment. ${marker}` } })).body;
    for (let i = 0; i < 8 && m.triage.missing_info.length; i++) m = (await c.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.options?.[0] ?? "Not sure"])) })).body;
    expect((await c.post(`/matters/${m.id}/analyse`)).status).toBe(200);
    const q = await c.post(`/matters/${m.id}/quote`, { attorney_id: "att-krishnan" });
    const ticketId = (await c.post(`/quotes/${q.body.id}/accept`)).body.ticket.id as string;
    expect((await c.post(`/tickets/${ticketId}/pay`, { scenario: "succeed" })).status).toBe(200);
    const meera = await as("meera@counsel.example");
    expect((await meera.post(`/tickets/${ticketId}/acknowledge`, { confidentiality: true, conflict: false })).status).toBe(200);
    expect((await meera.post(`/tickets/${ticketId}/resolve`, { summary: "Treat it as a retrenchment.", advice: `Pay notice and compensation. ${marker}` })).status).toBe(200);
    expect((await c.post(`/tickets/${ticketId}/disputes`, { reason: "The opinion misses the gratuity point entirely." })).status).toBe(201);
    return { number: m.number as string, matterId: m.id as string, ticketId };
  };
  const rowsFor = (matterId: string, ticketId: string) => {
    const sql = p.db.db;
    const one = (q: string, ...a: string[]) => (sql.prepare(q).get(...a) as { n: number }).n;
    return {
      matters: one("SELECT count(*) n FROM matters WHERE id = ?", matterId),
      documents: one("SELECT count(*) n FROM documents WHERE ref = ?", matterId),
      ai_runs: one("SELECT count(*) n FROM ai_runs WHERE ref = ?", matterId),
      quotes: one("SELECT count(*) n FROM quotes WHERE ref = ?", matterId),
      tickets: one("SELECT count(*) n FROM tickets WHERE ref = ?", matterId),
      payments: one("SELECT count(*) n FROM payments WHERE ref = ?", ticketId),
      disputes: one("SELECT count(*) n FROM disputes WHERE ref = ?", ticketId),
      notifications: one("SELECT count(*) n FROM notifications WHERE data LIKE ?", `%${ticketId}%`),
    };
  };

  beforeAll(async () => {
    p = createPlatform({ claude: null, research: null });
    await seedDemo(p);
    server = createGldServer({ platform: p, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    createTestCustomer(p, { organisation: "QA Test Org", country: "India", name: "QA Customer", email: "qa-buyer@example.com", password: PW });
    createTestCustomer(p, { organisation: "Other Test Org", country: "India", name: "Other Customer", email: "other-buyer@example.com", password: PW });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("removes everything that belongs to the matters, keeps everything else and the audit log", async () => {
    const a = await fullMatter("qa-buyer@example.com", "PURGE-A");
    const b = await fullMatter("qa-buyer@example.com", "PURGE-B");
    const keep = await fullMatter("other-buyer@example.com", "KEEP-C");
    const before = rowsFor(a.matterId, a.ticketId);
    for (const n of Object.values(before)) expect(n).toBeGreaterThan(0);
    const escId = p.tickets.tickets.get(a.ticketId)!.esc_ticket_id!;
    const auditBefore = p.db.db.prepare("SELECT count(*) n FROM audit_logs").get() as { n: number };

    // Dry run: counts only.
    const plan = purgeTestMatters(p, "qa-buyer@example.com", [a.number, b.number]);
    expect(plan.applied).toBe(false);
    expect(plan.rows.matters).toBe(2);
    expect(plan.rows.tickets).toBe(2);
    expect(plan.rows.esc_tickets).toBe(2);
    expect(plan.rows.vault_records).toBeGreaterThanOrEqual(2);
    expect(rowsFor(a.matterId, a.ticketId)).toEqual(before);

    const done = purgeTestMatters(p, "qa-buyer@example.com", [a.number, b.number], true);
    expect(done.applied).toBe(true);
    for (const t of [a, b]) for (const n of Object.values(rowsFor(t.matterId, t.ticketId))) expect(n).toBe(0);
    expect(p.db.db.prepare("SELECT 1 FROM esc_tickets WHERE id = ?").get(escId)).toBeUndefined();
    // The other organisation's matter is untouched.
    for (const n of Object.values(rowsFor(keep.matterId, keep.ticketId))) expect(n).toBeGreaterThan(0);
    // The audit log is kept, and records the purge.
    const auditAfter = p.db.db.prepare("SELECT count(*) n FROM audit_logs").get() as { n: number };
    expect(auditAfter.n).toBe(auditBefore.n + 1);
    expect(p.audit.logs.list({ status: "platform.test_matters_purged" })[0]!.detail).toContain(a.number);
    // The app still works for the customer: the purged matters are gone, the lawyer's other work is intact.
    const c = await as("qa-buyer@example.com", PW);
    const mine = JSON.stringify((await c.get("/matters")).body);
    expect(mine).not.toContain(a.matterId);
    expect((await c.get(`/matters/${a.matterId}`)).status).toBe(404);
    expect((await (await as("other-buyer@example.com", PW)).get(`/tickets/${keep.ticketId}`)).status).toBe(200);
  });

  it("refuses anything that is not a synthetic test organisation's own matter", async () => {
    const keep = await fullMatter("other-buyer@example.com", "KEEP-D");
    // Another organisation's matter.
    expect(() => purgeTestMatters(p, "qa-buyer@example.com", [keep.number], true)).toThrow(PurgeRefused);
    // A non-test account (the demo customer is not @example.com).
    expect(() => purgeTestMatters(p, "ananya@acme.example", ["M-00001"], true)).toThrow(/not a test account/);
    // A test account in an organisation that also has a real user.
    p.auth.createUser({ email: "real.person@realco.com", name: "Real Person", role: "customer", org_id: p.auth.findByEmail("other-buyer@example.com")!.org_id, org_role: "member", attorney_id: null, title: null, password: PW });
    expect(() => purgeTestMatters(p, "other-buyer@example.com", [keep.number], true)).toThrow(/not test accounts/);
    expect(() => purgeTestMatters(p, "qa-buyer@example.com", ["M-99999"])).toThrow(/not found/);
    expect((await (await as("other-buyer@example.com", PW)).get(`/tickets/${keep.ticketId}`)).status).toBe(200);
  });
});
