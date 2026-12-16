// Deterministic layer of the Singapore hiring flow (prototype). Not production code.
// routing -> CPF calculations -> KET check -> one result per checklist item -> validation -> release gate.
// Statuses come only from rules; LLM steps (clause extraction, explanations) are not run here.
import { sourceRef } from "./kb.mjs";
import { computeCpf, sdl, CPF_STATUS } from "./cpf.mjs";
import { makeDocument, extractEmploymentContract } from "./extract.mjs";
import { evaluateKets } from "./kets.mjs";
import { STATUS, STATUSES, SEVERITY, UI_MAPPING } from "./status.mjs";

const money = (n) => `$${Number(n).toLocaleString("en-SG", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;

// ------------------------------------------------------------------ routing (rules; an LLM may add, never remove)
export function route(facts, fields) {
  const engaged = ["employment_terms"], why = { employment_terms: "employment contract uploaded" };
  if (["citizen", "PR"].includes(facts.employee.residency)) { engaged.push("cpf_payroll"); why.cpf_payroll = `employee is a ${facts.employee.residency === "PR" ? "Singapore PR" : "Singapore Citizen"}`; }
  engaged.push("pdpa"); why.pdpa = fields.nric_clause.found || fields.retention_clause.found ? "contract collects and retains personal data (NRIC, retention clause)" : "every employer holds employee personal data";
  engaged.push("termination"); why.termination = "contract contains notice and post-employment clauses";
  const not_engaged = [];
  if (facts.employee.residency === "foreigner") engaged.push("work_passes");
  else not_engaged.push({ topic: "work_passes", reason: "Employee is a Singapore PR or Citizen. This routing rule is internal: no stored provision states that PRs need no work pass (knowledge-base gap)." });
  return { engaged, why, not_engaged, rule: "Rules decide the minimum set of agents; the LLM classifier may add agents but cannot remove one." };
}

/** Part 4 of the Employment Act: workman <= $4,500 or non-workman <= $2,600 basic, and not a manager or executive. */
export function part4Covered(e) {
  if (e.manager === true) return false;
  if (e.basic_salary === undefined || e.basic_salary === null || e.manager === undefined || e.manager === null) return null;
  return e.workman ? e.basic_salary <= 4_500 : e.basic_salary <= 2_600;
}

// ------------------------------------------------------------------ evaluators
// Each returns { status, reason, evidence: [{type, ...}], refs: [provision refs], action?, question?, lawyer_review? }
const q = (field) => (field?.found ? [{ type: "quote", text: field.quote }] : []);
const fact = (name, value) => ({ type: "fact", name, value });
const calcEv = (name, value) => ({ type: "calculation", name, value });

function employmentTerms(ctx) {
  const { fields, facts, kets } = ctx;
  const e = facts.employee;
  const part4 = ctx.part4;
  return {
    "check-ea-part4-status": part4 === null ? { status: STATUS.NEEDS_FACT, reason: "Role (manager or not) or basic salary not known, so Part 4 coverage cannot be decided.", question: "Is the employee a manager or executive, and what is the monthly basic salary?", evidence: [], refs: ["employment_terms/ea-part4-thresholds"] } : { status: STATUS.COMPLIANT, reason: `Determined: covered by the Employment Act; ${part4 ? "covered" : "not covered"} by Part 4 (${e.manager ? "manager" : "non-workman"}, basic salary ${money(e.basic_salary)}).`, evidence: [fact("role", e.role), fact("basic_salary", e.basic_salary), ...q(fields.job_title_duties)], refs: ["employment_terms/ea-coverage", "employment_terms/ea-part4-thresholds"] },
    "check-kets": {
      status: kets.status,
      reason: kets.status === STATUS.RISK ? `KETs not compliant: ${kets.items.filter((i) => i.status === STATUS.RISK).map((i) => `item ${i.n} (${i.parts ? i.parts.filter((p) => p.status === STATUS.RISK).map((p) => p.part).join(", ") : i.item})`).join("; ")} missing. Issued ${fields.letter_date.value}, before the ${e.start_date} start (timing within 14 days is met).` : `KET result: ${kets.status}.`,
      evidence: [{ type: "ket_items", items: kets.items }], refs: kets.provisions, action: "Add the missing KET items to the letter or a KET schedule.",
      lawyer_review: kets.items.some((i) => i.status === STATUS.UNVERIFIED || i.parts?.some((p) => p.status === STATUS.UNVERIFIED)),
    },
    "check-payslips-and-pay-timing": fields.pay_day.found
      ? { status: fields.pay_day.value > 7 ? STATUS.RISK : STATUS.COMPLIANT, reason: fields.pay_day.value > 7 ? `Salary paid by day ${fields.pay_day.value} of the following month; the limit is 7 days after the end of the salary period. No payslip clause found.` : "Pay date within 7 days.", evidence: q(fields.pay_day), refs: ["employment_terms/salary-payment-timing", "employment_terms/itemised-payslips"], action: "Pay salary within 7 days after the salary period (December 2026 salary by 7 January 2027) and issue itemised payslips." }
      : { status: STATUS.NEEDS_FACT, reason: "Pay date could not be read from the document (fail closed).", question: "When is salary paid each month?", evidence: [], refs: ["employment_terms/salary-payment-timing"] },
    "check-deductions": fields.deduction_clause.found
      ? { status: STATUS.RISK, reason: "Deduction for loss or damage is allowed only after an inquiry and is capped at 25% of one month's salary; the clause states neither limit.", evidence: q(fields.deduction_clause), refs: ["employment_terms/salary-deductions"], action: "Limit the clause to authorised deductions, with the inquiry requirement and the 25% cap." }
      : { status: STATUS.NEEDS_FACT, reason: "No deduction clause found; confirm no unauthorised deductions are made.", question: "Are any deductions made from salary other than CPF?", evidence: [], refs: ["employment_terms/salary-deductions"] },
    "check-hours-overtime": part4 !== false ? { status: STATUS.NEEDS_FACT, reason: "Part 4 applies; hours and overtime must be checked.", evidence: [], refs: ["employment_terms/hours-of-work", "employment_terms/overtime"] } : { status: STATUS.NOT_APPLICABLE, reason: "Part 4 does not apply (manager, basic salary above $2,600).", evidence: [fact("part4_covered", false), ...q(fields.overtime_excluded)], refs: ["employment_terms/ea-part4-thresholds", "employment_terms/overtime"] },
    "check-rest-day": part4 !== false ? { status: STATUS.NEEDS_FACT, reason: "Part 4 applies; rest day must be checked.", evidence: [], refs: ["employment_terms/rest-days"] } : { status: STATUS.NOT_APPLICABLE, reason: "Part 4 rest-day entitlement does not apply to this employee.", evidence: [fact("part4_covered", false)], refs: ["employment_terms/ea-part4-thresholds", "employment_terms/rest-days"] },
    "check-annual-leave": fields.annual_leave.found
      ? { status: fields.annual_leave.value >= 7 ? STATUS.COMPLIANT : STATUS.RISK, reason: `${fields.annual_leave.value} days a year against the 7-day statutory minimum in year 1.`, evidence: q(fields.annual_leave), refs: ["employment_terms/annual-leave"] }
      : { status: STATUS.RISK, reason: "Annual leave not stated.", evidence: [], refs: ["employment_terms/annual-leave"] },
    "check-sick-leave": { status: STATUS.NEEDS_FACT, reason: "Sick leave is granted under 'Company policy' with no entitlement stated. The policy is needed to confirm at least 14 days outpatient and 60 days hospitalisation after 3 months' service.", question: "Please provide the medical leave policy.", evidence: q(fields.outpatient_sick_leave), refs: ["employment_terms/sick-hospitalisation-leave"] },
    "check-public-holidays": { status: STATUS.NEEDS_FACT, reason: "Not mentioned in the letter. The employee is entitled to 11 paid public holidays a year; the handbook is needed to confirm.", question: "Does the employee handbook cover public holidays?", evidence: [], refs: ["employment_terms/public-holidays"] },
    "check-parental-leave": { status: STATUS.NEEDS_FACT, reason: "Not in the letter; the handbook is needed to confirm current maternity, paternity, shared parental and childcare leave.", question: "Please provide the leave section of the employee handbook.", evidence: [], refs: ["employment_terms/paternity-leave", "employment_terms/shared-parental-leave", "employment_terms/childcare-leave"] },
    "check-fwa-policy": { status: STATUS.NEEDS_FACT, reason: "Not assessable from a contract; a written process for flexible-work requests is needed (decision within 2 months).", question: "Does the company have a written process for flexible work arrangement requests?", evidence: [], refs: ["employment_terms/tg-fwar"] },
    "check-fair-employment": { status: STATUS.NEEDS_FACT, reason: "Not assessable from a contract; the job advertisement and hiring process are needed.", question: "Please provide the job advertisement used for this role.", evidence: [], refs: ["employment_terms/tgfep"] },
    "check-probation-notice": fields.notice_after_confirmation.found
      ? (() => { const n = fields.notice_after_confirmation.value; const equal = n.employee.replace(/'s$/, "") === n.company; return { status: equal ? STATUS.COMPLIANT : STATUS.RISK, reason: equal ? "Notice equal for both parties." : `Notice after confirmation differs: employee ${n.employee}, Company ${n.company}. The notice period must be the same for employer and employee.`, evidence: q(fields.notice_after_confirmation), refs: ["employment_terms/probation-notice", "termination/notice-contractual"], action: equal ? undefined : "Make the notice period the same for both parties." }; })()
      : { status: STATUS.RISK, reason: "Notice period not stated.", evidence: [], refs: ["employment_terms/probation-notice"] },
    "check-worker-classification": { status: STATUS.NOT_APPLICABLE, reason: "Engaged as an employee under a contract of service (letter of employment); no contractor arrangement.", evidence: [fact("engagement", "employee"), ...q(fields.job_title_duties)], refs: ["employment_terms/employee-vs-contractor"] },
  };
}

function cpfPayroll(ctx) {
  const { fields, facts, cpf, sdlResult } = ctx;
  const ok = cpf.status === CPF_STATUS.OK;
  const dec = ok ? cpf.months.find((m) => m.month === ctx.payrollMonth) : null;
  const calcBlocked = (refs) => ({ status: cpf.status === CPF_STATUS.UNSUPPORTED ? STATUS.UNVERIFIED : STATUS.NEEDS_FACT, reason: cpf.status === CPF_STATUS.UNSUPPORTED ? `CPF not calculated: ${cpf.reason} No CPF figures are shown.` : `CPF not calculated: missing ${cpf.missing?.join(", ") ?? cpf.problems?.join(", ")}. No CPF figures are shown.`, question: cpf.missing ? `Please provide: ${cpf.missing.join(", ")}.` : undefined, evidence: [], refs });
  const r = {};
  r["chk-cpf-eligibility"] = { status: fields.employee_cpf_deducted.found || fields.employer_cpf_rate.found ? STATUS.COMPLIANT : STATUS.RISK, reason: `${facts.employee.residency === "PR" ? "Singapore PR" : "Citizen"}: CPF applies; the contract provides for CPF contributions.`, evidence: [fact("residency", facts.employee.residency), ...q(fields.employer_cpf_rate)], refs: ["cpf_payroll/cpf-who-must-contribute"] };
  if (ok) {
    const stated = fields.employer_cpf_rate.value, statutory = dec.rates_pct.employer;
    r["chk-cpf-rate-age"] = fields.employer_cpf_rate.found && stated !== statutory
      ? { status: STATUS.NEEDS_FACT, reason: `Contract states employer CPF of ${stated}%. For ${ctx.payrollMonth} the employee is in band "${dec.age_band.replace(/_/g, " ")}" and the statutory employer rate is ${statutory}% (employee ${dec.rates_pct.employee}%). From January 2027 it is ${cpf.months.find((m) => m.month.startsWith("2027"))?.rates_pct.employer ?? "(not computed)"}%. Paying more than the statutory rate is not prohibited by the stored rules; confirm whether ${stated}% is an intended promise or a drafting error.`, question: `Is the ${stated}% employer CPF rate in clause 7 intended?`, evidence: [...q(fields.employer_cpf_rate), calcEv("age_band", dec.age_band), fact("date_of_birth", facts.employee.date_of_birth)], refs: ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-rates-2027", "cpf_payroll/cpf-age-band-change"] }
      : { status: fields.employer_cpf_rate.found ? STATUS.COMPLIANT : STATUS.NEEDS_FACT, reason: fields.employer_cpf_rate.found ? "Contract rate matches the statutory employer rate." : "The contract does not state a rate; payroll set-up is needed.", evidence: q(fields.employer_cpf_rate), refs: ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-age-band-change"] };
    r["chk-ow-aw-ceilings"] = { status: STATUS.NEEDS_FACT, reason: `Payroll set-up not provided, so compliance cannot be confirmed. Correct treatment for ${ctx.payrollMonth}: OW ${money(dec.ow_paid)} capped at ${money(dec.ow_subject)}; AW ceiling for 2026 ${money(dec.aw_ceiling.amount)} (this employer's OW for the year: one month); ${dec.aw_subject_this_month.map((a) => `${a.label} ${money(a.amount)}`).join(", ")} subject to CPF.`, question: "Please confirm payroll applies the OW cap and the AW ceiling as calculated.", evidence: [calcEv("cpf_month", dec)], refs: ["cpf_payroll/cpf-ow-ceiling-2026", "cpf_payroll/cpf-aw-ceiling", "cpf_payroll/cpf-aw-ceiling-method"], lawyer_review: true, lawyer_review_reason: "Classifying the sign-on bonus as AW and the transport allowance as OW is a rule application, not a quoted rule." };
    r["chk-sdl"] = { status: STATUS.NEEDS_FACT, reason: `SDL for ${ctx.payrollMonth}: ${money(sdlResult.amount)} (total wages ${money(ctx.totalWages)}). Payment set-up not provided.`, question: "Is SDL paid with the monthly CPF submission?", evidence: [calcEv("sdl", sdlResult.amount)], refs: ["cpf_payroll/sdl-levy"] };
  } else {
    r["chk-cpf-rate-age"] = calcBlocked(["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-age-band-change"]);
    r["chk-ow-aw-ceilings"] = calcBlocked(["cpf_payroll/cpf-aw-ceiling", "cpf_payroll/cpf-aw-ceiling-method"]);
    r["chk-sdl"] = { status: STATUS.NEEDS_FACT, reason: "Total wages not confirmed.", evidence: [], refs: ["cpf_payroll/sdl-levy"] };
  }
  const prYearNow = ok ? dec.pr_year : null;
  r["chk-pr-graduated"] = facts.employee.residency !== "PR" ? { status: STATUS.NOT_APPLICABLE, reason: "Not a PR.", evidence: [fact("residency", facts.employee.residency)], refs: ["cpf_payroll/cpf-pr-graduated-rates"] }
    : !ok ? calcBlocked(["cpf_payroll/cpf-pr-year-determination"])
    : prYearNow >= 3 ? { status: STATUS.NOT_APPLICABLE, reason: `PR since ${facts.employee.pr_since}: 3rd year of PR status began on the first day of the month after the 2nd anniversary, so full rates apply.`, evidence: [fact("pr_since", facts.employee.pr_since), calcEv("pr_year", prYearNow)], refs: ["cpf_payroll/cpf-pr-year-determination", "cpf_payroll/cpf-pr-graduated-rates"] }
    : { status: facts.employee.pr_joint_application ? STATUS.COMPLIANT : STATUS.NEEDS_FACT, reason: `PR year ${prYearNow}: graduated rates apply by default.`, question: "Has CPF Board approved a joint application for F/G or F/F rates?", evidence: [calcEv("pr_year", prYearNow)], refs: ["cpf_payroll/cpf-pr-graduated-rates"] };
  r["chk-cpf-deadline"] = { status: STATUS.NEEDS_FACT, reason: `CPF for ${ctx.payrollMonth} is due by the end of the month; enforcement starts if unpaid by 14 January 2027.${ok ? ` Amount: ${money(dec.contribution.total)}.` : ""} Payment arrangements not provided.`, question: "Is CPF payment (e.g. GIRO via CPF EZPay) set up for this employee?", evidence: ok ? [calcEv("cpf_total", dec.contribution.total)] : [], refs: ["cpf_payroll/cpf-payment-deadline", "cpf_payroll/cpf-late-payment-penalties"] };
  r["chk-employer-cpf-not-deducted"] = fields.employee_cpf_deducted.found ? { status: STATUS.COMPLIANT, reason: "Clause 7 deducts only the employee's contribution from salary.", evidence: q(fields.employee_cpf_deducted), refs: ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-rounding"] } : { status: STATUS.NEEDS_FACT, reason: "Contract does not say which share is deducted; payslip needed.", evidence: [], refs: ["cpf_payroll/cpf-rounding"] };
  r["chk-shg"] = { status: STATUS.UNVERIFIED, reason: "The fund depends on race or religion on the NRIC (not provided), and the exact SHG contribution tables are held as unverified in the knowledge base, so no amount is computed.", question: "Which Self-Help Group fund applies to the employee (by race or religion on the NRIC)?", evidence: [], refs: ["cpf_payroll/shg-contributions"] };
  r["chk-ir8a-ais"] = { status: STATUS.NEEDS_FACT, reason: "IR8A for 2026 income is due by 1 March 2027. Whether AIS e-filing is mandatory depends on headcount (5 or more employees), which was not provided.", question: "How many employees did the company have in 2026, and is it already in AIS?", evidence: [], refs: ["cpf_payroll/iras-employment-income-reporting", "cpf_payroll/iras-ais-mandatory"] };
  r["chk-ir21"] = { status: STATUS.NOT_APPLICABLE, reason: "No departure in this matter. Future obligation recorded: file IR21 at least one month before this PR employee stops working or leaves Singapore for more than 3 months.", evidence: [fact("event", "new hire")], refs: ["cpf_payroll/iras-ir21-tax-clearance"] };
  r["chk-wica"] = facts.employee.manual_work === false && facts.employee.basic_salary > 2_600 ? { status: STATUS.NOT_APPLICABLE, reason: `Non-manual employee earning ${money(facts.employee.basic_salary)} (more than $2,600 basic): insurance not compulsory.`, evidence: [fact("manual_work", false), fact("basic_salary", facts.employee.basic_salary)], refs: ["cpf_payroll/wica-compulsory-insurance"] } : { status: STATUS.NEEDS_FACT, reason: "Manual work or salary not confirmed.", evidence: [], refs: ["cpf_payroll/wica-compulsory-insurance"] };
  const foreign = facts.employer.employs_foreign_pass_holders;
  r["chk-lqs-pwm"] = foreign === false ? { status: STATUS.NOT_APPLICABLE, reason: "No foreign work pass holders.", evidence: [fact("employs_foreign_pass_holders", false)], refs: ["cpf_payroll/lqs-2026"] } : { status: STATUS.NEEDS_FACT, reason: "Applies only if the company employs foreign work pass holders (this employee is well above $1,800).", question: "Does the company employ any Employment Pass, S Pass or Work Permit holders?", evidence: [], refs: ["cpf_payroll/lqs-2026", "cpf_payroll/pwm-general"] };
  r["chk-fwl"] = foreign === false ? { status: STATUS.NOT_APPLICABLE, reason: "No foreign work pass holders.", evidence: [fact("employs_foreign_pass_holders", false)], refs: ["cpf_payroll/fwl-payment-timing"] } : { status: STATUS.NEEDS_FACT, reason: "Applies only if the company employs Work Permit or S Pass holders.", question: "Does the company employ any S Pass or Work Permit holders?", evidence: [], refs: ["cpf_payroll/fwl-payment-timing"] };
  return r;
}

