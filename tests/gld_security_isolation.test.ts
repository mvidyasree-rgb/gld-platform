// Security regressions found by the GLD audit of commit 70a9f07:
//  1. Attorney opinions (/records) were matched to an organisation by its name, so two
//     organisations with the same name saw each other's opinions.
//  2. A reassigned lawyer kept access to the matter's documents.
//  3. Every uploaded document, and every attorney opinion, was also stored in plain text in
//     the doc_vault table (`vault_records`), beside the encrypted copy.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { SqliteVaultStore } from "../src/gld/db.js";
import { createTestCustomer } from "./helpers/accounts.js";

const NOW = new Date("2026-12-17T09:00:00Z");
const PW = "a long test password for isolation";
const SAME_NAME = "Same Name Technologies Pvt Ltd";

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

let p: Platform;
let server: Server;
let base: string;
const as = async (email: string, password = DEMO_PASSWORD) => {
  const c = new Client(base);
  const r = await c.post("/auth/login", { email, password });
  expect(r.status, `sign in ${email}`).toBe(200);
  return c;
};
/** Raw stored JSON of a table, exactly as written to SQLite. */
const raw = (table: string) => (p.db.db.prepare(`SELECT data FROM ${table}`).all() as { data: string }[]).map((r) => r.data).join("\n");

/** Customer opens a matter with a document, gets a quote from `attorneyId`, accepts and pays. */
async function escalate(c: Client, attorneyId: string, marker: string) {
  const created = await c.post("/matters", {
    description: `Our employee in Bengaluru, India was dismissed after six years. We need advice on notice pay and severance. Ref ${marker}.`,
    document: { title: `Termination letter ${marker}`, filename: `termination-${marker}.txt`, text: `Termination of employment. Employee: Rohan Mehta, Bengaluru, India. Six years of service. Confidential reference ${marker}.` },
  });
  expect(created.status).toBe(201);
  const m = created.body;
  if (m.triage.missing_info.length) {
    const answers = Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.options?.[0] ?? "Not sure"]));
    await c.post(`/matters/${m.id}/answers`, { answers });
  }
  expect((await c.post(`/matters/${m.id}/analyse`)).status).toBe(200);
  const q = await c.post(`/matters/${m.id}/quote`, { attorney_id: attorneyId });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const opened = await c.post(`/quotes/${q.body.id}/accept`);
  const ticketId = opened.body.ticket.id as string;
  expect((await c.post(`/tickets/${ticketId}/pay`, { scenario: "succeed" })).body.ticket.status).toBe("open");
  const docs = (await c.get(`/matters/${m.id}`)).body.documents as any[];
  expect(docs.length).toBeGreaterThan(0);
  return { matterId: m.id as string, ticketId, docId: docs[0].id as string };
}

beforeAll(async () => {
  p = createPlatform({ now: () => NOW, claude: null, research: null });
  await seedDemo(p);
  server = createGldServer({ platform: p });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  createTestCustomer(p, { organisation: SAME_NAME, country: "India", name: "Org A Owner", email: "owner.a@same-a.example", password: PW });
  createTestCustomer(p, { organisation: SAME_NAME, country: "India", name: "Org B Owner", email: "owner.b@same-b.example", password: PW });
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  p.close();
});

