// Hiring an employee or contractor: questions instead of documents, a compliance checklist and a
// sample contract the customer is told to have checked by employment counsel.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { createGldServer } from "../src/gld/server.js";
import { extractIntake, isHiringRequest } from "../src/triage/index.js";
import { TriageService } from "../src/gld/services/triage.js";
import { engagementOptions, hiringChecklist, hiringShortAnswer, sampleContract } from "../src/gld/services/hiring.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";
const triage = (description: string, answers: Record<string, string> = {}) =>
  new TriageService().analyse({ description, documents: [], answers, overrides: {}, entities: [] } as never);

describe("recognising a hiring request", () => {
  it.each([
    "I want to hire a contractor in the Philippines",
    "We want to employ a customer support agent in Manila",
    "engage a freelancer in Cebu",
    "recruiting our first employee in the UK",
    "onboarding two developers in India",
  ])("%s", (t) => expect(isHiringRequest(t)).toBe(true));
  it.each([
    "I want to terminate an employee in UK",
    "our contractor has not delivered and we want to claim damages",
    "An employee resigned without notice",
    "Please prepare a response to this legal notice",
  ])("not: %s", (t) => expect(isHiringRequest(t)).toBe(false));
  it.each([
    ["I want to hire a contractor in the Philippines", "Philippines"],
    ["hiring a developer in Makati", "Philippines"],
    ["salary of PHP 30,000 with SSS and PhilHealth", "Philippines"],
    ["Our office is in Cebu", "Philippines"],
  ])("reads the country from %s", (t, c) => expect(extractIntake({ text: t }).country).toBe(c));
});

describe("hiring intake", () => {
  it("asks no documents and no country when the description names it", () => {
    const t = triage("I want to hire a contractor in the Philippines");
    expect(t.country).toBe("Philippines");
    expect(t.legal_area).toBe("employment");
    expect(t.matter_type).toBe("drafting");
    expect(t.document_request?.issue).toBe("hiring");
    expect(t.document_request?.documents.every((d) => !d.required)).toBe(true);
    expect(t.missing_info.map((q) => q.id)).not.toContain("country");
    expect(t.missing_info[0]!.id).toBe("worker_type");
    const msg = TriageService.message(t, false);
    expect(msg).not.toMatch(/appointment|upload your employment contract|Which country/i);
    expect(msg).toMatch(/sample contract/);
  });
  it("asks the Philippine employee compliance questions", () => {
    const t = triage("We want to employ a support agent in Manila", { worker_type: "Employee", engaging_entity: "Our company registered in the Philippines", role: "Support agent", work_location: "Metro Manila (NCR)", pay: "PHP 30,000 per month" });
    const ids = t.missing_info.map((q) => q.id);
    for (const id of ["contract_term", "probation", "hours", "statutory_registration", "work_permit"]) expect(ids).toContain(id);
    // PHP 30,000 a month in Metro Manila is checked against the wage order, so the yes/no question isn't needed.
    expect(ids).not.toContain("min_wage");
    expect(ids).not.toContain("control");
    const unclear = triage("We want to employ a support agent in Manila", { worker_type: "Employee", engaging_entity: "Our company registered in the Philippines", role: "Support agent", work_location: "Metro Manila (NCR)", pay: "Market rate" });
    expect(unclear.missing_info.map((q) => q.id)).toContain("min_wage");
  });
  it("asks the contractor classification questions", () => {
    const t = triage("hire a freelancer in Davao", { worker_type: "Independent contractor / freelancer" });
    const ids = t.missing_info.map((q) => q.id);
    for (const id of ["control", "exclusivity", "engagement_term"]) expect(ids).toContain(id);
    expect(ids).not.toContain("min_wage");
  });
  it("still asks for documents in a termination dispute", () => {
    expect(triage("I want to terminate an employee in UK").document_request?.issue).toBe("employment");
  });
});

describe("checklist and sample contract", () => {
  const employee = { worker_type: "Employee", engaging_entity: "Our company registered in the Philippines", role: "Customer support agent", work_location: "Metro Manila (NCR)", pay: "PHP 30,000 per month", contract_term: "Regular (permanent)", probation: "6 months", hours: "Shift work, including nights", min_wage: "Yes", statutory_registration: "Yes, we're registered as an employer", personal_data: "Yes", ip: "No" };
  it("covers the Philippine statutory points for an employee", () => {
    const topics = hiringChecklist("Philippines", employee).map((c) => c.topic);
    for (const t of ["Minimum wage", "13th month pay", "SSS, PhilHealth and Pag-IBIG", "Hours, overtime and rest days", "Probation", "Ending employment", "Data privacy"]) expect(topics).toContain(t);
    const c = sampleContract("Philippines", employee);
    expect(c.kind).toBe("employment");
    expect(c.text).toMatch(/13th month pay/i);
    expect(c.text).toMatch(/night-shift differential/);
    expect(c.text).toMatch(/Data Privacy Act/);
    expect(c.text).toMatch(/ANNEX B/);
    expect(c.review_note).toMatch(/employment counsel in the Philippines/);
    expect(c.text.startsWith("SAMPLE")).toBe(true);
  });
  it("flags misclassification when a 'contractor' is controlled like an employee", () => {
    const items = hiringChecklist("Philippines", { worker_type: "Independent contractor / freelancer", control: "We set hours and supervise the work", exclusivity: "No, only for us", engagement_term: "Ongoing, no fixed end" });
    expect(items[0]).toMatchObject({ topic: "Worker classification", status: "risk" });
  });
  it("drafts a contractor agreement with an IP assignment", () => {
    const c = sampleContract("Philippines", { worker_type: "Independent contractor / freelancer", engaging_entity: "Our company abroad (no local entity)", role: "Web developer", pay: "USD 2,500 per month", control: "They decide; we only agree the deliverables", exclusivity: "Yes, other clients too", engagement_term: "A defined project with an end date", ip: "Yes" });
    expect(c.kind).toBe("contractor");
    expect(c.text).toMatch(/INDEPENDENT CONTRACTOR AGREEMENT/);
    expect(c.text).toMatch(/assigns those rights to the Client/);
    expect(c.text).not.toMatch(/13th month/);
  });
});

