// Synthetic contract variation tests (prototype). Run: npm run test:sg
//
// Each case changes one clause of the fictional Harbourline Analytics contract (llm-eval/documents.mjs, COMPLETE
// variant), supplies the answer an extraction model might give ({found, quote} for one field), and states:
//   - the evidence state expected from the intake check (verify-extraction.mjs), and the value read from the quote;
//   - the status expected from the existing deterministic rules (kets.mjs, pipeline.mjs).
// Evidence and status are asserted separately: a verified quote is not proof of compliance.
//
// Cases marked `todo` describe the expected behaviour for a known gap (G1-G8 in docs/sg/GAPS.md, section D/F).
// Their assertions run and are reported, but do not fail the suite until the gap is fixed. Where a case raises a
// legal question, the expected status is the conservative one and the question is listed in GAPS.md section F;
// no legal answer is assumed here. Fictional parties only; no real employee or customer data.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { loadKb } from "../lib/kb.mjs";
import { normalise, makeDocument, extractEmploymentContract } from "../lib/extract.mjs";
import { verifyExtraction, checkQuote } from "../lib/verify-extraction.mjs";
import { validateResults, validateOutput, customerView } from "../lib/pipeline.mjs";
import { FIELD_SPECS } from "../lib/field-specs.mjs";
import { runHiringFlow } from "../lib/pipeline.mjs";
import { DOCS, scenarioFor, COMPLETE } from "../llm-eval/documents.mjs";

const kb = loadKb();
const BASE = normalise(COMPLETE);

// Clauses of the base contract that the cases replace.
const HOURS = "Normal working hours are Monday to Friday, 9.00 am to 6.00 pm, with a one-hour lunch break.";
const REST = "Your rest day is Sunday.";
const NOTICE = "After confirmation, you may resign by giving one (1) month's written notice, and the Company may terminate your employment by giving two (2) weeks' notice or salary in lieu.";
const SALARY = "Your basic salary is S$9,200 per month.";
const ALLOWANCE = "You will also receive a fixed monthly transport allowance of S$300.";
const PAY = "Salary will be paid by the 10th of the following month.";
const DEDUCTION = "The Company may deduct from your salary any loss or damage to Company property caused by you.";
const LAW = "This letter is governed by the laws of Singapore.";
const START = "Your employment starts on 1 December 2026.";
const ANNUAL = "You are entitled to 14 days of paid annual leave per calendar year, pro-rated in the year of joining.";
const MEDICAL = "You are covered by the Company's group insurance and medical benefits.";
const PART4 = { manager: false, basic_salary: 2_400 }; // a non-manager below $2,600: covered by Part 4
const said = (quote) => ({ found: true, quote });
const notStated = { found: false, quote: null };
const bothParties = (d) => `After confirmation, either party may terminate this employment by giving ${d} notice.`;

/**
 * id, title, replace: [[from, to]], field, model: the extraction answer for that field, facts: employee facts,
 * expect: { state, value, ket: { n, status | not, part }, check: { id, status | not, reasonNot }, quoteAbsentFromOutput },
 * todo: gap and expected behaviour (asserted, reported, not yet failing the suite).
 */
