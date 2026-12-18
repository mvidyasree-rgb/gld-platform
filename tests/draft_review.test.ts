import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DocVault } from "../src/doc_vault/index.js";
import {
  createChecklistWorkflow,
  DEFAULT_VENDOR_PLAYBOOK,
  defineTemplate,
  defineWorkflow,
  docVaultContextSource,
  draftDocument,
  DraftReviewValidationError,
  normalizeCountry,
  reviewContract,
  runWorkflow,
  splitClauses,
  staticContextSource,
  TemplateRegistry,
  vendorContractReviewWorkflow,
  type ContractReviewInput,
  type PlaybookInput,
  type WorkflowRun,
} from "../src/draft_review/index.js";
import { z } from "zod";

const NOW = new Date("2026-12-14T09:00:00Z");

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

const CLEAN_CONTRACT = `MASTER SERVICES AGREEMENT

1. Services
The Supplier shall provide support services.

2. Payment
The Customer shall pay each correct invoice within 45 days of receipt.

3. Term and Termination
The Customer may terminate this Agreement for convenience on 30 days' written notice.

4. Limitation of Liability
Each party's total liability shall not exceed the fees paid in the previous 12 months.

5. Indemnity
Each party shall indemnify the other against third-party claims caused by its breach.

6. Governing Law
This Agreement is governed by the laws of Germany.`;

const vendorReview = (text: string, extra: Partial<ContractReviewInput> = {}) =>
  reviewContract({ country: "Germany", contract_type: "vendor", text, playbook: DEFAULT_VENDOR_PLAYBOOK, ...extra });