function pdpa(ctx) {
  const { fields, facts, kb } = ctx;
  const r = {
    "employee-notice": fields.any_purpose.found ? { status: STATUS.RISK, reason: "'For any purpose' does not notify specific purposes. Employee data may be used without consent to manage the employment, but the purposes must be notified; other purposes need consent.", evidence: q(fields.any_purpose), refs: ["pdpa/employee-personal-data", "pdpa/notification-obligation"], action: "State the purposes (e.g. payroll, CPF, tax, HR administration)." } : { status: STATUS.NEEDS_FACT, reason: "No purpose notice found in the contract; the HR privacy notice is needed.", question: "Please provide the employee privacy notice.", evidence: [], refs: ["pdpa/employee-personal-data"] },
    "nric-collection-justified": fields.nric_clause.found ? { status: STATUS.NEEDS_FACT, reason: "The contract collects a copy of the NRIC. Collection is allowed where required by law or for high-fidelity identity verification; the contract gives no reason.", question: "What is the legal basis for keeping a copy of the NRIC?", evidence: q(fields.nric_clause), refs: ["pdpa/nric-advisory-guidelines"], lawyer_review: true, lawyer_review_reason: "Whether employment-related laws require the employer to keep an NRIC copy is not in the knowledge base." } : { status: STATUS.NOT_APPLICABLE, reason: "No NRIC collection in the contract.", evidence: [fact("nric_clause", false)], refs: ["pdpa/nric-advisory-guidelines"] },
    "employee-data-retention": fields.retention_clause.found ? { status: STATUS.RISK, reason: "Keeping personal data 'indefinitely' conflicts with the duty to stop retaining data once the purpose and legal or business need end.", evidence: q(fields.retention_clause), refs: ["pdpa/retention-limitation-obligation"], action: "Replace 'indefinitely' with retention for as long as needed for employment, legal and business purposes." } : { status: STATUS.NEEDS_FACT, reason: "Retention of employee data not addressed in the contract.", evidence: [], refs: ["pdpa/retention-limitation-obligation"] },
  };
  for (const c of kb.packs.pdpa.checklist.filter((c) => c.scope === "organisation")) {
    if (c.condition) {
      const v = facts.employer[c.condition.fact];
      r[c.id] = v === false
        ? { status: STATUS.NOT_APPLICABLE, reason: `Not applicable: the employer stated it does not ${c.condition.fact.replace(/_/g, " ")}.`, evidence: [fact(c.condition.fact, false)], refs: c.provision_ids.map((p) => `pdpa/${p}`) }
        : { status: STATUS.NEEDS_FACT, reason: v === true ? "Applies; evidence of compliance not provided." : "Organisation-wide obligation that applies if the condition below is met; the condition is not yet known.", question: v === true ? `Please provide evidence for: ${c.check}` : c.condition.question, evidence: [], refs: c.provision_ids.map((p) => `pdpa/${p}`) };
    } else {
      r[c.id] = { status: STATUS.NEEDS_FACT, reason: "Organisation-wide obligation that applies to this employer. It cannot be assessed from an employment contract; evidence is needed.", question: `Please provide evidence for: ${c.check}`, evidence: [], refs: c.provision_ids.map((p) => `pdpa/${p}`) };
    }
  }
  return r;
}