const CASES = [
  // ------------------------------------------------------------------ 1. Working hours (KET item 6, daily hours)
  { id: "W1", title: "'9am-6pm'", replace: [[HOURS, "Normal working hours are Monday to Friday, 9am-6pm."]], field: "daily_hours", model: said("9am-6pm"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } }, // fixed by G6 remaining (was todo: rejected today as too short (7 characters); the time range is specific enough). Expectations unchanged.
  { id: "W2", title: "24-hour '09:00 to 18:00'", replace: [[HOURS, "Normal working hours are Monday to Friday, 09:00 to 18:00."]], field: "daily_hours", model: said("09:00 to 18:00"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } }, // fixed by G6 remaining (was todo: the field rule requires am/pm). Expectations unchanged.
  { id: "W3", title: "'8 hours a day'", replace: [[HOURS, "You will work 8 hours a day, Monday to Friday."]], field: "daily_hours", model: said("You will work 8 hours a day"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } },
  { id: "W4", title: "weekly hours only ('44 hours a week')", replace: [[HOURS, "You will work 44 hours a week, Monday to Friday."]], field: "daily_hours", model: said("You will work 44 hours a week"), expect: { state: "rejected", ket: { n: 6, part: "daily working hours", status: "needs_fact" } } },
  { id: "W5a", title: "'normal office hours', model quotes it", replace: [[HOURS, "You will work normal office hours, Monday to Friday."]], field: "daily_hours", model: said("You will work normal office hours"), expect: { ket: { n: 6, part: "daily working hours", status: "needs_fact" } } },
  { id: "W5b", title: "'normal office hours', model says not stated", replace: [[HOURS, "You will work normal office hours, Monday to Friday."]], field: "daily_hours", model: notStated, expect: { ket: { n: 6, part: "daily working hours", status: "needs_fact" } } }, // fixed by the vague-term round (was todo: risk today; the same contract must give needs_fact whatever the model answers (legal question F8)). Expectations unchanged.
  { id: "W6", title: "hours missing", replace: [[HOURS, "You will work Monday to Friday."]], field: "daily_hours", model: notStated, expect: { state: "not_stated", ket: { n: 6, part: "daily working hours", status: "risk" } } },
  { id: "W7", title: "'9.00 a.m. to 6.00 p.m.'", replace: [[HOURS, "Normal working hours are Monday to Friday, 9.00 a.m. to 6.00 p.m."]], field: "daily_hours", model: said("9.00 a.m. to 6.00 p.m."), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } },
  { id: "W8", title: "'between 9 am and 6 pm'", replace: [[HOURS, "You will work between 9 am and 6 pm, Monday to Friday."]], field: "daily_hours", model: said("between 9 am and 6 pm"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } }, // fixed by G6 remaining (was todo: 'between ... and' not recognised). Expectations unchanged.
  { id: "W9a", title: "'at times to be agreed', model quotes it", replace: [[HOURS, "Normal working hours are Monday to Friday, at times to be agreed with your manager."]], field: "daily_hours", model: said("at times to be agreed with your manager"), expect: { ket: { n: 6, part: "daily working hours", status: "needs_fact" } } },
  { id: "W9b", title: "'at times to be agreed', model says not stated", replace: [[HOURS, "Normal working hours are Monday to Friday, at times to be agreed with your manager."]], field: "daily_hours", model: notStated, expect: { ket: { n: 6, part: "daily working hours", status: "needs_fact" } } }, // fixed by the vague-term round (was todo: risk today; must match W9a (legal question F8)). Expectations unchanged.
  { id: "W10", title: "'9:00am to 6:00pm'", replace: [[HOURS, "Normal working hours are Monday to Friday, 9:00am to 6:00pm."]], field: "daily_hours", model: said("9:00am to 6:00pm"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } },
  { id: "W11", title: "'9 am to 6 pm'", replace: [[HOURS, "Normal working hours are Monday to Friday, 9 am to 6 pm."]], field: "daily_hours", model: said("9 am to 6 pm"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } },

  // ------------------------------------------------------------------ 2. Notice period (KET item 17, check-probation-notice)
  { id: "N1", title: "either party, 1 week", replace: [[NOTICE, bothParties("one week's")]], field: "notice_after_confirmation", model: said(bothParties("one week's")), expect: { state: "verified", value: { employee: { n: 1, unit: "week" }, company: { n: 1, unit: "week" } }, ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "compliant" } } },
  { id: "N2", title: "either party, 1 month", replace: [[NOTICE, bothParties("one (1) month's")]], field: "notice_after_confirmation", model: said(bothParties("one (1) month's")), expect: { state: "verified", value: { employee: { n: 1, unit: "month" }, company: { n: 1, unit: "month" } }, ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "compliant" } } },
  { id: "N3", title: "either party, 30 days", replace: [[NOTICE, bothParties("30 days'")]], field: "notice_after_confirmation", model: said(bothParties("30 days'")), expect: { state: "verified", value: { employee: { n: 30, unit: "day" }, company: { n: 30, unit: "day" } }, ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "compliant" } } },
  { id: "N4", title: "either party, 2 months", replace: [[NOTICE, bothParties("two (2) months'")]], field: "notice_after_confirmation", model: said(bothParties("two (2) months'")), expect: { state: "verified", value: { employee: { n: 2, unit: "month" }, company: { n: 2, unit: "month" } }, ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "compliant" } } },
  { id: "N5", title: "employee 30 days, Company 1 month (not comparable without an assumption)", replace: [[NOTICE, "After confirmation, you may resign by giving 30 days' notice, and the Company may terminate your employment by giving one month's notice."]], field: "notice_after_confirmation", model: said("After confirmation, you may resign by giving 30 days' notice, and the Company may terminate your employment by giving one month's notice."), expect: { state: "verified", value: { employee: { n: 30, unit: "day" }, company: { n: 1, unit: "month" } }, ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "needs_fact" } } },
  { id: "N6", title: "employee 1 week, Company 1 month (certainly different)", replace: [[NOTICE, "After confirmation, you may resign by giving one week's notice, and the Company may terminate your employment by giving one month's notice."]], field: "notice_after_confirmation", model: said("After confirmation, you may resign by giving one week's notice, and the Company may terminate your employment by giving one month's notice."), expect: { state: "verified", ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "risk" } } },
  { id: "N7", title: "'from either side' wording", replace: [[NOTICE, "After confirmation, one month's written notice is required from either side."]], field: "notice_after_confirmation", model: said("After confirmation, one month's written notice is required from either side."), expect: { state: "verified", value: { employee: { n: 1, unit: "month" }, company: { n: 1, unit: "month" } }, ket: { n: 17, status: "compliant" }, check: { id: "employment_terms/check-probation-notice", status: "compliant" } } }, // fixed by G6 remaining (was todo: 'either side' not recognised, so the periods are not read (needs_fact today)). Expectations unchanged.
  { id: "N8a", title: "contract silent on notice after confirmation", replace: [[NOTICE, ""]], field: "notice_after_confirmation", model: notStated, expect: { state: "not_stated", ket: { n: 17, status: "risk" }, check: { id: "employment_terms/check-probation-notice", status: "risk" } } }, // legal question F11 on the check's label
  { id: "N8b", title: "silent, model quotes the probation notice instead", replace: [[NOTICE, ""]], field: "notice_after_confirmation", model: said("During probation, either party may terminate this employment by giving one (1) day's notice."), expect: { state: "rejected", ket: { n: 17, status: "needs_fact" }, check: { id: "employment_terms/check-probation-notice", status: "needs_fact" } } }, // fixed by G2 (was todo: accepted today as the notice after confirmation (compliant); a probation clause must not be used for this field)
  { id: "N9a", title: "contradictory clauses, model quotes clause 11", replace: [[LAW, `${bothParties("two (2) months'").replace("After confirmation, either", "Either")} ${LAW}`]], field: "notice_after_confirmation", model: said(NOTICE), expect: { ket: { n: 17, status: "needs_fact" }, check: { id: "employment_terms/check-probation-notice", status: "needs_fact" } } }, // fixed by G3 (was todo: risk today; two clauses give different notice, so needs_fact whichever is quoted (legal question F13)). KET 17 changed from compliant to needs_fact by the user's G3 decision (conflicting values: the KET item is needs_fact with lawyer review, never compliant); the notice-check expectation is unchanged.
  { id: "N9b", title: "contradictory clauses, model quotes the later clause", replace: [[LAW, `${bothParties("two (2) months'").replace("After confirmation, either", "Either")} ${LAW}`]], field: "notice_after_confirmation", model: said("Either party may terminate this employment by giving two (2) months' notice."), expect: { ket: { n: 17, status: "needs_fact" }, check: { id: "employment_terms/check-probation-notice", status: "needs_fact" } } }, // fixed by G3 (was todo: compliant today; must match N9a (legal question F13)). KET 17 changed from compliant to needs_fact by the user's G3 decision (conflicting values: the KET item is needs_fact with lawyer review, never compliant); the notice-check expectation is unchanged.
  { id: "N10", title: "'as provided in the Employment Act'", replace: [[NOTICE, "After confirmation, notice of termination shall be as provided in the Employment Act."]], field: "notice_after_confirmation", model: said("After confirmation, notice of termination shall be as provided in the Employment Act."), expect: { ket: { n: 17, status: "unverified" }, check: { id: "employment_terms/check-probation-notice", status: "needs_fact" } } }, // fixed by G4 (was todo: KET item 17 compliant today; a reference to the law is read like a policy reference (legal question F9)). Expectations unchanged.
  { id: "N11", title: "employee 4 weeks, Company 1 month (not comparable without an assumption)", replace: [[NOTICE, "After confirmation, you may resign by giving four (4) weeks' notice, and the Company may terminate your employment by giving one (1) month's notice."]], field: "notice_after_confirmation", model: said("After confirmation, you may resign by giving four (4) weeks' notice, and the Company may terminate your employment by giving one (1) month's notice."), expect: { state: "verified", check: { id: "employment_terms/check-probation-notice", status: "needs_fact" } } },
  { id: "N12", title: "either party, 1 month or salary in lieu", replace: [[NOTICE, "After confirmation, either party may terminate this employment by giving one (1) month's notice or salary in lieu."]], field: "notice_after_confirmation", model: said("After confirmation, either party may terminate this employment by giving one (1) month's notice or salary in lieu."), expect: { state: "verified", check: { id: "employment_terms/check-probation-notice", status: "compliant" } } },

  // ------------------------------------------------------------------ 3. Rest day (KET item 6, rest day; check-rest-day)
  { id: "R1", title: "Saturday", replace: [[REST, "Your rest day is Saturday."]], field: "rest_day", model: said("Your rest day is Saturday."), expect: { state: "verified", ket: { n: 6, part: "rest day", status: "compliant" } } },
  { id: "R2", title: "Wednesday", replace: [[REST, "Your rest day is Wednesday."]], field: "rest_day", model: said("Your rest day is Wednesday."), expect: { state: "verified", ket: { n: 6, part: "rest day", status: "compliant" } } },
  { id: "R3", title: "indirect: 'not required to work on Sundays'", replace: [[REST, "You are not required to work on Sundays."]], field: "rest_day", model: said("You are not required to work on Sundays."), expect: { state: "rejected", ket: { n: 6, part: "rest day", status: "needs_fact" } } },
  { id: "R4", title: "'Sunday is your day off'", replace: [[REST, "Sunday is your day off."]], field: "rest_day", model: said("Sunday is your day off."), expect: { state: "verified", ket: { n: 6, part: "rest day", status: "compliant" } } },
  { id: "R5a", title: "no rest day, manager outside Part 4", replace: [[REST, ""]], field: "rest_day", model: notStated, expect: { state: "not_stated", ket: { n: 6, part: "rest day", status: "unverified" }, check: { id: "employment_terms/check-rest-day", status: "not_applicable" } } },
  { id: "R5b", title: "no rest day, Part 4 employee", replace: [[REST, ""]], field: "rest_day", model: notStated, facts: PART4, expect: { state: "not_stated", ket: { n: 6, part: "rest day", status: "risk" }, check: { id: "employment_terms/check-rest-day", status: "needs_fact" } } },
  { id: "R6a", title: "'No rest day is provided', manager outside Part 4", replace: [[REST, "No rest day is provided."]], field: "rest_day", model: said("No rest day is provided."), expect: { state: "negated", ket: { n: 6, part: "rest day", status: "unverified" } } }, // fixed by G1 (was todo: verified and compliant today; a negative statement is not a stated rest day (legal question F12))
  { id: "R6b", title: "'No rest day is provided', Part 4 employee", replace: [[REST, "No rest day is provided."]], field: "rest_day", model: said("No rest day is provided."), facts: PART4, expect: { state: "negated", ket: { n: 6, part: "rest day", status: "unverified" }, check: { id: "employment_terms/check-rest-day", not: "compliant" } } }, // fixed by G1 (was todo: compliant today; status for a Part 4 employee awaits legal review (F12), never compliant)
  { id: "R7", title: "'rest days are Saturday and Sunday'", replace: [[REST, "Your rest days are Saturday and Sunday."]], field: "rest_day", model: said("Your rest days are Saturday and Sunday."), expect: { state: "verified", ket: { n: 6, part: "rest day", status: "compliant" } } }, // fixed by G6 remaining (was todo: plural 'rest days' not recognised). Expectations unchanged.
  { id: "R8", title: "'off-days'", replace: [[REST, "Your off-days are Saturdays and Sundays."]], field: "rest_day", model: said("Your off-days are Saturdays and Sundays."), expect: { state: "verified", ket: { n: 6, part: "rest day", status: "compliant" } } }, // fixed by G6 remaining (was todo: plural 'off-days' not recognised). Expectations unchanged.

  // ------------------------------------------------------------------ 4. Salary, allowances, deductions (KET items 8, 9, 10)
  { id: "S1", title: "monthly basic salary", field: "basic_salary", model: said(SALARY), expect: { state: "verified", value: 9_200, ket: { n: 8, status: "compliant" } } },
  { id: "S2", title: "annual basic salary: status", replace: [[SALARY, "Your basic salary is S$110,400 per annum."]], field: "basic_salary", model: said("Your basic salary is S$110,400 per annum."), expect: { state: "verified", ket: { n: 8, status: "compliant" } } },
  { id: "S2v", title: "annual basic salary: value keeps the period", replace: [[SALARY, "Your basic salary is S$110,400 per annum."]], field: "basic_salary", model: said("Your basic salary is S$110,400 per annum."), expect: { value: { amount: 110_400, period: "year" } } }, // fixed by G7 (was todo: the value is a bare number today (110400); the period is lost). Expectations unchanged.
  { id: "S3", title: "'annual salary' without 'basic'", replace: [[SALARY, "Your annual salary is S$110,400."]], field: "basic_salary", model: said("Your annual salary is S$110,400."), expect: { state: "rejected", ket: { n: 8, status: "needs_fact" } } },
  { id: "S4", title: "'SGD 9,200'", replace: [[SALARY, "Your basic salary is SGD 9,200 per month."]], field: "basic_salary", model: said("Your basic salary is SGD 9,200 per month."), expect: { state: "verified", ket: { n: 8, status: "compliant" } } }, // fixed by G6 remaining (was todo: 'SGD' currency not recognised). Expectations unchanged.
  { id: "S5", title: "two fixed allowances: status", replace: [[ALLOWANCE, "You will also receive a fixed monthly transport allowance of S$300 and a fixed housing allowance of S$500."]], field: "fixed_allowances", model: said("You will also receive a fixed monthly transport allowance of S$300 and a fixed housing allowance of S$500."), expect: { state: "verified", ket: { n: 9, status: "compliant" } } },
  { id: "S5v", title: "two fixed allowances: both values read", replace: [[ALLOWANCE, "You will also receive a fixed monthly transport allowance of S$300 and a fixed housing allowance of S$500."]], field: "fixed_allowances", model: said("You will also receive a fixed monthly transport allowance of S$300 and a fixed housing allowance of S$500."), expect: { value: [{ name: "transport allowance", amount: 300 }, { name: "housing allowance", amount: 500 }] } }, // fixed by G7 (was todo: only the first allowance is read today). Expectations unchanged.
  { id: "S6", title: "allowances without an amount", replace: [[ALLOWANCE, "You will receive allowances as determined by the Company from time to time."]], field: "fixed_allowances", model: said("You will receive allowances as determined by the Company from time to time."), expect: { state: "rejected", ket: { n: 9, status: "needs_fact" } } },
  { id: "S7", title: "'S$ 9,200' with a space", replace: [[SALARY, "Your basic salary is S$ 9,200 per month."]], field: "basic_salary", model: said("Your basic salary is S$ 9,200 per month."), expect: { state: "verified", value: 9_200, ket: { n: 8, status: "compliant" } } },
  { id: "D1", title: "fixed deduction with an amount: status", replace: [[DEDUCTION, "S$300 will be deducted from your salary each month for staff accommodation."]], field: "fixed_deductions", model: said("S$300 will be deducted from your salary each month for staff accommodation."), facts: { has_fixed_deductions: null }, expect: { state: "verified", ket: { n: 10, status: "compliant" }, check: { id: "employment_terms/check-deductions", status: "needs_fact" } } },
  { id: "D1r", title: "fixed deduction with an amount: deductions check acknowledges it", replace: [[DEDUCTION, "S$300 will be deducted from your salary each month for staff accommodation."]], field: "fixed_deductions", model: said("S$300 will be deducted from your salary each month for staff accommodation."), facts: { has_fixed_deductions: null }, expect: { check: { id: "employment_terms/check-deductions", status: "needs_fact", reasonNot: /No deduction clause found/ } } }, // fixed by G8 (was todo: the reason says 'No deduction clause found' although a fixed deduction is stated). Expectations unchanged.
  { id: "D2", title: "fixed deduction without an amount", replace: [[DEDUCTION, "A fixed monthly deduction will be made for your staff loan repayment."]], field: "fixed_deductions", model: said("A fixed monthly deduction will be made for your staff loan repayment."), facts: { has_fixed_deductions: null }, expect: { state: "verified", ket: { n: 10, status: "compliant" } } }, // legal question F10: must the amount be stated?
  { id: "D3", title: "variable deduction offered as fixed", replace: [[DEDUCTION, "Deductions will be made for unpaid leave taken."]], field: "fixed_deductions", model: said("Deductions will be made for unpaid leave taken."), facts: { has_fixed_deductions: null }, expect: { state: "rejected", ket: { n: 10, status: "needs_fact" } } },
  { id: "D4", title: "'may deduct S$200 each month'", replace: [[DEDUCTION, "The Company may deduct S$200 each month for parking."]], field: "fixed_deductions", model: said("The Company may deduct S$200 each month for parking."), facts: { has_fixed_deductions: null }, expect: { state: "rejected", ket: { n: 10, status: "needs_fact" } } },
  { id: "D5", title: "'Monthly deductions: none.'", replace: [[DEDUCTION, "Monthly deductions: none."]], field: "fixed_deductions", model: said("Monthly deductions: none."), facts: { has_fixed_deductions: null }, expect: { state: "negated", ket: { n: 10, status: "not_applicable" } } }, // fixed by G1 (was todo: verified and compliant today; a stated 'none' should set the fact, as 'not entitled to overtime pay' does for items 11 and 12)

  // ------------------------------------------------------------------ 5. Evidence verification
  { id: "E1", title: "exact quote: evidence, not compliance", field: "pay_day", model: said(PAY), expect: { state: "verified", value: 10, check: { id: "employment_terms/check-payslips-and-pay-timing", status: "risk" } } },
  { id: "E2", title: "em dash in the document; hyphen, double space and tab in the quote", replace: [[HOURS, "Normal working hours are Monday to Friday, 9.00 am — 6.00 pm."]], field: "daily_hours", model: said("9.00 am  -\t6.00 pm"), expect: { state: "verified", ket: { n: 6, part: "daily working hours", status: "compliant" } } },
  { id: "E3", title: "field named without its value ('paid monthly')", replace: [[PAY, "Salary will be paid monthly."]], field: "pay_day", model: said("Salary will be paid monthly."), expect: { state: "verified", value: null, check: { id: "employment_terms/check-payslips-and-pay-timing", status: "needs_fact" } } },
  { id: "E4", title: "annual leave by reference to a policy", replace: [[ANNUAL, "Annual leave is granted under the Company's leave policy."]], field: "annual_leave", model: said("Annual leave is granted under the Company's leave policy."), expect: { state: "reference_only", value: null, ket: { n: 14, part: "annual leave", status: "unverified" }, check: { id: "employment_terms/check-annual-leave", status: "needs_fact" } } },
  { id: "E5", title: "fabricated quote", field: "pay_day", model: said("Salary will be paid by the 5th of the following month."), expect: { state: "rejected", check: { id: "employment_terms/check-payslips-and-pay-timing", status: "needs_fact" }, quoteAbsentFromOutput: "paid by the 5th of the following month" } },
  { id: "E6", title: "quote stitched with '...'", field: "pay_day", model: said("Salary will be paid ... by the 10th of the following month."), expect: { state: "rejected", check: { id: "employment_terms/check-payslips-and-pay-timing", status: "needs_fact" } } },
  { id: "E7a", title: "two pay dates, model quotes the 7th", replace: [[LAW, `Notwithstanding clause 4, salary will be paid by the 7th of the following month. ${LAW}`]], field: "pay_day", model: said("salary will be paid by the 7th of the following month."), expect: { check: { id: "employment_terms/check-payslips-and-pay-timing", status: "needs_fact", reasonMatch: /different|conflict|contradict/i } } }, // fixed by G3 (was todo: the conflict is not detected; the result depends on the quote (legal question F13)).
  { id: "E7b", title: "two pay dates, model quotes the 10th", replace: [[LAW, `Notwithstanding clause 4, salary will be paid by the 7th of the following month. ${LAW}`]], field: "pay_day", model: said(PAY), expect: { check: { id: "employment_terms/check-payslips-and-pay-timing", status: "needs_fact" } } }, // fixed by G3 (was todo: risk today; must match E7a (legal question F13)).
  { id: "E8", title: "negated annual leave during probation", replace: [[ANNUAL, "You are not entitled to paid annual leave during probation."]], field: "annual_leave", model: said("You are not entitled to paid annual leave during probation."), expect: { state: "negated", ket: { n: 14, part: "annual leave", status: "needs_fact" }, check: { id: "employment_terms/check-annual-leave", status: "needs_fact" } } }, // fixed by G1 (was todo: annual-leave part compliant today; a negative statement is not stated leave (legal question F14))
  { id: "E9", title: "quote with changed case", field: "pay_day", model: said("salary will be paid by the 10th of the following month."), expect: { state: "rejected", check: { id: "employment_terms/check-payslips-and-pay-timing", status: "needs_fact" } } },
  { id: "E10", title: "curly apostrophe and non-breaking space in the quote only", field: "annual_leave", model: said("You are entitled to 14 days of paid annual leave per calendar year, pro-rated in the year of joining."), expect: { state: "verified", value: 14, ket: { n: 14, part: "annual leave", status: "compliant" }, check: { id: "employment_terms/check-annual-leave", status: "compliant" } } },
  { id: "E11", title: "curly apostrophe in the quote, straight in the document", field: "notice_after_confirmation", model: said(NOTICE.replace(/'/g, "’")), expect: { state: "verified", check: { id: "employment_terms/check-probation-notice", status: "risk" } } },

  // ------------------------------------------------------------------ 6. Missing and ambiguous information
  { id: "M1", title: "start date genuinely missing", replace: [[START, ""]], field: "start_date", model: notStated, expect: { state: "not_stated", ket: { n: 4, status: "risk" } } },
  { id: "M2a", title: "start date 'to be confirmed', model quotes it", replace: [[START, "Your employment will start on a date to be confirmed."]], field: "start_date", model: said("Your employment will start on a date to be confirmed."), expect: { ket: { n: 4, status: "needs_fact" } } },
  { id: "M2b", title: "start date 'to be confirmed', model says not stated", replace: [[START, "Your employment will start on a date to be confirmed."]], field: "start_date", model: notStated, expect: { ket: { n: 4, status: "needs_fact" } } }, // fixed by the vague-term round (was todo: risk today; the same contract must give needs_fact whatever the model answers (legal question F8)). Expectations unchanged.
  { id: "M3", title: "medical benefits not mentioned, applicability unknown: follow-up question", replace: [[MEDICAL, ""]], field: "medical_benefits", model: notStated, facts: { has_medical_benefits: null }, expect: { state: "not_stated", ket: { n: 15, status: "needs_fact", question: true } } },
  { id: "M4", title: "start date quote that is not in the document", field: "start_date", model: said("Your employment starts on 15 March 2027."), expect: { state: "rejected", ket: { n: 4, status: "needs_fact", question: true }, quoteAbsentFromOutput: "15 March 2027" } },
];

function run(c) {
  let text = BASE;
  for (const [from, to] of c.replace ?? []) {
    assert.ok(text.includes(from), `${c.id}: clause to replace not found in the base contract`);
    text = text.replace(from, to).replace(/\s{2,}/g, " ");
  }
  const scenario = scenarioFor(DOCS[1]);
  scenario.contract_text = text;
  Object.assign(scenario.facts.employee, c.facts ?? {});
  const extract = (doc) => ({ ...extractEmploymentContract(doc), [c.field]: c.model });
  const out = runHiringFlow(kb, scenario, { extract });
  const doc = makeDocument(text);
  const intake = verifyExtraction(doc, extract(doc), { detector: extractEmploymentContract(doc) });
  return { out, field: intake.fields[c.field] };
}

// Subset of the expected keys; for arrays, the same rule element by element (G7: an allowance may carry more keys, e.g. period).
const pick = (v, shape) => (Array.isArray(shape) && Array.isArray(v) ? v.map((x, i) => pick(x, shape[i])) : shape && typeof shape === "object" && v && typeof v === "object" && !Array.isArray(shape) ? Object.fromEntries(Object.keys(shape).map((k) => [k, pick(v[k], shape[k])])) : v);

function verify(c) {
  const { out, field } = run(c);
  const e = c.expect;
  if (e.state) assert.equal(field.state, e.state, `${c.id}: evidence state`);
  if ("value" in e) assert.deepEqual(pick(field.value, e.value), e.value, `${c.id}: value read from the quote`);
  if (e.ket) {
    const item = out.ket_check.items.find((i) => i.n === e.ket.n);
    const got = e.ket.part ? item.parts.find((p) => p.part === e.ket.part) : item;
    if (e.ket.status) assert.equal(got.status, e.ket.status, `${c.id}: KET item ${e.ket.n}${e.ket.part ? ` (${e.ket.part})` : ""}`);
    if (e.ket.question) assert.ok(item.question || got.question, `${c.id}: follow-up question`);
  }
  if (e.check) {
    const r = out.checklist.find((x) => x.item === e.check.id);
    if (e.check.status) assert.equal(r.status, e.check.status, `${c.id}: ${e.check.id}`);
    if (e.check.not) assert.notEqual(r.status, e.check.not, `${c.id}: ${e.check.id}`);
    if (e.check.reasonNot) assert.doesNotMatch(r.reason, e.check.reasonNot, `${c.id}: ${e.check.id} reason`);
    if (e.check.reasonMatch) assert.match(r.reason, e.check.reasonMatch, `${c.id}: ${e.check.id} reason`);
  }
  if (e.quoteAbsentFromOutput) assert.ok(!JSON.stringify([out.checklist, out.ket_check]).includes(e.quoteAbsentFromOutput), `${c.id}: rejected quote must not reach the results`);
  assert.equal(out.validation.passed, true, `${c.id}: output check`);
}

const GROUPS = [["W", "1. Working hours"], ["N", "2. Notice period"], ["R", "3. Rest day"], ["S", "4a. Salary and allowances"], ["D", "4b. Deductions"], ["E", "5. Evidence verification"], ["M", "6. Missing and ambiguous information"]];
for (const [prefix, name] of GROUPS) {
  describe(`Contract variations: ${name}`, () => {
    for (const c of CASES.filter((x) => x.id.startsWith(prefix))) {
      const title = `${c.id} ${c.title}`;
      if (c.todo) test(title, { todo: c.todo }, () => verify(c));
      else test(title, () => verify(c));
    }
  });
}

// ------------------------------------------------------------------ G1: negative statements (each new behaviour)
const flow = (text, injected, factsPatch = {}) => {
  const scenario = scenarioFor(DOCS[1]);
  scenario.contract_text = text;
  Object.assign(scenario.facts.employee, factsPatch);
  return runHiringFlow(kb, scenario, { extract: (doc) => ({ ...extractEmploymentContract(doc), ...injected }) });
};
const ketOf = (out, n, part) => { const i = out.ket_check.items.find((x) => x.n === n); return part ? i.parts.find((p) => p.part === part) : i; };
const NEGATABLE = { rest_day: [6, "rest day"], fixed_allowances: [9], fixed_deductions: [10], annual_leave: [14, "annual leave"], outpatient_sick_leave: [14, "outpatient sick leave"], hospitalisation_leave: [14, "hospitalisation leave"], medical_benefits: [15], probation: [16], notice_after_confirmation: [17], payslip: [] };

describe("G1: negative statements", () => {
  test("G1-1 every field with negative patterns has a negated example, classified as negated (never ok)", () => {
    const withNeg = Object.entries(FIELD_SPECS).filter(([, s]) => s.negative);
    assert.deepEqual(withNeg.map(([n]) => n).sort(), Object.keys(NEGATABLE).sort());
    for (const [name, spec] of withNeg) {
      const ex = spec.examples.negated;
      const c = checkQuote(makeDocument(ex), name, ex);
      assert.equal(c.ok, false, name);
      assert.equal(c.negated, true, `${name}: "${ex}"`);
      assert.notEqual(checkQuote(makeDocument(spec.examples.pass), name, spec.examples.pass).negated, true, `${name}: passing example read as negative`);
    }
  });
  test("G1-2 a negative quote that is not in the document is rejected, not negated", () => {
    const out = flow(BASE, { rest_day: said("No rest day is provided.") });
    assert.equal(out.extraction_check.fields.rest_day.state, "rejected");
    assert.equal(ketOf(out, 6, "rest day").status, "needs_fact");
  });
  test("G1-3 a field that is negative by nature is unaffected: 'not entitled to overtime pay' is still verified", () => {
    const out = flow(BASE, {});
    assert.equal(out.extraction_check.fields.overtime_excluded.state, "verified");
    assert.equal(ketOf(out, 11).status, "not_applicable");
  });
  test("G1-4 'Monthly deductions: none.' against a customer fact that there are fixed deductions: needs_fact, with a question", () => {
    const out = flow(BASE.replace(DEDUCTION, "Monthly deductions: none."), { fixed_deductions: said("Monthly deductions: none.") }, { has_fixed_deductions: true });
    const k = ketOf(out, 10);
    assert.equal(k.status, "needs_fact");
    assert.ok(k.question);
  });
  test("G1-5 a negative statement with an exception is not read either way: rejected, KET item 10 needs_fact (not not_applicable)", () => {
    const text = "There are no fixed deductions other than S$300 deducted each month for staff accommodation.";
    const out = flow(BASE.replace(DEDUCTION, text), { fixed_deductions: said(text) }, { has_fixed_deductions: null });
    assert.equal(out.extraction_check.fields.fixed_deductions.state, "rejected");
    assert.equal(ketOf(out, 10).status, "needs_fact");
  });
  test("G1-6 for every negatable field, a negative quote never makes its KET item or part compliant, and no check cites it as compliant", () => {
    for (const [name, [n, part]] of Object.entries(NEGATABLE)) {
      const ex = FIELD_SPECS[name].examples.negated;
      const out = flow(`${BASE} ${ex}`, { [name]: said(ex) }, { has_fixed_deductions: null, has_medical_benefits: null });
      assert.equal(out.extraction_check.fields[name].state, "negated", name);
      if (n) assert.notEqual(ketOf(out, n, part).status, "compliant", `${name}: KET item ${n}`);
      for (const r of out.checklist) if (r.status === "compliant") assert.ok(!r.evidence.some((e) => e.text === ex), `${name}: ${r.item} compliant on a negative quote`);
      assert.equal(out.validation.passed, true, name);
    }
  });
  test("G1-7 a negative statement next to a positive one is not used as a fact: needs_fact with lawyer review", () => {
    const ex = "You are not entitled to any housing allowance.";
    const out = flow(`${BASE} ${ex}`, { fixed_allowances: said(ex) }, { has_fixed_allowances: null });
    const f = out.extraction_check.fields.fixed_allowances;
    assert.equal(f.state, "negated");
    const k = ketOf(out, 9);
    assert.equal(k.status, "needs_fact");
    assert.equal(k.lawyer_review, true);
  });
  test("G1-8 Part 4 employee, 'No rest day is provided': rest-day check needs_fact with lawyer review and the clause as evidence; no conclusion drawn", () => {
    const out = flow(BASE.replace(REST, "No rest day is provided."), { rest_day: said("No rest day is provided.") }, PART4);
    const r = out.checklist.find((x) => x.item === "employment_terms/check-rest-day");
    assert.equal(r.status, "needs_fact");
    assert.equal(r.lawyer_review, true);
    assert.ok(r.evidence.some((e) => e.text === "No rest day is provided."));
    assert.doesNotMatch(r.reason, /breach|unlawful|void|illegal/i);
  });
  test("G1-9 'Monthly deductions: none.': the fact is recorded as read from the contract, with the quote", () => {
    const out = flow(BASE.replace(DEDUCTION, "Monthly deductions: none."), { fixed_deductions: said("Monthly deductions: none.") }, { has_fixed_deductions: null });
    const k = ketOf(out, 10);
    assert.equal(k.status, "not_applicable");
    assert.equal(k.quote, "Monthly deductions: none.");
    assert.match(k.reason, /from the contract/);
  });
  test("G1-10 a model that answers 'not found' and quotes the negative clause is recorded as negated", () => {
    const out = flow(BASE.replace(REST, "No rest day is provided."), { rest_day: { found: false, quote: "No rest day is provided." } });
    assert.equal(out.extraction_check.fields.rest_day.state, "negated");
    assert.equal(ketOf(out, 6, "rest day").status, "unverified");
  });
  test("G1-11 a negative annual-leave clause is needs_fact in the annual-leave check, never 'not stated' (risk)", () => {
    const text = "You are not entitled to paid annual leave.";
    const out = flow(BASE.replace(ANNUAL, text), { annual_leave: said(text) });
    const r = out.checklist.find((x) => x.item === "employment_terms/check-annual-leave");
    assert.equal(r.status, "needs_fact");
    assert.equal(ketOf(out, 14, "annual leave").status, "unverified");
  });
});

// ------------------------------------------------------------------ G2: clause context (each new behaviour)
// These use the original contract text (line breaks and blank lines kept), so clauses wrapped across lines and
// paragraph boundaries are exercised; the cases above use the normalised text (no paragraph boundaries).
const RAW = COMPLETE;
const CLAUSE11 = /11\. Probation and notice\n[\s\S]*?\n\n(?=12\.)/;
const withClause11 = (body) => { assert.ok(CLAUSE11.test(RAW)); return RAW.replace(CLAUSE11, `11. Probation and notice\n${body}\n\n`); };
const noticeCheck = (out) => out.checklist.find((x) => x.item === "employment_terms/check-probation-notice");
const payCheck = (out) => out.checklist.find((x) => x.item === "employment_terms/check-payslips-and-pay-timing");
const NOTICE_FIELD = "notice_after_confirmation";
const expectRejected = (out, field, reason) => {
  const f = out.extraction_check.fields[field];
  assert.equal(f.state, "rejected");
  assert.ok(f.reasons.some((r) => reason.test(r)), f.reasons.join("; "));
  // Fix E: the rejected quote and its clause are kept in the internal audit log (withheld from the customer-facing log).
  const entry = out.internal_audit.extraction_log.find((e) => e.field === field && e.event === "rejected");
  assert.ok(entry?.rejected_quote && entry.reasons.length && entry.rejected_context, "log keeps the original quote, the reason and the clause");
};

describe("G2: clause context", () => {
  test("G2-1 a fragment of the probation sentence (wrapped across lines) is rejected for notice after confirmation: needs_fact, logged with its clause", () => {
    const fragment = "either party may terminate this employment by giving one (1) day's notice.";
    const out = flow(RAW, { [NOTICE_FIELD]: said(fragment) });
    expectRejected(out, NOTICE_FIELD, /probation period/);
    assert.match(out.internal_audit.extraction_log.find((e) => e.field === NOTICE_FIELD && e.event === "rejected").rejected_context, /^During probation/);
    assert.equal(ketOf(out, 17).status, "needs_fact");
    assert.equal(noticeCheck(out).status, "needs_fact");
    assert.ok(!JSON.stringify([out.checklist, out.ket_check]).includes(fragment), "the rejected quote is not used as evidence in the results");
  });
  test("G2-2 a lead-in in the previous paragraph ('During probation:') governs the next paragraph; the 'after confirmation' paragraph is accepted", () => {
    const text = withClause11("During probation:\n\nEither party may terminate this employment by giving one week's notice.\n\nAfter confirmation, either party may terminate this employment by giving one month's notice.");
    const bad = flow(text, { [NOTICE_FIELD]: said("Either party may terminate this employment by giving one week's notice.") });
    expectRejected(bad, NOTICE_FIELD, /probation period/);
    assert.equal(noticeCheck(bad).status, "needs_fact");
    const good = flow(text, { [NOTICE_FIELD]: said("After confirmation, either party may terminate this employment by giving one month's notice.") });
    assert.equal(good.extraction_check.fields[NOTICE_FIELD].state, "verified");
    assert.equal(noticeCheck(good).status, "compliant");
  });
  test("G2-3 semicolons: the probation part is rejected; the 'after confirmation' part of the same sentence is accepted", () => {
    const text = withClause11("During probation, either party may terminate this employment by giving one week's notice; after confirmation, either party may terminate this employment by giving one month's notice.");
    expectRejected(flow(text, { [NOTICE_FIELD]: said("either party may terminate this employment by giving one week's notice;") }), NOTICE_FIELD, /probation period/);
    const good = flow(text, { [NOTICE_FIELD]: said("after confirmation, either party may terminate this employment by giving one month's notice.") });
    assert.equal(good.extraction_check.fields[NOTICE_FIELD].state, "verified");
    assert.deepEqual(good.extraction_check.fields[NOTICE_FIELD].state && noticeCheck(good).status, "compliant");
  });
  test("G2-4 a later 'after confirmation' does not govern an earlier probation clause in the same sentence", () => {
    const text = withClause11("Either party may terminate this employment by giving one week's notice during probation, and one month's notice after confirmation.");
    expectRejected(flow(text, { [NOTICE_FIELD]: said("Either party may terminate this employment by giving one week's notice during probation") }), NOTICE_FIELD, /both the probation period and the period after confirmation/);
  });
  test("G2-5 a paragraph about probation governs a notice sentence that does not say when it applies", () => {
    const text = withClause11("Your probation period is three (3) months. Either party may terminate this employment by giving one week's notice.");
    const out = flow(text, { [NOTICE_FIELD]: said("Either party may terminate this employment by giving one week's notice.") });
    expectRejected(out, NOTICE_FIELD, /probation period/);
    assert.equal(ketOf(out, 17).status, "needs_fact");
  });
  test("G2-6 'after the successful completion of your probation' is the period after confirmation, not probation", () => {
    const q = "After the successful completion of your probation, either party may terminate this employment by giving one month's notice.";
    const out = flow(withClause11(`Your probation period is three (3) months. ${q}`), { [NOTICE_FIELD]: said(q) });
    assert.equal(out.extraction_check.fields[NOTICE_FIELD].state, "verified");
    assert.equal(noticeCheck(out).status, "compliant");
  });
  test("G2-7 a bonus payment date is not the salary pay date: rejected, pay check needs_fact (never compliant or risk)", () => {
    const q = "The sign-on bonus will be paid by the 5th of the following month.";
    const out = flow(`${RAW}\n\n${q}`, { pay_day: said(q) });
    expectRejected(out, "pay_day", /bonus, claim, reimbursement or commission/);
    assert.equal(payCheck(out).status, "needs_fact");
  });
  test("G2-8 a reimbursement date is not the salary pay date", () => {
    const q = "Approved expense claims will be reimbursed and paid by the 7th of the following month.";
    expectRejected(flow(`${RAW}\n\n${q}`, { pay_day: said(q) }), "pay_day", /bonus, claim, reimbursement or commission/);
  });
  test("G2-9 salary and bonus dates in one sentence, separated by a semicolon: the salary part is read, the bonus part rejected", () => {
    const sentence = "Salary will be paid by the 7th of the following month; bonuses will be paid by the 20th of the following month.";
    const text = RAW.replace(/Salary will be paid by the 10th of the following\s+month\./, sentence);
    assert.notEqual(text, RAW);
    const good = flow(text, { pay_day: said("Salary will be paid by the 7th of the following month;") });
    assert.equal(good.extraction_check.fields.pay_day.state, "verified");
    assert.match(payCheck(good).reason, /day 7/);
    expectRejected(flow(text, { pay_day: said("bonuses will be paid by the 20th of the following month.") }), "pay_day", /bonus/);
  });
  test("G2-10 a payment sentence inside the bonus paragraph is governed by that paragraph", () => {
    const text = RAW.replace("at the Company's sole discretion.", "at the Company's sole discretion. Payment will be made by the 10th of the following month.");
    assert.notEqual(text, RAW);
    expectRejected(flow(text, { pay_day: said("Payment will be made by the 10th of the following month.") }), "pay_day", /bonus, claim, reimbursement or commission/);
  });
  test("G2-11 a payment date that names neither salary nor anything else is not taken as the salary pay date", () => {
    const q = "Payment will be made by the 7th of the following month.";
    expectRejected(flow(BASE.replace(PAY, q), { pay_day: said(q) }), "pay_day", /does not say it is about salary/);
  });
  test("G2-12 the existing notice and pay-date clauses are still accepted, in the original and the normalised text", () => {
    for (const text of [RAW, BASE]) {
      const out = flow(text, { [NOTICE_FIELD]: said(NOTICE), pay_day: said(PAY) });
      assert.equal(out.extraction_check.fields[NOTICE_FIELD].state, "verified");
      assert.equal(out.extraction_check.fields.pay_day.state, "verified");
      assert.equal(noticeCheck(out).status, "risk");
      assert.equal(payCheck(out).status, "risk");
    }
  });
});

// ------------------------------------------------------------------ G3: contradictory clauses (each new behaviour)
const annualCheck = (out) => out.checklist.find((x) => x.item === "employment_terms/check-annual-leave");
const ketsCheck = (out) => out.checklist.find((x) => x.item === "employment_terms/check-kets");
const add = (text, sentence) => text.replace(LAW, `${sentence} ${LAW}`);

describe("G3: contradictory clauses", () => {
  test("G3-1 the same value stated in two clauses is not a conflict (notice and pay date)", () => {
    const once = BASE.replace(NOTICE, bothParties("one (1) month's"));
    const out = flow(add(once, "After confirmation, either party may terminate this employment by giving one (1) month's notice."), { notice_after_confirmation: said(bothParties("one (1) month's")) });
    assert.equal(out.extraction_check.fields.notice_after_confirmation.state, "verified");
    assert.equal(noticeCheck(out).status, "compliant");
    const pay = flow(add(BASE, "For clarity, salary will be paid by the 10th of the following month."), { pay_day: said(PAY) });
    assert.equal(pay.extraction_check.fields.pay_day.state, "verified");
    assert.equal(payCheck(pay).status, "risk");
  });
  test("G3-2 two different annual-leave entitlements: KET part and annual-leave check needs_fact with lawyer review; both clauses kept with their values", () => {
    const other = "You are entitled to 18 days of paid annual leave per calendar year.";
    const out = flow(add(BASE, other), { annual_leave: said(ANNUAL) });
    const f = out.extraction_check.fields.annual_leave;
    assert.equal(f.state, "conflicting");
    const entry = out.extraction_check.log.find((e) => e.field === "annual_leave" && e.event === "conflicting");
    assert.deepEqual(entry.conflicts.map((c) => c.value).sort((a, b) => a - b), [14, 18]);
    const part = ketOf(out, 14, "annual leave");
    assert.equal(part.status, "needs_fact");
    assert.equal(part.lawyer_review, true);
    const r = annualCheck(out);
    assert.equal(r.status, "needs_fact");
    assert.equal(r.lawyer_review, true);
    // In text without paragraph breaks a clause heading can precede the scanned clause ("Governing law You are ...");
    // the stored quote is still word for word in the document and contains the whole clause.
    for (const q of [ANNUAL, other]) assert.ok(r.evidence.some((e) => e.text.includes(q)), q);
    assert.equal(ketsCheck(out).lawyer_review, true);
  });
  test("G3-3 contradictory notice: KET 17 and notice check needs_fact with lawyer review, whichever clause the model quoted; all clauses and values kept", () => {
    const other = "Either party may terminate this employment by giving two (2) months' notice.";
    for (const quoted of [NOTICE, other]) {
      const out = flow(add(BASE, other), { notice_after_confirmation: said(quoted) });
      const k = ketOf(out, 17);
      assert.equal(k.status, "needs_fact");
      assert.equal(k.lawyer_review, true);
      assert.equal(k.conflicts.length, 2);
      for (const q of [NOTICE, other]) assert.ok(k.conflicts.some((c) => c.quote.includes(q)), q);
      assert.ok(k.conflicts.every((c) => c.value?.employee && c.value?.company));
      assert.ok(k.conflicts.find((c) => c.selected_by_extraction).quote.includes(quoted));
      const r = noticeCheck(out);
      assert.equal(r.status, "needs_fact");
      assert.equal(r.lawyer_review, true);
      assert.doesNotMatch(r.reason, /prevails|takes precedence|overrides/i);
    }
  });
  test("G3-4 unrelated clauses do not conflict: carry-forward days, a bonus date, a salary revision, the probation notice", () => {
    const text = [
      "Up to 5 days of unused annual leave may be carried forward to the next year.",
      "The sign-on bonus will be paid by the 5th of the following month.",
      "After confirmation, your basic salary will be revised to S$9,800 per month.",
    ].reduce(add, BASE);
    const out = flow(text, { annual_leave: said(ANNUAL), pay_day: said(PAY), basic_salary: said(SALARY), notice_after_confirmation: said(NOTICE) });
    for (const field of ["annual_leave", "pay_day", "basic_salary", "notice_after_confirmation"]) assert.equal(out.extraction_check.fields[field].state, "verified", field);
    assert.equal(annualCheck(out).status, "compliant");
  });
  test("G3-5 a negative statement is not a conflicting value", () => {
    const out = flow(add(BASE, "You are not entitled to paid annual leave during probation."), { annual_leave: said(ANNUAL) });
    assert.equal(out.extraction_check.fields.annual_leave.state, "verified");
    assert.equal(annualCheck(out).status, "compliant");
  });
  test("G3-6 the whole document is scanned even when the model says 'not stated'", () => {
    const out = flow(add(BASE, "Notwithstanding clause 4, salary will be paid by the 7th of the following month."), { pay_day: { found: false, quote: null } });
    assert.equal(out.extraction_check.fields.pay_day.state, "conflicting");
    assert.equal(payCheck(out).status, "needs_fact");
    assert.equal(payCheck(out).lawyer_review, true);
  });
  test("G3-7 a semicolon sentence with a salary date and a bonus date is not a conflict", () => {
    const sentence = "Salary will be paid by the 7th of the following month; bonuses will be paid by the 20th of the following month.";
    const out = flow(BASE.replace(PAY, sentence), { pay_day: said("Salary will be paid by the 7th of the following month;") });
    assert.equal(out.extraction_check.fields.pay_day.state, "verified");
    assert.match(payCheck(out).reason, /day 7/);
  });
  test("G3-8 two start dates: KET item 4 needs_fact with lawyer review", () => {
    const out = flow(add(BASE, "Your employment will commence on 4 January 2027."), { start_date: said(START) });
    assert.equal(out.extraction_check.fields.start_date.state, "conflicting");
    const k = ketOf(out, 4);
    assert.equal(k.status, "needs_fact");
    assert.equal(k.lawyer_review, true);
  });
  test("G3-9 the output check accepts conflict quotes that are in the document and blocks one that is not", () => {
    const text = add(BASE, "You are entitled to 18 days of paid annual leave per calendar year.");
    const out = flow(text, { annual_leave: said(ANNUAL) });
    assert.equal(out.validation.passed, true);
    const doc = makeDocument(text);
    assert.deepEqual(validateResults(doc, out.checklist, out.calculations.cpf), []);
    const tampered = structuredClone(out.checklist);
    const kets = tampered.find((r) => r.item === "employment_terms/check-kets").evidence.find((e) => e.type === "ket_items");
    kets.items.find((i) => i.n === 14).parts.find((p) => p.part === "annual leave").conflicts[1].quote = "You are entitled to 30 days of paid annual leave per calendar year.";
    assert.ok(validateResults(doc, tampered, out.calculations.cpf).some((m) => /KET quote not found/.test(m)));
  });
});

// ------------------------------------------------------------------ Fix A: positive against negative statements
// A clause stating the item and an unqualified clause stating there is none, about the same item and context:
// needs_fact with lawyer review, both clauses kept with their values, never compliant or not_applicable, whichever
// clause the model quoted.
const statementsOf = (out, field) => out.extraction_check.log.find((e) => e.field === field && e.event === "stated_and_negated")?.statements;
const kindsOf = (list) => [...new Set((list ?? []).map((c) => c.kind))].sort();
const POSITIVE = {
  rest_day: "Your rest day is Sunday.", fixed_allowances: "You will also receive a fixed monthly transport allowance of S$300.",
  fixed_deductions: "A fixed deduction of S$200 for accommodation will be made each month.", annual_leave: "You are entitled to 14 days of paid annual leave per calendar year.",
  outpatient_sick_leave: "Outpatient sick leave: 14 days a year after 3 months' service.", hospitalisation_leave: "Hospitalisation leave: up to 60 days a year, inclusive of outpatient sick leave.",
  medical_benefits: "You are covered by the Company's group insurance and medical benefits.", probation: "Your probation period is three (3) months.",
  notice_after_confirmation: NOTICE, payslip: "You will receive an itemised payslip each month.",
};
const NEGATIVE = { ...Object.fromEntries(Object.keys(POSITIVE).map((k) => [k, FIELD_SPECS[k].examples.negated])), fixed_allowances: "No allowances are payable." };
const UNKNOWN_FACTS = { has_fixed_deductions: null, has_medical_benefits: null, has_fixed_allowances: null, has_probation: null };

describe("Fix A: positive against negative statements", () => {
  test("A-1 (review C3) 'Your rest day is Sunday.' and 'No rest day is provided.': needs_fact with lawyer review whichever clause the model quotes; both clauses kept", () => {
    const text = add(BASE, "No rest day is provided.");
    for (const quoted of [REST, "No rest day is provided."]) {
      const out = flow(text, { rest_day: said(quoted) });
      const part = ketOf(out, 6, "rest day");
      assert.equal(part.status, "needs_fact", quoted);
      assert.equal(part.lawyer_review, true);
      assert.deepEqual(kindsOf(part.conflicts), ["negative", "positive"]);
      for (const q of [REST, "No rest day is provided."]) assert.ok(part.conflicts.some((c) => c.quote.includes(q)), q);
      assert.equal(part.conflicts.find((c) => c.selected_by_extraction).quote.includes(quoted), true);
      assert.equal(out.validation.passed, true);
    }
  });
  test("A-2 (review C4) 'Monthly deductions: none.' and an S$300 monthly deduction: KET item 10 needs_fact with lawyer review, never not_applicable, for both model choices and any customer fact", () => {
    const deduction = "S$300 will be deducted from your salary each month for staff accommodation.";
    const text = add(BASE.replace(DEDUCTION, "Monthly deductions: none."), deduction);
    for (const quoted of ["Monthly deductions: none.", deduction]) {
      for (const fact of [null, false, true]) {
        const out = flow(text, { fixed_deductions: said(quoted) }, { has_fixed_deductions: fact });
        const k = ketOf(out, 10);
        assert.equal(k.status, "needs_fact", `${quoted} / fact ${fact}`);
        assert.equal(k.lawyer_review, true);
        assert.deepEqual(kindsOf(k.conflicts), ["negative", "positive"]);
      }
    }
  });
  test("A-3 every field with negative patterns: a positive and a negative clause give needs_fact (lawyer review), both kept, for both model choices", () => {
    for (const [name, [n, part]] of Object.entries(NEGATABLE)) {
      const text = `${BASE} ${POSITIVE[name]} ${NEGATIVE[name]}`;
      for (const quoted of [POSITIVE[name], NEGATIVE[name]]) {
        const out = flow(text, { [name]: said(quoted) }, UNKNOWN_FACTS);
        const fld = out.extraction_check.fields[name];
        assert.equal(fld.state, "negated", `${name} / ${quoted}`);
        assert.deepEqual(kindsOf(statementsOf(out, name)), ["negative", "positive"], name);
        if (n) {
          const k = ketOf(out, n, part);
          assert.equal(k.status, "needs_fact", `${name}: KET ${n}`);
          assert.equal(k.lawyer_review, true, name);
        }
        for (const r of out.checklist) if (r.status === "compliant") assert.ok(!r.evidence.some((e) => [POSITIVE[name], NEGATIVE[name]].includes(e.text)), `${name}: ${r.item} compliant on a contradicted clause`);
        assert.equal(out.validation.passed, true, name);
      }
    }
  });
  test("A-4 repeated negative statements with no positive one are not a conflict", () => {
    const text = add(BASE.replace(REST, "No rest day is provided."), "No rest day is provided.");
    const out = flow(text, { rest_day: said("No rest day is provided.") });
    assert.equal(out.extraction_check.fields.rest_day.state, "negated");
    assert.equal(statementsOf(out, "rest_day"), undefined);
    assert.equal(ketOf(out, 6, "rest day").status, "unverified");
  });
  test("A-5 a qualified negative ('during probation') is a different context: with the positive clause quoted the entitlement stands", () => {
    const text = add(BASE, "You are not entitled to paid annual leave during probation.");
    const pos = flow(text, { annual_leave: said(ANNUAL) });
    assert.equal(pos.extraction_check.fields.annual_leave.state, "verified");
    assert.equal(ketOf(pos, 14, "annual leave").status, "compliant");
    const neg = flow(text, { annual_leave: said("You are not entitled to paid annual leave during probation.") });
    assert.equal(ketOf(neg, 14, "annual leave").status, "needs_fact");
  });
  test("A-6 different items are not compared: housing against transport allowance, dental against medical cover", () => {
    const out = flow(add(add(BASE, "You are not entitled to any housing allowance."), "No dental benefits are provided."), { fixed_allowances: said("You will also receive a fixed monthly transport allowance of S$300."), medical_benefits: said(POSITIVE.medical_benefits) });
    assert.equal(out.extraction_check.fields.fixed_allowances.state, "verified");
    assert.equal(out.extraction_check.fields.medical_benefits.state, "verified");
    assert.equal(ketOf(out, 9).status, "compliant");
    assert.equal(ketOf(out, 15).status, "compliant");
  });
  test("A-7 different contexts are not compared: a carry-forward clause, a probation-period notice clause, 'no rest day pay'", () => {
    const text = ["No annual leave may be carried forward to the next year.", "No notice is required in the probation period.", "No rest day pay is given for work on public holidays."].reduce(add, BASE);
    const out = flow(text, { annual_leave: said(ANNUAL), notice_after_confirmation: said(NOTICE), rest_day: said(REST) });
    for (const field of ["annual_leave", "notice_after_confirmation", "rest_day"]) assert.equal(out.extraction_check.fields[field].state, "verified", field);
    assert.equal(ketOf(out, 6, "rest day").status, "compliant");
  });
  test("A-8 a fragment cut from a negative clause ('rest day is provided.') is read as the negative clause it comes from", () => {
    const out = flow(BASE.replace(REST, "No rest day is provided."), { rest_day: said("rest day is provided.") });
    assert.equal(out.extraction_check.fields.rest_day.state, "negated");
    assert.notEqual(ketOf(out, 6, "rest day").status, "compliant");
  });
  test("A-9 the final output keeps both clauses and their values, flags lawyer review and passes the output check", () => {
    const text = add(BASE, "You are not entitled to paid annual leave.");
    const out = flow(text, { annual_leave: said(ANNUAL) });
    const statements = statementsOf(out, "annual_leave");
    assert.deepEqual(statements.map((s) => [s.kind, s.value]).sort(), [["negative", null], ["positive", 14]]);
    const kets = ketsCheck(out);
    assert.equal(kets.status, "needs_fact");
    assert.equal(kets.lawyer_review, true);
    const items = kets.evidence.find((e) => e.type === "ket_items").items;
    assert.equal(items.find((i) => i.n === 14).parts.find((p) => p.part === "annual leave").conflicts.length, 2);
    const r = annualCheck(out);
    assert.equal(r.status, "needs_fact");
    assert.equal(r.lawyer_review, true);
    for (const q of [ANNUAL, "You are not entitled to paid annual leave."]) assert.ok(r.evidence.some((e) => e.text.includes(q)), q);
    assert.ok(out.lawyer_review.some((x) => x.item === "employment_terms/check-annual-leave"));
    assert.equal(out.release.status, "released_pending_facts");
    assert.equal(out.validation.passed, true);
  });
});

// ------------------------------------------------------------------ Fix B: conflicts behind the model's selection
// The G3 conflict scan runs whatever the model returned: a valid clause, a quote that is rejected (invented, or from the
// wrong context), a negative clause, or "not stated". The conflict must not depend on that choice.
const NOT_STATED = { found: false, quote: null };
// The output summary gives each field's state; the clauses are in the intake log's "conflicting" entry.
const conflictOf = (out, field) => ({ ...(out.extraction_check.log.findLast((e) => e.field === field && e.event === "conflicting") ?? {}), state: out.extraction_check.fields[field].state });
const conflictQuotes = (field) => (field.conflicts ?? []).map((c) => c.quote);
function expectConflict(out, field, quotes, { ket, check, label }) {
  const fld = conflictOf(out, field);
  assert.equal(fld.state, "conflicting", label);
  for (const q of quotes) assert.ok(conflictQuotes(fld).some((c) => c.includes(q)), `${label}: clause kept: ${q}`);
  if (ket) {
    const k = ketOf(out, ...ket);
    assert.equal(k.status, "needs_fact", label);
    assert.equal(k.lawyer_review, true, label);
    for (const q of quotes) assert.ok(k.conflicts.some((c) => c.quote.includes(q)), `${label}: KET keeps ${q}`);
  }
  const r = check(out);
  assert.equal(r.status, "needs_fact", label);
  assert.equal(r.lawyer_review, true, label);
  for (const q of quotes) assert.ok(r.evidence.some((e) => e.text.includes(q)), `${label}: check evidence keeps ${q}`);
  assert.ok(out.lawyer_review.some((x) => x.item === r.item), label);
  assert.equal(out.release.status, "released_pending_facts", label);
  assert.equal(out.validation.passed, true, label);
  return fld;
}

describe("Fix B: conflicts are found whatever the model selected", () => {
  // C1: annual leave. A qualified negative (probation) and two entitlements, 14 and 18 days.
  const PROBATION_NONE = "You are not entitled to paid annual leave during probation.";
  const EIGHTEEN = "You are entitled to 18 days of paid annual leave per calendar year.";
  const C1 = add(add(BASE, PROBATION_NONE), EIGHTEEN);
  const C1_MODEL = {
    "valid (14 days)": said(ANNUAL), "valid (18 days)": said(EIGHTEEN), "negated (the probation clause)": said(PROBATION_NONE),
    "rejected (invented clause)": said("You are entitled to 21 days of paid annual leave per year."), "not stated": NOT_STATED,
  };
  for (const [label, answer] of Object.entries(C1_MODEL)) {
    test(`B-1 (review C1) annual leave 14 vs 18 days with a probation exclusion; model: ${label}`, () => {
      const out = flow(C1, { annual_leave: answer });
      const fld = expectConflict(out, "annual_leave", [ANNUAL, EIGHTEEN], { ket: [14, "annual leave"], check: annualCheck, label });
      assert.deepEqual(fld.conflicts.filter((c) => c.value !== null).map((c) => c.value).sort(), [14, 18]);
      if (label.startsWith("negated")) {
        assert.equal(fld.previous_state, "negated");
        assert.ok(fld.conflicts.some((c) => c.kind === "negative" && c.quote === PROBATION_NONE && c.selected_by_extraction));
      }
      if (label.startsWith("rejected")) {
        assert.equal(fld.previous_state, "rejected");
        assert.ok(!conflictQuotes(fld).some((q) => q.includes("21 days")), "a rejected quote is never kept as a conflict");
        assert.equal(out.internal_audit.extraction_log.findLast((e) => e.field === "annual_leave" && e.event === "conflicting").rejected_quote, answer.quote); // internal audit (Fix E)
      }
    });
  }

  // C2: notice. A probation notice clause and two contradictory post-confirmation clauses (clause 11 and a later one).
  const PROBATION_NOTICE = "During probation, either party may terminate this employment by giving one (1) day's notice.";
  const TWO_MONTHS = "Either party may terminate this employment by giving two (2) months' notice.";
  const C2 = add(BASE, TWO_MONTHS);
  const C2_MODEL = {
    "valid (clause 11)": said(NOTICE), "valid (later clause)": said(TWO_MONTHS), "rejected (probation clause, wrong context)": said(PROBATION_NONE_NOTICE()),
    "rejected (invented clause)": said("Either party may terminate this employment by giving three (3) months' notice."), "not stated": NOT_STATED,
  };
  function PROBATION_NONE_NOTICE() { return PROBATION_NOTICE; }
  for (const [label, answer] of Object.entries(C2_MODEL)) {
    test(`B-2 (review C2) post-confirmation notice in two contradictory clauses; model: ${label}`, () => {
      const out = flow(C2, { notice_after_confirmation: answer });
      const fld = expectConflict(out, "notice_after_confirmation", [TWO_MONTHS, "two (2) weeks' notice"], { ket: [17], check: noticeCheck, label });
      assert.ok(!conflictQuotes(fld).some((q) => q === PROBATION_NOTICE), "the probation-period clause is a different context");
      if (label.startsWith("rejected")) assert.equal(fld.previous_state, "rejected");
    });
  }
  test("B-3 notice: a negative statement after confirmation plus two contradictory clauses; model quotes the negative", () => {
    const negative = "After confirmation, no notice period applies.";
    const out = flow(add(C2, negative), { notice_after_confirmation: said(negative) });
    const fld = conflictOf(out, "notice_after_confirmation");
    assert.equal(fld.state, "conflicting");
    assert.equal(ketOf(out, 17).status, "needs_fact");
    assert.equal(ketOf(out, 17).lawyer_review, true);
    assert.equal(noticeCheck(out).lawyer_review, true);
  });

  // C6: pay date. A bonus date, salary by the 10th (clause 4) and salary by the 7th ("notwithstanding clause 4").
  const BONUS = "The sign-on bonus will be paid by the 5th of the following month.";
  const SEVENTH = "Notwithstanding clause 4, salary will be paid by the 7th of the following month.";
  const C6 = add(add(BASE, BONUS), SEVENTH);
  const C6_MODEL = {
    "valid (clause 4)": said("by the 10th"), "valid (the 7th)": said(SEVENTH), "rejected (bonus clause, wrong context)": said(BONUS),
    "rejected (invented clause)": said("Salary will be paid by the 1st of each month."), "not stated": NOT_STATED,
  };
  for (const [label, answer] of Object.entries(C6_MODEL)) {
    test(`B-4 (review C6) salary pay date by the 10th vs by the 7th, with a bonus date; model: ${label}`, () => {
      const out = flow(C6, { pay_day: answer });
      const fld = expectConflict(out, "pay_day", ["10th", SEVENTH], { check: payCheck, label });
      assert.ok(!conflictQuotes(fld).some((q) => q.includes("sign-on bonus")), "the bonus date is a different payment");
    });
  }

  test("B-5 no conflict, no change: a single post-confirmation clause behind a rejected probation quote stays rejected (needs_fact, no lawyer review)", () => {
    const out = flow(BASE, { notice_after_confirmation: said("During probation, either party may terminate this employment by giving one (1) day's notice.") });
    assert.equal(conflictOf(out, "notice_after_confirmation").state, "rejected");
    assert.equal(noticeCheck(out).status, "needs_fact");
  });
  test("B-6 no conflict, no change: repeated identical annual-leave clauses behind a negated quote stay negated", () => {
    const out = flow(add(add(BASE, ANNUAL), "You are not entitled to paid annual leave during probation."), { annual_leave: said("You are not entitled to paid annual leave during probation.") });
    assert.equal(conflictOf(out, "annual_leave").state, "negated");
    assert.equal(ketOf(out, 14, "annual leave").status, "needs_fact");
  });
});

// ------------------------------------------------------------------ Fix C: KET item questions reach the customer
// Every KET item or part waiting for a fact asks its own question in follow_up_questions, labelled with its item;
// unverified items are listed for lawyer review (no question invented); one question per contract field; statuses,
// lawyer review and release unchanged.
const followUps = (out) => out.follow_up_questions;
const confirmations = (out) => out.confirmation_needed;
const askedFor = (out, label) => followUps(out).filter((q) => q.startsWith(label));
function expectNoDuplicates(out) {
  const keys = followUps(out).map((q) => q.toLowerCase().replace(/\s+/g, " ").trim());
  assert.equal(new Set(keys).size, keys.length, "no duplicate follow-up questions");
}
function expectEveryPendingKetItemListed(out) {
  for (const i of out.ket_check.items) for (const e of i.parts ?? [i]) {
    if (e.status !== "needs_fact" && e.status !== "unverified") continue;
    const label = `KET item ${i.n}`;
    const entry = confirmations(out).find((c) => c.item.includes(label + " ") && c.status === e.status);
    assert.ok(entry, `${label} (${e.part ?? i.item}) listed in confirmation_needed`);
    if (e.question) assert.ok(followUps(out).some((q) => q.startsWith(label) && q.endsWith(e.question)), `${label}: its question is asked`);
    if (e.status === "unverified") { assert.equal(entry.needs, "lawyer_review"); assert.equal(entry.lawyer_review, true); }
  }
}

describe("Fix C: KET item questions reach follow_up_questions", () => {
  test("C-1 missing information: KET item 15 (medical benefits) not stated and not known whether it applies: its question is asked", () => {
    const out = flow(BASE.replace("You are covered by the Company's group insurance and medical benefits.", ""), {}, { has_medical_benefits: null });
    const k = ketOf(out, 15);
    assert.equal(k.status, "needs_fact");
    assert.equal(askedFor(out, "KET item 15 (").length, 1);
    assert.ok(askedFor(out, "KET item 15 (")[0].endsWith(k.question));
    assert.ok(confirmations(out).some((c) => c.item.includes("KET item 15 (") && c.needs === "customer"));
    expectEveryPendingKetItemListed(out);
    expectNoDuplicates(out);
  });
  test("C-2 conflicting clauses: the KET item asks which clause applies, once; the notice check does not ask a second question on the same field; both are listed", () => {
    const out = flow(add(BASE, "Either party may terminate this employment by giving two (2) months' notice."), { notice_after_confirmation: said(NOTICE) });
    const asked = askedFor(out, "KET item 17 (notice period)");
    assert.equal(asked.length, 1);
    assert.match(asked[0], /different clauses\. Which applies/);
    assert.ok(!followUps(out).includes(noticeCheck(out).question), "no second question on the notice field");
    assert.ok(confirmations(out).some((c) => c.item === "employment_terms/check-probation-notice" && c.lawyer_review));
    assert.ok(confirmations(out).some((c) => c.item.endsWith("KET item 17 (notice period)") && c.lawyer_review));
    expectNoDuplicates(out);
  });
  test("C-3 rejected quote: KET item 16 (probation) with an invented quote asks the customer to confirm where the contract states it", () => {
    const out = flow(BASE, { probation: said("Your probation period is twelve (12) months.") });
    assert.equal(out.extraction_check.fields.probation.state, "rejected");
    const k = ketOf(out, 16);
    assert.equal(k.status, "needs_fact");
    const asked = askedFor(out, "KET item 16 (probation period)");
    assert.equal(asked.length, 1);
    assert.ok(!asked[0].includes("twelve"), "the rejected quote is not repeated in the question");
    expectEveryPendingKetItemListed(out);
    expectNoDuplicates(out);
  });
  test("C-4 several KET items need clarification at once (missing, conflicting, rejected, both stated and negated): each is asked once and listed", () => {
    const text = add(add(BASE.replace("You are covered by the Company's group insurance and medical benefits.", ""), "Either party may terminate this employment by giving two (2) months' notice."), "No rest day is provided.");
    const out = flow(text, { notice_after_confirmation: said(NOTICE), probation: said("Your probation period is twelve (12) months.") }, { has_medical_benefits: null });
    for (const label of ["KET item 15 (", "KET item 17 (notice period)", "KET item 16 (probation period)", "KET item 6 (rest day)"]) assert.equal(askedFor(out, label).length, 1, label);
    const kets = ketsCheck(out);
    for (const label of ["KET item 6 (rest day)", "KET item 15 (", "KET item 16 (probation period)", "KET item 17 (notice period)"]) assert.ok(kets.reason.includes(label), `check-kets reason names ${label}`);
    expectEveryPendingKetItemListed(out);
    expectNoDuplicates(out);
  });
  test("C-5 unverified KET item (an unqualified 'No rest day is provided.'): listed for lawyer review, no question invented, status unchanged", () => {
    const out = flow(BASE.replace(REST, "No rest day is provided."), { rest_day: said("No rest day is provided.") });
    const part = ketOf(out, 6, "rest day");
    assert.equal(part.status, "unverified");
    assert.equal(askedFor(out, "KET item 6 (rest day)").length, 0);
    const entry = confirmations(out).find((c) => c.item.endsWith("KET item 6 (rest day)"));
    assert.equal(entry.needs, "lawyer_review");
    assert.equal(entry.question, null);
    assert.ok(ketsCheck(out).reason.includes("KET item 6 (rest day) not confirmed (lawyer review)"));
  });
  test("C-6 statuses, lawyer review and release are unchanged by the questions: same results as the KET evaluator gives, same release rule", () => {
    const out = flow(add(BASE, "Either party may terminate this employment by giving two (2) months' notice."), { notice_after_confirmation: said(NOTICE) });
    const kets = ketsCheck(out);
    assert.equal(kets.status, out.ket_check.status === "risk" ? "risk" : kets.status);
    assert.equal(kets.lawyer_review, true);
    for (const p of kets.pending_items) assert.ok(["needs_fact", "unverified"].includes(p.status));
    assert.equal(out.release.status, "released_pending_facts");
    assert.equal(out.validation.passed, true);
    for (const c of confirmations(out)) assert.ok(["needs_fact", "unverified"].includes(c.status), c.item);
  });
  test("C-7 the complete contract: no KET question when every KET item is stated", () => {
    const out = flow(BASE);
    assert.equal(followUps(out).filter((q) => q.startsWith("KET item")).length, 0);
    assert.equal(confirmations(out).filter((c) => c.item.includes("KET item")).length, 0);
    expectNoDuplicates(out);
  });
});

// ------------------------------------------------------------------ Fix D: consistency of the final output
// validateOutput re-checks a finished output: conflict evidence, KET statuses, quotes in reasons and the derived lists.
// Each tampering below must be caught; legitimate outputs must pass.
const TWO_MONTHS_D = "Either party may terminate this employment by giving two (2) months' notice.";
const NOTICE_CONFLICT = add(BASE, TWO_MONTHS_D);
const REST_BOTH = add(BASE, "No rest day is provided.");
function tamper(text, inj, fn, factsPatch = {}) { // factsPatch: optional customer facts (G8)
  const out = flow(text, inj, factsPatch);
  const t = JSON.parse(JSON.stringify(out)); // as stored or sent: plain JSON, no shared objects
  fn(t);
  return validateOutput(makeDocument(text), t, kb);
}
const caught = (failures, re) => assert.ok(failures.some((m) => re.test(m)), `expected a failure matching ${re}; got ${JSON.stringify(failures)}`);
const ketIn = (t, n) => [t.ket_check.items.find((i) => i.n === n), t.checklist.find((r) => r.item.endsWith("check-kets")).evidence.find((e) => e.type === "ket_items").items.find((i) => i.n === n)];
const checkIn = (t, id) => t.checklist.find((r) => r.item === "employment_terms/" + id);
const NOTICE_INJ = { notice_after_confirmation: said(NOTICE) };

describe("Fix D: the output check catches inconsistent or tampered results", () => {
  test("D-0 legitimate outputs pass: complete contract, conflicts (C1, C2, C6), stated and negated (C3, C4), rejected and negated quotes, missing items", () => {
    const cases = [
      [BASE, {}], [NOTICE_CONFLICT, NOTICE_INJ], [NOTICE_CONFLICT, { notice_after_confirmation: { found: false, quote: null } }],
      [add(add(BASE, "You are not entitled to paid annual leave during probation."), "You are entitled to 18 days of paid annual leave per calendar year."), { annual_leave: said("You are not entitled to paid annual leave during probation.") }],
      [add(add(BASE, "The sign-on bonus will be paid by the 5th of the following month."), "Notwithstanding clause 4, salary will be paid by the 7th of the following month."), { pay_day: said("The sign-on bonus will be paid by the 5th of the following month.") }],
      [REST_BOTH, { rest_day: said(REST) }], [REST_BOTH, { rest_day: said("No rest day is provided.") }],
      [add(BASE.replace(DEDUCTION, "Monthly deductions: none."), "S$300 will be deducted from your salary each month for staff accommodation."), { fixed_deductions: said("Monthly deductions: none.") }],
      [BASE.replace(REST, "No rest day is provided."), { rest_day: said("No rest day is provided.") }],
      [BASE, { probation: said("Your probation period is twelve (12) months.") }],
      [BASE.replace("You are covered by the Company's group insurance and medical benefits.", ""), {}],
    ];
    for (const [text, inj] of cases) {
      const out = flow(text, inj);
      assert.equal(out.validation.passed, true, JSON.stringify(out.validation.failures));
      assert.deepEqual(validateOutput(makeDocument(text), out, kb), []);
    }
    for (const d of DOCS) { const out = runHiringFlow(kb, scenarioFor(d)); assert.deepEqual(validateOutput(makeDocument(scenarioFor(d).contract_text), out, kb), [], d.id); }
  });
  test("D-1 a conflicting clause removed from the decisive check's evidence is caught", () => {
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { const r = checkIn(t, "check-probation-notice"); r.evidence = r.evidence.filter((e) => !String(e.text).includes("two (2) months")); }), /conflicting clause missing from the evidence/);
  });
  test("D-2 a KET item with conflicting evidence relabelled compliant is caught (in both copies, and in one copy only)", () => {
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { for (const k of ketIn(t, 17)) k.status = "compliant"; }), /KET item 17: compliant on conflicting or negative evidence/);
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { ketIn(t, 17)[1].status = "compliant"; }), /KET items in ket_check and in check-kets differ/);
  });
  test("D-2b a KET part with negated evidence relabelled compliant is caught (stated-and-negated rest day; plain negative rest day)", () => {
    caught(tamper(REST_BOTH, { rest_day: said(REST) }, (t) => { for (const k of ketIn(t, 6)) { k.parts.find((p) => p.part === "rest day").status = "compliant"; k.status = "compliant"; } }), /KET item 6 \(rest day\): compliant on conflicting or negative evidence/);
    const neg = BASE.replace(REST, "No rest day is provided.");
    caught(tamper(neg, { rest_day: said("No rest day is provided.") }, (t) => { for (const k of ketIn(t, 6)) { const p = k.parts.find((x) => x.part === "rest day"); p.status = "compliant"; delete p.negated; } }), /KET item 6 \(rest day\): compliant on a negative statement/);
  });
  test("D-2c a stated-and-negated KET item made not_applicable is caught (review C4)", () => {
    const text = add(BASE.replace(DEDUCTION, "Monthly deductions: none."), "S$300 will be deducted from your salary each month for staff accommodation.");
    caught(tamper(text, { fixed_deductions: said("Monthly deductions: none.") }, (t) => { for (const k of ketIn(t, 10)) { k.status = "not_applicable"; delete k.conflicts; } }), /KET item 10: the contract contradicts itself on fixed_deductions but the item is not_applicable/);
  });
  test("D-3 lawyer review removed from a needs_fact conflict is caught (decisive check; KET item)", () => {
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { checkIn(t, "check-probation-notice").lawyer_review = false; }), /check-probation-notice: contradiction on notice_after_confirmation without lawyer review/);
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { for (const k of ketIn(t, 17)) k.lawyer_review = false; }), /KET item 17: conflict without lawyer review/);
  });
  test("D-4 a conflict check changed to compliant (evidence kept) is caught", () => {
    const f = tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { checkIn(t, "check-probation-notice").status = "compliant"; });
    caught(f, /check-probation-notice: the contract contradicts itself on notice_after_confirmation but the check is compliant/);
    caught(f, /compliant on a clause the contract contradicts/);
  });
  test("D-4b a conflict check changed to compliant with its field link removed is still caught", () => {
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { const r = checkIn(t, "check-probation-notice"); r.status = "compliant"; delete r.about_field; }), /check-probation-notice: compliant on a clause the contract contradicts \(notice_after_confirmation\)/);
  });
  test("D-5 conflict evidence reduced to a single clause is caught (KET item; decisive check)", () => {
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { for (const k of ketIn(t, 17)) k.conflicts.splice(1); }), /KET item 17: conflict evidence reduced to fewer than two clauses/);
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { const r = checkIn(t, "check-probation-notice"); r.evidence = r.evidence.slice(0, 1); }), /conflicting clause missing from the evidence/);
  });
  test("D-6 a fabricated quote inside a reason, a KET reason, a question or a follow-up question is caught", () => {
    const fake = 'The contract states "Either party may terminate this employment without any notice."';
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { checkIn(t, "check-probation-notice").reason = fake; }), /check-probation-notice: quoted text not found in the document/);
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { for (const k of ketIn(t, 17)) k.reason = fake; }), /KET item 17: quoted text not found in the document/);
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { checkIn(t, "check-probation-notice").question = fake; }), /quoted text not found in the document/);
    caught(tamper(NOTICE_CONFLICT, NOTICE_INJ, (t) => { t.follow_up_questions.push(fake); }), /follow_up_questions: quoted text not found in the document/);
  });
  test("D-7 the derived lists and statuses must agree with the results", () => {
    const T = (fn) => tamper(NOTICE_CONFLICT, NOTICE_INJ, fn);
    caught(T((t) => { t.follow_up_questions = t.follow_up_questions.filter((q) => !q.startsWith("KET item 17")); }), /follow_up_questions do not match the results/);
    caught(T((t) => { t.follow_up_questions.push("Is the employee happy?"); }), /follow_up_questions do not match the results/);
    caught(T((t) => { t.confirmation_needed = t.confirmation_needed.filter((c) => !c.item.includes("KET item 17")); }), /confirmation_needed does not match the results/);
    caught(T((t) => { t.confirmation_needed.find((c) => c.item.includes("KET item 17")).lawyer_review = false; }), /confirmation_needed does not match the results/);
    caught(T((t) => { t.lawyer_review = t.lawyer_review.filter((x) => !x.item.endsWith("check-probation-notice")); }), /lawyer_review list does not match the results/);
    caught(T((t) => { t.ket_check.status = "compliant"; }), /ket_check status does not match its items/);
    caught(T((t) => { const k = checkIn(t, "check-kets"); k.status = "compliant"; }), /check-kets is less severe than its KET items/);
    caught(T((t) => { delete checkIn(t, "check-kets").pending_items; }), /check-kets pending items do not match the KET items/);
    caught(T((t) => { checkIn(t, "check-kets").lawyer_review = false; }), /check-kets lost the lawyer review/);
    caught(T((t) => { for (const k of ketIn(t, 14)) k.status = "risk"; }), /KET item 14: status does not match its parts/);
    caught(T((t) => { t.release.status = "released"; }), /release says all items are determined/);
  });
  test("D-8 the pipeline itself blocks release when its own results are inconsistent (validator wired in before release)", () => {
    const out = flow(NOTICE_CONFLICT, NOTICE_INJ);
    assert.equal(out.validation.passed, true);
    assert.notEqual(out.release.status, "blocked");
    // The same validator, given the pipeline's own reference, rejects a tampered result set.
    const t = structuredClone(out);
    checkIn(t, "check-probation-notice").status = "compliant";
    assert.ok(validateOutput(makeDocument(NOTICE_CONFLICT), t, kb).length > 0);
  });
});

