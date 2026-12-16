// One-off, auditable migration of the Singapore knowledge packs for the 16 Dec 2026 review round.
// Not production code. Safe to re-run (idempotent). Every new rule below quotes a source that was
// downloaded and read on 16 Dec 2026; the quotes are stored with the provision.
//
// Run: node scripts/sg/migrations/2026-12-16-review-round.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const dir = path.join(root, "src/gld/knowledge/sg");
const TODAY = "2026-12-16";
const SECTION_RE = /\bs\.\s?\d+[A-Z]?(\(\d+\))*|\bss\.\s?\d+|\bsection \d+|\bparas?\.?\s?\d+(\.\d+)?(-\d+(\.\d+)?)?|\bFirst Schedule[^,;)]*|\bPart \d+/i;
const LEGAL_STATUS = "Not legally verified: awaiting review by a qualified Singapore lawyer.";

const load = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const save = (f, j) => fs.writeFileSync(path.join(dir, f), JSON.stringify(j, null, 2) + "\n");

function verification(p, checkedOn, method) {
  const m = p.basis?.match(SECTION_RE);
  return {
    source_checked: { status: "yes", on: checkedOn, method },
    link_checked: p.verification?.link_checked ?? { status: "not_run", on: null, http_status: null },
    section_cited: m
      ? { status: "yes", citation: m[0], cited_from: "official guidance page that quotes it; not read on Singapore Statutes Online (HTTP 403 to automated access)" }
      : { status: "no", citation: null, cited_from: null },
    lawyer_reviewed: { status: "no", reviewer: null, on: null },
  };
}
const AGENT_METHOD = "official page fetched and read by an automated research agent; rule written in the agent's words";
const DIRECT_METHOD = "official page or PDF downloaded and its text read directly on 2026-12-16; key wording quoted in source_quote";

function upsert(pack, prov) {
  const i = pack.provisions.findIndex((p) => p.id === prov.id);
  if (i >= 0) pack.provisions[i] = { ...pack.provisions[i], ...prov }; else pack.provisions.push(prov);
}
function upsertCheck(pack, chk) {
  const i = pack.checklist.findIndex((c) => c.id === chk.id);
  if (i >= 0) pack.checklist[i] = { ...pack.checklist[i], ...chk }; else pack.checklist.push(chk);
}

// ------------------------------------------------------------------ all packs: verification levels
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "cpf_rate_tables.json")) {
  const pack = load(f);
  const checkedOn = pack.source_checked_on ?? pack.verified_on;
  delete pack.verified_on;
  pack.source_checked_on = checkedOn;
  pack.legal_status = LEGAL_STATUS;
  pack.verification_levels = {
    source_checked: "The rule was written from an official page that was fetched and read; its URL is stored.",
    link_checked: "The stored URL returned HTTP 2xx on the date shown (scripts/sg/kb-evidence.mjs --write).",
    section_cited: "The basis names a statute section, schedule or guideline paragraph. Copied from guidance pages, not read on SSO.",
    lawyer_reviewed: "A qualified Singapore lawyer has reviewed the rule. Not done for any provision. Nothing here may be called legally verified until it is.",
  };
  for (const p of pack.provisions) {
    p.verification = verification(p, p.verification?.source_checked?.on ?? checkedOn, p.verification?.source_checked?.method ?? AGENT_METHOD);
    p.legal_status = LEGAL_STATUS;
  }
  save(f, pack);
}

