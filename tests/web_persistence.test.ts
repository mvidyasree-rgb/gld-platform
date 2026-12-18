import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_VENDOR_PLAYBOOK, reviewContract } from "../src/draft_review/index.js";
import { InMemoryVaultStore } from "../src/doc_vault/index.js";
import { DEMO_INTAKE_DOCUMENTS } from "../src/web/demo_data.js";
import { RICH_ATTORNEYS, RICH_SOURCES, SAMPLE_CONTRACTS, richVaultRecords } from "../src/web/fixtures.js";
import { ObservedVaultStore, SnapshotFileError, SnapshotTicketStore, readSnapshot } from "../src/web/persistence.js";
import { createWebServer, parseCliOptions } from "../src/web/server.js";
import { createWorkspace } from "../src/web/workspace.js";

const NOW = new Date("2026-12-14T09:00:00Z");
const now = () => NOW;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gld-persist-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function withServer<T>(ws: Awaited<ReturnType<typeof createWorkspace>>, fn: (call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>) => Promise<T>): Promise<T> {
  const server: Server = createWebServer({ workspace: ws });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await fn(async (method, path, body) => {
      const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: await res.json() };
    });
  } finally {
    await new Promise((r) => server.close(r));
  }
}

describe("defaults stay as before", () => {
  it("createWorkspace() is the basic in-memory demo the existing tests use", async () => {
    const ws = await createWorkspace({ now });
    expect(ws.fixtures).toBe("basic");
    expect(ws.persistence).toBeNull();
    expect((await ws.vault.query()).length).toBe(5);
    expect(ws.sources.all().length).toBe(7);
    expect((await ws.attorneys.list()).length).toBe(5);
    expect(await ws.escalation.list()).toEqual([]);
  });

  it("seeds nothing with seed: false", async () => {
    const ws = await createWorkspace({ now, seed: false });
    expect(ws.fixtures).toBe("none");
    expect(await ws.vault.query()).toEqual([]);
  });
});

describe("rich fixtures", () => {
  it("are valid input for every module", () => {
    const { documents, advice } = richVaultRecords("2026-12-14");
    expect(documents.length).toBeGreaterThanOrEqual(12);
    expect(advice.length).toBeGreaterThanOrEqual(7);
    expect(new Set(documents.map((d) => d.country))).toEqual(new Set(["Germany", "United Kingdom", "France", "Ireland"]));
    expect(new Set(RICH_SOURCES.map((s) => s.id)).size).toBe(RICH_SOURCES.length);
    expect(new Set(RICH_ATTORNEYS.map((a) => a.id)).size).toBe(RICH_ATTORNEYS.length);
  });

  it("seed a workspace with matters at every lifecycle stage, produced by the escalation module", async () => {
    const ws = await createWorkspace({ now, fixtures: "rich" });
    expect(ws.fixtures).toBe("rich");
    const tickets = await ws.escalation.list();
    expect(tickets.map((t) => t.number)).toEqual(["GLD-000001", "GLD-000002", "GLD-000003", "GLD-000004", "GLD-000005", "GLD-000006"]);
    expect(tickets.map((t) => t.status)).toEqual(["resolved", "cancelled", "in_progress", "awaiting_client", "open", "open"]);
    // Timelines are in the past and in order.
    const opened = tickets.map((t) => Date.parse(t.created_at));
    expect([...opened].sort((a, b) => a - b)).toEqual(opened);
    expect(opened.every((t) => t < NOW.getTime())).toBe(true);

    const [resolved, , inProgress, awaiting, assigned, unassigned] = tickets;
    expect(resolved!.opinion?.summary).toMatch(/Five months/);
    expect(resolved!.post_resolution[0]).toMatchObject({ hook: "doc_vault", ok: true });
    expect(inProgress!.messages.length).toBe(3);
    expect((await ws.escalation.sla(awaiting!.id)).paused).toBe(true);
    expect(assigned!.attorney_id).toBe("att-keane");
    expect(assigned!.service_level).toBe("rush");
    expect(unassigned!.attorney_id).toBeNull();
    expect((await ws.escalation.matchForTicket(unassigned!.id)).map((m) => m.attorney.id)).toContain("att-becker");

    // The resolved opinion was recorded in the vault by the post-resolution hook.
    const advice = await ws.vault.query({ kind: "advice", any_text: "twelve-year" });
    expect(advice.map((r) => r.kind === "advice" && r.source_type)).toContain("external_counsel");
  });

  it("cover sample contracts from escalate to no issues detected", () => {
    const outcomes = SAMPLE_CONTRACTS.map((c) => reviewContract({ text: c.text, country: c.country, contract_type: c.contract_type, playbook: DEFAULT_VENDOR_PLAYBOOK }).risk_summary.recommendation);
    expect(outcomes).toEqual(["escalate_to_counsel", "negotiate", "no_issues_detected"]);
  });

  it("support multi-country research and cited memos", async () => {
    const ws = await createWorkspace({ now, fixtures: "rich" });
    const comparison = await ws.research.compare({ question: "Unfair dismissal qualifying period", jurisdictions: ["Germany", "UK", "Ireland"], topics: ["employment.termination.unfair_dismissal"] });
    const row = comparison.rows.find((r) => r.aspect === "unfair_dismissal_qualifying_period");
    expect(row?.cells.map((c) => c.value)).toEqual(["6 months", "2 years", "12 months"]);

    const memo = await ws.research.memo({ question: "How fast must we answer a customer's data access request?", jurisdictions: ["France"], topics: ["data_protection.data_subject_rights"] });
    expect(memo.citations.map((c) => c.citation)).toEqual(expect.arrayContaining(["Regulation (EU) 2016/679 (GDPR), art. 12(3)", "Regulation (EU) 2016/679 (GDPR), art. 15"]));
    expect(memo.internal_precedents.map((p) => p.title)).toContain("Handling subject access requests");
  });

  it("run every intake sample through the web flow to an attorney recommendation", async () => {
    const ws = await createWorkspace({ now, fixtures: "rich" });
    await withServer(ws, async (call) => {
      for (const d of DEMO_INTAKE_DOCUMENTS) {
        const { status, body } = await call("POST", "/api/triage", {
          request: { question: d.question, jurisdiction: d.country, employee_country: d.country, document_type: d.document_type },
          entity: d.entity, useVault: true, useResearch: true,
          document: { text: d.text, title: d.title, ...(d.counterparty ? { counterparty: d.counterparty } : {}), ...(d.contract_type ? { contract_type: d.contract_type } : {}) },
        });
        expect(status, d.id).toBe(200);
        expect(body.pipeline.escalation.quote, d.id).not.toBeNull();
        expect(body.pipeline.escalation.recommended_attorneys.length, d.id).toBeGreaterThan(0);
      }
      const examples = await call("GET", "/api/draft/examples");
      expect(examples.body.contracts.map((c: any) => c.id)).toEqual(SAMPLE_CONTRACTS.map((c) => c.id));
      const matters = await call("GET", "/api/escalation/tickets");
      expect(matters.body.tickets).toHaveLength(6);
      expect(matters.body.attorney_names["att-keane"]).toBe("Siobhán Keane");
      expect((await call("GET", "/api/workspace")).body).toEqual({ fixtures: "rich", persistence: { enabled: false } });
    });
  });
});