// ------------------------------------------------------------------ Fix E: rejected quotes stay internal
// A quote the intake check rejected may be text the model invented. It is kept in internal_audit.extraction_log
// (rejected_quote) and appears nowhere in the customer-facing output.
const shown = (out, text) => JSON.stringify(customerView(out)).includes(text);
const internalRejected = (out, field) => out.internal_audit.extraction_log.filter((e) => e.field === field && e.rejected_quote);

describe("Fix E: rejected quotes are withheld from customer-facing output", () => {
  test("E-1 an invented quote for every extraction field: not in any customer-facing field, kept in the internal audit log, output check passes", () => {
    for (const name of Object.keys(FIELD_SPECS)) {
      const fake = `Zqx invented clause about ${name.replace(/_/g, " ")} for 99 days and S$9,999.`;
      const out = flow(BASE, { [name]: said(fake) });
      assert.equal(out.extraction_check.fields[name].state, "rejected", name);
      assert.ok(!shown(out, "Zqx invented"), `${name}: rejected text shown to the customer`);
      for (const section of ["ket_check", "checklist", "follow_up_questions", "confirmation_needed", "lawyer_review", "release", "extraction_check"]) assert.ok(!JSON.stringify(out[section]).includes("Zqx"), `${name}: ${section}`);
      assert.equal(internalRejected(out, name)[0]?.rejected_quote, fake, `${name}: kept in the internal audit`);
      const entry = out.extraction_check.log.find((e) => e.field === name && e.event === "rejected");
      assert.equal(entry.rejected_quote_withheld, true, name);
      assert.ok(entry.reasons.length, `${name}: the reasons stay visible`);
      assert.equal(out.validation.passed, true, name);
      assert.deepEqual(validateOutput(makeDocument(BASE), out, kb), [], name);
    }
  });
  test("E-2 a real clause offered for the wrong item (bonus date for the salary pay date; probation notice for notice after confirmation): withheld from the customer log, kept internally with its clause", () => {
    const bonus = "The sign-on bonus will be paid by the 5th of the following month.";
    const pn = "During probation, either party may terminate this employment by giving one (1) day's notice.";
    for (const [text, field, quote] of [[add(BASE, bonus), "pay_day", bonus], [BASE, "notice_after_confirmation", pn]]) {
      const out = flow(text, { [field]: said(quote) });
      assert.ok(!out.extraction_check.log.some((e) => e.field === field && (e.quote === quote || e.rejected_quote || e.rejected_context)), field);
      const internal = internalRejected(out, field)[0];
      assert.equal(internal.rejected_quote, quote);
      assert.ok(internal.rejected_context);
      assert.equal(out.validation.passed, true);
    }
  });
  test("E-3 valid quotes are still shown: with one field rejected, the verified clauses of other items stay in the KET items, the checks and the customer log", () => {
    const out = flow(BASE, { probation: said("Your probation period is twelve (12) months.") });
    assert.ok(!shown(out, "twelve (12) months"));
    assert.ok(REST.includes(ketOf(out, 6, "rest day").quote), "verified rest-day quote still shown");
    assert.ok(annualCheck(out).evidence.some((e) => e.text === ANNUAL));
    assert.ok(noticeCheck(out).evidence.some((e) => e.type === "quote"));
    const conflict = flow(add(BASE, "Either party may terminate this employment by giving two (2) months' notice."), { notice_after_confirmation: said(NOTICE) });
    assert.ok(conflict.extraction_check.log.find((e) => e.event === "conflicting").conflicts.some((c) => c.quote.includes("two (2) months")), "verified conflict clauses stay visible");
  });
  test("E-4 follow-up questions stay useful without the rejected text: they name the item and ask where the contract states it", () => {
    const out = flow(BASE, { probation: said("Your probation period is twelve (12) months."), pay_day: said("Salary will be paid by the 1st of each month.") });
    assert.ok(out.follow_up_questions.includes("KET item 16 (probation period): Please confirm where the contract states probation period."));
    assert.ok(out.follow_up_questions.includes("When is salary paid each month?"));
    for (const q of out.follow_up_questions) assert.ok(!/twelve \(12\)|by the 1st of each month/.test(q), q);
    const c = out.confirmation_needed.find((x) => x.item.includes("KET item 16"));
    assert.equal(c.needs, "customer");
  });
  test("E-5 a conflict found behind an invented quote (review C1): the clauses are shown, the invented quote is not", () => {
    const fake = "You are entitled to 21 days of paid annual leave per year.";
    const out = flow(add(add(BASE, "You are not entitled to paid annual leave during probation."), "You are entitled to 18 days of paid annual leave per calendar year."), { annual_leave: said(fake) });
    assert.ok(!shown(out, fake));
    const entry = out.extraction_check.log.findLast((e) => e.field === "annual_leave" && e.event === "conflicting");
    assert.equal(entry.rejected_quote_withheld, true);
    assert.equal(entry.conflicts.length, 2);
    assert.equal(out.internal_audit.extraction_log.findLast((e) => e.field === "annual_leave" && e.event === "conflicting").rejected_quote, fake);
    assert.equal(out.validation.passed, true);
  });
  test("E-6 the internal audit log is the intake check's log, unchanged", () => {
    const inj = { probation: said("Your probation period is twelve (12) months."), notice_after_confirmation: said("During probation, either party may terminate this employment by giving one (1) day's notice.") };
    const out = flow(BASE, inj);
    const doc = makeDocument(BASE);
    const direct = verifyExtraction(doc, { ...extractEmploymentContract(doc), ...inj }, { detector: extractEmploymentContract(doc) }).log;
    assert.deepEqual(out.internal_audit.extraction_log, JSON.parse(JSON.stringify(direct)));
    assert.equal(out.internal_audit.audience, "internal");
    assert.ok(!("internal_audit" in customerView(out)));
  });
  test("E-7 the output check rejects a rejected quote planted in any customer-facing field", () => {
    const fake = "Your probation period is twelve (12) months.";
    const inj = { probation: said(fake) };
    const T = (fn) => tamper(BASE, inj, fn);
    const re = /shows a rejected quote \(probation\) that is not in the document/;
    caught(T((t) => { for (const k of ketIn(t, 16)) k.reason += " " + fake; }), re);
    caught(T((t) => { checkIn(t, "check-probation-notice").reason = fake; }), re);
    caught(T((t) => { checkIn(t, "check-probation-notice").action = "Change: " + fake; }), re);
    caught(T((t) => { t.follow_up_questions[0] = "Is this right: " + fake; }), re);
    caught(T((t) => { t.confirmation_needed[0].question = fake; }), re);
    caught(T((t) => { t.lawyer_review[0].why = fake; }), re);
    caught(T((t) => { const e = t.extraction_check.log.find((x) => x.field === "probation" && x.event === "rejected"); e.rejected_quote = fake; }), /extraction_check.log: shows the rejected quote for probation|shows a rejected quote \(probation\)/);
    const pn = "During probation, either party may terminate this employment by giving one (1) day's notice.";
    caught(tamper(BASE, { notice_after_confirmation: said(pn) }, (t) => { const e = t.extraction_check.log.find((x) => x.field === "notice_after_confirmation" && x.event === "rejected"); e.quote = pn; }), /extraction_check.log: shows the rejected quote for notice_after_confirmation/);
  });
});

