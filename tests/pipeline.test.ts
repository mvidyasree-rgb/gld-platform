import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerUnavailableError, type AnswerGenerator } from "../src/ai_answer/index.js";
import {
  docVaultAdviceRecorder,
  EscalationService,
  InMemoryAttorneyDirectory,
  parseFeeSchedule,
  type FeeScheduleInput,
} from "../src/attorney_escalation/index.js";
import { DocVault } from "../src/doc_vault/index.js";
import { LegalPipeline, PipelineValidationError, type AnswerContext, type PipelineResult } from "../src/pipeline/index.js";
import { InMemorySourceLibrary, ResearchService, type LegalSourceInput, type SourceProvider } from "../src/research/index.js";

const NOW = new Date("2026-12-14T09:00:00Z");

const SOURCES: LegalSourceInput[] = [
  {
    id: "de.bgb.622",
    jurisdiction: "Germany",
    source_type: "statute",
    citation: "§ 622 BGB",
    title: "Notice periods for employment relationships",
    topics: ["employment.termination.notice"],
    summary: "The basic notice period is four weeks to the 15th or the end of a calendar month.",
    last_verified_on: "2026-10-01",
  },
  {
    id: "uk.era.86",
    jurisdiction: "United Kingdom",
    source_type: "statute",
    citation: "Employment Rights Act 1996, s.86",
    title: "Minimum notice",
    topics: ["employment.termination.notice"],
    summary: "After one month's service an employer must give at least one week's notice.",
    last_verified_on: "2026-09-15",
  },
  {
    id: "uk.eta.1996",
    jurisdiction: "United Kingdom",
    source_type: "statute",
    citation: "Employment Tribunals Act 1996",
    title: "Employment tribunals",
    topics: ["litigation.employment_tribunal"],
    summary: "Employment tribunals hear statutory employment claims, including unfair dismissal.",
    last_verified_on: "2026-09-15",
  },
];

const FEES: FeeScheduleInput = {
  entries: [
    { matter_type: "question_review", country: "Germany", currency: "EUR", base_fee_minor: 30_000, sla_hours: 48, includes: "Written answer." },
    { matter_type: "notice_response", country: "United Kingdom", currency: "GBP", base_fee_minor: 80_000, sla_hours: 72, includes: "Draft response to a notice." },
    { matter_type: "contract_review", country: "Germany", currency: "EUR", base_fee_minor: 60_000, sla_hours: 120, includes: "Review with redlines.", included_pages: 10, per_extra_page_minor: 2_500 },
  ],
  tax_rates: { Germany: 19, "United Kingdom": 20 },
};

const RISKY_CONTRACT = `SOFTWARE SERVICES AGREEMENT between Acme GmbH (Customer) and CloudCo Ltd (Supplier).

1. Services
The Supplier shall provide the hosted platform and process personal data of the Customer's employees.

2. Fees and Payment
Invoices are payable within 14 days of the invoice date.

3. Term and Renewal
This Agreement shall automatically renew for successive one-year terms unless terminated with 30 days notice.

4. Indemnity
The Customer shall indemnify the Supplier against all claims arising from use of the platform.

5. Changes
The Supplier may amend these terms at any time by posting a notice.

6. Governing Law
This Agreement is governed by the laws of Germany.`;

let vault: DocVault;
let research: ResearchService;
let escalation: EscalationService;
let directory: InMemoryAttorneyDirectory;