describe("hiring over HTTP", () => {
  const clock = new Date("2026-12-15T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(cookie ? { cookie } : {}) }, ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return { status: res.status, body: (await res.json()) as any };
  };
  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    seedNetwork(p);
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    createTestCustomer(p, { organisation: "Hiring Org", country: "Singapore", name: "Hire Person", email: "hire@org.example", password: PW });
    expect((await call("POST", "/auth/login", { email: "hire@org.example", password: PW })).status).toBe(200);
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("questions → confirm → checklist, sample contract and a Philippine attorney", async () => {
    const created = await call("POST", "/matters", { description: "I want to hire a contractor in the Philippines" });
    expect(created.status).toBe(201);
    let m = created.body;
    expect(m.triage.country).toBe("Philippines");
    expect(m.chat.at(-1).text).toMatch(/Will this person be your employee/);
    const script: Record<string, string> = { purpose: "For our own business", worker_type: "Independent contractor / freelancer", engaging_entity: "Our company abroad (no local entity)", role: "Web developer", work_location: "Remote, from home", pay: "USD 2,500 per month", control: "They decide; we only agree the deliverables", exclusivity: "Yes, other clients too", engagement_term: "A defined project with an end date", bir_registered: "Not sure", equipment: "The contractor", personal_data: "Yes", ip: "Yes" };
    for (let i = 0; i < 20 && m.triage.missing_info.length; i++) {
      const q = m.triage.missing_info[0];
      m = (await call("POST", `/matters/${m.id}/answers`, { answers: { [q.id]: script[q.id] ?? "Not provided" } })).body;
    }
    expect(m.triage.missing_info).toEqual([]);
    expect(m.chat.at(-1).text).toMatch(/compliance checklist and a sample contract/);
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.sample_contract.kind).toBe("contractor");
    expect(a.sample_contract.review_note).toMatch(/qualified employment counsel in the Philippines/);
    expect(a.compliance_checklist.map((c: any) => c.topic)).toContain("Worker classification");
    expect(a.additional_documents).toEqual([]);
    expect(a.short_answer).toMatch(/^Yes\. You can usually engage a genuine independent contractor in the Philippines without setting up a local entity/);
    expect(a.executive_summary).toMatch(/without setting up a local entity/);
    expect(a.engagement_options.suggested).toBe("Direct contractor");
    expect(a.sample_contract.covers).toEqual(expect.arrayContaining(["Independent contractor", "Fees and invoicing", "Intellectual property", "Disputes", "Governing law"]));
    expect(a.attorney_recommended).toBe(true);
    expect(a.attorney_message).toMatch(/employment counsel in the Philippines/);
    const r = (await call("GET", `/matters/${m.id}/attorneys?country=Philippines`)).body;
    expect(r.recommendations.length).toBeGreaterThanOrEqual(1);
    expect(r.recommendations.every((x: any) => x.countries?.includes?.("Philippines") ?? true)).toBe(true);
  });
});

describe("answer wording", () => {
  it("treats 'Not sure' as unknown, not as 'No'", () => {
    const tax = hiringChecklist("Philippines", { worker_type: "Independent contractor / freelancer", control: "They decide; we only agree the deliverables", bir_registered: "Not sure" }).find((c) => c.topic === "Contractor's tax registration");
    expect(tax?.status).toBe("check");
  });
  it("words a remote location naturally", () => {
    expect(sampleContract("Philippines", { worker_type: "Independent contractor / freelancer", control: "They decide; we only agree the deliverables", work_location: "Remote, from home" }).text).toMatch(/performs the services remotely, from a location the Contractor chooses/);
  });
});

describe("short answer and routes", () => {
  const contractor = { worker_type: "Independent contractor / freelancer", engaging_entity: "Our company abroad (no local entity)", control: "They decide; we only agree the deliverables" };
  it("says a genuine contractor needs no local entity", () => {
    expect(hiringShortAnswer("Philippines", contractor)).toMatch(/without setting up a local entity/);
    expect(engagementOptions("Philippines", contractor).suggested).toBe("Direct contractor");
  });
  it("warns and points to an EOR when the 'contractor' is managed like an employee", () => {
    const a = { ...contractor, control: "We set hours and supervise the work" };
    expect(hiringShortAnswer("Philippines", a)).toMatch(/misclassification risk/);
    expect(engagementOptions("Philippines", a).suggested).toBe("Employer of Record");
  });
  it("tells an employer without a local entity to use an EOR", () => {
    expect(hiringShortAnswer("Philippines", { worker_type: "Employee", engaging_entity: "Our company abroad (no local entity)" })).toMatch(/Employer of Record/);
  });
  it("adds a client point when engaging for a client", () => {
    expect(hiringChecklist("Philippines", { ...contractor, purpose: "For a client of ours" }).map((c) => c.topic)).toContain("Engaging for a client");
  });
});
