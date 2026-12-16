// Deterministic layer of the Singapore hiring flow (prototype). Not production code.
// routing -> CPF calculations -> KET check -> one result per checklist item -> validation -> release gate.
// Statuses come only from rules; LLM steps (clause extraction, explanations) are not run here.
// Extraction output (from the LLM or the stand-in patterns) passes through verifyExtraction first: the rules see only
// evidence states (verified / reference_only / not_stated / possibly_stated / rejected) and values read from verified
// quotes. Evidence that could not be verified leads to needs_fact, never to "missing", "not applicable" or "compliant".
import { sourceRef } from "./kb.mjs";
import { computeCpf, sdl, CPF_STATUS } from "./cpf.mjs";
import { makeDocument, extractEmploymentContract } from "./extract.mjs";
import { evaluateKets } from "./kets.mjs";
import { verifyExtraction, EVIDENCE_STATE as E } from "./verify-extraction.mjs";
import { compareDurations, FIELD_SPECS } from "./field-specs.mjs";
import { STATUS, STATUSES, SEVERITY, UI_MAPPING, worst } from "./status.mjs";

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

/**
 * Evidence that a rule cannot use as a value: a rejected quote, text the extraction may have missed, or a negative
 * statement ("No rest day is provided"). Every check that tests unsure() first gives needs_fact for these, so none of
 * them can become compliant or "not stated" (risk) by default.
 */
const unsure = (f) => f?.state === E.REJECTED || f?.state === E.POSSIBLY_STATED || f?.state === E.NEGATED || f?.state === E.CONFLICTING || f?.state === E.LAW_REFERENCE;
const unsureReason = (f, label) => (f.state === E.CONFLICTING
  ? `The contract states ${label} in more than one clause, with different values: ${f.conflicts.map((c) => `"${c.quote}"`).join("; ")}. These clauses contradict each other; which applies is not decided here.`
  : f.state === E.REJECTED
  ? `A quote was offered for ${label} but could not be verified (${f.reasons.join("; ")}), so it is not used as evidence.`
  : f.state === E.NEGATED
  ? `The contract states "${f.quote}"${f.qualified ? ", limited to a period or condition" : ""}: a negative statement, not a statement of ${label}.${f.also_stated ? ` The contract also states "${f.also_stated}".` : ""} No legal consequence is drawn from it here.`
  : f.state === E.LAW_REFERENCE
  ? `The contract refers to the law for ${label} (${(f.law_references ?? [f.quote]).map((q) => `"${q}"`).join("; ")})${f.also_stated ? ` and also states it in another clause ("${f.also_stated}")` : " instead of stating it"}. Its legal effect is not decided here.`
  : f.vague
  ? `The contract mentions ${label} without specifying it ("${f.candidate}")${f.also_stated ? ` and specifies it in another clause ("${f.also_stated}")` : ""}.`
  : f.uncertain === "discretionary"
  ? `The contract states ${label} as discretionary or not fixed ("${f.candidate}")${f.also_stated ? ` and also as a fixed entitlement in another clause ("${f.also_stated}")` : ""}; the entitlement is not established by this wording.`
  : f.uncertain === "other_subject"
  ? `The contract mentions ${label} only about carrying forward, encashing or forfeiting it ("${f.candidate}"); the entitlement itself is not stated.`
  : f.conditional
  ? `The contract states ${label} only on a condition ("${f.candidate}"); whether it applies to this employee is not stated.`
  : `The extraction reported ${label} as not stated, but the document contains text that may state it.`);
/** The rule for this check cannot be applied without verified evidence: needs_fact with a question. */
/**
 * Fix C: the KET items and parts still waiting for confirmation (needs_fact or unverified), each with its own question
 * when it has one. A needs_fact item is a fact for the customer; an unverified item is not confirmed by the knowledge
 * base and is for lawyer review (no question is invented for it). Nothing here changes a status.
 */
function pendingKetItems(items) {
  const out = [];
  for (const i of items) {
    for (const e of i.parts ? i.parts : [i]) {
      if (e.status !== STATUS.NEEDS_FACT && e.status !== STATUS.UNVERIFIED) continue;
      const label = `KET item ${i.n} (${i.parts ? e.part : i.item.replace(/ \(.*\)$/, "").toLowerCase()})`;
      out.push({ n: i.n, item: i.item, ...(i.parts ? { part: e.part } : {}), field: e.field ?? i.field ?? null, label, status: e.status, question: e.question ?? null, needs: e.question ? "customer" : "lawyer_review", lawyer_review: !!e.lawyer_review || e.status === STATUS.UNVERIFIED, reason: e.reason });
    }
  }
  return out;
}

const pendingEvidence = (f, label, refs, question) => ({ about: f, status: STATUS.NEEDS_FACT, reason: `${unsureReason(f, label)} The rule cannot be applied until this is confirmed.`, question: question ?? `Please confirm what the contract says about ${label}.`, evidence: f.state === E.LAW_REFERENCE ? (f.statements ?? (f.law_references ?? [f.quote]).map((q) => ({ quote: q }))).map((s) => ({ type: "quote", text: s.quote })) : f.state === E.NEGATED ? (f.statements ? f.statements.map((s) => ({ type: "quote", text: s.quote })) : [{ type: "quote", text: f.quote }, ...(f.also_stated ? [{ type: "quote", text: f.also_stated }] : [])]) : f.state === E.CONFLICTING ? f.conflicts.map((c) => ({ type: "quote", text: c.quote })) : [], refs,
  ...(f.state === E.LAW_REFERENCE ? { lawyer_review: true, lawyer_review_reason: `The contract refers to the law for ${label} instead of stating it${f.also_stated ? " (and also states it in another clause)" : ""}; the effect of such a reference is a legal question.` } : {}),
  ...(f.state === E.NEGATED && f.also_stated ? { lawyer_review: true, lawyer_review_reason: `The contract both states ${label} and states that there is none; which clause applies is a question of contract interpretation.` } : {}),
  ...(f.state === E.CONFLICTING ? { lawyer_review: true, lawyer_review_reason: `Contradictory clauses about ${label}; which clause prevails is a question of contract interpretation (GAPS F13).` } : {}) });
