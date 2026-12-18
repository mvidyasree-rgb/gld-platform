// Regression tests for bugs found in end-to-end QA of the customer -> attorney -> admin workflow.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EscalationError } from "../src/attorney_escalation/index.js";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { asGldError, createGldServer } from "../src/gld/server.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";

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
    return { status: res.status, body: (await res.json()) as any };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b);
  async login(email: string, password = PW) {
    expect((await this.post("/auth/login", { email, password })).status).toBe(200);
    return this;
  }
}

describe("end-to-end workflow regressions", () => {
  const clock = new Date("2026-12-14T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  let n = 0;

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    seedNetwork(p);
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: PW });
    for (const a of p.matching.list().filter((x) => x.verification.status === "verified")) {
      p.auth.createUser({ email: `${a.id}@counsel.example`, name: a.name, role: "attorney", org_id: null, org_role: null, attorney_id: a.id, title: null, password: PW });
    }
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  async function customer() {
    // Created through the service: the sign-up endpoint is rate-limited per address.
    n++;
    createTestCustomer(p, { organisation: `QA Org ${n}`, country: "India", name: "QA Person", email: `qa${n}@org.example`, password: PW });
    return new Client(base).login(`qa${n}@org.example`);
  }
  /** A customer with an analysed employment matter in India and a fixed-fee quote. */
  async function quoted() {
    const c = await customer();
    const m = (await c.post("/matters", { description: "We need to terminate an engineer in Bengaluru, India after a restructuring. What notice and severance do we owe?", channel: "web" })).body;
    expect((await c.post(`/matters/${m.id}/analyse`, {})).status).toBe(200);
    const recs = (await c.get(`/matters/${m.id}/attorneys`)).body.recommendations;
    expect(recs.length).toBeGreaterThan(0);
    const q = (await c.post(`/matters/${m.id}/quote`, { attorney_id: recs[0].attorney_id })).body;
    return { c, m, q, attorneyId: recs[0].attorney_id as string };
  }

  it("accepting the same quote twice returns the same ticket instead of cancelling it", async () => {
    const { c, q } = await quoted();
    const [a, b] = await Promise.all([c.post(`/quotes/${q.id}/accept`), c.post(`/quotes/${q.id}/accept`)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.ticket.id).toBe(b.body.ticket.id);
    const again = await c.post(`/quotes/${q.id}/accept`);
    expect(again.body.ticket.id).toBe(a.body.ticket.id);
    const live = (await c.get("/tickets")).body.filter((t: any) => (t.ticket ?? t).status !== "cancelled");
    expect(live).toHaveLength(1);
    expect((await c.get(`/tickets/${a.body.ticket.id}`)).body.ticket.status).toBe("payment_pending");
  });

  it("a double-clicked payment charges and activates the ticket once", async () => {
    const { c, q } = await quoted();
    const t = (await c.post(`/quotes/${q.id}/accept`)).body.ticket;
    const [x, y] = await Promise.all([c.post(`/tickets/${t.id}/pay`, { scenario: "succeed" }), c.post(`/tickets/${t.id}/pay`, { scenario: "succeed" })]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const v = (await c.get(`/tickets/${t.id}`)).body;
    expect(v.ticket.status).toBe("open");
    expect(v.payments.filter((pm: any) => pm.status === "succeeded")).toHaveLength(1);
  });

  it("answers invalid ticket transitions with 409 and a plain message, not a server error", async () => {
    const { c, q, attorneyId } = await quoted();
    const t = (await c.post(`/quotes/${q.id}/accept`)).body.ticket;
    await c.post(`/tickets/${t.id}/pay`, { scenario: "succeed" });
    const att = await new Client(base).login(`${attorneyId}@counsel.example`);
    expect((await att.post(`/tickets/${t.id}/acknowledge`, { confidentiality: true, conflict: false })).status).toBe(200);
    expect((await att.post(`/tickets/${t.id}/start`)).status).toBe(200);
    const twice = await att.post(`/tickets/${t.id}/start`);
    expect(twice.status).toBe(409);
    expect(twice.body.error).toBe("This ticket is already in progress.");
    expect((await att.post(`/tickets/${t.id}/resolve`, { summary: "Give notice and pay compensation", advice: "Give 30 days' notice or pay in lieu, plus retrenchment compensation." })).status).toBe(200);
    const late = await att.post(`/tickets/${t.id}/messages`, { body: "One more thing" });
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/resolved/);
  });

  it("maps attorney-engine errors to API errors", () => {
    expect(asGldError(new EscalationError("invalid_transition", "Ticket GLD-000002 cannot move from in_progress to in_progress."))?.status).toBe(409);
    expect(asGldError(new EscalationError("not_assigned", "x"))?.status).toBe(403);
    expect(asGldError(new EscalationError("not_found", "x"))?.status).toBe(404);
    expect(asGldError(new Error("boom"))).toBeNull();
  });

  it("keeps matching working after an admin adds and verifies an attorney", async () => {
    const admin = await new Client(base).login("admin@gld.example");
    const add = await admin.post("/admin/attorneys", { id: "att-new-hire", name: "Adv. New Hire", email: "new@firm.example", countries: ["India"], practice_areas: ["employment"] });
    expect(add.status).toBe(201);
    expect((await admin.post("/admin/attorneys/att-new-hire/verify", { decision: "verified", note: "Checked." })).status).toBe(200);
    const c = await customer();
    const m = (await c.post("/matters", { description: "We need to terminate an engineer in Bengaluru, India after a restructuring. What do we owe?", channel: "web" })).body;
    await c.post(`/matters/${m.id}/analyse`, {});
    const recs = (await c.get(`/matters/${m.id}/attorneys`)).body.recommendations;
    expect(recs.length).toBeGreaterThan(0);
  });

  it("only accepts a supported country as a fact correction or answer", async () => {
    const c = await customer();
    const m = (await c.post("/matters", { description: "Our supplier wants to end our services contract early without notice. What can we do?", channel: "web" })).body;
    const bad = await c.post(`/matters/${m.id}/facts`, { facts: { country: "Rohan Mehta" } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/isn't a country GLD covers/);
    const ok = await c.post(`/matters/${m.id}/facts`, { facts: { country: "india" } });
    expect(ok.status).toBe(200);
    expect(ok.body.triage.country).toBe("India");
    expect((await c.post(`/matters/${m.id}/answers`, { answers: { country: "Narnia" } })).status).toBe(400);
  });

  it("offers India as a quick answer when it asks for the country", async () => {
    const c = await customer();
    const m = (await c.post("/matters", { description: "We want to dismiss an employee for repeated absence. What process do we need?", channel: "web" })).body;
    const ask = m.triage.missing_info.find((q: any) => q.field === "country");
    expect(ask?.options?.[0]).toBe("India");
  });
});
