// Tests for KET checks, PDPA scoping and the release gate. Run: node --test scripts/sg/test/
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { loadKb } from "../lib/kb.mjs";
import { makeDocument, extractEmploymentContract } from "../lib/extract.mjs";
import { evaluateKets } from "../lib/kets.mjs";
import { runHiringFlow, validateResults } from "../lib/pipeline.mjs";
import { verifyExtraction } from "../lib/verify-extraction.mjs";
import { STATUSES, SEVERITY } from "../lib/status.mjs";
import { PR_HIRE_SCENARIO } from "../demo-pr-hire.mjs";

const kb = loadKb();
const SAMPLE = PR_HIRE_SCENARIO.contract_text;
const baseFacts = { fixed_term: false, has_fixed_allowances: true, has_fixed_deductions: null, overtime_pay_applies: false, has_other_salary_components: true, has_medical_benefits: null, has_probation: true, part4_covered: false };
const verified = (text) => { const d = makeDocument(text); const raw = extractEmploymentContract(d); return verifyExtraction(d, raw, { detector: raw }).fields; };
const kets = (text, facts = {}) => evaluateKets(kb, verified(text), { ...baseFacts, ...facts });
const item = (r, n) => r.items.find((i) => i.n === n);
const COMPLETE = SAMPLE
  .replace("Medical leave is granted in accordance with the Company's policy.", "Outpatient sick leave: 14 days a year after 3 months' service. Hospitalisation leave: up to 60 days a year, inclusive of outpatient sick leave.")
  .replace("with a one-hour lunch break.", "with a one-hour lunch break. Your rest day is Sunday.")
  .replace("13. Personal data", "You are covered by the Company's group insurance and medical benefits.\n\n13. Personal data");
const clone = (o) => JSON.parse(JSON.stringify(o));
const scenario = (patch = () => {}) => { const s = clone({ ...PR_HIRE_SCENARIO, contract_text: SAMPLE }); patch(s); return s; };
const res = (out, id) => out.checklist.find((r) => r.item === id);

describe("Key Employment Terms: every applicable MOM item", () => {
  test("the sample contract is NOT compliant: hospitalisation leave (item 14) is missing", () => {
    const r = kets(SAMPLE);
    assert.equal(r.status, "risk");
    assert.equal(item(r, 14).status, "risk");
    assert.equal(item(r, 14).parts.find((p) => p.part === "hospitalisation leave").status, "risk");
    assert.deepEqual(r.missing, [14]);
  });
  test("unknown applicability is needs_fact, never compliant (items 10 and 15)", () => {
    const r = kets(SAMPLE);
    assert.equal(item(r, 10).status, "needs_fact");
    assert.equal(item(r, 15).status, "needs_fact");
    assert.ok(item(r, 10).question);
  });
  test("rest day for a non-Part 4 employee and sick leave 'per policy' are unverified (lawyer review), not compliant", () => {
    const r = kets(SAMPLE);
    assert.equal(item(r, 6).parts.find((p) => p.part === "rest day").status, "unverified");
    assert.equal(item(r, 14).parts.find((p) => p.part === "outpatient sick leave").status, "unverified");
  });
  test("a contract with every applicable item is compliant", () => {
    const r = kets(COMPLETE, { has_fixed_deductions: false });
    assert.equal(r.status, "compliant", JSON.stringify(r.items.filter((i) => !["compliant", "not_applicable"].includes(i.status))));
  });
  test("removing one mandatory item (start date) makes the KETs non-compliant", () => {
    const r = kets(COMPLETE.replace("Your employment starts on 1 December 2026.", ""), { has_fixed_deductions: false });
    assert.equal(r.status, "risk");
    assert.deepEqual(r.missing, [4]);
  });
  test("PME with no overtime pay: items 11 and 12 not applicable; if overtime applies and is not stated: risk", () => {
    assert.equal(item(kets(COMPLETE, { has_fixed_deductions: false }), 11).status, "not_applicable");
    const text = COMPLETE.replace("As a managerial employee, you are not entitled to overtime pay.", "");
    const r = evaluateKets(kb, verified(text), { ...baseFacts, has_fixed_deductions: false, overtime_pay_applies: true });
    assert.equal(item(r, 11).status, "risk");
    assert.equal(item(r, 12).status, "risk");
  });
  test("fixed-term contract without a duration: item 5 is risk; unknown contract type: needs_fact", () => {
    assert.equal(item(kets(COMPLETE, { has_fixed_deductions: false, fixed_term: true }), 5).status, "risk");
    assert.equal(item(kets(COMPLETE, { has_fixed_deductions: false, fixed_term: null }), 5).status, "needs_fact");
  });
  test("pipeline: check-kets is risk for the sample contract and carries the item-by-item evidence", () => {
    const out = runHiringFlow(kb, scenario());
    const r = res(out, "employment_terms/check-kets");
    assert.equal(r.status, "risk");
    assert.ok(r.evidence.find((e) => e.type === "ket_items").items.length === 18);
  });
});