/** A negative statement in the contract sets an applicability fact to false only when the customer has not given it. */
const negatedFact = (f) => f?.state === E.NEGATED && !f.qualified && !f.also_stated;
const fmtDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** KETs in writing no later than 14 days after the start of employment (employment_terms/kets-in-writing). */
function ketTiming(fields, startIso) {
  const f = fields.letter_date;
  const refs = ["employment_terms/kets-in-writing"];
  if (unsure(f)) return pendingEvidence(f, "the date of the letter", refs, "When were the key employment terms given to the employee in writing?");
  if (!f.found || !f.value) return { status: STATUS.NEEDS_FACT, reason: "The date the KETs were issued could not be read from the document.", question: "When were the key employment terms given to the employee in writing?", evidence: [], refs };
  if (!startIso) return { status: STATUS.NEEDS_FACT, reason: `Issued ${fmtDate(f.value)}; the start date is not known, so the 14-day limit cannot be checked.`, question: "What is the employee's start date?", evidence: q(f), refs };
  const days = Math.round((Date.parse(f.value) - Date.parse(startIso)) / 86_400_000);
  const when = days < 0 ? `${-days} days before the ${fmtDate(startIso)} start` : days === 0 ? `on the ${fmtDate(startIso)} start date` : `${days} days after the ${fmtDate(startIso)} start`;
  return days <= 14
    ? { status: STATUS.COMPLIANT, reason: `Issued ${fmtDate(f.value)}, ${when}: within the limit of 14 days after the start.`, evidence: q(f), refs }
    : { status: STATUS.RISK, reason: `Issued ${fmtDate(f.value)}, ${when}: later than 14 days after the start.`, evidence: q(f), refs, action: "Give the KETs in writing no later than 14 days after the start of employment." };
}

/** Sick and hospitalisation leave stated in the contract, against employment_terms/sick-hospitalisation-leave. */
function sickLeave(fields) {
  const op = fields.outpatient_sick_leave, hp = fields.hospitalisation_leave;
  const refs = ["employment_terms/sick-hospitalisation-leave"];
  if (unsure(op)) return pendingEvidence(op, "outpatient sick leave", refs);
  if (unsure(hp)) return pendingEvidence(hp, "hospitalisation leave", refs);
  const days = (f) => (f.state === E.VERIFIED ? f.value : null);
  const opd = days(op), hpd = days(hp);
  const evidence = [...q(op), ...q(hp)];
  const below = [];
  if (opd !== null && opd < 14) below.push(`${opd} days of outpatient sick leave (statutory 14)`);
  if (hpd !== null && hpd < 60) below.push(`${hpd} days of hospitalisation leave (statutory 60, including the outpatient days)`);
  if (below.length) return { status: STATUS.RISK, reason: `The contract states ${below.join(" and ")}, below the statutory entitlement after 6 months' service (pro-rated between 3 and 6 months).`, evidence, refs, action: "State at least the statutory sick and hospitalisation leave." };
  if (opd !== null && hpd !== null) return { status: STATUS.COMPLIANT, reason: `The contract states ${opd} days of outpatient sick leave and ${hpd} days of hospitalisation leave, meeting the statutory 14 and 60 days.`, evidence, refs };
  const describe = (f, label) => `${label}: ${f.state === E.REFERENCE_ONLY ? "mentioned only by reference to a policy, with no entitlement stated" : f.state === E.VERIFIED ? "mentioned without a number of days" : "not stated"}`;
  return { status: STATUS.NEEDS_FACT, reason: `${describe(op, "Outpatient sick leave")}; ${describe(hp, "hospitalisation leave")}. The policy is needed to confirm at least 14 days outpatient and 60 days hospitalisation (full entitlement from 6 months' service, pro-rated from 3 months).`, question: "Please provide the medical leave policy.", evidence, refs };
}

/** Pay within 7 days after the salary period, and itemised payslips (salary-payment-timing, itemised-payslips). */
function payAndPayslips(fields) {
  const pd = fields.pay_day, ps = fields.payslip;
  const refs = ["employment_terms/salary-payment-timing", "employment_terms/itemised-payslips"];
  if (unsure(pd)) return pendingEvidence(pd, "the pay date", refs, "When is salary paid each month?");
  if (!pd.found || pd.value === null) return { status: STATUS.NEEDS_FACT, reason: "Pay date could not be read from the document (fail closed).", question: "When is salary paid each month?", evidence: q(pd), refs: ["employment_terms/salary-payment-timing"] };
  const payslipText = ps.state === E.VERIFIED ? (ps.value?.itemised ? "The contract provides for itemised payslips." : "The contract mentions payslips but does not say they are itemised.") : unsure(ps) ? unsureReason(ps, "payslips") : "No payslip clause found in the contract.";
  const evidence = [...q(pd), ...q(ps)];
  if (pd.value > 7) return { status: STATUS.RISK, reason: `Salary paid by day ${pd.value} of the following month; the limit is 7 days after the end of the salary period. ${payslipText}`, evidence, refs, action: "Pay salary within 7 days after the salary period (December 2026 salary by 7 January 2027) and issue itemised payslips." };
  if (ps.state === E.VERIFIED && ps.value?.itemised) return { status: STATUS.COMPLIANT, reason: `Salary paid by day ${pd.value} of the following month, within 7 days after the salary period. ${payslipText}`, evidence, refs };
  return { status: STATUS.NEEDS_FACT, reason: `Salary paid by day ${pd.value} of the following month, within 7 days after the salary period. ${payslipText} Itemised payslips must be issued with payment or within three working days; the contract does not show this.`, question: "Are itemised payslips issued with each salary payment (or within three working days of it)?", evidence, refs };
}

/** Notice after confirmation: compared as durations; units that cannot be compared without an assumption are needs_fact. */
function noticeCheck(fields) {
  const nf = fields.notice_after_confirmation;
  const refs = ["employment_terms/probation-notice", "termination/notice-contractual"];
  if (unsure(nf)) return pendingEvidence(nf, "the notice period after confirmation", refs);
  if (!nf.found) return { status: STATUS.RISK, reason: "Notice period not stated.", evidence: [], refs: ["employment_terms/probation-notice"] };
  const n = nf.value;
  if (!n) return { status: STATUS.NEEDS_FACT, reason: "A notice clause was found, but the notice period for each party could not be read from it.", question: "What notice must the employee and the Company each give after confirmation?", evidence: q(nf), refs };
  const cmp = compareDurations(n.employee, n.company);
  if (cmp === "equal") return { status: STATUS.COMPLIANT, reason: `Notice equal for both parties (employee ${n.employee.text}, Company ${n.company.text}).`, evidence: q(nf), refs };
  if (cmp === "different") return { status: STATUS.RISK, reason: `Notice after confirmation differs: employee ${n.employee.text}, Company ${n.company.text}. The notice period must be the same for employer and employee.`, evidence: q(nf), refs, action: "Make the notice period the same for both parties." };
  return { status: STATUS.NEEDS_FACT, reason: `Notice is stated in units that cannot be compared without an assumption (employee ${n.employee.text}, Company ${n.company.text}); the knowledge base does not say whether, for example, one month equals four weeks.`, question: "Are the employee's and the Company's notice periods intended to be the same length?", evidence: q(nf), refs };
}

