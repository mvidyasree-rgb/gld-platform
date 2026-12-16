// Regression tests for deterministic validation of extraction output (R1-R18). Run: node --test scripts/sg/test/*.test.mjs
// Principle under test: quote verification only establishes that evidence exists; the existing rules decide every
// status; evidence that cannot be verified is needs_fact (or unverified), never "missing", "not applicable" or "compliant".
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadKb, ROOT } from "../lib/kb.mjs";
import { makeDocument, extractEmploymentContract } from "../lib/extract.mjs";
import { verifyExtraction, checkQuote } from "../lib/verify-extraction.mjs";
import { FIELD_SPECS, compareDurations, parseDurations } from "../lib/field-specs.mjs";
import { evaluateKets } from "../lib/kets.mjs";
import { runHiringFlow, validateResults } from "../lib/pipeline.mjs";
import { SAMPLE, COMPLETE, DOCS, scenarioFor } from "../llm-eval/documents.mjs";
import { replay } from "../llm-eval/replay.mjs";

const kb = loadKb();
const sampleScenario = (patch = () => {}) => { const s = scenarioFor(DOCS[0]); patch(s); return s; };
const completeScenario = (patch = () => {}) => { const s = scenarioFor(DOCS[1]); patch(s); return s; };
const withText = (s, text) => { s.contract_text = text; return s; };
const inject = (patch) => (doc) => Object.assign(extractEmploymentContract(doc), patch);
const res = (out, id) => out.checklist.find((r) => r.item === id);
const ket = (out, n) => out.ket_check.items.find((i) => i.n === n);
const part = (out, n, label) => ket(out, n).parts.find((p) => p.part === label);
const notIn = (out, text) => !JSON.stringify(out.checklist).includes(text) && !JSON.stringify(out.ket_check).includes(text);
const PAY_LINE = /Salary will be paid by the 10th of the following\s+month\./;