// ------------------------------------------------------------------ G6 (first part): negation coverage
// Negative wordings that were read as positive statements, and a conditional rest day. The classification must be the
// same whatever the model answered: the clause quoted, "not stated", an invented (rejected) quote, or a fragment.
const G6_POS = { rest_day: REST, medical_benefits: "You are covered by the Company's group insurance and medical benefits.", probation: "Your probation period is three (3) months." };
const G6_KET = { rest_day: [6, "rest day"], medical_benefits: [15], probation: [16] };
const G6_UNKNOWN = { has_medical_benefits: null, has_probation: null };
const PROBATION_NOTICE_CLAUSE = "During probation, either party may terminate this employment by giving one (1) day's notice.";
const g6Ket = (out, field) => ketOf(out, ...G6_KET[field]);
const g6Answers = (clause) => ({
  "the clause quoted": said(clause), "not stated": { found: false, quote: null },
  "an invented quote (rejected)": said("Zqx invented clause for this item, never in the contract."),
  "a fragment of the clause": said(clause.split(/[:,]/).pop().trim()),
});
// [field, wording, expected state, expected KET status, lawyer review, why]
const G6_CASES = [
  ["rest_day", "Rest day: none.", "negated", "unverified", false, "G1 rule: a negative statement is not a statement of the item; lawyer review"],
  ["rest_day", "You will not have a rest day.", "negated", "unverified", false, "same"],
  ["medical_benefits", "Medical benefits: none.", "negated", "not_applicable", false, "G1 rule: has_medical_benefits = false from the contract when no fact is given"],
  ["medical_benefits", "You will not be covered by medical benefits.", "negated", "not_applicable", false, "same (already recognised before G6)"],
  ["probation", "Probation: not applicable.", "negated", "needs_fact", true, "the contract also has a probation-period notice clause, a statement of probation: stated and negated (Fix A)"],
  ["probation", "You will not serve a probation period.", "negated", "needs_fact", true, "same"],
];

