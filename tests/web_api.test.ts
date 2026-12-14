import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebServer } from "../src/web/server.js";
import { createWorkspace } from "../src/web/workspace.js";

const NOW = new Date("2026-12-14T09:00:00Z");
let server: Server;
let base: string;

beforeAll(async () => {
  server = createWebServer({ workspace: createWorkspace({ now: () => NOW }) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  return { status: res.status, data: (await res.json()) as any };
}
const ok = async (method: string, path: string, body?: unknown) => {
  const r = await call(method, path, body);
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  return r.data;
};

describe("page", () => {
  it("serves one page with a tab per module and the Phase 1 presets", async () => {
    const html = await (await fetch(`${base}/`)).text();
    for (const tab of ["overview", "triage", "vault", "draft", "research", "escalation"]) expect(html).toContain(`data-tab="${tab}"`);
    expect(html).toContain('data-preset="court"');
    expect(html).toContain('id="useVault"');
    expect(html).toContain('id="useResearch"');
  });

  it("reports seeded demo data in the overview", async () => {
    expect(await ok("GET", "/api/overview")).toEqual({
      today: "2026-12-14",
      vault: { documents: 3, advice: 2, deadlines_30_days: 3 },
      research: { sources: 7 },
      escalation: { attorneys: 5, tickets: 0, open_tickets: 0 },
      drafting: { templates: 4, workflows: 2 },
    });
  });
});

describe("Phase 1 via the pipeline", () => {
  it("adds vault context and research when asked, keeping the original response fields", async () => {
    const data = await ok("POST", "/api/triage", {
      request: { question: "What is the statutory notice period for an employee who resigns?", employee_country: "Germany", jurisdiction: "Germany" },
      useVault: true,
      useResearch: true,
      entity: "Acme GmbH",
    });
    expect(Object.keys(data)).toEqual(["request", "triage", "answer", "view", "pipeline"]);
    expect(data.view.resolution).toBe("close_matter");
    expect(data.pipeline.vault_context.advice.map((a: any) => a.title)).toEqual(["Notice periods for long-serving staff"]);
    expect(data.pipeline.research_memo.citations.map((c: any) => c.citation)).toContain("§ 622 BGB");
    expect(data.pipeline.escalation.offered).toBe(false);
  });

  it("quotes a fixed fee at the escalation gate and opens a ticket from it", async () => {
    const data = await ok("POST", "/api/triage", {
      request: { question: "We received a court notice from a former employee's lawyer claiming unfair dismissal.", employee_country: "United Kingdom", document_type: "court_notice" },
      useResearch: true,
    });
    expect(data.view.resolution).toBe("open_paid_ticket");
    const gate = data.pipeline.escalation;
    expect(gate.quote).toMatchObject({ matter_type: "notice_response", currency: "GBP", total_minor: 78_000, sla_hours: 72 });

    const created = await ok("POST", "/api/escalation/tickets", {
      quote_id: gate.quote.id,
      client: { id: "client-9", name: "Sam Lee", entity: "Acme Ltd" },
      title: gate.title,
      question: gate.question,
      ai_context: gate.ai_context,
      sources: gate.sources,
      auto_assign: true,
    });
    expect(created.ticket).toMatchObject({ status: "open", attorney_id: "att-price", ai_context: { status: "escalated", high_risk_flag: true } });
    expect(created.ticket.sources[0]).toMatchObject({ kind: "research", citation: "Employment Tribunals Act 1996" });
  });
});

describe("intake → AI legal engine → attorney recommendation", () => {
  it("serves fictional intake documents that each carry their own intake defaults", async () => {
    const { documents } = await ok("GET", "/api/intake/samples");
    expect(documents.map((d: any) => d.id)).toEqual(["cloudco_contract", "tribunal_claim", "dpa_letter", "demand_letter"]);
    for (const d of documents) {
      expect(d.text.length).toBeGreaterThan(100);
      expect(d.country && d.entity && d.question.length >= 10).toBeTruthy();
    }
  });

  it("recommends attorneys for the matter instead of exposing a directory", async () => {
    expect((await call("GET", "/api/escalation/attorneys")).status).toBe(404);
    expect((await call("POST", "/api/escalation/match", { country: "Germany", legal_area: "employment" })).status).toBe(404);

    const selfServe = await ok("POST", "/api/triage", { request: { question: "What is the statutory notice period for an employee who resigns?", jurisdiction: "Germany" } });
    expect(selfServe.pipeline.escalation.offered).toBe(false);
    expect(selfServe.pipeline.escalation.recommended_attorneys).toEqual([]);

    const notice = await ok("POST", "/api/triage", {
      request: { question: "We received a court notice from a former employee's lawyer claiming unfair dismissal.", employee_country: "United Kingdom", document_type: "court_notice" },
    });
    const recs = notice.pipeline.escalation.recommended_attorneys;
    expect(recs[0].attorney.id).toBe("att-price");
    expect(recs.every((m: any) => m.attorney.countries.includes("United Kingdom"))).toBe(true);
    expect(notice.pipeline.steps.find((s: any) => s.step === "attorney_recommendation")).toMatchObject({ status: "ok" });
  });

  it("reviews an attached contract, then opens the matter with the chosen attorney and files the document", async () => {
    const { documents } = await ok("GET", "/api/intake/samples");
    const sample = documents.find((d: any) => d.id === "cloudco_contract");
    const data = await ok("POST", "/api/triage", {
      request: { question: sample.question, jurisdiction: sample.country, document_type: "contract" },
      entity: sample.entity,
      useVault: true,
      document: { text: sample.text, title: sample.title, counterparty: sample.counterparty, contract_type: "vendor" },
    });
    const g = data.pipeline.escalation;
    expect(data.pipeline.contract_review.risk_summary.recommendation).toBe("escalate_to_counsel");
    expect(g.offered).toBe(true);
    expect(g.reasons).toContain("The contract review recommends counsel.");
    expect(g.quote).toMatchObject({ matter_type: "contract_review", country: "Germany", currency: "EUR" });
    expect(g.recommended_attorneys.map((m: any) => m.attorney.id)).toEqual(["att-becker"]);

    // A choice that isn't a recommendation is refused before anything is created.
    const before = (await ok("GET", "/api/vault/records")).records.length;
    const refused = await call("POST", "/api/escalation/tickets", {
      quote_id: g.quote.id, client: { id: "c2", name: "Priya Shah" }, title: g.title, question: g.question,
      attorney_id: "att-moreau", document: { title: sample.title, text: sample.text, doc_type: "contract" },
    });
    expect(refused.status).toBe(409);

    const opened = await ok("POST", "/api/escalation/tickets", {
      quote_id: g.quote.id,
      client: { id: "c2", name: "Priya Shah", entity: sample.entity },
      title: g.title,
      question: g.question,
      ai_context: g.ai_context,
      sources: g.sources,
      attorney_id: "att-becker",
      document: { title: sample.title, text: sample.text, doc_type: "contract" },
    });
    expect(opened.ticket).toMatchObject({ status: "open", attorney_id: "att-becker", country: "Germany" });
    expect(opened.attorney_names["att-becker"]).toBe("Anna Becker");
    expect(opened.ticket.files[0].storage_ref).toBe(`vault://${opened.vault_document_id}`);
    const records = (await ok("GET", "/api/vault/records")).records;
    expect(records.length).toBe(before + 1);
    expect(records.find((r: any) => r.record.id === opened.vault_document_id)?.record).toMatchObject({ kind: "document", title: sample.title, country: "Germany" });
    // Keep the shared vault as seeded for the other tests.
    await ok("DELETE", `/api/vault/records/${opened.vault_document_id}`);
  });

  it("runs each sample request through to an outcome", async () => {
    const { documents } = await ok("GET", "/api/intake/samples");
    for (const d of documents) {
      const data = await ok("POST", "/api/triage", {
        request: { question: d.question, jurisdiction: d.country, employee_country: d.country, document_type: d.document_type },
        entity: d.entity, useVault: true, useResearch: true,
        document: { text: d.text, title: d.title, ...(d.counterparty ? { counterparty: d.counterparty } : {}), ...(d.contract_type ? { contract_type: d.contract_type } : {}) },
      });
      expect(data.view.resolution, d.id).toBe("open_paid_ticket");
      expect(data.pipeline.escalation.quote, d.id).not.toBeNull();
      expect(data.pipeline.escalation.recommended_attorneys.length, d.id).toBeGreaterThan(0);
    }
  });
});

describe("Phase 2: doc_vault", () => {
  it("lists, searches, adds, deletes and lists deadlines", async () => {
    expect((await ok("GET", "/api/vault/records")).records).toHaveLength(5);
    const found = await ok("GET", "/api/vault/records?q=renewal&kind=document");
    expect(found.records[0]).toMatchObject({ record: { title: "CloudCo master services agreement" }, score: 1 });

    const { record } = await ok("POST", "/api/vault/documents", {
      title: "Office lease", entity: "Acme GmbH", country: "Germany", doc_type: "other",
      deadlines: [{ label: "Break option notice", date: "2026-12-30" }], key_terms: [], tags: [], summary: "",
    });
    const { deadlines } = await ok("GET", "/api/vault/deadlines?within_days=30&country=Germany");
    expect(deadlines.map((d: any) => [d.date, d.label])).toEqual([
      ["2026-12-26", "Renewal notice due"],
      ["2026-12-30", "Break option notice"],
    ]);
    expect(await ok("DELETE", `/api/vault/records/${record.id}`)).toEqual({ removed: record.id });
    expect((await call("DELETE", `/api/vault/records/${record.id}`)).status).toBe(404);
  });

  it("returns validation issues with field paths", async () => {
    const r = await call("POST", "/api/vault/advice", { title: "x", entity: "Acme", country: "DE", source_type: "rumour", advice: "" });
    expect(r.status).toBe(400);
    expect(r.data.issues.map((i: any) => i.path).sort()).toEqual(["advice", "source_type"]);
  });
});

describe("Phase 3: draft_review", () => {
  it("reviews the sample contract with vault context", async () => {
    const examples = await ok("GET", "/api/draft/examples");
    const { review } = await ok("POST", "/api/draft/review", { ...examples.contract, use_vault_context: true, entity: "Acme GmbH" });
    expect(review.risk_summary.recommendation).toBe("escalate_to_counsel");
    expect(review.suggested_redlines.length).toBeGreaterThan(0);
    expect(review.context.related_documents.map((d: any) => d.title)).toEqual(["CloudCo master services agreement"]);
  });

  it("drafts every template from its example inputs", async () => {
    const examples = await ok("GET", "/api/draft/examples");
    for (const t of examples.templates) {
      const ex = examples.template_examples[t.id];
      const { draft } = await ok("POST", "/api/draft/documents", { template_id: t.id, country: ex.country, inputs: ex.inputs });
      expect(draft.template_id).toBe(t.id);
      expect(draft.text.length).toBeGreaterThan(200);
    }
    const bad = await call("POST", "/api/draft/documents", { template_id: "employment_agreement_de", country: "Germany", inputs: { ...examples.template_examples.employment_agreement_de.inputs, vacation_days: 10 } });
    expect(bad.status).toBe(400);
    expect(bad.data.issues).toEqual([{ path: "inputs.vacation_days", message: "the statutory minimum is 20 working days on a five-day week" }]);
  });

  it("runs both workflows from their example inputs", async () => {
    const examples = await ok("GET", "/api/draft/examples");
    const vendor = await ok("POST", "/api/draft/workflows/vendor_contract_review/run", { input: examples.workflow_examples.vendor_contract_review, use_vault_context: true });
    expect(vendor.run.steps.length).toBeGreaterThan(2);
    expect(vendor.run.status).toBe("needs_attention");
    const offboarding = await ok("POST", "/api/draft/workflows/employee_offboarding/run", { input: examples.workflow_examples.employee_offboarding });
    expect(offboarding.run.steps.map((s: any) => s.status)).toEqual(["passed", "passed", "needs_attention", "needs_attention"]);
    expect((await call("POST", "/api/draft/workflows/nope/run", { input: {} })).status).toBe(404);
  });
});

describe("Phase 4: research", () => {
  it("writes a cited memo with EU sources and internal precedents", async () => {
    const { memo } = await ok("POST", "/api/research/memo", { question: "How quickly must we report a personal data breach?", jurisdictions: ["France", "UK"], topics: ["data_protection"] });
    expect(memo.citations.map((c: any) => c.citation)).toEqual(["Regulation (EU) 2016/679 (GDPR), art. 33", "UK GDPR, art. 33"]);
    expect(memo.internal_precedents.map((p: any) => p.title)).toEqual(expect.arrayContaining(["Breach notification process", "Data protection authority inquiry (complaint 2026-114)"]));
  });

  it("compares countries and accepts new sources", async () => {
    const { comparison } = await ok("POST", "/api/research/compare", { question: "Statutory notice periods", jurisdictions: ["Germany", "UK", "France"], topics: ["employment.termination"] });
    expect(comparison.rows.find((r: any) => r.aspect === "statutory_notice_basic").cells.map((c: any) => c.value)).toEqual(["4 weeks to the 15th or month end", "1 week", "1 month"]);

    await ok("POST", "/api/research/sources", {
      id: "ie.mnta.4", jurisdiction: "Ireland", source_type: "statute", citation: "Minimum Notice and Terms of Employment Act 1973, s.4",
      title: "Minimum notice", topics: ["employment.termination.notice"], summary: "Minimum notice rises with service.", last_verified_on: "2026-12-01",
    });
    expect((await ok("GET", "/api/research/sources")).sources).toHaveLength(8);
    const dup = await call("POST", "/api/research/sources", { id: "ie.mnta.4" });
    expect(dup.status).toBe(400);
    const single = await call("POST", "/api/research/compare", { question: "Notice periods", jurisdictions: ["UK"] });
    expect(single.status).toBe(400);
  });
});

describe("attorney_escalation", () => {
  it("quotes fees and recommends attorneys only for a specific matter", async () => {
    const { quote: q } = await ok("POST", "/api/escalation/quote", { matter_type: "question_review", country: "Germany", legal_area: "employment" });
    const { ticket: t } = await ok("POST", "/api/escalation/tickets", { quote_id: q.id, client: { id: "c0", name: "Priya Shah" }, title: "Notice", question: "What notice must we give after five years?" });
    expect((await ok("GET", `/api/escalation/tickets/${t.id}/matches`)).matches.map((m: any) => m.attorney.id)).toEqual(["att-becker", "att-hoffmann"]);
    const { quote } = await ok("POST", "/api/escalation/quote", { matter_type: "contract_review", country: "Germany", legal_area: "contracts", page_count: 12 });
    expect([quote.subtotal_minor, quote.tax_minor, quote.total_minor]).toEqual([65_000, 12_350, 77_350]);
  });

  it("runs the ticket lifecycle over HTTP and maps errors to status codes", async () => {
    const { quote } = await ok("POST", "/api/escalation/quote", { matter_type: "question_review", country: "Germany", legal_area: "employment" });
    const { ticket } = await ok("POST", "/api/escalation/tickets", { quote_id: quote.id, client: { id: "c1", name: "Priya Shah", entity: "Acme GmbH" }, title: "Notice period", question: "What notice must we give after twelve years?" });
    const url = `/api/escalation/tickets/${ticket.id}`;
    const client = { role: "client", id: "c1" };
    const anna = { role: "attorney", id: "att-becker" };

    expect((await call("POST", `${url}/start`, { actor: anna })).status).toBe(409); // not assigned
    const assigned = await ok("POST", `${url}/assign`, { actor: { role: "system", id: "ops" }, attorney_id: "att-becker" });
    expect(assigned.ticket.attorney_id).toBe("att-becker");
    expect((await call("POST", `${url}/assign`, { actor: client, attorney_id: "att-hoffmann" })).status).toBe(403);
    expect((await ok("POST", `${url}/start`, { actor: anna })).ticket.status).toBe("in_progress");
    expect((await ok("POST", `${url}/request-info`, { actor: anna, body: "Please send the contract." })).sla.paused).toBe(true);
    const file = await ok("POST", `${url}/files`, { actor: client, file: { name: "c.pdf", mime_type: "application/pdf", size_bytes: 1000, storage_ref: "local://c.pdf" } });
    const replied = await ok("POST", `${url}/messages`, { actor: client, body: "Attached.", file_ids: [file.ticket.files[0].id] });
    expect(replied.ticket.status).toBe("in_progress");
    const resolved = await ok("POST", `${url}/resolve`, { actor: anna, opinion: { summary: "Five months' notice.", advice: "With twelve years' service, § 622(2) BGB requires five months to the end of a month." } });
    expect(resolved.ticket.status).toBe("resolved");
    expect(resolved.ticket.post_resolution[0]).toMatchObject({ hook: "doc_vault", ok: true });

    const detail = await ok("GET", url);
    expect(detail.sla.met).toBe(true);
    expect((await ok("GET", "/api/escalation/tickets?status=resolved")).tickets.map((t: any) => t.id)).toContain(ticket.id);
    expect((await call("POST", `${url}/messages`, { actor: client, body: "Thanks" })).status).toBe(409);
    expect((await call("POST", `${url}/start`, {})).status).toBe(400);
    expect((await call("POST", `${url}/teleport`, { actor: client })).status).toBe(404);
    expect((await call("GET", "/api/escalation/tickets/missing")).status).toBe(404);
    const vaulted = await ok("GET", "/api/vault/records?kind=advice&q=BGB");
    expect(vaulted.records.map((r: any) => r.record.source_type)).toContain("external_counsel");
  });
});

describe("API errors", () => {
  it("returns 404 for unknown API routes, 405 for wrong methods and 400 for non-object bodies", async () => {
    expect((await call("GET", "/api/nope")).status).toBe(404);
    expect((await call("GET", "/api/vault/documents")).status).toBe(405);
    expect((await call("POST", "/api/vault/documents", [1, 2])).status).toBe(400);
  });
});
