// Lawyer access safeguards (18 December 2026):
//  1. a suspended (no longer verified) lawyer loses access to their tickets at once, and the admins
//     are told which tickets to reassign; the new lawyer can finish the work;
//  2. a resolved ticket the customer neither closes nor disputes closes itself after 14 days, so the
//     lawyer's access then ends under the 7-day rule instead of staying open;
//  3. a lawyer confirms confidentiality and no conflict of interest before the matter opens to them,
//     or declares a conflict, which ends their access and asks the admins to reassign.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { ATTORNEY_ACCESS_DAYS_AFTER_CLOSE, AUTO_CLOSE_DAYS_AFTER_RESOLVED } from "../src/gld/services/tickets.js";
import { createTestCustomer } from "./helpers/accounts.js";

const START = new Date("2026-12-18T09:00:00Z");
const PW = "a long test password for lawyer access";
const DAY = 86_400_000;
const ACK = { confidentiality: true, conflict: false };
const OPINION = { summary: "Treat the dismissal as a retrenchment.", advice: "Pay notice, retrenchment compensation and gratuity on these facts." };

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

describe("lawyer access safeguards", () => {
  let clock = START;
  let p: Platform;
  let server: Server;
  let base: string;
  let n = 0;
  const as = async (email: string, password = DEMO_PASSWORD) => {
    const c = new Client(base);
    expect((await c.post("/auth/login", { email, password })).status, `sign in ${email}`).toBe(200);
    return c;
  };
  /** A paid ticket for Meera (att-krishnan) on a new matter with one document. */
  const paidTicket = async (marker: string) => {
    const customer = await as("owner@access.example", PW);
    let m = (await customer.post("/matters", { description: `Our employee in Bengaluru, India was dismissed after six years. We need advice on notice pay and severance. Ref ${marker}.`, document: { title: `Termination letter ${marker}`, filename: `termination-${marker}.txt`, text: `Termination of employment. Employee: Rohan Mehta, Bengaluru, India. Six years of service. ${marker}` } })).body;
    for (let i = 0; i < 8 && m.triage.missing_info.length; i++) m = (await customer.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.options?.[0] ?? "Not sure"])) })).body;
    expect((await customer.post(`/matters/${m.id}/analyse`)).status).toBe(200);
    const q = await customer.post(`/matters/${m.id}/quote`, { attorney_id: "att-krishnan" });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const ticketId = (await customer.post(`/quotes/${q.body.id}/accept`)).body.ticket.id as string;
    expect((await customer.post(`/tickets/${ticketId}/pay`, { scenario: "succeed" })).body.ticket.status).toBe("open");
    const docId = (await customer.get(`/matters/${m.id}`)).body.documents[0].id as string;
    return { customer, ticketId, docId };
  };

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    await seedDemo(p);
    server = createGldServer({ platform: p, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    createTestCustomer(p, { organisation: "Access Test Pvt Ltd", country: "India", name: "Access Owner", email: "owner@access.example", password: PW });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  // ---------------------------------------------------------------- 3. confidentiality and conflicts
  it("shows only the parties until the lawyer confirms confidentiality and no conflict of interest", async () => {
    const { ticketId, docId } = await paidTicket("ACK1");
    const meera = await as("meera@counsel.example");
    const locked = (await meera.get(`/tickets/${ticketId}`)).body;
    expect(locked.acknowledgement).toMatchObject({ required: true, at: null });
    expect(locked.acknowledgement.parties).toContain("Access Test Pvt Ltd (the client)");
    expect(locked.ai).toBeNull();
    expect(locked.messages).toEqual([]);
    expect(locked.documents).toEqual([]);
    // Nothing else opens, and no work can be done, until the confirmation.
    expect((await meera.get(`/documents/${docId}`)).status).toBe(404);
    expect(JSON.stringify((await meera.get("/documents")).body)).not.toContain(docId);
    for (const [path, body] of [["start", {}], ["messages", { body: "Hello" }], ["request-info", { body: "Please send the contract." }], ["resolve", OPINION]] as const) {
      const r = await meera.post(`/tickets/${ticketId}/${path}`, body);
      expect(r.status, path).toBe(409);
      expect(r.body.error).toMatch(/Confirm confidentiality/);
    }
    expect((await meera.get(`/tickets/${ticketId}/source-feedback`)).status).toBe(409);
    // Confidentiality must be confirmed explicitly.
    expect((await meera.post(`/tickets/${ticketId}/acknowledge`, { confidentiality: false, conflict: false })).status).toBe(400);

    const open = await meera.post(`/tickets/${ticketId}/acknowledge`, ACK);
    expect(open.status).toBe(200);
    expect(open.body.acknowledgement).toMatchObject({ required: false, at: START.toISOString() });
    expect(open.body.ai).not.toBeNull();
    expect(open.body.documents.map((d: any) => d.id)).toContain(docId);
    expect((await meera.get(`/documents/${docId}`)).status).toBe(200);
    expect((await meera.post(`/tickets/${ticketId}/start`)).status).toBe(200);
    // Only the assigned lawyer can confirm, and the client and admin never see the step.
    expect((await (await as("arjun@counsel.example")).post(`/tickets/${ticketId}/acknowledge`, ACK)).status).toBe(404);
    expect((await (await as("owner@access.example", PW)).get(`/tickets/${ticketId}`)).body.acknowledgement).toBeNull();
    const audit = (await (await as("ops@gld.example")).get("/admin/audit")).body as any[];
    expect(audit.some((l) => l.action === "ticket.acknowledged" && l.target.id === ticketId && /no conflict of interest with: Access Test Pvt Ltd/.test(l.detail))).toBe(true);
  });

  it("a declared conflict ends the lawyer's access, asks the admins to reassign, and the new lawyer confirms again", async () => {
    const { ticketId, docId } = await paidTicket("CONFLICT1");
    const meera = await as("meera@counsel.example");
    const r = await meera.post(`/tickets/${ticketId}/acknowledge`, { confidentiality: true, conflict: true, note: "I acted for the employee before." });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ conflict_declared: true });
    const refused = await meera.get(`/tickets/${ticketId}`);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/declared a conflict of interest/);
    expect((await meera.get(`/documents/${docId}`)).status).toBe(404);
    expect(JSON.stringify((await meera.get("/tickets")).body)).not.toContain(ticketId);

    const admin = await as("ops@gld.example");
    expect((await admin.get(`/tickets/${ticketId}`)).body.needs_reassignment).toMatch(/declared a conflict of interest/);
    expect((await admin.get("/notifications")).body.some((x: any) => x.kind === "ticket.conflict_declared" && /I acted for the employee before/.test(x.body))).toBe(true);
    expect((await admin.post(`/tickets/${ticketId}/reassign`, { attorney_id: "att-menon" })).status).toBe(200);
    expect((await admin.get(`/tickets/${ticketId}`)).body.needs_reassignment).toBeNull();

    // The new lawyer starts locked too: the earlier lawyer's confirmation doesn't carry over.
    const arjun = await as("arjun@counsel.example");
    expect((await arjun.get(`/tickets/${ticketId}`)).body.acknowledgement.required).toBe(true);
    expect((await arjun.get(`/documents/${docId}`)).status).toBe(404);
    expect((await arjun.post(`/tickets/${ticketId}/acknowledge`, ACK)).status).toBe(200);
    expect((await arjun.get(`/documents/${docId}`)).status).toBe(200);
    expect((await arjun.post(`/tickets/${ticketId}/resolve`, OPINION)).status).toBe(200);
  });

  // ---------------------------------------------------------------- 1. suspended lawyers
  it("a suspended lawyer loses access at once; the admins are told what to reassign; the new lawyer finishes", async () => {
    const { ticketId, docId } = await paidTicket("SUSPEND1");
    const meera = await as("meera@counsel.example");
    expect((await meera.post(`/tickets/${ticketId}/acknowledge`, ACK)).status).toBe(200);
    expect((await meera.post(`/tickets/${ticketId}/start`)).status).toBe(200);
    expect((await meera.get(`/documents/${docId}`)).status).toBe(200);

    const admin = await as("ops@gld.example");
    const suspended = await admin.post("/admin/attorneys/att-krishnan/verify", { decision: "rejected", note: "Suspended pending a licence check." });
    expect(suspended.status).toBe(200);
    expect(suspended.body.verification.status).toBe("rejected");
    const ticketNumber = (await admin.get(`/tickets/${ticketId}`)).body.ticket.number;
    expect(suspended.body.tickets_to_reassign).toContain(ticketNumber);
    expect((await admin.get("/notifications")).body.some((x: any) => x.kind === "attorney.tickets_to_reassign" && x.body.includes(ticketNumber))).toBe(true);
    expect((await admin.get(`/tickets/${ticketId}`)).body.needs_reassignment).toMatch(/no longer verified/);

    // Every route refuses the suspended lawyer, with a clear message on the ticket itself.
    const refused = await meera.get(`/tickets/${ticketId}`);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/profile is not active/);
    expect((await meera.post(`/tickets/${ticketId}/resolve`, OPINION)).status).toBe(403);
    expect((await meera.get(`/documents/${docId}`)).status).toBe(404);
    expect(JSON.stringify((await meera.get("/tickets")).body)).not.toContain(ticketId);

    // The admin reassigns; the new lawyer confirms and delivers the opinion.
    expect((await admin.post(`/tickets/${ticketId}/reassign`, { attorney_id: "att-menon" })).status).toBe(200);
    const arjun = await as("arjun@counsel.example");
    expect((await arjun.post(`/tickets/${ticketId}/acknowledge`, ACK)).status).toBe(200);
    const resolved = await arjun.post(`/tickets/${ticketId}/resolve`, OPINION);
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    expect(resolved.body.status).toBe("resolved");

    // Verified again: access to her remaining tickets comes back (this one now belongs to Arjun).
    expect((await admin.post("/admin/attorneys/att-krishnan/verify", { decision: "verified", note: "Licence confirmed." })).body.tickets_to_reassign).toEqual([]);
    expect((await meera.get(`/tickets/${ticketId}`)).status).toBe(404);
  });

  // ---------------------------------------------------------------- 2. access after resolution
  it("a resolved ticket closes itself after 14 days unless disputed, and the lawyer's access ends 7 days later", async () => {
    expect(AUTO_CLOSE_DAYS_AFTER_RESOLVED).toBe(14);
    const quiet = await paidTicket("AUTO1");
    const disputed = await paidTicket("AUTO2");
    let meera = await as("meera@counsel.example");
    for (const t of [quiet, disputed]) {
      expect((await meera.post(`/tickets/${t.ticketId}/acknowledge`, ACK)).status).toBe(200);
      expect((await meera.post(`/tickets/${t.ticketId}/resolve`, OPINION)).status).toBe(200);
    }
    expect((await disputed.customer.post(`/tickets/${disputed.ticketId}/disputes`, { reason: "The opinion does not address the gratuity amount." })).status).toBe(201);
    const resolvedAt = clock.getTime();

    // One minute before the 14 days: still resolved.
    clock = new Date(resolvedAt + AUTO_CLOSE_DAYS_AFTER_RESOLVED * DAY - 60_000);
    meera = await as("meera@counsel.example");
    expect((await meera.get(`/tickets/${quiet.ticketId}`)).body.status).toBe("resolved");

    // At 14 days: the undisputed ticket closes itself (the housekeeping runs on lawyer and admin requests).
    clock = new Date(resolvedAt + AUTO_CLOSE_DAYS_AFTER_RESOLVED * DAY);
    meera = await as("meera@counsel.example");
    const closed = (await meera.get(`/tickets/${quiet.ticketId}`)).body;
    expect(closed.status).toBe("closed");
    expect(closed.ticket.closed_at).toBe(clock.toISOString());
    expect((await meera.get(`/tickets/${disputed.ticketId}`)).body.status).toBe("resolved");
    const customer = await as("owner@access.example", PW);
    expect((await customer.get("/notifications")).body.some((x: any) => x.kind === "ticket.closed" && /closed automatically 14 days after the final opinion/.test(x.body))).toBe(true);
    const audit = (await (await as("ops@gld.example")).get("/admin/audit")).body as any[];
    expect(audit.some((l) => l.action === "ticket.closed" && l.target.id === quiet.ticketId && /Closed automatically/.test(l.detail))).toBe(true);

    // 7 days after the automatic close, the lawyer's access ends; the disputed ticket stays open to her.
    clock = new Date(clock.getTime() + ATTORNEY_ACCESS_DAYS_AFTER_CLOSE * DAY);
    meera = await as("meera@counsel.example");
    expect((await meera.get(`/tickets/${quiet.ticketId}`)).status).toBe(404);
    expect((await meera.get(`/documents/${quiet.docId}`)).status).toBe(404);
    expect((await meera.get(`/tickets/${disputed.ticketId}`)).status).toBe(200);
    expect((await meera.get(`/documents/${disputed.docId}`)).status).toBe(200);
    // The customer keeps the closed ticket and its documents.
    expect((await (await as("owner@access.example", PW)).get(`/tickets/${quiet.ticketId}`)).status).toBe(200);
  });
});