// ------------------------------------------------------------------ CPF and payroll
{
  const f = "cpf_payroll.json";
  const pack = load(f);
  const RATE_PAGE = "https://www.cpf.gov.sg/employer/employer-obligations/how-much-cpf-contributions-to-pay";
  const NEWS_2027 = "https://www.cpf.gov.sg/employer/infohub/news/cpf-related-announcements/new-contribution-rates";
  const PDF_2027 = "https://www.cpf.gov.sg/content/dam/web/employer/employer-obligations/documents/jan2027cpfcontributionrates.pdf";
  const PDF_2026 = "https://www.cpf.gov.sg/content/dam/web/employer/employer-obligations/documents/CPFcontributionratesfrom1Jan2026.pdf";
  const AW_EXAMPLES = "https://www.cpf.gov.sg/service/sfc/servlet.shepherd/document/download/069IW00000jyH92YAE";
  const WAGES_PAGE = "https://www.cpf.gov.sg/employer/employer-obligations/what-constitutes-wages-for-cpf-contributions";
  const direct = (p) => ({ ...p, verification: verification(p, TODAY, DIRECT_METHOD), legal_status: LEGAL_STATUS });

  upsert(pack, direct({
    id: "cpf-age-band-change", title: "New age-band rates apply from the month after the birthday",
    rule: "When an employee reaches 55, 60, 65 or 70, the new contribution rates apply from the first day of the month after the month of that birthday. The month of the birthday itself is still at the old rate.",
    basis: "CPF Board, How much CPF contributions to pay (Step 2: age group); CPF Board AW ceiling examples, example 10 (employee who turned 55 in June: June at the old rate, July at the new rate)",
    source_quote: "New contribution rates apply from the first day of the month after the employee's 55th, 60th, 65th or 70th birthday.",
    url: RATE_PAGE, source_last_updated: "2026-10-19", effective_from: null, applies_to: "Singapore Citizen and PR employees", exceptions: null, keywords: ["age", "birthday", "age group", "rate change"],
  }));
  upsert(pack, direct({
    id: "cpf-pr-year-determination", title: "How to count the 1st, 2nd and 3rd year of PR status",
    rule: "The first year of PR status begins on the day of PR conversion. The second year begins on the first day of the month after the first anniversary of conversion. The third year begins on the first day of the month after the second anniversary.",
    basis: "CPF Board, How much CPF contributions to pay (Determine the year of SPR status)",
    source_quote: "The first year begins on the day of SPR conversion The second year begins on the first day of the month after the first anniversary of SPR conversion The third year begins on the first day of the month after the second anniversary of SPR conversion",
    url: RATE_PAGE, source_last_updated: "2026-10-19", effective_from: null, applies_to: "Singapore PR employees", exceptions: null, keywords: ["PR", "SPR", "first year", "second year", "graduated"],
  }));
  upsert(pack, direct({
    id: "cpf-pr-graduated-rates", title: "Graduated rates for PRs in their 1st and 2nd year (all age bands)",
    rule: "In the 1st and 2nd year of PR status, graduated rates (G/G, Tables 2 and 3) apply by default. The employer and employee may jointly apply to CPF Board for full employer and graduated employee rates (F/G, Tables 4 and 5) or full rates for both (Table 1). Rates for every age band and wage band are stored in cpf_rate_tables.json. CPF Board states there are no changes to the graduated rates from 1 January 2027.",
    basis: "CPF Board, CPF Contribution Rate Tables from 1 January 2026 and from 1 January 2027, Tables 2 to 5; CPF Board announcement on contribution changes from 1 January 2027, para (d)",
    source_quote: "There are no changes to the graduated contribution rates for first and second year Singapore Permanent Residents.",
    url: PDF_2027, effective_from: "2026-01-01", applies_to: "Singapore PR employees in their 1st or 2nd year of PR status", exceptions: "F/G or F/F rates only after CPF Board approves a joint application", keywords: ["PR", "graduated", "G/G", "F/G"],
    rate_table_ref: "cpf_rate_tables.json (scheme gg_year1, gg_year2, fg_year1, fg_year2)",
  }));
  upsert(pack, direct({
    id: "cpf-rates-2027", title: "CPF contribution rates from 1 January 2027 (Citizens and 3rd-year+ PRs)",
    rule: "From 1 January 2027 (wages earned from that date), rates for monthly wages above $750 are: age 55 and below 37% (employer 17%, employee 20%); above 55 to 60, 35.5% (employer 16.5%, employee 19%); above 60 to 65, 26% (employer 13%, employee 13%); above 65 to 70, 16.5% (employer 9%, employee 7.5%); above 70, 12.5% (employer 7.5%, employee 5%). Phased-in rates for wages above $500 to $750 rise proportionally for ages above 55 to 65. The OW ceiling stays at $8,000.",
    basis: "CPF Board, CPF Contribution Rate Table from 1 January 2027, Table 1; CPF Board announcement 'CPF Contribution Changes from 1 January 2027' (last updated 9 Jun 2026)",
    source_quote: "there will be an increase to the CPF contribution rates from 1 January 2027 for employees aged above 55 to 65. The changes apply to wages earned from 1 January 2027",
    url: NEWS_2027, source_last_updated: "2026-06-09", effective_from: "2027-01-01", applies_to: "Singapore Citizen and 3rd-year+ PR employees, private sector / non-pensionable", exceptions: null, keywords: ["2027", "rates", "senior"],
    rate_table_ref: "cpf_rate_tables.json (year 2027, scheme full)", additional_sources: [PDF_2027],
  }));
  upsert(pack, direct({
    id: "cpf-low-wage-bands", title: "Low-wage bands: $50 or less, above $50 to $500, above $500 to $750",
    rule: "Total wages of $50 or less: no contribution. Above $50 to $500: employer-only contribution at the employer rate for the age band. Above $500 to $750: employer rate on total wages plus a phased-in employee share of a factor x (total wages - $500); the factor depends on the age band, scheme and year (for example 0.6 for age 55 and below; 0.54 for above 55 to 60 in 2026 and 0.57 in 2027). All factors are stored in cpf_rate_tables.json.",
    basis: "CPF Board, CPF Contribution Rate Tables from 1 January 2026 and 2027, Tables 1 to 5",
    url: PDF_2026, effective_from: "2026-01-01", applies_to: "Singapore Citizen and PR employees", exceptions: null, keywords: ["low wage", "phased-in"],
    rate_table_ref: "cpf_rate_tables.json", additional_sources: [PDF_2027],
  }));
  upsert(pack, direct({
    id: "cpf-aw-ceiling", title: "Additional Wage ceiling: $102,000 minus OW subject to CPF, per employer per year",
    rule: "The AW ceiling caps the Additional Wages that attract CPF in a calendar year. It is $102,000 minus the total Ordinary Wages subject to CPF for the year, and is applied per employee, per employer, per calendar year. Only OW paid by this employer counts: for an employee who joined in June earning above the OW ceiling, CPF Board's example uses $102,000 - ($8,000 x 7). The applicable year is the year in which the AW is due and payable.",
    basis: "CPF Board, What constitutes wages for CPF contributions (Additional Wage ceiling); CPF Board, Examples for computation of Additional Wage (AW) Ceiling, page 1 and example 5",
    source_quote: "It is applied on a per employee, per employer, per calendar year basis. The AW ceiling is computed as follows: $102,000 - Total Ordinary Wage subject to CPF for the year",
    url: WAGES_PAGE, effective_from: null, applies_to: "Singapore Citizen and PR employees", exceptions: null, keywords: ["AW ceiling", "bonus", "102,000"], additional_sources: [AW_EXAMPLES],
  }));
  upsert(pack, direct({
    id: "cpf-aw-ceiling-method", title: "Applying the AW ceiling during the year: estimate at each AW payment, recalculate at the end",
    rule: "At every AW payment, the employer estimates the AW ceiling using the current year's estimated monthly OW, and pays any shortfall or applies for a refund of any excess. In the last month of employment or in December (whichever is earlier), the employer recalculates the AW ceiling on the actual OW subject to CPF and pays any shortfall with that month's contributions, or applies for a refund of any excess. AW is counted against the ceiling in the order paid; a shortfall on AW paid earlier is charged at the contribution rate that applied when that AW was paid.",
    basis: "CPF Board, Examples for computation of Additional Wage (AW) Ceiling, page 1 (Steps 1 and 2) and example 11",
    source_quote: "Step 1: At every AW payment, employers should estimate the AW ceiling by using the current year's estimated monthly OW. ... Step 2: In the last month of employment or end of the year in December (whichever is earlier), employers should re-calculate the AW ceiling based on the actual OW subject to CPF paid up till the last month of employment or in December",
    url: AW_EXAMPLES, effective_from: null, applies_to: "Employers paying Additional Wages", exceptions: null, keywords: ["AW ceiling", "shortfall", "refund", "estimate"],
  }));
  upsert(pack, direct({
    id: "cpf-ow-aw-definitions", title: "What counts as OW and AW",
    rule: "Ordinary Wages must meet both conditions: they are given for the employee's employment in that month, and they are payable by the 14th of the following month (for example monthly salary). Wages that are not Ordinary Wages are Additional Wages (for example an annual performance bonus). CPF Board lists allowances (for example transport allowance) and bonuses as wages. Payments that are not wages include reimbursements of official expenses and benefits in kind.",
    basis: "CPF Board, What constitutes wages for CPF contributions",
    source_quote: "For wages to be classified as Ordinary Wages for the month, they must meet both of the following conditions: They are given to an employee for their employment in that month, and They are payable by the 14th of the following month.",
    url: WAGES_PAGE, effective_from: null, applies_to: "Singapore Citizen and PR employees", exceptions: null, keywords: ["OW", "AW", "allowance", "bonus"],
  }));

  upsertCheck(pack, { id: "chk-cpf-rate-age", check: "Check the CPF rate used matches the employee's age band for the wage month (new band from the first day of the month after the 55th, 60th, 65th or 70th birthday) and the table for that year (2026 or 2027), including the low-wage bands up to $750.", provision_ids: ["cpf-rates-2026-citizens", "cpf-rates-2027", "cpf-age-band-change", "cpf-low-wage-bands"], severity: "required" });
  upsertCheck(pack, { id: "chk-pr-graduated", check: "For PRs in their 1st or 2nd year (counted from the first day of the month after each anniversary), check whether graduated (G/G) rates apply or a joint F/G or F/F application has been approved by CPF Board.", provision_ids: ["cpf-pr-graduated-rates", "cpf-pr-year-determination"], severity: "required" });
  upsertCheck(pack, { id: "chk-ow-aw-ceilings", check: "Check that Ordinary Wages are capped at $8,000 a month, that the AW ceiling is estimated at each AW payment from this employer's OW for the year, and recalculated on actual OW in December or the last month of employment.", provision_ids: ["cpf-ow-ceiling-2026", "cpf-aw-ceiling", "cpf-aw-ceiling-method", "cpf-ow-aw-definitions"], severity: "required" });

  pack.deadlines = pack.deadlines ?? [];
  if (!pack.deadlines.some((d) => d.id === "dl-cpf-2027-rates")) pack.deadlines.push({ id: "dl-cpf-2027-rates", what: "New CPF rates for employees aged above 55 to 65 (Citizens and 3rd-year+ PRs; F/G employer rates also change)", when: "Wages earned from 1 January 2027", provision_ids: ["cpf-rates-2027"] });

  const resolved = [];
  pack.unverified = (pack.unverified ?? []).filter((u) => {
    if (/2027/.test(u.claim)) { resolved.push({ claim: u.claim, resolution: `Confirmed on ${TODAY} from CPF Board's 2027 rate table and announcement; now provision cpf-rates-2027 (35.5% total, employer 16.5%, employee 19% for above 55 to 60).` }); return false; }
    if (/typo/.test(u.note ?? "") || /12\.5%/.test(u.claim)) { resolved.push({ claim: u.claim, resolution: `Confirmed on ${TODAY}: the official 2026 rate table PDF (parsed in cpf_rate_tables.json) gives the employee share for above 55 to 60 as 18%.` }); return false; }
    return true;
  });
  if (!pack.unverified.some((u) => /sign-on|allowance/.test(u.claim))) pack.unverified.push({ claim: "A one-off sign-on bonus is an Additional Wage, and a fixed monthly transport allowance is an Ordinary Wage.", note: "Applied by the calculator from the OW/AW definitions (cpf-ow-aw-definitions), but neither example is named on the CPF page read. CPF Board's separate 'examples of allowances and payments' PDF was not read. Lawyer or CPF Board confirmation needed." });
  const prior = (pack.change_log ?? []).find((c) => c.date === TODAY)?.resolved_unverified ?? [];
  for (const r of prior) if (!resolved.some((x) => x.claim === r.claim)) resolved.push(r);
  pack.change_log = [...(pack.change_log ?? []).filter((c) => c.date !== TODAY), { date: TODAY, changes: ["Added cpf-age-band-change, cpf-pr-year-determination, cpf-rates-2027, cpf-aw-ceiling-method", "Rewrote cpf-pr-graduated-rates, cpf-low-wage-bands, cpf-aw-ceiling, cpf-ow-aw-definitions from sources read directly", "Full rate tables for 2026 and 2027 moved to cpf_rate_tables.json (parsed from CPF Board PDFs)"], resolved_unverified: resolved }];
  save(f, pack);
}