describe("PDPA: employee-specific vs organisation-wide", () => {
  const out = runHiringFlow(kb, scenario());
  const pdpa = out.checklist.filter((r) => r.item.startsWith("pdpa/"));
  test("employee-specific items are assessed from the contract", () => {
    assert.equal(res(out, "pdpa/employee-data-retention").status, "risk");
    assert.equal(res(out, "pdpa/employee-notice").status, "risk");
    assert.equal(res(out, "pdpa/nric-collection-justified").status, "needs_fact");
    assert.ok(pdpa.filter((r) => r.scope === "employee").length >= 3);
  });
  test("organisation-wide items are never marked not applicable by default", () => {
    const org = pdpa.filter((r) => r.scope === "organisation");
    assert.equal(org.length, 16);
    assert.ok(org.every((r) => r.status === "needs_fact"), JSON.stringify(org.filter((r) => r.status !== "needs_fact").map((r) => r.item)));
    assert.ok(org.every((r) => r.question));
  });
  test("a conditional item becomes not applicable only when the employer states the condition is false", () => {
    const o = runHiringFlow(kb, scenario((s) => { s.facts.employer.sends_direct_marketing = false; }));
    assert.equal(res(o, "pdpa/marketing-opt-in").status, "not_applicable");
    assert.equal(res(o, "pdpa/dnc-check-process").status, "needs_fact", "a different condition stays open");
  });
  test("unconditional organisation items stay open even when every condition is false", () => {
    const o = runHiringFlow(kb, scenario((s) => { for (const k of Object.keys(s.facts.employer)) s.facts.employer[k] = false; }));
    for (const id of ["privacy-policy-purposes", "dpo-contact-published", "breach-response-plan", "retention-policy", "security-arrangements"]) assert.equal(res(o, `pdpa/${id}`).status, "needs_fact", id);
  });
  test("a contract without an NRIC clause: NRIC item not applicable, with the fact recorded", () => {
    const o = runHiringFlow(kb, scenario((s) => { s.contract_text = s.contract_text.replace(/You consent to the Company collecting a copy of your NRIC and retaining it, together with your other\s+personal data, indefinitely and for any purpose\./, "Your personal data is handled under our employee privacy notice."); }));
    assert.equal(res(o, "pdpa/nric-collection-justified").status, "not_applicable");
  });
});

