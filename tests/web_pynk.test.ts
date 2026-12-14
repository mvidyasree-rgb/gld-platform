import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_INTAKE_DOCUMENTS } from "../src/web/demo_data.js";
import { extractIntake, followUps } from "../src/web/intake_extract.js";
import { createWebServer } from "../src/web/server.js";
import { createWorkspace } from "../src/web/workspace.js";

// Pynk Legal Counsel: auto-fill, follow-ups, counsel proposals and the admin case tracker.

const NOW = new Date("2026-12-14T09:00:00Z");
const tribunal = DEMO_INTAKE_DOCUMENTS.find((d) => d.id === "tribunal_claim")!;

describe("intake auto-fill", () => {
  it("reads an uploaded claim form", () => {
    const s = extractIntake({ text: tribunal.text, filename: "Tribunal claim - J Doe.txt", ourEntities: ["Acme Ltd"] });
    expect(s).toMatchObject({ country: "United Kingdom", document_type: "court_notice", deadline: "28 days", entity: "Acme Ltd", is_document: true, title: "Tribunal claim J Doe" });
    expect(s.question).toMatch(/tribunal claim/);
    expect(s.found.map((f) => f.field)).toEqual(expect.arrayContaining(["country", "document_type", "deadline", "entity", "question"]));
  });

  it("tidies a dictated question and picks out the country and deadline", () => {
    const s = extractIntake({ text: "we've had a letter from the French data protection authority about an access request and they want our answer within 30 days" });
    expect(s).toMatchObject({ country: "France", document_type: "regulator_notice", deadline: "30 days", is_document: false });
    expect(s.question).toMatch(/^We've had a letter.*30 days\?$/);
  });

  it("leaves fields empty when nothing is found", () => {
    const s = extractIntake({ text: "Can we change working hours?" });
    expect(s).toMatchObject({ country: null, deadline: null, document_type: "none", entity: null });
  });
});

describe("follow-up questions", () => {
  it("asks for the country first, then what a lawyer asks about a dismissal", () => {
    const f = followUps({ question: "Can we dismiss an employee who keeps arriving late?", entity: "Acme GmbH" });
    expect(f.map((x) => x.id)).toEqual(["country", "service_length", "process"]);
    expect(f[0]).toMatchObject({ field: "country", required: true });
  });

  it("asks for the deadline and the document for notices, and skips what was answered", () => {
    const base = { question: "We received a claim form.", country: "United Kingdom", document_type: "court_notice", entity: "Acme Ltd" };
    expect(followUps(base).map((x) => x.id)).toEqual(["deadline", "document"]);
    expect(followUps({ ...base, deadline: "28 days", has_document: true, document_text: tribunal.text }).map((x) => x.id)).toEqual(["service_length", "process"]);
    expect(followUps({ ...base, deadline: "28 days", has_document: true, document_text: tribunal.text, answered: ["service_length", "process"] })).toEqual([]);
  });
});

describe("Pynk API", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createWebServer({ workspace: await createWorkspace({ now: () => NOW, fixtures: "rich" }) });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
  });
  async function call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: (await res.json()) as any };
  }

  it("serves the Pynk page with three workspaces, the theme toggle and the coming-soon contractor tab", async () => {
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain("<title>Pynk Legal Counsel</title>");
    for (const marker of ['id="theme-toggle"', 'data-kind="business"', 'data-kind="contractor"', "Coming soon", 'id="tab-proposals"', 'id="tab-tracker"', 'id="voice-btn"', 'id="doc-file"', ">Pynk Admin<"]) {
      expect(html).toContain(marker);
    }
  });

  it("auto-fills intake and returns follow-ups through the API", async () => {
    const extract = await call("POST", "/api/intake/extract", { text: tribunal.text, entity: "Acme Ltd" });
    expect(extract.body.suggestion).toMatchObject({ country: "United Kingdom", deadline: "28 days" });
    expect((await call("POST", "/api/intake/extract", { text: " " })).status).toBe(400);
    const f = await call("POST", "/api/intake/follow-ups", { request: { question: "Can we change an employee's working hours?" }, view: { missing_info_questions: ["Which country or jurisdiction does this matter relate to?"] } });
    expect(f.body.follow_ups[0].id).toBe("country");
  });

  it("seeds proposal requests without adding matters", async () => {
    const { requests } = (await call("GET", "/api/proposals")).body;
    expect(requests.map((r: any) => [r.number, r.status])).toEqual([["PR-0001", "proposals_received"], ["PR-0002", "inviting"]]);
    expect((await call("GET", "/api/escalation/tickets")).body.tickets).toHaveLength(6);
    const desk = (await call("GET", "/api/proposals?attorney_id=att-price")).body.requests;
    expect(desk.map((r: any) => r.number)).toEqual(["PR-0001"]);
  });

  it("runs analysis → proposals → counsel proposal → customer acceptance → matter", async () => {
    const triage = (await call("POST", "/api/triage", {
      request: { question: tribunal.question, employee_country: "United Kingdom", jurisdiction: "United Kingdom", document_type: "court_notice", deadline: "28 days" },
      entity: "Acme Ltd",
    })).body;
    const g = triage.pipeline.escalation;
    expect(g.offered).toBe(true);
    const counsel = g.recommended_attorneys[0].attorney.id;
    const client = { id: "client-1", name: "Priya Shah", entity: "Acme Ltd" };

    const created = await call("POST", "/api/proposals", {
      quote_id: g.quote.id, client, title: "Tribunal claim", question: g.question, ai_context: g.ai_context, sources: g.sources,
      analysis_summary: "Tribunal claim; respond within 28 days.", document: { title: "Claim form", text: tribunal.text, doc_type: "court_filing" }, invite: [counsel],
    });
    expect(created.status).toBe(200);
    const r = created.body.request;
    expect(r).toMatchObject({ status: "inviting", invitations: [{ attorney_id: counsel, status: "invited" }] });
    // The same quote can't be used twice, and only matched counsel can be invited.
    expect((await call("POST", "/api/proposals", { quote_id: g.quote.id, client, title: "x", question: g.question, invite: [counsel] })).status).toBe(409);
    const url = `/api/proposals/${r.id}`;

    expect((await call("POST", `${url}/accept`, { client_id: "client-1", attorney_id: counsel })).status).toBe(409); // no proposal yet
    expect((await call("POST", `${url}/submit`, { attorney_id: "att-walsh", approach: "I would like to help with this matter.", delivery_hours: 24 })).status).toBe(403);
    expect((await call("POST", `${url}/submit`, { attorney_id: counsel, approach: "Too slow for the fixed-fee deadline.", delivery_hours: 500 })).status).toBe(400);
    const proposed = await call("POST", `${url}/submit`, { attorney_id: counsel, approach: "Assess the claim and draft the response.", delivery_hours: 48, includes: ["Draft response"] });
    expect(proposed.body.request.status).toBe("proposals_received");

    expect((await call("POST", `${url}/accept`, { client_id: "client-hr-de", attorney_id: counsel })).status).toBe(403);
    const accepted = await call("POST", `${url}/accept`, { client_id: "client-1", attorney_id: counsel });
    expect(accepted.status).toBe(200);
    const { ticket, request, vault_document_id } = accepted.body;
    expect(request).toMatchObject({ status: "accepted", accepted_attorney_id: counsel, ticket_id: ticket.id });
    expect(ticket).toMatchObject({ status: "open", attorney_id: counsel, client: { id: "client-1" } });
    expect(ticket.messages[0].body).toContain("Engaged on");
    expect(ticket.files[0].storage_ref).toBe(`vault://${vault_document_id}`);
    expect((await call("POST", `${url}/accept`, { client_id: "client-1", attorney_id: counsel })).status).toBe(409);

    const tracker = (await call("GET", "/api/tracker")).body;
    const engaged = tracker.stages.find((s: any) => s.key === "engaged").items;
    expect(engaged.find((i: any) => i.id === ticket.id)).toMatchObject({ via: request.number, counsel: expect.any(String) });
  });

  it("lets counsel decline and the customer withdraw", async () => {
    const pr2 = (await call("GET", "/api/proposals?client_id=client-hr-de")).body.requests[0];
    const declined = await call("POST", `/api/proposals/${pr2.id}/decline`, { attorney_id: "att-hoffmann", reason: "Conflict of interest" });
    expect(declined.body.request.invitations.find((i: any) => i.attorney_id === "att-hoffmann")).toMatchObject({ status: "declined", decline_reason: "Conflict of interest" });
    expect((await call("POST", `/api/proposals/${pr2.id}/withdraw`, { client_id: "client-1" })).status).toBe(403);
    const withdrawn = await call("POST", `/api/proposals/${pr2.id}/withdraw`, { client_id: "client-hr-de" });
    expect(withdrawn.body.request.status).toBe("withdrawn");
    expect((await call("POST", `/api/proposals/${pr2.id}/submit`, { attorney_id: "att-becker", approach: "Plan the consultation and the timetable.", delivery_hours: 24 })).status).toBe(409);
  });

  it("tracks every case by stage with what needs attention", async () => {
    const t = (await call("GET", "/api/tracker")).body;
    expect(t.stages.map((s: any) => s.key)).toEqual(["proposals_out", "proposals_in", "engaged", "in_progress", "awaiting_client", "resolved", "closed"]);
    const all = t.stages.flatMap((s: any) => s.items);
    expect(all.find((i: any) => i.number === "GLD-000006").flags).toContain("unassigned");
    expect(t.stages.find((s: any) => s.key === "proposals_in").items.map((i: any) => i.number)).toEqual(["PR-0001"]);
    expect(t.stages.find((s: any) => s.key === "closed").items.map((i: any) => i.number).sort()).toEqual(["GLD-000002", "PR-0002"]);
    expect(t.summary.resolved).toBe(1);
  });
});

describe("proposal persistence", () => {
  it("saves proposal requests and loads files saved before the proposal desk existed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pynk-"));
    try {
      const file = join(dir, "w.json");
      const ws = await createWorkspace({ now: () => NOW, fixtures: "rich", dataFile: file });
      await ws.persistence!.flush();
      const saved = JSON.parse(readFileSync(file, "utf8"));
      expect(saved.proposals.map((r: any) => r.number)).toEqual(["PR-0001", "PR-0002"]);
      expect(saved.proposal_sequence).toBe(2);
      const reloaded = await createWorkspace({ now: () => NOW, dataFile: file });
      expect((await reloaded.proposals.list()).map((r) => r.status)).toEqual(["proposals_received", "inviting"]);

      delete saved.proposals;
      delete saved.proposal_sequence;
      const old = join(dir, "old.json");
      writeFileSync(old, JSON.stringify(saved));
      expect(await (await createWorkspace({ now: () => NOW, dataFile: old })).proposals.list()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