// ------------------------------------------------------------------ Employment terms: exact MOM KET list
{
  const f = "employment_terms.json";
  const pack = load(f);
  const KET_URL = "https://www.mom.gov.sg/employment-practices/contract-of-service/key-employment-terms";
  const items = [
    { n: 1, key: "employer_name", item: "Full name of employer" },
    { n: 2, key: "employee_name", item: "Full name of employee" },
    { n: 3, key: "job_title_duties", item: "Job title, main duties and responsibilities" },
    { n: 4, key: "start_date", item: "Start date of employment" },
    { n: 5, key: "duration", item: "Duration of employment (if employee is on fixed-term contract)", applies_when: "fixed_term" },
    { n: 6, key: "working_arrangements", item: "Working arrangements: daily working hours, number of working days per week, rest day", parts: ["daily_hours", "days_per_week", "rest_day"] },
    { n: 7, key: "salary_period", item: "Salary period" },
    { n: 8, key: "basic_salary", item: "Basic salary (for hourly, daily or piece-rated workers, also the basic rate of pay)" },
    { n: 9, key: "fixed_allowances", item: "Fixed allowances", applies_when: "has_fixed_allowances" },
    { n: 10, key: "fixed_deductions", item: "Fixed deductions", applies_when: "has_fixed_deductions" },
    { n: 11, key: "overtime_period", item: "Overtime payment period (if different from the salary period)", applies_when: "overtime_pay_applies" },
    { n: 12, key: "overtime_rate", item: "Overtime rate of pay", applies_when: "overtime_pay_applies" },
    { n: 13, key: "other_salary_components", item: "Other salary-related components, such as bonuses and incentives", applies_when: "has_other_salary_components" },
    { n: 14, key: "leave", item: "Type of leave, such as annual leave, outpatient sick leave, hospitalisation leave, maternity leave, childcare leave", parts: ["annual_leave", "outpatient_sick_leave", "hospitalisation_leave"] },
    { n: 15, key: "medical_benefits", item: "Other medical benefits, such as insurance, medical benefits, dental benefits", applies_when: "has_medical_benefits" },
    { n: 16, key: "probation", item: "Probation period", applies_when: "has_probation" },
    { n: 17, key: "notice", item: "Notice period" },
    { n: 18, key: "place_of_work", item: "(Optional) Place of work, if different from the employer's address", optional: true },
  ];
  upsert(pack, {
    id: "kets-contents", title: "Mandatory KET items (MOM list)",
    rule: "KETs must include the 17 items listed by MOM, unless an item is not applicable to the employee; place of work (item 18) is optional but strongly encouraged. If the employee is a PME and overtime pay does not apply, items 11 (overtime period) and 12 (overtime pay) need not be included.",
    basis: "MOM, Key employment terms (KETs) page (last updated 14 March 2024); Tripartite Guidelines on Issuance of KETs in Writing",
    source_quote: "KETs must include the following items, unless it is not applicable to the employee. If the employee is a PME and overtime pay does not apply, the KETs don't need to include items 11 (OT period) and 12 (OT pay).",
    url: KET_URL, source_last_updated: "2024-03-14", effective_from: null,
    applies_to: "Employers issuing KETs to employees covered by the Employment Act", exceptions: "Items not applicable to the employee; items 11 and 12 for PMEs without overtime pay",
    keywords: ["KET", "key employment terms"], ket_items: items,
    verification: verification({ basis: "MOM, Key employment terms (KETs) page; Tripartite Guidelines" }, TODAY, DIRECT_METHOD), legal_status: LEGAL_STATUS,
    applicability_note: "Whether an optional-looking item applies (e.g. fixed deductions, medical benefits) is a fact about the employment. When that fact is unknown, the item is 'needs_fact', never 'compliant'.",
  });
  upsertCheck(pack, { id: "check-kets", check: "Confirm written KETs are issued within 14 days of start and contain every applicable item on MOM's list (items 1 to 17; item 18 optional). Each item is checked separately; one missing applicable item means the KETs are not compliant.", provision_ids: ["kets-in-writing", "kets-contents"], severity: "required" });
  save(f, pack);
}