describe("Statuses, coverage and the release gate", () => {
  const out = runHiringFlow(kb, scenario());
  test("status and severity are separate vocabularies", () => {
    for (const r of out.checklist) { assert.ok(STATUSES.includes(r.status), r.item); assert.ok(SEVERITY.includes(r.severity), r.item); }
    assert.ok(!out.checklist.some((r) => ["required", "recommended", "ok", "check", "not-triggered"].includes(r.status)));
  });
  test("every checklist item of every engaged pack has exactly one result", () => {
    assert.equal(out.coverage.results, out.coverage.registry);
    assert.equal(out.coverage.registry, 61);
    assert.equal(new Set(out.checklist.map((r) => r.item)).size, 61);
  });
  test("compliant results always carry evidence; every quote is in the document", () => {
    assert.ok(out.checklist.filter((r) => r.status === "compliant").every((r) => r.evidence.length));
    assert.equal(out.validation.passed, true);
  });
  test("every result cites sources with verification levels and none is lawyer-reviewed", () => {
    for (const r of out.checklist) { assert.ok(r.sources.length, r.item); for (const s of r.sources) { assert.equal(s.lawyer_reviewed, false); assert.match(s.legal_status, /Not legally verified/); } }
  });
  test("happy path is released pending facts, never with high confidence", () => {
    assert.equal(out.release.status, "released_pending_facts");
    assert.notEqual(out.release.confidence, "high");
  });
  test("missing date of birth: CPF refused, no CPF figures anywhere, release incomplete", () => {
    const o = runHiringFlow(kb, scenario((s) => { s.facts.employee.date_of_birth = null; }));
    assert.equal(o.release.status, "incomplete");
    assert.equal(o.calculations.cpf.months, undefined);
    assert.equal(o.calculations.sdl, null);
    assert.equal(res(o, "cpf_payroll/chk-cpf-rate-age").status, "needs_fact");
    assert.ok(!JSON.stringify(o.checklist).includes("4,420"));
  });
  test("unsupported CPF year (2028): refused, dependent items unverified, release incomplete", () => {
    const o = runHiringFlow(kb, scenario((s) => { s.facts.employee.start_date = "2028-01-01"; s.payroll = [{ month: "2028-01", ow: 9_500, aw: [] }]; s.payroll_month = "2028-01"; }));
    assert.equal(o.calculations.cpf.status, "unsupported");
    assert.equal(o.release.status, "incomplete");
    assert.equal(res(o, "cpf_payroll/chk-cpf-rate-age").status, "unverified");
  });
  // Revised in the deterministic-validation round: an invented quote is now rejected at intake (never used as
  // evidence) and the check becomes needs_fact; the output check that blocks release is tested in
  // extraction-verification.test.mjs (R17).
  test("an extracted quote that is not in the document is rejected at intake: never evidence, needs_fact, logged", () => {
    const tampered = (doc) => { const f = extractEmploymentContract(doc); f.pay_day = { found: true, quote: "Salary will be paid by the 5th of the following month.", value: 5 }; return f; };
    const o = runHiringFlow(kb, scenario(), { extract: tampered });
    assert.equal(res(o, "employment_terms/check-payslips-and-pay-timing").status, "needs_fact");
    assert.equal(o.extraction_check.fields.pay_day.state, "rejected");
    assert.ok(o.extraction_check.log.some((l) => l.field === "pay_day" && l.event === "rejected"));
    assert.ok(!JSON.stringify(o.checklist).includes("5th of the following month"));
  });
  test("a fail-closed extraction (pay date not found) is needs_fact, never compliant", () => {
    const o = runHiringFlow(kb, scenario((s) => { s.contract_text = s.contract_text.replace(/Salary will be paid by the 10th of the following\s+month\./, "Salary will be paid monthly."); }));
    assert.equal(res(o, "employment_terms/check-payslips-and-pay-timing").status, "needs_fact");
  });
  test("an engaged pack without evaluators blocks release (foreign employee engages work passes)", () => {
    const o = runHiringFlow(kb, scenario((s) => { s.facts.employee.residency = "foreigner"; }));
    assert.ok(o.routing.engaged.includes("work_passes"));
    assert.equal(o.release.status, "blocked");
    assert.ok(o.validation.failures.some((f) => /work_passes\/.*no evaluator result/.test(f)));
  });
  test.todo("work-pass agent evaluators (not built in this prototype; a foreign-hire matter is blocked, see previous test)");
  test.todo("SHG contribution amounts (tables held as unverified in the knowledge base)");
});