describe("G6 (first part): negative wordings are never read as positive evidence", () => {
  for (const [field, clause, state, ketStatus, lr, why] of G6_CASES) {
    test(`G6N "${clause}": ${state}, KET ${ketStatus}, whatever the model answered (${why})`, () => {
      const text = BASE.replace(G6_POS[field], clause);
      for (const [label, answer] of Object.entries(g6Answers(clause))) {
        const out = flow(text, { [field]: answer }, G6_UNKNOWN);
        assert.equal(out.extraction_check.fields[field].state, state, label);
        const k = g6Ket(out, field);
        assert.equal(k.status, ketStatus, label);
        assert.notEqual(k.status, "compliant", label);
        if (lr) assert.equal(k.lawyer_review, true, label);
        for (const r of out.checklist) if (r.status === "compliant") assert.ok(!r.evidence.some((e) => String(e.text).includes(clause)), `${label}: ${r.item} compliant on the negative clause`);
        assert.equal(out.validation.passed, true, label);
        assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), `${label}: rejected quote shown`);
        if (label.startsWith("an invented")) assert.ok(out.internal_audit.extraction_log.some((e) => e.field === field && e.rejected_quote?.startsWith("Zqx")), "rejected quote kept internally");
      }
    });
  }
  test("G6N-7 with the contract's positive clause as well: stated and negated (Fix A), needs_fact with lawyer review, for both model choices", () => {
    for (const [field, clause] of G6_CASES.map((c) => [c[0], c[1]])) {
      for (const quoted of [clause, G6_POS[field]]) {
        const out = flow(add(BASE.replace(G6_POS[field], clause), G6_POS[field]), { [field]: said(quoted) }, G6_UNKNOWN);
        const k = g6Ket(out, field);
        assert.equal(k.status, "needs_fact", `${clause} / ${quoted}`);
        assert.equal(k.lawyer_review, true);
        assert.ok(k.conflicts.some((c) => c.kind === "negative") && k.conflicts.some((c) => c.kind === "positive"));
      }
    }
  });
  test("G6N-8 probation negated in a contract without a probation-period notice clause: not_applicable by the existing G1 rule (fact has_probation = false from the contract); a customer fact of true gives needs_fact", () => {
    const text = BASE.replace(PROBATION_NOTICE_CLAUSE, "");
    for (const clause of ["Probation: not applicable.", "You will not serve a probation period."]) {
      for (const answer of [said(clause), { found: false, quote: null }]) {
        const out = flow(text.replace(G6_POS.probation, clause), { probation: answer }, G6_UNKNOWN);
        assert.equal(ketOf(out, 16).status, "not_applicable", clause);
        assert.match(ketOf(out, 16).reason, /has_probation = false, from the contract/);
      }
      const told = flow(text.replace(G6_POS.probation, clause), { probation: said(clause) }, { has_probation: true });
      assert.equal(ketOf(told, 16).status, "needs_fact");
    }
  });
  test("G6N-9 qualified or excepted negative wordings stay qualified or unread (G1 safeguards kept)", () => {
    const q = flow(BASE.replace(REST, "During probation, you will not have a rest day."), { rest_day: said("During probation, you will not have a rest day.") });
    assert.equal(ketOf(q, 6, "rest day").status, "needs_fact");
    const e = flow(BASE.replace(G6_POS.medical_benefits, "Medical benefits: none other than the outpatient scheme."), { medical_benefits: said("Medical benefits: none other than the outpatient scheme.") }, G6_UNKNOWN);
    assert.notEqual(e.extraction_check.fields.medical_benefits.state, "negated");
    assert.notEqual(ketOf(e, 15).status, "compliant");
  });
  test("G6N-10 headed positive wordings are still read as positive ('Rest day: Sunday.', 'Probation: three (3) months.')", () => {
    const out = flow(BASE.replace(REST, "Rest day: Sunday.").replace(G6_POS.probation, "Probation: three (3) months."), { rest_day: said("Rest day: Sunday."), probation: said("Probation: three (3) months.") });
    assert.equal(out.extraction_check.fields.rest_day.state, "verified");
    assert.equal(out.extraction_check.fields.probation.state, "verified");
    assert.equal(ketOf(out, 6, "rest day").status, "compliant");
  });
});

