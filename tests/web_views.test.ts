import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebServer } from "../src/web/server.js";
import { createWorkspace } from "../src/web/workspace.js";

// The client / counsel / admin views of the demo, and the API they rely on.

const NOW = new Date("2026-12-14T09:00:00Z");
let server: Server;
let base: string;

beforeAll(async () => {
  server = createWebServer({ workspace: createWorkspace({ now: () => NOW, fixtures: "rich" }) });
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

describe("page", () => {
  it("has the view switcher, guided demo and the intake gate", async () => {
    const html = await (await fetch(`${base}/`)).text();
    for (const role of ["client", "counsel", "admin"]) expect(html).toContain(`data-role="${role}"`);
    expect(html).toContain('id="persona-who"');
    expect(html).toContain('id="tour-toggle"');
    expect(html).toContain("staff-only");
    // The core flow is unchanged: intake form, presets and the escalation gate.
    for (const id of ['id="form"', 'id="useClaude"', 'data-preset="court"', "renderRecommendation", "/api/escalation/tickets"]) expect(html).toContain(id);
  });
});

describe("personas", () => {
  it("lists demo sign-in personas for the three views", async () => {
    const { status, body } = await call("GET", "/api/personas");
    expect(status).toBe(200);
    expect(body.clients[0]).toEqual({ id: "client-1", name: "Priya Shah", entity: "Acme Ltd" });
    expect(body.clients.map((c: any) => c.id)).toEqual(expect.arrayContaining(["client-hr-de", "client-legal-uk", "client-dpo-fr"]));
    expect(new Set(body.clients.map((c: any) => c.id)).size).toBe(body.clients.length);
    expect(body.counsel.find((c: any) => c.id === "att-price")).toEqual({ id: "att-price", name: "Dan Price", countries: ["United Kingdom"] });
    expect(body.admin).toEqual({ id: "ops-console", name: "Legal operations" });
  });
});

describe("matters by view", () => {
  it("filters matters by client and by attorney", async () => {
    const all = (await call("GET", "/api/escalation/tickets")).body.tickets;
    const sam = (await call("GET", "/api/escalation/tickets?client_id=client-legal-uk")).body.tickets;
    expect(sam.map((t: any) => t.title)).toEqual(["Mutual NDA with Beta Analytics", "Tribunal claim: R. Patel v Acme Ltd"]);
    const price = (await call("GET", "/api/escalation/tickets?attorney_id=att-price")).body.tickets;
    expect(price.every((t: any) => t.attorney_id === "att-price")).toBe(true);
    expect(price).toHaveLength(1);
    const both = (await call("GET", "/api/escalation/tickets?client_id=client-legal-uk&status=cancelled")).body.tickets;
    expect(both.map((t: any) => t.status)).toEqual(["cancelled"]);
    expect(all.length).toBeGreaterThan(sam.length);
  });

  it("runs the walkthrough with each view's own actor, and the module enforces the roles", async () => {
    const triage = (await call("POST", "/api/triage", {
      request: { question: "We received an employment tribunal claim from a former employee alleging unfair dismissal.", employee_country: "United Kingdom", document_type: "court_notice" },
      entity: "Acme Ltd",
    })).body;
    const g = triage.pipeline.escalation;
    const opened = (await call("POST", "/api/escalation/tickets", {
      quote_id: g.quote.id, client: { id: "client-1", name: "Priya Shah", entity: "Acme Ltd" }, title: "Tribunal claim", question: g.question,
      ai_context: g.ai_context, sources: g.sources, attorney_id: g.recommended_attorneys[0].attorney.id,
    })).body.ticket;
    const url = `/api/escalation/tickets/${opened.id}`;
    const client = { role: "client", id: "client-1" };
    const counsel = { role: "attorney", id: opened.attorney_id };
    const otherCounsel = { role: "attorney", id: "att-walsh" };

    expect((await call("GET", "/api/escalation/tickets?client_id=client-1")).body.tickets.map((t: any) => t.id)).toEqual([opened.id]);
    expect((await call("POST", `${url}/start`, { actor: otherCounsel })).status).toBe(403);
    expect((await call("POST", `${url}/start`, { actor: client })).status).toBe(403);
    expect((await call("POST", `${url}/start`, { actor: counsel })).body.ticket.status).toBe("in_progress");
    expect((await call("POST", `${url}/request-info`, { actor: counsel, body: "Please send the dismissal letter." })).body.sla.paused).toBe(true);
    // The client's reply resumes the matter.
    expect((await call("POST", `${url}/messages`, { actor: client, body: "Attached." })).body.ticket.status).toBe("in_progress");
    expect((await call("POST", `${url}/resolve`, { actor: client, opinion: { summary: "x", advice: "A client cannot resolve their own matter." } })).status).toBe(403);
    const resolved = (await call("POST", `${url}/resolve`, { actor: counsel, opinion: { summary: "Defend the claim.", advice: "File the response before the deadline and consider early conciliation." } })).body;
    expect(resolved.ticket.status).toBe("resolved");
    expect(resolved.sla.met).toBe(true);
  });
});
