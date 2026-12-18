// Hiring and engagement intake: the questions to ask before taking someone on, the compliance
// checklist that follows from the answers, and the inputs for a sample contract. Deterministic
// rules; nothing here is legal advice, and every output tells the customer to have counsel check it.
// Country-specific points come from the country law profiles (country_law.ts) for the Philippines,
// India, Singapore, Malaysia, Thailand, Vietnam and Japan; other countries get the general points.

import type { ComplianceItem, EngagementOptions, FollowUpQuestion, SampleContract } from "../model.js";
import { checkMinimumWage, countryLaw, parsePay, SG_CPF_BANDS, type CountryLaw, type WageCheck } from "./country_law.js";

export type WorkerKind = "employee" | "contractor" | "unsure";

/** "in the Philippines", "in India". */
const NEEDS_THE = new Set(["United Kingdom", "United States", "United Arab Emirates", "Netherlands", "Philippines"]);
export const inCountry = (c: string) => (NEEDS_THE.has(c) ? `the ${c}` : c);

/** Fact labels for the answers, shown on the matter and in the analysis. */
export const HIRING_LABELS: Record<string, string> = {
  worker_type: "Worker type",
  engaging_entity: "Engaging entity",
  role: "Role and duties",
  work_location: "Work location",
  start_date: "Start date",
  pay: "Pay",
  control: "Who controls the work",
  exclusivity: "Other clients",
  engagement_term: "Engagement",
  bir_registered: "BIR registration",
  tax_registration: "Tax registration",
  purpose: "Who the hire is for",
  equipment: "Equipment",
  contract_term: "Employment type",
  probation: "Probation",
  hours: "Working hours",
  min_wage: "Meets regional minimum wage",
  statutory_registration: "SSS, PhilHealth and Pag-IBIG",
  benefits: "Benefits",
  personal_data: "Handles personal data",
  ip: "Creates work product",
  work_permit: "Right to work",
  sg_residency: "Singapore Citizen or PR",
  pr_start_month: "Singapore PR since",
  manual_work: "Manual work half or more of the time",
  sg_age_band: "CPF age band",
};

/** Keys that ask the same thing: an answer to one answers the others. */
const SAME_AS: Record<string, string[]> = { bir_registered: ["tax_registration"], tax_registration: ["bir_registered"] };
const answered = (a: Record<string, string>, k: string) => a[k] !== undefined || (SAME_AS[k] ?? []).some((x) => a[x] !== undefined);
const val = (a: Record<string, string>, k: string) => (a[k] && a[k] !== "Not provided" ? a[k] : null);

export function workerKind(a: Record<string, string>): WorkerKind {
  const w = val(a, "worker_type") ?? "";
  if (/contract|freelanc|consult|independent/i.test(w)) return "contractor";
  if (/employ|staff|permanent|full.?time|part.?time/i.test(w)) return "employee";
  return "unsure";
}

/**
 * For "not sure": the classification tests decide. Control of how the work is done is the main
 * test in most countries (in the Philippines, the four-fold test); exclusive, open-ended work
 * for one business also points to employment.
 */
export function classify(a: Record<string, string>): { kind: "employee" | "contractor"; reasons: string[] } | null {
  const kind = workerKind(a);
  const control = val(a, "control") ?? "";
  const exclusive = /only for us|^no\b/i.test(val(a, "exclusivity") ?? "");
  const ongoing = /ongoing|no fixed end|open/i.test(val(a, "engagement_term") ?? "");
  const reasons: string[] = [];
  if (/we set|supervis|we decide/i.test(control)) reasons.push("You would control how, when and where the work is done.");
  if (/mix/i.test(control)) reasons.push("You would share control of how the work is done.");
  if (exclusive && ongoing) reasons.push("The work would be open-ended and only for your business.");
  if (kind === "employee") return { kind: "employee", reasons };
  if (kind === "contractor") return { kind: reasons.length ? "employee" : "contractor", reasons };
  if (!answered(a, "control")) return null;
  return { kind: reasons.length ? "employee" : "contractor", reasons };
}

// ---------------------------------------------------------------- Singapore MVP scope
// Singapore hiring covers employees who are Singapore Citizens or Permanent Residents only.
// Contractors and foreign nationals (work passes, immigration) are outside it: the flow stops
// with a message, and no checklist or contract is prepared. Other countries are unchanged.

/** Step 9: Singapore benefits options (no Philippine terms such as HMO or rice allowance). */
export const SG_BENEFIT_OPTIONS = ["Statutory only", "Medical insurance or other medical benefits", "Extra paid leave", "Fixed allowances (such as transport)"];
export const SG_RESIDENCY_OPTIONS = ["Singapore Citizen", "Singapore Permanent Resident (PR)", "Neither (foreign national)"] as const;
export const SG_WORKER_OPTIONS = ["Employee", "Independent contractor / freelancer"] as const;
export const SG_ENTITY_OPTIONS = ["Yes, our company is registered in Singapore", "No, our company has no Singapore entity"] as const;
/**
 * The worker type a hiring description already states ("offer a freelancer in the Philippines"), so the
 * customer isn't asked again. Null when the text names neither, or both ("contractor or employee?").
 */
export function workerTypeFromText(text: string): (typeof SG_WORKER_OPTIONS)[number] | null {
  const contractor = /\b(?:freelanc\w*|(?:independent )?contractors?|consultants?)\b/i.test(text);
  const employee = /\b(?:employees?|staff(?: members?)?)\b/i.test(text);
  return contractor && !employee ? "Independent contractor / freelancer" : employee && !contractor ? "Employee" : null;
}
export type SingaporeScopeReason = "contractor" | "unsure" | "foreign" | "no_entity" | "not_direct";
const sgLocal = (v: string | null) => !!v && /\bcitizen\b|permanent resident|\bPR\b/i.test(v) && !/^neither\b|foreign/i.test(v);
const sgPr = (v: string | null) => sgLocal(v) && /permanent resident|\bPR\b/i.test(v ?? "");

/** Why a Singapore hiring matter is outside the MVP scope, or null when it is in scope (or not yet known). */
export function singaporeOutOfScope(country: string | null, a: Record<string, string>): SingaporeScopeReason | null {
  if (country !== "Singapore") return null;
  if (answered(a, "worker_type")) {
    const kind = workerKind(a);
    // An independent contractor (freelancer) is in scope: the contractor checklist and agreement,
    // with Singapore's contractor rules. The Citizen/PR and own-entity limits below are for employees.
    if (kind === "contractor") return null;
    if (kind === "unsure") return "unsure";
  }
  if (answered(a, "sg_residency") && !sgLocal(val(a, "sg_residency"))) return "foreign";
  // Direct hiring by the customer's own Singapore company only. (Older matters may hold the earlier
  // options: an Employer of Record or a platform/agency, or a company abroad.)
  const entity = val(a, "engaging_entity");
  if (entity && (viaEor(entity) || viaPlatform(entity))) return "not_direct";
  if (entity && /^no\b|abroad|no local|no singapore|foreign|outside singapore/i.test(entity)) return "no_entity";
  return null;
}

/** The customer-facing message for an out-of-scope Singapore hiring matter. */
export function singaporeScopeMessage(reason: SingaporeScopeReason): string {
  const scope = reason === "no_entity" || reason === "not_direct"
    ? "GLD's Singapore hiring service currently covers a company registered in Singapore hiring a Singapore Citizen or Singapore Permanent Resident (PR) directly as its own employee."
    : "GLD's Singapore hiring service currently covers hiring employees who are Singapore Citizens or Singapore Permanent Residents (PRs), and engaging independent contractors (freelancers).";
  const why = reason === "foreign"
    ? "Hiring someone who is neither a Singapore Citizen nor a PR is outside this service, including any work pass or immigration question."
    : reason === "no_entity"
      ? "Hiring through a company that has no Singapore entity is outside this service."
    : reason === "not_direct"
      ? "Hiring through an Employer of Record, an agency or a platform is outside this service."
    : reason === "contractor"
      ? "Engaging an independent contractor or freelancer is outside this service."
      : "Whether the person should be engaged as an employee or as a contractor is outside this service.";
  return `${scope} ${why} No compliance checklist or contract has been prepared. Please consult a qualified Singapore advocate and solicitor for this hire.`;
}

// Step 13 (M3): year of PR status and CPF Board's graduated rates. Rates from CPF Board's contribution rate tables from
// 1 January 2026 and 1 January 2027 (Tables 2 and 3, monthly wages above S$750; CPF Board: no change to the graduated
// rates in 2027). CPF Board's rule: year 1 starts on the day of PR conversion, year 2 on the first day of the month after
// the first anniversary, and year 3 on the first day of the month after the second anniversary. No amounts are calculated.
export const SG_PR_GRADUATED: Readonly<Record<string, { y1: [number, number]; y2: [number, number] }>> = {
  "55 or below": { y1: [4, 5], y2: [9, 15] },
  "Above 55 to 60": { y1: [4, 5], y2: [6, 12.5] },
  "Above 60 to 65": { y1: [3.5, 5], y2: [3.5, 7.5] },
  "Above 65 to 70": { y1: [3.5, 5], y2: [3.5, 5] },
  "Above 70": { y1: [3.5, 5], y2: [3.5, 5] },
};
const SG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export type SgMonth = { y: number; m: number; d?: number }; // m: 0 = January; d only when a full date was given
const sgMonthWord = (word: string) => SG_MONTHS.findIndex((x) => x.toLowerCase() === word || (word.length >= 3 && x.toLowerCase().startsWith(word)));
/** Step 14 (E3): a full date, kept only when the day exists in that month (so "31 February 2025" is rejected). */
function sgFullDate(y: number, m: number, d: number): SgMonth | null {
  if (m < 0 || m > 11 || y < 1900 || d < 1 || d > new Date(y, m + 1, 0).getDate()) return null;
  return { y, m, d };
}
/** "March 2025", "Mar 2025", "03/2025" or "2025-03"; or (Step 14, E3) a full date: "15 March 2025", "March 15, 2025" or "2025-03-15".
 *  A numeric day/month date such as "03/04/2025" is read only when it can't be confused with month/day (the day is above 12, or both are equal).
 *  null when it can't be read, so the checklist asks for the date rather than guessing. */
