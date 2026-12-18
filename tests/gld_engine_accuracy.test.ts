// Regression tests for two legal-accuracy bugs in the engine:
// 1. Contract review said "sign" on a plainly one-sided contract because no rule matched it.
// 2. Facts "from your documents" contradicted the document (notice read as a deadline, "no
//    severance stated" read as severance mentioned, a termination letter treated as a contract).
import { describe, expect, it } from "vitest";
import { DEFAULT_VENDOR_PLAYBOOK, reviewContract } from "../src/draft_review/index.js";
import { createPlatform } from "../src/gld/platform.js";
import { TriageService } from "../src/gld/services/triage.js";
import { extractIntake, findDeadline } from "../src/triage/index.js";

const now = () => new Date("2026-12-14T09:00:00Z");

const ONE_SIDED =
  "EMPLOYMENT AGREEMENT. 1. Non-compete: for five (5) years after termination the Employee shall not work for any business anywhere in the world. " +
  "2. Termination: the Company may terminate immediately without notice or pay for any reason. " +
  "3. Indemnity: the Employee shall indemnify the Company for all losses without limit.";
const ONE_SIDED_ASK = "Please review this employment contract for our new hire in Bengaluru, India before signing.";

const LETTER =
  "TERMINATION LETTER. Dear Ravi, your employment with Acme Technologies India, which began on 1 November 2020, is terminated with effect from 15 December 2026. " +
  "Notice period per your contract: 60 days. No severance or gratuity amount is stated in this letter.";
const LETTER_ASK = "Our employee in Bengaluru, India was dismissed after six years. We need advice on notice pay and severance.";

function platform() {
  const p = createPlatform({ now, claude: null, research: null });
  p.orgs.put({ id: "org-a", name: "Acme Ltd", type: "business", country: "India", entities: ["Acme Ltd"], sample: false, created_at: now().toISOString() });
  const user = p.auth.createUser({ email: "a@a.example", name: "A", role: "customer", org_id: "org-a", org_role: "owner", attorney_id: null, title: null, password: "a long password here" });
  return { p, ctx: { user } };
}

const review = (text: string, contract_type: "employment" | "vendor" | "customer" = "employment", country = "India") =>
  reviewContract({ country, contract_type, text, playbook: DEFAULT_VENDOR_PLAYBOOK });
const baselineIds = (text: string, type?: "employment" | "vendor" | "customer") =>
  review(text, type).findings.filter((f) => f.source === "baseline").map((f) => f.rule_id);