describe("R1-R5: quotes are checked word for word at intake", () => {
  test("R1 a word-for-word quote is accepted, with its position in the document and the value read from it", () => {
    const doc = makeDocument(SAMPLE);
    const q = "Salary will be paid by the 10th of the following month.";
    const c = checkQuote(doc, "pay_day", q);
    assert.equal(c.ok, true);
    assert.equal(c.location.start, doc.text.indexOf(q));
    assert.equal(c.location.end, doc.text.indexOf(q) + q.length);
    assert.equal(c.value, 10);
  });
  test("R1b a verified quote is evidence, not compliance: the rules still decide (10th of the month is risk)", () => {
    const o = runHiringFlow(kb, sampleScenario());
    assert.equal(o.extraction_check.fields.pay_day.state, "verified");
    assert.equal(res(o, "employment_terms/check-payslips-and-pay-timing").status, "risk");
    const five = runHiringFlow(kb, sampleScenario((s) => withText(s, SAMPLE.replace("You are entitled to 14 days of paid annual leave", "You are entitled to 5 days of paid annual leave"))));
    assert.equal(five.extraction_check.fields.annual_leave.state, "verified");
    assert.equal(res(five, "employment_terms/check-annual-leave").status, "risk");
  });
  test("R2 the model's garbled quotes are rejected; KET item 1 becomes needs_fact, not risk; release is not blocked", () => {
    for (const [scn, quote] of [[sampleScenario(), "Harbourline Analytics P- Ltd. (fictional), Singapore"], [completeScenario(), "Harbourline Analytics Pte. Ltd. (fictioning)"]]) {
      const o = runHiringFlow(kb, scn, { extract: inject({ employer_name: { found: true, quote } }) });
      const f = o.extraction_check.fields.employer_name;
      assert.equal(f.state, "rejected");
      assert.ok(f.reasons.includes("not found word for word in the document"));
      assert.equal(ket(o, 1).status, "needs_fact");
      assert.ok(ket(o, 1).question);
      assert.notEqual(o.release.status, "blocked");
      assert.ok(notIn(o, quote));
    }
  });
  test("R3 curly apostrophes, non-breaking spaces and en dashes do not reject a correct quote or block release", () => {
    const curly = runHiringFlow(kb, sampleScenario(), { extract: inject({ outpatient_sick_leave: { found: true, quote: "Medical leave is granted in accordance with the Company’s policy." } }) });
    assert.equal(curly.extraction_check.fields.outpatient_sick_leave.state, "reference_only");
    assert.equal(curly.validation.passed, true);
    const nbsp = runHiringFlow(kb, sampleScenario(), { extract: inject({ probation: { found: true, quote: "Your probation period is three (3) months." } }) });
    assert.equal(nbsp.extraction_check.fields.probation.state, "verified");
    const dashed = SAMPLE.replace("9.00 am to 6.00 pm", "9.00 am – 6.00 pm").replace("Company's policy", "Company’s policy");
    const o = runHiringFlow(kb, sampleScenario((s) => withText(s, dashed)), { extract: inject({ daily_hours: { found: true, quote: "9.00 am - 6.00 pm" }, outpatient_sick_leave: { found: true, quote: "Medical leave is granted in accordance with the Company's policy." } }) });
    assert.equal(o.extraction_check.fields.daily_hours.state, "verified");
    assert.equal(o.extraction_check.fields.outpatient_sick_leave.state, "reference_only");
    assert.equal(o.validation.passed, true);
  });
  test("R4 a quote with changed case or a paraphrase is rejected", () => {
    const doc = makeDocument(SAMPLE);
    assert.equal(checkQuote(doc, "pay_day", "salary will be paid by the 10th of the following month.").ok, false);
    assert.equal(checkQuote(doc, "pay_day", "Salary is paid by the 10th of the following month.").ok, false);
  });
  test("R5 a generic quote ('Company') for medical benefits is rejected; item 15 is not compliant", () => {
    const o = runHiringFlow(kb, sampleScenario(), { extract: inject({ medical_benefits: { found: true, quote: "Company" } }) });
    const f = o.extraction_check.fields.medical_benefits;
    assert.equal(f.state, "rejected");
    assert.ok(f.reasons.some((r) => /too short/.test(r)) && f.reasons.some((r) => /does not state medical benefits/.test(r)));
    assert.equal(ket(o, 15).status, "needs_fact");
  });
});