describe("G6 (first part): a rest day stated only on a condition", () => {
  const COND = "If a rest day is granted, it will be Sunday.";
  test("G6C-1 alone: possibly stated, KET rest day needs_fact with its own question, whatever the model answered", () => {
    const text = BASE.replace(REST, COND);
    for (const [label, answer] of Object.entries(g6Answers(COND))) {
      const out = flow(text, { rest_day: answer });
      assert.equal(out.extraction_check.fields.rest_day.state, "possibly_stated", label);
      const p = ketOf(out, 6, "rest day");
      assert.equal(p.status, "needs_fact", label);
      assert.match(p.reason, /only on a condition/, label);
      assert.equal(p.candidate_quote, COND, label);
      assert.ok(out.follow_up_questions.some((q) => q.startsWith("KET item 6 (rest day)") && /only on a condition/.test(q)), label);
      assert.equal(out.validation.passed, true, label);
    }
  });
  test("G6C-2 with an unconditional 'Your rest day is Sunday.' as well: needs_fact for both model choices (which applies is not decided)", () => {
    for (const quoted of [COND, REST]) {
      const out = flow(add(BASE, COND), { rest_day: said(quoted) });
      assert.equal(ketOf(out, 6, "rest day").status, "needs_fact", quoted);
      assert.equal(out.validation.passed, true);
    }
  });
  test("G6C-3 a rest-day clause that is not conditional on the rest day being granted is unaffected ('If you work on your rest day, ...')", () => {
    const out = flow(add(BASE, "If you work on your rest day, you will be paid at the rest-day rate."), { rest_day: said(REST) });
    assert.equal(out.extraction_check.fields.rest_day.state, "verified");
    assert.equal(ketOf(out, 6, "rest day").status, "compliant");
  });
});

// ------------------------------------------------------------------ G4: a general reference to the law
// "Notice ... as provided in the Employment Act" is not a stated notice period. Evidence state law_reference: alone, KET
// item 17 unverified (lawyer review) and the notice check needs_fact; with a stated period elsewhere, needs_fact with
// lawyer review and both kept; with contradictory clauses, the G3 conflict with the reference kept. The same whatever
// the model answered. The legal effect of the reference is not decided.
const LAW_REF = "After confirmation, notice of termination shall be as provided in the Employment Act.";
const LAW_REF_PLAIN = "Notice of termination shall be as provided in the Employment Act.";
const NOTICE_F = "notice_after_confirmation";
const g4 = (out) => ({ state: out.extraction_check.fields[NOTICE_F].state, ket: ketOf(out, 17), check: noticeCheck(out) });
const g4Answers = (clause) => ({
  "the clause quoted": said(clause), "not stated": { found: false, quote: null },
  "an invented quote (rejected)": said("Zqx after confirmation, notice is one week."),
  "a fragment without the word notice": said("as provided in the Employment Act."),
  "a partial quote": said(clause.replace(/^After confirmation, /, "")),
});
function g4Common(out, label) {
  assert.equal(out.validation.passed, true, label);
  assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), `${label}: rejected quote shown`);
  for (const r of out.checklist) if (r.status === "compliant") assert.ok(!r.evidence.some((e) => /Employment Act/.test(String(e.text))), `${label}: ${r.item} compliant on the reference to the law`);
}

describe("G4: a general reference to the Employment Act is not a stated notice period", () => {
  test("G4-1 reference alone: law_reference, KET 17 unverified with lawyer review, notice check needs_fact with lawyer review and a question, for every model answer", () => {
    const text = BASE.replace(NOTICE, LAW_REF);
    for (const [label, answer] of Object.entries(g4Answers(LAW_REF))) {
      const out = flow(text, { [NOTICE_F]: answer });
      const r = g4(out);
      assert.equal(r.state, "law_reference", label);
      assert.equal(r.ket.status, "unverified", label);
      assert.equal(r.ket.lawyer_review, true, label);
      assert.match(r.ket.reason, /refers to the law instead of stating/, label);
      assert.equal(r.check.status, "needs_fact", label);
      assert.equal(r.check.lawyer_review, true, label);
      assert.ok(r.check.question, label);
      assert.ok(r.check.evidence.some((e) => e.text === LAW_REF), `${label}: the reference is kept as evidence`);
      assert.ok(out.confirmation_needed.some((c) => c.item.includes("KET item 17") && c.needs === "lawyer_review"), label);
      g4Common(out, label);
      if (label.startsWith("an invented")) assert.ok(out.internal_audit.extraction_log.some((e) => e.field === NOTICE_F && e.rejected_quote?.startsWith("Zqx")), "rejected quote kept internally");
    }
  });
  test("G4-2 other general references: 'statutory notice', 'in accordance with the Act', 'as required by law' (no period stated)", () => {
    for (const clause of ["After confirmation, either party may terminate this employment by giving statutory notice.", "After confirmation, notice shall be given in accordance with the Act.", "After confirmation, either party shall give notice as required by law."]) {
      const out = flow(BASE.replace(NOTICE, clause), { [NOTICE_F]: said(clause) });
      assert.equal(g4(out).state, "law_reference", clause);
      assert.equal(g4(out).ket.status, "unverified", clause);
      g4Common(out, clause);
    }
  });
  test("G4-3 explicit notice durations are unchanged: verified, KET 17 compliant (notice check as before)", () => {
    const out = flow(BASE, { [NOTICE_F]: said(NOTICE) });
    assert.equal(g4(out).state, "verified");
    assert.equal(g4(out).ket.status, "compliant");
    assert.equal(g4(out).check.status, "risk"); // employee 1 month, Company 2 weeks: unchanged rule
    const equal = "After confirmation, either party may terminate this employment by giving one (1) month's notice.";
    assert.equal(g4(flow(BASE.replace(NOTICE, equal), { [NOTICE_F]: said(equal) })).check.status, "compliant");
  });
  test("G4-4 a stated period that also mentions the Act in the same clause is read as stating the period", () => {
    const clause = "After confirmation, either party may terminate this employment by giving one (1) month's notice in accordance with the Employment Act.";
    const out = flow(BASE.replace(NOTICE, clause), { [NOTICE_F]: said(clause) });
    assert.equal(g4(out).state, "verified");
    assert.equal(g4(out).ket.status, "compliant");
    assert.equal(g4(out).check.status, "compliant");
  });
  test("G4-5 a reference in one clause and a stated period in another: needs_fact with lawyer review, both kept, for every model answer", () => {
    const text = add(BASE, LAW_REF_PLAIN);
    for (const [label, answer] of Object.entries({ "the stated period quoted": said(NOTICE), "the reference quoted": said(LAW_REF_PLAIN), "not stated": { found: false, quote: null }, "an invented quote": said("Zqx notice is one week."), "a fragment": said("as provided in the Employment Act.") })) {
      const out = flow(text, { [NOTICE_F]: answer });
      const r = g4(out);
      assert.equal(r.state, "law_reference", label);
      assert.equal(r.ket.status, "needs_fact", label);
      assert.equal(r.ket.lawyer_review, true, label);
      assert.deepEqual(r.ket.conflicts.map((c) => c.kind).sort(), ["law_reference", "positive"], label);
      assert.equal(r.check.status, "needs_fact", label);
      assert.equal(r.check.lawyer_review, true, label);
      for (const q of [NOTICE, LAW_REF_PLAIN]) assert.ok(r.check.evidence.some((e) => e.text.includes(q)), `${label}: ${q}`); // a clause heading may be attached (no paragraph breaks)
      g4Common(out, label);
    }
  });
  test("G4-6 a reference plus contradictory stated clauses: the G3 conflict stands (needs_fact, lawyer review) and the reference is kept with the clauses, for every model answer", () => {
    const text = add(add(BASE, "Either party may terminate this employment by giving two (2) months' notice."), LAW_REF_PLAIN);
    for (const [label, answer] of Object.entries({ "clause 11 quoted": said(NOTICE), "the reference quoted": said(LAW_REF_PLAIN), "not stated": { found: false, quote: null }, "an invented quote": said("Zqx notice is one week.") })) {
      const out = flow(text, { [NOTICE_F]: answer });
      const r = g4(out);
      assert.equal(r.state, "conflicting", label);
      assert.equal(r.ket.status, "needs_fact", label);
      assert.equal(r.ket.lawyer_review, true, label);
      assert.ok(r.ket.conflicts.some((c) => c.kind === "law_reference" && c.quote.includes(LAW_REF_PLAIN)), `${label}: reference kept`);
      assert.ok(r.ket.conflicts.filter((c) => c.value !== null).length >= 2, label);
      assert.equal(r.check.status, "needs_fact", label);
      assert.equal(r.check.lawyer_review, true, label);
      g4Common(out, label);
    }
  });
  test("G4-7 the output check: a law-reference item relabelled compliant, or its stated clause dropped, is caught", () => {
    const text = add(BASE, LAW_REF_PLAIN);
    caught(tamper(text, { [NOTICE_F]: said(NOTICE) }, (t) => { for (const k of ketIn(t, 17)) k.status = "compliant"; }), /KET item 17/);
    caught(tamper(text, { [NOTICE_F]: said(NOTICE) }, (t) => { const r = checkIn(t, "check-probation-notice"); r.evidence = r.evidence.filter((e) => e.text !== NOTICE); }), /conflicting clause missing from the evidence/);
  });
  test("G4-8 the governing-law clause and other clauses that mention the law are not notice references", () => {
    const out = flow(BASE, { [NOTICE_F]: said(NOTICE) });
    assert.ok(out.contract_text === undefined);
    assert.equal(g4(out).state, "verified");
    assert.ok(!out.extraction_check.log.some((e) => e.event === "law_reference"));
  });
});

// ------------------------------------------------------------------ G5: annual-leave wording that does not establish the entitlement
// A carry-forward clause is not the entitlement; discretionary or uncertain wording ("up to 14 days", "at the Company's
// discretion", "to be confirmed") does not fix it. Either gives possibly_stated: KET item 14 and the annual-leave check
// needs_fact with a question, never compliant, whatever the model answered. Clear entitlements are read as before.
const AL = "annual_leave";
const CARRY = "Unused annual leave of up to 5 days may be carried forward to the next year.";
const DISCRETION = "Annual leave is at the Company's discretion and may be up to 14 days.";
// KET item 14 has parts; annual leave is its "annual leave" part. Details of the field (kind, candidate) come from the
// internal log; the customer-facing field list shows the state only.
const g5Leave = (out) => {
  const events = out.internal_audit.extraction_log.filter((e) => e.field === AL);
  const kind = events.filter((e) => e.event === "uncertain_entitlement").pop()?.kind;
  return { field: { state: out.extraction_check.fields[AL].state, uncertain: kind }, events, ket: ketOf(out, 14, "annual leave"), check: annualCheck(out) };
};
const g5Answers = (clause, fragment) => ({
  "the clause quoted": said(clause), "not stated": { found: false, quote: null },
  "an invented quote (rejected)": said("Zqx you are entitled to 21 days of annual leave."), "a fragment of the clause": said(fragment),
});
function g5Pending(out, label, clause) {
  const r = g5Leave(out);
  assert.equal(r.field.state, "possibly_stated", label);
  assert.equal(r.ket.status, "needs_fact", label);
  assert.equal(r.check.status, "needs_fact", label);
  assert.ok(r.ket.question && r.check.question, `${label}: questions`);
  if (clause) assert.ok(r.ket.candidate_quote.includes(clause), `${label}: the exact clause is kept`);
  assert.ok(out.follow_up_questions.some((q) => q.startsWith("KET item 14")), `${label}: KET 14 asked`);
  for (const row of out.checklist) if (row.status === "compliant") assert.ok(!row.evidence.some((e) => clause && String(e.text).includes(clause)), `${label}: ${row.item} compliant on the clause`);
  assert.equal(out.validation.passed, true, label);
  assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), `${label}: rejected quote shown`);
  if (label.startsWith("an invented")) assert.ok(out.internal_audit.extraction_log.some((e) => e.field === AL && e.rejected_quote?.startsWith("Zqx")), "rejected quote kept internally");
  return r;
}

