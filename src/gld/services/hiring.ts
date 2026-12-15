// Hiring and engagement intake: the questions to ask before taking someone on, the compliance
// checklist that follows from the answers, and the inputs for a sample contract. Deterministic
// rules; nothing here is legal advice, and every output tells the customer to have counsel check it.
// Country-specific points exist for the Philippines; other countries get the general points.

import type { ComplianceItem, EngagementOptions, FollowUpQuestion, SampleContract } from "../model.js";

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

/** The questions still open, in the order they should be asked. */
export function hiringQuestions(country: string | null, a: Record<string, string>): FollowUpQuestion[] {
  const ph = country === "Philippines";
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
    ph ? "Minimum wages in the Philippines are set region by region by the Regional Wage Boards, so the work location decides the wage floor." : "Minimum pay and some employment rules depend on where the work is done.",
    ph ? ["Metro Manila (NCR)", "Cebu (Central Visayas)", "Davao (Davao Region)", "Remote, from home"] : ["At our office", "Remote, from home", "Hybrid"]);
  q("pay", true, "How much will you pay, in which currency, and how often? For example: USD 2,500 per month, or PHP 40,000 per month.",
    ph ? "Pay must meet the regional minimum wage for employees, and the amount and frequency go into the contract." : "The amount, currency and frequency go into the contract and are checked against minimum pay rules.");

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
      q("min_wage", true, "Is the pay at or above the current minimum wage for that region?",
        "Wage orders are updated regularly. Paying below the regional minimum is a labor standards violation, with back pay and penalties.",
        ["Yes", "Not sure"]);
      q("statutory_registration", true, "Will you register the employee with SSS, PhilHealth and Pag-IBIG and remit the monthly contributions?",
        "Registration and monthly remittance are mandatory for employers, and the employer's share can't be passed on to the employee.",
        ["Yes, we're registered as an employer", "We need help setting this up", "Our Employer of Record will"]);
    }
    q("benefits", false, ph ? "Will you give benefits beyond the statutory ones (13th month pay and service incentive leave are mandatory anyway)?" : "Will you give benefits beyond the statutory ones?",
      "Extra benefits become contractual once promised, so they should be written down precisely.",
      ["Statutory only", "HMO / health cover", "Extra paid leave", "Allowances (rice, transport, internet)"]);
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