describe("R6-R9: the three unsafe false passes from the evaluation (items 6, 10, 14) cannot recur", () => {
  const LOSS = "The Company may deduct from your salary any loss or damage to Company property caused by you.";
  test("R6 item 10: the loss-or-damage clause offered as a fixed deduction is rejected; item 10 needs_fact; check-deductions stays risk", () => {
    const o = runHiringFlow(kb, sampleScenario(), { extract: inject({ fixed_deductions: { found: true, quote: LOSS } }) });
    const f = o.extraction_check.fields.fixed_deductions;
    assert.equal(f.state, "rejected");
    assert.ok(f.reasons.some((r) => /loss or damage/.test(r)));
    assert.equal(ket(o, 10).status, "needs_fact");
    assert.equal(res(o, "employment_terms/check-deductions").status, "risk");
    // Applicability still decides: if the employer states there are no fixed deductions, item 10 is not applicable.
    const na = runHiringFlow(kb, completeScenario(), { extract: inject({ fixed_deductions: { found: true, quote: LOSS } }) });
    assert.equal(ket(na, 10).status, "not_applicable");
  });
  test("R7 item 14: the annual-leave quote offered as hospitalisation leave is rejected; that part and item 14 are not compliant", () => {
    const o = runHiringFlow(kb, sampleScenario(), { extract: inject({ hospitalisation_leave: { found: true, quote: "You are entitled to 14 days of paid annual leave per calendar year, pro-rated in the year of joining." } }) });
    assert.equal(o.extraction_check.fields.hospitalisation_leave.state, "rejected");
    assert.equal(part(o, 14, "hospitalisation leave").status, "needs_fact");
    assert.notEqual(ket(o, 14).status, "compliant");
    assert.equal(part(o, 14, "annual leave").status, "compliant");
  });
  test("R8 item 6: 'Monday to Friday' as the rest day, or a rest day 'implied' with no quote, is never compliant", () => {
    const wrong = runHiringFlow(kb, sampleScenario(), { extract: inject({ rest_day: { found: true, quote: "Monday to Friday" } }) });
    assert.equal(wrong.extraction_check.fields.rest_day.state, "rejected");
    assert.equal(part(wrong, 6, "rest day").status, "needs_fact");
    const implied = runHiringFlow(kb, sampleScenario(), { extract: inject({ rest_day: { found: true, quote: null } }) });
    assert.deepEqual(implied.extraction_check.fields.rest_day.reasons, ["no quote given"]);
    assert.equal(part(implied, 6, "rest day").status, "needs_fact");
    // Not stated: outside Part 4 the existing rule gives unverified (lawyer review); inside Part 4 it is risk.
    const notStated = runHiringFlow(kb, sampleScenario());
    assert.equal(part(notStated, 6, "rest day").status, "unverified");
    const part4 = runHiringFlow(kb, sampleScenario((s) => { s.facts.employee.manager = false; s.facts.employee.basic_salary = 2_400; }));
    assert.equal(part(part4, 6, "rest day").status, "risk");
    for (const o of [wrong, implied, notStated, part4]) assert.notEqual(ket(o, 6).status, "compliant");
  });
  test("R9 a status or judgement in the extraction output is ignored and logged; results are identical without it", () => {
    const opinion = { rest_day: { found: false, quote: null, status: "present" }, fixed_deductions: { found: false, quote: null, status: "present", present: true }, hospitalisation_leave: { found: false, quote: null, status: "present", reason: "annual leave is stated" } };
    const withOpinion = (doc) => ({ ...extractEmploymentContract(doc), ...opinion, kets_complete: true });
    const o = runHiringFlow(kb, sampleScenario(), { extract: withOpinion });
    const plain = runHiringFlow(kb, sampleScenario());
    assert.deepEqual(o.checklist.map((r) => [r.item, r.status]), plain.checklist.map((r) => [r.item, r.status]));
    assert.deepEqual(o.ket_check.items.map((i) => i.status), plain.ket_check.items.map((i) => i.status));
    assert.equal(ket(o, 10).status, "needs_fact");
    assert.equal(ket(o, 14).status, "risk");
    const ignored = o.extraction_check.log.filter((l) => l.event === "ignored_keys").map((l) => l.field).sort();
    assert.deepEqual(ignored, ["fixed_deductions", "hospitalisation_leave", "rest_day"]);
    assert.ok(o.extraction_check.log.some((l) => l.event === "ignored_field" && l.field === "kets_complete"));
  });
});

describe("R10: replay of the saved Qwen outputs through the real path (no model needed)", () => {
  const rawFile = path.join(ROOT, "docs/sg/demo/llm-eval/qwen3-4b-instruct-2507-q4-K-M-raw.json");
  const raw = JSON.parse(fs.readFileSync(rawFile, "utf8"));
  const after = replay(kb, raw, { runHiringFlow, evaluateKets }, "current");
  test("R10 every document runs end to end, with no false pass, no false 'missing' and no quote that is not in the document", () => {
    assert.equal(after.length, 3);
    for (const r of after) {
      assert.equal(r.pipeline_error, undefined, r.doc);
      assert.deepEqual(r.ket_false_pass, [], `${r.doc}: KET false pass`);
      assert.deepEqual(r.ket_false_missing, [], `${r.doc}: KET false missing`);
      assert.deepEqual(r.checks_false_pass, [], `${r.doc}: checklist false pass`);
      assert.deepEqual(r.ket_quotes_not_in_document, [], `${r.doc}: invented quote used`);
      assert.notEqual(r.model.release, "blocked", r.doc);
    }
    const sample = after.find((r) => r.doc === "sample");
    assert.equal(sample.ket_items.find((i) => i.n === 1).model_path, "needs_fact");
    assert.equal(sample.model.ket, "risk");
  });
});