// ------------------------------------------------------------------ PDPA: employee-specific vs organisation-wide
{
  const f = "pdpa.json";
  const pack = load(f);
  const SCOPE = {
    "employee-notice": { scope: "employee" },
    "nric-collection-justified": { scope: "employee" },
    "privacy-policy-purposes": { scope: "organisation" },
    "dpo-contact-published": { scope: "organisation" },
    "withdrawal-of-consent": { scope: "organisation" },
    "access-correction-procedure": { scope: "organisation" },
    "complaints-process": { scope: "organisation" },
    "retention-policy": { scope: "organisation" },
    "security-arrangements": { scope: "organisation" },
    "breach-response-plan": { scope: "organisation" },
    "staff-training": { scope: "organisation" },
    "legitimate-interests-disclosure": { scope: "organisation", condition: { fact: "relies_on_legitimate_interests", question: "Does the company rely on the legitimate interests exception to use personal data without consent?" } },
    "deemed-consent-notification-assessment": { scope: "organisation", condition: { fact: "relies_on_deemed_consent_by_notification", question: "Does the company rely on deemed consent by notification (opt-out)?" } },
    "marketing-opt-in": { scope: "organisation", condition: { fact: "sends_direct_marketing", question: "Does the company send direct marketing?" } },
    "dnc-check-process": { scope: "organisation", condition: { fact: "sends_marketing_to_sg_numbers", question: "Does the company send marketing calls, SMS or faxes to Singapore numbers?" } },
    "overseas-transfer-safeguards": { scope: "organisation", condition: { fact: "transfers_data_overseas", question: "Is any personal data (including HR or payroll data) stored or processed outside Singapore?" } },
    "dpa-intermediary-terms": { scope: "organisation", condition: { fact: "uses_data_intermediary", question: "Does the company use vendors that process personal data for it (e.g. payroll, HR system, cloud hosting)?" } },
    "business-improvement-scope": { scope: "organisation", condition: { fact: "uses_business_improvement_exception", question: "Does the company use personal data for business improvement without consent?" } },
  };
  for (const c of pack.checklist) Object.assign(c, SCOPE[c.id] ?? { scope: "organisation" });
  upsertCheck(pack, { id: "employee-data-retention", check: "The employment contract or HR notice does not require or permit keeping the employee's personal data indefinitely; employee data is kept only while needed for the employment purpose or legal or business needs.", provision_ids: ["retention-limitation-obligation"], severity: "required", scope: "employee", detect: ["retain", "retention", "indefinitely", "keep your personal data"] });
  pack.scope_note = "Employee-specific checks are assessed on the employment documents. Organisation-wide obligations apply to every organisation, including this employer: they are never marked not applicable by default. Without evidence (privacy policy, DPO details, breach plan) they are 'needs_fact'; conditional ones become 'not_applicable' only when the employer states the condition does not apply.";
  save(f, pack);
}

// ------------------------------------------------------------------ Termination: stage at which each check applies
{
  const f = "termination.json";
  const pack = load(f);
  const STAGE = { "chk-restrictive-covenants": ["contract", "termination"], "chk-age-reemployment": ["approaching_retirement", "termination"], "chk-mrn-filed": ["retrenchment"], "chk-retrenchment-benefit": ["retrenchment"], "chk-selection-criteria": ["retrenchment"], "chk-union-notified": ["retrenchment"], "chk-foreign-tax-clearance": ["termination"] };
  for (const c of pack.checklist) c.applies_at = STAGE[c.id] ?? ["termination"];
  pack.stage_note = "Each check states the stage at which it applies. At hiring, only 'contract' stage checks are assessed; the rest are 'not_applicable' because no termination, retrenchment or retirement event exists in the matter (a fact recorded with each result).";
  save(f, pack);
}

console.log("migration applied");
