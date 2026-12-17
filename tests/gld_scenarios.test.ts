// The five MVP demo requests, end to end over HTTP (rules mode): detection, questions, the
// short answer, the checklist and the draft document.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { createGldServer } from "../src/gld/server.js";
import { detectScenario, extractIntake } from "../src/triage/index.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";

describe("detecting the demo requests", () => {
  it.each([
    ["I want to terminate my freelancer in Phillipines", "contractor_exit"],
    ["I want to offer a freelancer in Phillipines", "hiring"],
    ["My customer is refusing to pay the invoice that is due", "unpaid_invoice"],
    ["My customer has sent me a legal notice for breach of contract", "notice_received"],
    ["I need to send a legal notice to my customer for non payment", "send_notice"],
    ["We want to end our contract with a consultant in Cebu", "contractor_exit"],
    ["Our client hasn't paid for 3 months", "unpaid_invoice"],
    ["Please draft a demand letter to our customer who owes us 5 lakh", "send_notice"],
    ["We received a demand letter from a client claiming we owe them money", "notice_received"],
  ])("%s", (text, id) => expect(detectScenario(text)).toBe(id));
  it.each(["I want to terminate an employee in UK", "I have a dispute with my vendor.", "Please prepare a response to this legal notice", "Our investor wants to block the next funding round"])("no scenario: %s", (text) => expect(detectScenario(text)).toBeNull());
  it.each(["Phillipines", "Philipines", "Phillippines", "Philippines"])("reads %s as the Philippines", (c) => expect(extractIntake({ text: `freelancer in ${c}` }).country).toBe("Philippines"));
});

describe("the demo requests over HTTP", () => {
  let p: Platform;
  let server: Server;
  let base: string;
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(cookie ? { cookie } : {}) }, ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return (await res.json()) as any;
  };
  beforeAll(async () => {
    p = createPlatform({ now: () => new Date("2026-12-15T09:00:00Z"), claude: null, research: null });
    seedNetwork(p);
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    createTestCustomer(p, { organisation: "Demo Org", country: "India", name: "Demo", email: "demo@org.example", password: PW });
    await call("POST", "/auth/login", { email: "demo@org.example", password: PW });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  async function run(description: string, script: Record<string, string>) {
    let m = await call("POST", "/matters", { description });
    const first = m;
    const asked: string[] = [];
    for (let i = 0; i < 25 && m.triage.missing_info.length; i++) {
      const q = m.triage.missing_info[0];
      asked.push(q.id);
      m = await call("POST", `/matters/${m.id}/answers`, { answers: { [q.id]: script[q.id] ?? q.options?.[0] ?? "Not provided" } });
    }
    const a = (await call("POST", `/matters/${m.id}/analyse`)).answer;
    return { first, asked, a, m };
  }

  it("1. terminating a freelancer in the Philippines: classification risk and a termination notice", async () => {
    const { first, asked, a } = await run("I want to terminate my freelancer in Phillipines", { written_contract: "Yes, a signed contract", termination_terms: "Either party can end it with notice", engagement_length: "1–3 years", control: "We set hours and supervised the work", exclusivity: "No, only for us", reason: "Performance or missed deadlines", end_timing: "After the contract's notice period", payments_due: "Some invoices outstanding", company_assets: "Yes", ip_assigned: "Not sure" });
    expect(first.triage.country).toBe("Philippines");
    expect(first.chat.at(-1).text).toMatch(/ending a freelancer or contractor engagement in the Philippines/);
    expect(first.chat.at(-1).text).not.toMatch(/employment contract|appointment|Which country/i);
    expect(asked).not.toContain("country");
    expect(a.compliance_checklist[0]).toMatchObject({ topic: "Is the freelancer really an employee?", status: "risk" });
    expect(a.sample_contract.title).toBe("Notice of Termination of Independent Contractor Agreement");
    expect(a.sample_contract.text).toMatch(/We will pay your outstanding invoice/);
    expect(a.risk.level).toBe("high");
  });

  it("2. offering a freelancer in the Philippines: contractor agreement and offer letter", async () => {
    const { first, a } = await run("I want to offer a freelancer in Phillipines", { worker_type: "Independent contractor / freelancer", engaging_entity: "Our company abroad (no local entity)", control: "They decide; we only agree the deliverables", exclusivity: "Yes, other clients too", ip: "Yes" });
    expect(first.triage.document_request.issue).toBe("hiring");
    expect(first.triage.country).toBe("Philippines");
    expect(a.sample_contract.kind).toBe("contractor");
    expect(a.additional_drafts.map((d: any) => d.title)).toEqual(["Offer of Engagement – Independent Contractor (Philippines)"]);
  });

  it("3. customer not paying: asks the country (home country first), the debt facts, and drafts a demand", async () => {
    const { first, asked, a } = await run("My customer is refusing to pay the invoice that is due", { country: "India", amount: "INR 4,50,000", reminders: "Yes, several reminders", msme: "Yes" });
    expect(first.triage.missing_info[0]).toMatchObject({ id: "country" });
    expect(first.triage.missing_info[0].options[0]).toBe("India");
    expect(first.triage.missing_info[0].options).toContain("Philippines");
    expect(asked).toEqual(expect.arrayContaining(["amount", "overdue", "contract_basis", "customer_reason", "reminders", "msme"]));
    expect(a.short_answer).toMatch(/legal notice \(usually sent by an advocate\)/);
    expect(a.compliance_checklist.map((c: any) => c.topic)).toEqual(expect.arrayContaining(["MSME protection", "Pre-institution mediation", "Time limit"]));
    expect(a.sample_contract.text).toMatch(/Udyam Registration No/);
  });

  it("4. legal notice received: urgency, don't admit, insurer, and a draft reply", async () => {
    const { first, a } = await run("My customer has sent me a legal notice for breach of contract", { country: "India", position: "Partly", claim_amount: "INR 12,00,000", contract_basis: "A signed contract", dispute_clause: "Arbitration", they_owe_us: "Yes", insurance: "Not sure" });
    expect(first.triage.document_request.issue).toBe("notice_received");
    const topics = a.compliance_checklist.map((c: any) => c.topic);
    expect(topics).toEqual(expect.arrayContaining(["Deadline", "Don't admit liability", "Dispute clause", "Set-off or counterclaim", "Notify your insurer"]));
    expect(a.sample_contract.title).toBe("Reply to Legal Notice");
    expect(a.sample_contract.text).toMatch(/INR 12,00,000 claimed/);
    expect(a.attorney_recommended).toBe(true);
  });

  it("5. sending a legal notice: the country's form of notice", async () => {
    const india = await run("I need to send a legal notice to my customer for non payment", { country: "India", msme: "Yes", next_step: "Refer it to the MSME Facilitation Council" });
    expect(india.a.sample_contract.title).toBe("Legal Notice for Recovery of Outstanding Dues");
    expect(india.a.sample_contract.text).toMatch(/section 18 of the MSMED Act/);
    const uk = await run("I need to send a legal notice to my customer for non payment", { country: "United Kingdom", interest_clause: "No" });
    expect(uk.a.sample_contract.title).toBe("Letter Before Claim");
    expect(uk.a.sample_contract.text).toMatch(/Late Payment of Commercial Debts/);
    const ph = await run("I need to send a legal notice to my customer for non payment", { country: "Philippines" });
    expect(ph.a.sample_contract.text).toMatch(/Article 1169 of the Civil Code/);
  });
});
