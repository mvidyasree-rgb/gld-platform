// Prototype of the deterministic layer for the Singapore PR-hire demonstration.
// NOT production code and not imported by the app. It shows, on real knowledge-pack data,
// what the rules layer decides before any LLM is called:
//   routing -> applicability -> calculations -> contract checks -> coverage proof.
// In the product, clause values are extracted by the LLM (with the quoted text checked to exist
// verbatim in the document); here simple patterns stand in for that extraction step.
//
// Run: node scripts/sg/demo-pr-hire.mjs  (writes docs/sg/demo/demo-output.json)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const KB_DIR = path.join(root, "src/gld/knowledge/sg");
const packs = Object.fromEntries(fs.readdirSync(KB_DIR).map((f) => { const j = JSON.parse(fs.readFileSync(path.join(KB_DIR, f), "utf8")); return [j.topic, j]; }));
const provision = (topic, id) => {
  const p = packs[topic].provisions.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown provision ${topic}/${id}: a check may only cite provisions that exist`);
  return { ref: `${topic}/${id}`, basis: p.basis, url: p.url, effective_from: p.effective_from, verified_on: packs[topic].verified_on };
};
// Whitespace is normalised so a clause split across lines is still found (an earlier run of this prototype
// missed "paid by the 10th of the following\nmonth" and, before the fail-closed rule below, reported it as ok).
const contract = fs.readFileSync(path.join(root, "docs/sg/demo/sample-employment-contract.txt"), "utf8").replace(/\s+/g, " ");
const lc = contract.toLowerCase();

// ------------------------------------------------------------ 1. facts (from intake + answers)
const facts = {
  employee: { residency: "PR", pr_since: "2019-06-01", date_of_birth: "1969-03-14", role: "Senior Operations Manager", manual_work: false, basic_salary: 9200, fixed_allowance: 300, start_date: "2026-12-01", race: null },
  employer: { headcount: null, employs_foreign_pass_holders: null },
  payroll: { month: "2026-12", sign_on_bonus: 5000 },
};

// ------------------------------------------------------------ 2. routing (rules stand-in for the LLM classifier)
const routing = {
  primary: "employment_terms",
  secondary: ["cpf_payroll", "pdpa", "termination"],
  not_engaged: [{ topic: "work_passes", reason: "Employee is a Singapore PR, so the work-pass agent is not engaged (internal routing rule; no stored provision states the PR exemption in these words: see gap G-PR)." }],
  why: { cpf_payroll: "PR employee + salary + CPF clause", pdpa: "contract clause 13 collects NRIC and personal data", termination: "notice clause 11 and non-compete clause 14" },
};

// ------------------------------------------------------------ 3. deterministic calculations
const yearsBetween = (a, b) => { const d1 = new Date(a), d2 = new Date(b); let y = d2.getFullYear() - d1.getFullYear(); if (d2 < new Date(d2.getFullYear(), d1.getMonth(), d1.getDate())) y--; return y; };
const monthEnd = "2026-12-31";
const age = yearsBetween(facts.employee.date_of_birth, monthEnd);
const prYears = yearsBetween(facts.employee.pr_since, monthEnd);
const BANDS_2026 = [ // cpf_payroll/cpf-rates-2026-citizens (wages above $750)
  { max: 55, total: 0.37, employee: 0.20, label: "55 and below" },
  { max: 60, total: 0.34, employee: 0.18, label: "above 55 to 60" },
  { max: 65, total: 0.25, employee: 0.125, label: "above 60 to 65" },
  { max: 70, total: 0.165, employee: 0.075, label: "above 65 to 70" },
  { max: Infinity, total: 0.125, employee: 0.05, label: "above 70" },
];
function cpf({ age, prYears, ow, aw, owSubjectYearToDate }) {
  if (prYears < 2 && age > 55) return { computable: false, reason: "Graduated PR rates for age above 55 are not in the verified knowledge base (only age 55 and below is stored). Not calculated; ask CPF Board's table or a payroll adviser." };
  if (prYears < 2) return { computable: false, reason: "Graduated PR rate path not used in this demo." };
  const band = BANDS_2026.find((b) => age <= b.max);
  const OW_CEILING = 8000; // cpf_payroll/cpf-ow-ceiling-2026
  const owSubject = Math.min(ow, OW_CEILING);
  const awCeiling = 102000 - owSubjectYearToDate; // cpf_payroll/cpf-aw-ceiling (per employer, calendar year)
  const awSubject = Math.min(aw, awCeiling);
  const wages = owSubject + awSubject;
  const total = Math.round(wages * band.total); // cpf_payroll/cpf-rounding: nearest dollar
  const employee = Math.floor(wages * band.employee); // employee share rounded down
  return { computable: true, band: band.label, rates: { total: band.total, employer: +(band.total - band.employee).toFixed(4), employee: band.employee }, ow, ow_subject: owSubject, aw, aw_ceiling: awCeiling, aw_subject: awSubject, wages_subject: wages, total, employee, employer: total - employee,
    sources: ["cpf_payroll/cpf-who-must-contribute", "cpf_payroll/cpf-pr-graduated-rates", "cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-ow-ceiling-2026", "cpf_payroll/cpf-aw-ceiling", "cpf_payroll/cpf-ow-aw-definitions", "cpf_payroll/cpf-rounding"].map((r) => provision(...r.split("/"))) };
}
const ow = facts.employee.basic_salary + facts.employee.fixed_allowance;
const aw = facts.payroll.sign_on_bonus;
const calc = {
  age_at_month_end: age, pr_years_completed: prYears, cpf_rate_path: prYears >= 2 ? "full rates (3rd year of PR onwards)" : "graduated",
  cpf_december_2026: cpf({ age, prYears, ow, aw, owSubjectYearToDate: Math.min(ow, 8000) }),
  sdl_december_2026: (() => { const tw = ow + aw; const sdl = Math.min(11.25, Math.max(2, +(tw * 0.0025).toFixed(2))); return { total_wages: tw, sdl, rule: "0.25% of total wages, min $2, max $11.25", source: provision("cpf_payroll", "sdl-levy") }; })(),
  part4_employment_act: { covered: false, reason: `Manager with basic salary $${facts.employee.basic_salary} (> $2,600 non-workman threshold; Part 4 excludes managers)`, source: provision("employment_terms", "ea-part4-thresholds") },
  wica_compulsory: { compulsory: false, reason: "Non-manual employee earning more than $2,600 a month", source: provision("cpf_payroll", "wica-compulsory-insurance") },
  annual_leave_statutory_first_year: { days: 7, contract_days: 14, source: provision("employment_terms", "annual-leave") },
  kets_deadline: { start: facts.employee.start_date, latest: "2026-12-15", issued: "2026-11-20 (letter date)", source: provision("employment_terms", "kets-in-writing") },
  variants: {
    if_age_55_or_below: cpf({ age: 40, prYears, ow, aw, owSubjectYearToDate: 8000 }),
    if_second_year_pr_age_57: cpf({ age: 57, prYears: 1, ow, aw, owSubjectYearToDate: 8000 }),
  },
  freshness_flags: [
    "January 2027 payroll: the stored rate table is effective from 1 Jan 2026 and a 2027 rate change for age above 55 to 60 is reported but UNVERIFIED (cpf_payroll unverified item 2). The calculator will refuse January 2027 until the 2027 table is verified.",
    "Gap G-AGE: the rule for the month in which a new age-band rate starts is not in the knowledge base. Not material here (birthday in March, band unchanged in December), but the calculator asks for confirmation within 1 month of a band boundary.",
  ],
};

// ------------------------------------------------------------ 4. contract checks (extraction stand-ins + deterministic rules)
const has = (...words) => words.some((w) => lc.includes(w));
const m = (re) => contract.match(re)?.[0] ?? null;
const cpfRate = Number(m(/employer CPF at (\d+(?:\.\d+)?)%/i)?.match(/\d+(?:\.\d+)?/)[0]);
const expectedEmployer = Math.round(calc.cpf_december_2026.rates.employer * 1000) / 10;
const results = []; // disposition for EVERY checklist item of every engaged pack
const add = (topic, id, status, detail, evidence = null, sources = []) => results.push({ item: `${topic}/${id}`, severity: packs[topic].checklist.find((c) => c.id === id).severity, status, detail, evidence, sources: sources.map((s) => provision(...s.split("/"))) });

// employment_terms
add("employment_terms", "check-ea-part4-status", "ok", "Covered by the Employment Act; not covered by Part 4 (manager, basic $9,200).", "Clause 1, 4", ["employment_terms/ea-coverage", "employment_terms/ea-part4-thresholds"]);
const ketMissing = [["rest days", has("rest day")], ["fixed deductions", has("fixed deduction")], ["medical benefits", has("medical benefit", "medical insurance")], ["public holidays", has("public holiday")]].filter(([, ok]) => !ok).map(([k]) => k);
add("employment_terms", "check-kets", ketMissing.length ? "check" : "ok", `Issued 20 Nov 2026, before the 1 Dec start (within the 14-day limit). Items not found: ${ketMissing.join(", ")}. Overtime items may be omitted for a PME without overtime pay.`, "Whole letter", ["employment_terms/kets-in-writing", "employment_terms/kets-contents"]);
const payDay = Number(m(/paid by the (\d+)(?:st|nd|rd|th) of the following month/i)?.match(/\d+/)[0]);
// Fail closed: a value that could not be extracted never produces "ok".
add("employment_terms", "check-payslips-and-pay-timing", Number.isNaN(payDay) ? "check" : payDay > 7 ? "risk" : "ok", Number.isNaN(payDay) ? "Pay date could not be read from the document; confirm salary is paid within 7 days after the salary period." : `Salary is paid by day ${payDay} after the month ends; the limit is 7 days after the salary period. Payslip clause not found.`, m(/Salary will be paid by[^.]*\./), ["employment_terms/salary-payment-timing", "employment_terms/itemised-payslips"]);
add("employment_terms", "check-deductions", "risk", "Deduction for loss or damage is allowed only after an inquiry and is capped at 25% of one month's salary; the clause has neither limit.", m(/The Company may deduct[^.]*\./), ["employment_terms/salary-deductions"]);
add("employment_terms", "check-annual-leave", "ok", "14 days per year exceeds the 7-day statutory minimum for year 1 (pro-rated in the joining year).", m(/You are entitled to 14 days[^.]*\./), ["employment_terms/annual-leave"]);
add("employment_terms", "check-sick-leave", "check", "Medical leave refers to company policy with no figure; confirm the policy gives at least 14 days outpatient and 60 days hospitalisation after 3 months (pro-rated from 3 to 6 months).", m(/Medical leave is granted[^.]*\./), ["employment_terms/sick-hospitalisation-leave"]);
add("employment_terms", "check-public-holidays", "check", "Not mentioned. The employee is entitled to 11 paid public holidays a year; add a clause or confirm the handbook covers it.", null, ["employment_terms/public-holidays"]);
add("employment_terms", "check-parental-leave", "check", "Not in the letter; confirm the handbook reflects current maternity, paternity, shared parental and childcare leave.", null, ["employment_terms/paternity-leave", "employment_terms/shared-parental-leave", "employment_terms/childcare-leave"]);
add("employment_terms", "check-fwa-policy", "check", "Not assessable from a contract; confirm a written process for flexible-work requests (decision within 2 months).", null, ["employment_terms/tg-fwar"]);
add("employment_terms", "check-fair-employment", "check", "Not assessable from a contract; confirm the job advertisement and hiring process followed fair employment guidelines.", null, ["employment_terms/tgfep"]);
add("employment_terms", "check-probation-notice", "risk", "Notice after confirmation differs: employee 1 month, Company 2 weeks. The notice period must be the same for employer and employee.", m(/After confirmation[^.]*\./), ["employment_terms/probation-notice", "termination/notice-contractual"]);
add("employment_terms", "check-hours-overtime", "n/a", "Part 4 does not apply (manager, basic above $2,600); statutory hours and overtime rules not engaged.", m(/As a managerial employee[^.]*\./), ["employment_terms/ea-part4-thresholds", "employment_terms/overtime"]);
add("employment_terms", "check-rest-day", "n/a", "Part 4 rest-day rules do not apply to this employee.", null, ["employment_terms/ea-part4-thresholds", "employment_terms/rest-days"]);
add("employment_terms", "check-worker-classification", "n/a", "Engaged as an employee under a contract of service; no contractor arrangement.", null, ["employment_terms/employee-vs-contractor"]);

// cpf_payroll
const c = calc.cpf_december_2026;
add("cpf_payroll", "chk-cpf-eligibility", "required", "PR in the 3rd year or later of PR status: CPF applies at full rates.", "Facts: PR since 1 Jun 2019", ["cpf_payroll/cpf-who-must-contribute", "cpf_payroll/cpf-pr-graduated-rates"]);
add("cpf_payroll", "chk-cpf-rate-age", cpfRate === expectedEmployer ? "ok" : "check", `Contract states employer CPF of ${cpfRate}%, which is the 2026 rate for age 55 and below. For age ${age} (${c.band}) the 2026 employer rate is ${expectedEmployer}% and the employee rate ${c.rates.employee * 100}%. Confirm whether ${cpfRate}% is an intended contractual promise or a drafting error, and that payroll deducts the employee share at ${c.rates.employee * 100}%.`, m(/The Company will contribute employer CPF[^.]*\./), ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-rates-2026-senior-increase"]);
add("cpf_payroll", "chk-pr-graduated", "n/a", "PR status for more than 2 years: graduated rates no longer apply.", null, ["cpf_payroll/cpf-pr-graduated-rates"]);
add("cpf_payroll", "chk-ow-aw-ceilings", "required", `OW $${c.ow} capped at $${c.ow_subject}; sign-on bonus $${c.aw} is AW within the AW ceiling of $${c.aw_ceiling}.`, null, ["cpf_payroll/cpf-ow-ceiling-2026", "cpf_payroll/cpf-aw-ceiling", "cpf_payroll/cpf-ow-aw-definitions"]);
add("cpf_payroll", "chk-cpf-deadline", "required", "December 2026 CPF, SDL and SHG funds: pay by 14 January 2027 at the latest.", null, ["cpf_payroll/cpf-payment-deadline", "cpf_payroll/cpf-late-payment-penalties"]);
add("cpf_payroll", "chk-employer-cpf-not-deducted", "required", "Payslip must deduct only the employee share; the employer share must not reduce pay.", null, ["cpf_payroll/cpf-rates-2026-citizens", "cpf_payroll/cpf-rounding"]);
add("cpf_payroll", "chk-sdl", "required", `SDL $${calc.sdl_december_2026.sdl} for December (total wages $${calc.sdl_december_2026.total_wages}).`, null, ["cpf_payroll/sdl-levy"]);
add("cpf_payroll", "chk-shg", "needs-fact", "Race on NRIC not provided, so the Self-Help Group fund cannot be determined. Clarifying question asked.", null, ["cpf_payroll/shg-contributions"]);
add("cpf_payroll", "chk-ir8a-ais", "needs-fact", "Report 2026 income on IR8A by 1 March 2027. Headcount not provided, so AIS (mandatory at 5 or more employees) is not yet determined.", null, ["cpf_payroll/iras-employment-income-reporting", "cpf_payroll/iras-ais-mandatory"]);
add("cpf_payroll", "chk-ir21", "n/a", "Applies when a PR employee leaves; recorded as a future obligation for this employee (file IR21 at least one month before cessation).", null, ["cpf_payroll/iras-ir21-tax-clearance"]);
add("cpf_payroll", "chk-wica", "n/a", "Not compulsory: non-manual employee earning more than $2,600 a month. Voluntary cover is a business decision.", null, ["cpf_payroll/wica-compulsory-insurance"]);
add("cpf_payroll", "chk-lqs-pwm", "needs-fact", "Applies only if the company employs foreign work pass holders (this employee earns well above $1,800). Clarifying question asked.", null, ["cpf_payroll/lqs-2026", "cpf_payroll/pwm-general"]);
add("cpf_payroll", "chk-fwl", "needs-fact", "Applies only if the company employs Work Permit or S Pass holders.", null, ["cpf_payroll/fwl-payment-timing"]);

// pdpa (only the employee-data items are triggered by this matter; organisation-wide items are listed as not triggered)
add("pdpa", "nric-collection-justified", "check", "Collecting a copy of the NRIC is allowed only where required by law or for high-fidelity identity verification; the letter gives no such reason. Confirm the legal basis or stop collecting the copy.", m(/You consent to the Company collecting a copy of your NRIC[^.]*\./), ["pdpa/nric-advisory-guidelines"]);
add("pdpa", "retention-policy", "risk", "Keeping personal data 'indefinitely' conflicts with the duty to stop retaining data once the purpose and legal or business need end.", m(/retaining it[^.]*\./), ["pdpa/retention-limitation-obligation"]);
add("pdpa", "employee-notice", "risk", "'For any purpose' does not notify specific purposes. Employee data may be used without consent to manage employment, but the purposes must be notified; other purposes need consent.", m(/for any purpose/), ["pdpa/employee-personal-data", "pdpa/notification-obligation"]);
const orgWide = packs.pdpa.checklist.map((x) => x.id).filter((id) => !["nric-collection-justified", "retention-policy", "employee-notice"].includes(id));
for (const id of orgWide) add("pdpa", id, "not-triggered", "Organisation-wide PDPA item, not raised by hiring one employee. Offered as a separate PDPA review.", null, []);

// termination (secondary: notice equality and the non-compete)
add("termination", packs.termination.checklist.find((x) => /notice/.test(x.id))?.id ?? packs.termination.checklist[0].id, "risk", "Same finding as the probation and notice check: notice must be equal for both parties.", m(/After confirmation[^.]*\./), ["termination/notice-contractual"]);
const rc = packs.termination.checklist.find((x) => /covenant|compete|restraint/.test(x.id));
if (rc) add("termination", rc.id, "risk", "24-month worldwide non-compete: must be reasonable in scope, area and duration to protect a legitimate interest. Tripartite guidelines were not released as at Jan 2025 (later status unverified). Enforceability is decided by the courts; a Singapore lawyer should review the clause before signing.", m(/For 24 months[^.]*\./), ["termination/restrictive-covenants-status"]);
const termDone = new Set(results.filter((r) => r.item.startsWith("termination/")).map((r) => r.item));
for (const x of packs.termination.checklist) if (!termDone.has(`termination/${x.id}`)) add("termination", x.id, "not-triggered", "Relates to ending employment; not raised by a new hire.", null, []);

// ------------------------------------------------------------ 5. coverage proof
const engaged = [routing.primary, ...routing.secondary];
const registry = engaged.flatMap((t) => packs[t].checklist.map((x) => `${t}/${x.id}`));
const disposed = new Set(results.map((r) => r.item));
const missing = registry.filter((id) => !disposed.has(id));
const required = registry.filter((id) => { const [t, i] = id.split("/"); return packs[t].checklist.find((x) => x.id === i).severity === "required"; });
const coverage = { engaged_packs: engaged, registry_items: registry.length, dispositions: disposed.size, missing, required_items: required.length, required_without_disposition: required.filter((id) => !disposed.has(id)), by_status: results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {}) };
if (missing.length) { console.error("COVERAGE FAILURE: items without a disposition:", missing); process.exitCode = 1; }

const out = { generated_at: new Date().toISOString(), facts, routing, calculations: calc, checklist_results: results, coverage };
fs.writeFileSync(path.join(root, "docs/sg/demo/demo-output.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ age, prYears, cpf: { band: c.band, wages_subject: c.wages_subject, total: c.total, employee: c.employee, employer: c.employer }, sdl: calc.sdl_december_2026.sdl, variants: { age40: calc.variants.if_age_55_or_below.total, pr2_age57: calc.variants.if_second_year_pr_age_57.computable }, coverage }, null, 1));