export function hiringChecklist(country: string | null, a: Record<string, string>): ComplianceItem[] {
  const ph = country === "Philippines";
  const kind = engagementKind(a);
  const declared = workerKind(a);
  const cls = classify(a);
  const entity = val(a, "engaging_entity");
  const loc = val(a, "work_location") ?? "the work location";
  const where = country ? inCountry(country) : "the country";
  const out: Item[] = [];

  // Classification first: it decides which rules apply at all.
  if (kind === "contractor" && cls && cls.reasons.length) {
    out.push(item("Worker classification", `Treated as a contractor, but ${cls.reasons.join(" ").replace(/\.$/, "")}. A court could find an employment relationship, with back pay of statutory benefits and contributions. Reduce your control over how the work is done, or engage them as an employee.`, "risk", ph ? "Four-fold test (selection, wages, dismissal, control)" : null));
  } else if (kind === "contractor") {
    out.push(item("Worker classification", "Keep the relationship independent in practice: agree deliverables, not hours; let them choose how and where they work, use their own tools and work for others. The contract's label alone doesn't decide status.", "check", ph ? "Four-fold test (selection, wages, dismissal, control)" : null));
  } else if (declared === "unsure") {
    out.push(item("Worker classification", `From your answers this looks like employment${cls?.reasons.length ? `: ${cls.reasons.join(" ")}` : "."} The sample contract is an employment contract.`, "check", ph ? "Four-fold test (selection, wages, dismissal, control)" : null));
  }

  if (ph && kind === "employee") {
    if (abroad(entity)) out.push(item("Engaging entity", "A company with no Philippine entity generally can't register as an employer with SSS, PhilHealth and Pag-IBIG or withhold Philippine tax itself, and a local workforce may create a tax presence. Most businesses use a local subsidiary or an Employer of Record. Ask counsel which structure fits.", "risk"));
    else if (viaEor(entity)) out.push(item("Engaging entity", "With an Employer of Record, the EOR is the legal employer: the employment contract is between the EOR and the employee, and your service agreement with the EOR should cover who bears each cost and liability.", "check"));
    out.push(item("Minimum wage", `The salary must be at least the minimum wage in the current wage order for ${loc} (set by the Regional Tripartite Wages and Productivity Board). Wage orders change; check the latest one before signing.`, /^yes/i.test(val(a, "min_wage") ?? "") ? "check" : "risk", "Republic Act No. 6727 (Wage Rationalization Act)"));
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
    out.push(item("Minimum wage and Labor Code benefits", "These don't apply to a genuine independent contractor. They would apply in full if the relationship were found to be employment.", cls?.reasons.length ? "risk" : "ok"));
  }

  if (!ph) {
    out.push(item(kind === "employee" ? "Minimum pay and working time" : "Contractor status in practice", kind === "employee" ? `Check the statutory minimum wage, working-time, overtime and leave rules in ${where} for ${loc}.` : "Agree deliverables rather than hours, and let the contractor control how the work is done.", "check"));
    out.push(item(kind === "employee" ? "Payroll tax and social security" : "Tax and invoicing", kind === "employee" ? `Register as an employer in ${where} (or use a local entity or Employer of Record) and withhold tax and social security contributions.` : "The contractor invoices you and handles their own tax and social contributions; confirm any withholding duty on your side.", kind === "employee" && abroad(entity) ? "risk" : "check"));
    if (kind === "employee") out.push(item("Written terms and ending employment", `Give written terms of employment and follow ${where}'s notice and termination rules.`, "required"));
  }

  if (/client/i.test(val(a, "purpose") ?? "")) out.push(item("Engaging for a client", "Decide who contracts with the worker: your client directly, your company (then a separate services agreement with the client covers fees, liability and IP pass-through), or an Employer of Record. Make sure the worker's IP and confidentiality terms flow through to the client.", "check"));
  if (yes(val(a, "personal_data"))) out.push(item("Data privacy", ph ? "Include confidentiality and data-protection terms, give access only to the data needed, and train them on your privacy policies." : "Include confidentiality and data-protection terms, and give access only to the data needed.", "required", ph ? "Republic Act No. 10173 (Data Privacy Act of 2012)" : null));
  if (yes(val(a, "ip"))) out.push(item("Ownership of work product", kind === "contractor"
    ? (ph ? "Copyright in commissioned work stays with the creator unless the contract assigns it. The sample contract assigns all rights in the deliverables to you." : "Without a written assignment, rights in a contractor's work may stay with them. The sample contract assigns them to you.")
    : (ph ? "Work created as part of regular duties belongs to the employer, but the contract should confirm the assignment, including work outside regular duties that relates to your business." : "The contract should confirm that work created in the job belongs to you."),
    "required", ph ? "Republic Act No. 8293 (Intellectual Property Code), s. 178" : null));
  return out;
}

// ---------------------------------------------------------------- sample contracts

const sec = (n: number, heading: string, body: string) => `${n}. ${heading.toUpperCase()}\n${body}`;
const or = (v: string | null, fallback: string) => v ?? fallback;