beforeEach(async () => {
  let n = 0;
  vault = new DocVault({ now: () => NOW });
  research = new ResearchService({ sources: new InMemorySourceLibrary(SOURCES), now: () => NOW });
  directory = new InMemoryAttorneyDirectory([
    { id: "att-anna", name: "Anna Becker", countries: ["Germany"], legal_areas: ["employment", "contracts"], rating: 4.8, rating_count: 45, availability: { status: "available", open_tickets: 2, max_open_tickets: 10 }, sla_history: { tickets_completed: 60, on_time_rate: 0.95, avg_first_response_hours: 4 } },
    { id: "att-dan", name: "Dan Price", countries: ["UK"], legal_areas: ["employment", "litigation_regulatory"], rating: 4.5, rating_count: 20, availability: { status: "available", open_tickets: 1, max_open_tickets: 8 }, sla_history: { tickets_completed: 30, on_time_rate: 0.9, avg_first_response_hours: 6 } },
  ]);
  escalation = new EscalationService({
    attorneys: directory,
    fees: parseFeeSchedule(FEES),
    postResolutionHooks: [docVaultAdviceRecorder(vault)],
    now: () => NOW,
    generateId: () => `id-${++n}`,
  });
  await vault.addAdvice({
    title: "Notice periods for long-serving staff",
    entity: "Acme GmbH",
    country: "Germany",
    source_type: "in_house_counsel",
    advice: "Extended employer notice applies after two years of service.",
    summary: "Check extended notice for long service.",
    key_terms: ["notice period", "employee"],
  });
  await vault.addDocument({
    title: "CloudCo master agreement 2024",
    entity: "Acme GmbH",
    country: "Germany",
    counterparty: "CloudCo Ltd",
    doc_type: "contract",
    summary: "Existing hosting agreement.",
    expiry_date: "2027-01-31",
  });
});

const statuses = (r: PipelineResult) => Object.fromEntries(r.steps.map((s) => [s.step, s.status]));
const NOTICE_QUESTION = "What is the statutory notice period for an employee who resigns?";

describe("pipeline wiring", () => {
  it("runs with no services: triage and answer only", async () => {
    const result = await new LegalPipeline().run({ request: { question: NOTICE_QUESTION, employee_country: "Germany" } });
    expect(statuses(result)).toEqual({
      triage: "ok",
      vault_context: "skipped",
      research: "skipped",
      contract_review: "skipped",
      answer: "ok",
      record_answer: "skipped",
      escalation_quote: "skipped",
    });
    expect(result.answer.status).toBe("answered");
    expect(result.answer.next_actions).toContain("close_matter");
    expect(result.escalation).toMatchObject({ offered: false, quote: null, reasons: [] });
  });

  it("feeds vault context and research into the answer writer and records the answer", async () => {
    let seen: AnswerContext | undefined;
    const pipeline = new LegalPipeline({
      vault,
      research,
      recordAnswers: true,
      answerGenerator: (ctx) => {
        seen = ctx;
        return { generate: async () => "Under § 622 BGB the basic notice is four weeks to the 15th or month end." };
      },
    });
    const result = await pipeline.run({ request: { question: NOTICE_QUESTION, employee_country: "Germany" }, entity: "Acme GmbH" });

    expect(statuses(result)).toMatchObject({ vault_context: "ok", research: "ok", answer: "ok", record_answer: "ok", escalation_quote: "skipped" });
    expect(result.vault_context!.advice.map((a) => a.title)).toEqual(["Notice periods for long-serving staff"]);
    expect(result.research_memo!.citations.map((c) => c.citation)).toEqual(["§ 622 BGB"]);
    expect(seen!.triage).toBe(result.triage);
    expect(seen!.context_text).toContain("Internal context (documents and past advice; not legal authority):");
    expect(seen!.context_text).toContain("Notice periods for long-serving staff");
    expect(seen!.context_text).toContain("[1] § 622 BGB (Germany, verified 2026-10-01)");
    expect(result.answer.answer).toBe("Under § 622 BGB the basic notice is four weeks to the 15th or month end.");

    const recorded = await vault.get(result.recorded_advice_id!);
    expect(recorded).toMatchObject({ kind: "advice", source_type: "ai_answer", entity: "Acme GmbH", country: "Germany" });
  });

  it("asks for missing information and skips jurisdiction-dependent steps", async () => {
    const result = await new LegalPipeline({ vault, research, escalation }).run({
      request: { question: "Can we change an employee's working hours without their consent?" },
    });
    expect(result.answer.status).toBe("needs_info");
    expect(result.answer.missing_info_questions.length).toBeGreaterThan(0);
    expect(result.steps.find((s) => s.step === "research")).toEqual({ step: "research", status: "skipped", detail: "No jurisdiction to research." });
    expect(result.escalation.offered).toBe(false);
  });
});