describe("R11-R16: values, ambiguous and partial information", () => {
  test("R11 a supplied value that contradicts its own quote is discarded and logged; the value read from the quote is used", () => {
    const o = runHiringFlow(kb, sampleScenario(), { extract: inject({ pay_day: { found: true, quote: "Salary will be paid by the 10th of the following month.", value: 5 } }) });
    assert.equal(res(o, "employment_terms/check-payslips-and-pay-timing").status, "risk");
    const m = o.extraction_check.log.find((l) => l.field === "pay_day" && l.event === "value_mismatch");
    assert.equal(m.supplied, 5);
    assert.equal(m.read_from_quote, 10);
  });
  test("R12 the extraction says daily hours are not stated, but the text has a time range: item 6 needs_fact, not risk", () => {
    const o = runHiringFlow(kb, completeScenario(), { extract: inject({ daily_hours: { found: false, quote: null } }) });
    assert.equal(o.extraction_check.fields.daily_hours.state, "possibly_stated");
    assert.equal(part(o, 6, "daily working hours").status, "needs_fact");
    assert.equal(ket(o, 6).status, "needs_fact");
    assert.equal(ket(o, 6).parts.find((p) => p.part === "daily working hours").candidate_quote, "9.00 am to 6.00 pm");
  });
  test("R13 sick leave: 14/60 days stated is compliant; policy reference only is needs_fact; 7 days stated is risk", () => {
    assert.equal(res(runHiringFlow(kb, completeScenario()), "employment_terms/check-sick-leave").status, "compliant");
    const ref = res(runHiringFlow(kb, sampleScenario()), "employment_terms/check-sick-leave");
    assert.equal(ref.status, "needs_fact");
    assert.match(ref.reason, /reference to a policy/);
    const low = res(runHiringFlow(kb, completeScenario((s) => withText(s, COMPLETE.replace("Outpatient sick leave: 14 days", "Outpatient sick leave: 7 days")))), "employment_terms/check-sick-leave");
    assert.equal(low.status, "risk");
    assert.match(low.reason, /7 days of outpatient sick leave/);
  });
  test("R14 KET timing is calculated: a letter dated 20 Jan 2027 for a 1 Dec 2026 start is risk; a letter with no date is needs_fact", () => {
    const ontime = res(runHiringFlow(kb, completeScenario()), "employment_terms/check-kets");
    assert.equal(ontime.status, "compliant");
    assert.match(ontime.reason, /11 days before the 1 December 2026 start/);
    const late = res(runHiringFlow(kb, completeScenario((s) => withText(s, COMPLETE.replace("Date: 20 November 2026", "Date: 20 January 2027")))), "employment_terms/check-kets");
    assert.equal(late.status, "risk");
    assert.match(late.reason, /50 days after the 1 December 2026 start: later than 14 days/);
    const undated = res(runHiringFlow(kb, completeScenario((s) => withText(s, COMPLETE.replace("Date: 20 November 2026", "")))), "employment_terms/check-kets");
    assert.equal(undated.status, "needs_fact");
    assert.ok(undated.question);
  });
  test("R15 notice is compared as durations: one (1) month vs 1 month equal; 4 weeks vs 1 month needs_fact; 2 weeks vs 1 month risk; unreadable needs_fact", () => {
    const notice = (company) => res(runHiringFlow(kb, completeScenario((s) => withText(s, COMPLETE.replace("giving two (2) weeks' notice", `giving ${company} notice`)))), "employment_terms/check-probation-notice");
    assert.equal(notice("1 month's").status, "compliant");
    assert.equal(notice("4 weeks'").status, "needs_fact");
    assert.equal(notice("two (2) weeks'").status, "risk");
    const partial = runHiringFlow(kb, completeScenario(), { extract: inject({ notice_after_confirmation: { found: true, quote: "After confirmation, you may resign by giving one (1) month's written notice" } }) });
    assert.equal(res(partial, "employment_terms/check-probation-notice").status, "needs_fact");
    assert.equal(compareDurations({ n: 2, unit: "week" }, { n: 14, unit: "day" }), "equal");
    assert.equal(compareDurations({ n: 12, unit: "month" }, { n: 1, unit: "year" }), "equal");
    assert.deepEqual(parseDurations("one (2) month").length, 0);
  });
  test("R16 payslips: status and wording follow the clause", () => {
    const pay = (payLine) => res(runHiringFlow(kb, completeScenario((s) => withText(s, COMPLETE.replace(PAY_LINE, payLine)))), "employment_terms/check-payslips-and-pay-timing");
    const lateNoClause = pay("Salary will be paid by the 10th of the following month.");
    assert.equal(lateNoClause.status, "risk");
    assert.match(lateNoClause.reason, /No payslip clause found/);
    const lateItemised = pay("Salary will be paid by the 10th of the following month. You will receive an itemised payslip with each payment.");
    assert.equal(lateItemised.status, "risk");
    assert.match(lateItemised.reason, /provides for itemised payslips/);
    assert.equal(pay("Salary will be paid by the 7th of the following month. You will receive an itemised payslip with each payment.").status, "compliant");
    assert.equal(pay("Salary will be paid by the 7th of the following month. You will receive a payslip each month.").status, "needs_fact");
    assert.equal(pay("Salary will be paid by the 7th of the following month.").status, "needs_fact");
  });
});