describe("1. attorney opinions belong to one organisation, never matched by name", () => {
  it("two organisations with identical names each see only their own opinions", async () => {
    const orgA = p.auth.findByEmail("owner.a@same-a.example")!.org_id!;
    const orgB = p.auth.findByEmail("owner.b@same-b.example")!.org_id!;
    expect(orgA).not.toBe(orgB);
    expect(p.orgs.get(orgA)!.entities).toEqual(p.orgs.get(orgB)!.entities); // the old boundary is identical
    const a = await as("owner.a@same-a.example", PW);
    const b = await as("owner.b@same-b.example", PW);
    const meera = await as("meera@counsel.example");
    const ta = await escalate(a, "att-krishnan", "ORGA1");
    const tb = await escalate(b, "att-krishnan", "ORGB1");
    for (const [t, secret] of [[ta, "OPINION-SECRET-FOR-ORG-A"], [tb, "OPINION-SECRET-FOR-ORG-B"]] as const) {
      await meera.post(`/tickets/${t.ticketId}/acknowledge`, { confidentiality: true, conflict: false }); await meera.post(`/tickets/${t.ticketId}/start`);
      const r = await meera.post(`/tickets/${t.ticketId}/resolve`, { summary: `Summary ${secret}`, advice: `Advice text ${secret}: treat as retrenchment.` });
      expect(r.status).toBe(200);
    }
    const ra = JSON.stringify((await a.get("/records")).body);
    const rb = JSON.stringify((await b.get("/records")).body);
    expect(ra).toContain("OPINION-SECRET-FOR-ORG-A");
    expect(ra).not.toContain("OPINION-SECRET-FOR-ORG-B");
    expect(rb).toContain("OPINION-SECRET-FOR-ORG-B");
    expect(rb).not.toContain("OPINION-SECRET-FOR-ORG-A");
    // Another customer, and the demo organisations, see neither.
    const katrin = await as("katrin@northwind.example");
    const rk = JSON.stringify((await katrin.get("/records")).body);
    expect(rk).not.toMatch(/OPINION-SECRET-FOR-ORG-/);
    // Only customers use /records; lawyers and admins are refused.
    expect((await meera.get("/records")).status).toBe(403);
    expect((await (await as("ops@gld.example")).get("/records")).status).toBe(403);
  });
});