describe("escalation end to end", () => {
  it("quotes a high-risk notice, opens a ticket on acceptance, and records the attorney opinion in the vault", async () => {
    const pipeline = new LegalPipeline({ vault, research, escalation });
    const result = await pipeline.run({
      request: {
        question: "We received a court notice from a former employee's lawyer about unfair dismissal and notice pay.",
        employee_country: "UK",
        document_type: "court_notice",
      },
      entity: "Acme Ltd",
    });

    expect(result.triage.high_risk_flag).toBe(true);
    expect(result.answer).toMatchObject({ status: "escalated", recommended_action: "open_matter" });
    expect(result.escalation).toMatchObject({
      offered: true,
      reasons: ["The answer recommends opening a matter."],
      matter_type: "notice_response",
      quote: { country: "United Kingdom", currency: "GBP", total_minor: 96_000, sla_hours: 72 },
    });
    expect(result.escalation.sources).toEqual([
      expect.objectContaining({ kind: "research", citation: "Employment Tribunals Act 1996", ref_id: "uk.eta.1996", date: "2026-09-15" }),
    ]);
    // A quote is not a ticket: nothing opens until the client accepts.
    expect(await escalation.list()).toEqual([]);

    const { ticket, assignment } = await pipeline.acceptQuote(result, { id: "client-7", name: "Sam Lee" });
    expect(assignment).toMatchObject({ assigned: true });
    expect(ticket).toMatchObject({
      status: "open",
      attorney_id: "att-dan",
      client: { id: "client-7", entity: "Acme Ltd" },
      matter_type: "notice_response",
      ai_context: { status: "escalated", high_risk_flag: true },
      sources: [{ kind: "research", citation: "Employment Tribunals Act 1996" }],
    });

    const dan = { role: "attorney" as const, id: "att-dan" };
    await escalation.start(ticket.id, dan);
    const resolved = await escalation.resolve(ticket.id, dan, {
      summary: "Defend the claim; notice pay appears to have been paid correctly.",
      advice: "File a response within the tribunal deadline and preserve the termination correspondence.",
    });
    expect(resolved.post_resolution[0]).toMatchObject({ hook: "doc_vault", ok: true });
    const [opinion] = await vault.advice({ source_type: "external_counsel" });
    expect(opinion).toMatchObject({ entity: "Acme Ltd", country: "United Kingdom", advised_by: "Dan Price" });

    await expect(pipeline.acceptQuote(result, { id: "client-7", name: "Sam Lee" })).rejects.toMatchObject({ code: "quote_used" });
  });

  it("reviews a risky contract with vault context and offers a contract-review quote", async () => {
    const result = await new LegalPipeline({ vault, research, escalation }).run({
      request: { question: "Is this cloud software agreement with CloudCo acceptable to sign?", jurisdiction: "Germany", document_type: "contract" },
      entity: "Acme GmbH",
      contract: { text: RISKY_CONTRACT, contract_type: "vendor", counterparty: "CloudCo Ltd", title: "CloudCo SaaS agreement" },
      escalation: { page_count: 12 },
    });
    expect(statuses(result).contract_review).toBe("ok");
    expect(result.contract_review!.risk_summary).toMatchObject({ overall: "high", recommendation: "escalate_to_counsel" });
    expect(result.contract_review!.context!.related_documents.map((d) => d.title)).toEqual(["CloudCo master agreement 2024"]);
    expect(result.escalation.reasons).toContain("The contract review recommends counsel.");
    expect(result.escalation).toMatchObject({ offered: true, matter_type: "contract_review", title: "CloudCo SaaS agreement" });
    expect(result.escalation.quote!.line_items).toEqual([
      { label: "contract review (fixed fee)", amount_minor: 60_000 },
      { label: "2 pages over the 10 included", amount_minor: 5_000 },
    ]);
  });

  it("falls back to escalation when the answer writer is unavailable", async () => {
    const failing: AnswerGenerator = { generate: vi.fn(async () => { throw new AnswerUnavailableError("model overloaded"); }) };
    const result = await new LegalPipeline({ escalation, answerGenerator: failing }).run({ request: { question: NOTICE_QUESTION, employee_country: "Germany" } });
    expect(result.answer).toMatchObject({ status: "escalated", recommended_action: "open_matter", fallback_reason: "model overloaded" });
    expect(result.escalation).toMatchObject({ offered: true, reasons: ["Answer unavailable: model overloaded"], matter_type: "question_review", quote: { total_minor: 35_700 } });
  });
});