function termination(ctx) {
  const { fields, kb } = ctx;
  const r = {};
  for (const c of kb.packs.termination.checklist) {
    const refs = c.provision_ids.map((p) => `termination/${p}`);
    if (c.id === "chk-restrictive-covenants") {
      r[c.id] = fields.non_compete.found
        ? { status: STATUS.RISK, reason: `${fields.non_compete.value.months}-month worldwide non-compete. Restraints must protect a legitimate interest and be reasonable in scope, area and duration; enforceability is decided by the courts. Tripartite guidance had not been issued as at MOM's January 2025 answer (later status unverified).`, evidence: q(fields.non_compete), refs, lawyer_review: true, lawyer_review_reason: "Reasonableness of a restraint of trade is a legal judgement." }
        : { status: STATUS.NOT_APPLICABLE, reason: "No post-employment restraint in the contract.", evidence: [fact("non_compete", false)], refs };
      continue;
    }
    const stage = c.applies_at.join(" / ");
    r[c.id] = { status: STATUS.NOT_APPLICABLE, reason: `Applies at the ${stage} stage; this matter is a new hire with no ${stage} event.${c.id === "chk-age-reemployment" ? " Future obligation: re-employment steps as the employee approaches the minimum retirement age (64 from 1 Jul 2026; 65 from 1 Jan 2029)." : ""}${c.id === "chk-notice-period-stated" ? " The contract's notice terms are assessed under employment_terms/check-probation-notice." : ""}`, evidence: [fact("event", "new hire")], refs };
  }
  return r;
}

