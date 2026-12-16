// Key Employment Terms check against MOM's mandatory list (employment_terms/kets-contents). Not production code.
//
// Input fields must come from verifyExtraction (verify-extraction.mjs). Each carries an evidence state; the rules
// below decide every item status from that state plus the item's applicability. Evidence existing is not the same
// as compliance: a verified quote means "the document states this item", which is what kets-contents requires;
// leave stated only by reference to a policy stays unverified (lawyer review), and evidence that could not be
// verified is needs_fact, never "missing". The extractor's own opinion of an item is never read.
import { STATUS, worst } from "./status.mjs";
import { isVerified, EVIDENCE_STATE as E } from "./verify-extraction.mjs";

const PART_FIELDS = {
  daily_hours: { label: "daily working hours", field: "daily_hours" },
  days_per_week: { label: "number of working days per week", field: "days_per_week" },
  rest_day: { label: "rest day", field: "rest_day" },
  annual_leave: { label: "annual leave", field: "annual_leave" },
  outpatient_sick_leave: { label: "outpatient sick leave", field: "outpatient_sick_leave" },
  hospitalisation_leave: { label: "hospitalisation leave", field: "hospitalisation_leave" },
};
const ITEM_FIELD = {
  employer_name: "employer_name", employee_name: "employee_name", job_title_duties: "job_title_duties", start_date: "start_date",
  duration: "fixed_term_end", salary_period: "salary_period", basic_salary: "basic_salary", fixed_allowances: "fixed_allowances",
  fixed_deductions: "fixed_deductions", overtime_period: null, overtime_rate: null, other_salary_components: "other_salary_components",
  medical_benefits: "medical_benefits", probation: "probation", notice: "notice_after_confirmation", place_of_work: "place_of_work",
};

/**
 * G4: the contract refers to the law instead of stating the item. Alone: unverified (whether a reference to the law
 * satisfies the item is not stated in the knowledge base; lawyer review). With a clause that states it: needs_fact with
 * lawyer review, both clauses kept. The legal effect of the reference is not decided.
 */
function lawReferenceResult(f, label, n) {
  const refs = (f.law_references ?? [f.quote]).map((q) => `"${q}"`).join("; ");
  if (f.statements) return { status: STATUS.NEEDS_FACT, reason: `The contract states ${label} (${f.statements.filter((s) => s.kind === "positive").map((s) => `"${s.quote}"`).join("; ")}) and, in another clause, refers to the law for it (${refs}). Whether they agree is not decided here (lawyer review).`, question: `The contract states a ${label} and also refers to the law for it. Which ${label} applies to this employee?`, quote: f.quote, conflicts: f.statements, law_reference: true, lawyer_review: true };
  return { status: STATUS.UNVERIFIED, reason: `The contract refers to the law instead of stating the ${label} (${refs}). Whether a reference to the law satisfies item ${n} is not stated in the knowledge base (lawyer review).`, quote: f.quote, law_reference: true, lawyer_review: true };
}

/** needs_fact for evidence that exists in some form but could not be verified (rejected or possibly stated). */
function unconfirmed(f, label) {
  if (f.vague) return { status: STATUS.NEEDS_FACT, reason: `The contract mentions ${label} without specifying it ("${f.candidate}")${f.also_stated ? `, and in another clause specifies it ("${f.also_stated}")` : ""}. This wording is not evidence of ${label}, and ${label} is not assumed.`, question: `The contract does not specify ${label} ("${f.candidate}"). What is ${label} for this employee?`, candidate_quote: f.candidate };
  if (f.uncertain === "discretionary") return { status: STATUS.NEEDS_FACT, reason: `The contract states ${label} as discretionary or not fixed ("${f.candidate}")${f.also_stated ? `, and in another clause as a fixed entitlement ("${f.also_stated}")` : ""}. The entitlement is not established by this wording, so it is not evidence of it.`, question: `The contract states ${label} as discretionary or not fixed. What ${label} entitlement does this employee have?`, candidate_quote: f.candidate };
  if (f.uncertain === "other_subject") return { status: STATUS.NEEDS_FACT, reason: `The contract mentions ${label} only in a clause about carrying forward, encashing or forfeiting it ("${f.candidate}"). The entitlement itself is not stated, so this is not evidence of it.`, question: `The contract does not state the ${label} entitlement (it mentions only carrying forward, encashing or forfeiting it). What ${label} entitlement does this employee have?`, candidate_quote: f.candidate };
  if (f.conditional) return { status: STATUS.NEEDS_FACT, reason: `The contract states ${label} only on a condition ("${f.candidate}"). Whether the condition is met for this employee is not stated, so this is not evidence that it is provided.`, question: `The contract states ${label} only on a condition. Does it apply to this employee, and what is it?`, candidate_quote: f.candidate };
  const reason = f.state === E.REJECTED
    ? `A quote was offered for ${label} but could not be verified (${f.reasons.join("; ")}), so it is not used as evidence. Whether the document states it is not known.`
    : `The extraction reported ${label} as not stated, but the document contains text that may state it. Whether the document states it is not known.`;
  // A rejected quote never goes into the results (it stays in the intake log). A candidate found by the deterministic
  // patterns is in the document word for word, so it may be shown to help the person confirm.
  return { status: STATUS.NEEDS_FACT, reason, question: `Please confirm where the contract states ${label}.`, ...(f.state === E.POSSIBLY_STATED ? { candidate_quote: f.candidate } : {}) };
}
const isUnconfirmed = (f) => f?.state === E.REJECTED || f?.state === E.POSSIBLY_STATED;