describe("2. a reassigned lawyer loses access at once; the new lawyer gets only this matter", () => {
  it("revokes the previous lawyer's document and ticket access, server-side, and scopes the new lawyer", async () => {
    const a = await as("owner.a@same-a.example", PW);
    const meera = await as("meera@counsel.example");
    const arjun = await as("arjun@counsel.example");
    const admin = await as("ops@gld.example");
    const moved = await escalate(a, "att-krishnan", "MOVE1");
    const kept = await escalate(a, "att-krishnan", "KEEP1"); // Meera stays on this one
    await meera.post(`/tickets/${moved.ticketId}/acknowledge`, { confidentiality: true, conflict: false });
    await meera.post(`/tickets/${kept.ticketId}/acknowledge`, { confidentiality: true, conflict: false });
    // Before: Meera reads the document and holds a signed download link.
    expect((await meera.get(`/documents/${moved.docId}`)).status).toBe(200);
    const link = (await meera.post(`/documents/${moved.docId}/link`)).body.url as string;
    expect((await arjun.get(`/documents/${moved.docId}`)).status).toBe(404);

    const r = await admin.post(`/tickets/${moved.ticketId}/reassign`, { attorney_id: "att-menon" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    // The previous lawyer: every document and ticket route refuses, including the earlier link.
    expect((await meera.get(`/documents/${moved.docId}`)).status).toBe(404);
    expect((await meera.post(`/documents/${moved.docId}/link`)).status).toBe(404);
    const dl = await fetch(`${base}${link}`, { headers: { cookie: meera.cookie } });
    expect(dl.status).not.toBe(200);
    expect(await dl.text()).not.toContain("MOVE1");
    expect(JSON.stringify((await meera.get("/documents")).body)).not.toContain(moved.docId);
    expect(JSON.stringify((await meera.get(`/documents?q=MOVE1`)).body)).not.toContain("MOVE1");
    expect((await meera.get(`/tickets/${moved.ticketId}`)).status).toBe(404);
    expect((await meera.post(`/tickets/${moved.ticketId}/messages`, { body: "still here?" })).status).toBe(404);
    expect((await meera.post(`/tickets/${moved.ticketId}/resolve`, { summary: "A valid opinion summary from the previous lawyer.", advice: "A complete, valid opinion submitted after the ticket was reassigned away." })).status).toBe(404);
    expect((await meera.get(`/matters/${moved.matterId}`)).status).toBe(404);
    expect(JSON.stringify((await meera.get("/tickets")).body)).not.toContain(moved.ticketId);
    // Not over-revoked: Meera keeps the matter she is still assigned to.
    expect((await meera.get(`/documents/${kept.docId}`)).status).toBe(200);
    expect((await meera.get(`/tickets/${kept.ticketId}`)).status).toBe(200);

    // The new lawyer: this matter's documents and ticket (after confirming confidentiality), and nothing else of the customer's.
    await arjun.post(`/tickets/${moved.ticketId}/acknowledge`, { confidentiality: true, conflict: false });
    expect((await arjun.get(`/documents/${moved.docId}`)).status).toBe(200);
    expect((await arjun.get(`/tickets/${moved.ticketId}`)).status).toBe(200);
    expect((await arjun.get(`/documents/${kept.docId}`)).status).toBe(404);
    expect((await arjun.get(`/tickets/${kept.ticketId}`)).status).toBe(404);
    const arjunDocs = (await arjun.get("/documents")).body as any[];
    expect(arjunDocs.every((d) => d.matter_id === moved.matterId || p.vault.docs.get(d.id)?.shared_with_attorneys.includes("att-menon"))).toBe(true);
    expect(arjunDocs.some((d) => d.matter_id === kept.matterId)).toBe(false);

    // A file added after the reassignment reaches the new lawyer only.
    const att = await a.post(`/tickets/${moved.ticketId}/attachments`, { title: "Payslips", filename: "payslips-MOVE1.txt", text: "Payslips for the last three months. MOVE1-LATE" });
    expect(att.status).toBe(200);
    const late = (await a.get(`/matters/${moved.matterId}`)).body.documents.find((d: any) => d.filename === "payslips-MOVE1.txt");
    expect((await arjun.get(`/documents/${late.id}`)).status).toBe(200);
    expect((await meera.get(`/documents/${late.id}`)).status).toBe(404);
    // The revocation is recorded.
    const audit = (await admin.get("/admin/audit")).body as any[];
    expect(audit.some((l) => l.action === "document.unshared" && l.target.id === moved.docId && /att-krishnan/.test(l.detail))).toBe(true);
  });

  it("reassigning back restores access, and reassigning to the same lawyer changes nothing", async () => {
    const a = await as("owner.a@same-a.example", PW);
    const admin = await as("ops@gld.example");
    const meera = await as("meera@counsel.example");
    const t = await escalate(a, "att-krishnan", "BACK1");
    await meera.post(`/tickets/${t.ticketId}/acknowledge`, { confidentiality: true, conflict: false });
    expect((await admin.post(`/tickets/${t.ticketId}/reassign`, { attorney_id: "att-krishnan" })).status).toBe(200);
    expect((await meera.get(`/documents/${t.docId}`)).status).toBe(200);
    expect((await admin.post(`/tickets/${t.ticketId}/reassign`, { attorney_id: "att-menon" })).status).toBe(200);
    expect((await meera.get(`/documents/${t.docId}`)).status).toBe(404);
    expect((await admin.post(`/tickets/${t.ticketId}/reassign`, { attorney_id: "att-krishnan" })).status).toBe(200);
    expect((await meera.get(`/documents/${t.docId}`)).status).toBe(200);
    expect((await (await as("arjun@counsel.example")).get(`/documents/${t.docId}`)).status).toBe(404);
  });
});

describe("3. no plaintext copy of documents or opinions in the database", () => {
  it("stores an uploaded document's text only encrypted, and it still reads, searches and downloads", async () => {
    const a = await as("owner.a@same-a.example", PW);
    const marker = "PLAINTEXT-CANARY-7f3a91";
    const up = await a.post("/documents", { title: "Supplier agreement", filename: "supplier.txt", text: `Master services agreement between the parties. Secret clause ${marker}. Governed by the laws of India.` });
    expect(up.status).toBe(201);
    expect(raw("vault_records")).not.toContain(marker);
    expect(raw("documents")).not.toContain(marker);
    // Access to the encrypted copy is unchanged.
    expect((await a.get(`/documents/${up.body.id}`)).body.text).toContain(marker);
    expect(JSON.stringify((await a.get(`/documents?q=${marker}`)).body)).toContain(up.body.id);
    const link = (await a.post(`/documents/${up.body.id}/link`)).body.url as string;
    expect(await (await fetch(`${base}${link}`, { headers: { cookie: a.cookie } })).text()).toContain(marker);
    // The doc_vault record still exists (title, type, deadlines) without the content.
    const rec = await p.vaultModule.get(p.vault.docs.get(up.body.id)!.vault_record_id!);
    expect(rec).toMatchObject({ kind: "document", title: "Supplier agreement" });
    expect((rec as any).content).toBeUndefined();
  });

  it("stores the attorney opinion text in doc_vault only encrypted, and /records still shows it", async () => {
    const a = await as("owner.a@same-a.example", PW);
    const meera = await as("meera@counsel.example");
    const t = await escalate(a, "att-krishnan", "OPIN1");
    await meera.post(`/tickets/${t.ticketId}/acknowledge`, { confidentiality: true, conflict: false }); await meera.post(`/tickets/${t.ticketId}/start`);
    const marker = "OPINION-CANARY-c41d22";
    expect((await meera.post(`/tickets/${t.ticketId}/resolve`, { summary: `Short summary ${marker}-S`, advice: `Full advice ${marker}-A.` })).status).toBe(200);
    expect(raw("vault_records")).not.toContain(marker);
    const records = JSON.stringify((await a.get("/records")).body);
    expect(records).toContain(`${marker}-A`);
    expect(records).toContain(`${marker}-S`);
  });

  it("still reads records written in plain text before this fix (no migration needed)", async () => {
    const a = await as("owner.a@same-a.example", PW);
    const meera = await as("meera@counsel.example");
    const t = await escalate(a, "att-krishnan", "LEGACY1");
    await meera.post(`/tickets/${t.ticketId}/acknowledge`, { confidentiality: true, conflict: false }); await meera.post(`/tickets/${t.ticketId}/start`);
    await meera.post(`/tickets/${t.ticketId}/resolve`, { summary: "Legacy summary", advice: "Will be replaced by a legacy row." });
    // Rewrite that opinion's row exactly as the old code stored it: plain JSON, no sealed field.
    const esc = await p.escalation.get(p.tickets.tickets.get(t.ticketId)!.esc_ticket_id!);
    const recordId = esc!.post_resolution.find((r) => r.hook === "doc_vault")!.record_id!;
    const stored = (p.db.db.prepare("SELECT data FROM vault_records WHERE id = ?").get(recordId) as { data: string }).data;
    const plain = { ...(await p.vaultModule.get(recordId))!, advice: "LEGACY-PLAINTEXT-ADVICE", summary: "LEGACY-PLAINTEXT-SUMMARY" };
    expect(JSON.parse(stored)).toHaveProperty("sealed");
    p.db.db.prepare("UPDATE vault_records SET data = ? WHERE id = ?").run(JSON.stringify(plain), recordId);
    expect(JSON.stringify((await a.get("/records")).body)).toContain("LEGACY-PLAINTEXT-ADVICE");
    // A legacy document row with plain content also still reads through the store.
    const store = new SqliteVaultStore(p.db, p.secrets);
    const legacyDoc = { kind: "document" as const, id: "legacy-doc-1", title: "Old", entity: "X", country: "India", doc_type: "other" as const, content: "OLD PLAINTEXT", deadlines: [], tags: [], key_terms: [], created_at: NOW.toISOString(), updated_at: NOW.toISOString() };
    p.db.table("vault_records").put(legacyDoc as never);
    expect(await store.get("legacy-doc-1")).toMatchObject({ content: "OLD PLAINTEXT" });
  });
  it("an opinion that cannot be decrypted is skipped, not shown in plain text, and doesn't break other organisations", async () => {
    const a = await as("owner.a@same-a.example", PW);
    const b = await as("owner.b@same-b.example", PW);
    const meera = await as("meera@counsel.example");
    const ta = await escalate(a, "att-krishnan", "CORRUPT1");
    const tb = await escalate(b, "att-krishnan", "HEALTHY1");
    for (const t of [ta, tb]) {
      await meera.post(`/tickets/${t.ticketId}/acknowledge`, { confidentiality: true, conflict: false }); await meera.post(`/tickets/${t.ticketId}/start`);
      await meera.post(`/tickets/${t.ticketId}/resolve`, { summary: "A valid opinion summary.", advice: `Opinion text for ${t.matterId}.` });
    }
    const esc = await p.escalation.get(p.tickets.tickets.get(ta.ticketId)!.esc_ticket_id!);
    const recordId = esc!.post_resolution.find((r) => r.hook === "doc_vault")!.record_id!;
    const row = JSON.parse((p.db.db.prepare("SELECT data FROM vault_records WHERE id = ?").get(recordId) as { data: string }).data);
    p.db.db.prepare("UPDATE vault_records SET data = ? WHERE id = ?").run(JSON.stringify({ ...row, sealed: "v1.AAAA.BBBB.CCCC" }), recordId);
    const rb = await b.get("/records");
    expect(rb.status).toBe(200);
    expect(JSON.stringify(rb.body)).toContain(`Opinion text for ${tb.matterId}.`);
    const ra = await a.get("/records");
    expect(ra.status).toBe(200);
    expect(JSON.stringify(ra.body)).not.toContain(`Opinion text for ${ta.matterId}.`);
  });
});
