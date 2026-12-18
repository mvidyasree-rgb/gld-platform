// Document-first AI workspace, AI-controlled attorney access and the stakeholder demo scenarios.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { createGldServer } from "../src/gld/server.js";
import { AI_DISCLAIMER } from "../src/gld/services/answer.js";
import { extractText, legacyDocText } from "../src/gld/services/extract.js";
import { documentRequests, extractIntake } from "../src/triage/index.js";
import { TriageService } from "../src/gld/services/triage.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";

const EMPLOYMENT_CONTRACT = `EMPLOYMENT AGREEMENT
This Employment Agreement is made between Acme Technologies India Private Limited ("Employer") and Rohan Mehta ("Employee"), Bengaluru, India.
1. Appointment: Senior Software Engineer from 1 April 2019.
2. Notice period: either party may terminate with a notice period of one month or salary in lieu of notice.
3. Non-compete: for 24 months after leaving, the Employee shall not work for any competitor anywhere in India.
4. Governing law: the laws of India; courts at Bengaluru have exclusive jurisdiction.`;
const HR_POLICY = `Acme Technologies HR Policy Handbook
Disciplinary procedure: a written warning and a hearing precede any dismissal for misconduct.`;
const VENDOR_AGREEMENT = `MASTER SERVICES AGREEMENT
This vendor agreement is between Acme Technologies India Private Limited ("Customer") and Swift Logistics Pvt Ltd ("Vendor"), Mumbai, India.
1. Services: the Vendor shall deliver warehousing services meeting the service levels in Schedule 1.
2. Fees: invoices are payable within 30 days.
3. Limitation of liability: the Vendor's total liability is unlimited for all claims.
4. Termination: the Customer may terminate for material breach on 30 days' written notice.
5. Governing law: India. Disputes: arbitration in Mumbai.`;
const VENDOR_EMAIL = `From: ops@acme.example
Subject: Missed deliveries
Dear Swift Logistics team, three shipments in October were delivered late, in breach of the agreed service levels. Regards, Acme Operations`;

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
}

describe("document requests", () => {
  const labels = (description: string, area = "general") => documentRequests({ description, legal_area: area, documents: [] });
  it("asks for the documents each kind of issue needs", () => {
    const emp = labels("I have an issue with my employment contract.", "employment");
    expect(emp.issue).toBe("employment");
    expect(emp.message).toMatch(/^Please upload your employment contract and any relevant company policies/);
    expect(labels("I have a dispute with my vendor.").message).toMatch(/your vendor agreement/);
    expect(labels("I have a dispute with my vendor.").message).toBe("Please upload your vendor agreement and any relevant communications with the vendor.");
    expect(labels("Our investor wants to block the next funding round").message).toMatch(/investment agreement/);
    expect(labels("A customer refuses to pay our invoices and is disputing the work").issue).toBe("unpaid_invoice");
    expect(labels("Problem with a client contract and the statement of work").message).toMatch(/client agreement/);
  });
  it("marks requests covered by the uploads", () => {
    const r = documentRequests({ description: "I have an issue with my employment contract.", legal_area: "employment", documents: [{ title: "Employment agreement", text: EMPLOYMENT_CONTRACT }, { title: "HR handbook", text: HR_POLICY }] });
    expect(r.documents.find((d) => d.id === "employment_contract")).toMatchObject({ received: true, received_from: "Employment agreement" });
    expect(r.documents.find((d) => d.id === "policies")).toMatchObject({ received: true, received_from: "HR handbook" });
  });
});

describe("legacy Word (.doc) text", () => {
  it("extracts prose runs from a Word 97-2003 compound file", async () => {
    const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(504).fill(0)]);
    const body = Buffer.from("Normal\u0000Times New Roman\u0000The employee shall give one month notice before resigning from the company.\r\rGoverning law is India.", "utf16le");
    const bytes = Buffer.concat([header, Buffer.alloc(64), body, Buffer.alloc(64)]);
    expect(legacyDocText(bytes)).toMatch(/The employee shall give one month notice/);
    const out = await extractText("contract.doc", bytes.toString("base64"));
    expect(out.kind).toBe("doc");
    expect(out.text).not.toMatch(/Times New Roman/);
  });
});