describe("JSON file persistence", () => {
  it("creates the file from the fixtures, saves every change, and reloads it without reseeding", async () => {
    const file = join(dir, "nested", "workspace.json");
    const first = await createWorkspace({ now, fixtures: "rich", dataFile: file });
    expect(first.persistence?.status).toMatchObject({ origin: "created", last_error: null });
    const created = readSnapshot(file)!;
    expect(created).toMatchObject({ format: "gld-workspace", version: 1, fixtures: "rich", ticket_sequence: 6 });
    expect(created.tickets).toHaveLength(6);

    let docId = "";
    let ticketId = "";
    await withServer(first, async (call) => {
      docId = (await call("POST", "/api/vault/documents", { title: "Board minutes December", entity: "Acme GmbH", country: "Germany", doc_type: "corporate_record" })).body.record.id;
      await call("POST", "/api/research/sources", {
        id: "test.source", jurisdiction: "Germany", source_type: "guidance", citation: "Test guidance", title: "Test guidance", topics: ["test.topic"], summary: "A test source.", last_verified_on: "2026-12-01",
      });
      const { body: q } = await call("POST", "/api/escalation/quote", { matter_type: "question_review", country: "Germany", legal_area: "employment" });
      const { body: t } = await call("POST", "/api/escalation/tickets", { quote_id: q.quote.id, client: { id: "c1", name: "Priya Shah" }, title: "Overtime rules", question: "How much overtime may we require?", attorney_id: "att-becker" });
      ticketId = t.ticket.id;
      expect(t.ticket.number).toBe("GLD-000007");
      const status = (await call("GET", "/api/workspace")).body.persistence;
      expect(status).toMatchObject({ enabled: true, origin: "created", last_error: null });
      expect(status.saves).toBeGreaterThan(1);
    });
    await first.persistence!.flush();

    const saved = readSnapshot(file)!;
    expect(saved.vault.map((r: any) => r.id)).toContain(docId);
    expect(saved.sources.map((s: any) => s.id)).toContain("test.source");
    expect(saved.tickets.map((t) => t.id)).toContain(ticketId);
    expect(saved.ticket_sequence).toBe(7);

    // Reopen: everything comes from the file, nothing is seeded twice.
    const second = await createWorkspace({ now, fixtures: "basic", dataFile: file });
    expect(second.persistence?.status.origin).toBe("loaded");
    expect(second.fixtures).toBe("rich");
    expect((await second.vault.get(docId))?.title).toBe("Board minutes December");
    expect(second.sources.all().length).toBe(RICH_SOURCES.length + 1);
    expect((await second.escalation.list()).length).toBe(7);
    const becker = (await second.attorneys.list()).find((a) => a.id === "att-becker")!;
    const beckerBefore = (await first.attorneys.list()).find((a) => a.id === "att-becker")!;
    expect(becker.availability.open_tickets).toBe(beckerBefore.availability.open_tickets);

    // Ticket numbers continue, and the lifecycle works on restored tickets.
    const q = await second.escalation.quote({ matter_type: "consultation", country: "Germany", legal_area: "general" });
    expect((await second.escalation.createTicket({ quote_id: q.id, client: { id: "c2", name: "Sam Lee" }, title: "Call", question: "Can we have a quick call about hiring?" })).ticket.number).toBe("GLD-000008");
    const started = await second.escalation.start(ticketId, { role: "attorney", id: "att-becker" });
    expect(started.status).toBe("in_progress");
    await second.persistence!.flush();
    expect(readSnapshot(file)!.tickets.find((t) => t.id === ticketId)?.status).toBe("in_progress");
  });

  it("does not rewrite a file it only loaded", async () => {
    const file = join(dir, "workspace.json");
    await createWorkspace({ now, dataFile: file });
    const before = readFileSync(file, "utf8");
    const reopened = await createWorkspace({ now: () => new Date("2027-01-01T00:00:00Z"), dataFile: file });
    await reopened.persistence!.flush();
    expect(reopened.persistence!.status.saves).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("refuses a corrupt or foreign file and leaves it untouched", async () => {
    const file = join(dir, "workspace.json");
    writeFileSync(file, "{ not json");
    await expect(createWorkspace({ now, dataFile: file })).rejects.toBeInstanceOf(SnapshotFileError);
    expect(readFileSync(file, "utf8")).toBe("{ not json");

    writeFileSync(file, JSON.stringify({ hello: "world" }));
    await expect(createWorkspace({ now, dataFile: file })).rejects.toThrow(/not a workspace snapshot/);

    const valid = join(dir, "valid.json");
    await createWorkspace({ now, dataFile: valid });
    const snapshot = JSON.parse(readFileSync(valid, "utf8"));
    snapshot.vault[0].country = "";
    writeFileSync(file, JSON.stringify(snapshot));
    await expect(createWorkspace({ now, dataFile: file })).rejects.toThrow(/contains invalid data/);
    expect(existsSync(`${file}.${process.pid}.tmp`)).toBe(false);
  });
});

describe("persistence building blocks", () => {
  it("SnapshotTicketStore never reuses a ticket number", async () => {
    const store = new SnapshotTicketStore({ tickets: [{ id: "t1", number: "GLD-000041" } as never], sequence: 3 });
    expect(await store.nextNumber()).toBe(42);
    expect(store.snapshot().sequence).toBe(42);
  });

  it("ObservedVaultStore reports writes and real deletes only", async () => {
    let changes = 0;
    const store = new ObservedVaultStore(new InMemoryVaultStore(), () => changes++);
    await store.delete("missing");
    expect(changes).toBe(0);
    const record = { kind: "document", id: "r1", created_at: NOW.toISOString(), updated_at: NOW.toISOString(), title: "T", entity: "E", country: "Germany", doc_type: "other", deadlines: [], key_terms: [], tags: [] } as never;
    await store.put(record);
    await store.delete("r1");
    expect(changes).toBe(2);
  });
});

describe("npm run web options", () => {
  it("defaults to rich fixtures in memory and reads flags and environment", () => {
    expect(parseCliOptions([])).toEqual({ fixtures: "rich", dataFile: null });
    expect(parseCliOptions(["--data", "data/w.json", "--fixtures=basic"])).toEqual({ fixtures: "basic", dataFile: "data/w.json" });
    expect(parseCliOptions([], { GLD_DATA_FILE: "x.json", GLD_FIXTURES: "basic" })).toEqual({ fixtures: "basic", dataFile: "x.json" });
    expect(parseCliOptions(["--memory"], { GLD_DATA_FILE: "x.json" })).toEqual({ fixtures: "rich", dataFile: null });
    expect(() => parseCliOptions(["--fixtures", "huge"])).toThrow(/basic" or "rich/);
    expect(() => parseCliOptions(["--data"])).toThrow(/needs a value/);
    expect(() => parseCliOptions(["--port", "1"])).toThrow(/Unknown option/);
  });
});