export function sgParseMonth(s: string | null | undefined): SgMonth | null {
  const t = (s ?? "").trim().toLowerCase();
  let m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?\s+(\d{4})$/);
  if (m) { const i = sgMonthWord(m[2]!); return i === -1 ? null : sgFullDate(Number(m[3]), i, Number(m[1])); }
  m = t.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (m) { const i = sgMonthWord(m[1]!); return i === -1 ? null : sgFullDate(Number(m[3]), i, Number(m[2])); }
  m = t.match(/^(\d{4})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})$/);
  if (m) return sgFullDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = t.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})$/);
  if (m) {
    const [d, mo] = [Number(m[1]), Number(m[2])];
    return d <= 12 && d !== mo ? null : sgFullDate(Number(m[3]), mo - 1, d);
  }
  m = t.match(/^([a-z]+)\.?,?\s+(\d{4})$/);
  if (m) {
    const i = sgMonthWord(m[1]!);
    return i === -1 ? null : { y: Number(m[2]), m: i };
  }
  m = t.match(/^(\d{1,2})\s*[/.-]\s*(\d{4})$/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { y: Number(m[2]), m: Number(m[1]) - 1 };
  m = t.match(/^(\d{4})\s*[/.-]\s*(\d{1,2})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { y: Number(m[1]), m: Number(m[2]) - 1 };
  return null;
}
const sgMonthIndex = (x: SgMonth) => x.y * 12 + x.m;
const sgFromIndex = (i: number): SgMonth => ({ y: Math.floor(i / 12), m: i % 12 });
/** "1 April 2026". */
export const sgFirstOf = (x: SgMonth) => `1 ${SG_MONTHS[x.m]} ${x.y}`;
const sgDate = (d: Date) => `${d.getDate()} ${SG_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
/** Step 14 (E3): a numeric date like "03/04/2025", where day and month could be either way round. */
const sgAmbiguousDate = (t: string) => { const m = t.trim().match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*\d{4}$/); return !!m && Number(m[1]) <= 12 && Number(m[2]) <= 12 && m[1] !== m[2]; };
/** Step 14 (E3): "on 15 March 2025" for a full date, otherwise "in March 2025" as entered. */
const sgPrSince = (since: string | null, p: SgMonth | null) => p?.d !== undefined ? `on ${p.d} ${SG_MONTHS[p.m]} ${p.y}` : `in ${since}`;
/** The year of PR status on a date (3 means the third year onwards), with the months in which years 2 and 3 start.
 *  null when the start month can't be read or is after the date. */
export function sgPrYear(start: string | null | undefined, on: Date): { year: 1 | 2 | 3; year2From: SgMonth; year3From: SgMonth } | null {
  const p = sgParseMonth(start);
  if (!p) return null;
  const now = on.getFullYear() * 12 + on.getMonth();
  if (sgMonthIndex(p) > now) return null;
  // Step 14 (E3): a full date later this month is in the future too, so it is not treated as a past PR date.
  if (p.d !== undefined && sgMonthIndex(p) === now && p.d > on.getDate()) return null;
  const year2From = sgFromIndex(sgMonthIndex(p) + 13), year3From = sgFromIndex(sgMonthIndex(p) + 25);
  return { year: now < sgMonthIndex(year2From) ? 1 : now < sgMonthIndex(year3From) ? 2 : 3, year2From, year3From };
}

/**
 * Singapore questions: employee or contractor first. A contractor gets the contractor questions; an
 * employee is asked Citizen or PR (and, for a PR, since when), then the employee questions.
 */
function singaporeQuestions(a: Record<string, string>): FollowUpQuestion[] {
  const qs: FollowUpQuestion[] = [];
  const q = (id: string, required: boolean, question: string, why: string, options?: readonly string[]) => {
    if (!answered(a, id)) qs.push({ id, field: "fact", required, question, why, ...(options ? { options: [...options] } : {}) });
  };
  q("worker_type", true, "Will this person be your employee, or an independent contractor (freelancer)?",
    "Employees are covered by the Employment Act and, for Citizens and PRs, CPF; a genuine self-employed contractor is not. Singapore courts look at the real relationship, not the label.", SG_WORKER_OPTIONS);
  if (!answered(a, "worker_type") || singaporeOutOfScope("Singapore", a)) return qs;
  // A contractor: the contractor questions (control, other clients, term, role, pay, equipment, data, IP).
  if (workerKind(a) === "contractor") return otherHiringQuestions("Singapore", a).filter((x) => x.id !== "worker_type");
  q("sg_residency", true, "Is the person a Singapore Citizen or a Singapore Permanent Resident (PR)?",
    "GLD's Singapore hiring service covers Singapore Citizens and PRs only. CPF contributions apply to Citizens and PRs.", SG_RESIDENCY_OPTIONS);
  if (!answered(a, "sg_residency") || singaporeOutOfScope("Singapore", a)) return qs;
  if (sgPr(val(a, "sg_residency"))) q("pr_start_month", false, "In which month and year did they become a Singapore PR (for example, March 2025)?",
    "CPF Board's rates for a Permanent Resident depend on the year of PR status: lower graduated rates apply in the first two years. The checklist uses the month to work out which year applies (a full date, such as 15 March 2025, also works); if you leave it blank, it shows the possible rates.");
  q("engaging_entity", true, "Will your own company, registered in Singapore, employ them directly?",
    "GLD's Singapore hiring service covers direct hiring by a company registered in Singapore.", SG_ENTITY_OPTIONS);
  if (!answered(a, "engaging_entity") || singaporeOutOfScope("Singapore", a)) return qs;
  // The employee questions as asked today for Singapore, without the scope questions above, the
  // work-permit question and the "for a client" question (out of scope here).
  const SG_SKIP = new Set(["worker_type", "work_permit", "engaging_entity", "purpose"]);
  const rest = otherHiringQuestions("Singapore", { ...a, worker_type: "Employee" }).filter((x) => !SG_SKIP.has(x.id))
    .map((x) => (x.id === "pay" ? { ...x, question: SG_PAY_QUESTION, why: "The basic monthly salary decides whether Part IV of the Employment Act (hours and overtime) and compulsory work injury insurance can apply, and it goes into the contract." } : x));
  // Step 4: asked after the salary, before the remaining employment questions.
  const extra: FollowUpQuestion[] = [];
  if (answered(a, "pay") && !answered(a, "manual_work")) {
    const basic = sgBasicMonthly(a);
    // At S$2,600 or less the answer doesn't change either rule, so it isn't asked.
    if (basic === null || basic > SG_NON_WORKMAN_LIMIT) extra.push({ id: "manual_work", field: "fact", required: true, question: "Will manual work take up half or more of the employee's working time in any month? (Answer Yes also if the job is operating or maintaining a vehicle that carries passengers for hire or for commercial purposes, or doing manual work while personally supervising manual workers.)",
      why: "Above a basic monthly salary of S$2,600, Part IV of the Employment Act covers the employee only if they are a workman. The Employment Act treats someone employed partly as a workman as a workman unless their manual work never takes up half or more of their working time in a salary period; it also covers some drivers, people who do manual work while supervising workmen, and roles listed in its First Schedule. The answer also affects compulsory work injury insurance. It is a guide only: choose Not sure for a borderline role and have a Singapore lawyer confirm.", options: [...SG_MANUAL_OPTIONS] });
  }
  if (!answered(a, "sg_age_band")) extra.push({ id: "sg_age_band", field: "fact", required: false, question: "Which CPF age band will the employee be in?",
    why: "Optional. CPF rates depend on the employee's age band, so the checklist can show the rates for that band only. GLD does not ask for a date of birth or NRIC.", options: [...SG_AGE_BANDS] });
  const at = rest.findIndex((x) => !["role", "work_location", "pay"].includes(x.id));
  rest.splice(at === -1 ? rest.length : at, 0, ...extra);
  return [...qs, ...rest];
}

// ---------------------------------------------------------------- Singapore employment inputs (Step 4)

export const SG_PAY_QUESTION = "What will the basic monthly salary be, in SGD (before allowances, overtime and bonuses)?";
export const SG_MANUAL_OPTIONS = ["Yes", "No", "Not sure (needs Singapore legal review)"] as const;
export const SG_AGE_BANDS = ["55 or below", "Above 55 to 60", "Above 60 to 65", "Above 65 to 70", "Above 70", "Prefer not to say"] as const;
/** MOM thresholds on basic monthly salary: Part IV for a non-workman, and compulsory work injury insurance for non-manual work. */
const SG_NON_WORKMAN_LIMIT = 2_600;
/** Part IV threshold for a workman (mainly manual labour). */
const SG_WORKMAN_LIMIT = 4_500;
/** CPF Ordinary Wage ceiling from 1 January 2026. */
const SG_OW_CEILING = 8_000;

/** The basic monthly salary in SGD, only when it can be read reliably (an SGD or bare amount, monthly or with no period). */
export function sgBasicMonthly(a: Record<string, string>): number | null {
  const p = parsePay(val(a, "pay"));
  if (!p || (p.currency && p.currency !== "SGD") || (p.per && p.per !== "month")) return null;
  return p.amount;
}

const sgd = (n: number) => `S$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
/** When the salary can't be used for the Singapore thresholds: the opening of the sentence that says so (null when it can). */
function sgSalaryUnconfirmed(a: Record<string, string>): string | null {
  if (sgBasicMonthly(a) !== null) return null;
  const pay = val(a, "pay");
  return pay ? `The salary you entered (${pay}) could not be confirmed as a basic monthly amount in SGD` : "No basic monthly salary was given";
}
const manualAnswer = (a: Record<string, string>): "yes" | "no" | "unsure" => {
  const m = val(a, "manual_work") ?? "";
  return /^yes\b/i.test(m) ? "yes" : /^no\b/i.test(m) ? "no" : "unsure";
};

/** Singapore checklist items: the profile items, tailored to the answers, plus work injury insurance after the hours item. */
function singaporeEmployeeItems(law: CountryLaw, a: Record<string, string>): Item[] {
  const out: Item[] = [];
  for (const p of law.employee) {
    const detail = p.topic === "CPF contributions" ? singaporeCpf(p.detail, a) : p.topic === "Hours and overtime" ? p.detail + singaporePartIv(a) : p.detail;
    out.push(item(p.topic, detail, p.status ?? "required", p.basis));
    if (p.topic === "Hours and overtime") out.push(singaporeInjuryInsurance(a));
    if (p.topic === "Written key employment terms") out.push(singaporeSalaryPayment());
    if (p.topic === "Self-help group contributions") {
      out.push(singaporeTaxReporting());
      const ir21 = singaporeTaxClearance(a);
      if (ir21) out.push(ir21);
    }
  }
  return out;
}

// Step 7: salary payment (MOM "Paying salary" and "Salary deductions"), IRAS reporting (IR8A / AIS) and tax clearance (IR21).
// Wording checked against the MOM and IRAS pages on 2026-12-17. Guidance only; not reviewed by a lawyer.
function singaporeSalaryPayment(): Item {
  return item("Salary payment", "If the employee is covered by the Employment Act, pay salary at least once a month and within 7 days after the end of the salary period, and pay overtime within 14 days after the end of the salary period. Deduct from salary only for the reasons the Employment Act allows, such as the employee's share of CPF contributions (from the correct month's salary) or purposes the employee agrees to in writing. Deductions generally may not exceed 50% of the total salary payable in a salary period.", "required", "Employment Act 1968 (salary payment and deductions, as described by MOM)");
}

// Step 9: IR8A / AIS wording from IRAS's IR8A page (updated 10 Aug 2026), AIS join page (10 Aug 2026) and AIS submission page
// (14 Sep 2026). IRAS's AIS pages give different reference years, so the conditions are stated without a year.
export const SG_AIS_URL = "https://www.iras.gov.sg/taxes/individual-income-tax/employers/auto-inclusion-scheme-(ais)-for-employment-income/join-the-auto-inclusion-scheme-(ais)-for-employment-income";
function singaporeTaxReporting(): Item {
  return item("Employment income reporting to IRAS", `Each year, prepare Form IR8A for the employee (with Appendix 8A for benefits-in-kind, or Appendix 8B for share option gains, where applicable) by 1 March of the year after the year the income is earned. If your company is in the Auto-Inclusion Scheme (AIS), submit the information to IRAS electronically by 1 March; AIS employers do not give employees hardcopy forms, and late submission may lead to a fine of up to S$5,000. If your company is not in the AIS, give the employee the hardcopy Form IR8A (and any appendices) by 1 March; non-AIS employers need not submit the forms to IRAS. AIS is compulsory for employers with 5 or more employees, employers that received IRAS's "Notice to File Employment Income of Employees Electronically", and employers registered for AIS; once registered, participation is continuous even if the number of employees falls below 5. Employers with fewer than 5 employees may join voluntarily. Check the qualifying years in IRAS's AIS guidance: ${SG_AIS_URL}. If Form IR21 has been filed for the employee, IRAS does not need the same income reported again through Form IR8A or the AIS.`, "required", "Income Tax Act 1947, s. 68(2) (as described by IRAS)");
}

/** IR21 applies to non-Singapore Citizen employees; in this MVP that means a Singapore PR. It depends on later events, so it is a conditional reminder, not a hiring-time requirement. */
// Step 9: wording from IRAS's "Tax Clearance for Employees" page (updated 14 Aug 2026), including the PR Letter of Undertaking and overseas-posting exemptions.
// Step 13 (M2): deemed exercise and the Tracking Option, from IRAS's "How to complete the Form IR21" page (updated 28 Apr 2026).
export const SG_IR21_HOWTO_URL = "https://www.iras.gov.sg/taxes/individual-income-tax/employers/tax-clearance-for-foreign-spr-employees-(ir21)/filing-tax-clearance/how-to-complete-the-form-ir21";
function singaporeTaxClearance(a: Record<string, string>): Item | null {
  if (!sgPr(val(a, "sg_residency"))) return null;
  return item("Tax clearance (Form IR21)", `Not needed at hiring. Tax clearance may be needed later for a Singapore Permanent Resident employee: IRAS requires it for a non-Singapore Citizen employee who stops working for you in Singapore, goes on an overseas posting or plans to leave Singapore for more than three months, subject to its exemptions. For a PR who is not leaving Singapore permanently after leaving your employment, tax clearance is not required: obtain a Letter of Undertaking from the employee and keep it in your records (this concession does not cover an overseas posting). An overseas posting does not need tax clearance if the employee is away for no more than six months, returns to work for you in Singapore, and you continue to pay them during that time; IRAS also lists absences of three to six months for training, business purposes or an overseas posting as not requiring it. Where tax clearance is required, file Form IR21 at least one month before the employee stops working for you, starts the overseas posting or leaves Singapore, and withhold all monies due to them from the date you become aware of it. Share options and share awards: if the employee holds share options or share awards granted while employed in Singapore that are unexercised, unvested or still restricted when tax clearance is required because they leave Singapore permanently or are posted to work overseas, IRAS's "deemed exercise" rule may treat them as giving a taxable gain at that time, unless you apply to IRAS for, and qualify for, the Tracking Option, which reports the actual gains later (see IRAS's Form IR21 guidance: ${SG_IR21_HOWTO_URL}) [final tax wording to be confirmed by a tax adviser or Singapore lawyer]. Check IRAS's guidance when the situation arises. Tax clearance does not apply to Singapore Citizens.`, "check", "IRAS guidance on tax clearance for foreign and Singapore Permanent Resident employees (Form IR21)");
}

/** Singapore place of work, phrased from the answer; the address stays a placeholder. */
export function sgPlaceOfWork(answer: string | null | undefined): string {
  if (!answer) return "[place of work]";
  if (/^at our office/i.test(answer)) return "the Employer's office at [office address in Singapore]";
  if (/^remote/i.test(answer)) return "the Employee's home in Singapore [confirm the address and any days at the Employer's office]";
  if (/^hybrid/i.test(answer)) return "the Employer's office at [office address in Singapore] and the Employee's home, under a hybrid arrangement [state the office and home days]";
  return answer;
}
/** Step 14 (L2): the place of work for the offer letter, which is written by "we" to "you". The contract keeps its defined terms. */
export function sgOfferPlaceOfWork(answer: string | null | undefined): string {
  if (!answer) return "[place of work]";
  if (/^at our office/i.test(answer)) return "our office at [office address in Singapore]";
  if (/^remote/i.test(answer)) return "your home in Singapore [confirm the address and any days at our office]";
  if (/^hybrid/i.test(answer)) return "our office at [office address in Singapore] and your home, under a hybrid arrangement [state the office and home days]";
  return answer;
}

/** Step 14 (E2): a salary given in a currency other than SGD is flagged, never converted. null when it is in SGD or has no currency. */
export function sgNonSgdPay(a: Record<string, string>): string | null {
  const pay = val(a, "pay");
  const p = parsePay(pay);
  return pay && p?.currency && p.currency !== "SGD" ? pay : null;
}
export function sgNonSgdNote(a: Record<string, string>, where: "letter" | "contract" | "checklist"): string {
  const pay = sgNonSgdPay(a);
  if (!pay) return "";
  const what = `The salary you entered (${pay}) is not clearly stated in Singapore dollars (SGD)`;
  return where === "checklist"
    ? ` ${what}: confirm the salary currency and how CPF contributions apply to it. GLD has not converted it to SGD.`
    : ` [${what}. Confirm the salary currency, and how CPF contributions apply to it, before ${where === "letter" ? "issuing this letter" : "using this contract"}. GLD has not converted it to SGD.]`;
}

/** Step 14 (document safeguard): what is still to be completed in a Singapore draft. Signature blanks ("[ ]") are left for signing and not counted. */
export function sgDocumentReadiness(text: string): { ready: boolean; placeholders: string[]; legal_review_notes: string[] } {
  const placeholders = [...new Set(text.match(/\[[^\]\n]+\]/g) ?? [])].filter((p) => p !== "[ ]");
  const legal_review_notes = placeholders.filter((p) => /lawyer|legal review|counsel|tax adviser/i.test(p));
  return { ready: placeholders.length === 0, placeholders, legal_review_notes };
}
/** The notice put at the top of a Singapore draft that still has placeholders. It has no square brackets, so it doesn't count itself. */
export const SG_NOT_READY = "NOT READY TO ISSUE";
export const SG_NOT_READY_NOTE = "It is not ready to issue while any placeholder in square brackets or legal-review note remains.";
export function sgNotReadyNotice(text: string, doc: "employment contract" | "offer letter"): string {
  const r = sgDocumentReadiness(text);
  if (r.ready) return "";
  const n = r.placeholders.length, m = r.legal_review_notes.length;
  return `${SG_NOT_READY} – This ${doc} still contains ${n} placeholder${n === 1 ? "" : "s"} in square brackets${m ? `, including ${m} that need${m === 1 ? "s" : ""} review by a Singapore lawyer or tax adviser` : ""}. Do not send it or ask anyone to sign it until every placeholder has been completed or removed${m ? ", the legal-review points have been resolved," : ""} and a qualified Singapore lawyer has reviewed it. Delete this notice only then.`;
}