describe("contract review: one-sided clauses and the no-findings verdict", () => {
  it("flags a long, worldwide non-compete, termination without notice or pay and an unlimited employee indemnity", () => {
    const r = review(ONE_SIDED);
    expect(r.findings.map((f) => [f.rule_id, f.severity])).toEqual([
      ["baseline.non_compete_long", "high"],
      ["baseline.non_compete_unlimited_scope", "high"],
      ["baseline.termination_without_notice", "high"],
      ["baseline.uncapped_indemnity", "critical"],
    ]);
    expect(r.findings.map((f) => f.source)).toEqual(["baseline", "baseline", "baseline", "baseline"]);
    expect(r.findings[0]!.excerpt).toMatch(/five \(5\) years after termination/);
    expect(r.findings[3]!.excerpt).toMatch(/indemnify the Company for all losses without limit/);
    expect(r.risk_summary).toMatchObject({ overall: "critical", recommendation: "escalate_to_counsel" });
    expect(r.risk_summary.top_issues).toHaveLength(4);
    // Plain-English guidance, no statute cited.
    for (const f of r.findings) expect(f.guidance).not.toMatch(/\b(?:section|s\.|§|act)\s*\d/i);
  });

  it("detects the patterns generically, not just in the sample wording", () => {
    expect(baselineIds("7. Restrictive covenant\nFor a period of 36 months following the termination of employment, the Employee agrees not to compete with the Company in India.")).toEqual(["baseline.non_compete_long"]);
    expect(baselineIds("4. Non-solicitation and non-compete\nAfter the end of this engagement the Consultant shall not engage in any competing activity worldwide for 12 months.", "customer")).toEqual(["baseline.non_compete_unlimited_scope"]);
    expect(baselineIds("9. Termination\nThe Employer may terminate this agreement at its sole discretion and without notice.")).toEqual(["baseline.termination_without_notice"]);
    expect(baselineIds("12. Indemnity\nThe Customer shall indemnify and hold the Supplier harmless against all claims, regardless of fault.", "vendor")).toContain("baseline.uncapped_indemnity");
  });

  it("leaves ordinary, balanced clauses alone", () => {
    const fair =
      "1. Non-compete\nFor 6 months after termination the Employee shall not work for a direct competitor in Bengaluru.\n" +
      "2. Termination\nEither party may terminate on 60 days' notice. The Company may terminate without notice or pay for gross misconduct.\n" +
      "3. Indemnity\nEach party shall indemnify the other for losses caused by its breach, subject to the limitation of liability.\n" +
      "4. Confidentiality\nThe Employee shall keep confidential information secret for five years after termination.";
    expect(baselineIds(fair)).toEqual([]);
    // Unrelated sentences of an unnumbered contract (one clause) don't combine into a finding.
    expect(baselineIds("Confidentiality lasts five years after termination. During employment the Employee shall not work for any business that competes.")).toEqual([]);
  });

  it("never says sign when nothing matched: it says no issues were detected and asks for an attorney's read", () => {
    const r = review("1. Services\nThe Employee will work as a software engineer.\n2. Salary\nThe salary is paid monthly.");
    expect(r.findings).toEqual([]);
    expect(r.risk_summary.recommendation).toBe("no_issues_detected");
    expect(r.risk_summary.overall).toBe("none");
    expect(r.risk_summary.text).toBe("The automatic checks found no issues they recognise. This is not a full review: have an attorney read the contract before signing.");
    expect(r.risk_summary.text).not.toMatch(/proceed to signature|can be signed|ok to sign/i);
  });

  it("returns the findings in a GLD matter, which is a contract review rather than a hiring request", async () => {
    const { p, ctx } = platform();
    const m = await p.matters.create(ctx, { description: ONE_SIDED_ASK, document: { title: "Employment agreement", filename: "agreement.txt", text: ONE_SIDED } });
    const t = p.matters.get(ctx, m.id).triage!;
    expect(t.matter_type).toBe("contract_review");
    expect(t.document_request?.issue).not.toBe("hiring");
    // A contract's termination clause is not a dismissal: no dismissal questions.
    expect(t.missing_info.map((q) => q.id)).not.toContain("severance");
    await p.matters.analyse(ctx, m.id);
    const c = p.matters.get(ctx, m.id).answer!.contract_review!;
    expect(c.recommendation).toBe("escalate_to_counsel");
    expect(c.overall).toBe("critical");
    expect(c.top_issues.length).toBeGreaterThanOrEqual(4);
    expect(c.summary).not.toMatch(/proceed to signature/);
    p.close();
  });
});