describe("document-first workspace over HTTP", () => {
  const clock = new Date("2026-12-14T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  let n = 0;

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    seedNetwork(p);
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

  async function customer(country = "India") {
    n++;
    createTestCustomer(p, { organisation: `Doc Org ${n}`, country, name: "Doc Person", email: `doc${n}@org.example`, password: PW });
    const c = new Client(base);
    expect((await c.post("/auth/login", { email: `doc${n}@org.example`, password: PW })).status).toBe(200);
    return c;
  }
  const doc = (title: string, text: string) => ({ title, filename: `${title.toLowerCase().replace(/\W+/g, "-")}.txt`, text });

  it("Scenario A: employment issue → asks for the contract and policies → reads them → findings with disclaimer → attorney recommended", async () => {
    const c = await customer();
    const created = await c.post("/matters", { description: "I have an issue with my employment contract. I work in Bengaluru, India and my employer says the non-compete stops me joining a competitor." });
    expect(created.status).toBe(201);
    const m = created.body;
    // No questionnaire: the AI asks for documents, not facts it could read from them.
    expect(m.triage.document_request.issue).toBe("employment");
    expect(m.chat.at(-1).text).toMatch(/Please upload your employment contract and any relevant company policies/);
    expect(m.triage.missing_info.filter((q: any) => q.field === "fact")).toEqual([]);
    // Matching is closed until the AI analysis recommends it.
    expect((await c.get(`/matters/${m.id}/attorneys`)).status).toBe(409);

    const up = await c.post(`/matters/${m.id}/documents`, { documents: [doc("Employment agreement", EMPLOYMENT_CONTRACT), doc("HR policy handbook", HR_POLICY), doc("Old draft", "Draft text that is not needed for this matter at all, uploaded by mistake.")] });
    expect(up.status).toBe(200);
    expect(up.body.document_ids).toHaveLength(3);
    expect(up.body.triage.document_request.documents.filter((d: any) => d.received).length).toBeGreaterThanOrEqual(2);
    expect(up.body.triage.country).toBe("India");
    // Remove (and so replace) a document before analysis.
    const draftId = (await c.get(`/matters/${m.id}`)).body.documents.find((d: any) => d.title === "Old draft").id;
    const removed = await c.post(`/matters/${m.id}/documents/${draftId}/remove`);
    expect(removed.body.document_ids).toHaveLength(2);
    expect((await c.get(`/documents/${draftId}`)).status).toBe(404);

    const analysed = (await c.post(`/matters/${m.id}/analyse`)).body;
    const a = analysed.answer;
    expect(a.disclaimer.startsWith(AI_DISCLAIMER)).toBe(true);
    expect(["low", "medium", "high", "critical"]).toContain(a.risk.level);
    expect(["low", "medium", "high"]).toContain(a.confidence.level);
    expect(a.next_steps.length).toBeGreaterThan(0);
    expect(a.supporting_documents).toHaveLength(2);
    expect(a.provenance.label).not.toMatch(/Gemini|Claude|ChatGPT/);
    expect(a.attorney_recommended).toBe(true);
    expect(a.attorney_message).toMatch(/^Based on the issues identified in your employment contract, I recommend consulting a qualified employment law attorney in India for further guidance\.$/);

    // Upload after the findings, then re-run; analysed documents are kept.
    const usedId = a.supporting_documents[0].id;
    expect((await c.post(`/matters/${m.id}/documents/${usedId}/remove`)).status).toBe(409);
    const later = await c.post(`/matters/${m.id}/documents`, doc("Warning letter", "Dear Rohan, this is a written warning about attendance. HR Department"));
    expect(later.status).toBe(200);
    expect(later.body.chat.at(-1).text).toMatch(/Run the analysis again/);
    const rerun = (await c.post(`/matters/${m.id}/analyse`)).body;
    expect(rerun.answer.supporting_documents).toHaveLength(3);
  });

  it("Scenario B: vendor dispute → vendor agreement and correspondence → contractual issues", async () => {
    const c = await customer();
    const m = (await c.post("/matters", { description: "I have a dispute with my vendor.", documents: [doc("Vendor agreement", VENDOR_AGREEMENT), doc("Email to vendor", VENDOR_EMAIL)] })).body;
    expect(m.triage.document_request.issue).toBe("vendor");
    expect(m.triage.document_request.documents.find((d: any) => d.id === "vendor_agreement").received).toBe(true);
    expect(m.triage.country).toBe("India");
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(a.contract_review).not.toBeNull();
    expect(a.contract_clauses.length).toBeGreaterThan(0);
    expect(a.disclaimer.startsWith(AI_DISCLAIMER)).toBe(true);
  });

  it("Scenario C: attorney escalation → country and region → at least five sample profiles with match %, no rates", async () => {
    const c = await customer();
    const m = (await c.post("/matters", { description: "I have an issue with my employment contract in India: my notice period and severance were not paid after termination.", documents: [doc("Employment agreement", EMPLOYMENT_CONTRACT)] })).body;
    const analysed = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    const r = (await c.get(`/matters/${m.id}/attorneys?country=India&region=Chennai`)).body;
    expect(r.recommendations.length).toBeGreaterThanOrEqual(5);
    expect(r.regions.length).toBeGreaterThanOrEqual(5);
    expect(r.recommendations[0].regions).toEqual(["Chennai"]);
    for (const a of r.recommendations) {
      expect(a.sample).toBe(true);
      expect(a.score).toBeGreaterThan(0);
      expect(a.practice_areas).toContain("Employment");
      expect(JSON.stringify(a)).not.toMatch(/fee|price|hourly|rate_card|currency/i);
    }
    const uk = (await c.get(`/matters/${m.id}/attorneys?country=United%20Kingdom`)).body;
    expect(uk.recommendations.length).toBeGreaterThanOrEqual(5);
    // Select → engagement → payment → consultation.
    const q = await c.post(`/matters/${m.id}/quote`, { attorney_id: r.recommendations[0].attorney_id });
    expect(q.status).toBe(201);
    const t = (await c.post(`/quotes/${q.body.id}/accept`)).body.ticket;
    expect((await c.post(`/tickets/${t.id}/pay`, { scenario: "succeed" })).body.ticket.status).toBe("open");
    // The ticket carries the full contract review, so the assigned attorney sees what the customer saw.
    const view = (await c.get(`/tickets/${t.id}`)).body;
    expect(view.ai.contract).toMatchObject({ recommendation: expect.any(String), overall: expect.any(String), summary: expect.any(String) });
    // Exactly the findings the customer saw, each with its guidance and source (none here: no rule covers an Indian employment contract).
    expect(view.ai.contract.findings).toEqual(analysed.contract_findings);
    expect(view.ai.contract.summary).toBe(analysed.contract_review.summary);
    // An attorney is engaged: matter documents now go through the ticket.
    expect((await c.post(`/matters/${m.id}/documents`, doc("Late document", "Some later correspondence about the employment matter."))).status).toBe(409);
  });

  // The five questions tested live on UAT on 18 December 2026 (see the question test report).
  it.each([
    ["I want to terminate my freelancer in Phillipines", "contractor_exit", "Philippines"],
    ["I want to offer a freelancer in Phillipines", "hiring", "Philippines"],
    ["My customer is refusing to pay the invoice that is due", "unpaid_invoice", null],
    ["My customer has sent me a legal notice for breach of contract", "notice_received", null],
    ["I need to send a legal notice to my customer for non payment", "send_notice", null],
  ])("routes %s to the right guided scenario", async (description, issue, country) => {
    const c = await customer();
    const m = (await c.post("/matters", { description })).body;
    expect(m.triage.document_request.issue).toBe(issue);
    expect(m.triage.country).toBe(country);
    if (!country) expect(m.triage.missing_info[0].id).toBe("country");
  });

  it("does not ask whether a freelancer is an employee", async () => {
    const c = await customer();
    const m = (await c.post("/matters", { description: "I want to offer a freelancer in Phillipines" })).body;
    expect(m.answers.worker_type).toBe("Independent contractor / freelancer");
    expect(m.triage.missing_info.map((q: any) => q.id)).not.toContain("worker_type");
    const staff = (await c.post("/matters", { description: "We want to hire an employee in the Philippines" })).body;
    expect(staff.answers.worker_type).toBe("Employee");
    const unsure = (await c.post("/matters", { description: "Should we hire a contractor or an employee in the Philippines?" })).body;
    expect(unsure.answers.worker_type).toBeUndefined();
  });

  it("keeps the high-risk warning when the AI model is unavailable (rules fallback)", async () => {
    const c = await customer();
    let m = (await c.post("/matters", { description: "My customer has sent me a legal notice for breach of contract" })).body;
    for (let i = 0; i < 8 && m.triage.missing_info.length; i++) m = (await c.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.id === "country" ? "Philippines" : (q.options?.[0] ?? "Not sure")])) })).body;
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(a.provenance.engine).toBe("rules");
    expect(a.risk.level).toBe("high");
    expect(a.executive_summary).toMatch(/^High risk\. A qualified lawyer should review this matter before you act on it\. Don't ignore it/);
  });

  it.each([
    "My customer is refusing to pay the invoice that is due",
    "I need to send a legal notice to my customer for non payment",
  ])("writes \"an advocate and solicitor\" for Singapore (%s)", async (description) => {
    const c = await customer("Singapore");
    let m = (await c.post("/matters", { description })).body;
    for (let i = 0; i < 10 && m.triage.missing_info.length; i++) m = (await c.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.id === "country" ? "Singapore" : (q.options?.[0] ?? "Not sure")])) })).body;
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(a.attorney_message).toMatch(/\b[Aa]n advocate and solicitor in Singapore\b/);
    expect(JSON.stringify(a)).not.toMatch(/\ba advocate\b/i);
  });

  it("names the Philippine demand letter once (no \"formal formal\")", async () => {
    const c = await customer();
    let m = (await c.post("/matters", { description: "My customer is refusing to pay the invoice that is due" })).body;
    for (let i = 0; i < 8 && m.triage.missing_info.length; i++) m = (await c.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.id === "country" ? "Philippines" : (q.options?.[0] ?? "Not sure")])) })).body;
    const a = (await c.post(`/matters/${m.id}/analyse`)).body.answer;
    expect(a.attorney_message).toMatch(/can send a formal demand letter on your behalf/);
    expect(JSON.stringify(a)).not.toMatch(/formal formal/i);
  });
});

describe("country recognition in the customer's own words", () => {
  it.each([
    ["i want to terminate an employee in UK", "United Kingdom"],
    ["terminate an employee in the U.K.", "United Kingdom"],
    ["terminate an employee in Britain", "United Kingdom"],
    ["dismiss staff in our London office", "United Kingdom"],
    ["our Belfast office, Northern Ireland", "United Kingdom"],
    ["contract with a Dublin supplier", "Ireland"],
    ["terminate an employee in the US", "United States"],
    ["hiring in America", "United States"],
    ["employee in Vancouver, British Columbia", "Canada"],
    ["dismissal in Sydney", "Australia"],
    ["a contract in Dubai", "United Arab Emirates"],
    ["can you help us with a contract", null],
    ["please tell us what to do about our supplier", null],
  ])("%s -> %s", (text, country) => {
    expect(extractIntake({ text }).country).toBe(country);
  });

  it("does not ask for the country when the description names it", () => {
    const t = new TriageService().analyse({ description: "i want to terminate an employee in UK", documents: [], answers: {}, overrides: {}, entities: [] } as never);
    expect(t.country).toBe("United Kingdom");
    expect(t.missing_info.some((m) => m.field === "country")).toBe(false);
  });
});