/** Singapore benefits clause: the answer given, plus the Key Employment Terms medical-benefits item as a placeholder. */
function sgBenefitsClause(benefits: string | null | undefined): string {
  // Step 13 (M5): optional medical insurance never replaces the statutory consultation fees and leave.
  const extra = "Any medical insurance is in addition to, and does not replace, the medical consultation fees and leave in the Holidays and leave clause.";
  const medical = `Medical benefits: [state any medical benefits, such as medical insurance, or state none]. ${extra}`;
  return benefits && !/statutory only|^(no|none)\b/i.test(benefits)
    ? `In addition to statutory benefits, the Employee receives: ${benefits} [give details, amounts and eligibility]. ${/medical/i.test(benefits) ? extra : medical}`
    : `The Employee receives the benefits required by law. ${medical} [Add any other company benefits.]`;
}

type SgProbation = { state: "yes" | "no" | "unknown"; sentence: string };

/** Step 14 (E1): the probation answer, read once for both the contract and the offer letter.
 *  No answer, or an unsure one, is "unknown": neither document assumes probation exists or doesn't. */
export function sgProbationAnswer(answer: string | null | undefined): { state: SgProbation["state"]; period: string } {
  if (!answer || /not sure|unsure|undecided|to be (confirmed|decided)|\btbc\b|don'?t know/i.test(answer)) return { state: "unknown", period: "[probation period]" };
  if (/^(no|none)\b/i.test(answer)) return { state: "no", period: "" };
  const m = answer.match(/(\d+(?:\.\d+)?)\s*(day|week|month|year)s?\b/i);
  return { state: "yes", period: m ? `${m[1]} ${m[2]!.toLowerCase()}${m[1] === "1" ? "" : "s"}` : "[probation period]" };
}
export const SG_PROBATION_CONFIRM = "[Confirm the probation arrangement: state the probation period, or state that there is no probation period. It must be the same in the employment contract and the offer letter.]";
/** The offer letter's probation sentence, from the same reading as the contract. */
export function sgOfferProbation(answer: string | null | undefined): string {
  const p = sgProbationAnswer(answer);
  return p.state === "unknown" ? SG_PROBATION_CONFIRM : p.state === "no" ? "There is no probation period." : `You will be on probation for ${p.period}, as set out in the employment contract.`;
}

/** The probation clause from the customer's answer: the duration they gave, none, or a placeholder. */
function singaporeProbation(base: string, answer: string | null | undefined): SgProbation {
  const p = sgProbationAnswer(answer);
  if (p.state === "unknown") return { state: "unknown", sentence: `${SG_PROBATION_CONFIRM} [If there is a probation period:] ${base.replace("[3 / 6] months", "[probation period]")}` };
  if (p.state === "no") return { state: "no", sentence: "There is no probation period." };
  return { state: "yes", sentence: base.replace("[3 / 6] months", p.period) };
}

/** Termination wording that follows the answers: no "After probation" without probation, and no invented early-termination notice for a fixed term. */
function singaporeTermination(base: string, state: SgProbation["state"], term: string): string {
  const after = state === "yes" ? "After probation, " : state === "unknown" ? "After any probation period, " : "";
  if (/fixed/i.test(term)) {
    return `${after}${after ? "b" : "B"}efore the fixed term ends, either party may end employment early only as this contract allows: [state whether early termination is allowed and, if so, the written notice (the same for both parties) or salary in lieu required; to be confirmed by a Singapore lawyer]. The Employer may dismiss for misconduct after due inquiry.`;
  }
  // Step 14 (E4): employment for a project ends when the work is completed (Employment Act 1968, s. 9(1), stated in the start clause).
  // GLD does not decide how it may be ended earlier, so that is a placeholder for a Singapore lawyer, not the permanent notice clause.
  if (/project/i.test(term)) {
    return `${after}${after ? "b" : "B"}efore the project is completed, either party may end employment early only as this contract allows: [state whether early termination before the project is completed is allowed and, if so, the written notice (the same for both parties) or salary in lieu required; to be confirmed by a Singapore lawyer]. The Employer may dismiss for misconduct after due inquiry.`;
  }
  return base.replace(/^After probation, either/, `${after}${after ? "either" : "Either"}`);
}

/** Step 11 (H1): whether Part IV applies on the answers given. "applies" still leaves the manager/executive point to confirm;
 *  "unknown" when the salary or the manual-work answer can't decide it. Employment Act 1968, s. 35 (read on SSO, 2026-12-17). */
export function sgPartIvStatus(a: Record<string, string>): "applies" | "not" | "unknown" {
  const basic = sgBasicMonthly(a);
  if (basic === null) return "unknown";
  if (basic > SG_WORKMAN_LIMIT) return "not";
  if (basic <= SG_NON_WORKMAN_LIMIT) return "applies";
  const m = manualAnswer(a);
  return m === "yes" ? "applies" : m === "no" ? "not" : "unknown";
}

/** Daily hours from a pattern such as "8 hours a day"; null when not given. */
export function sgDailyHours(h: string | null | undefined): number | null {
  const d = (h ?? "").match(/(\d+(?:\.\d+)?)\s*hours?\s*(?:a|per)\s*day/i);
  return d ? Number(d[1]) : null;
}
function sgDaysPerWeek(h: string | null | undefined): number | null {
  const t = h ?? "";
  return /\b(six|6) days\b|monday to saturday/i.test(t) ? 6 : /\b(seven|7) days\b|every day/i.test(t) ? 7
    : /\b(five|5) days\b|monday to friday/i.test(t) ? 5 : /\b(four|4) days\b/i.test(t) ? 4 : null;
}
/** Weekly hours from a pattern such as "8 hours a day, six days a week"; null when it can't be worked out. */
export function sgWeeklyHours(h: string | null | undefined): number | null {
  const d = sgDailyHours(h), days = sgDaysPerWeek(h);
  return d === null || days === null ? null : d * days;
}
/** Step 13 (M9): why an hours pattern goes beyond the Part IV normal-hours limits (Employment Act 1968, s. 38(1)(b) and
 *  provisos (d)-(e): 8 hours a day, or 9 in the cases allowed, and 44 hours a week); null when within them or unknown. */
export function sgHoursPatternOver(h: string | null | undefined): string | null {
  const weekly = sgWeeklyHours(h), daily = sgDailyHours(h);
  if (weekly !== null && weekly > 44) return `comes to ${weekly} hours a week, above the 44-hour weekly limit on normal hours`;
  if (daily !== null && daily > 9) return `is ${daily} hours a day, above the daily limit on normal hours (8 hours, or 9 where the Employment Act 1968 allows)`;
  return null;
}

const lowerFirst = (s: string) => s.replace(/^[A-Z](?=[a-z])/, (ch) => ch.toLowerCase());

/** Step 13 (M9): the Part IV limits, read on SSO (Employment Act 1968, version in force from 5 Dec 2025): s. 38(1) (normal
 *  hours, breaks and the 9-hour, 48-hour and 88-hour arrangements), s. 38(4)-(5) (overtime rate and 72-hour cap), s. 38(8)
 *  (12-hour daily maximum), s. 36 (rest day) and s. 37 (rest-day work and pay). */
const SG_PART_IV_LIMITS = "normal hours of work do not exceed 8 hours a day or 44 hours a week (the Employment Act 1968 allows up to 9 hours a day where the Employee works 5 days or fewer a week, or fewer than 8 hours on one or more days, and up to 48 hours in one week where the hours in every alternate week are less than 44, within 88 hours in any 2 weeks); the Employee does not work more than 6 consecutive hours without a period of leisure (or, for work that must be carried on continuously, 8 consecutive hours including at least 45 minutes in total for a meal); work beyond those normal-hours limits at the Employer's request is overtime, paid at not less than 1.5 times the hourly basic rate and limited to 72 hours a month; the Employee does not work more than 12 hours in any one day except in the circumstances the Employment Act 1968 allows; and the Employee has 1 rest day a week [state the rest day].";
const SG_REST_DAY_PAY = "the Employer will not compel the Employee to work on a rest day except as the Employment Act 1968 allows, and work on a rest day is paid as section 37 of the Employment Act 1968 requires, which depends on who asked for the work and how long it lasts compared with the Employee's normal daily hours: at the Employer's request, 1 day's pay at the basic rate for work of up to half the normal daily hours, 2 days' pay for work of more than half and up to the normal daily hours, and, for longer work, 2 days' pay plus not less than 1.5 times the hourly basic rate for each extra hour or part of an hour; at the Employee's own request, half a day's pay, 1 day's pay, and 1 day's pay plus not less than 1.5 times the hourly basic rate for each extra hour or part of an hour, respectively.";

/** Step 11 (H1), Step 13 (M9): Singapore employee working-hours clause. Unchanged where Part IV does not apply; where it applies,
 *  the Part IV limits and rest-day pay are stated; conditional when it is not known whether Part IV applies. */
function sgHoursClause(base: string, a: Record<string, string>): string {
  const hours = val(a, "hours");
  const agreed = hours ? `Normal working hours are as agreed: ${lowerFirst(hours)} [state the daily start and end times, working days and rest day].` : "Normal working hours are [hours and days].";
  const status = sgPartIvStatus(a);
  if (status === "not") return base.replace("Normal working hours are [hours and days].", agreed);
  const over = sgHoursPatternOver(hours);
  const opening = over
    ? `Normal working hours are [state the daily start and end times, working days and rest day, totalling no more than 44 hours a week and within the daily limits below]. [The pattern given, ${lowerFirst(hours!)}, ${over} under Part IV of the Employment Act 1968${status === "unknown" ? " if Part IV applies" : ""}: set normal hours within the limits, and treat any time worked beyond the normal-hours limits as overtime.]`
    : agreed;
  if (status === "applies") return `${opening} Part IV of the Employment Act 1968 applies to the Employee [confirm that the role is not a managerial or executive position, which MOM's guidance treats as outside Part IV]: ${SG_PART_IV_LIMITS} In addition, ${SG_REST_DAY_PAY} [Overtime: state the overtime rate of pay and, if different from the salary period, the overtime payment period.]`;
  return `${opening} Where Part IV of the Employment Act 1968 applies, ${SG_PART_IV_LIMITS} Where Part IV applies, ${SG_REST_DAY_PAY} [Confirm whether Part IV applies to the Employee: it depends on the basic monthly salary and on whether the Employee is a workman under the Employment Act 1968 (for example, where manual work takes up half or more of the working time in a salary period); for a role with mixed duties, a driver, or a role that supervises manual workers, have a Singapore lawyer confirm.] [Overtime: state the overtime rate of pay and, if different from the salary period, the overtime payment period. MOM's guidance allows these to be left out of the Key Employment Terms only for a professional, manager or executive (PME) to whom overtime pay does not apply.]`;
}

/** Step 11 (H1), Step 13 (M9): checklist note when the hours given exceed the normal-hours limits and Part IV applies or may apply. */
function sgHoursOverLimit(a: Record<string, string>): string {
  const h = val(a, "hours");
  if (!sgHoursPatternOver(h) || sgPartIvStatus(a) === "not") return "";
  const weekly = sgWeeklyHours(h);
  const what = weekly !== null && weekly > 44 ? `come to ${weekly} hours a week` : `are ${sgDailyHours(h)} hours a day`;
  return ` The hours you gave (${lowerFirst(h!)}) ${what}: where Part IV applies, normal hours may not exceed 44 a week, or 8 a day (9 where the Employment Act allows), so time worked beyond the normal-hours limits is overtime. The sample contract and offer letter leave normal hours as a placeholder: correct the hours before using either document.`;
}

/** Step 13 (M9): the offer letter's working-hours line for a Singapore employee, consistent with the contract's hours clause.
 *  A pattern beyond the Part IV normal-hours limits is never repeated where Part IV applies or may apply. */
export function sgOfferHours(a: Record<string, string>): string {
  const hours = val(a, "hours");
  const status = sgPartIvStatus(a);
  const given = hours ? `${hours}.` : "[normal working hours and rest days].";
  if (status === "not") return given;
  if (sgHoursPatternOver(hours)) return `[State the normal working hours and rest day, within the limits in the employment contract: no more than 44 hours a week, and 8 hours a day (or 9 where the Employment Act 1968 allows). The working pattern you entered is above these limits${status === "unknown" ? " if Part IV of the Employment Act 1968 applies" : " under Part IV of the Employment Act 1968"}: correct it before sending this letter.] Any work beyond normal hours is overtime, as set out in the employment contract.`;
  return status === "applies"
    ? `${given} Part IV of the Employment Act 1968 applies: work beyond normal hours is overtime, paid at not less than 1.5 times the hourly basic rate, and you have 1 rest day a week, as set out in the employment contract.`
    : `${given} [If Part IV of the Employment Act 1968 applies, normal hours, overtime and rest days follow the limits in the employment contract.]`;
}

/** What the salary entered (and the manual-work answer) mean for Part IV. Thresholds only; no legal status is decided. */
function singaporePartIv(a: Record<string, string>): string {
  return singaporePartIvText(a) + sgHoursOverLimit(a);
}
function singaporePartIvText(a: Record<string, string>): string {
  const basic = sgBasicMonthly(a);
  if (basic === null) return ` ${sgSalaryUnconfirmed(a)}: verify the employee's basic monthly salary and check it against these thresholds.`;
  const s = `The basic monthly salary you entered (${sgd(basic)})`;
  if (basic <= SG_NON_WORKMAN_LIMIT) return ` ${s} is within both thresholds, so Part IV applies unless the role is a manager or executive role outside it.`;
  if (basic > SG_WORKMAN_LIMIT) return ` ${s} is above both thresholds, so Part IV does not apply; set the hours and any overtime terms in the contract.`;
  const m = manualAnswer(a);
  return m === "yes" ? ` ${s} is within the S$4,500 threshold for a workman: as you said manual work takes up half or more of the working time (or the role is otherwise a workman's), Part IV applies unless the role is a manager or executive role outside it. For a role with mixed duties, have a Singapore lawyer confirm.`
    : m === "no" ? ` ${s} is above the S$2,600 threshold for an employee who is not a workman: as you said manual work will not take up half or more of the working time, Part IV does not apply on that answer; set the hours and any overtime terms in the contract. The employee may still be a workman if they operate or maintain a vehicle carrying passengers for hire or for commercial purposes, do manual work while supervising workmen, are in a role listed in the First Schedule to the Employment Act, or if manual work reaches half of their working time in any salary period: in those cases, have a Singapore lawyer confirm.`
    : ` ${s} is above S$2,600 but within S$4,500, so Part IV applies only if the employee is a workman under the Employment Act (for example, where manual work takes up half or more of the working time in a salary period). Needs Singapore legal review: GLD has not decided whether Part IV applies, so have a Singapore lawyer confirm whether the employee is a workman before relying on the sample contract's hours clause.`;
}

/** Work injury compensation insurance (MOM): compulsory for manual work at any salary, and for non-manual work at S$2,600 basic or less. */
function singaporeInjuryInsurance(a: Record<string, string>): Item {
  const topic = "Work injury compensation insurance";
  const basis = "Work Injury Compensation Act 2019 (as described by MOM; the meaning of manual work for roles with mixed duties is pending lawyer review)";
  const rule = "MOM requires work injury compensation insurance for all employees doing manual work, whatever their salary, and for employees doing non-manual work who earn S$2,600 or less a month (excluding overtime, bonus, annual wage supplement, productivity incentive payments and allowances).";
  const basic = sgBasicMonthly(a);
  const m = manualAnswer(a);
  if (m === "yes") return item(topic, `${rule} As you said manual work takes up half or more of the working time, buy this insurance for the employee.`, "required", basis);
  if (basic !== null && basic <= SG_NON_WORKMAN_LIMIT) return item(topic, `${rule} With the basic monthly salary you entered (${sgd(basic)}), the insurance is compulsory whether or not the job is manual work, so buy it for the employee.`, "required", basis);
  if (m === "no" && basic !== null) return item(topic, `${rule} As you said manual work will not take up half or more of the working time and the basic monthly salary you entered (${sgd(basic)}) is above S$2,600, this requirement may not cover the employee; if the role involves any manual work, check with a Singapore lawyer how the Work Injury Compensation Act treats it. Check this again if the duties change.`, "check", basis);
  if (m === "no") return item(topic, `${rule} As you said manual work will not take up half or more of the working time, the insurance is compulsory only if the basic monthly salary is S$2,600 or less. ${sgSalaryUnconfirmed(a)}: verify the employee's basic monthly salary.`, "check", basis);
  if (basic === null) return item(topic, `${rule} ${sgSalaryUnconfirmed(a)}: verify the employee's basic monthly salary, and check whether the job involves manual work, to see whether the insurance is compulsory for this employee.`, "check", basis);
  return item(topic, `${rule} Check whether the job involves manual work (for a role with mixed duties, have a Singapore lawyer confirm) to see whether the insurance is compulsory for this employee.`, "check", basis);
}

const sgPct = (e: number, w: number) => `${e}% from you and ${w}% from the employee (${e + w}% in total)`;
/** Graduated rates for every age band, for year 1 or 2 of PR status. */
function sgGradAll(n: 1 | 2): string {
  const g = (b: string) => SG_PR_GRADUATED[b]![n === 1 ? "y1" : "y2"];
  const [a1, b1] = g("55 or below"), [a2, b2] = g("Above 55 to 60"), [a3, b3] = g("Above 60 to 65"), [a4, b4] = g("Above 65 to 70");
  return `age 55 and below, ${a1}% from you and ${b1}% from the employee; above 55 to 60, ${a2}% and ${b2}%; above 60 to 65, ${a3}% and ${b3}%; above 65, ${a4}% and ${b4}%`;
}
const SG_PR_JOINT = "You and the employee may jointly apply to CPF Board to contribute at higher rates in the first two years of PR status (full rates for you, and graduated or full rates for the employee).";
const SG_PR_RULE = "Year 2 of PR status starts on the first day of the month after the first anniversary of becoming a PR, and year 3 on the first day of the month after the second anniversary.";
const sgEnd = (s: string) => `${s.trimEnd()} `;

/** CPF wording: the rates for the age band given (or for all bands), with CPF Board's graduated rates first for a PR in the
 *  first two years of PR status (Step 13, M3), an Ordinary Wage ceiling reminder, and no amounts. */
/** GLD holds CPF Board's rate tables for 2026 and 2027 only (src/gld/knowledge/sg/cpf_rate_tables.json). */
export const SG_CPF_TABLES_END = Date.UTC(2028, 0, 1);
export const SG_CPF_TABLES_EXPIRED = "GLD holds CPF Board's rate tables for 2026 and 2027 only, so no CPF rates are shown for a later date. Check the current rates on cpf.gov.sg before running payroll. ";

export function singaporeCpf(base: string, a: Record<string, string>, on: Date = new Date()): string {
  const all = /CPF Board's rates from 1 January 2026, for monthly wages above S\$750: .*?\. Rates for employees above 55 to 65 rise again from 1 January 2027 \([^)]*\)\. /;
  // Past the last rate table GLD holds, old rates are never presented as current.
  if (on.getTime() >= SG_CPF_TABLES_END) return sgEnd(base.replace(all, "")) + SG_CPF_TABLES_EXPIRED;
  const allText = base.match(all)?.[0] ?? "";
  const band = SG_CPF_BANDS.find((b) => b.band === val(a, "sg_age_band"));
  const bandName = band ? band.band.charAt(0).toLowerCase() + band.band.slice(1) : "";
  const next = band?.next ? `When the employee reaches their ${band.next} birthday, the next age band's rates apply from the first day of the month after that birthday. ` : "";
  let fullOne = "";
  if (band) {
    const [e26, w26] = band.y2026, [e27, w27] = band.y2027;
    const same = e26 === e27 && w26 === w27;
    fullOne = `For the CPF age band you selected (${bandName}), CPF Board's rate from 1 January 2026, for monthly wages above S$750, is ${e26}% from you and ${w26}% from the employee (${e26 + w26}% in total)`
      + (same ? "; CPF Board's 2027 rate table keeps the same rate. " : `. From 1 January 2027 it rises to ${e27}% from you and ${w27}% from the employee (${e27 + w27}% in total). `);
  }
  let rates: string;
  if (!sgPr(val(a, "sg_residency"))) rates = band ? fullOne + next : allText;
  else {
    const since = val(a, "pr_start_month");
    const pr = sgPrYear(since, on);
    const parsedSince = sgParseMonth(since);
    const grad = band ? SG_PR_GRADUATED[band.band] : undefined;
    if (pr && pr.year === 3) {
      rates = `They became a PR ${sgPrSince(since, parsedSince)}, so they have been in the third year of PR status since ${sgFirstOf(pr.year3From)} and the full rates apply. ${band ? fullOne + next : allText}`;
    } else if (pr) {
      const n = pr.year as 1 | 2;
      const head = `They became a PR ${sgPrSince(since, parsedSince)}, so on ${sgDate(on)} they are in year ${n} of PR status (${n === 1 ? `year 2 starts on ${sgFirstOf(pr.year2From)}` : `since ${sgFirstOf(pr.year2From)}`}; year 3 starts on ${sgFirstOf(pr.year3From)}), and CPF Board's lower graduated rates apply until year 3. CPF Board's 2026 and 2027 rate tables use the same graduated rates. `;
      if (band && grad) {
        const [e, w] = n === 1 ? grad.y1 : grad.y2;
        const [f1, f2] = pr.year3From.y >= 2027 ? band.y2027 : band.y2026;
        rates = `${head}For the CPF age band you selected (${bandName}), for monthly wages above S$750, the year ${n} rate is ${sgPct(e, w)}.`
          + (n === 1 ? ` From ${sgFirstOf(pr.year2From)} (year 2) it is ${sgPct(grad.y2[0], grad.y2[1])}.` : "")
          + ` From ${sgFirstOf(pr.year3From)} (year 3) the full rate applies: ${sgPct(f1, f2)}. ${next}`;
      } else {
        rates = `${head}For monthly wages above S$750, the year ${n} rates are: ${sgGradAll(n)}.`
          + (n === 1 ? ` From ${sgFirstOf(pr.year2From)} (year 2): ${sgGradAll(2)}.` : "")
          + ` From ${sgFirstOf(pr.year3From)} (year 3) the full rates apply. ${allText}`;
      }
      rates = `${sgEnd(rates)}${SG_PR_JOINT} `;
    } else {
      const parsed = parsedSince;
      const head = `${!since ? "You did not give the month they became a PR" : parsed ? `The ${parsed.d !== undefined ? "date" : "month"} they became a PR (${since}) is after ${sgDate(on)}` : (sgAmbiguousDate(since) ? `The date they became a PR ("${since}") could be read as day/month or month/day` : `The month they became a PR ("${since}") could not be read`)}, so GLD has not worked out which year of PR status, or which rate, applies. `;
      rates = head + (band && grad
        ? `For the CPF age band you selected (${bandName}), for monthly wages above S$750: in year 1 of PR status, ${sgPct(grad.y1[0], grad.y1[1])}; in year 2, ${sgPct(grad.y2[0], grad.y2[1])}; from year 3, the full rate. ${fullOne.replace(`For the CPF age band you selected (${bandName}), CPF Board's rate`, "CPF Board's full rate for that band")}${next}`
        : `For monthly wages above S$750, year 1 of PR status: ${sgGradAll(1)}; year 2: ${sgGradAll(2)}; from year 3, the full rates. ${allText}`);
      rates = `${sgEnd(rates)}${SG_PR_RULE} Confirm the date they became a PR. ${SG_PR_JOINT} `;
    }
  }
  let detail = allText ? base.replace(all, sgEnd(rates)) : base;
  const basic = sgBasicMonthly(a);
  if (basic !== null && basic > SG_OW_CEILING) detail += ` The basic monthly salary you entered (${sgd(basic)}) is above the S$8,000 Ordinary Wage ceiling, so CPF on Ordinary Wages is payable only up to S$8,000 a month.`;
  return detail + sgNonSgdNote(a, "checklist");
}

/** The questions still open, in the order they should be asked. */
export function hiringQuestions(country: string | null, a: Record<string, string>): FollowUpQuestion[] {
  return country === "Singapore" ? singaporeQuestions(a) : otherHiringQuestions(country, a);
}

/** The hiring questions for every country except Singapore (unchanged), also used for Singapore's employee questions. */
function otherHiringQuestions(country: string | null, a: Record<string, string>): FollowUpQuestion[] {
  const ph = country === "Philippines";
  const law = countryLaw(country);
  const where = country ? inCountry(country) : "the country";
  const qs: FollowUpQuestion[] = [];
  const q = (id: string, required: boolean, question: string, why: string, options?: string[]) => {
    if (!answered(a, id)) qs.push({ id, field: "fact", required, question, why, ...(options ? { options } : {}) });
  };

  q("worker_type", true, "Will this person be your employee, or an independent contractor (freelancer)?",
    ph ? "Employees get the Labor Code protections and statutory benefits; genuine contractors don't. Courts look at the real relationship, not the label." : "Employees and contractors have different rights, taxes and contracts. Courts look at the real relationship, not the label.",
    ["Employee", "Independent contractor / freelancer", "Not sure"]);
  q("engaging_entity", true, "Which company will engage them?",
    ph ? "A company with no Philippine entity usually can't run local payroll or register as an employer itself, so the structure decides who carries the obligations." : `The engaging entity decides whose payroll, tax and registration duties apply in ${where}.`,
    [country ? `Our company registered in ${where}` : "Our local company", "Our company abroad (no local entity)", "Through a contractor management platform or agency", "Through an Employer of Record (EOR)"]);
  q("purpose", true, "Is this person for your own business, or are you arranging the engagement for a client?",
    "If you're engaging someone for a client, the contracts run differently: you may be the contracting party, offering a contractor management service, and the client relationship needs its own terms.",
    ["For our own business", "For a client of ours", "Not sure yet"]);
  q("role", true, "What is the job title, and what will they mainly do?",
    "The duties shape the contract and, for contractors, show whether the work is genuinely independent.");
  q("work_location", true, "Where will they work?",
    ph ? "Minimum wages in the Philippines are set region by region by the Regional Wage Boards, so the work location decides the wage floor." : law ? `${law.wageNote} Some employment rules also depend on where the work is done.` : "Minimum pay and some employment rules depend on where the work is done.",
    law ? law.places : ["At our office", "Remote, from home", "Hybrid"]);
  q("pay", true, `How much will you pay, in which currency, and how often? For example: ${law ? law.payExample : "USD 2,500 per month"}.`,
    law ? `For an employee, pay must meet the minimum wage${law.minWage ? ` (for example ${law.minWage.currency} ${law.minWage.headline.amount.toLocaleString("en-US")} ${law.minWage.per === "hour" ? "an hour" : `a ${law.minWage.per}`} in ${law.minWage.headline.label})` : ""}, and the amount and frequency go into the contract.` : "The amount, currency and frequency go into the contract and are checked against minimum pay rules.");

  const kind = workerKind(a);
  if (!answered(a, "worker_type")) return qs;

  if (kind !== "employee") {
    q("control", true, "Who will decide how, when and where the work is done?",
      ph ? "Philippine courts apply the four-fold test, and control of the means and methods matters most. If you control the work, the person is likely an employee in law, whatever the contract says." : "Control of how the work is done is the main test for employment status in most countries.",
      ["They decide; we only agree the deliverables", "We set hours and supervise the work", "A mix of both"]);
    q("exclusivity", true, "Will they also work for other clients?", "Working only for you on an open-ended basis points towards employment.",
      ["Yes, other clients too", "No, only for us", "Not sure"]);
    q("engagement_term", true, "Is it a defined project, or an ongoing engagement?", "Open-ended engagements look more like employment and need clear end and renewal terms.",
      ["A defined project with an end date", "Ongoing, no fixed end"]);
  }
  const c = classify(a);
  // Declared contractors stay contractors here; a misclassification risk is flagged in the checklist.
  const asEmployee = kind === "employee" || (kind === "unsure" && c?.kind === "employee");
  if (kind !== "employee" && !c) return qs;

  if (asEmployee) {
    if (law) q("work_permit", true, `Can the person already work legally in ${where}, or will they need a work visa or permit?`, `${law.workPermit} They can't start until it is granted, and the employer usually has to sponsor it.`,
      ["Citizen or permanent resident", "Needs a work visa or permit", "Already holds a valid work permit"]);
    q("contract_term", true, "Is the role regular (permanent), fixed-term or project-based?",
      ph ? "Under the Labor Code most roles become regular. Fixed-term and project employment are valid only in limited cases, and the project or term must be stated at hiring." : "The type of employment decides notice and termination terms.",
      ["Regular (permanent)", "Fixed-term", "Project-based"]);
    q("probation", false, "Will there be a probationary period?",
      ph ? "Philippine law allows up to six months. The standards for becoming regular must be explained at hiring, otherwise the employee is treated as regular from day one." : "Probation terms must be in the contract to be relied on.",
      ph ? ["6 months", "3 months", "No probation"] : ["3 months", "6 months", "No probation"]);
    q("hours", true, "What will the normal working hours and rest days be?",
      ph ? "Normal hours are 8 a day, with overtime pay above that, a weekly rest day and a night-shift differential for work between 10pm and 6am." : "Working time and rest rules apply to employees and belong in the contract.",
      ["8 hours a day, Monday to Friday", "8 hours a day, six days a week", "Shift work, including nights", "Flexible hours"]);
    if (ph) {
      // Ask only when the pay can't be checked against the wage order automatically.
      const checked = checkMinimumWage(country, val(a, "pay"), val(a, "work_location"))?.verdict;
      if (checked !== "below" && checked !== "ok") q("min_wage", true, "Is the pay at or above the current minimum wage for that region?",
        "Wage orders are updated regularly. Paying below the regional minimum is a labor standards violation, with back pay and penalties.",
        ["Yes", "Not sure"]);
      q("statutory_registration", true, "Will you register the employee with SSS, PhilHealth and Pag-IBIG and remit the monthly contributions?",
        "Registration and monthly remittance are mandatory for employers, and the employer's share can't be passed on to the employee.",
        ["Yes, we're registered as an employer", "We need help setting this up", "Our Employer of Record will"]);
    }
    q("benefits", false, ph ? "Will you give benefits beyond the statutory ones (13th month pay and service incentive leave are mandatory anyway)?" : "Will you give benefits beyond the statutory ones?",
      "Extra benefits become contractual once promised, so they should be written down precisely.",
      country === "Singapore" ? SG_BENEFIT_OPTIONS : ["Statutory only", "HMO / health cover", "Extra paid leave", "Allowances (rice, transport, internet)"]);
  } else {
    if (ph) q("bir_registered", false, "Is the contractor registered with the BIR, so they can issue official receipts or invoices?",
      "Fees paid to unregistered payees cause tax problems, and a business that is a Philippine withholding agent must withhold tax on professional fees.",
      ["Yes", "No", "Not sure"]);
    q("equipment", false, "Who provides the laptop, tools and software?", "A contractor using their own tools supports independent status.", ["The contractor", "We do"]);
  }
  q("personal_data", false, "Will they handle personal data of your customers or staff?",
    ph ? "The Data Privacy Act of 2012 requires confidentiality and security terms for anyone processing personal data for you." : "Anyone handling personal data for you needs confidentiality and data-protection terms.",
    ["Yes", "No"]);
  q("ip", false, "Will they create work for you, such as code, designs or content?",
    ph ? "Under the Intellectual Property Code, copyright in commissioned work stays with the creator unless the contract assigns it, so the contract must say so." : "Without a written assignment, rights in what they create may not pass to you.",
    ["Yes", "No"]);
  return qs;
}

// ---------------------------------------------------------------- compliance checklist

type Item = ComplianceItem;
const item = (topic: string, detail: string, status: Item["status"], basis: string | null = null): Item => ({ topic, detail, status, basis });
const yes = (v: string | null) => !!v && /^yes\b/i.test(v);
const abroad = (v: string | null) => !!v && /abroad|no local|no philippine|foreign/i.test(v);
const viaEor = (v: string | null) => !!v && /employer of record|\beor\b/i.test(v);
const viaPlatform = (v: string | null) => !!v && /platform|agency|contractor management/i.test(v);

/** The engagement as the analysis treats it: declared kind, corrected by the classification tests when unsure. */
export function engagementKind(a: Record<string, string>): "employee" | "contractor" {
  const k = workerKind(a);
  if (k !== "unsure") return k;
  return classify(a)?.kind ?? "employee";
}

/** The pay the customer entered, against the minimum wage for the place of work. */
export function wageCheck(country: string | null, a: Record<string, string>): WageCheck | null {
  return checkMinimumWage(country, val(a, "pay"), val(a, "work_location"));
}

/** Weaker signs of employment that don't decide status alone but add to the risk. */
function softSigns(a: Record<string, string>): string[] {
  const out: string[] = [];
  if (/^we do/i.test(val(a, "equipment") ?? "")) out.push("you provide the equipment");
  const per = parsePay(val(a, "pay"))?.per;
  if (per === "day" || per === "hour" || per === "week") out.push(`they are paid by the ${per}, for time rather than for deliverables`);
  return out;
}

export function hiringChecklist(country: string | null, a: Record<string, string>): ComplianceItem[] {
  const ph = country === "Philippines";
  const law = countryLaw(country);
  const wage = wageCheck(country, a);
  const soft = softSigns(a);
  const kind = engagementKind(a);
  const declared = workerKind(a);
  const cls = classify(a);
  const entity = val(a, "engaging_entity");
  const loc = val(a, "work_location") ?? "the work location";
  const where = country ? inCountry(country) : "the country";
  const out: Item[] = [];

  // Classification first: it decides which rules apply at all.
  const clsBasis = law?.classificationBasis ?? null;
  const softText = soft.length ? ` Also, ${soft.join(" and ")}, which point the same way.` : "";
  if (kind === "contractor" && cls && cls.reasons.length) {
    out.push(item("Worker classification", `Treated as a contractor, but ${cls.reasons.join(" ").replace(/\.$/, "").replace(/^./, (ch) => ch.toLowerCase())}.${softText} A court could find an employment relationship, with back pay of statutory benefits and contributions. Reduce your control over how the work is done, or engage them as an employee.`, "risk", clsBasis));
  } else if (kind === "contractor") {
    out.push(item("Worker classification", `Keep the relationship independent in practice: agree deliverables, not hours; let them choose how and where they work, use their own tools and work for others. The contract's label alone doesn't decide status.${soft.length ? ` From your answers, ${soft.join(" and ")}: these are signs of employment, so consider changing them.` : ""}`, soft.length >= 2 ? "risk" : "check", clsBasis));
  } else if (declared === "unsure") {
    out.push(item("Worker classification", `From your answers this looks like employment${cls?.reasons.length ? `: ${cls.reasons.join(" ")}` : "."} The sample contract is an employment contract.`, "check", clsBasis));
  }

  // Pay against the minimum wage: binding for employees, a warning sign for contractors.
  if (wage && kind === "employee" && !ph) out.push(item(country === "Singapore" ? "Progressive Wage Model and Local Qualifying Salary" : "Minimum wage", wage.detail, wage.verdict === "below" ? "risk" : wage.verdict === "ok" ? "ok" : "check", wage.basis));
  // Singapore without a salary: keep the Progressive Wage Model and Local Qualifying Salary reminder, with no result.
  if (!wage && kind === "employee" && country === "Singapore" && law) out.push(item("Progressive Wage Model and Local Qualifying Salary", `${law.wageNote} No salary was given, so it has not been compared with the Local Qualifying Salary: check it once the salary is agreed.`, "check", law.wageBasis));
  if (wage && kind === "contractor" && (wage.verdict === "below" || wage.verdict === "maybe")) {
    out.push(item("Pay compared with the minimum wage", `${wage.detail.split(/(?<=\.) /)[0]} The minimum wage doesn't bind a genuine independent contractor, but pay below it, especially by the day or hour, makes the arrangement look like disguised employment. If it were treated as employment, you would owe the difference in wages and the statutory benefits.`, cls?.reasons.length || soft.length ? "risk" : "check", wage.basis));
  }
  if (law && kind === "employee" && /needs a work/i.test(val(a, "work_permit") ?? "")) out.push(item("Work permit", `${law.workPermit} They can't start work until it is granted; allow time and check the salary and qualification criteria first.`, "required"));

  if (ph && kind === "employee") {
    if (abroad(entity)) out.push(item("Engaging entity", "A company with no Philippine entity generally can't register as an employer with SSS, PhilHealth and Pag-IBIG or withhold Philippine tax itself, and a local workforce may create a tax presence. Most businesses use a local subsidiary or an Employer of Record. Ask counsel which structure fits.", "risk"));
    else if (viaEor(entity)) out.push(item("Engaging entity", "With an Employer of Record, the EOR is the legal employer: the employment contract is between the EOR and the employee, and your service agreement with the EOR should cover who bears each cost and liability.", "check"));
    out.push(wage && wage.verdict !== "unknown"
      ? item("Minimum wage", wage.detail, wage.verdict === "below" ? "risk" : wage.verdict === "ok" ? "ok" : "check", `Republic Act No. 6727 (Wage Rationalization Act); ${wage.basis}`)
      : item("Minimum wage", `The salary must be at least the minimum wage in the current wage order for ${loc} (set by the Regional Tripartite Wages and Productivity Board)${wage?.floor ? `; in Metro Manila it is ${wage.floor}` : ""}. Wage orders change; check the latest one before signing.`, /^yes/i.test(val(a, "min_wage") ?? "") ? "check" : "risk", "Republic Act No. 6727 (Wage Rationalization Act)"));
    out.push(item("13th month pay", "Pay at least one-twelfth of the basic salary earned in the calendar year, no later than 24 December.", "required", "Presidential Decree No. 851"));
    const reg = val(a, "statutory_registration");
    out.push(item("SSS, PhilHealth and Pag-IBIG", "Register the employee, deduct the employee share and remit it with the employer share every month.", reg && /^yes|employer of record|eor/i.test(reg) ? "required" : "check", "RA 11199 (SSS), RA 11223 (PhilHealth), RA 9679 (Pag-IBIG)"));
    out.push(item("Withholding tax on compensation", "Withhold income tax from the salary and file the returns with the BIR.", "required", "National Internal Revenue Code"));
    const nights = /night|shift/i.test(val(a, "hours") ?? "");
    out.push(item("Hours, overtime and rest days", `Normal hours are up to 8 a day. Overtime is paid at least 25% above the hourly rate, with a rest day of at least 24 consecutive hours after six working days.${nights ? " Night work between 10pm and 6am earns a night-shift differential of at least 10%." : ""}`, "required", `Labor Code, Arts. 83, 87, 91${nights ? ", 86" : ""}`));
    out.push(item("Holidays and leave", "Regular holidays are paid. After one year, the employee gets 5 days' service incentive leave a year. Statutory leaves also apply, including maternity (105 days), paternity (7 days) and solo parent leave.", "required", "Labor Code, Arts. 94–95; RA 11210; RA 8187; RA 8972 as amended"));
    const prob = val(a, "probation");
    if (prob && !/^no\b/i.test(prob)) {
      const months = Number(prob.match(/(\d+)/)?.[1] ?? 0);
      out.push(item("Probation", `${months > 6 ? "Probation can't exceed six months. " : ""}Explain the standards for becoming a regular employee in writing at hiring (the sample contract has an annex for them); otherwise the employee is treated as regular from day one.`, months > 6 ? "risk" : "required", "Labor Code, Art. 296"));
    }
    const term = val(a, "contract_term") ?? "";
    if (/fixed|project/i.test(term)) out.push(item("Fixed-term or project employment", "These are valid only when the term or the specific project is genuinely agreed and stated at hiring. Repeated renewals for work that is necessary and desirable to the business can make the employee regular.", "check", "Labor Code, Art. 295"));
    out.push(item("Ending employment", "The employer may dismiss only for a just cause (with two written notices and a chance to be heard) or an authorised cause (30 days' written notice to the employee and to DOLE, with separation pay where due). The employee resigns with 30 days' notice.", "required", "Labor Code, Arts. 297–300"));
    out.push(item("Final pay and certificate", "Release final pay within 30 days of separation and a certificate of employment within 3 days of a request.", "required", "DOLE Labor Advisory No. 06, Series of 2020"));
  }

  if (ph && kind === "contractor") {
    if (abroad(entity)) out.push(item("Engaging entity", "You can usually engage a genuine independent contractor directly from your company abroad, without a Philippine entity. Check how the fees are treated for tax in your company's own country, and keep the engagement genuinely independent.", "ok"));
    else if (viaPlatform(entity)) out.push(item("Engaging entity", "With a contractor management platform or agency, check who the contractor's contract is with, who carries the misclassification risk, and that the arrangement isn't labour-only contracting, which Philippine rules prohibit.", "check", "DOLE Department Order No. 174, Series of 2017"));
  }
  if (ph && kind === "contractor") {
    const bir = val(a, "bir_registered") ?? val(a, "tax_registration");
    out.push(item("Contractor's tax registration", "Ask for the contractor's TIN and BIR registration. They should issue official receipts or invoices for every payment.", yes(bir) ? "ok" : bir && /^no\b/i.test(bir) ? "risk" : "check", "National Internal Revenue Code"));
    out.push(item("Withholding on fees", abroad(entity) ? "A company with no Philippine presence is usually not a Philippine withholding agent, but confirm this with a tax adviser before the first payment." : "If your company is a Philippine withholding agent, withhold creditable (expanded) withholding tax on the professional fees and file the returns.", "check", "National Internal Revenue Code"));
    out.push(item("Social contributions", "A genuine contractor pays their own SSS, PhilHealth and Pag-IBIG contributions as a self-employed member; you don't remit them.", "ok"));
    // Already covered when the pay was checked against the wage order.
    if (!out.some((c) => c.topic === "Pay compared with the minimum wage")) out.push(item("Minimum wage and Labor Code benefits", "These don't apply to a genuine independent contractor. They would apply in full if the relationship were found to be employment.", cls?.reasons.length ? "risk" : "ok"));
  }

  if (!ph && law) {
    if (kind === "employee") {
      if (abroad(entity)) out.push(item("Engaging entity", law.employeeAbroad, "risk"));
      else if (viaEor(entity)) out.push(item("Engaging entity", "With an Employer of Record, the EOR is the legal employer: the employment contract is between the EOR and the employee, and your service agreement with the EOR should cover who bears each cost and liability.", "check"));
      out.push(...(country === "Singapore" ? singaporeEmployeeItems(law, a) : law.employee.map((p) => item(p.topic, p.detail, p.status ?? "required", p.basis))));
    } else {
      if (abroad(entity)) out.push(item("Engaging entity", `You can usually engage a genuine independent contractor in ${where} directly from your company abroad, without a local entity. Check how the fees are treated for tax in your company's own country, and keep the engagement genuinely independent.`, "ok"));
      else if (viaPlatform(entity)) out.push(item("Engaging entity", "With a contractor management platform or agency, check who the contractor's contract is with and who carries the misclassification risk.", "check"));
      out.push(...law.contractor.map((p) => item(p.topic, p.detail, p.status ?? "check", p.basis)));
    }
  }

  if (!ph && !law) {
    out.push(item(kind === "employee" ? "Minimum pay and working time" : "Contractor status in practice", kind === "employee" ? `Check the statutory minimum wage, working-time, overtime and leave rules in ${where} for ${loc}.` : "Agree deliverables rather than hours, and let the contractor control how the work is done.", "check"));
    out.push(item(kind === "employee" ? "Payroll tax and social security" : "Tax and invoicing", kind === "employee" ? `Register as an employer in ${where} (or use a local entity or Employer of Record) and withhold tax and social security contributions.` : "The contractor invoices you and handles their own tax and social contributions; confirm any withholding duty on your side.", kind === "employee" && abroad(entity) ? "risk" : "check"));
    if (kind === "employee") out.push(item("Written terms and ending employment", `Give written terms of employment and follow ${where}'s notice and termination rules.`, "required"));
  }

  // Singapore MVP: direct hiring for the customer's own company only, so no "for a client" point.
  if (country !== "Singapore" && /client/i.test(val(a, "purpose") ?? "")) out.push(item("Engaging for a client", "Decide who contracts with the worker: your client directly, your company (then a separate services agreement with the client covers fees, liability and IP pass-through), or an Employer of Record. Make sure the worker's IP and confidentiality terms flow through to the client.", "check"));
  if (country === "Singapore" && kind === "employee" && law) out.push(item("Data privacy", `${yes(val(a, "personal_data")) ? "Include confidentiality and information-security terms for the personal data the employee will handle, and give access only to the data needed. " : ""}Give the employee a privacy notice explaining how your company collects, uses and discloses the employee's own personal data. The contract clause alone does not make your company compliant with the Personal Data Protection Act 2012; the clause and the notice are pending lawyer review.`, "required", law.privacy.law));
  else if (yes(val(a, "personal_data"))) out.push(item("Data privacy", ph ? "Include confidentiality and data-protection terms, give access only to the data needed, and train them on your privacy policies." : `Include confidentiality and data-protection terms${law ? ` that meet the ${law.privacy.law.replace(/ \(.*$/, "")}` : ""}, and give access only to the data needed.`, "required", law?.privacy.law ?? null));
  if (yes(val(a, "ip"))) out.push(item("Ownership of work product", kind === "contractor"
    ? (law ? `${law.ip.commissioned} The sample contract assigns all rights in the deliverables to you.` : "Without a written assignment, rights in a contractor's work may stay with them. The sample contract assigns them to you.")
    : (ph ? "Work created as part of regular duties belongs to the employer, but the contract should confirm the assignment, including work outside regular duties that relates to your business." : country === "Singapore" ? "The contract should confirm that work created in the job belongs to you. The sample contract covers work created in the employee's duties or specifically assigned work, not unrelated personal projects; the clause is pending lawyer review." : "The contract should confirm that work created in the job belongs to you."),
    "required", law?.ip.basis ?? null));
  return out;
}

// ---------------------------------------------------------------- sample contracts

const sec = (n: number, heading: string, body: string) => `${n}. ${heading.toUpperCase()}\n${body}`;
const or = (v: string | null, fallback: string) => v ?? fallback;

export function sampleContract(country: string | null, a: Record<string, string>): SampleContract {
  const ph = country === "Philippines";
  const law = countryLaw(country);
  const lc = !ph ? law?.contract ?? null : null;
  const kind = engagementKind(a);
  const c = country ?? "[country]";
  const entity = val(a, "engaging_entity");
  const role = or(val(a, "role"), "[job title and main duties]");
  const loc = or(val(a, "work_location"), "[place of work]");
  const wage = wageCheck(country, a);
  // Ask for the pay period only when the amount given doesn't state one.
  const payPeriod = parsePay(val(a, "pay"))?.per ? "" : " [per milestone / per month]";
  // Singapore employees: an amount with no period is not assumed to be monthly; the contract asks for the period to be confirmed.
  const sgPay = country === "Singapore" && kind === "employee" && wage?.verdict !== "below" && (() => { const p = parsePay(val(a, "pay")); return !!p && !p.per; })();
  // Singapore employee contract clauses (Step 7) follow the probation, term and hours answers.
  const sgEmp = country === "Singapore" && kind === "employee" && !!lc;
  const sgProb = sgEmp ? singaporeProbation(lc!.probation, val(a, "probation")) : null;
  // Never put an unlawful salary into an employment contract silently.
  const pay = kind === "employee" && wage?.verdict === "below"
    ? `[salary of at least ${wage.floor}, the minimum wage${wage.where ? ` for ${wage.where}` : ""}; the proposed ${wage.payText} is below it]`
    : or(val(a, "pay"), "[amount, currency and frequency]");
  const start = val(a, "start_date");
  const startText = start && !/not decided|asap|as soon/i.test(start) ? start : "[start date]";
  const employer = viaEor(entity) ? "[Employer of Record name], acting as employer of record for [your company name]" : "[Company name]";
  const companyLaw = abroad(entity) ? "a company organised under the laws of [country of incorporation]" : `a company organised under the laws of ${inCountry(c)}`;
  const review0 = `This is a sample contract generated from your answers. It is not legal advice and has not been reviewed by a lawyer. Have it checked by a qualified employment counsel in ${inCountry(c)} before you use it, and replace every [bracketed] placeholder.`;
  // Step 14 (L1): Singapore drafts say "placeholder in square brackets", so the word "[bracketed]" is not itself a placeholder.
  const review = sgEmp ? review0.replace("every [bracketed] placeholder", "every placeholder in square brackets") : review0;
  const parts: string[] = [];
  let n = 0;
  const add = (h: string, b: string) => parts.push(sec(++n, h, b));

  if (kind === "employee") {
    const term = val(a, "contract_term") ?? "Regular (permanent)";
    const prob = val(a, "probation");
    const probMonths = prob && !/^no\b/i.test(prob) ? Math.min(6, Number(prob.match(/(\d+)/)?.[1] ?? 6)) : 0;
    add("Parties", `This Employment Contract is made between ${employer}, ${companyLaw}, with its address at [address] (the "Employer"), and [employee full name], of [address] (the "Employee").`);
    add("Position and duties", `The Employee is employed as ${role}. The Employee reports to [manager's title] and will perform the duties in Annex A and other reasonable duties consistent with the position. Place of work: ${sgEmp ? sgPlaceOfWork(val(a, "work_location")) : loc}.`);
    const sgStart = sgProb ? [
      `Employment starts on ${startText}.`,
      /fixed/i.test(term) ? "The Employee is engaged for a fixed term from the start date until [end date]. Employment ends on that date unless renewed in writing."
        : /project/i.test(term) ? "The Employee is engaged for the project [project name and scope], expected to be completed on or about [date]. Employment ends on completion of the project or of the phase for which the Employee was engaged."
        : "",
      sgProb.sentence,
    ].filter(Boolean).join(" ") : null;
    add("Start date and employment status", sgStart ?? [
      `Employment starts on ${startText}.`,
      /fixed/i.test(term) ? "The Employee is engaged for a fixed term from the start date until [end date], as knowingly and voluntarily agreed by both parties. Employment ends on that date unless renewed in writing."
        : /project/i.test(term) ? "The Employee is engaged for the project [project name and scope], expected to be completed on or about [date]. Employment ends on completion of the project or of the phase for which the Employee was engaged."
        : probMonths && lc ? lc.probation
        : probMonths ? `The Employee is on probation for ${probMonths} month${probMonths === 1 ? "" : "s"} from the start date${ph ? ", within the six-month limit of Article 296 of the Labor Code" : ""}. The standards for regular employment are set out in Annex B and were explained to the Employee on engagement. An Employee who meets them, or who continues working after the probationary period, becomes a regular employee.`
        : "The Employee is a regular employee from the start date.",
    ].join(" "));
    add("Working hours", ph
      ? `Normal working hours are [hours, e.g. 9:00 am to 6:00 pm with a one-hour meal break], ${or(val(a, "hours"), "[working days]")}, not exceeding eight (8) hours a day. Overtime requires prior approval and is paid at no less than the premium rates required by law. The Employee has a rest day of at least twenty-four (24) consecutive hours after every six (6) consecutive working days. Work between 10:00 pm and 6:00 am is paid a night-shift differential of at least ten percent (10%) of the regular wage for each hour worked.`
      : sgEmp ? sgHoursClause(lc!.hours, a)
      : lc ? `${lc.hours}${val(a, "hours") ? ` Agreed pattern: ${val(a, "hours")}.` : ""}`
      : `Normal working hours are [hours and days] (${or(val(a, "hours"), "to be agreed")}), subject to the working-time rules of ${inCountry(c)}. Overtime and rest periods follow the law and [company policy].`);
    add("Compensation", sgEmp
      ? `The Employee is paid ${sgPay ? `a basic salary of ${pay} [per month – confirm the pay period]` : pay}${sgNonSgdNote(a, "contract")}, by bank transfer. Salary is paid at least once a month and within 7 days after the end of each salary period [state the salary period, e.g. each calendar month]. Where the Employee is a Singapore citizen or permanent resident, the Employer deducts the Employee's share of CPF contributions from the salary for the month concerned. Where a self-help group contribution applies (CDAC, ECF, MBMF or SINDA Fund), the Employer deducts it from the Employee's salary as CPF Board's guidance describes, unless the Employee has arranged with the self-help group to stop or change it [the fund and amount follow CPF Board's guidance; whether to list it as a fixed deduction in the Key Employment Terms is to be confirmed by a Singapore lawyer]. The Employer makes no other deduction from salary except as the Employment Act 1968 permits [list any agreed deductions, such as those the Employee consents to in writing; deduction terms to be confirmed by a Singapore lawyer]. Fixed allowances: [list any fixed allowances and amounts, or state none]. Bonuses and other salary-related components: [describe any bonus or incentive, or state none].`
      : ph
      ? `The Employee is paid a basic salary of ${pay}, paid [semi-monthly] by bank transfer, at intervals of not more than sixteen (16) days. The Employer confirms the salary is not lower than the minimum wage under the wage order applicable to ${loc}. Deductions are made only as required or allowed by law, including withholding tax and the Employee's statutory contributions.`
      : `The Employee is paid ${sgPay ? `a basic salary of ${pay} [per month – confirm the pay period]` : pay}, by bank transfer, subject to the tax and social security deductions required by law. The salary is not lower than the statutory minimum wage applicable to the Employee.`);
    if (lc) add("Statutory contributions", lc.contributions);
    if (ph) add("13th month pay", "The Employee receives 13th month pay of not less than one-twelfth (1/12) of the total basic salary earned within the calendar year, paid no later than 24 December, as required by Presidential Decree No. 851.");
    if (ph) add("Statutory contributions", "The Employer registers the Employee with the Social Security System (SSS), PhilHealth and the Home Development Mutual Fund (Pag-IBIG), deducts the Employee's share of the contributions and remits it, with the Employer's share, as required by law.");
    add("Holidays and leave", ph
      ? "The Employee is entitled to holiday pay for regular holidays and to the premium pay for special days required by law. After one (1) year of service the Employee is entitled to [5 / more] days of paid service incentive leave a year [or: [number] days of paid vacation leave and [number] days of paid sick leave a year, which include the service incentive leave]. The Employee is also entitled to the statutory leaves that apply, including maternity, paternity, solo parent and VAWC leave."
      : lc ? lc.leave
      : `The Employee is entitled to [number] days of paid annual leave a year (not less than the statutory minimum in ${inCountry(c)}), paid public holidays, and the statutory sick, family and parental leave that apply.`);
    const benefits = val(a, "benefits");
    add("Benefits", sgEmp ? sgBenefitsClause(benefits) : benefits && !/statutory only/i.test(benefits) ? `In addition to statutory benefits, the Employee receives: ${benefits} [give details, amounts and eligibility].` : "The Employee receives the benefits required by law. [Add any company benefits.]");
  } else {
    const ongoing = /ongoing|no fixed end/i.test(val(a, "engagement_term") ?? "");
    add("Parties", `This Independent Contractor Agreement is made between [Company name], ${companyLaw}, with its address at [address] (the "Client"), and [contractor full name or business name], of [address]${ph ? ", TIN [number]" : ", tax ID [number]"} (the "Contractor").`);
    add("Services", `The Contractor will provide the following services: ${role}. The deliverables, milestones and acceptance criteria are set out in Annex A. ${/remote|home|anywhere/i.test(loc) ? "The Contractor performs the services remotely, from a location the Contractor chooses." : `The Contractor performs the services from ${loc} or any other location the Contractor chooses.`}`);
    add("Term", ongoing ? `This Agreement starts on ${startText} and continues until ended under the Termination clause.` : `This Agreement starts on ${startText} and ends on completion and acceptance of the deliverables in Annex A, expected by [end date], unless ended earlier under the Termination clause.`);
    add("Independent contractor", `The Contractor is an independent contractor, not an employee, partner or agent of the Client. The Contractor decides the means, methods, hours and place of work; the Client may specify only the results required. The Contractor ${/only for us|^no\b/i.test(val(a, "exclusivity") ?? "") ? "may" : "is free to"} provide services to others, provided there is no conflict of interest or breach of confidentiality, and uses ${/^we do/i.test(val(a, "equipment") ?? "") ? "equipment provided by the Client only to perform the services, returning it at the end of the Agreement" : "the Contractor's own equipment, tools and software"}. Nothing in this Agreement creates an employer-employee relationship.`);
    add("Fees and invoicing", ph
      ? `The Client pays the Contractor ${pay}${payPeriod}, within [15] days of receiving a valid invoice or official receipt registered with the Bureau of Internal Revenue. The Contractor is responsible for the Contractor's own taxes and for SSS, PhilHealth and Pag-IBIG contributions as a self-employed member. Where the Client is required by law to withhold tax on the fees, it will do so and give the Contractor the certificate of tax withheld.`
      : `The Client pays the Contractor ${pay}${payPeriod}, within [${country === "Japan" ? "60" : "15"}] days of receiving a valid invoice${country === "Japan" ? " and in any case within 60 days of receiving the deliverables, as the Freelance Act requires" : ""}. ${lc ? lc.contractorTax : "The Contractor is responsible for the Contractor's own taxes and social contributions, except where the law requires the Client to withhold."}`);
    add("Expenses", "The Contractor bears the Contractor's own costs, unless the Client agrees in writing in advance to reimburse a specific expense.");
  }

  add("Confidentiality", `${kind === "employee" ? "The Employee" : "The Contractor"} keeps confidential all non-public information about the ${kind === "employee" ? "Employer" : "Client"}'s business, customers and staff, during and after ${kind === "employee" ? "employment" : "this Agreement"}, and uses it only to perform ${kind === "employee" ? "the job" : "the services"}.`);
  if (yes(val(a, "personal_data"))) add("Data privacy", sgEmp
    ? "The Employee uses personal data that the Employee accesses in the course of employment, including personal data of the Employer's customers and staff, only as needed to perform the job and in line with the Employer's data protection and information-security policies [name or attach the policies]; keeps it secure; does not disclose it except as authorised by the Employer; and reports any suspected data breach to the Employer immediately. [The Employer should also give the Employee a privacy notice explaining how the Employer collects, uses and discloses the Employee's own personal data. This clause alone does not make the Employer compliant with the Personal Data Protection Act 2012; have a Singapore lawyer review the clause and the notice.]"
    : ph
    ? `${kind === "employee" ? "The Employee" : "The Contractor, as a personal information processor,"} processes personal data only on the ${kind === "employee" ? "Employer" : "Client"}'s instructions and in accordance with Republic Act No. 10173 (Data Privacy Act of 2012) and the ${kind === "employee" ? "Employer" : "Client"}'s privacy policies, keeps it secure, and reports any suspected personal data breach to the ${kind === "employee" ? "Employer" : "Client"} immediately and in any case within [24] hours. [${kind === "employee" ? "Attach the data privacy policy." : "Attach a data processing annex."}]`
    : `${kind === "employee" ? "The Employee" : "The Contractor"} processes personal data only on instructions, keeps it secure and reports any suspected breach immediately, in line with ${law ? `the ${law.privacy.law.replace(/ \(.*$/, "")}` : `the data-protection law of ${inCountry(c)}`}. [Attach a data processing annex.]`);
  if (yes(val(a, "ip")) || kind === "employee") add("Intellectual property", sgEmp
    ? "Intellectual property in work, inventions, software, designs and content that the Employee creates in performing the Employee's employment duties, or in work the Employer specifically assigns to the Employee, belongs to the Employer. To the extent those rights do not vest in the Employer by law, the Employee assigns them to the Employer. This clause does not claim ownership of the Employee's personal inventions, works or projects created outside the Employee's employment duties and assigned work [list any existing personal projects the parties confirm are excluded]. [Singapore lawyer review required before use: confirm this clause against the Patents Act 1994 and the Copyright Act 2021, including how inventions made by employees are treated.]"
    : kind === "employee"
    ? `All work, inventions, software, designs and content created by the Employee in the course of employment, or using the Employer's time or resources, belong to the Employer. The Employee assigns to the Employer any rights in them that do not vest in the Employer by law${ph ? ", including under Section 178 of the Intellectual Property Code" : ""}.`
    : `All rights in the deliverables and anything the Contractor creates for the Client under this Agreement, including copyright, pass to the Client on payment of the fee for them. The Contractor assigns those rights to the Client${ph ? " (so that the rule in the Intellectual Property Code that copyright in commissioned work remains with the creator does not apply)" : ""}${country === "Japan" ? ", including the rights under Articles 27 and 28 of the Copyright Act, agrees not to exercise moral rights against the Client or its licensees" : ", waives moral rights to the extent the law allows"}, and will sign any document needed to confirm the assignment.`);

  if (kind === "employee") {
    add("Termination", ph
      ? "The Employer may end employment only for a just cause or an authorised cause under the Labor Code, following the procedure required by law: for a just cause, a written notice of the charges, an opportunity to be heard and a written notice of decision; for an authorised cause, written notice to the Employee and to the Department of Labor and Employment at least thirty (30) days before the termination date, with separation pay where due. The Employee may resign by giving at least thirty (30) days' written notice, or without notice for a just cause recognised by law."
      : sgProb ? singaporeTermination(lc!.termination, sgProb.state, val(a, "contract_term") ?? "")
      : lc ? lc.termination
      : `Either party may end employment by giving the notice required by law or [notice period], whichever is longer. The Employer may end employment only for a lawful reason and following the procedure required in ${inCountry(c)}.`);
    if (ph) add("Final pay and certificate of employment", "On separation, the Employer releases the Employee's final pay within thirty (30) days and issues a certificate of employment within three (3) days of the Employee's request.");
  } else {
    add("Termination", `Either party may end this Agreement by giving [${country === "Japan" ? "30" : "15"}] days' written notice${country === "Japan" ? " (for an engagement of 6 months or more, at least 30 days, as the Freelance Act requires)" : ""}. Either party may end it immediately by written notice if the other materially breaches it and does not remedy the breach within [7] days of being asked to. The Client pays for services properly performed up to the termination date.`);
    add("Liability", "[Agree any limit on each party's liability, and any indemnities, appropriate to the services.]");
  }
  add("Governing law", ph && !abroad(entity)
    ? "This Agreement is governed by the laws of the Republic of the Philippines."
    : ph ? "This Agreement is governed by the laws of [the Republic of the Philippines / other country]. [Mandatory Philippine labor and tax rules apply regardless of the law chosen.]"
    : sgEmp ? "This Employment Contract is governed by the laws of Singapore."
    : `This Agreement is governed by the laws of ${inCountry(c)}.`);
  add("Disputes", lc && kind === "employee" ? lc.disputes : ph && kind === "employee"
    ? "The parties will first try to settle any dispute through the Single Entry Approach (SEnA) of the Department of Labor and Employment. Labor claims fall under the jurisdiction set by the Labor Code."
    : `The parties will try in good faith to settle any dispute by negotiation within [30] days. If they cannot, it will be resolved by [the courts of [city, country] / arbitration under [rules] seated in [city]].`);
  add("Entire agreement", "This document, with its annexes, is the entire agreement between the parties on its subject and replaces any earlier understanding. Changes must be in writing and signed by both parties.");
  const signA = kind === "employee" ? "For the Employer" : "For the Client";
  const signB = kind === "employee" ? "Employee" : "Contractor";
  parts.push(`SIGNATURES\n${signA}: ____________________  Name and title: [ ]  Date: [ ]\n${signB}: ____________________  Name: [ ]  Date: [ ]`);
  parts.push(kind === "employee" ? `ANNEX A – Duties\n[List the main duties of the ${role.split(/[,;]/)[0]} role.]${!sgEmp && /regular/i.test(val(a, "contract_term") ?? "Regular") && (val(a, "probation") ?? "") && !/^no\b/i.test(val(a, "probation") ?? "") ? "\n\nANNEX B – Standards for regular employment\n[Set out the measurable standards the Employee must meet during probation, and how they will be assessed.]" : ""}` : "ANNEX A – Services, deliverables and milestones\n[Describe each deliverable, its due date, acceptance criteria and the fee for it.]");

  const title = kind === "employee" ? `Employment Contract${ph ? " (Philippines)" : country ? ` (${country})` : ""}` : `Independent Contractor Agreement${ph ? " (Philippines)" : country ? ` (${country})` : ""}`;
  const text0 = [`SAMPLE – ${review}`, "", title.toUpperCase(), "", parts.join("\n\n")].join("\n");
  // Step 14 (safeguard): a Singapore contract with placeholders left starts with a NOT READY TO ISSUE notice.
  const notReady = sgEmp ? sgNotReadyNotice(text0, "employment contract") : "";
  const text = notReady ? `${notReady}\n\n${text0}` : text0;
  const covers = parts.map((p) => p.split("\n")[0]!.replace(/^\d+\.\s*/, "")).filter((x) => !/^(SIGNATURES|ANNEX)/.test(x)).map((x) => x.charAt(0) + x.slice(1).toLowerCase());
  return { kind: kind === "employee" ? "employment" : "contractor", title, country: c, text, covers, placeholders: [...new Set(text.match(/\[[^\]\n]+\]/g) ?? [])].filter((p) => !sgEmp || (p !== "[bracketed]" && p !== "[ ]")), review_note: notReady ? `${review} ${SG_NOT_READY_NOTE}` : review };
}

// ---------------------------------------------------------------- short answer and routes

/** The direct answer to "can we do this, and how", before the detail. */
export function hiringShortAnswer(country: string | null, a: Record<string, string>): string {
  const ph = country === "Philippines";
  const law = countryLaw(country);
  const wage = wageCheck(country, a);
  const where = country ? inCountry(country) : "that country";
  const kind = engagementKind(a);
  const entity = val(a, "engaging_entity");
  const cls = classify(a);
  if (kind === "contractor") {
    const base = abroad(entity) || !entity
      ? `Yes. You can usually engage a genuine independent contractor in ${where} without setting up a local entity, by contracting directly from your existing company or through a contractor management platform.`
      : `Yes. You can engage an independent contractor in ${where} through ${entity.replace(/^through\s+/i, "").replace(/\bour\b/gi, "your").replace(/^./, (c) => c.toLowerCase())}.`;
    const risk = cls?.reasons.length
      ? " But from your answers the relationship looks like employment, so there is a real misclassification risk: change how the work is managed, or engage them as an employee through a local entity or an Employer of Record."
      : ` The main risk is misclassification: the label doesn't decide status, how the work is actually managed does${ph ? " (the four-fold test, control above all)" : ""}.`;
    const low = wage && (wage.verdict === "below" || wage.verdict === "maybe") ? ` Note that ${wage.payText} is below the minimum wage for employees (${wage.floor}${wage.where ? `, ${wage.where}` : ""}): that isn't unlawful for a genuine contractor, but it adds to the misclassification risk.` : "";
    return `${base}${risk}${low} The contractor handles their own tax${ph ? ", SSS, PhilHealth and Pag-IBIG" : law ? ` and ${law.contributions === "CPF" ? "MediSave" : "social security"}` : " and social contributions"}; ${((x) => { const all = /statutory leave/i.test(x) ? x : `${x} and statutory leave`; return `${all} ${/ and /.test(all) ? "don't" : "doesn't"} apply`; })(ph ? "13th-month pay" : law ? law.statutoryExtras : "statutory benefits")} to a genuine contractor.`;
  }
  // Singapore MVP (Step 7): Singapore has no general minimum wage, and IRAS's employer pages describe annual IR8A / AIS reporting
  // (withholding is mentioned only for IR21 tax clearance), so the generic wording is not used. Checked against CPF Board, IRAS and MOM pages on 2026-12-17.
  if (country === "Singapore" && law && !abroad(entity) && !viaEor(entity)) {
    const pr = sgPr(val(a, "sg_residency"))
      ? " As the employee is a Singapore Permanent Resident, tax clearance (Form IR21) may be needed later, for example if they leave Singapore permanently after leaving your employment or go on an overseas posting that IRAS does not exempt: see the checklist."
      : "";
    return `Yes, you can employ someone in ${where}. Your Singapore company employs them directly and needs a CPF Submission Number (CSN) to submit CPF contributions. As an employer you must contribute to CPF for Singapore Citizen and PR employees, pay the Skills Development Levy, prepare Form IR8A for the employee each year by 1 March (submit it to IRAS electronically if your company is in the Auto-Inclusion Scheme, which is compulsory with 5 or more employees, after IRAS's Notice to File, or once registered; otherwise give it to the employee, as non-AIS employers need not submit it to IRAS), check whether Progressive Wage Model wages or the Local Qualifying Salary apply to your company, and follow the Employment Act on salary payment, hours, leave and termination.${pr}`;
  }
  const route = abroad(entity)
    ? `Without a local entity, you would normally employ them through an Employer of Record, or set up a local entity first.`
    : viaEor(entity) ? "Through an Employer of Record, the EOR becomes the legal employer and runs payroll and registrations for you."
    : `Your local company employs them directly and must register as an employer.`;
  const wageLine = wage?.verdict === "below" ? ` Your proposed pay of ${wage.payText} is below the minimum wage (${wage.floor}${wage.where ? ` for ${wage.where}` : ""}), so it must be raised.` : "";
  return `Yes, you can employ someone in ${where}. ${route} As an employer you must ${law?.minWage || ph ? "pay at least the minimum wage" : "meet the minimum pay rules"}${ph ? ", pay 13th-month pay, remit SSS, PhilHealth and Pag-IBIG contributions, withhold tax and follow the Labor Code on hours, leave and termination" : law ? `, contribute to ${law.contributions}, withhold tax and follow the local rules on hours, leave and termination` : " and follow local payroll, leave and termination rules"}.${wageLine}`;
}

/** The ways to engage someone, side by side. Content is Philippine-specific where marked; elsewhere it stays general. */
export function engagementOptions(country: string | null, a: Record<string, string>): EngagementOptions {
  const ph = country === "Philippines";
  const law = countryLaw(country);
  const routes = ["Direct contractor", "Contractor platform / agency", "Employer of Record", "Own local entity"];
  const rows = [
    { label: "Local entity needed", values: ["No", "Generally no", "No (the EOR has one)", "Yes"] },
    { label: "Relationship", values: ["Independent contractor", "Independent contractor (if correctly classified)", "Employee of the EOR", "Your employee"] },
    { label: ph ? "SSS, PhilHealth, Pag-IBIG" : law ? law.contributions.charAt(0).toUpperCase() + law.contributions.slice(1) : "Employer social contributions", values: ["Contractor pays own", "Contractor pays own", "Mandatory, run by the EOR", "Mandatory, run by you"] },
    { label: ph ? "13th-month pay" : law ? law.statutoryExtras.charAt(0).toUpperCase() + law.statutoryExtras.slice(1) : "Statutory bonuses", values: ["Not required", "Not required", ph ? "Mandatory" : "As the law requires", ph ? "Mandatory" : "As the law requires"] },
    { label: "Minimum wage", values: ["Doesn't apply (genuine contractor)", "Doesn't apply (genuine contractor)", "Applies", "Applies"] },
    { label: "Paid leave", values: ["Contractual", "Contractual", "Statutory", "Statutory"] },
    { label: "Tax", values: ["Contractor's own", "Contractor's own, subject to any withholding", "EOR runs payroll tax", "You run payroll tax"] },
    { label: "Misclassification risk", values: ["Higher", "Depends on the set-up", "Low", "Low"] },
    { label: "Set-up effort and cost", values: ["Lowest", "Low (platform fee)", "Medium (monthly EOR fee)", "Highest"] },
  ];
  const kind = engagementKind(a);
  const entity = val(a, "engaging_entity");
  const cls = classify(a);
  const suggested = viaEor(entity) ? "Employer of Record"
    : viaPlatform(entity) ? "Contractor platform / agency"
    : kind === "contractor" && !cls?.reasons.length ? (abroad(entity) ? "Direct contractor" : null)
    : kind === "employee" || cls?.reasons.length ? (abroad(entity) ? "Employer of Record" : "Own local entity")
    : null;
  return { routes, rows, suggested, note: "General comparison. Costs, tax treatment and what each provider covers vary, so confirm the details for your situation." };
}