/**
 * The deductions check. The loss-or-damage clause rule and the no-clause result are unchanged. G8: fixed deductions
 * stated in the contract are acknowledged with their exact clauses (description, amount, period), so the check never
 * says no deduction clause was found when one is stated. Whether a fixed deduction may be made is not decided here.
 */
function deductionsCheck(fields) {
  const refs = ["employment_terms/salary-deductions"];
  const fd = fields.fixed_deductions;
  const fixed = fd?.state === E.VERIFIED ? (fd.items ?? (fd.value ?? []).map((v) => ({ ...v, quote: fd.quote }))) : [];
  const quotes = [...new Set(fixed.map((i) => i.quote))];
  const describe = (i) => [i.description ?? "purpose not stated", i.amount !== null && i.amount !== undefined ? "S$" + i.amount.toLocaleString("en-SG") : "amount not stated", i.period ? `per ${i.period}` : null].filter(Boolean).join(", ");
  const fixedText = fixed.length ? `The contract states ${fixed.length === 1 ? "a fixed deduction" : `${fixed.length} fixed deductions`}: ${quotes.map((qt) => `${fixed.filter((i) => i.quote === qt).map(describe).join("; ")} ("${qt}")`).join("; ")}. Whether ${fixed.length === 1 ? "it" : "they"} may be made is a separate legal assessment, not decided here.` : "";
  const fixedReview = fixed.length ? { lawyer_review: true, lawyer_review_reason: "Whether a fixed deduction stated in the contract may be made is a legal question; it is not assessed by this check." } : {};
  const pending = fd && [E.POSSIBLY_STATED, E.REJECTED, E.CONFLICTING].includes(fd.state);
  const pendingText = !pending ? "" : fd.candidate ? `The contract may state a fixed deduction ("${fd.candidate}"); the extraction did not confirm it.` : "A quote offered for a fixed deduction could not be verified; whether the contract states one is not known.";
  const extra = [fixedText, pendingText].filter(Boolean).join(" ");
  const extraEvidence = [...quotes, ...(pending && fd.candidate ? [fd.candidate] : [])].map((t) => ({ type: "quote", text: t }));
  if (unsure(fields.deduction_clause)) return pendingEvidence(fields.deduction_clause, "deductions from salary", refs, "Are any deductions made from salary other than CPF?");
  if (fields.deduction_clause.found) return { status: STATUS.RISK, reason: `Deduction for loss or damage is allowed only after an inquiry and is capped at 25% of one month's salary; the clause states neither limit.${extra ? ` ${extra}` : ""}`, evidence: [...q(fields.deduction_clause), ...extraEvidence], refs, ...fixedReview, action: "Limit the clause to authorised deductions, with the inquiry requirement and the 25% cap." };
  if (fixed.length || pending) return { status: STATUS.NEEDS_FACT, reason: `No deduction clause for loss or damage was found. ${extra}`, question: fixed.length ? "Are any deductions made from salary other than CPF and the fixed deductions stated in the contract?" : "Is a fixed deduction made from salary, and if so, what is it and how much?", evidence: extraEvidence, refs, ...fixedReview };
  return { status: STATUS.NEEDS_FACT, reason: "No deduction clause found; confirm no unauthorised deductions are made.", question: "Are any deductions made from salary other than CPF?", evidence: [], refs };
}

function employmentTerms(ctx) {
  const { fields, facts, kets } = ctx;
  const e = facts.employee;
  const part4 = ctx.part4;
  const timing = ketTiming(fields, e.start_date);
  const ketStatus = worst([kets.status, timing.status]);
  const ketRisk = kets.items.filter((i) => i.status === STATUS.RISK);
  const ketPending = pendingKetItems(kets.items);
  return {
    "check-ea-part4-status": part4 === null ? { status: STATUS.NEEDS_FACT, reason: "Role (manager or not) or basic salary not known, so Part 4 coverage cannot be decided.", question: "Is the employee a manager or executive, and what is the monthly basic salary?", evidence: [], refs: ["employment_terms/ea-part4-thresholds"] } : { status: STATUS.COMPLIANT, reason: `Determined: covered by the Employment Act; ${part4 ? "covered" : "not covered"} by Part 4 (${e.manager ? "manager" : "non-workman"}, basic salary ${money(e.basic_salary)}).`, evidence: [fact("role", e.role), fact("basic_salary", e.basic_salary), ...q(fields.job_title_duties)], refs: ["employment_terms/ea-coverage", "employment_terms/ea-part4-thresholds"] },
    "check-kets": {
      status: ketStatus,
      reason: `${ketRisk.length ? `KETs not compliant: ${ketRisk.map((i) => `item ${i.n} (${i.parts ? i.parts.filter((p) => p.status === STATUS.RISK).map((p) => p.part).join(", ") : i.item})`).join("; ")} missing.` : `KET items: ${kets.status}.`}${ketPending.length ? ` Waiting for confirmation: ${ketPending.map((p) => `${p.label} ${p.status === STATUS.UNVERIFIED ? "not confirmed (lawyer review)" : "needs a fact"}`).join("; ")}.` : ""} Timing: ${timing.reason}`,
      evidence: [{ type: "ket_items", items: kets.items }, ...timing.evidence], refs: [...new Set([...kets.provisions, ...timing.refs])],
      question: timing.question,
      ...(ketPending.length ? { pending_items: ketPending, questions: ketPending.filter((p) => p.question).map((p) => `${p.label}: ${p.question}`) } : {}),
      action: [ketRisk.length ? "Add the missing KET items to the letter or a KET schedule." : null, timing.action].filter(Boolean).join(" ") || undefined,
      lawyer_review: kets.items.some((i) => i.status === STATUS.UNVERIFIED || i.lawyer_review || i.parts?.some((p) => p.status === STATUS.UNVERIFIED || p.lawyer_review)),
    },
    "check-payslips-and-pay-timing": payAndPayslips(fields),
    "check-deductions": deductionsCheck(fields),
    "check-hours-overtime": part4 !== false ? { status: STATUS.NEEDS_FACT, reason: "Part 4 applies; hours and overtime must be checked.", evidence: [], refs: ["employment_terms/hours-of-work", "employment_terms/overtime"] } : { status: STATUS.NOT_APPLICABLE, reason: "Part 4 does not apply (manager, basic salary above $2,600).", evidence: [fact("part4_covered", false), ...q(fields.overtime_excluded)], refs: ["employment_terms/ea-part4-thresholds", "employment_terms/overtime"] },
    "check-rest-day": part4 !== false && fields.rest_day.state === E.NEGATED ? { status: STATUS.NEEDS_FACT, reason: `${part4 === null ? "Part 4 coverage is not known. " : "Part 4 applies. "}The contract states "${fields.rest_day.quote}". The rest-day rule must be checked against how the employee actually works; no conclusion is drawn from the clause here.`, question: "Which day is the employee's rest day, and is the employee asked to work on it?", evidence: [{ type: "quote", text: fields.rest_day.quote }], refs: ["employment_terms/rest-days"], lawyer_review: true, lawyer_review_reason: "The contract states that no rest day is provided. What follows from such a clause for an employee covered by Part 4 is for lawyer review (GAPS F12)." }
      : part4 !== false ? { status: STATUS.NEEDS_FACT, reason: "Part 4 applies; rest day must be checked.", evidence: [], refs: ["employment_terms/rest-days"] } : { status: STATUS.NOT_APPLICABLE, reason: "Part 4 rest-day entitlement does not apply to this employee.", evidence: [fact("part4_covered", false)], refs: ["employment_terms/ea-part4-thresholds", "employment_terms/rest-days"] },
    "check-annual-leave": unsure(fields.annual_leave) ? pendingEvidence(fields.annual_leave, "annual leave", ["employment_terms/annual-leave"], "How many days of annual leave does the employee get?")
      : fields.annual_leave.found && fields.annual_leave.value !== null
      ? { status: fields.annual_leave.value >= 7 ? STATUS.COMPLIANT : STATUS.RISK, reason: `${fields.annual_leave.value} days a year against the 7-day statutory minimum in year 1.`, evidence: q(fields.annual_leave), refs: ["employment_terms/annual-leave"] }
      : fields.annual_leave.found
      ? { status: STATUS.NEEDS_FACT, reason: "Annual leave is mentioned but no number of days is stated, so it cannot be compared with the statutory minimum.", question: "How many days of annual leave does the employee get?", evidence: q(fields.annual_leave), refs: ["employment_terms/annual-leave"] }
      : { status: STATUS.RISK, reason: "Annual leave not stated.", evidence: [], refs: ["employment_terms/annual-leave"] },
    "check-sick-leave": sickLeave(fields),
    "check-public-holidays": { status: STATUS.NEEDS_FACT, reason: "Not mentioned in the letter. The employee is entitled to 11 paid public holidays a year; the handbook is needed to confirm.", question: "Does the employee handbook cover public holidays?", evidence: [], refs: ["employment_terms/public-holidays"] },
    "check-parental-leave": { status: STATUS.NEEDS_FACT, reason: "Not in the letter; the handbook is needed to confirm current maternity, paternity, shared parental and childcare leave.", question: "Please provide the leave section of the employee handbook.", evidence: [], refs: ["employment_terms/paternity-leave", "employment_terms/shared-parental-leave", "employment_terms/childcare-leave"] },
    "check-fwa-policy": { status: STATUS.NEEDS_FACT, reason: "Not assessable from a contract; a written process for flexible-work requests is needed (decision within 2 months).", question: "Does the company have a written process for flexible work arrangement requests?", evidence: [], refs: ["employment_terms/tg-fwar"] },
    "check-fair-employment": { status: STATUS.NEEDS_FACT, reason: "Not assessable from a contract; the job advertisement and hiring process are needed.", question: "Please provide the job advertisement used for this role.", evidence: [], refs: ["employment_terms/tgfep"] },
    "check-probation-notice": noticeCheck(fields),
    "check-worker-classification": { status: STATUS.NOT_APPLICABLE, reason: "Engaged as an employee under a contract of service (letter of employment); no contractor arrangement.", evidence: [fact("engagement", "employee"), ...q(fields.job_title_duties)], refs: ["employment_terms/employee-vs-contractor"] },
  };
}