export function sampleContract(country: string | null, a: Record<string, string>): SampleContract {
  const ph = country === "Philippines";
  const kind = engagementKind(a);
  const c = country ?? "[country]";
  const entity = val(a, "engaging_entity");
  const role = or(val(a, "role"), "[job title and main duties]");
  const loc = or(val(a, "work_location"), "[place of work]");
  const pay = or(val(a, "pay"), "[amount, currency and frequency]");
  const start = val(a, "start_date");
  const startText = start && !/not decided|asap|as soon/i.test(start) ? start : "[start date]";
  const employer = viaEor(entity) ? "[Employer of Record name], acting as employer of record for [your company name]" : "[Company name]";
  const companyLaw = abroad(entity) ? "a company organised under the laws of [country of incorporation]" : `a company organised under the laws of ${inCountry(c)}`;
  const review = `This is a sample contract generated from your answers. It is not legal advice and has not been reviewed by a lawyer. Have it checked by a qualified employment counsel in ${inCountry(c)} before you use it, and replace every [bracketed] placeholder.`;
  const parts: string[] = [];
  let n = 0;
  const add = (h: string, b: string) => parts.push(sec(++n, h, b));

  if (kind === "employee") {
    const term = val(a, "contract_term") ?? "Regular (permanent)";
    const prob = val(a, "probation");
    const probMonths = prob && !/^no\b/i.test(prob) ? Math.min(6, Number(prob.match(/(\d+)/)?.[1] ?? 6)) : 0;
    add("Parties", `This Employment Contract is made between ${employer}, ${companyLaw}, with its address at [address] (the "Employer"), and [employee full name], of [address] (the "Employee").`);
    add("Position and duties", `The Employee is employed as ${role}. The Employee reports to [manager's title] and will perform the duties in Annex A and other reasonable duties consistent with the position. Place of work: ${loc}.`);
    add("Start date and employment status", [
      `Employment starts on ${startText}.`,
      /fixed/i.test(term) ? "The Employee is engaged for a fixed term from the start date until [end date], as knowingly and voluntarily agreed by both parties. Employment ends on that date unless renewed in writing."
        : /project/i.test(term) ? "The Employee is engaged for the project [project name and scope], expected to be completed on or about [date]. Employment ends on completion of the project or of the phase for which the Employee was engaged."
        : probMonths ? `The Employee is on probation for ${probMonths} month${probMonths === 1 ? "" : "s"} from the start date${ph ? ", within the six-month limit of Article 296 of the Labor Code" : ""}. The standards for regular employment are set out in Annex B and were explained to the Employee on engagement. An Employee who meets them, or who continues working after the probationary period, becomes a regular employee.`
        : "The Employee is a regular employee from the start date.",
    ].join(" "));
    add("Working hours", ph
      ? `Normal working hours are [hours, e.g. 9:00 am to 6:00 pm with a one-hour meal break], ${or(val(a, "hours"), "[working days]")}, not exceeding eight (8) hours a day. Overtime requires prior approval and is paid at no less than the premium rates required by law. The Employee has a rest day of at least twenty-four (24) consecutive hours after every six (6) consecutive working days. Work between 10:00 pm and 6:00 am is paid a night-shift differential of at least ten percent (10%) of the regular wage for each hour worked.`
      : `Normal working hours are [hours and days] (${or(val(a, "hours"), "to be agreed")}), subject to the working-time rules of ${inCountry(c)}. Overtime and rest periods follow the law and [company policy].`);
    add("Compensation", ph
      ? `The Employee is paid a basic salary of ${pay}, paid [semi-monthly] by bank transfer, at intervals of not more than sixteen (16) days. The Employer confirms the salary is not lower than the minimum wage under the wage order applicable to ${loc}. Deductions are made only as required or allowed by law, including withholding tax and the Employee's statutory contributions.`
      : `The Employee is paid ${pay}, by bank transfer, subject to the tax and social security deductions required by law. The salary is not lower than the statutory minimum wage applicable to the Employee.`);
    if (ph) add("13th month pay", "The Employee receives 13th month pay of not less than one-twelfth (1/12) of the total basic salary earned within the calendar year, paid no later than 24 December, as required by Presidential Decree No. 851.");
    if (ph) add("Statutory contributions", "The Employer registers the Employee with the Social Security System (SSS), PhilHealth and the Home Development Mutual Fund (Pag-IBIG), deducts the Employee's share of the contributions and remits it, with the Employer's share, as required by law.");
    add("Holidays and leave", ph
      ? "The Employee is entitled to holiday pay for regular holidays and to the premium pay for special days required by law. After one (1) year of service the Employee is entitled to [5 / more] days of paid service incentive leave a year [or: [number] days of paid vacation leave and [number] days of paid sick leave a year, which include the service incentive leave]. The Employee is also entitled to the statutory leaves that apply, including maternity, paternity, solo parent and VAWC leave."
      : `The Employee is entitled to [number] days of paid annual leave a year (not less than the statutory minimum in ${inCountry(c)}), paid public holidays, and the statutory sick, family and parental leave that apply.`);
    const benefits = val(a, "benefits");
    add("Benefits", benefits && !/statutory only/i.test(benefits) ? `In addition to statutory benefits, the Employee receives: ${benefits} [give details, amounts and eligibility].` : "The Employee receives the benefits required by law. [Add any company benefits.]");
  } else {
    const ongoing = /ongoing|no fixed end/i.test(val(a, "engagement_term") ?? "");
    add("Parties", `This Independent Contractor Agreement is made between [Company name], ${companyLaw}, with its address at [address] (the "Client"), and [contractor full name or business name], of [address]${ph ? ", TIN [number]" : ", tax ID [number]"} (the "Contractor").`);
    add("Services", `The Contractor will provide the following services: ${role}. The deliverables, milestones and acceptance criteria are set out in Annex A. ${/remote|home|anywhere/i.test(loc) ? "The Contractor performs the services remotely, from a location the Contractor chooses." : `The Contractor performs the services from ${loc} or any other location the Contractor chooses.`}`);
    add("Term", ongoing ? `This Agreement starts on ${startText} and continues until ended under the Termination clause.` : `This Agreement starts on ${startText} and ends on completion and acceptance of the deliverables in Annex A, expected by [end date], unless ended earlier under the Termination clause.`);
    add("Independent contractor", `The Contractor is an independent contractor, not an employee, partner or agent of the Client. The Contractor decides the means, methods, hours and place of work; the Client may specify only the results required. The Contractor ${/only for us|^no\b/i.test(val(a, "exclusivity") ?? "") ? "may" : "is free to"} provide services to others, provided there is no conflict of interest or breach of confidentiality, and uses ${/^we do/i.test(val(a, "equipment") ?? "") ? "equipment provided by the Client only to perform the services, returning it at the end of the Agreement" : "the Contractor's own equipment, tools and software"}. Nothing in this Agreement creates an employer-employee relationship.`);
    add("Fees and invoicing", ph
      ? `The Client pays the Contractor ${pay} [per milestone / per month], within [15] days of receiving a valid invoice or official receipt registered with the Bureau of Internal Revenue. The Contractor is responsible for the Contractor's own taxes and for SSS, PhilHealth and Pag-IBIG contributions as a self-employed member. Where the Client is required by law to withhold tax on the fees, it will do so and give the Contractor the certificate of tax withheld.`
      : `The Client pays the Contractor ${pay} [per milestone / per month], within [15] days of receiving a valid invoice. The Contractor is responsible for the Contractor's own taxes and social contributions, except where the law requires the Client to withhold.`);
    add("Expenses", "The Contractor bears the Contractor's own costs, unless the Client agrees in writing in advance to reimburse a specific expense.");
  }

  add("Confidentiality", `${kind === "employee" ? "The Employee" : "The Contractor"} keeps confidential all non-public information about the ${kind === "employee" ? "Employer" : "Client"}'s business, customers and staff, during and after ${kind === "employee" ? "employment" : "this Agreement"}, and uses it only to perform ${kind === "employee" ? "the job" : "the services"}.`);
  if (yes(val(a, "personal_data"))) add("Data privacy", ph
    ? `${kind === "employee" ? "The Employee" : "The Contractor, as a personal information processor,"} processes personal data only on the ${kind === "employee" ? "Employer" : "Client"}'s instructions and in accordance with Republic Act No. 10173 (Data Privacy Act of 2012) and the ${kind === "employee" ? "Employer" : "Client"}'s privacy policies, keeps it secure, and reports any suspected personal data breach to the ${kind === "employee" ? "Employer" : "Client"} immediately and in any case within [24] hours. [${kind === "employee" ? "Attach the data privacy policy." : "Attach a data processing annex."}]`
    : `${kind === "employee" ? "The Employee" : "The Contractor"} processes personal data only on instructions, keeps it secure and reports any suspected breach immediately, in line with the data-protection law of ${inCountry(c)}. [Attach a data processing annex.]`);
  if (yes(val(a, "ip")) || kind === "employee") add("Intellectual property", kind === "employee"
    ? `All work, inventions, software, designs and content created by the Employee in the course of employment, or using the Employer's time or resources, belong to the Employer. The Employee assigns to the Employer any rights in them that do not vest in the Employer by law${ph ? ", including under Section 178 of the Intellectual Property Code" : ""}.`
    : `All rights in the deliverables and anything the Contractor creates for the Client under this Agreement, including copyright, pass to the Client on payment of the fee for them. The Contractor assigns those rights to the Client${ph ? " (so that the rule in the Intellectual Property Code that copyright in commissioned work remains with the creator does not apply)" : ""}, waives moral rights to the extent the law allows, and will sign any document needed to confirm the assignment.`);

  if (kind === "employee") {
    add("Termination", ph
      ? "The Employer may end employment only for a just cause or an authorised cause under the Labor Code, following the procedure required by law: for a just cause, a written notice of the charges, an opportunity to be heard and a written notice of decision; for an authorised cause, written notice to the Employee and to the Department of Labor and Employment at least thirty (30) days before the termination date, with separation pay where due. The Employee may resign by giving at least thirty (30) days' written notice, or without notice for a just cause recognised by law."
      : `Either party may end employment by giving the notice required by law or [notice period], whichever is longer. The Employer may end employment only for a lawful reason and following the procedure required in ${inCountry(c)}.`);
    if (ph) add("Final pay and certificate of employment", "On separation, the Employer releases the Employee's final pay within thirty (30) days and issues a certificate of employment within three (3) days of the Employee's request.");
  } else {
    add("Termination", "Either party may end this Agreement by giving [15] days' written notice. Either party may end it immediately by written notice if the other materially breaches it and does not remedy the breach within [7] days of being asked to. The Client pays for services properly performed up to the termination date.");
    add("Liability", "[Agree any limit on each party's liability, and any indemnities, appropriate to the services.]");
  }
  add("Governing law", ph && !abroad(entity)
    ? "This Agreement is governed by the laws of the Republic of the Philippines."
    : ph ? "This Agreement is governed by the laws of [the Republic of the Philippines / other country]. [Mandatory Philippine labor and tax rules apply regardless of the law chosen.]"
    : `This Agreement is governed by the laws of ${inCountry(c)}.`);
  add("Disputes", ph && kind === "employee"
    ? "The parties will first try to settle any dispute through the Single Entry Approach (SEnA) of the Department of Labor and Employment. Labor claims fall under the jurisdiction set by the Labor Code."
    : `The parties will try in good faith to settle any dispute by negotiation within [30] days. If they cannot, it will be resolved by [the courts of [city, country] / arbitration under [rules] seated in [city]].`);
  add("Entire agreement", "This document, with its annexes, is the entire agreement between the parties on its subject and replaces any earlier understanding. Changes must be in writing and signed by both parties.");
  const signA = kind === "employee" ? "For the Employer" : "For the Client";
  const signB = kind === "employee" ? "Employee" : "Contractor";
  parts.push(`SIGNATURES\n${signA}: ____________________  Name and title: [ ]  Date: [ ]\n${signB}: ____________________  Name: [ ]  Date: [ ]`);
  parts.push(kind === "employee" ? `ANNEX A – Duties\n[List the main duties of the ${role.split(/[,;]/)[0]} role.]${/regular/i.test(val(a, "contract_term") ?? "Regular") && (val(a, "probation") ?? "") && !/^no\b/i.test(val(a, "probation") ?? "") ? "\n\nANNEX B – Standards for regular employment\n[Set out the measurable standards the Employee must meet during probation, and how they will be assessed.]" : ""}` : "ANNEX A – Services, deliverables and milestones\n[Describe each deliverable, its due date, acceptance criteria and the fee for it.]");

  const title = kind === "employee" ? `Employment Contract${ph ? " (Philippines)" : country ? ` (${country})` : ""}` : `Independent Contractor Agreement${ph ? " (Philippines)" : country ? ` (${country})` : ""}`;
  const text = [`SAMPLE – ${review}`, "", title.toUpperCase(), "", parts.join("\n\n")].join("\n");
  const covers = parts.map((p) => p.split("\n")[0]!.replace(/^\d+\.\s*/, "")).filter((x) => !/^(SIGNATURES|ANNEX)/.test(x)).map((x) => x.charAt(0) + x.slice(1).toLowerCase());
  return { kind: kind === "employee" ? "employment" : "contractor", title, country: c, text, covers, placeholders: [...new Set(text.match(/\[[^\]\n]+\]/g) ?? [])], review_note: review };
}