describe("G5: annual-leave wording that does not establish the entitlement", () => {
  test("G5-1 a carry-forward clause alone is not the entitlement: needs_fact, the clause kept, for every model answer", () => {
    const text = BASE.replace(ANNUAL, CARRY);
    for (const [label, answer] of Object.entries(g5Answers(CARRY, "up to 5 days may be carried forward"))) {
      const r = g5Pending(flow(text, { [AL]: answer }), label, CARRY);
      assert.equal(r.field.uncertain, "other_subject", label);
      assert.match(r.ket.reason, /carrying forward/, label);
      assert.notEqual(r.check.status, "risk", `${label}: the 5 carried-forward days are not read as the entitlement`);
    }
  });
  test("G5-2 explicit entitlements are read as before, also next to a carry-forward clause and within the same clause (either order)", () => {
    assert.equal(g5Leave(flow(BASE, { [AL]: said(ANNUAL) })).ket.status, "compliant");
    const sep = flow(add(BASE, CARRY), { [AL]: said(ANNUAL) });
    assert.equal(g5Leave(sep).field.state, "verified");
    assert.equal(g5Leave(sep).check.status, "compliant");
    for (const clause of ["You are entitled to 14 days of paid annual leave per year; up to 5 unused days of annual leave may be carried forward.", "Up to 5 unused days of annual leave may be carried forward; you are entitled to 14 days of paid annual leave per year."]) {
      const r = g5Leave(flow(BASE.replace(ANNUAL, clause), { [AL]: said(clause) }));
      assert.equal(r.field.state, "verified", clause);
      assert.match(r.check.reason, /^14 days a year/, clause);
      assert.equal(r.ket.status, "compliant", clause);
      assert.equal(r.check.status, "compliant", clause);
    }
    const headed = "Annual leave: 14 days per calendar year.";
    assert.equal(g5Leave(flow(BASE.replace(ANNUAL, headed), { [AL]: said(headed) })).check.status, "compliant");
  });
  test("G5-3 explicit entitlement plus a carry-forward clause, model quotes the carry-forward clause, says not stated or gives an invented quote: never compliant on the carry-forward clause, no false conflict, the entitlement clause offered as the candidate", () => {
    const text = add(BASE, CARRY);
    for (const [label, answer] of Object.entries({ "carry-forward quoted": said(CARRY), "not stated": { found: false, quote: null }, "an invented quote": said("Zqx 21 days.") })) {
      const out = flow(text, { [AL]: answer });
      const r = g5Leave(out);
      assert.equal(r.field.state, "possibly_stated", label);
      assert.ok(!/^5 days/.test(r.check.reason), label);
      assert.ok(r.ket.candidate_quote.includes(ANNUAL), `${label}: candidate is the entitlement clause`);
      assert.equal(r.events.some((e) => e.event === "conflicting"), false, `${label}: no false conflict`);
      assert.equal(r.ket.status, "needs_fact", label);
      assert.equal(r.check.status, "needs_fact", label);
      assert.equal(out.validation.passed, true, label);
    }
  });
  test("G5-4 discretionary wording: needs_fact with its own reason and question, the clause kept, for every model answer", () => {
    for (const [clause, fragment] of [[DISCRETION, "may be up to 14 days"], ["Annual leave may be granted at the sole discretion of the Company.", "sole discretion of the Company"]]) {
      const text = BASE.replace(ANNUAL, clause);
      for (const [label, answer] of Object.entries(g5Answers(clause, fragment))) {
        const r = g5Pending(flow(text, { [AL]: answer }), `${clause} / ${label}`, clause);
        assert.equal(r.field.uncertain, "discretionary");
        assert.match(r.ket.reason, /discretionary or not fixed/);
      }
    }
  });
  test("G5-5 uncertain or incomplete wording: 'up to 14 days', 'a maximum of 14 days', 'to be confirmed', 'may be granted'", () => {
    for (const [clause, fragment] of [["You may be granted up to 14 days of annual leave.", "up to 14 days of annual leave"], ["Annual leave is a maximum of 14 days per year.", "a maximum of 14 days per year"], ["Annual leave: to be confirmed.", "to be confirmed"], ["Annual leave may be granted by your manager.", "may be granted by your manager"]]) {
      const text = BASE.replace(ANNUAL, clause);
      for (const [label, answer] of Object.entries(g5Answers(clause, fragment))) g5Pending(flow(text, { [AL]: answer }), `${clause} / ${label}`, clause);
    }
  });
  test("G5-6 a fixed entitlement and, in another clause, discretionary wording: needs_fact for both model choices, both clauses kept", () => {
    const text = add(BASE, DISCRETION);
    for (const quoted of [ANNUAL, DISCRETION]) {
      const r = g5Pending(flow(text, { [AL]: said(quoted) }), quoted, DISCRETION);
      assert.ok(r.events.some((e) => e.event === "uncertain_entitlement" && e.also_stated?.includes(ANNUAL)), "the fixed entitlement is kept");
      assert.match(r.ket.reason, /fixed entitlement/);
    }
  });
  test("G5-7 earlier safeguards prevail: a negative statement stays negated, contradictory entitlements stay conflicting (G3), a reference to a policy stays reference_only", () => {
    const neg = flow(add(BASE.replace(ANNUAL, "You are not entitled to paid annual leave."), DISCRETION), { [AL]: said("You are not entitled to paid annual leave.") });
    assert.equal(g5Leave(neg).field.state, "negated");
    assert.notEqual(g5Leave(neg).ket.status, "compliant");
    const conf = flow(add(add(BASE, "You are entitled to 21 days of paid annual leave per calendar year."), DISCRETION), { [AL]: said(ANNUAL) });
    assert.equal(g5Leave(conf).field.state, "conflicting");
    assert.equal(g5Leave(conf).ket.lawyer_review, true);
    const ref = "Annual leave is granted in accordance with the Company's leave policy.";
    assert.equal(g5Leave(flow(BASE.replace(ANNUAL, ref), { [AL]: said(ref) })).field.state, "reference_only");
  });
  test("G5-8 the output check: a discretionary or carry-forward result relabelled compliant is caught", () => {
    caught(tamper(BASE.replace(ANNUAL, DISCRETION), { [AL]: said(DISCRETION) }, (t) => { for (const k of ketIn(t, 14)) k.status = "compliant"; }), /KET item 14/);
    caught(tamper(BASE.replace(ANNUAL, CARRY), { [AL]: said(CARRY) }, (t) => { checkIn(t, "check-annual-leave").status = "compliant"; }), /check-annual-leave/);
  });
  test("G5-9 other leave fields are unaffected: 'Hospitalisation leave: up to 60 days a year' is still read as stated", () => {
    const H = "Hospitalisation leave: up to 60 days a year, inclusive of outpatient sick leave.";
    const out = flow(BASE.replace("Medical leave is granted in accordance with the Company's policy.", `Outpatient sick leave: 14 days a year after 3 months' service. ${H}`), { [AL]: said(ANNUAL), hospitalisation_leave: said(H) });
    assert.equal(out.extraction_check.fields.hospitalisation_leave.state, "verified");
    assert.equal(out.extraction_check.fields[AL].state, "verified");
    assert.ok(!out.internal_audit.extraction_log.some((e) => e.event === "uncertain_entitlement"), "no uncertain wording read");
  });
});

// ------------------------------------------------------------------ G6 (remaining): field rules too narrow for common wording
// W1, W2, W8 (hours), N7 (notice "from either side"), R7, R8 (plural rest days, off-days), S4 ("SGD"). Widened positive
// wording must not let negative, conditional, partial or contradictory wording through; "not stated" gives needs_fact.
const NS = { found: false, quote: null };
const INVENTED = said("Zqx invented clause text, never in the contract.");
function g6rCommon(out, label) {
  assert.equal(out.validation.passed, true, label);
  assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), `${label}: rejected quote shown`);
}
const hoursKet = (out) => ketOf(out, 6, "daily working hours");
const restKet = (out) => ketOf(out, 6, "rest day");
const salaryKet = (out) => ketOf(out, 8);

describe("G6 (remaining): common positive wording, without letting negative, conditional or partial wording through", () => {
  test("G6R-1 hours '9am-6pm', '09:00 to 18:00', 'between 9 am and 6 pm': verified when quoted (fragment or clause); not stated gives needs_fact; an invented quote is rejected", () => {
    for (const [clause, fragment] of [["Normal working hours are Monday to Friday, 9am-6pm.", "9am-6pm"], ["Normal working hours are Monday to Friday, 09:00 to 18:00.", "09:00 to 18:00"], ["You will work between 9 am and 6 pm, Monday to Friday.", "between 9 am and 6 pm"]]) {
      const text = BASE.replace(HOURS, clause);
      for (const q of [fragment, clause]) {
        const out = flow(text, { daily_hours: said(q) });
        assert.equal(out.extraction_check.fields.daily_hours.state, "verified", q);
        assert.equal(hoursKet(out).status, "compliant", q);
        g6rCommon(out, q);
      }
      const ns = flow(text, { daily_hours: NS });
      assert.equal(ns.extraction_check.fields.daily_hours.state, "possibly_stated", `${clause}: not stated`);
      assert.equal(hoursKet(ns).status, "needs_fact", `${clause}: not stated is never risk when the contract states it`);
      const inv = flow(text, { daily_hours: INVENTED });
      assert.equal(hoursKet(inv).status, "needs_fact");
      g6rCommon(inv, `${clause}: invented`);
    }
  });
  test("G6R-2 hours safeguards: an overtime range (quoted or as a fragment) and a short range from a clause not about working hours are not the daily hours; short incomplete quotes stay too short", () => {
    const OT = "Overtime between 6 pm and 10 pm will be paid at 1.5 times the hourly basic rate.";
    for (const q of [OT, "between 6 pm and 10 pm"]) {
      const out = flow(add(BASE, OT), { daily_hours: said(q) });
      assert.equal(out.extraction_check.fields.daily_hours.state, "rejected", q);
      assert.notEqual(hoursKet(out).status, "compliant", q);
    }
    const meeting = flow(add(BASE, "Team meetings are held on Mondays 9am-6pm."), { daily_hours: said("9am-6pm") });
    assert.equal(meeting.extraction_check.fields.daily_hours.state, "rejected");
    const short = flow(BASE.replace(HOURS, "Normal working hours are Monday to Friday, 9am-6pm."), { daily_hours: said("9am") });
    assert.equal(short.extraction_check.fields.daily_hours.state, "rejected");
    assert.equal(hoursKet(flow(BASE, { daily_hours: said(HOURS) })).status, "compliant", "existing wording unchanged");
  });
  test("G6R-3 plural rest days, off-days and days off are read as stated for the clause quoted; not stated gives needs_fact", () => {
    for (const clause of ["Your rest days are Saturday and Sunday.", "Your off-days are Saturdays and Sundays.", "Your days off are Saturdays and Sundays."]) {
      const text = BASE.replace(REST, clause);
      const out = flow(text, { rest_day: said(clause) });
      assert.equal(out.extraction_check.fields.rest_day.state, "verified", clause);
      assert.equal(restKet(out).status, "compliant", clause);
      assert.equal(restKet(flow(text, { rest_day: NS })).status, "needs_fact", `${clause}: not stated`);
      assert.equal(restKet(flow(text, { rest_day: INVENTED })).status, "needs_fact", `${clause}: invented`);
    }
  });
  test("G6R-4 plural and off-day negatives and conditionals are never read as positive, whatever the model answered", () => {
    for (const [clause, state, status] of [["You will not have any off-days.", "negated", "unverified"], ["No off-days are provided.", "negated", "unverified"], ["Off-days: none.", "negated", "unverified"], ["Rest days: none.", "negated", "unverified"], ["If off-days are granted, they will be Saturdays and Sundays.", "possibly_stated", "needs_fact"]]) {
      const text = BASE.replace(REST, clause);
      for (const [label, answer] of Object.entries({ quoted: said(clause), "not stated": NS, invented: INVENTED })) {
        const out = flow(text, { rest_day: answer });
        assert.equal(out.extraction_check.fields.rest_day.state, state, `${clause} / ${label}`);
        assert.equal(restKet(out).status, status, `${clause} / ${label}`);
        g6rCommon(out, `${clause} / ${label}`);
      }
    }
  });
  test("G6R-5 a plural positive and an off-day negative in the same contract: needs_fact with lawyer review for both model choices (Fix A)", () => {
    const POS = "Your rest days are Saturday and Sunday.", NEG = "You will not have any off-days.";
    for (const q of [POS, NEG]) {
      const k = restKet(flow(BASE.replace(REST, `${POS} ${NEG}`), { rest_day: said(q) }));
      assert.equal(k.status, "needs_fact", q);
      assert.equal(k.lawyer_review, true, q);
    }
  });
  test("G6R-6 notice 'from either side': both periods read (KET 17 and the notice check compliant, for the clause or a fragment); not stated gives needs_fact; contradictory clauses keep the G3 conflict; 'no notice ... from either side' stays negated", () => {
    const N7 = "After confirmation, one month's written notice is required from either side.";
    const text = BASE.replace(NOTICE, N7);
    for (const q of [N7, "one month's written notice is required from either side"]) {
      const out = flow(text, { notice_after_confirmation: said(q) });
      assert.equal(ketOf(out, 17).status, "compliant", q);
      assert.equal(noticeCheck(out).status, "compliant", q);
    }
    assert.equal(noticeCheck(flow(text, { notice_after_confirmation: NS })).status, "needs_fact");
    assert.equal(noticeCheck(flow(text, { notice_after_confirmation: INVENTED })).status, "needs_fact");
    const conflict = add(text, "Either party may terminate this employment by giving two (2) months' notice.");
    for (const q of [N7, "Either party may terminate this employment by giving two (2) months' notice."]) {
      const out = flow(conflict, { notice_after_confirmation: said(q) });
      assert.equal(out.extraction_check.fields.notice_after_confirmation.state, "conflicting", q);
      assert.equal(ketOf(out, 17).lawyer_review, true, q);
      assert.equal(noticeCheck(out).status, "needs_fact", q);
    }
    const NEG = "After confirmation, no notice is required from either side.";
    const neg = flow(BASE.replace(NOTICE, NEG), { notice_after_confirmation: said(NEG) });
    assert.equal(neg.extraction_check.fields.notice_after_confirmation.state, "negated");
    assert.notEqual(noticeCheck(neg).status, "compliant");
  });
  test("G6R-7 salary 'SGD 9,200': read as 9,200 when quoted; not stated gives needs_fact; another currency code is not read; contradictory amounts keep the G3 conflict", () => {
    const S4 = "Your basic salary is SGD 9,200 per month.";
    const text = BASE.replace(SALARY, S4);
    assert.equal(salaryKet(flow(text, { basic_salary: said(S4) })).status, "compliant");
    assert.equal(salaryKet(flow(text, { basic_salary: NS })).status, "needs_fact");
    assert.equal(salaryKet(flow(text, { basic_salary: INVENTED })).status, "needs_fact");
    const USD = "Your basic salary is USD 9,200 per month.";
    const usd = flow(BASE.replace(SALARY, USD), { basic_salary: said(USD) });
    assert.notEqual(usd.extraction_check.fields.basic_salary.state, "verified");
    assert.notEqual(salaryKet(usd).status, "compliant");
    for (const q of [S4, SALARY]) {
      const out = flow(add(text, SALARY.replace("9,200", "9,800")), { basic_salary: said(q === SALARY ? SALARY.replace("9,200", "9,800") : q) });
      assert.equal(out.extraction_check.fields.basic_salary.state, "conflicting", q);
      assert.equal(salaryKet(out).status, "needs_fact", q);
    }
  });
  test("G6R-8 the output check: an off-day negative or an overtime range relabelled compliant is caught", () => {
    caught(tamper(BASE.replace(REST, "You will not have any off-days."), { rest_day: said("You will not have any off-days.") }, (t) => { for (const k of ketIn(t, 6)) for (const p of k.parts ?? []) if (p.part === "rest day") p.status = "compliant"; }), /KET item 6/);
    const OT = "Overtime between 6 pm and 10 pm will be paid at 1.5 times the hourly basic rate.";
    caught(tamper(add(BASE, OT), { daily_hours: said(OT) }, (t) => { for (const k of ketIn(t, 6)) for (const p of k.parts ?? []) if (p.part === "daily working hours") p.status = "compliant"; }), /KET item 6/);
  });
});

// ------------------------------------------------------------------ Vague terms (W5, W9, M2; the G5 row's vague-term cases)
// "normal office hours", "at times to be agreed", a start date "to be confirmed": the item is mentioned but not
// specified. possibly_stated (vague): the KET item needs_fact with its own question, the clause kept as the candidate,
// whatever the model answered. Never compliant, never "missing". No hours or date are assumed.
const VAGUE_INVENTED = said("Zqx invented clause text, never in the contract.");
const vagueAnswers = (clause, fragment) => ({ "the clause quoted": said(clause), "a fragment": said(fragment), "not stated": { found: false, quote: null }, "an invented quote (rejected)": VAGUE_INVENTED });
const vagueKet = { daily_hours: (out) => ketOf(out, 6, "daily working hours"), start_date: (out) => ketOf(out, 4) };
const vagueFollowUp = { daily_hours: "KET item 6 (daily working hours)", start_date: "KET item 4" };
function vaguePending(out, field, clause, label) {
  const k = vagueKet[field](out);
  assert.equal(out.extraction_check.fields[field].state, "possibly_stated", label);
  assert.equal(k.status, "needs_fact", label);
  assert.match(k.reason, /without specifying it/, label);
  assert.ok(k.question, `${label}: question`);
  assert.ok(k.candidate_quote.includes(clause), `${label}: the exact clause is kept`);
  assert.ok(out.follow_up_questions.some((q) => q.startsWith(vagueFollowUp[field])), `${label}: follow-up question`);
  assert.ok(out.internal_audit.extraction_log.some((e) => e.field === field && e.event === "vague_term"), label);
  assert.equal(out.validation.passed, true, label);
  assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), `${label}: rejected quote shown`);
  if (label.endsWith("(rejected)")) assert.ok(out.internal_audit.extraction_log.some((e) => e.field === field && e.rejected_quote?.startsWith("Zqx")), "rejected quote kept internally");
  return k;
}

describe("Vague terms (W5, W9, M2): mentioned but not specified gives needs_fact, whatever the model answered", () => {
  test("V-1 'normal office hours' and variations: KET 6 daily working hours needs_fact with a question, the clause kept", () => {
    for (const [clause, fragment] of [["You will work normal office hours, Monday to Friday.", "normal office hours"], ["You will work usual business hours.", "usual business hours"], ["You will work flexible hours.", "You will work flexible hours"]]) {
      const text = BASE.replace(HOURS, clause);
      for (const [label, answer] of Object.entries(vagueAnswers(clause, fragment))) vaguePending(flow(text, { daily_hours: answer }), "daily_hours", clause, `${clause} / ${label}`);
    }
  });
  test("V-2 'at times to be agreed' and variations: KET 6 daily working hours needs_fact", () => {
    for (const [clause, fragment] of [["Normal working hours are Monday to Friday, at times to be agreed with your manager.", "at times to be agreed with your manager"], ["Your working hours will be as determined by your manager.", "as determined by your manager"], ["Working hours: to be agreed.", "Working hours: to be agreed"]]) {
      const text = BASE.replace(HOURS, clause);
      for (const [label, answer] of Object.entries(vagueAnswers(clause, fragment))) vaguePending(flow(text, { daily_hours: answer }), "daily_hours", clause, `${clause} / ${label}`);
    }
  });
  test("V-3 start date 'to be confirmed' and variations: KET 4 needs_fact with a question, the clause kept", () => {
    for (const [clause, fragment] of [["Your employment will start on a date to be confirmed.", "a date to be confirmed"], ["Your start date is to be confirmed.", "start date is to be confirmed"], ["Commencement date: TBC.", "Commencement date: TBC"], ["You will join us on a date to be mutually agreed.", "a date to be mutually agreed"]]) {
      const text = BASE.replace(START, clause);
      for (const [label, answer] of Object.entries(vagueAnswers(clause, fragment))) vaguePending(flow(text, { start_date: answer }), "start_date", clause, `${clause} / ${label}`);
    }
  });
  test("V-4 fully specified terms are unchanged: explicit hours and start date compliant; a date with an alternative in the same clause is read as the date; an overtime clause 'as determined' does not affect the hours", () => {
    const out = flow(BASE, { daily_hours: said(HOURS), start_date: said(START) });
    assert.equal(vagueKet.daily_hours(out).status, "compliant");
    assert.equal(vagueKet.start_date(out).status, "compliant");
    const alt = "Your employment starts on 1 December 2026, or on another date to be agreed.";
    assert.equal(vagueKet.start_date(flow(BASE.replace(START, alt), { start_date: said(alt) })).status, "compliant");
    const ot = flow(add(BASE, "Overtime may be required at times as determined by your manager."), { daily_hours: said(HOURS) });
    assert.equal(vagueKet.daily_hours(ot).status, "compliant");
    assert.ok(!ot.internal_audit.extraction_log.some((e) => e.event === "vague_term"));
    assert.equal(ketOf(flow(BASE.replace(START, ""), { start_date: { found: false, quote: null } }), 4).status, "risk", "a start date genuinely missing stays risk (M1)");
  });
  test("V-5 a specified term and, in another clause, a vague one: needs_fact for every model answer, both clauses kept", () => {
    for (const [field, specified, vague] of [["daily_hours", HOURS, "Your working hours will be as agreed with your manager."], ["start_date", START, "The start date is to be confirmed."]]) {
      const text = add(BASE, vague);
      for (const [label, answer] of Object.entries({ "the specified clause quoted": said(specified), "the vague clause quoted": said(vague), "not stated": { found: false, quote: null }, "an invented quote (rejected)": VAGUE_INVENTED })) {
        const k = vaguePending(flow(text, { [field]: answer }), field, vague, `${field} / ${label}`);
        assert.ok(k.reason.includes(specified), `${field} / ${label}: the specified clause is kept`);
      }
    }
  });
  test("V-6 contradictory start dates plus 'to be confirmed': the G3 conflict stands (needs_fact, lawyer review)", () => {
    const out = flow(add(add(BASE, "Your employment starts on 5 January 2027."), "The start date is to be confirmed."), { start_date: said(START) });
    assert.equal(out.extraction_check.fields.start_date.state, "conflicting");
    assert.equal(ketOf(out, 4).status, "needs_fact");
    assert.equal(ketOf(out, 4).lawyer_review, true);
  });
  test("V-7 the output check: a vague-term result relabelled compliant is caught", () => {
    caught(tamper(BASE.replace(START, "Your employment will start on a date to be confirmed."), { start_date: { found: false, quote: null } }, (t) => { for (const k of ketIn(t, 4)) k.status = "compliant"; }), /ket_check status does not match its items|KET item 4/); // item 4 has no parts: caught by the overall KET check (Fix D design)
    caught(tamper(BASE.replace(HOURS, "You will work normal office hours, Monday to Friday."), { daily_hours: { found: false, quote: null } }, (t) => { for (const k of ketIn(t, 6)) for (const p of k.parts ?? []) if (p.part === "daily working hours") p.status = "compliant"; }), /KET item 6/);
  });
});