describe("intake facts match the document", () => {
  it("does not read a notice period as a deadline", () => {
    expect(findDeadline("Notice period per your contract: 60 days.")).toBeNull();
    expect(findDeadline("You are entitled to 60 days' notice under clause 9.")).toBeNull();
    expect(findDeadline("Your notice period is 90 days from today.")).toBeNull();
    expect(findDeadline("Please reply within 14 days of this letter.")?.value).toBe("14 days");
    expect(findDeadline("You must pay the outstanding amount in 30 days.")?.value).toBe("30 days");
    expect(findDeadline("Respond by 15 January 2027.")?.value).toBe("15 January 2027");
    expect(findDeadline("The warranty lasts 90 days.")).toBeNull();
  });

  it("reads a termination letter as a letter, not a contract", () => {
    expect(extractIntake({ text: LETTER, filename: "letter.txt" }).document_type).toBe("other");
    // A contract's own termination clause does not make it a letter.
    expect(extractIntake({ text: "EMPLOYMENT AGREEMENT. The Company may terminate your employment on 30 days' notice.", filename: "a.txt" }).document_type).toBe("contract");
  });

  it("extracts the notice period, severance and tenure the letter states, each with its sentence", async () => {
    const { p, ctx } = platform();
    const m = await p.matters.create(ctx, { description: LETTER_ASK, document: { title: "Termination letter", filename: "letter.txt", text: LETTER } });
    expect(p.vault.docs.list({ org_id: "org-a" })[0]!.doc_type).toBe("termination_letter"); // not "contract"
    const t = p.matters.get(ctx, m.id).triage!;
    const fact = (key: string) => t.facts.find((f) => f.key === key);

    expect(t.matter_type).toBe("document_review");
    expect(t.deadlines).toEqual([]);
    expect(fact("deadline")).toBeUndefined();
    expect(t.flags.some((f) => /deadline/i.test(f))).toBe(false);
    expect(fact("document_type")?.value).toBe("Termination letter");
    expect(fact("notice_given")).toMatchObject({ value: "60 days", source: "document", excerpt: "Notice period per your contract: 60 days." });
    expect(fact("severance")).toMatchObject({ value: "Not stated in the document", source: "document", excerpt: "No severance or gratuity amount is stated in this letter." });
    expect(fact("tenure")).toMatchObject({ value: "6 years", source: "document" });
    expect(fact("tenure")?.excerpt).toMatch(/began on 1 November 2020/);
    // Inferred facts carry no quote.
    expect(fact("legal_area")?.excerpt).toBeUndefined();
    // The tenure is known; severance isn't stated, so that is still asked.
    expect(t.missing_info.map((q) => q.id)).not.toContain("tenure");
    expect(t.missing_info.map((q) => q.id)).toContain("severance");

    await p.matters.answer(ctx, m.id, { answers: { severance: "No" } });
    const t2 = p.matters.get(ctx, m.id).triage!;
    expect(t2.facts.find((f) => f.key === "severance")).toMatchObject({ value: "No", source: "answer" });
    await p.matters.analyse(ctx, m.id);
    const a = p.matters.get(ctx, m.id).answer!;
    expect(a.next_steps.join(" ")).not.toMatch(/Diarise the deadline/);
    expect(a.important_facts).toContain("Notice period: 60 days");
    expect(a.contract_review).toBeNull(); // a letter is not run through the contract checks
    p.close();
  });

  it("takes the length of service from the description when the document doesn't give it", () => {
    const t = new TriageService(now).analyse({
      description: LETTER_ASK,
      documents: [{ title: "Letter", text: "Dear Ravi, your employment is terminated with effect from 15 December 2026. You will be paid in lieu of notice." }],
    });
    expect(t.facts.find((f) => f.key === "tenure")).toMatchObject({ value: "6 years", source: "description" });
    expect(t.facts.find((f) => f.key === "tenure")?.excerpt).toBeUndefined();
    expect(t.facts.find((f) => f.key === "notice_given")).toMatchObject({ value: "Paid in lieu of notice", source: "document" });
    expect(t.missing_info.map((q) => q.id)).not.toContain("tenure");
  });

  it("doesn't take notice pay or severance from the customer's question", () => {
    const t = new TriageService(now).analyse({
      description: LETTER_ASK,
      documents: [{ title: "Letter", text: "Dear Ravi, your employment is terminated with effect from 15 December 2026." }],
    });
    expect(t.facts.find((f) => f.key === "notice_given")).toBeUndefined();
    expect(t.facts.find((f) => f.key === "severance")).toBeUndefined();
    expect(t.missing_info.map((q) => q.id)).toEqual(expect.arrayContaining(["notice_given", "severance"]));
  });
});