// ---------------------------------------------------------------- short answer and routes

/** The direct answer to "can we do this, and how", before the detail. */
export function hiringShortAnswer(country: string | null, a: Record<string, string>): string {
  const ph = country === "Philippines";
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
    return `${base}${risk} The contractor handles their own tax${ph ? ", SSS, PhilHealth and Pag-IBIG" : " and social contributions"}; 13th-month pay and statutory leave don't apply to a genuine contractor.`;
  }
  const route = abroad(entity)
    ? `Without a local entity, you would normally employ them through an Employer of Record, or set up a local entity first.`
    : viaEor(entity) ? "Through an Employer of Record, the EOR becomes the legal employer and runs payroll and registrations for you."
    : `Your local company employs them directly and must register as an employer.`;
  return `Yes, you can employ someone in ${where}. ${route} As an employer you must pay at least the regional minimum wage${ph ? ", pay 13th-month pay, remit SSS, PhilHealth and Pag-IBIG contributions, withhold tax and follow the Labor Code on hours, leave and termination" : " and follow local payroll, leave and termination rules"}.`;
}

/** The ways to engage someone, side by side. Content is Philippine-specific where marked; elsewhere it stays general. */
export function engagementOptions(country: string | null, a: Record<string, string>): EngagementOptions {
  const ph = country === "Philippines";
  const routes = ["Direct contractor", "Contractor platform / agency", "Employer of Record", "Own local entity"];
  const rows = [
    { label: "Local entity needed", values: ["No", "Generally no", "No (the EOR has one)", "Yes"] },
    { label: "Relationship", values: ["Independent contractor", "Independent contractor (if correctly classified)", "Employee of the EOR", "Your employee"] },
    { label: ph ? "SSS, PhilHealth, Pag-IBIG" : "Employer social contributions", values: ["Contractor pays own", "Contractor pays own", "Mandatory, run by the EOR", "Mandatory, run by you"] },
    { label: ph ? "13th-month pay" : "Statutory bonuses", values: ["Not required", "Not required", ph ? "Mandatory" : "As the law requires", ph ? "Mandatory" : "As the law requires"] },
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
