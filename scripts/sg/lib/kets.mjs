// Key Employment Terms check against MOM's mandatory list (employment_terms/kets-contents). Not production code.
import { STATUS, worst } from "./status.mjs";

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
 * facts: { fixed_term, has_fixed_allowances, has_fixed_deductions, overtime_pay_applies, has_other_salary_components,
 *          has_medical_benefits, has_probation, part4_covered }  — true / false / null (unknown)
 * Returns { status, items: [...] }. One missing applicable item makes the whole KET result "risk".
 */
export function evaluateKets(kb, fields, facts) {
  const prov = kb.packs.employment_terms.provisions.find((p) => p.id === "kets-contents");
  const items = prov.ket_items.map((it) => {
    const base = { n: it.n, item: it.item };
    if (it.optional) {
      const f = fields[ITEM_FIELD[it.key]];
      return { ...base, status: f?.found ? STATUS.COMPLIANT : STATUS.NOT_APPLICABLE, reason: f?.found ? "Stated (optional item)." : "Optional item; not stated.", quote: f?.quote ?? null };
    }
    if (it.applies_when) {
      const fact = facts[it.applies_when];
      if (fact === false) { const ev = facts._evidence?.[it.applies_when]; return { ...base, status: STATUS.NOT_APPLICABLE, reason: `Not applicable (fact ${it.applies_when} = false, from ${ev?.from ?? "the stated facts"}).`, fact: it.applies_when, quote: ev?.quote ?? null }; }
      if (it.key === "overtime_period" || it.key === "overtime_rate") {
        if (fact === null || fact === undefined) return { ...base, status: STATUS.NEEDS_FACT, reason: "Whether overtime pay applies to this employee is not known.", question: "Does overtime pay apply to this employee?" };
        return { ...base, status: STATUS.RISK, reason: "Overtime pay applies but the overtime period and rate are not stated." };
      }
    }
    if (it.parts) {
      const parts = it.parts.map((p) => {
        const f = fields[PART_FIELDS[p].field];
        if (f?.found && p === "outpatient_sick_leave" && /policy/i.test(f.quote)) return { part: PART_FIELDS[p].label, status: STATUS.UNVERIFIED, reason: "Sick leave is mentioned only by reference to company policy, with no entitlement stated. Whether a reference to a policy satisfies item 14 is not stated in the knowledge base (lawyer review).", quote: f.quote };
        if (f?.found) return { part: PART_FIELDS[p].label, status: STATUS.COMPLIANT, quote: f.quote };
        if (p === "rest_day" && facts.part4_covered === false) return { part: PART_FIELDS[p].label, status: STATUS.UNVERIFIED, reason: "Not stated. The employee is not covered by Part 4 (rest-day entitlement); whether MOM's rest-day item still applies to such an employee is not stated in the knowledge base (lawyer review)." };
        return { part: PART_FIELDS[p].label, status: STATUS.RISK, reason: `Not stated, and it applies to this employee.` };
      });
      return { ...base, status: worst(parts.map((p) => p.status)), parts };
    }
    const f = fields[ITEM_FIELD[it.key]];
    if (f?.found) return { ...base, status: STATUS.COMPLIANT, quote: f.quote };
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