// ------------------------------------------------------------------ G7: salary period and multiple allowances
// S2v: an annual salary keeps its period ({ amount, period: "year" }); a monthly or unstated period keeps the bare amount
// (S1, S7). S5v: every allowance is read with its name, amount and stated period (null if none), never added together;
// with verified evidence, allowances in separate clauses are listed too, each with its own clause (KET item 9 "items").
const SAL_F = "basic_salary", ALW_F = "fixed_allowances";
const fieldOf = (text, name, answer) => verifyExtraction(makeDocument(text), { [name]: answer }).fields[name];
const TWO_ALLOWANCES = "You will also receive a fixed monthly transport allowance of S$300 and a fixed housing allowance of S$500.";
const HOUSING = "You will also receive a fixed housing allowance of S$500 per month.";
const items9 = (out) => ketOf(out, 9).items?.map(({ name, amount, period }) => ({ name, amount, period }));

describe("G7: an annual salary keeps its period; every allowance is read", () => {
  test("G7-1 annual salary formats keep the annual period and the exact amount", () => {
    for (const clause of ["Your basic salary is S$110,400 per annum.", "Your annual basic salary is S$110,400.", "Your basic salary is S$110,400 a year, payable in twelve monthly instalments.", "Your basic salary is SGD 110,400 per year.", "Your basic salary is S$110,400 p.a."]) {
      const text = BASE.replace(SALARY, clause);
      assert.deepEqual(fieldOf(text, SAL_F, said(clause)).value, { amount: 110_400, period: "year" }, clause);
      assert.equal(ketOf(flow(text, { [SAL_F]: said(clause) }), 8).status, "compliant", clause);
    }
  });
  test("G7-2 a monthly or unstated period keeps the bare amount (unchanged); the salary checks still use the customer's monthly salary, never the contract value", () => {
    for (const clause of [SALARY, "Your basic monthly salary is S$9,200.", "Your basic salary is S$9,200."]) assert.equal(fieldOf(BASE.replace(SALARY, clause), SAL_F, said(clause)).value, 9_200, clause);
    const annual = "Your basic salary is S$110,400 per annum.";
    const part4 = (out) => out.checklist.find((r) => r.item.endsWith("check-ea-part4-status"));
    assert.deepEqual(part4(flow(BASE.replace(SALARY, annual), { [SAL_F]: said(annual) })).status, part4(flow(BASE, { [SAL_F]: said(SALARY) })).status);
    assert.ok(!JSON.stringify(flow(BASE.replace(SALARY, annual), { [SAL_F]: said(annual) }).checklist).includes("110,400 a month"));
  });
  test("G7-3 annual salary with every model answer: verified only when quoted; not stated gives needs_fact; an invented quote is rejected and stays internal", () => {
    const annual = "Your basic salary is S$110,400 per annum.";
    const text = BASE.replace(SALARY, annual);
    for (const [label, answer, ket] of [["quoted", said(annual), "compliant"], ["not stated", { found: false, quote: null }, "needs_fact"], ["invented", said("Zqx your basic salary is S$12,000 per month."), "needs_fact"]]) {
      const out = flow(text, { [SAL_F]: answer });
      assert.equal(ketOf(out, 8).status, ket, label);
      assert.equal(out.validation.passed, true, label);
      assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), label);
    }
  });
  test("G7-4 a monthly and an annual salary in different clauses: conflicting, needs_fact with lawyer review, for both model choices (no conversion assumed)", () => {
    const annual = "Your basic salary is S$110,400 per annum.";
    for (const q of [SALARY, annual]) {
      const out = flow(add(BASE, annual), { [SAL_F]: said(q) });
      assert.equal(out.extraction_check.fields[SAL_F].state, "conflicting", q);
      assert.equal(ketOf(out, 8).status, "needs_fact", q);
      assert.equal(ketOf(out, 8).lawyer_review, true, q);
    }
  });
  test("G7-5 several allowances in one clause: each with its name, amount and stated period (null when not stated); amounts never added together", () => {
    assert.deepEqual(fieldOf(BASE.replace(ALLOWANCE, TWO_ALLOWANCES), ALW_F, said(TWO_ALLOWANCES)).value, [{ name: "transport allowance", amount: 300, period: "month" }, { name: "housing allowance", amount: 500, period: null }]);
    const three = "You will receive a transport allowance of S$300 per month, a meal allowance of S$150 per month and an annual clothing allowance of S$400.";
    const v = fieldOf(BASE.replace(ALLOWANCE, three), ALW_F, said(three)).value;
    assert.deepEqual(v, [{ name: "transport allowance", amount: 300, period: "month" }, { name: "meal allowance", amount: 150, period: "month" }, { name: "clothing allowance", amount: 400, period: "year" }]);
    assert.ok(!v.some((x) => x.amount === 850 || x.amount === 450), "never summed");
    const out = flow(BASE.replace(ALLOWANCE, three), { [ALW_F]: said(three) });
    assert.equal(ketOf(out, 9).status, "compliant");
    assert.equal(items9(out).length, 3);
    assert.ok(ketOf(out, 9).items.every((i) => i.quote === three), "each item keeps its clause");
  });
  test("G7-6 allowances in separate clauses: all listed whichever clause the model quoted; not stated or an invented quote gives needs_fact", () => {
    const text = add(BASE, HOUSING);
    const both = [{ name: "transport allowance", amount: 300, period: "month" }, { name: "housing allowance", amount: 500, period: "month" }];
    for (const q of [ALLOWANCE, HOUSING]) {
      const out = flow(text, { [ALW_F]: said(q) });
      assert.equal(ketOf(out, 9).status, "compliant", q);
      assert.deepEqual([...items9(out)].sort((a, b) => a.amount - b.amount), both, q);
      assert.ok(ketOf(out, 9).items.find((i) => i.amount === 500).quote.includes(HOUSING), "the housing allowance keeps its own clause (a heading may be attached: no paragraph breaks)");
      assert.equal(out.validation.passed, true, q);
    }
    for (const answer of [{ found: false, quote: null }, said("Zqx a fixed transport allowance of S$900.")]) {
      const out = flow(text, { [ALW_F]: answer });
      assert.equal(ketOf(out, 9).status, "needs_fact");
      assert.equal(ketOf(out, 9).items, undefined, "no list without verified evidence");
      assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"));
    }
  });
  test("G7-7 safeguards: a negated allowance is not listed; allowances without an amount are not read; the same allowance with two amounts is listed twice, never merged", () => {
    const neg = flow(add(BASE, "You are not entitled to any housing allowance."), { [ALW_F]: said(ALLOWANCE) });
    assert.deepEqual(items9(neg), [{ name: "transport allowance", amount: 300, period: "month" }]);
    assert.equal(fieldOf(BASE.replace(ALLOWANCE, "You will receive allowances as determined by the Company from time to time."), ALW_F, said("You will receive allowances as determined by the Company from time to time.")).state, "rejected");
    const two = flow(add(BASE, "Your transport allowance is S$350 per month."), { [ALW_F]: said(ALLOWANCE) });
    assert.deepEqual(items9(two).map((i) => i.amount).sort(), [300, 350]);
  });
  test("G7-8 the output check: a listed allowance with a changed amount, an invented allowance, or an allowance dropped from the quoted clause is caught", () => {
    const text = BASE.replace(ALLOWANCE, TWO_ALLOWANCES);
    const inj = { [ALW_F]: said(TWO_ALLOWANCES) };
    caught(tamper(text, inj, (t) => { for (const k of ketIn(t, 9)) k.items[1].amount = 5_000; }), /does not match its clause/);
    caught(tamper(text, inj, (t) => { for (const k of ketIn(t, 9)) k.items.push({ name: "car allowance", amount: 900, period: "month", quote: "Zqx a car allowance of S$900 per month." }); }), /has no clause in the document/);
    caught(tamper(text, inj, (t) => { for (const k of ketIn(t, 9)) k.items.pop(); }), /missing from the list/);
  });
});

// ------------------------------------------------------------------ G8: fixed deductions acknowledged by the deductions check (D1r)
// Every fixed deduction is read as { description, amount, period } and listed (KET item 10 items) with its exact clause;
// the deductions check names them and never says no deduction clause was found when one is stated. Whether a deduction
// may be made is not decided (lawyer review). Not stated or an invented quote: possibly stated, needs_fact, never "none".
const FD = "fixed_deductions";
const D1_CLAUSE = "S$300 will be deducted from your salary each month for staff accommodation.";
const PARKING = "A fixed deduction of S$50 for car parking will be made each month.";
const NO_DED = { has_fixed_deductions: null };
const dedCheck = (out) => out.checklist.find((r) => r.item === "employment_terms/check-deductions");
const dedItems = (out) => ketOf(out, 10).items?.map(({ description, amount, period }) => ({ description, amount, period }));
const fdFlow = (text, answer) => flow(text, { [FD]: answer }, NO_DED);

describe("G8: fixed deductions stated in the contract are acknowledged, never reported as absent", () => {
  test("G8-1 a fixed deduction with an amount, quoted or as a fragment: KET 10 compliant; the check names it with its exact clause, says its legality is not decided, and asks for lawyer review", () => {
    const text = BASE.replace(DEDUCTION, D1_CLAUSE);
    for (const q of [D1_CLAUSE, "S$300 will be deducted from your salary each month"]) {
      const out = fdFlow(text, said(q));
      assert.equal(ketOf(out, 10).status, "compliant", q);
      assert.deepEqual(dedItems(out), [{ description: "staff accommodation", amount: 300, period: "month" }], q);
      const c = dedCheck(out);
      assert.equal(c.status, "needs_fact", q);
      assert.doesNotMatch(c.reason, /No deduction clause found/, q);
      assert.match(c.reason, /staff accommodation, S\$300, per month/, q);
      assert.match(c.reason, /separate legal assessment, not decided here/, q);
      assert.ok(c.evidence.some((e) => e.text.includes(D1_CLAUSE)), `${q}: the exact clause is kept`);
      assert.equal(c.lawyer_review, true, q);
      assert.equal(out.validation.passed, true, q);
    }
  });
  test("G8-2 other descriptions and formats, and a fixed deduction without an amount", () => {
    for (const [clause, item] of [["A fixed deduction of S$200 for accommodation will be made each month.", { description: "accommodation", amount: 200, period: "month" }], ["A monthly accommodation charge of S$300 will be deducted from your salary.", { description: "accommodation", amount: 300, period: "month" }], ["A fixed monthly deduction of SGD 150 will be made for your gym membership.", { description: "gym membership", amount: 150, period: "month" }], ["A fixed monthly deduction will be made for your staff loan repayment.", { description: "staff loan repayment", amount: null, period: "month" }]]) {
      const out = fdFlow(BASE.replace(DEDUCTION, clause), said(clause));
      assert.deepEqual(dedItems(out), [item], clause);
      assert.doesNotMatch(dedCheck(out).reason, /No deduction clause found/, clause);
      if (item.amount === null) assert.match(dedCheck(out).reason, /amount not stated/);
    }
  });
  test("G8-3 several deductions in one clause: each listed, amounts never added together", () => {
    const clause = "S$300 for accommodation and S$50 for parking will be deducted from your salary each month.";
    const out = fdFlow(BASE.replace(DEDUCTION, clause), said(clause));
    assert.deepEqual(dedItems(out), [{ description: "accommodation", amount: 300, period: "month" }, { description: "parking", amount: 50, period: "month" }]);
    assert.match(dedCheck(out).reason, /2 fixed deductions/);
    assert.ok(!dedItems(out).some((i) => i.amount === 350));
  });
  test("G8-4 deductions in separate clauses: both listed whichever clause the model quoted, each with its own clause", () => {
    const text = BASE.replace(DEDUCTION, `${D1_CLAUSE} ${PARKING}`);
    for (const q of [D1_CLAUSE, PARKING]) {
      const out = fdFlow(text, said(q));
      assert.deepEqual([...dedItems(out)].sort((a, b) => a.amount - b.amount), [{ description: "car parking", amount: 50, period: "month" }, { description: "staff accommodation", amount: 300, period: "month" }], q);
      for (const cl of [D1_CLAUSE, PARKING]) assert.ok(dedCheck(out).evidence.some((e) => e.text.includes(cl)), `${q}: ${cl} in the evidence`);
      assert.equal(out.validation.passed, true, q);
    }
  });
  test("G8-5 salary and allowance amounts are not deductions", () => {
    const clause = "Your basic salary is S$9,200 per month, from which S$300 will be deducted each month for staff accommodation.";
    assert.deepEqual(dedItems(fdFlow(BASE.replace(DEDUCTION, clause), said(clause))), [{ description: "staff accommodation", amount: 300, period: "month" }]);
    for (const q of [SALARY, ALLOWANCE]) {
      const out = fdFlow(BASE.replace(DEDUCTION, ""), said(q));
      assert.equal(out.extraction_check.fields[FD].state, "rejected", q);
      assert.equal(ketOf(out, 10).items, undefined, q);
      assert.doesNotMatch(dedCheck(out).reason, /states (?:a|\d+) fixed deduction/, q);
    }
    const base = fdFlow(BASE, { found: false, quote: null });
    assert.equal(dedCheck(base).status, "risk", "the loss-or-damage clause rule is unchanged");
    assert.doesNotMatch(dedCheck(base).reason, /fixed deduction/);
    assert.equal(dedCheck(fdFlow(BASE.replace(DEDUCTION, ""), { found: false, quote: null })).reason, "No deduction clause found; confirm no unauthorised deductions are made.", "no deduction anywhere: unchanged");
  });
  test("G8-6 not stated or an invented quote with a fixed deduction in the contract: possibly stated, needs_fact, the clause offered, never 'no deduction clause found'", () => {
    const text = BASE.replace(DEDUCTION, D1_CLAUSE);
    for (const [label, answer] of [["not stated", { found: false, quote: null }], ["invented", said("Zqx S$900 will be deducted each month for a company car.")]]) {
      const out = fdFlow(text, answer);
      assert.equal(out.extraction_check.fields[FD].state, "possibly_stated", label);
      assert.equal(ketOf(out, 10).status, "needs_fact", label);
      const c = dedCheck(out);
      assert.equal(c.status, "needs_fact", label);
      assert.doesNotMatch(c.reason, /No deduction clause found/, label);
      assert.ok(c.evidence.some((e) => e.text.includes(D1_CLAUSE)), label);
      assert.ok(!JSON.stringify(customerView(out)).includes("Zqx"), `${label}: rejected quote shown`);
      if (label === "invented") assert.ok(out.internal_audit.extraction_log.some((e) => e.field === FD && e.rejected_quote?.startsWith("Zqx")), "kept internally");
      assert.equal(out.validation.passed, true, label);
    }
  });
  test("G8-7 earlier results kept: 'Monthly deductions: none.' (negated, not applicable), 'may deduct' and variable deductions (rejected), and a loss-or-damage clause (risk) with the fixed deduction acknowledged", () => {
    const none = fdFlow(BASE.replace(DEDUCTION, "Monthly deductions: none."), said("Monthly deductions: none."));
    assert.equal(ketOf(none, 10).status, "not_applicable");
    for (const c of ["The Company may deduct S$200 each month for parking.", "Deductions will be made for unpaid leave taken."]) {
      const out = fdFlow(BASE.replace(DEDUCTION, c), said(c));
      assert.equal(out.extraction_check.fields[FD].state, "rejected", c);
      assert.doesNotMatch(dedCheck(out).reason, /states (?:a|\d+) fixed deduction/, c);
    }
    const both = fdFlow(add(BASE, D1_CLAUSE), said(D1_CLAUSE));
    assert.equal(dedCheck(both).status, "risk");
    assert.match(dedCheck(both).reason, /loss or damage/);
    assert.match(dedCheck(both).reason, /staff accommodation, S\$300/);
    assert.equal(dedCheck(both).lawyer_review, true);
  });
  test("G8-8 the output check: a changed amount, an invented deduction, a dropped deduction, or a check reworded to 'no deduction clause found' is caught", () => {
    const clause = "S$300 for accommodation and S$50 for parking will be deducted from your salary each month.";
    const text = BASE.replace(DEDUCTION, clause);
    const inj = { [FD]: said(clause) };
    const t2 = (fn) => tamper(text, inj, fn, NO_DED);
    caught(t2((t) => { for (const k of ketIn(t, 10)) k.items[0].amount = 30; }), /does not match its clause/);
    caught(t2((t) => { for (const k of ketIn(t, 10)) k.items.push({ description: "company car", amount: 900, period: "month", quote: "Zqx S$900 for a company car." }); }), /has no clause in the document/);
    caught(t2((t) => { for (const k of ketIn(t, 10)) k.items.pop(); }), /missing from the list/);
    caught(t2((t) => { checkIn(t, "check-deductions").reason = "No deduction clause found; confirm no unauthorised deductions are made."; }), /says no deduction clause was found/);
  });
});

describe("Contract variations: the case table itself", () => {
  test("every case has a unique id, one field, and at least one expectation", () => {
    assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
    for (const c of CASES) { assert.ok(c.field && c.model, c.id); assert.ok(Object.keys(c.expect).length, c.id); }
  });
});