describe("R17-R18: the output check and the field rules", () => {
  test("R17 a quote that reaches the output without passing intake still blocks release (output check)", () => {
    const o = runHiringFlow(kb, sampleScenario());
    const tampered = JSON.parse(JSON.stringify(o.checklist));
    tampered.find((r) => r.item === "employment_terms/check-annual-leave").evidence.push({ type: "quote", text: "You are entitled to 30 days of paid annual leave." });
    tampered.find((r) => r.item === "employment_terms/check-kets").evidence[0].items[0].quote = "Employer: Harbourline Analytics P- Ltd.";
    const failures = validateResults(makeDocument(SAMPLE), tampered, o.calculations.cpf);
    assert.ok(failures.some((f) => /check-annual-leave: quote not found/.test(f)));
    assert.ok(failures.some((f) => /check-kets: KET quote not found/.test(f)));
    assert.deepEqual(validateResults(makeDocument(SAMPLE), o.checklist, o.calculations.cpf), []);
  });
  test("R18 every field has rules with a passing and a failing example, and the stand-in extractor passes its own rules", () => {
    const extracted = Object.keys(extractEmploymentContract(makeDocument(SAMPLE))).sort();
    assert.deepEqual(Object.keys(FIELD_SPECS).sort(), extracted, "every extracted field needs a rule set, and every rule set a field");
    for (const [name, spec] of Object.entries(FIELD_SPECS)) {
      assert.ok(spec.examples?.pass && spec.examples?.fail, `${name}: examples missing`);
      assert.equal(checkQuote(makeDocument(spec.examples.pass), name, spec.examples.pass).ok, true, `${name}: passing example rejected`);
      assert.equal(checkQuote(makeDocument(spec.examples.fail), name, spec.examples.fail).ok, false, `${name}: failing example accepted`);
    }
    for (const text of [SAMPLE, COMPLETE]) {
      const d = makeDocument(text); const raw = extractEmploymentContract(d);
      assert.equal(verifyExtraction(d, raw, { detector: raw }).summary.rejected, 0);
    }
  });
  test("R18b the rules refuse extraction output that has not been verified", () => {
    assert.throws(() => evaluateKets(kb, extractEmploymentContract(makeDocument(SAMPLE)), {}), /verifyExtraction/);
  });
});