function cpfPayroll(ctx) {
  const { fields, facts, cpf, sdlResult } = ctx;
  const ok = cpf.status === CPF_STATUS.OK;
  const dec = ok ? cpf.months.find((m) => m.month === ctx.payrollMonth) : null;
  const calcBlocked = (refs) => ({ status: cpf.status === CPF_STATUS.UNSUPPORTED ? STATUS.UNVERIFIED : STATUS.NEEDS_FACT, reason: cpf.status === CPF_STATUS.UNSUPPORTED ? `CPF not calculated: ${cpf.reason} No CPF figures are shown.` : `CPF not calculated: missing ${cpf.missing?.join(", ") ?? cpf.problems?.join(", ")}. No CPF figures are shown.`, question: cpf.missing ? `Please provide: ${cpf.missing.join(", ")}.` : undefined, evidence: [], refs });
  const r = {};
  const cpfStated = fields.employee_cpf_deducted.found || fields.employer_cpf_rate.found;
  r["chk-cpf-eligibility"] = !cpfStated && (unsure(fields.employer_cpf_rate) || unsure(fields.employee_cpf_deducted))
    ? pendingEvidence(unsure(fields.employer_cpf_rate) ? fields.employer_cpf_rate : fields.employee_cpf_deducted, "CPF contributions", ["cpf_payroll/cpf-who-must-contribute"], "Does the contract provide for CPF contributions?")
    : { status: cpfStated ? STATUS.COMPLIANT : STATUS.RISK, reason: `${facts.employee.residency === "PR" ? "Singapore PR" : "Citizen"}: CPF applies; the contract provides for CPF contributions.`, evidence: [fact("residency", facts.employee.residency), ...q(fields.employer_cpf_rate)], refs: ["cpf_payroll/cpf-who-must-contribute"] };
  if (ok) {
    const stated = fields.employer_cpf_rate.value, statutory = dec.rates_pct.employer;
    const rateRefs = ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-age-band-change"];
    r["chk-cpf-rate-age"] = unsure(fields.employer_cpf_rate) ? pendingEvidence(fields.employer_cpf_rate, "the employer CPF rate", rateRefs)
      : fields.employer_cpf_rate.found && stated === null ? { status: STATUS.NEEDS_FACT, reason: "A CPF clause was found but no employer rate could be read from it.", question: "What employer CPF rate does the contract promise?", evidence: q(fields.employer_cpf_rate), refs: rateRefs }
      : fields.employer_cpf_rate.found && stated !== statutory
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
  r["chk-employer-cpf-not-deducted"] = unsure(fields.employee_cpf_deducted) ? pendingEvidence(fields.employee_cpf_deducted, "the CPF deduction", ["cpf_payroll/cpf-rounding"]) : fields.employee_cpf_deducted.found ? { status: STATUS.COMPLIANT, reason: "Clause 7 deducts only the employee's contribution from salary.", evidence: q(fields.employee_cpf_deducted), refs: ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-rounding"] } : { status: STATUS.NEEDS_FACT, reason: "Contract does not say which share is deducted; payslip needed.", evidence: [], refs: ["cpf_payroll/cpf-rounding"] };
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
    "employee-notice": unsure(fields.any_purpose) ? pendingEvidence(fields.any_purpose, "the purposes for using personal data", ["pdpa/employee-personal-data", "pdpa/notification-obligation"]) : fields.any_purpose.found ? { status: STATUS.RISK, reason: "'For any purpose' does not notify specific purposes. Employee data may be used without consent to manage the employment, but the purposes must be notified; other purposes need consent.", evidence: q(fields.any_purpose), refs: ["pdpa/employee-personal-data", "pdpa/notification-obligation"], action: "State the purposes (e.g. payroll, CPF, tax, HR administration)." } : { status: STATUS.NEEDS_FACT, reason: "No purpose notice found in the contract; the HR privacy notice is needed.", question: "Please provide the employee privacy notice.", evidence: [], refs: ["pdpa/employee-personal-data"] },
    "nric-collection-justified": unsure(fields.nric_clause) ? pendingEvidence(fields.nric_clause, "collection of the NRIC", ["pdpa/nric-advisory-guidelines"], "Does the Company collect or keep a copy of the employee's NRIC?") : fields.nric_clause.found ? { status: STATUS.NEEDS_FACT, reason: "The contract collects a copy of the NRIC. Collection is allowed where required by law or for high-fidelity identity verification; the contract gives no reason.", question: "What is the legal basis for keeping a copy of the NRIC?", evidence: q(fields.nric_clause), refs: ["pdpa/nric-advisory-guidelines"], lawyer_review: true, lawyer_review_reason: "Whether employment-related laws require the employer to keep an NRIC copy is not in the knowledge base." } : { status: STATUS.NOT_APPLICABLE, reason: "No NRIC collection in the contract.", evidence: [fact("nric_clause", false)], refs: ["pdpa/nric-advisory-guidelines"] },
    "employee-data-retention": unsure(fields.retention_clause) ? pendingEvidence(fields.retention_clause, "retention of personal data", ["pdpa/retention-limitation-obligation"]) : fields.retention_clause.found ? { status: STATUS.RISK, reason: "Keeping personal data 'indefinitely' conflicts with the duty to stop retaining data once the purpose and legal or business need end.", evidence: q(fields.retention_clause), refs: ["pdpa/retention-limitation-obligation"], action: "Replace 'indefinitely' with retention for as long as needed for employment, legal and business purposes." } : { status: STATUS.NEEDS_FACT, reason: "Retention of employee data not addressed in the contract.", evidence: [], refs: ["pdpa/retention-limitation-obligation"] },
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
      const nc = fields.non_compete.value;
      r[c.id] = unsure(fields.non_compete) ? pendingEvidence(fields.non_compete, "a post-employment restraint", refs, "Does the contract restrict the employee's work after employment ends?")
        : fields.non_compete.found
        ? { status: STATUS.RISK, reason: `${nc ? `${nc.months}-month${nc.worldwide ? " worldwide" : ""} non-compete` : "Post-employment restraint (duration not read)"}. Restraints must protect a legitimate interest and be reasonable in scope, area and duration; enforceability is decided by the courts. Tripartite guidance had not been issued as at MOM's January 2025 answer (later status unverified).`, evidence: q(fields.non_compete), refs, lawyer_review: true, lawyer_review_reason: "Reasonableness of a restraint of trade is a legal judgement." }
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
/**
 * Output check (the backstop): runs on the final results, after the rules. Any failure blocks release.
 * Quotes are normally verified at intake (verifyExtraction); this catches any quote that reaches the output another way.
 */
export function validateResults(doc, results, cpf) {
  const validation = [];
  const ids = results.map((r) => r.item);
  if (new Set(ids).size !== ids.length) validation.push("duplicate results for one checklist item");
  for (const r of results) {
    if (!STATUSES.includes(r.status)) validation.push(`${r.item}: status "${r.status}" is not allowed`);
    if (!SEVERITY.includes(r.severity)) validation.push(`${r.item}: severity "${r.severity}" is not allowed`);
    if (!r.sources.length) validation.push(`${r.item}: no source cited`);
    if (r.status === STATUS.COMPLIANT && !r.evidence.length) validation.push(`${r.item}: compliant without evidence`);
    for (const e of r.evidence) if (e.type === "quote" && !doc.contains(e.text)) validation.push(`${r.item}: quote not found in the document`);
    for (const e of r.evidence) if (e.type === "ket_items") for (const k of e.items) for (const qt of [k.quote, k.candidate_quote, ...(k.conflicts ?? []).map((c) => c.quote), ...(k.parts ?? []).flatMap((p) => [p.quote, p.candidate_quote, ...(p.conflicts ?? []).map((c) => c.quote)])].filter(Boolean)) if (!doc.contains(qt)) validation.push(`${r.item}: KET quote not found in the document`);
    if (cpf.status !== CPF_STATUS.OK && r.evidence.some((e) => e.type === "calculation" && /cpf/.test(e.name))) validation.push(`${r.item}: shows a CPF figure although the calculation was refused`);
  }
  return validation;
}

// ------------------------------------------------------------------ derived lists (shared by the pipeline and the checks)

/**
 * Follow-up questions: each check's question and each KET item's own question (Fix C), labelled with its item. One
 * question per contract field: where a KET item already asks about a field, a check waiting on the same field does
 * not ask again (both stay in confirmation_needed). Exact duplicates are dropped (case and spacing ignored).
 */
export function buildFollowUps(results) {
  const ketAsked = new Set(results.flatMap((r) => (r.pending_items ?? []).filter((p) => p.question && p.field).map((p) => p.field)));
  const seen = new Set();
  return results.flatMap((r) => [r.about_field && ketAsked.has(r.about_field) ? null : r.question, ...(r.questions ?? [])]).filter((q) => {
    if (!q) return false;
    const key = q.toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What needs confirmation, one entry per item: checks waiting for a fact or not confirmed, and KET items or parts. */
export function buildConfirmationNeeded(results) {
  return results.flatMap((r) => [
    ...((r.status === STATUS.NEEDS_FACT || r.status === STATUS.UNVERIFIED) && (r.question || !r.pending_items?.length) ? [{ item: r.item, status: r.status, question: r.question ?? null, needs: r.status === STATUS.UNVERIFIED ? "lawyer_review" : r.question ? "customer" : "review", lawyer_review: !!r.lawyer_review || r.status === STATUS.UNVERIFIED }] : []),
    ...(r.pending_items ?? []).map((p) => ({ item: `${r.item} / ${p.label}`, status: p.status, question: p.question, needs: p.needs, lawyer_review: p.lawyer_review })),
  ]);
}

export const buildLawyerReview = (results) => results.filter((r) => r.lawyer_review || r.status === STATUS.UNVERIFIED).map((r) => ({ item: r.item, status: r.status, why: r.lawyer_review_reason ?? r.reason }));

// ------------------------------------------------------------------ consistency checks (Fix D)

/**
 * The intake check's own evidence for contradictions, per field: G3 conflicts (different values in different clauses)
 * and Fix A / G1 statements of an item together with a statement that there is none. Also the fields whose evidence is
 * a negative statement. The checks below compare the output with this reference.
 */
export function referenceFromFields(fields) {
  const conflicts = {}, negated = new Set(), rejected = [];
  for (const [name, f] of Object.entries(fields)) {
    if (f.state === E.REJECTED && f.offered_quote) rejected.push({ field: name, quote: f.offered_quote });
    if (f.extraction_rejected?.quote) rejected.push({ field: name, quote: f.extraction_rejected.quote });
    if (f.state === E.CONFLICTING) conflicts[name] = { kind: "conflicting", quotes: f.conflicts.map((c) => c.quote) };
    if (f.state === E.LAW_REFERENCE && f.statements) conflicts[name] = { kind: "law_reference_and_stated", quotes: f.statements.map((x) => x.quote) };
    if (f.state === E.NEGATED) {
      negated.add(name);
      if (f.also_stated) conflicts[name] = { kind: "stated_and_negated", quotes: f.statements ? f.statements.map((x) => x.quote) : [f.quote, f.also_stated] };
    }
  }
  return { conflicts, negated, rejected };
}

/** The same reference read from a finished output (the intake log), for checking an output after it was produced. */
export function referenceFromOutput(out) {
  const conflicts = {}, negated = new Set();
  const log = out.extraction_check.log ?? [];
  const rejected = (out.internal_audit?.extraction_log ?? []).filter((e) => e.rejected_quote).map((e) => ({ field: e.field, quote: e.rejected_quote }));
  for (const [name, f] of Object.entries(out.extraction_check.fields)) {
    const last = (event) => log.findLast((e) => e.field === name && e.event === event);
    if (f.state === "law_reference") { const e = last("law_reference"); if (e?.statements) conflicts[name] = { kind: "law_reference_and_stated", quotes: e.statements.map((x) => x.quote) }; }
    if (f.state === "conflicting") { const e = last("conflicting"); if (e) conflicts[name] = { kind: "conflicting", quotes: e.conflicts.map((c) => c.quote) }; }
    if (f.state === "negated") {
      negated.add(name);
      const sn = last("stated_and_negated"), ns = last("negated_and_stated");
      if (sn) conflicts[name] = { kind: "stated_and_negated", quotes: sn.statements.map((x) => x.quote) };
      else if (ns) conflicts[name] = { kind: "stated_and_negated", quotes: [ns.quote, ns.also_stated] };
    }
  }
  return { conflicts, negated, rejected };
}

const KB_TEXT = new WeakMap();
/** All text in the knowledge base, whitespace-normalised (cached per knowledge base). */
export function kbTextOf(kb) {
  if (!KB_TEXT.has(kb)) { const parts = []; const walk = (v) => { if (typeof v === "string") parts.push(norm(v)); else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x); }; walk(kb); KB_TEXT.set(kb, parts.join("\n")); }
  return KB_TEXT.get(kb);
}

const norm = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
/** The same clause: equal, or one contains the other and is at least 60% of its length (a clause heading may be attached). */
const sameClause = (a, b) => { const x = norm(a), y = norm(b); if (x === y) return true; const [s, l] = x.length < y.length ? [x, y] : [y, x]; return s.length >= 0.6 * l.length && l.includes(s); };
const QUOTED = /"([^"]{12,})"/g;
const quotedIn = (text) => [...String(text ?? "").matchAll(QUOTED)].map((m) => m[1]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Consistency of a result set (Fix D). out: { reference, ket_check, checklist, follow_up_questions, confirmation_needed,
 * lawyer_review, release?, validation? }. Returns failure messages; an empty list means consistent. Checks evidence and
 * consistency only: no legal rule is applied here.
 */
export function validateConsistency(doc, out) {
  const fail = [];
  const results = out.checklist;
  const { conflicts: ref, negated } = out.reference;
  const kets = results.find((r) => r.item === "employment_terms/check-kets");
  const ketItems = kets?.evidence.find((e) => e.type === "ket_items")?.items ?? [];

  // KET items and parts: contradicted or negative evidence is never compliant; a conflict keeps every clause, needs a
  // fact and keeps lawyer review.
  for (const i of ketItems) {
    for (const e of i.parts ? i.parts.map((p) => ({ ...p, n: i.n })) : [i]) {
      const where = `KET item ${i.n}${e.part ? ` (${e.part})` : ""}`;
      if ((e.conflicts?.length || e.negated) && e.status === STATUS.COMPLIANT) fail.push(`${where}: compliant on conflicting or negative evidence`);
      if (e.conflicts) {
        if (e.conflicts.length < 2) fail.push(`${where}: conflict evidence reduced to fewer than two clauses`);
        if (e.status !== STATUS.NEEDS_FACT) fail.push(`${where}: conflict not needs_fact`);
        if (e.lawyer_review !== true) fail.push(`${where}: conflict without lawyer review`);
      }
      const r = e.field && ref[e.field];
      if (r && e.status !== STATUS.NOT_APPLICABLE || r && e.conflicts) {
        if (e.status !== STATUS.NEEDS_FACT) fail.push(`${where}: the contract contradicts itself on ${e.field} but the item is ${e.status}`);
        if (e.lawyer_review !== true) fail.push(`${where}: contradiction on ${e.field} without lawyer review`);
        for (const q of r.quotes) if (!(e.conflicts ?? []).some((c) => sameClause(c.quote, q))) fail.push(`${where}: conflicting clause missing from the item`);
      }
      if (r && e.status === STATUS.NOT_APPLICABLE) fail.push(`${where}: the contract contradicts itself on ${e.field} but the item is not_applicable`);
      if (e.field && negated.has(e.field) && e.status === STATUS.COMPLIANT) fail.push(`${where}: compliant on a negative statement`);
    }
    if (i.parts && i.status !== worst(i.parts.map((p) => p.status))) fail.push(`KET item ${i.n}: status does not match its parts`);
    // G8: when fixed deductions are listed, the deductions check may not say that no deduction clause was found.
    if (i.field === "fixed_deductions" && i.items?.length) {
      const d = results.find((r) => r.item === "employment_terms/check-deductions");
      if (d && /No deduction clause found/.test(d.reason ?? "")) fail.push("check-deductions: says no deduction clause was found, but fixed deductions are stated");
      if (d && !i.items.every((it) => (d.evidence ?? []).some((e) => e.text === it.quote))) fail.push("check-deductions: a stated fixed deduction is missing from the evidence");
    }
    // G7: listed items (fixed allowances). Each must be read from its own clause, which is in the document, with the
    // same name, amount and period; none of the quoted clause's items may be missing.
    if (i.items) {
      const parse = FIELD_SPECS[i.field]?.parse;
      const strip = ({ quote, ...rest }) => rest;
      const sameItem = (a, b) => JSON.stringify(strip(a)) === JSON.stringify(strip(b)); // every key but the clause (G8: deductions too)
      for (const it of i.items) {
        if (!it.quote || !doc.locate(it.quote)) { fail.push(`KET item ${i.n}: listed item "${it.name ?? it.description ?? "item"}" has no clause in the document`); continue; }
        if (!(parse?.(it.quote) ?? []).some((v) => sameItem(v, it))) fail.push(`KET item ${i.n}: listed item "${it.name ?? it.description ?? "item"}" does not match its clause`);
      }
      // A value read from the quoted clause must be listed; keys it leaves empty (a fragment without the description) may be filled from the clause.
      const covers = (it, v) => Object.entries(v).every(([k, x]) => x === null || x === undefined || JSON.stringify(it[k]) === JSON.stringify(x));
      for (const v of (i.quote && parse?.(i.quote)) || []) if (!i.items.some((it) => covers(it, v))) fail.push(`KET item ${i.n}: an item stated in the quoted clause is missing from the list`);
    }
  }

  // Checks: a check on a contradicted field keeps every clause, needs a fact and keeps lawyer review; no compliant
  // check rests on a contradicted clause or on a negative statement.
  const refQuotes = Object.entries(ref).flatMap(([field, r]) => r.quotes.map((q) => ({ field, q })));
  for (const r of results) {
    const quotes = r.evidence.filter((e) => e.type === "quote").map((e) => e.text);
    const c = r.about_field && ref[r.about_field];
    if (c) {
      if (r.status !== STATUS.NEEDS_FACT) fail.push(`${r.item}: the contract contradicts itself on ${r.about_field} but the check is ${r.status}`);
      if (r.lawyer_review !== true) fail.push(`${r.item}: contradiction on ${r.about_field} without lawyer review`);
      for (const q of c.quotes) if (!quotes.some((t) => sameClause(t, q))) fail.push(`${r.item}: conflicting clause missing from the evidence`);
    }
    if (r.about_field && negated.has(r.about_field) && r.status === STATUS.COMPLIANT) fail.push(`${r.item}: compliant on a negative statement`);
    if (r.status === STATUS.COMPLIANT) for (const { field, q } of refQuotes) if (quotes.some((t) => sameClause(t, q))) { fail.push(`${r.item}: compliant on a clause the contract contradicts (${field})`); break; }
  }

  // Quotes inside reasons, questions and actions are in the document word for word. Quoted labels taken from the
  // knowledge base (an age band such as "above 55 to 60") are allowed when the knowledge base text is given.
  const texts = [
    ...results.flatMap((r) => [r.reason, r.lawyer_review_reason, r.question, r.action, ...(r.questions ?? [])].map((t) => [r.item, t])),
    ...ketItems.flatMap((i) => [i, ...(i.parts ?? [])].flatMap((e) => [e.reason, e.question].map((t) => [`KET item ${i.n}`, t]))),
    ...(out.follow_up_questions ?? []).map((t) => ["follow_up_questions", t]),
  ];
  for (const [where, t] of texts) for (const q of quotedIn(t)) if (!doc.contains(q) && !(out.kbText && out.kbText.includes(norm(q)))) fail.push(`${where}: quoted text not found in the document`);

  // KET status, check-kets and the derived lists agree with the results.
  if (kets && out.ket_check) {
    if (!same(out.ket_check.items, ketItems)) fail.push("KET items in ket_check and in check-kets differ");
    if (out.ket_check.status !== worst(ketItems.map((i) => i.status))) fail.push("ket_check status does not match its items");
    if (worst([kets.status, out.ket_check.status]) !== kets.status) fail.push("check-kets is less severe than its KET items");
    const pending = pendingKetItems(ketItems);
    if (!same(kets.pending_items ?? [], pending)) fail.push("check-kets pending items do not match the KET items");
    const lr = ketItems.some((i) => i.status === STATUS.UNVERIFIED || i.lawyer_review || i.parts?.some((p) => p.status === STATUS.UNVERIFIED || p.lawyer_review));
    if (lr && kets.lawyer_review !== true) fail.push("check-kets lost the lawyer review its KET items need");
  }
  if (out.follow_up_questions && !same(out.follow_up_questions, buildFollowUps(results))) fail.push("follow_up_questions do not match the results");
  if (out.confirmation_needed && !same(out.confirmation_needed, buildConfirmationNeeded(results))) fail.push("confirmation_needed does not match the results");
  if (out.lawyer_review && !same(out.lawyer_review, buildLawyerReview(results))) fail.push("lawyer_review list does not match the results");
  if (out.release) {
    const pendingCount = results.filter((r) => r.status === STATUS.NEEDS_FACT || r.status === STATUS.UNVERIFIED).length;
    if (out.release.status === "released" && pendingCount) fail.push("release says all items are determined, but items are waiting for facts or review");
    if (out.validation?.failures?.length && out.release.status !== "blocked") fail.push("validation failed but the answer is released");
  }
  // Rejected quotes (Fix E). Text the intake check rejected and that is not in the document (invented) appears nowhere
  // in the customer-facing output. Text that is in the document but was offered for the wrong item may still appear
  // as verified evidence for another item, never attributed to the item it was rejected for (the customer log).
  for (const { field, quote } of out.reference.rejected ?? []) {
    const q = norm(quote);
    if (!q) continue;
    if (!doc.contains(quote) && q.length >= 12) {
      const sections = { ket_check: out.ket_check, checklist: results, follow_up_questions: out.follow_up_questions, confirmation_needed: out.confirmation_needed, lawyer_review: out.lawyer_review, extraction_log: out.extraction_log, release: out.release };
      for (const [name, v] of Object.entries(sections)) if (v && norm(JSON.stringify(v).replace(/\\"/g, '"')).includes(q)) fail.push(`${name}: shows a rejected quote (${field}) that is not in the document`);
    }
    for (const e of out.extraction_log ?? []) if (e.field === field && (e.rejected_quote || e.rejected_context || ((e.event === "rejected" || e.event === "conflicting") && e.quote && sameClause(e.quote, quote)))) { fail.push(`extraction_check.log: shows the rejected quote for ${field}`); break; }
  }
  return [...new Set(fail)];
}

/** The intake log as shown to customers: rejected quotes and their clause withheld (kept in internal_audit). */
export function customerSafeLog(log) {
  return log.map((e) => {
    if (!e.rejected_quote && !e.rejected_context) return e;
    const { rejected_quote, rejected_context, ...rest } = e;
    return { ...rest, rejected_quote_withheld: true };
  });
}

/** The output without its internal sections: what a customer may be shown. */
export function customerView(out) {
  const { internal_audit, ...view } = out;
  return view;
}

/** Checks a finished output (e.g. one read back from storage): the result checks and the consistency checks. */
export function validateOutput(doc, out, kb = null) {
  return [...validateResults(doc, out.checklist, out.calculations.cpf), ...validateConsistency(doc, { ...out, extraction_log: out.extraction_check?.log, reference: referenceFromOutput(out), kbText: kb ? kbTextOf(kb) : null })];
}

/** options.extract: replaces the stand-in extractor (used by tests and the model evaluation to supply LLM-style output). */
export function runHiringFlow(kb, scenario, options = {}) {
  const doc = makeDocument(scenario.contract_text);
  const patterns = extractEmploymentContract(doc);
  const raw = options.extract ? options.extract(doc) : patterns;
  // Intake check: only evidence states and values read from verified quotes reach the rules.
  const extraction = verifyExtraction(doc, raw, { detector: patterns });
  const fields = extraction.fields;
  const fieldName = new Map(Object.entries(fields).map(([k, f]) => [f, k]));
  const facts = scenario.facts;
  const routing = route(facts, fields);

  const cpf = computeCpf(kb, { ...facts.employee, employment_start: facts.employee.start_date, employment_end: facts.employee.end_date ?? null }, scenario.payroll);
  const payrollMonth = scenario.payroll_month;
  const pm = scenario.payroll.find((p) => p.month === payrollMonth);
  const totalWages = pm ? pm.ow + (pm.aw ?? []).reduce((s, a) => s + a.amount, 0) : null;
  const sdlResult = totalWages === null ? { status: CPF_STATUS.MISSING } : sdl(totalWages);

  const ketFacts = {
    fixed_term: facts.employee.employment_type ? facts.employee.employment_type === "fixed_term" : null,
    has_fixed_allowances: fields.fixed_allowances.found ? true : facts.employee.has_fixed_allowances ?? (negatedFact(fields.fixed_allowances) ? false : null),
    has_fixed_deductions: facts.employee.has_fixed_deductions ?? (negatedFact(fields.fixed_deductions) ? false : null),
    overtime_pay_applies: fields.overtime_excluded.found ? false : facts.employee.overtime_pay_applies ?? null,
    has_other_salary_components: fields.other_salary_components.found ? true : facts.employee.has_other_salary_components ?? null,
    has_medical_benefits: facts.employee.has_medical_benefits ?? (negatedFact(fields.medical_benefits) ? false : null),
    has_probation: fields.probation.found || fields.probation.state === E.CONFLICTING ? true : facts.employee.has_probation ?? (negatedFact(fields.probation) ? false : null),
    part4_covered: null,
    _evidence: {
      overtime_pay_applies: fields.overtime_excluded.found ? { from: "the contract", quote: fields.overtime_excluded.quote } : undefined,
      // A fact read from a negative statement in the contract, used only when the customer did not give it.
      ...Object.fromEntries([["has_fixed_allowances", "fixed_allowances"], ["has_fixed_deductions", "fixed_deductions"], ["has_medical_benefits", "medical_benefits"], ["has_probation", "probation"]]
        .filter(([k, fld]) => (facts.employee[k] ?? null) === null && negatedFact(fields[fld]) && !fields[fld].found)
        .map(([k, fld]) => [k, { from: "the contract (a statement that there is none)", quote: fields[fld].quote }])),
      fixed_term: facts.employee.employment_type ? { from: `the customer (employment type: ${facts.employee.employment_type})` } : undefined,
    },
  };
  const part4 = part4Covered(facts.employee);
  ketFacts.part4_covered = part4;
  const ctx = { kb, doc, fields, facts, cpf, sdlResult, payrollMonth, totalWages, part4 };
  ctx.kets = evaluateKets(kb, fields, ketFacts);

  // One result per checklist item of every engaged pack.
  const results = [];
  const coverage = [];
  for (const topic of routing.engaged) {
    const evaluator = EVALUATORS[topic];
    const pack = kb.packs[topic];
    const out = evaluator ? evaluator(ctx) : {};
    for (const c of pack.checklist) {
      const r = out[c.id];
      if (!r) { coverage.push(`${topic}/${c.id}: no evaluator result (coverage failure)`); continue; }
      let sources = [];
      try { sources = r.refs.map((ref) => sourceRef(kb, ref)); } catch (e) { coverage.push(`${topic}/${c.id}: ${e.message}`); }
      results.push({
        item: `${topic}/${c.id}`, check: c.check, severity: c.severity, scope: c.scope ?? (c.applies_at ? `stage: ${c.applies_at.join(", ")}` : "employee"),
        status: r.status, reason: r.reason, evidence: r.evidence, question: r.question ?? null, action: r.action ?? null,
        lawyer_review: !!r.lawyer_review, lawyer_review_reason: r.lawyer_review_reason ?? null,
        ...(r.pending_items ? { pending_items: r.pending_items, questions: r.questions } : {}),
        ...(r.about && fieldName.has(r.about) ? { about_field: fieldName.get(r.about) } : {}),
        ui: UI_MAPPING[r.status] ?? null, sources,
      });
    }
    for (const id of Object.keys(out)) if (!pack.checklist.some((c) => c.id === id)) coverage.push(`${topic}/${id}: evaluator result for an item that is not in the pack`);
  }

  // ------------------------------------------------------------------ validation (any failure blocks release)
  const validation = [...coverage, ...validateResults(doc, results, cpf)];

  // ------------------------------------------------------------------ release gate
  const count = (s) => results.filter((r) => r.status === s).length;
  // Customer-facing intake log (Fix E): rejected quotes (possibly invented text) and their clause are withheld; the
  // full log, with every rejected quote, stays in internal_audit.
  const customerLog = customerSafeLog(extraction.log);
  const questions = buildFollowUps(results);
  const confirmationNeeded = buildConfirmationNeeded(results);
  const lawyerReview = buildLawyerReview(results);
  // Consistency (Fix D): the derived lists, KET statuses and conflict evidence must agree with the results and with
  // the intake check's own evidence. Any failure blocks release like any other validation failure.
  validation.push(...validateConsistency(doc, { reference: referenceFromFields(fields), kbText: kbTextOf(kb), extraction_log: customerLog, ket_check: ctx.kets, checklist: results, follow_up_questions: questions, confirmation_needed: confirmationNeeded, lawyer_review: lawyerReview }));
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
    internal_audit: { audience: "internal", note: "Internal audit only: not for customers. Holds the full intake log, including quotes the intake check rejected (labelled rejected_quote), which may be text the model invented.", extraction_log: extraction.log },
    extraction_check: { summary: extraction.summary, log: customerLog, fields: Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, { state: f.state, ...(f.reasons ? { reasons: f.reasons } : {}) }])) },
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
    confirmation_needed: confirmationNeeded,
    lawyer_review: lawyerReview,
  };
}