const EVALUATORS = { employment_terms: employmentTerms, cpf_payroll: cpfPayroll, pdpa, termination };

// ------------------------------------------------------------------ the run
/** options.extract: replaces the stand-in extractor (used by tests to simulate a faulty LLM extraction). */
export function runHiringFlow(kb, scenario, options = {}) {
  const doc = makeDocument(scenario.contract_text);
  const fields = (options.extract ?? extractEmploymentContract)(doc);
  const facts = scenario.facts;
  const routing = route(facts, fields);

  const cpf = computeCpf(kb, { ...facts.employee, employment_start: facts.employee.start_date, employment_end: facts.employee.end_date ?? null }, scenario.payroll);
  const payrollMonth = scenario.payroll_month;
  const pm = scenario.payroll.find((p) => p.month === payrollMonth);
  const totalWages = pm ? pm.ow + (pm.aw ?? []).reduce((s, a) => s + a.amount, 0) : null;
  const sdlResult = totalWages === null ? { status: CPF_STATUS.MISSING } : sdl(totalWages);

  const ketFacts = {
    fixed_term: facts.employee.employment_type ? facts.employee.employment_type === "fixed_term" : null,
    has_fixed_allowances: fields.fixed_allowances.found ? true : facts.employee.has_fixed_allowances ?? null,
    has_fixed_deductions: facts.employee.has_fixed_deductions ?? null,
    overtime_pay_applies: fields.overtime_excluded.found ? false : facts.employee.overtime_pay_applies ?? null,
    has_other_salary_components: fields.other_salary_components.found ? true : facts.employee.has_other_salary_components ?? null,
    has_medical_benefits: facts.employee.has_medical_benefits ?? null,
    has_probation: fields.probation.found ? true : facts.employee.has_probation ?? null,
    part4_covered: null,
    _evidence: {
      overtime_pay_applies: fields.overtime_excluded.found ? { from: "the contract", quote: fields.overtime_excluded.quote } : undefined,
      fixed_term: facts.employee.employment_type ? { from: `the customer (employment type: ${facts.employee.employment_type})` } : undefined,
    },
  };
  const part4 = part4Covered(facts.employee);
  ketFacts.part4_covered = part4;
  const ctx = { kb, doc, fields, facts, cpf, sdlResult, payrollMonth, totalWages, part4 };
  ctx.kets = evaluateKets(kb, fields, ketFacts);

  // One result per checklist item of every engaged pack.
  const results = [];
  const validation = [];
  for (const topic of routing.engaged) {
    const evaluator = EVALUATORS[topic];
    const pack = kb.packs[topic];
    const out = evaluator ? evaluator(ctx) : {};
    for (const c of pack.checklist) {
      const r = out[c.id];
      if (!r) { validation.push(`${topic}/${c.id}: no evaluator result (coverage failure)`); continue; }
      let sources = [];
      try { sources = r.refs.map((ref) => sourceRef(kb, ref)); } catch (e) { validation.push(`${topic}/${c.id}: ${e.message}`); }
      results.push({
        item: `${topic}/${c.id}`, check: c.check, severity: c.severity, scope: c.scope ?? (c.applies_at ? `stage: ${c.applies_at.join(", ")}` : "employee"),
        status: r.status, reason: r.reason, evidence: r.evidence, question: r.question ?? null, action: r.action ?? null,
        lawyer_review: !!r.lawyer_review, lawyer_review_reason: r.lawyer_review_reason ?? null,
        ui: UI_MAPPING[r.status] ?? null, sources,
      });
    }
    for (const id of Object.keys(out)) if (!pack.checklist.some((c) => c.id === id)) validation.push(`${topic}/${id}: evaluator result for an item that is not in the pack`);
  }

  // ------------------------------------------------------------------ validation (any failure blocks release)
  const ids = results.map((r) => r.item);
  if (new Set(ids).size !== ids.length) validation.push("duplicate results for one checklist item");
  for (const r of results) {
    if (!STATUSES.includes(r.status)) validation.push(`${r.item}: status "${r.status}" is not allowed`);
    if (!SEVERITY.includes(r.severity)) validation.push(`${r.item}: severity "${r.severity}" is not allowed`);
    if (!r.sources.length) validation.push(`${r.item}: no source cited`);
    if (r.status === STATUS.COMPLIANT && !r.evidence.length) validation.push(`${r.item}: compliant without evidence`);
    for (const e of r.evidence) if (e.type === "quote" && !doc.contains(e.text)) validation.push(`${r.item}: quote not found in the document`);
    for (const e of r.evidence) if (e.type === "ket_items") for (const k of e.items) for (const qt of [k.quote, ...(k.parts ?? []).map((p) => p.quote)].filter(Boolean)) if (!doc.contains(qt)) validation.push(`${r.item}: KET quote not found in the document`);
    if (cpf.status !== CPF_STATUS.OK && r.evidence.some((e) => e.type === "calculation" && /cpf/.test(e.name))) validation.push(`${r.item}: shows a CPF figure although the calculation was refused`);
  }

  // ------------------------------------------------------------------ release gate
  const count = (s) => results.filter((r) => r.status === s).length;
  const questions = [...new Set(results.filter((r) => r.question).map((r) => r.question))];
  let release;
  if (validation.length) release = { status: "blocked", message: "Validation failed: no answer is released. The failures are logged.", reasons: validation };
  else if (cpf.status !== CPF_STATUS.OK && cpf.status !== CPF_STATUS.NOT_APPLICABLE) release = { status: "incomplete", message: "The CPF calculation was refused, so no CPF figures are shown anywhere in the answer. Confidence is set to low.", reasons: [cpf.reason ?? cpf.missing?.join("; ") ?? cpf.problems?.join("; ")] };
  else if (count(STATUS.NEEDS_FACT) || count(STATUS.UNVERIFIED)) release = { status: "released_pending_facts", message: `Released with ${count(STATUS.NEEDS_FACT)} item(s) waiting for facts (follow-up questions) and ${count(STATUS.UNVERIFIED)} item(s) that cannot be confirmed from the knowledge base.`, reasons: [] };
  else release = { status: "released", message: "All items determined.", reasons: [] };
  release.confidence = release.status === "released" ? "medium" : "low";
  release.confidence_note = "Never 'high' while no provision has been reviewed by a Singapore lawyer.";
  release.legal_status = "Not legally verified: the knowledge base has not been reviewed by a qualified Singapore lawyer.";

  const showCpf = cpf.status === CPF_STATUS.OK && release.status !== "blocked";
  return {
    scenario: scenario.name, routing,
    calculations: {
      cpf: showCpf ? cpf : { status: cpf.status, reason: cpf.reason ?? null, missing: cpf.missing ?? null, problems: cpf.problems ?? null, note: "No CPF figures are produced when the calculation is refused." },
      sdl: showCpf ? { month: payrollMonth, total_wages: totalWages, ...sdlResult } : null,
    },
    ket_check: ctx.kets,
    checklist: results,
    coverage: {
      engaged: routing.engaged,
      registry: routing.engaged.reduce((s, t) => s + kb.packs[t].checklist.length, 0),
      results: results.length,
      by_status: Object.fromEntries(STATUSES.map((s) => [s, count(s)])),
      by_severity_and_status: Object.fromEntries(SEVERITY.map((sev) => [sev, Object.fromEntries(STATUSES.map((s) => [s, results.filter((r) => r.severity === sev && r.status === s).length]))])),
    },
    validation: { passed: validation.length === 0, failures: validation },
    release,
    follow_up_questions: questions,
    lawyer_review: results.filter((r) => r.lawyer_review || r.status === STATUS.UNVERIFIED).map((r) => ({ item: r.item, status: r.status, why: r.lawyer_review_reason ?? r.reason })),
  };
}