async function validationIssues(fn: () => unknown) {
  let error: unknown;
  try {
    await fn();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(DraftReviewValidationError);
  return (error as DraftReviewValidationError).issues;
}

// ---------------------------------------------------------------------------

describe("clause splitting", () => {
  it("splits on numbered headings and keeps the preamble", () => {
    const clauses = splitClauses(RISKY_CONTRACT);
    expect(clauses.map((c) => [c.number, c.heading])).toEqual([
      [null, null],
      ["1", "Services"],
      ["2", "Fees and Payment"],
      ["3", "Term and Renewal"],
      ["4", "Indemnity"],
      ["5", "Changes"],
      ["6", "Governing Law"],
    ]);
    expect(clauses[2]!.text).toContain("payable within 14 days");
  });

  it("handles 'Section N', dotted sub-clauses and inline clause text", () => {
    const clauses = splitClauses("Section 1: Definitions\nTerms used here.\n1.1 Each party shall keep records.\nSection 2 Fees");
    expect(clauses.map((c) => [c.number, c.heading])).toEqual([
      ["1", "Definitions"],
      ["1.1", null],
      ["2", "Fees"],
    ]);
  });

  it("falls back to paragraphs when nothing is numbered", () => {
    const clauses = splitClauses("First paragraph here.\n\nSecond paragraph here.");
    expect(clauses.map((c) => [c.id, c.number, c.text])).toEqual([
      ["c1", null, "First paragraph here."],
      ["c2", null, "Second paragraph here."],
    ]);
  });
});

describe("contract review", () => {
  it("flags risky clauses against the playbook and local law", () => {
    const result = vendorReview(RISKY_CONTRACT);
    expect(result.findings.map((f) => [f.rule_id, f.severity, f.clause_number, f.source])).toEqual([
      ["vendor.liability_cap_required", "high", null, "playbook"],
      ["vendor.one_sided_indemnity", "high", "4", "playbook"],
      ["vendor.auto_renewal", "medium", "3", "playbook"],
      ["vendor.payment_terms", "medium", "2", "playbook"],
      ["vendor.unilateral_changes", "high", "5", "playbook"],
      ["vendor.termination_for_convenience", "medium", null, "playbook"],
      ["local.gdpr_processor_terms", "high", null, "local_law"],
    ]);
    expect(result.findings.find((f) => f.rule_id === "vendor.payment_terms")!.issue).toBe(
      "Clause 2 sets 14 days; the playbook requires at least 30 days.",
    );
    expect(result.findings.find((f) => f.rule_id === "local.gdpr_processor_terms")!.issue).toMatch(/Clause 1 refers to "personal data"/);
  });

  it("lists risky clauses, worst first, with their finding ids", () => {
    const result = vendorReview(RISKY_CONTRACT);
    expect(result.risky_clauses.map((c) => [c.number, c.severity, c.finding_ids])).toEqual([
      ["4", "high", ["F2"]],
      ["5", "high", ["F5"]],
      ["2", "medium", ["F4"]],
      ["3", "medium", ["F3"]],
    ]);
  });

  it("suggests redlines: replace for bad clauses, insert for missing ones", () => {
    const { suggested_redlines: redlines } = vendorReview(RISKY_CONTRACT);
    expect(redlines).toHaveLength(7);
    const indemnity = redlines.find((r) => r.finding_id === "F2")!;
    expect(indemnity).toMatchObject({ action: "replace", clause_number: "4" });
    expect(indemnity.original_text).toContain("The Customer shall indemnify");
    expect(indemnity.proposed_text).toMatch(/^Each party shall indemnify/);
    const cap = redlines.find((r) => r.finding_id === "F1")!;
    expect(cap).toMatchObject({ action: "insert", clause_id: null, original_text: null });
    expect(cap.proposed_text).toMatch(/^Limitation of Liability/);
  });

  it("summarises risk and recommends escalation for many high-severity issues", () => {
    const { risk_summary } = vendorReview(RISKY_CONTRACT);
    expect(risk_summary).toMatchObject({
      overall: "high",
      score: 100,
      counts: { low: 0, medium: 3, high: 4, critical: 0 },
      recommendation: "escalate_to_counsel",
    });
    expect(risk_summary.top_issues[0]).toBe("HIGH: Limitation of liability missing (missing)");
    expect(risk_summary.text).toBe("7 issues found (4 high, 3 medium). Escalate to legal counsel before negotiating or signing.");
  });

  it("passes a clean contract", () => {
    const result = vendorReview(CLEAN_CONTRACT);
    expect(result.findings).toEqual([]);
    expect(result.risk_summary).toMatchObject({ overall: "none", score: 0, recommendation: "no_issues_detected" });
    expect(result.risk_summary.text).toMatch(/not a full review/);
    expect(result.risk_summary.text).not.toMatch(/proceed to signature/);
    expect(result.clauses_reviewed).toBe(7);
    expect(result.disclaimer).toMatch(/not legal advice/);
  });

  it("recommends negotiation for medium issues and escalation for any critical one", () => {
    const medium = vendorReview(CLEAN_CONTRACT.replace("45 days", "20 days"));
    expect(medium.risk_summary.recommendation).toBe("negotiate");
    const critical = vendorReview(`${CLEAN_CONTRACT}\n\n7. Liability\nThe Customer shall have unlimited liability for any loss.`);
    expect(critical.risk_summary).toMatchObject({ overall: "critical", recommendation: "escalate_to_counsel" });
  });

  it("supports max limits and reports one finding per clause", () => {
    const playbook: PlaybookInput = {
      id: "p",
      name: "Notice playbook",
      rules: [
        {
          id: "notice.max",
          title: "Notice period too long",
          category: "termination",
          severity: "low",
          check: { kind: "numeric_limit", clause_patterns: ["notice"], value_pattern: "(\\d+)\\s*days", max: 60, unit: "days" },
          guidance: "Keep notice periods at 60 days or less.",
        },
      ],
    };
    const result = reviewContract({
      country: "UK",
      contract_type: "customer",
      playbook,
      use_local_law: false,
      text: "1. Notice\nEither party may give 90 days notice, or 120 days notice for renewals.\n2. Other\nNo notice of 200 days here.",
    });
    expect(result.findings.map((f) => [f.clause_number, f.issue])).toEqual([
      ["1", "Clause 1 sets 90 days; the playbook requires at most 60 days."],
      ["2", "Clause 2 sets 200 days; the playbook requires at most 60 days."],
    ]);
    // Low findings are still raised before signing; "sign" is never a verdict.
    expect(result.risk_summary.recommendation).toBe("negotiate");
    expect(result.country).toBe("United Kingdom");
  });

  it("applies rules only to matching contract types and countries", () => {
    const ndaOnly: PlaybookInput = {
      id: "p",
      name: "p",
      rules: [
        {
          id: "nda.rule",
          title: "NDA only",
          category: "confidentiality",
          severity: "low",
          applies_to: ["nda"],
          check: { kind: "required", patterns: ["never-present"] },
          guidance: "g",
        },
        {
          id: "fr.rule",
          title: "France only",
          category: "other",
          severity: "low",
          countries: ["France"],
          check: { kind: "required", patterns: ["never-present"] },
          guidance: "g",
        },
      ],
    };
    const result = vendorReview(CLEAN_CONTRACT, { playbook: ndaOnly });
    expect(result.rules_applied).not.toContain("nda.rule");
    expect(result.rules_applied).not.toContain("fr.rule");
    expect(result.findings).toEqual([]);
  });

  describe("local law context", () => {
    const EMPLOYMENT = (clause: string) => `1. Role\nThe Employee is employed as engineer.\n\n2. Restrictive Covenants\n${clause}`;
    const review = (country: string, clause: string, extra: Partial<ContractReviewInput> = {}) =>
      reviewContract({ country, contract_type: "employment", text: EMPLOYMENT(clause), playbook: { id: "empty", name: "empty", rules: [] }, ...extra });

    it("flags an uncompensated post-employment non-compete in Germany and France", () => {
      const clause = "For 12 months after termination the Employee shall not compete with the Employer.";
      for (const country of ["Germany", "de", "France"]) {
        const result = review(country, clause);
        expect(result.findings.map((f) => [f.rule_id, f.clause_number, f.source])).toEqual([
          ["local.non_compete_compensation", "2", "local_law"],
        ]);
        expect(result.suggested_redlines[0]!.proposed_text).toMatch(/at least 50%/);
      }
    });

    it("does not flag it when compensation is provided, in other countries, or with local law off", () => {
      expect(review("Germany", "The Employee shall not compete for 12 months; the Employer pays compensation of 50% of salary.").findings).toEqual([]);
      expect(review("United States", "The Employee shall not compete for 12 months.").findings).toEqual([]);
      expect(review("Germany", "The Employee shall not compete for 12 months.", { use_local_law: false }).findings).toEqual([]);
    });

    it("does not apply GDPR processor terms outside GDPR countries or when a DPA is referenced", () => {
      expect(vendorReview(RISKY_CONTRACT, { country: "United States" }).findings.map((f) => f.rule_id)).not.toContain("local.gdpr_processor_terms");
      const withDpa = `${RISKY_CONTRACT}\n\n7. Data Protection\nThe parties shall comply with the Data Processing Agreement in Schedule 2.`;
      expect(vendorReview(withDpa).findings.map((f) => f.rule_id)).not.toContain("local.gdpr_processor_terms");
    });

    it("accepts caller-supplied local-law rules", () => {
      const result = review("Spain", "Nothing restrictive here at all.", {
        local_law_rules: [
          {
            id: "es.custom",
            title: "Custom Spanish rule",
            category: "other",
            severity: "medium",
            countries: ["Spain"],
            check: { kind: "required", patterns: ["convenio\\s+colectivo"] },
            guidance: "Reference the applicable collective agreement.",
          },
        ],
      });
      expect(result.findings.map((f) => [f.rule_id, f.source, f.severity])).toEqual([["es.custom", "local_law", "medium"]]);
    });
  });

  it("carries optional context through without changing findings", () => {
    const context = { notes: ["Existing NDA with CloudCo on file."] };
    const withContext = vendorReview(RISKY_CONTRACT, { context });
    expect(withContext.context).toEqual({ related_documents: [], past_advice: [], upcoming_deadlines: [], notes: ["Existing NDA with CloudCo on file."] });
    expect(withContext.findings).toEqual(vendorReview(RISKY_CONTRACT).findings);
  });
});

// ---------------------------------------------------------------------------

describe("drafting", () => {
  const NDA_INPUTS = {
    party_a: { name: "Acme Ltd", address: "1 High Street, London" },
    party_b: { name: "Northwind plc" },
    purpose: "evaluating a potential logistics partnership",
    effective_date: "2027-02-01",
  };

  it("drafts a mutual NDA with defaults, formatted dates and remaining placeholders", () => {
    const draft = draftDocument({ doc_type: "nda", country: "uk", inputs: NDA_INPUTS });
    expect(draft).toMatchObject({ template_id: "nda_mutual", doc_type: "nda", country: "United Kingdom", title: "Mutual Non-Disclosure Agreement" });
    expect(draft.sections.map((s) => s.heading)).toEqual([
      "Parties", "Purpose", "Confidential Information", "Obligations", "Exclusions", "Term", "Return of Information", "Governing Law", "Signatures",
    ]);
    expect(draft.text).toContain("This Agreement is made on 1 February 2027 between:");
    expect(draft.text).toContain("(2) Northwind plc, [address]");
    expect(draft.text).toContain("lasts for 24 months");
    expect(draft.text).toContain("governed by the laws of United Kingdom");
    expect(draft.placeholders).toEqual(["[address]", "[city]", "[name]", "[title]"]);
    expect(draft.warnings).toEqual([]);
    expect(draft.disclaimer).toMatch(/Not legal advice/);
  });

  it("warns when governing law differs from the drafting country", () => {
    const draft = draftDocument({ template_id: "nda_mutual", country: "Germany", inputs: { ...NDA_INPUTS, governing_law: "UK", courts: "London" } });
    expect(draft.warnings).toEqual(["Governing law (United Kingdom) differs from the drafting country (Germany)."]);
    expect(draft.placeholders).not.toContain("[city]");
  });

  const DE_EMPLOYMENT = {
    employer: { name: "Acme GmbH", address: "Hauptstraße 1, Berlin" },
    employee: { name: "Jana Schmidt" },
    job_title: "Software Engineer",
    start_date: "2027-01-01",
    place_of_work: "Berlin",
    salary: { amount: 65000, period: "annual" },
    hours_per_week: 40,
    vacation_days: 28,
  };

  it("picks the country-specific employment template", () => {
    const de = draftDocument({ doc_type: "employment_agreement", country: "Deutschland", inputs: DE_EMPLOYMENT });
    expect(de.template_id).toBe("employment_agreement_de");
    expect(de.text).toContain("€65,000.00 gross per year");
    expect(de.text).toContain("The first 6 months are a probationary period");
    expect(de.text).toContain("§ 622 BGB");
    expect(de.warnings.join(" ")).toMatch(/Nachweisgesetz/);

    const { vacation_days: _deOnly, ...shared } = DE_EMPLOYMENT;
    const uk = draftDocument({
      doc_type: "employment_agreement",
      country: "GB",
      inputs: { ...shared, employer: { name: "Acme Ltd", address: "London" }, salary: { amount: 52000, period: "annual" }, holiday_days: 28 },
    });
    expect(uk.template_id).toBe("employment_agreement_uk");
    expect(uk.text).toContain("£52,000.00 per year");
    expect(uk.text).toContain("4 weeks' written notice");
  });

  it("drafts notice replies for each position", () => {
    const base = {
      our_party: { name: "Acme Ltd" },
      sender: { name: "Northwind plc", address: "2 Dock Road, Leeds" },
      notice_reference: "NW-2026-17",
      notice_date: "2026-12-01",
      contact_name: "Legal Team",
    };
    const dispute = draftDocument({ doc_type: "notice_reply", country: "UK", inputs: { ...base, position: "dispute", points: ["The goods were delivered on time.", "No invoice is overdue."] } });
    expect(dispute.title).toBe("Response to notice NW-2026-17");
    expect(dispute.sections.map((s) => s.heading)).toContain("Our position");
    expect(dispute.text).toContain("1. The goods were delivered on time.");
    expect(dispute.text).toContain("We do not accept the matters set out in it");
    expect(dispute.warnings[0]).toMatch(/court, regulator or a lawyer/);

    const extension = draftDocument({ doc_type: "notice_reply", country: "UK", inputs: { ...base, position: "request_extension", extension_days: 14 } });
    expect(extension.text).toContain("an extension of 14 days");
  });

  it("adds vault context as notes", () => {
    const draft = draftDocument({
      doc_type: "nda",
      country: "UK",
      inputs: NDA_INPUTS,
      context: {
        related_documents: [{ id: "d1", title: "Old NDA", doc_type: "nda", expiry_date: "2026-12-20" }],
        upcoming_deadlines: [{ label: "Expiry", date: "2026-12-20", title: "Old NDA", days_until: 6 }],
      },
    });
    expect(draft.context_notes).toEqual(["Related nda on file: Old NDA (expires 2026-12-20)", "Deadline 2026-12-20: Expiry (Old NDA)"]);
  });

  it("lets callers register their own templates", () => {
    const registry = new TemplateRegistry();
    registry.register(
      defineTemplate({
        id: "nda_fr",
        name: "NDA (France)",
        doc_type: "nda",
        countries: ["France"],
        description: "French-law NDA",
        inputs: z.object({ party: z.string() }).strict(),
        render: (i) => ({ title: "Accord de confidentialité", sections: [{ heading: "Parties", body: i.party }] }),
      }),
    );
    expect(draftDocument({ doc_type: "nda", country: "FR", inputs: { party: "Acme SAS" } }, registry).template_id).toBe("nda_fr");
    expect(draftDocument({ doc_type: "nda", country: "Spain", inputs: NDA_INPUTS }, registry).template_id).toBe("nda_mutual");
    expect(registry.list({ country: "France" }).map((t) => t.id)).toEqual(["nda_mutual", "notice_reply", "nda_fr"]);
    expect(() => registry.register(registry.get("nda_fr")!)).toThrow(/already registered/);
  });

  describe("drafting validation errors", () => {
    it("rejects template inputs with paths under inputs", async () => {
      expect(await validationIssues(() => draftDocument({ doc_type: "employment_agreement", country: "Germany", inputs: { ...DE_EMPLOYMENT, probation_months: 7, vacation_days: 18 } }))).toEqual([
        { path: "inputs.vacation_days", message: "the statutory minimum is 20 working days on a five-day week" },
        { path: "inputs.probation_months", message: "probation with shortened notice may last at most 6 months (§ 622(3) BGB)" },
      ]);
      const missing = await validationIssues(() => draftDocument({ doc_type: "nda", country: "UK", inputs: {} }));
      expect(missing.map((i) => i.path).sort()).toEqual(["inputs.effective_date", "inputs.party_a", "inputs.party_b", "inputs.purpose"]);
    });

    it("enforces cross-field rules in notice replies", async () => {
      const base = { our_party: { name: "A" }, sender: { name: "B" }, notice_reference: "R1", notice_date: "2026-12-01", contact_name: "C" };
      expect(await validationIssues(() => draftDocument({ doc_type: "notice_reply", country: "UK", inputs: { ...base, position: "request_extension" } }))).toEqual([
        { path: "inputs.extension_days", message: "extension_days is required when position is request_extension" },
      ]);
      expect((await validationIssues(() => draftDocument({ doc_type: "notice_reply", country: "UK", inputs: { ...base, position: "dispute" } })))[0]!.path).toBe("inputs.points");
    });

    it("rejects unknown templates, unsupported countries and incomplete requests", async () => {
      expect(await validationIssues(() => draftDocument({ template_id: "lease_es", country: "Spain", inputs: {} }))).toEqual([{ path: "template_id", message: 'unknown template "lease_es"' }]);
      expect(await validationIssues(() => draftDocument({ template_id: "employment_agreement_de", country: "France", inputs: DE_EMPLOYMENT }))).toEqual([
        { path: "country", message: 'template "employment_agreement_de" supports Germany, not France' },
      ]);
      expect(await validationIssues(() => draftDocument({ doc_type: "employment_agreement", country: "France", inputs: {} }))).toEqual([
        { path: "country", message: "no employment_agreement template for France" },
      ]);
      expect((await validationIssues(() => draftDocument({ country: "UK", inputs: {} })))[0]!.path).toBe("template_id");
      expect((await validationIssues(() => draftDocument({ template_id: "nda_mutual", doc_type: "notice_reply", country: "UK", inputs: NDA_INPUTS })))[0]!.path).toBe("doc_type");
    });
  });
});

// ---------------------------------------------------------------------------

describe("workflows", () => {
  const clock = () => NOW;
  const VENDOR_INPUT = {
    contract_title: "CloudCo platform agreement",
    counterparty: "CloudCo Ltd",
    entity: "Acme GmbH",
    country: "Germany",
    contract_text: RISKY_CONTRACT,
    contract_value: { amount: 40_000, currency: "EUR" },
  };
  const statuses = (run: WorkflowRun) => run.steps.map((s) => [s.id, s.status]);

  it("runs the vendor review steps in order and routes a risky contract to senior counsel", async () => {
    const run = await runWorkflow(vendorContractReviewWorkflow, VENDOR_INPUT, { now: clock });
    expect(statuses(run)).toEqual([
      ["intake", "passed"],
      ["vault_context", "skipped"],
      ["contract_review", "needs_attention"],
      ["checklist", "needs_attention"],
      ["approval", "needs_attention"],
    ]);
    expect(run.status).toBe("needs_attention");
    expect(run.summary).toBe("Vendor contract review needs attention; route: senior_counsel.");
    expect(run.steps[4]!.data).toEqual({ route: "senior_counsel", reasons: ["Review recommends escalation to counsel."] });
    expect(run.started_at).toBe(NOW.toISOString());

    const items = (run.steps[3]!.data as { items: Array<{ id: string; done: boolean }> }).items;
    expect(items.filter((i) => !i.done).map((i) => i.id)).toEqual([
      "liability_cap", "indemnity", "termination", "renewal_and_changes", "payment", "data_protection",
    ]);
    expect(items.find((i) => i.id === "governing_law")!.done).toBe(true);
  });

  it("completes a clean, low-value contract with standard approval", async () => {
    const run = await runWorkflow(vendorContractReviewWorkflow, { ...VENDOR_INPUT, contract_text: CLEAN_CONTRACT }, { now: clock });
    expect(run.status).toBe("completed");
    expect(statuses(run).filter(([, s]) => s !== "passed")).toEqual([["vault_context", "skipped"]]);
    expect(run.steps[4]!.summary).toBe("Route: Standard business approval. Clean review and value within threshold.");
  });

  it("routes high-value or unvalued clean contracts to legal review", async () => {
    const big = await runWorkflow(vendorContractReviewWorkflow, { ...VENDOR_INPUT, contract_text: CLEAN_CONTRACT, contract_value: { amount: 250_000, currency: "EUR" } });
    expect(big.steps[4]!.data).toMatchObject({ route: "legal_review" });
    expect(big.steps[4]!.summary).toContain("exceeds the 100000 threshold");

    const { contract_value: _omit, ...noValue } = VENDOR_INPUT;
    const unvalued = await runWorkflow(vendorContractReviewWorkflow, { ...noValue, contract_text: CLEAN_CONTRACT });
    expect(unvalued.steps[0]!.status).toBe("needs_attention");
    expect(unvalued.steps[4]!.data).toMatchObject({ route: "legal_review", reasons: ["Contract value unknown."] });
  });

  describe("doc_vault plug-in", () => {
    async function seededVault() {
      const vault = new DocVault({ now: clock });
      await vault.addDocument({
        title: "CloudCo mutual NDA",
        entity: "Acme GmbH",
        country: "Germany",
        counterparty: "CloudCo Ltd",
        doc_type: "nda",
        expiry_date: "2026-12-20",
        summary: "NDA covering platform evaluation.",
      });
      await vault.addAdvice({
        title: "CloudCo hosting location",
        entity: "Acme GmbH",
        country: "Germany",
        counterparty: "CloudCo Ltd",
        source_type: "in_house_counsel",
        advice: "Require EU hosting for employee data.",
      });
      await vault.addDocument({ title: "Unrelated lease", entity: "Acme GmbH", country: "Germany", doc_type: "other" });
      return vault;
    }

    it("loads related documents, advice and deadlines for the counterparty", async () => {
      const source = docVaultContextSource(await seededVault());
      const run = await runWorkflow(vendorContractReviewWorkflow, VENDOR_INPUT, { contextSource: source, now: clock });

      expect(run.context_error).toBeNull();
      expect(run.context!.related_documents.map((d) => d.title)).toEqual(["CloudCo mutual NDA"]);
      expect(run.context!.past_advice.map((a) => a.title)).toEqual(["CloudCo hosting location"]);
      expect(run.context!.notes).toEqual(['Existing nda with CloudCo Ltd on file: "CloudCo mutual NDA", expires 2026-12-20.']);

      const vaultStep = run.steps[1]!;
      expect(vaultStep.status).toBe("needs_attention");
      expect(vaultStep.summary).toBe(
        "Found 1 related document(s), 1 past advice note(s), 1 upcoming deadline(s). Due within 14 days: Expiry (2026-12-20).",
      );
      // The review receives the same context.
      expect((run.steps[2]!.data as { context: unknown }).context).toEqual(run.context);
    });

    it("passes the vault step when no deadline is close", async () => {
      const run = await runWorkflow(
        vendorContractReviewWorkflow,
        { ...VENDOR_INPUT, contract_text: CLEAN_CONTRACT, deadline_alert_days: 3 },
        { contextSource: docVaultContextSource(await seededVault()), now: clock },
      );
      expect(run.steps[1]!.status).toBe("passed");
      expect(run.status).toBe("completed");
    });

    it("records a context error and carries on without context", async () => {
      const failing = { getReviewContext: vi.fn(async () => { throw new Error("vault offline"); }) };
      const run = await runWorkflow(vendorContractReviewWorkflow, VENDOR_INPUT, { contextSource: failing });
      expect(run.context).toBeNull();
      expect(run.context_error).toBe("vault offline");
      expect(run.steps[1]!.status).toBe("skipped");
      expect(failing.getReviewContext).toHaveBeenCalledWith(expect.objectContaining({ counterparty: "CloudCo Ltd", country: "Germany" }));
    });
  });

  describe("runner", () => {
    const input_schema = z.object({ n: z.number() });

    it("isolates step errors, skips later steps and calls hooks in order", async () => {
      const events: string[] = [];
      const wf = defineWorkflow({
        id: "t",
        name: "Test",
        description: "",
        input_schema,
        steps: [
          { id: "a", title: "A", run: ({ input }) => ({ status: "passed", summary: `n=${input.n}`, data: input.n * 2 }) },
          { id: "b", title: "B", run: () => { throw new Error("boom"); } },
          { id: "c", title: "C", run: () => ({ status: "passed", summary: "never" }) },
        ],
      });
      const run = await runWorkflow(wf, { n: 2 }, {
        hooks: { onStepStart: (s) => void events.push(`start:${s.id}`), onStepComplete: (r) => void events.push(`done:${r.id}:${r.status}`) },
      });
      expect(statuses(run)).toEqual([["a", "passed"], ["b", "failed"], ["c", "skipped"]]);
      expect(run.steps[1]!.error).toBe("boom");
      expect(run.status).toBe("failed");
      expect(events).toEqual(["start:a", "done:a:passed", "start:b", "done:b:failed"]);
    });

    it("continues after a failure when stopOnFailure is false, and steps see earlier results", async () => {
      const wf = defineWorkflow({
        id: "t",
        name: "Test",
        description: "",
        input_schema,
        steps: [
          { id: "a", title: "A", run: () => ({ status: "passed", summary: "", data: 21 }) },
          { id: "b", title: "B", run: () => { throw new Error("boom"); } },
          { id: "c", title: "C", run: ({ results }) => ({ status: "passed", summary: `got ${(results["a"]!.data as number) * 2}` }) },
        ],
      });
      const run = await runWorkflow(wf, { n: 1 }, { stopOnFailure: false });
      expect(run.steps[2]).toMatchObject({ status: "passed", summary: "got 42" });
      expect(run.summary).toBe("Test: failed (2/3 steps passed).");
    });

    it("rejects duplicate step ids", () => {
      const step = { id: "x", title: "X", run: () => ({ status: "passed" as const, summary: "" }) };
      expect(() => defineWorkflow({ id: "d", name: "d", description: "", input_schema, steps: [step, step] })).toThrow(/duplicate step id "x"/);
    });

    it("builds checklist workflows from simple item checks, with context", async () => {
      const wf = createChecklistWorkflow({
        id: "signing",
        name: "Signing checklist",
        description: "",
        input_schema: z.object({ signatory: z.string().optional(), approved: z.boolean() }),
        contextQuery: () => ({ country: "Germany" }),
        items: [
          { id: "signatory", title: "Signatory named", check: (i) => !!i.signatory || "Name an authorised signatory." },
          { id: "approved", title: "Budget approved", check: (i) => i.approved },
          { id: "no_conflicts", title: "No conflicting agreements", check: (_i, ctx) => (ctx?.notes.length ? ctx.notes[0]! : true) },
        ],
      });
      const run = await runWorkflow(wf, { approved: true }, { contextSource: staticContextSource({ notes: ["Exclusive deal with Rival AG until 2027."] }) });
      expect(run.steps.map((s) => [s.id, s.status, s.summary])).toEqual([
        ["signatory", "needs_attention", "Name an authorised signatory."],
        ["approved", "passed", "Done."],
        ["no_conflicts", "needs_attention", "Exclusive deal with Rival AG until 2027."],
      ]);
      expect(run.status).toBe("needs_attention");
    });
  });
});

// ---------------------------------------------------------------------------

describe("validation errors", () => {
  const rule = (check: unknown, extra: Record<string, unknown> = {}) => ({
    id: "r1",
    title: "Rule",
    category: "other",
    severity: "low",
    guidance: "g",
    check,
    ...extra,
  });
  const reviewWith = (rules: unknown[], extra: Record<string, unknown> = {}) =>
    reviewContract({ country: "UK", contract_type: "vendor", text: CLEAN_CONTRACT, playbook: { id: "p", name: "p", rules }, ...extra } as ContractReviewInput);

  it("rejects invalid regex patterns with the exact path", async () => {
    expect(await validationIssues(() => reviewWith([rule({ kind: "prohibited", patterns: ["(unclosed"] })]))).toEqual([
      { path: "playbook.rules.0.check.patterns.0", message: "must be a valid regular expression" },
    ]);
  });

  it("checks numeric_limit rules for bounds and a capture group", async () => {
    expect(await validationIssues(() => reviewWith([rule({ kind: "numeric_limit", clause_patterns: ["x"], value_pattern: "(\\d+)" })]))).toEqual([
      { path: "playbook.rules.0.check.min", message: "set min, max or both" },
    ]);
    expect((await validationIssues(() => reviewWith([rule({ kind: "numeric_limit", clause_patterns: ["x"], value_pattern: "\\d+", max: 1 })])))[0]).toEqual({
      path: "playbook.rules.0.check.value_pattern",
      message: "must contain a capture group for the number",
    });
    expect((await validationIssues(() => reviewWith([rule({ kind: "numeric_limit", clause_patterns: ["x"], value_pattern: "(\\d+)", min: 5, max: 1 })])))[0]!.path).toBe(
      "playbook.rules.0.check.max",
    );
  });

  it("rejects duplicate rule ids, unknown check kinds and incomplete redlines", async () => {
    const dup = rule({ kind: "required", patterns: ["x"] });
    expect(await validationIssues(() => reviewWith([dup, dup]))).toEqual([{ path: "playbook.rules.1.id", message: 'duplicate rule id "r1"' }]);
    expect((await validationIssues(() => reviewWith([rule({ kind: "maybe", patterns: ["x"] })])))[0]!.path).toBe("playbook.rules.0.check.kind");
    expect(await validationIssues(() => reviewWith([rule({ kind: "required", patterns: ["x"] }, { redline: { action: "replace", rationale: "r" } })]))).toEqual([
      { path: "playbook.rules.0.redline.text", message: "text is required for replace and insert" },
    ]);
  });

  it("rejects bad review input fields", async () => {
    const issues = await validationIssues(() =>
      reviewContract({ country: "", contract_type: "loan" as never, text: "too short", playbook: DEFAULT_VENDOR_PLAYBOOK }),
    );
    expect(issues.map((i) => i.path).sort()).toEqual(["contract_type", "country", "text"]);
    expect(issues.find((i) => i.path === "text")!.message).toBe("contract text must be at least 20 characters");
  });

  it("rejects bad workflow input before any step runs", async () => {
    const issues = await validationIssues(() =>
      runWorkflow(vendorContractReviewWorkflow, { contract_title: "x", counterparty: "", entity: "Acme", country: "DE", contract_text: "short", contract_value: { amount: -1, currency: "euro" } }),
    );
    expect(issues.map((i) => i.path).sort()).toEqual(["contract_text", "contract_value.amount", "contract_value.currency", "counterparty"]);
  });
});

describe("module boundaries", () => {
  it("normalises country aliases", () => {
    expect(["uk", "GB", "England", "united kingdom"].map(normalizeCountry)).toEqual(Array(4).fill("United Kingdom"));
    expect(normalizeCountry("south africa")).toBe("South Africa");
  });

  it("existing modules do not depend on draft_review, and draft_review imports doc_vault only as types", () => {
    for (const file of ["src/triage/triage.ts", "src/ai_answer/ai_answer.ts", "src/schemas.ts", "src/doc_vault/vault.ts", "src/doc_vault/context.ts"]) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).not.toMatch(/draft_review/);
    }
    const ctx = readFileSync(new URL("../src/draft_review/context.ts", import.meta.url), "utf8");
    expect(ctx).toMatch(/^import type \{[^}]+\} from "\.\.\/doc_vault\/index\.js";$/m);
    expect(ctx).not.toMatch(/^import \{[^}]+\} from "\.\.\/doc_vault/m);
  });
});