/**
 * Contradictory clauses (G3): the field is stated in more than one clause with different values. needs_fact with
 * lawyer review; every clause and value is kept; which clause prevails is not decided.
 */
function conflictResult(f, label) {
  const list = f.conflicts.map((c) => `"${c.quote}"`).join("; ");
  return { status: STATUS.NEEDS_FACT, reason: `The contract states ${label} in more than one clause, with different values: ${list}. Which clause applies is not decided here (lawyer review).`, question: `The contract gives different ${label} in different clauses. Which applies to this employee?`, conflicts: f.conflicts, lawyer_review: true };
}

/**
 * A negative statement ("No rest day is provided"). It is never "stated" for the KET item. Limited to a period
 * ("during probation"), it leaves the rest unknown: needs_fact. Unlimited, whether a statement that there is none
 * satisfies the item is not in the knowledge base: unverified (lawyer review). No legal consequence is drawn.
 */
function negatedResult(f, label, n) {
  if (f.also_stated) {
    const conflicts = f.statements ?? [{ kind: "negative", quote: f.quote, value: null }, { kind: "positive", quote: f.also_stated, value: null }];
    const list = (k) => conflicts.filter((c) => c.kind === k).map((c) => `"${c.quote}"`).join("; ");
    return { status: STATUS.NEEDS_FACT, reason: `The contract states ${label} (${list("positive")}) and also states that there is none (${list("negative")}). Neither is used; which applies is not decided here (lawyer review).`, question: `The contract contains both a statement of ${label} and a statement that there is none. Which applies to this employee?`, quote: f.quote, negated: true, conflicts, lawyer_review: true };
  }
  if (f.qualified) return { status: STATUS.NEEDS_FACT, reason: `The contract states "${f.quote}", which is limited to a period or condition; what applies outside it is not stated.`, question: `What is the employee's ${label} entitlement outside the period stated in the contract?`, quote: f.quote, negated: true };
  return { status: STATUS.UNVERIFIED, reason: `The contract states "${f.quote}": a negative statement, not a statement of ${label}. Whether this satisfies item ${n} is not stated in the knowledge base (lawyer review).`, quote: f.quote, negated: true };
}

/**
 * facts: { fixed_term, has_fixed_allowances, has_fixed_deductions, overtime_pay_applies, has_other_salary_components,
 *          has_medical_benefits, has_probation, part4_covered }  — true / false / null (unknown)
 * Returns { status, items: [...] }. One missing applicable item makes the whole KET result "risk".
 */