describe("attorney recommendation", () => {
  it("recommends attorneys for the escalated matter only, and opens the ticket with the client's choice", async () => {
    const pipeline = new LegalPipeline({ escalation });
    const selfServe = await pipeline.run({ request: { question: NOTICE_QUESTION, employee_country: "Germany" } });
    expect(selfServe.escalation.recommended_attorneys).toEqual([]);
    expect(statuses(selfServe)).not.toHaveProperty("attorney_recommendation");

    const failing: AnswerGenerator = { generate: vi.fn(async () => { throw new AnswerUnavailableError("model overloaded"); }) };
    const result = await new LegalPipeline({ escalation, answerGenerator: failing }).run({ request: { question: NOTICE_QUESTION, employee_country: "Germany" } });
    expect(result.escalation.legal_area).toBe("employment");
    expect(result.escalation.recommended_attorneys.map((m) => m.attorney.id)).toEqual(["att-anna"]);
    expect(statuses(result).attorney_recommendation).toBe("ok");

    const { ticket, assignment } = await pipeline.acceptQuote(result, { id: "client-1", name: "Priya Shah" }, { attorney_id: "att-anna" });
    expect(ticket).toMatchObject({ status: "open", attorney_id: "att-anna" });
    expect(assignment).toMatchObject({ assigned: true });
  });
});

describe("failure isolation", () => {
  it("records failed optional steps and carries on", async () => {
    const broken: SourceProvider = { findSources: async () => { throw new Error("research index offline"); } };
    const offline = async () => { throw new Error("vault offline"); };
    const brokenVault = { documents: offline, advice: offline, upcomingDeadlines: offline } as unknown as DocVault;
    const result = await new LegalPipeline({
      vault: brokenVault,
      research: new ResearchService({ sources: broken, now: () => NOW }),
    }).run({ request: { question: NOTICE_QUESTION, employee_country: "Germany" } });
    expect(result.steps.filter((s) => s.status === "failed")).toEqual([
      { step: "vault_context", status: "failed", detail: "vault offline" },
      { step: "research", status: "failed", detail: "research index offline" },
    ]);
    expect(result.answer.status).toBe("answered");
  });

  it("skips the quote when there is no fixed fee", async () => {
    const result = await new LegalPipeline({ escalation }).run({
      request: { question: "A regulator sent us a notice about our payroll records.", jurisdiction: "France", document_type: "regulator_notice" },
    });
    expect(result.escalation.offered).toBe(true);
    expect(result.steps.find((s) => s.step === "escalation_quote")).toMatchObject({ status: "skipped", detail: expect.stringMatching(/needs a custom quote/) });
  });

  it("validates pipeline input with field paths", async () => {
    const error = await new LegalPipeline()
      .run({ request: { question: "short" }, contract: { text: "tiny", contract_type: "loan" as never }, extra: true } as never)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PipelineValidationError);
    expect((error as PipelineValidationError).issues.map((i) => i.path).sort()).toEqual(["", "contract.contract_type", "contract.text", "request.question"]);
  });
});

describe("module boundaries", () => {
  it("no module imports the pipeline, so each stays usable on its own", () => {
    const modules = ["triage", "ai_answer", "doc_vault", "draft_review", "research", "attorney_escalation", "cli"]; // web is an app layer, like the pipeline
    for (const dir of modules) {
      for (const file of readdirSync(new URL(`../src/${dir}/`, import.meta.url)).filter((f) => f.endsWith(".ts"))) {
        expect(readFileSync(new URL(`../src/${dir}/${file}`, import.meta.url), "utf8"), `${dir}/${file}`).not.toMatch(/pipeline\//);
      }
    }
  });
});