export function evaluateKets(kb, fields, facts) {
  if (!isVerified(fields)) throw new Error("evaluateKets needs fields from verifyExtraction: unverified extraction output cannot reach the rules.");
  const prov = kb.packs.employment_terms.provisions.find((p) => p.id === "kets-contents");
  const items = prov.ket_items.map((it) => {
    // field: the extraction field the item is read from (Fix C: lets follow-up questions be asked once per field).
    const base = { n: it.n, item: it.item, ...(ITEM_FIELD[it.key] && !it.parts ? { field: ITEM_FIELD[it.key] } : {}) };
    if (it.optional) {
      const f = fields[ITEM_FIELD[it.key]];
      if (f.state === E.VERIFIED) return { ...base, status: STATUS.COMPLIANT, reason: "Stated (optional item).", quote: f.quote };
      if (f.state === E.NEGATED) return { ...base, status: STATUS.NOT_APPLICABLE, reason: `Optional item; the contract states "${f.quote}".`, quote: f.quote, negated: true };
      return { ...base, status: STATUS.NOT_APPLICABLE, reason: isUnconfirmed(f) ? "Optional item; a quote was offered but could not be verified, and the item is optional." : "Optional item; not stated.", quote: null };
    }
    if (it.applies_when) {
      const fact = facts[it.applies_when];
      // The contract both states the item and states there is none (Fix A): decided before any applicability fact, so
      // a contradictory contract can never make the item not_applicable.
      const own = ITEM_FIELD[it.key] ? fields[ITEM_FIELD[it.key]] : null;
      if (own?.state === E.NEGATED && own.also_stated) return { ...base, ...negatedResult(own, it.item.replace(/ \(.*\)$/, "").toLowerCase(), it.n) };
      if (fact === false) { const ev = facts._evidence?.[it.applies_when]; return { ...base, status: STATUS.NOT_APPLICABLE, reason: `Not applicable (fact ${it.applies_when} = false, from ${ev?.from ?? "the stated facts"}).`, fact: it.applies_when, quote: ev?.quote ?? null }; }
      if (it.key === "overtime_period" || it.key === "overtime_rate") {
        if (fact === null || fact === undefined) return { ...base, status: STATUS.NEEDS_FACT, reason: "Whether overtime pay applies to this employee is not known.", question: "Does overtime pay apply to this employee?" };
        return { ...base, status: STATUS.RISK, reason: "Overtime pay applies but the overtime period and rate are not stated." };
      }
    }
    if (it.parts) {
      const parts = it.parts.map((p) => ({ field: PART_FIELDS[p].field, ...(() => {
        const label = PART_FIELDS[p].label;
        const f = fields[PART_FIELDS[p].field];
        if (f.state === E.VERIFIED) return { part: label, status: STATUS.COMPLIANT, quote: f.quote };
        if (f.state === E.REFERENCE_ONLY) return { part: label, status: STATUS.UNVERIFIED, reason: `${label[0].toUpperCase() + label.slice(1)} is mentioned only by reference to a policy, with no entitlement stated. Whether a reference to a policy satisfies item ${it.n} is not stated in the knowledge base (lawyer review).`, quote: f.quote };
        if (f.state === E.CONFLICTING) return { part: label, ...conflictResult(f, label) };
        if (f.state === E.NEGATED) return { part: label, ...negatedResult(f, label, it.n) };
        if (isUnconfirmed(f)) return { part: label, ...unconfirmed(f, label) };
        if (p === "rest_day" && facts.part4_covered === false) return { part: label, status: STATUS.UNVERIFIED, reason: "Not stated. The employee is not covered by Part 4 (rest-day entitlement); whether MOM's rest-day item still applies to such an employee is not stated in the knowledge base (lawyer review)." };
        return { part: label, status: STATUS.RISK, reason: `Not stated, and it applies to this employee.` };
      })() }));
      return { ...base, status: worst(parts.map((p) => p.status)), parts };
    }
    const f = fields[ITEM_FIELD[it.key]];
    if (f.state === E.LAW_REFERENCE) return { ...base, ...lawReferenceResult(f, it.item.replace(/ \(.*\)$/, "").toLowerCase(), it.n) };
    if (f.state === E.VERIFIED || f.state === E.REFERENCE_ONLY) return { ...base, status: STATUS.COMPLIANT, quote: f.quote, ...(f.items ? { items: f.items } : {}) };
    if (f.state === E.CONFLICTING) return { ...base, ...conflictResult(f, it.item.replace(/ \(.*\)$/, "").toLowerCase()) };
    if (f.state === E.NEGATED) {
      const label = it.item.replace(/ \(.*\)$/, "").toLowerCase();
      // Reached only when the applicability fact is not false (false returns not_applicable above).
      if (it.applies_when && facts[it.applies_when] === true) return { ...base, status: STATUS.NEEDS_FACT, reason: `The contract states "${f.quote}", but the facts provided say ${it.applies_when.replace(/_/g, " ")}. The two disagree.`, question: `The contract says there are no ${label}, but the facts provided say there are. Which is correct?`, quote: f.quote, negated: true };
      return { ...base, ...negatedResult(f, label, it.n) };
    }
    if (isUnconfirmed(f)) return { ...base, ...unconfirmed(f, it.item.replace(/ \(.*\)$/, "").toLowerCase()) };
    if (it.applies_when) {
      const fact = facts[it.applies_when];
      if (fact === null || fact === undefined) return { ...base, status: STATUS.NEEDS_FACT, reason: `Not stated. Whether it applies is unknown (${it.applies_when.replace(/_/g, " ")}).`, question: QUESTIONS[it.applies_when] ?? `Please confirm: ${it.applies_when.replace(/_/g, " ")}?` };
    }
    return { ...base, status: STATUS.RISK, reason: "Not stated, and it applies to this employee." };
  });
  const status = worst(items.map((i) => i.status));
  return { status, items, missing: items.filter((i) => i.status === STATUS.RISK).map((i) => i.n), provisions: ["employment_terms/kets-contents", "employment_terms/kets-in-writing"] };
}

const QUESTIONS = {
  has_fixed_deductions: "Are any fixed deductions made from this employee's salary every month (for example accommodation or loan repayments)? If so, the KETs must state them.",
  has_medical_benefits: "Does the company provide this employee with medical insurance, medical or dental benefits? If so, the KETs must state them.",
  fixed_term: "Is this a fixed-term contract? If so, the KETs must state its duration.",
};
