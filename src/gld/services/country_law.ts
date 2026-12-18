// Country law profiles for the guided scenarios (hiring, ending a contractor, unpaid invoices and
// legal notices): minimum wage, employment and contractor rules, privacy and IP, debt recovery and
// court deadlines. Figures were checked in December 2026 against official or reputable sources and
// carry their legal basis and effective date; wage orders and thresholds change, so every output
// tells the customer to have a local lawyer confirm them. Not legal advice.

import type { ComplianceItem } from "../model.js";
import { CHECKED_NOTES } from "./country_notes_checked.js";
import { CHECKED_COMPARE, type CompareRow } from "./country_compare_checked.js";

export interface LawPoint { topic: string; detail: string; basis: string | null; status?: ComplianceItem["status"] }

/** amount is the lowest rate that may apply in the region; upper, when set, the highest (e.g. Class A vs Class B areas). */
export interface WageRegion { match: RegExp; label: string; amount: number; upper?: number; basis?: string }
export interface MinWage {
  currency: string;
  per: "hour" | "day" | "month";
  /** The rate used when the place of work is not known: the main city. */
  headline: WageRegion;
  /** Other regional rates, matched against the place of work. */
  regions: WageRegion[];
  /** The lowest rate in force anywhere in the country, when known. */
  lowest: { amount: number; label: string } | null;
  basis: string;
  /** Upcoming changes and caveats. */
  note: string;
  hoursPerDay: number;
  daysPerMonth: number;
}

export interface CountryLaw {
  country: string;
  currencyName: string;
  lawyer: string;
  minWage: MinWage | null;
  /** What the minimum pay rules are, in a sentence or two. */
  wageNote: string;
  wageBasis: string;
  /** Place-of-work options for the hiring questions. */
  places: string[];
  payExample: string;
  employee: LawPoint[];
  employeeAbroad: string;
  /** Short names, for the short answer and the comparison table. */
  contributions: string;
  statutoryExtras: string;
  workPermit: string;
  contract: { hours: string; leave: string; contributions: string; probation: string; termination: string; disputes: string; contractorTax: string };
  contractor: LawPoint[];
  classificationBasis: string;
  privacy: { law: string };
  ip: { creatorOwns: boolean; basis: string; commissioned: string };
  exit: { asEmployee: string; basis: string; extra: LawPoint[]; taxDoc: string | null };
  recovery: { noticeName: string; forum: string; points: LawPoint[]; demandTitle: string; legalEffect: string; delivery: string; sender: string };
  received: { court: string; courtBasis: string; arbitrationBasis: string; points: LawPoint[] };
}

const P = (topic: string, detail: string, basis: string | null = null, status?: ComplianceItem["status"]): LawPoint => ({ topic, detail, basis, ...(status ? { status } : {}) });

// ---------------------------------------------------------------- Philippines

const PH: CountryLaw = {
  country: "Philippines",
  currencyName: "PHP",
  lawyer: "lawyer",
  minWage: {
    currency: "PHP",
    per: "day",
    headline: { match: /metro manila|\bncr\b|manila|makati|taguig|quezon|pasig|mandaluyong|pasay|para[ñn]aque|caloocan|marikina|muntinlupa|las pi[ñn]as|valenzuela|malabon|navotas|san juan|pateros/i, label: "Metro Manila (NCR), non-agriculture", amount: 755, basis: "Wage Order No. NCR-28 (from 26 September 2026)" },
    regions: [
      { match: /metro cebu|cebu city|mandaue|lapu|class a/i, label: "Central Visayas, Class A areas (including Metro Cebu)", amount: 582, basis: "Wage Order No. ROVII-27 (from 14 October 2026)" },
      { match: /cebu|central visayas|bohol|negros oriental|siquijor/i, label: "Central Visayas (PHP 582 in Class A areas such as Metro Cebu, PHP 542 in Class B areas)", amount: 542, upper: 582, basis: "Wage Order No. ROVII-27 (from 14 October 2026)" },
    ],
    lowest: null,
    basis: "Wage Order No. NCR-28 (from 26 September 2026); Wage Order No. ROVII-27 (from 14 October 2026)",
    note: "In Metro Manila, small retail and service businesses with up to 15 workers and agriculture have a lower rate (PHP 718). A further PHP 25 under Wage Order NCR-27 (to PHP 780 from 20 January 2027) is subject to pending court cases. Other regions' rates are set by their own wage boards.",
    hoursPerDay: 8,
    daysPerMonth: 26,
  },
  wageNote: "Minimum wages are set region by region by the Regional Tripartite Wages and Productivity Boards.",
  wageBasis: "Republic Act No. 6727 (Wage Rationalization Act)",
  places: ["Metro Manila (NCR)", "Cebu (Central Visayas)", "Davao (Davao Region)", "Remote, from home"],
  payExample: "PHP 40,000 per month, or PHP 800 per day",
  employee: [],
  employeeAbroad: "",
  contributions: "SSS, PhilHealth and Pag-IBIG",
  statutoryExtras: "13th-month pay",
  workPermit: "A foreign national needs an Alien Employment Permit from DOLE and a work visa.",
  contract: { hours: "", leave: "", contributions: "", probation: "", termination: "", disputes: "", contractorTax: "" },
  contractor: [],
  classificationBasis: "Four-fold test (selection, wages, dismissal, control)",
  privacy: { law: "Republic Act No. 10173 (Data Privacy Act of 2012)" },
  ip: { creatorOwns: true, basis: "Republic Act No. 8293 (Intellectual Property Code), s. 178", commissioned: "Copyright in commissioned work stays with the creator unless the contract assigns it." },
  exit: { asEmployee: "", basis: "", extra: [], taxDoc: null },
  recovery: { noticeName: "formal demand letter", forum: "a small claims case", points: [], demandTitle: "Final Demand Letter", legalEffect: "", delivery: "registered mail or courier, and email", sender: "lawyer" },
  received: { court: "", courtBasis: "", arbitrationBasis: "Republic Act No. 9285 (Alternative Dispute Resolution Act of 2004)", points: [] },
};

// ---------------------------------------------------------------- India

const IN: CountryLaw = {
  country: "India",
  currencyName: "INR",
  lawyer: "advocate",
  minWage: null,
  wageNote: "Under the Code on Wages, 2019 (in force from 21 November 2025), minimum wages now apply to every employee. Each state notifies its own rates by skill level and zone, and no state may go below the national floor wage. Check the current rate for the state where they work.",
  wageBasis: "Code on Wages, 2019",
  places: ["Bengaluru (Karnataka)", "Mumbai or Pune (Maharashtra)", "Delhi NCR", "Hyderabad (Telangana)", "Chennai (Tamil Nadu)", "Remote, from home"],
  payExample: "INR 60,000 per month",
  employee: [
    P("Labour codes", "The four labour codes are in force from 21 November 2025 and replace 29 older laws. Some central and state rules are still being notified, so check the current rules for your state.", "Code on Wages, 2019; Industrial Relations Code, 2020; Code on Social Security, 2020; OSH Code, 2020", "check"),
    P("Appointment letter", "Give every employee a written appointment letter setting out the job, pay and terms.", "Occupational Safety, Health and Working Conditions Code, 2020, s. 6", "required"),
    P("Wage structure", "Basic pay and dearness allowance must be at least 50% of total pay for computing gratuity, PF and other benefits; allowances above that are added back.", "Code on Wages, 2019, s. 2(y)", "required"),
    P("PF, ESI, gratuity and bonus", "Register with EPFO (12% employer and 12% employee on basic wages) once the establishment has 20 or more employees, and with ESIC (3.25% employer, 0.75% employee) for employees earning up to INR 21,000 a month. Gratuity is due after 5 years' service (1 year for fixed-term employees), and statutory bonus applies to eligible employees.", "Code on Social Security, 2020; Code on Wages, 2019", "required"),
    P("Shops and establishments registration", "Register under the state's Shops and Establishments Act and follow its working-hours, leave and holiday rules.", "State Shops and Establishments Act", "required"),
    P("Ending employment", "Follow the notice in the appointment letter. For a 'worker', retrenchment needs one month's notice (or pay) and compensation of 15 days' wages per completed year of service, and an establishment with 300 or more workers needs prior government permission. A non-compete after employment ends is generally unenforceable.", "Industrial Relations Code, 2020; Indian Contract Act, 1872, s. 27", "required"),
    P("Workplace harassment", "With 10 or more employees, set up an Internal Committee and a policy against sexual harassment.", "Sexual Harassment of Women at Workplace (Prevention, Prohibition and Redressal) Act, 2013", "required"),
  ],
  employeeAbroad: "A foreign company without an Indian entity can't register for PF and ESI or run Indian payroll itself. Most use an Indian subsidiary or an Employer of Record.",
  contributions: "PF and ESI",
  statutoryExtras: "gratuity and statutory bonus",
  workPermit: "A foreign national needs an employment visa.",
  contract: {
    hours: "Normal working hours are [hours and days], within the limits of the applicable Shops and Establishments Act and the OSH Code. Overtime is paid at twice the ordinary rate where the law requires.",
    leave: "The Employee is entitled to [number] days of paid annual leave, [number] days of sick and casual leave, national and festival holidays, and statutory maternity leave, as required by the applicable state law and the labour codes.",
    contributions: "The Employer contributes to the Employees' Provident Fund and, where applicable, the Employees' State Insurance scheme, and pays gratuity and statutory bonus where due, under the Code on Social Security, 2020 and the Code on Wages, 2019.",
    probation: "The Employee is on probation for [3 / 6] months, during which either party may end employment on [15] days' notice.",
    termination: "After probation, either party may end employment by giving [one / two / three] months' written notice or pay in lieu. The Employer may end employment for misconduct after a fair inquiry. Any retrenchment follows the Industrial Relations Code, 2020.",
    disputes: "Disputes are subject to the jurisdiction of the courts at [city], without prejudice to the remedies available under the labour codes.",
    contractorTax: "The Client deducts tax at source on the fees where the Income-tax Act requires it and issues the TDS certificate. If the Contractor is registered for GST, the Contractor's invoices include GST.",
  },
  contractor: [
    P("Contractor status in practice", "Indian courts look at control and supervision, integration into your business and who bears the financial risk. Under the labour codes 'employee' and 'worker' are defined broadly, so a long-term, full-time 'consultant' working under your direction may be an employee, owed PF, gratuity and notice.", "Code on Social Security, 2020, s. 2; control and integration tests", "check"),
    P("Tax deduction at source", "An Indian payer generally deducts TDS on professional or technical fees and on contract payments, and issues the TDS certificate. The contractor may need GST registration above the turnover threshold. The Income-tax Act, 2025 applies from 1 April 2026, with new section numbers.", "Income-tax Act, 2025; CGST Act, 2017", "check"),
  ],
  classificationBasis: "Control and integration tests",
  privacy: { law: "Digital Personal Data Protection Act, 2023 (Rules notified in November 2025, phasing in)" },
  ip: { creatorOwns: true, basis: "Copyright Act, 1957, ss. 17–19", commissioned: "Copyright in a contractor's work stays with the creator unless assigned in writing, and the assignment should state the rights, territory and term." },
  exit: {
    asEmployee: "If they are really an employee (a 'worker' under the Industrial Relations Code), ending the engagement may be a retrenchment requiring notice and compensation of 15 days' wages per year of service, and they could claim PF, gratuity and other dues.",
    basis: "Industrial Relations Code, 2020; Code on Social Security, 2020",
    extra: [],
    taxDoc: "Issue the TDS certificate (Form 16A or its equivalent under the Income-tax Act, 2025) for tax deducted on their fees.",
  },
  recovery: { noticeName: "legal notice (usually sent by an advocate)", forum: "mediation or a commercial court claim", points: [], demandTitle: "Legal Notice for Recovery of Outstanding Dues", legalEffect: "", delivery: "registered post with acknowledgement due, and email", sender: "advocate" },
  received: {
    court: "If you have been served with a suit, file your written statement within 30 days; in a commercial suit the court can extend this to 120 days at most, after which the right is lost.",
    courtBasis: "Code of Civil Procedure, 1908, Order VIII rule 1 (as amended by the Commercial Courts Act, 2015)",
    arbitrationBasis: "Arbitration and Conciliation Act 1996, s. 8",
    points: [],
  },
};

// ---------------------------------------------------------------- Singapore

const SG: CountryLaw = {
  country: "Singapore",
  currencyName: "SGD",
  lawyer: "advocate and solicitor",
  minWage: null,
  wageNote: "Singapore has no general minimum wage. Progressive Wage Model rates apply in covered sectors and occupations (such as cleaning, security, landscape, lift and escalator, waste management, retail, food services, administrators and drivers). If your company also employs foreign workers (Work Permit, S Pass or Employment Pass holders), MOM requires it to pay Progressive Wage Model wages to covered local employees and at least the Local Qualifying Salary to all other local employees: from 1 July 2026, S$1,800 gross a month for full-time employees (35 to 44 hours a week) or S$10.50 gross an hour for part-time employees (under 35 hours a week). MOM measures the Local Qualifying Salary on gross wages, so the basic salary alone does not decide it.",
  wageBasis: "Progressive Wage Model; MOM conditions for firms that hire foreign workers (Local Qualifying Salary from 1 July 2026, measured on gross wages; which allowances count is pending lawyer review)",
  places: ["At our office in Singapore", "Remote, from home", "Hybrid"],
  payExample: "SGD 5,000 per month",
  employee: [
    P("Written key employment terms", "Give the employee a written record of the Key Employment Terms no later than 14 days after the employee starts work (Employment Act 1968, s. 95A(2)); MOM lists the items to include, such as daily working hours, working days a week and the rest day. A written record that is incomplete or inaccurate is treated as not complying, whether or not the employer knew it was incomplete or inaccurate (s. 95A(5)): complete every [bracketed] placeholder in the sample contract before using it as the employee's Key Employment Terms. Section 95A applies to employees employed for at least a minimum period set by regulations; that period is pending lawyer review. For employees covered by the Employment Act, issue an itemised payslip with each salary payment (or within three working days of payment), and keep employment records and payslips for the latest two years (for a former employee, the last two years, kept for one year after they leave).", "Employment Act 1968, s. 95A; Employment (Employment Records and Pay Slips) Regulations", "required"),
    // Singapore MVP (Citizen and PR employees, and independent contractors): CPF, SDL and SHG wording checked against CPF Board pages
    // on 2026-12-16. Guidance only: GLD does not calculate CPF, SDL or SHG amounts. Not reviewed by a lawyer.
    P("CPF contributions", "For Singapore Citizen and PR employees whose total wages are above S$50 in a month, pay CPF contributions every month. CPF Board's rates from 1 January 2026, for monthly wages above S$750: age 55 and below, 17% from you and 20% from the employee; above 55 to 60, 16% and 18%; above 60 to 65, 12.5% and 12.5%; above 65 to 70, 9% and 7.5%; above 70, 7.5% and 5%. Rates for employees above 55 to 65 rise again from 1 January 2027 (above 55 to 60: 16.5% and 19%; above 60 to 65: 13% and 13%). Lower, phased-in rates apply to monthly wages up to S$750. Ordinary Wages attract CPF up to S$8,000 a month, and Additional Wages (such as bonuses) up to S$102,000 a year minus the Ordinary Wages subject to CPF. Use CPF Board's rate tables or contribution calculator for the amount: this checklist does not calculate it. You need a CPF Submission Number (CSN) to submit contributions. CPF Board's due date is the last day of the calendar month, and it takes enforcement action, including late payment interest of 1.5% a month from the day after the due date, against employers who fail to pay by the 14th of the following month. You may recover the employee's share when paying the employee's wages for the month.", "Central Provident Fund Act 1953; CPF Board contribution rate tables from 1 January 2026 and 1 January 2027", "required"),
    P("Skills Development Levy (SDL)", "Pay the Skills Development Levy for every employee working in Singapore: 0.25% of each employee's monthly total wages, at least S$2 (wages below S$800) and at most S$11.25 (wages above S$4,500). CPF Board collects SDL on behalf of the Skills and Workforce Development Agency.", "CPF Board guidance on the Skills Development Levy (statutory basis to be confirmed by a Singapore lawyer)", "required"),
    P("Self-help group contributions", "CPF Board expects employers to deduct self-help group contributions (CDAC, ECF, MBMF or SINDA Fund) from employees' wages. Which fund applies depends on the employee's race as shown on the NRIC or, for MBMF, on religion. GLD does not ask for race or religion and does not work out the amount: check the fund and amount in CPF Board's guidance. The contribution is deducted from the employee's wages; it is not a cost you pay. The sample contract lists it as a deduction from salary, with a placeholder. An employee who does not wish to contribute, or wants to contribute a different amount, can contact the self-help group.", "CPF Board guidance on contributions to self-help groups (legal basis, whether the deduction is mandatory, and whether it is a fixed deduction to list in the Key Employment Terms, to be confirmed by a Singapore lawyer)", "check"),
    // Step 4: thresholds use basic monthly salary (MOM, checked 2026-12-17). hiring.ts adds a line for the salary entered.
    P("Hours and overtime", "Part IV of the Employment Act (hours of work, overtime and rest days) covers a workman earning a basic monthly salary of S$4,500 or less, and an employee who is not a workman, and not in a managerial or executive position, earning a basic monthly salary of S$2,600 or less. Under the Employment Act, a workman includes someone engaged in manual labour (including an artisan or apprentice), someone other than clerical staff employed to operate or maintain vehicles used to transport passengers for hire or for commercial purposes, someone employed partly for manual labour and partly to supervise workmen in person, and roles listed in the Act's First Schedule; someone employed partly as a workman is treated as a workman unless their work as a workman never amounts to half or more of their working time in a salary period. Basic salary excludes overtime, bonuses, annual wage supplement, productivity incentive payments, reimbursements for special expenses and all allowances. Where Part IV applies: normal hours may not exceed 8 a day or 44 a week (9 a day for a week of 5 days or fewer, and other arrangements the Act allows); the employee may not work more than 6 consecutive hours without a break, or more than 12 hours in a day except in the circumstances the Act allows; overtime is paid at no less than 1.5 times the hourly basic rate and is limited to 72 hours a month; and the employee gets 1 rest day a week. Work on a rest day is paid at the rates in s. 37, which depend on whether the employee or you asked for the work and on how long it lasts. MOM's guidance indicates that managers and executives are outside Part IV: check how this applies to the role.", "Employment Act 1968, s. 2 (workman), s. 35 and Part IV, ss. 36–38 (the manager and executive wording, and how the workman definition applies to a role with mixed duties, are pending lawyer review)", "check"),
    P("Leave and holidays", "Annual and sick leave (Employment Act): paid annual leave starts at 7 days after 3 months' service and rises with service. Paid sick leave starts after 3 months' service: up to 14 days of outpatient sick leave and 60 days of hospitalisation leave (the 60 days include the 14), in full from 6 months' service and pro-rated before that. 11 paid public holidays. Medical consultation fees: MOM's guidance says that once the employee has served at least 3 months, you must pay for the medical consultation when the medical certificate is issued by a government doctor or dentist or one you have approved [legal source and conditions to be confirmed by a Singapore lawyer]. Parental leave (MOM guidance; each scheme has its own conditions, generally including a Singapore Citizen child and at least 3 months' service, so check MOM before relying on it): maternity leave of 16 weeks under the government-paid scheme (for the first and second child you pay the first 8 weeks and the government reimburses the last 8, within MOM's caps; for the third and later child the government reimburses all 16 weeks), or up to 12 weeks under the Employment Act where the government-paid scheme does not apply; 4 weeks of government-paid paternity leave for an eligible father; shared parental leave of 10 weeks for a child born on or after 1 April 2026 (6 weeks for a child born from 1 April 2025 to 31 March 2026), shared between the parents; and childcare leave of 6 days a year for a Singapore Citizen child under 7 under the government-paid scheme (you pay the first 3 days and the government reimburses the last 3, within MOM's caps), or 2 days a year under the Employment Act otherwise. For government-paid leave you pay the employee and claim reimbursement as MOM describes. Changes announced at the 2026 National Day Rally (such as more childcare leave and more government funding of maternity leave) are not yet in force: check MOM for the dates. Medical insurance is optional and does not replace these obligations.", "Employment Act 1968, ss. 88A–89; Holidays Act 1998; Child Development Co-Savings Act 2001 and MOM guidance on government-paid leave (the consultation-fee rule and the leave conditions are as described by MOM, pending lawyer review)", "required"),
    P("Ending employment", "Notice must be in writing, and the notice period must be the same for you and the employee. The notice period is the one in the contract; only if the contract has none does the Employment Act set it by length of service (1 day for less than 26 weeks, 1 week for 26 weeks to less than 2 years, 2 weeks for 2 to less than 5 years, and 4 weeks for 5 years or more). Either party may end the contract without notice, or without waiting for the notice to run, by paying salary in lieu of notice. A fixed-term contract ends when the term expires unless it is ended earlier under the Employment Act. A dismissal without just cause or for a discriminatory reason can be challenged as wrongful at the Tripartite Alliance for Dispute Management and the Employment Claims Tribunals. The Workplace Fairness Act 2025 is not yet in force: MOM and TAFEP say it is expected to take effect by end-2027. Until then, follow the Tripartite Guidelines on Fair Employment Practices (https://www.tal.sg/tafep/workplace-fairness). When the Act takes effect, employers will need to put in place a grievance-handling process, which TAFEP describes as documented.", "Employment Act 1968, ss. 9–11 and 14; Employment Claims Act 2016; Workplace Fairness Act 2025 (not yet in force; MOM and TAFEP guidance)", "required"),
  ],
  employeeAbroad: "A foreign company without a Singapore entity can't easily run CPF, tax filing (IR8A) and work passes. Most register a Singapore company or use an Employer of Record.",
  contributions: "CPF",
  statutoryExtras: "statutory leave",
  workPermit: "A foreign national needs an MOM work pass (Employment Pass or S Pass).",
  contract: {
    hours: "Normal working hours are [hours and days]. Where Part IV of the Employment Act 1968 applies, normal hours stay within the limits Part IV sets (generally up to 44 a week, or another arrangement Part IV permits), the Employee has 1 rest day a week, and overtime is paid at not less than 1.5 times the hourly basic rate. [Overtime: state the overtime rate of pay and, if different from the salary period, the overtime payment period. MOM's guidance allows these to be left out of the Key Employment Terms only for a professional, manager or executive (PME) to whom overtime pay does not apply.]",
    leave: "The Employee is entitled to [number] days of paid annual leave a year (not less than the Employment Act minimum), paid outpatient sick leave and hospitalisation leave from 3 months' service, and paid public holidays. After 3 months' service, the Employer pays for the medical consultation where the medical certificate is issued by a government doctor or dentist or one the Employer has approved [confirm the conditions with a Singapore lawyer]. Where eligible, the Employee is also entitled to maternity, paternity, shared parental and childcare leave under the Employment Act 1968 and the government-paid leave schemes, as MOM describes them [state the leave types and days that apply].",
    contributions: "Where the Employee is a Singapore citizen or permanent resident, the Employer makes CPF contributions as required by the Central Provident Fund Act 1953.",
    probation: "The Employee is on probation for [3 / 6] months, during which either party may end employment by giving [notice period during probation – the same for both parties] written notice or salary in lieu [to be confirmed by a Singapore lawyer].",
    termination: "After probation, either party may end employment by giving [notice period – the same for both parties] written notice, or by paying salary in lieu of notice (Employment Act 1968, s. 11). The notice period is the same for the Employer and the Employee (s. 10(2)). [State the notice period. Only if the contract states none does s. 10(3) of the Employment Act 1968 set it by length of service. Notice terms to be confirmed by a Singapore lawyer.] The Employer may dismiss for misconduct after due inquiry.",
    disputes: "The parties will first try to resolve any employment dispute through the Tripartite Alliance for Dispute Management. Claims within the jurisdiction of the Employment Claims Tribunals are heard by the Employment Claims Tribunals.",
    contractorTax: "The Contractor is responsible for the Contractor's own income tax and MediSave contributions as a self-employed person. If the Contractor is not tax resident in Singapore and performs services in Singapore, the Client withholds tax where the Income Tax Act 1947 requires it.",
  },
  contractor: [
    P("Contractor status in practice", "Singapore courts look at control, integration into your business, who provides equipment, who bears the financial risk and whether the person works on their own account. A genuine self-employed contractor is outside the Employment Act and CPF.", "Common law tests; MOM guidance on self-employed persons", "check"),
    P("Tax", "A Singapore-resident contractor handles their own income tax and MediSave contributions. If you pay a non-resident professional for services performed in Singapore, you may need to withhold tax (generally 15% of gross fees, or 24% of net income if they elect).", "Income Tax Act 1947, s. 45", "check"),
  ],
  classificationBasis: "Common law tests (control, integration, economic reality)",
  privacy: { law: "Personal Data Protection Act 2012 (PDPA)" },
  ip: { creatorOwns: true, basis: "Copyright Act 2021", commissioned: "Under the Copyright Act 2021, the creator generally owns commissioned work unless the contract says otherwise." },
  exit: {
    asEmployee: "If they are really an employee, the Employment Act's notice rules (or pay in lieu) apply, and a dismissal without just cause can be challenged as wrongful at TADM and the Employment Claims Tribunals.",
    basis: "Employment Act 1968, ss. 10–11 and 14",
    extra: [],
    taxDoc: null,
  },
  recovery: {
    noticeName: "letter of demand",
    forum: "a Small Claims Tribunals claim (up to S$20,000) or a Magistrate's Court claim",
    points: [
      P("Letter of demand and amicable resolution", "Send a letter of demand with a final date to pay. Before starting a court claim, the Rules of Court 2021 expect you to consider amicable resolution, including making an offer to settle; a party who unreasonably refuses can be penalised in costs.", "Rules of Court 2021, Order 5", "required"),
      P("Small Claims Tribunals", "Claims up to S$20,000 (S$30,000 if both parties agree in writing) can go to the Small Claims Tribunals, which are quick and where lawyers don't appear. The claim must be filed within 2 years.", "Small Claims Tribunals Act 1984", "check"),
      P("Courts", "Larger claims go to the Magistrate's Court (up to S$60,000) or the District Court (up to S$250,000).", "State Courts Act 1970", "check"),
      P("Statutory demand", "If a company owes an undisputed debt of S$15,000 or more, a statutory demand can be served; if it doesn't pay within 3 weeks, it is presumed unable to pay its debts, which supports a winding-up application.", "Insolvency, Restructuring and Dissolution Act 2018, s. 125", "check"),
      P("Interest", "Claim the contractual interest if agreed; otherwise the court can award interest, and judgment debts carry interest at 5.33% a year.", "Rules of Court 2021; Supreme Court Practice Directions", "check"),
      P("Time limit", "Contract claims must generally be brought within 6 years of the payment falling due.", "Limitation Act 1959, s. 6", "check"),
    ],
    demandTitle: "Letter of Demand",
    legalEffect: "We send this letter in an attempt to resolve the matter amicably before commencing proceedings, as the Rules of Court 2021 contemplate.",
    delivery: "registered post or courier, and email",
    sender: "advocate and solicitor",
  },
  received: {
    court: "If you have been served with an originating claim, file a notice of intention to contest within 14 days of service and a defence within 21 days after that, or the claimant can get judgment in default.",
    courtBasis: "Rules of Court 2021, Order 6",
    arbitrationBasis: "International Arbitration Act 1994, s. 6; Arbitration Act 2001, s. 6",
    points: [],
  },
};

// ---------------------------------------------------------------- Malaysia

const MY: CountryLaw = {
  country: "Malaysia",
  currencyName: "MYR",
  lawyer: "advocate and solicitor",
  minWage: {
    currency: "MYR",
    per: "month",
    headline: { match: /./, label: "Malaysia", amount: 1_700 },
    regions: [],
    lowest: { amount: 1_700, label: "nationwide" },
    basis: "Minimum Wages Order 2024, P.U.(A) 376/2024 (all employers from 1 August 2025)",
    note: "The hourly equivalent is RM8.72. Budget 2027 announced a rise to RM2,000 a month from June 2027 (micro, small and medium businesses with sales under RM50 million exempted); check whether it has been gazetted.",
    hoursPerDay: 8,
    daysPerMonth: 26,
  },
  wageNote: "The national minimum wage is RM1,700 a month.",
  wageBasis: "National Wages Consultative Council Act 2011; Minimum Wages Order 2024",
  places: ["Kuala Lumpur / Selangor", "Penang", "Johor", "Remote, from home"],
  payExample: "MYR 4,000 per month",
  employee: [
    P("Written contract", "A contract of service for more than one month must be in writing and include how it can be terminated.", "Employment Act 1955, ss. 10–11", "required"),
    P("EPF, SOCSO and EIS", "Register and contribute monthly: EPF (employer 13% for wages up to RM5,000 and 12% above; 2% for non-citizen employees since October 2025), SOCSO and the Employment Insurance System (about 0.2% each from employer and employee).", "Employees Provident Fund Act 1991; Employees' Social Security Act 1969; Employment Insurance System Act 2017", "required"),
    P("Hours and overtime", "Normal hours are up to 45 a week. Employees covered by the First Schedule (generally those earning up to RM4,000 a month) are paid overtime of at least 1.5 times the hourly rate.", "Employment Act 1955, ss. 60A and 60D (as amended in 2022)", "required"),
    P("Leave and holidays", "Paid annual leave of 8 to 16 days by length of service, 14 to 22 days' sick leave (plus up to 60 days in hospital), 11 paid public holidays, 98 days' maternity and 7 days' paternity leave.", "Employment Act 1955, ss. 37, 60A, 60D, 60E, 60F, 60FA", "required"),
    P("Ending employment", "Give the notice in the contract, or at least 4, 6 or 8 weeks by length of service. A dismissal without just cause or excuse can be challenged as unfair under section 20 of the Industrial Relations Act within 60 days (reinstatement or compensation). Termination benefits are due on redundancy for covered employees.", "Employment Act 1955, s. 12; Industrial Relations Act 1967, s. 20; Employment (Termination and Lay-Off Benefits) Regulations 1980", "required"),
  ],
  employeeAbroad: "A foreign company generally needs a Malaysian company (or an Employer of Record) to employ locally and register with EPF, SOCSO and the Inland Revenue Board.",
  contributions: "EPF, SOCSO and EIS",
  statutoryExtras: "statutory leave and termination benefits",
  workPermit: "A foreign national needs an Employment Pass or other work permit.",
  contract: {
    hours: "Normal working hours are [hours and days], not exceeding 45 hours a week. Overtime is paid at not less than the rates required by the Employment Act 1955 where it applies.",
    leave: "The Employee is entitled to paid annual leave, sick and hospitalisation leave, paid public holidays, and maternity or paternity leave of not less than the Employment Act 1955 minimums.",
    contributions: "The Employer makes contributions to the Employees Provident Fund, the Social Security Organisation (SOCSO) and the Employment Insurance System as required by law.",
    probation: "The Employee is on probation for [3 / 6] months, during which either party may end employment on [two weeks'] notice.",
    termination: "After probation, either party may end employment by giving [one / two / three] months' written notice or wages in lieu, and in any case not less than the notice required by section 12 of the Employment Act 1955. The Employer may dismiss for misconduct only after due inquiry.",
    disputes: "Employment disputes are dealt with under the Employment Act 1955 and the Industrial Relations Act 1967.",
    contractorTax: "The Contractor is responsible for the Contractor's own income tax and any SOCSO self-employment contributions. Where the Client must withhold tax on payments to a non-resident, it will do so.",
  },
  contractor: [
    P("Presumption of employment", "Under section 101C of the Employment Act, a worker is presumed to be an employee unless you prove otherwise where, for example, you control their manner or hours of work, they are part of your organisation, you provide their tools, they work only or mainly for you, or they are paid regularly. A 'contract for service' label doesn't override the facts.", "Employment Act 1955, s. 101C (from 1 January 2023)", "check"),
    P("Tax and social security", "A resident contractor handles their own income tax. Payments to a non-resident for services performed in Malaysia can attract withholding tax. Self-employed people in covered sectors must contribute to SOCSO's self-employment scheme.", "Income Tax Act 1967, s. 107A; Self-Employment Social Security Act 2017", "check"),
  ],
  classificationBasis: "Employment Act 1955, s. 101C",
  privacy: { law: "Personal Data Protection Act 2010 (as amended in 2024)" },
  ip: { creatorOwns: false, basis: "Copyright Act 1987, s. 26", commissioned: "For commissioned works, the Copyright Act generally treats copyright as transferred to the person who commissioned the work, but the contract should still assign it expressly." },
  exit: {
    asEmployee: "Under the section 101C presumption they may be treated as an employee. Ending it without just cause or excuse can then lead to an unfair dismissal claim under section 20 of the Industrial Relations Act, filed within 60 days, with reinstatement or compensation.",
    basis: "Employment Act 1955, s. 101C; Industrial Relations Act 1967, s. 20",
    extra: [],
    taxDoc: null,
  },
  recovery: {
    noticeName: "letter of demand",
    forum: "a small claims or Magistrates' Court claim",
    points: [
      P("Letter of demand", "Send a letter of demand, usually through a lawyer, giving a short final period (often 14 days) to pay. It is the normal first step and good evidence.", null, "required"),
      P("Courts", "Claims up to RM5,000 can use the small claims procedure in the Magistrates' Court without lawyers. Otherwise, the Magistrates' Court hears claims up to RM100,000 and the Sessions Court up to RM1,000,000.", "Subordinate Courts Act 1948; Rules of Court 2012, Order 93", "check"),
      P("Winding-up notice", "If a company doesn't pay an undisputed debt above RM50,000 within 21 days of a statutory notice of demand, it is presumed unable to pay its debts.", "Companies Act 2016, s. 466", "check"),
      P("Interest", "Claim the contractual interest if agreed; judgment debts usually carry interest at 5% a year.", "Rules of Court 2012, Order 42 rule 12", "check"),
      P("Time limit", "Contract claims must be brought within 6 years of the payment falling due.", "Limitation Act 1953, s. 6", "check"),
    ],
    demandTitle: "Letter of Demand",
    legalEffect: "This letter is a formal demand for payment. If payment is not made, we will take legal action without further notice.",
    delivery: "AR registered post or courier, and email",
    sender: "advocate and solicitor",
  },
  received: {
    court: "If you have been served with a writ, enter an appearance within 14 days of service and file a defence within 14 days after that, or the claimant can get judgment in default.",
    courtBasis: "Rules of Court 2012, Orders 12 and 18",
    arbitrationBasis: "Arbitration Act 2005, s. 10",
    points: [],
  },
};

// ---------------------------------------------------------------- Thailand

const TH: CountryLaw = {
  country: "Thailand",
  currencyName: "THB",
  lawyer: "lawyer",
  minWage: {
    currency: "THB",
    per: "day",
    headline: { match: /bangkok|krung thep/i, label: "Bangkok", amount: 400 },
    regions: [
      { match: /phuket|chon ?buri|pattaya|rayong|chachoengsao|samui/i, label: "Phuket, Chonburi, Rayong, Chachoengsao and Koh Samui", amount: 400 },
      { match: /nakhon pathom|nonthaburi|pathum thani|samut prakan|samut sakhon/i, label: "Nakhon Pathom, Nonthaburi, Pathum Thani, Samut Prakan and Samut Sakhon", amount: 372 },
    ],
    lowest: { amount: 337, label: "the lowest-paying provinces" },
    basis: "Wage Committee notifications on minimum wage rates (rates from 1 January 2025; Bangkok THB 400 from 1 July 2025)",
    note: "Rates differ by province, from THB 337 to THB 400 a day. Check the current Wage Committee notification for the province.",
    hoursPerDay: 8,
    daysPerMonth: 26,
  },
  wageNote: "Minimum wages are set by province, from THB 337 to THB 400 a day.",
  wageBasis: "Labour Protection Act B.E. 2541, s. 90",
  places: ["Bangkok", "Chonburi / Pattaya", "Phuket", "Chiang Mai", "Remote, from home"],
  payExample: "THB 30,000 per month",
  employee: [
    P("Written terms and work rules", "Put the employment terms in writing. With 10 or more employees, issue work rules in Thai and keep employee records.", "Labour Protection Act B.E. 2541, ss. 108 and 112", "required"),
    P("Social security", "Register the employee with the Social Security Office within 30 days. Employer and employee each contribute 5% of wages up to the wage ceiling (THB 15,000 a month, rising in stages from 2026), plus the employer's Workmen's Compensation Fund contribution.", "Social Security Act B.E. 2533; Workmen's Compensation Act B.E. 2537", "required"),
    P("Hours and overtime", "Normal hours are up to 8 a day and 48 a week. Overtime is paid at 1.5 times the hourly rate, and work on holidays at 2 to 3 times.", "Labour Protection Act B.E. 2541, ss. 23 and 61–63", "required"),
    P("Leave and holidays", "At least 13 public holidays, 6 days' paid annual leave after one year, up to 30 days' paid sick leave a year, 3 days' personal business leave and 120 days' maternity leave (45 paid by the employer).", "Labour Protection Act B.E. 2541, ss. 29–34 and 41", "required"),
    P("Ending employment and severance", "Give at least one pay period's notice or pay in lieu. After 120 days' service (including probation), statutory severance is due on termination: from 30 days' wages up to 400 days' wages after 20 years, unless the dismissal is for serious misconduct listed in the Act. Unfair dismissal claims go to the Labour Court.", "Labour Protection Act B.E. 2541, ss. 17, 118–119; Act on the Establishment of Labour Courts B.E. 2522, s. 49", "required"),
  ],
  employeeAbroad: "A foreign company without a Thai entity can't register as an employer with the Social Security Office or withhold Thai tax. Most use a Thai company or an Employer of Record.",
  contributions: "social security",
  statutoryExtras: "statutory severance",
  workPermit: "A foreign national needs a Non-Immigrant visa and a work permit.",
  contract: {
    hours: "Normal working hours are [hours and days], not exceeding 8 hours a day and 48 hours a week. Overtime and holiday work are paid at not less than the rates in the Labour Protection Act B.E. 2541.",
    leave: "The Employee is entitled to not less than 13 public holidays, [number] days of paid annual leave a year (not less than 6 days after one year of service), paid sick leave of up to 30 working days a year, personal business leave and maternity leave as provided by the Labour Protection Act B.E. 2541.",
    contributions: "The Employer registers the Employee with the Social Security Office and deducts and remits contributions as required by the Social Security Act B.E. 2533.",
    probation: "The Employee is on probation for [119] days. Statutory severance applies once service reaches 120 days, including probation.",
    termination: "Either party may end employment by giving written notice of at least one pay period before a pay date, or pay in lieu. On termination by the Employer, severance pay is paid as required by section 118 of the Labour Protection Act B.E. 2541, unless an exception in section 119 applies.",
    disputes: "Employment disputes are within the jurisdiction of the Labour Court.",
    contractorTax: "The Contractor is responsible for the Contractor's own income tax. Where the Client is required to withhold tax on the fees, it will do so and issue a withholding tax certificate.",
  },
  contractor: [
    P("Contractor status in practice", "Thai law distinguishes a hire of service (employment) from a hire of work (an agreed result). Control over working time and methods, payment by time and integration into your business point to employment.", "Civil and Commercial Code, ss. 575 and 587; Labour Protection Act B.E. 2541, s. 5", "check"),
    P("Withholding tax", "A Thai company paying a resident individual for services generally withholds 3% and gives a withholding tax certificate (50 Tawi). A foreign company with no Thai presence usually has no Thai withholding duty.", "Revenue Code, s. 50 bis; Revenue Department Order Tor.Por. 4/2528", "check"),
  ],
  classificationBasis: "Civil and Commercial Code, ss. 575 and 587",
  privacy: { law: "Personal Data Protection Act B.E. 2562 (2019)" },
  ip: { creatorOwns: false, basis: "Copyright Act B.E. 2537, ss. 9–10", commissioned: "For work created under a hire of work, the Copyright Act gives copyright to the hirer unless otherwise agreed, but the contract should still assign it expressly." },
  exit: {
    asEmployee: "If they are really an employee, ending the engagement needs notice of at least one pay period and statutory severance after 120 days' service (30 to 400 days' wages), and an unfair dismissal claim can follow at the Labour Court.",
    basis: "Labour Protection Act B.E. 2541, ss. 17 and 118; Act on the Establishment of Labour Courts B.E. 2522, s. 49",
    extra: [],
    taxDoc: "If your Thai company withheld tax on their fees, give them the withholding tax certificates (50 Tawi).",
  },
  recovery: {
    noticeName: "demand letter (notice under section 204 of the Civil and Commercial Code)",
    forum: "a small claims case (up to THB 300,000) or a civil claim",
    points: [
      P("Demand", "Send a written demand fixing a time to pay. Where no payment date was fixed, the debtor is in default only after the demand; where it was fixed, default is automatic but the demand is still good evidence.", "Civil and Commercial Code, s. 204", "required"),
      P("Interest", "Default interest is 5% a year (the 3% legal rate plus 2%), unless a different rate was validly agreed; a court can reduce an excessive penalty.", "Civil and Commercial Code, ss. 7 and 224 (as amended in 2021)", "check"),
      P("Small claims", "Claims up to THB 300,000 can use the small claims procedure, which is faster and has low court fees.", "Civil Procedure Code, ss. 189–193; Royal Decree on small claims", "check"),
      P("Time limit: watch out", "Claims by merchants and service providers for the price of goods or services are often time-barred after only 2 years (5 years where the goods or services were for the customer's own business; 10 years is the general rule). Check which period applies and act quickly.", "Civil and Commercial Code, ss. 193/30, 193/33 and 193/34", "risk"),
    ],
    demandTitle: "Demand Letter",
    legalEffect: "This letter is a demand under section 204 of the Civil and Commercial Code. If you fail to pay by the date above, you will be in default and liable for default interest and damages.",
    delivery: "registered mail with acknowledgement of receipt (EMS), and email",
    sender: "lawyer",
  },
  received: {
    court: "If you have been served with a summons and complaint, file an answer within 15 days of service, or the court can give judgment in default.",
    courtBasis: "Civil Procedure Code, s. 177",
    arbitrationBasis: "Arbitration Act B.E. 2545, s. 14",
    points: [],
  },
};

// ---------------------------------------------------------------- Vietnam

const VN: CountryLaw = {
  country: "Vietnam",
  currencyName: "VND",
  lawyer: "lawyer",
  minWage: {
    currency: "VND",
    per: "month",
    headline: { match: /ha ?noi|hanoi|ho chi minh|hcmc|saigon|sai gon|hai phong|dong nai|binh duong|thu duc|region i\b/i, label: "Region I (including Hanoi and Ho Chi Minh City urban districts)", amount: 5_310_000 },
    regions: [
      { match: /da ?nang|can tho|region ii\b/i, label: "Region II", amount: 4_730_000 },
    ],
    lowest: { amount: 3_700_000, label: "Region IV" },
    basis: "Decree No. 293/2025/ND-CP (from 1 January 2026)",
    note: "Regional rates: Region I VND 5,310,000, Region II VND 4,730,000, Region III VND 4,140,000 and Region IV VND 3,700,000 a month (hourly from VND 25,500 in Region I). A rise from 1 January 2027 has been proposed; check whether it has been adopted.",
    hoursPerDay: 8,
    daysPerMonth: 26,
  },
  wageNote: "Minimum wages are set for four regions, from VND 3,700,000 to VND 5,310,000 a month.",
  wageBasis: "Labour Code 2019, art. 91",
  places: ["Ho Chi Minh City", "Hanoi", "Da Nang", "Remote, from home"],
  payExample: "VND 25,000,000 per month",
  employee: [
    P("Written labour contract", "A labour contract must be in writing (paper or electronic) and is either indefinite-term or fixed-term of up to 36 months; after a second fixed-term contract, the next one must be indefinite.", "Labour Code 2019, arts. 13, 14 and 20", "required"),
    P("Social, health and unemployment insurance", "Register the employee for compulsory insurance: the employer pays about 21.5% of the insured salary (17.5% social, 3% health, 1% unemployment) and the employee 10.5%, plus the 2% trade union fee. Foreign employees are covered too, except for unemployment insurance.", "Law on Social Insurance 2024 (from 1 July 2025); Law on Health Insurance; Law on Employment; Law on Trade Unions", "required"),
    P("Probation", "Probation is limited by role: up to 180 days for enterprise managers, 60 days for jobs needing a college degree or higher, 30 days for intermediate-level jobs and 6 working days otherwise, at no less than 85% of the salary. No probation for contracts under one month.", "Labour Code 2019, arts. 24–27", "required"),
    P("Hours and overtime", "Normal hours are up to 8 a day and 48 a week. Overtime is paid at 150% on weekdays, 200% on rest days and 300% on public holidays, and is capped (generally 40 hours a month).", "Labour Code 2019, arts. 98, 105 and 107", "required"),
    P("Leave and holidays", "At least 12 days' paid annual leave (more with service and for some jobs), 11 public holidays including Tet, and 6 months' maternity leave paid by social insurance.", "Labour Code 2019, arts. 112, 113 and 139", "required"),
    P("Ending employment", "The employer may end a contract only on the grounds in the Labour Code, with notice of 45 days (indefinite contracts), 30 days (fixed-term of 12 to 36 months) or 3 working days (shorter). Severance of half a month's salary per year of service applies for periods not covered by unemployment insurance. Unlawful termination means reinstatement, back pay and at least 2 months' salary in compensation.", "Labour Code 2019, arts. 36, 41 and 46", "required"),
  ],
  employeeAbroad: "A foreign company without a Vietnamese entity can't sign labour contracts or register for insurance directly. Most use a Vietnamese company or a licensed Employer of Record.",
  contributions: "social, health and unemployment insurance",
  statutoryExtras: "severance",
  workPermit: "A foreign national needs a work permit (or an exemption) and a temporary residence card.",
  contract: {
    hours: "Normal working hours are [hours and days], not exceeding 8 hours a day and 48 hours a week. Overtime is paid at not less than the rates in Article 98 of the Labour Code 2019 and is subject to the legal limits.",
    leave: "The Employee is entitled to not less than 12 working days of paid annual leave a year, paid public holidays and the other leave provided by the Labour Code 2019.",
    contributions: "The Employer and the Employee participate in compulsory social, health and unemployment insurance as required by law, and the Employer deducts the Employee's contributions and personal income tax from the salary.",
    probation: "The Employee is on probation for [number] days, within the limit for the position under Article 25 of the Labour Code 2019, at [100]% of the salary.",
    termination: "Either party may end this contract only in the cases and with the notice provided by the Labour Code 2019. Severance or job-loss allowance is paid where required by law.",
    disputes: "Labour disputes are resolved through negotiation, labour mediation, the labour arbitration council or the People's Court, as provided by the Labour Code 2019.",
    contractorTax: "The Contractor is responsible for the Contractor's own personal income tax. Where the Client is required by Vietnamese law to withhold personal income tax on the fees, it will do so and issue a withholding certificate.",
  },
  contractor: [
    P("Recharacterisation as a labour contract", "Under article 13 of the Labour Code, any agreement for paid work under one party's management and supervision is a labour contract, whatever it is called. A 'service contract' with a freelancer who works under your direction can be treated as employment.", "Labour Code 2019, art. 13", "check"),
    P("Personal income tax", "A Vietnamese entity paying an individual without a labour contract generally withholds 10% personal income tax on payments of VND 2 million or more. A foreign company paying a Vietnam-based freelancer usually has no Vietnamese withholding duty; the freelancer declares their own income. Personal income tax rules are being revised, so check the current rules.", "Law on Personal Income Tax; Circular 111/2013/TT-BTC", "check"),
  ],
  classificationBasis: "Labour Code 2019, art. 13",
  privacy: { law: "Personal Data Protection Law 2025 (in force from 1 January 2026)" },
  ip: { creatorOwns: false, basis: "Law on Intellectual Property, art. 39", commissioned: "Under the Law on Intellectual Property, the organisation that commissioned the work generally owns the economic rights unless otherwise agreed, but the contract should still state it expressly." },
  exit: {
    asEmployee: "If the arrangement is really a labour contract (article 13), ending it without a lawful ground and the required notice is unlawful termination: reinstatement, back pay and compensation of at least 2 months' salary.",
    basis: "Labour Code 2019, arts. 13, 36 and 41",
    extra: [],
    taxDoc: "If your Vietnamese company withheld personal income tax on their fees, issue the withholding certificates.",
  },
  recovery: {
    noticeName: "formal demand letter",
    forum: "negotiation, then arbitration (if agreed) or the People's Court",
    points: [
      P("Demand and negotiation", "Send a written demand and try to negotiate. Commercial disputes are resolved by negotiation, mediation, commercial arbitration (only if agreed in writing) or the People's Court.", "Commercial Law 2005, art. 317; Law on Commercial Arbitration 2010", "required"),
      P("Late-payment interest", "For a commercial contract, unless otherwise agreed, interest runs at the average market rate for overdue loans. For a civil contract, the agreed rate applies (capped at 20% a year); if none was agreed, 10% a year.", "Commercial Law 2005, art. 306; Civil Code 2015, arts. 357 and 468", "check"),
      P("Time limit: watch out", "Commercial disputes must be brought within 2 years from when your rights were infringed; civil contract disputes within 3 years.", "Commercial Law 2005, art. 319; Civil Code 2015, art. 429", "risk"),
      P("Courts", "Simple claims with clear evidence can use the simplified procedure in the People's Court.", "Civil Procedure Code 2015, art. 317", "check"),
    ],
    demandTitle: "Formal Demand for Payment",
    legalEffect: "This letter is a formal demand for performance of the payment obligation under the contract and the Commercial Law 2005.",
    delivery: "registered post or courier, and email",
    sender: "lawyer",
  },
  received: {
    court: "After the People's Court notifies you that it has accepted a case, you have 15 days to submit your written response and evidence.",
    courtBasis: "Civil Procedure Code 2015, art. 199",
    arbitrationBasis: "Law on Commercial Arbitration 2010, art. 6",
    points: [
      P("Penalty and damages caps", "For commercial contracts, an agreed penalty for breach can't exceed 8% of the value of the breached obligation, and damages must be proved.", "Commercial Law 2005, arts. 301 and 302", "check"),
    ],
  },
};

// ---------------------------------------------------------------- Japan

const JP: CountryLaw = {
  country: "Japan",
  currencyName: "JPY",
  lawyer: "bengoshi (attorney)",
  minWage: {
    currency: "JPY",
    per: "hour",
    headline: { match: /tokyo/i, label: "Tokyo", amount: 1_280 },
    regions: [],
    lowest: { amount: 1_085, label: "Miyazaki" },
    basis: "Prefectural minimum wages, FY2026 revisions (Tokyo JPY 1,280 an hour from 1 October 2026; national weighted average JPY 1,177)",
    note: "Each prefecture sets its own hourly minimum wage, effective between October and December 2026. Check the rate for the prefecture where they work.",
    hoursPerDay: 8,
    daysPerMonth: 21,
  },
  wageNote: "Minimum wages are set by prefecture, as hourly rates (FY2026 national weighted average JPY 1,177).",
  wageBasis: "Minimum Wage Act",
  places: ["Tokyo", "Osaka", "Fukuoka", "Remote, from home"],
  payExample: "JPY 400,000 per month",
  employee: [
    P("Written working conditions", "At hiring, give a written notice of working conditions: contract term and renewal, place of work and duties (including the scope of any changes), hours, pay and termination.", "Labor Standards Act, art. 15", "required"),
    P("Social and labour insurance", "Enrol the employee in health insurance and employees' pension insurance (premiums shared roughly equally), employment insurance and workers' accident compensation insurance.", "Health Insurance Act; Employees' Pension Insurance Act; Employment Insurance Act; Industrial Accident Compensation Insurance Act", "required"),
    P("Hours and overtime", "Normal hours are up to 40 a week and 8 a day. Overtime needs a labour-management agreement (a '36 agreement') filed with the Labour Standards Inspection Office, and is paid at a premium of at least 25% (50% above 60 hours a month).", "Labor Standards Act, arts. 32, 36 and 37", "required"),
    P("Paid leave", "10 days' paid annual leave after 6 months (rising to 20), and you must make sure each employee takes at least 5 days a year.", "Labor Standards Act, art. 39", "required"),
    P("Rules of employment", "With 10 or more employees, prepare rules of employment and file them with the Labour Standards Inspection Office.", "Labor Standards Act, art. 89", "check"),
    P("Ending employment", "A dismissal is void unless it is objectively reasonable and socially appropriate. Give 30 days' notice or pay in lieu. A fixed-term employee whose contracts have been renewed beyond 5 years in total can ask to become indefinite-term.", "Labor Contract Act, arts. 16 and 18; Labor Standards Act, art. 20", "required"),
  ],
  employeeAbroad: "A foreign company without a Japanese company or registered branch generally can't enrol employees in social insurance itself. Most set up a kabushiki kaisha, godo kaisha or branch, or use an Employer of Record.",
  contributions: "health insurance, employees' pension and labour insurance",
  statutoryExtras: "paid annual leave",
  workPermit: "A foreign national needs a status of residence that allows the work.",
  contract: {
    hours: "Normal working hours are [hours and days], not exceeding 8 hours a day and 40 hours a week. Overtime and holiday work are subject to a labour-management agreement under Article 36 of the Labor Standards Act and are paid at not less than the statutory premium rates.",
    leave: "The Employee is entitled to paid annual leave under Article 39 of the Labor Standards Act (10 days after 6 months of continuous service, increasing with service), national holidays as set out in the rules of employment, and statutory childcare and family-care leave.",
    contributions: "The Employer enrols the Employee in health insurance, employees' pension insurance, employment insurance and workers' accident compensation insurance as required by law.",
    probation: "The Employee is on probation for [3] months. Dismissal during or at the end of probation must still be objectively reasonable and socially appropriate.",
    termination: "The Employer may dismiss the Employee only where it is objectively reasonable and socially appropriate, giving at least 30 days' notice or 30 days' average wages in lieu. The Employee may resign by giving [one month's] notice.",
    disputes: "The parties will try to resolve any dispute by consultation. The [Tokyo] District Court has exclusive jurisdiction at first instance, without prejudice to labour tribunal proceedings.",
    contractorTax: "The Client withholds income tax on the fees where the Income Tax Act requires it (generally 10.21% for individuals providing services such as writing, design or translation). The Contractor is responsible for the Contractor's other taxes and insurance.",
  },
  contractor: [
    P("Freelance Act", "When you engage an individual freelancer, the Freelance Act (in force from 1 November 2024) requires you to state the terms in writing or electronically (the work, the fee and the payment date), pay within 60 days of receiving the work, not cut the fee or reject work without cause, and take steps against harassment. For engagements of 6 months or more, give 30 days' notice before ending or not renewing.", "Act on Ensuring Proper Transactions Involving Specified Entrusted Business Operators (Freelance Act)", "required"),
    P("Contractor status in practice", "A worker is an employee under the Labor Standards Act if they work under your direction and supervision and are paid for their labour. Courts look at freedom to refuse work, control of time and place, whether someone else can do the work and who bears the costs.", "Labor Standards Act, art. 9", "check"),
    P("Withholding tax", "Fees to individuals for certain services (such as writing, design, translation and professional services) are subject to 10.21% withholding (20.42% on the part above JPY 1 million in one payment), and the payer files a payment record.", "Income Tax Act, art. 204", "check"),
  ],
  classificationBasis: "Labor Standards Act, art. 9",
  privacy: { law: "Act on the Protection of Personal Information (APPI)" },
  ip: { creatorOwns: true, basis: "Copyright Act, arts. 27, 28, 59 and 61", commissioned: "Copyright stays with the creator unless assigned. The assignment must expressly include the rights in articles 27 and 28 (adaptation and derivative works), and moral rights can't be assigned, so the contract should include an agreement not to exercise them." },
  exit: {
    asEmployee: "If they are really an employee, a dismissal must be objectively reasonable and socially appropriate, with 30 days' notice or pay in lieu.",
    basis: "Labor Contract Act, art. 16; Labor Standards Act, art. 20",
    extra: [],
    taxDoc: "Include the payments in the annual payment record (shiharai chōsho) where required.",
  },
  recovery: {
    noticeName: "demand by content-certified mail (naiyō shōmei yūbin)",
    forum: "a payment demand order, small-claims litigation (up to JPY 600,000) or a Summary Court claim",
    points: [
      P("Demand by content-certified mail", "Send the demand by content-certified mail with a delivery certificate. It proves what you demanded and when, and pauses the limitation period for 6 months.", "Civil Code, art. 150", "required"),
      P("Interest", "Unless a rate was agreed, statutory interest of 3% a year runs on late payments (the rate stays at 3% from April 2026).", "Civil Code, arts. 404 and 419", "check"),
      P("Quick court routes", "If the debt isn't disputed, a payment demand order (shiharai tokusoku) is a fast paper procedure. Claims up to JPY 600,000 can use small-claims litigation, usually decided in one hearing; Summary Courts hear claims up to JPY 1.4 million.", "Code of Civil Procedure, arts. 368 and 382", "check"),
      P("Time limit", "Claims generally expire 5 years after you knew you could claim (10 years at most).", "Civil Code, art. 166", "check"),
      P("If you are a freelancer or small supplier", "If your customer is a business that engaged you as a freelancer or subcontractor, the Freelance Act and the Subcontract Act (revised from 1 January 2026) require payment within 60 days of delivery, and you can report a breach to the Japan Fair Trade Commission.", "Freelance Act; Subcontract Act", "check"),
    ],
    demandTitle: "Notice of Demand for Payment",
    legalEffect: "This notice is sent by content-certified mail with a delivery certificate.",
    delivery: "content-certified mail with a delivery certificate",
    sender: "bengoshi (attorney)",
  },
  received: {
    court: "If you have been served with a complaint, file a written answer before the first oral hearing date in the summons. If you neither answer nor appear, the court can treat the claim as admitted.",
    courtBasis: "Code of Civil Procedure, arts. 158 and 159",
    arbitrationBasis: "Arbitration Act, art. 14",
    points: [
      P("Content-certified mail received", "If the notice came by content-certified mail, it may have started default interest and paused the limitation period. Reply in writing, ideally through a bengoshi.", "Civil Code, arts. 150 and 412", "check"),
    ],
  },
};

/** Singapore CPF rates for monthly wages above S$750, by CPF age band (employer %, employee %), as listed in the
 *  Singapore "CPF contributions" item. Source: CPF Board rate tables from 1 January 2026 and 1 January 2027. */
export const SG_CPF_BANDS: ReadonlyArray<{ band: string; text: string; next: string | null; y2026: [number, number]; y2027: [number, number] }> = [
  { band: "55 or below", text: "age 55 and below", next: "55th", y2026: [17, 20], y2027: [17, 20] },
  { band: "Above 55 to 60", text: "above 55 to 60", next: "60th", y2026: [16, 18], y2027: [16.5, 19] },
  { band: "Above 60 to 65", text: "above 60 to 65", next: "65th", y2026: [12.5, 12.5], y2027: [13, 13] },
  { band: "Above 65 to 70", text: "above 65 to 70", next: "70th", y2026: [9, 7.5], y2027: [9, 7.5] },
  { band: "Above 70", text: "above 70", next: null, y2026: [7.5, 5], y2027: [7.5, 5] },
];

export const COUNTRY_LAW: Record<string, CountryLaw> = { Philippines: PH, India: IN, Singapore: SG, Malaysia: MY, Thailand: TH, Vietnam: VN, Japan: JP };

export function countryLaw(country: string | null | undefined): CountryLaw | null {
  return (country && COUNTRY_LAW[country]) || null;
}

// ---------------------------------------------------------------- pay and minimum wage

export interface ParsedPay { amount: number; currency: string | null; per: "hour" | "day" | "week" | "month" | "year" | null }

const CURRENCIES: Array<[RegExp, string]> = [
  [/\bs\$|\bsgd\b|singapore dollars?/i, "SGD"],
  [/\bus\$|\busd\b|us dollars?/i, "USD"],
  [/\bphp|₱|\bpesos?\b/i, "PHP"],
  [/\bmyr\b|\brm ?\d|ringgit/i, "MYR"],
  [/\bthb\b|฿|\bbaht\b/i, "THB"],
  [/\bvnd\b|₫|\bdong\b|\bvnđ\b/i, "VND"],
  [/\bjpy\b|¥|\byen\b|円/i, "JPY"],
  [/\binr\b|₹|\brs\.? ?\d|rupees?/i, "INR"],
  [/\bgbp\b|£/i, "GBP"],
  [/\beur\b|€/i, "EUR"],
  [/\$/, "USD"],
];

/** "PHP 500/day", "₱18,000 a month", "USD 1,200 per month", "RM1700", "VND 5.3 million/month". */
export function parsePay(text: string | null | undefined): ParsedPay | null {
  if (!text) return null;
  const t = text.replace(/(\d),(?=\d{2},)/g, "$1").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const m = t.match(/(\d+(?:\.\d+)?)\s*(k|thousand|m|mn|million|lakh|lakhs|lac)?\b/i);
  if (!m) return null;
  let amount = Number(m[1]);
  const mult = (m[2] ?? "").toLowerCase();
  if (mult === "k" || mult === "thousand") amount *= 1_000;
  else if (mult === "m" || mult === "mn" || mult === "million") amount *= 1_000_000;
  else if (mult.startsWith("la")) amount *= 100_000;
  if (!(amount > 0)) return null;
  const currency = CURRENCIES.find(([re]) => re.test(text))?.[1] ?? null;
  const per = /\b(?:per |an |a |\/ ?)?(?:hour|hr|hrly|hourly)\b|\/ ?h\b/i.test(text) ? "hour"
    : /\b(?:per |a |\/ ?)?(?:day|daily)\b|\/ ?d\b/i.test(text) ? "day"
    : /\b(?:per |a |\/ ?)?(?:week|weekly|wk)\b/i.test(text) ? "week"
    : /\b(?:per |a |\/ ?)?(?:year|yearly|annual(?:ly)?|annum|p\.?a\.?|yr)\b|\bctc\b|\blpa\b/i.test(text) ? "year"
    : /\b(?:per |a |\/ ?)?(?:month|monthly|mo|mth|pm|p\.m\.)\b/i.test(text) ? "month"
    : null;
  return { amount, currency, per };
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 2 : 0 });
export const money = (currency: string, n: number) => `${currency} ${fmt(n)}`;

/** Converts an amount between pay periods using the country's working pattern. */
function convert(amount: number, from: NonNullable<ParsedPay["per"]>, to: MinWage["per"], w: MinWage): number {
  const perMonth = { hour: w.hoursPerDay * w.daysPerMonth, day: w.daysPerMonth, week: 52 / 12, month: 1, year: 1 / 12 }[from];
  const monthly = amount * perMonth;
  return to === "month" ? monthly : to === "day" ? monthly / w.daysPerMonth : monthly / (w.daysPerMonth * w.hoursPerDay);
}

export interface WageCheck {
  /** below: under the applicable (or every known) rate; maybe: under the main-city rate but the region's rate is unknown; ok; unknown: can't compare. */
  verdict: "below" | "maybe" | "ok" | "unknown";
  floor: string | null;
  where: string | null;
  payText: string;
  detail: string;
  basis: string;
}

/** Compares the pay the customer entered with the minimum wage for the place of work. */
export function checkMinimumWage(country: string | null, payText: string | null, place: string | null): WageCheck | null {
  const law = countryLaw(country);
  if (!law || !payText) return null;
  const pay = parsePay(payText);
  const w = law.minWage;
  if (!w) {
    // Singapore: no general minimum wage, but firms that also employ foreign workers must pay locals at least the LQS.
    if (country === "Singapore" && pay && (pay.currency === "SGD" || pay.currency === null)) {
      const monthly = pay.per && pay.per !== "month" ? pay.amount * ({ hour: 8 * 22, day: 22, week: 52 / 12, year: 1 / 12 } as Record<string, number>)[pay.per]! : pay.amount;
      const shown = `S$${pay.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}${pay.per ? ` ${pay.per === "hour" ? "an" : "a"} ${pay.per}` : ""}`;
      if (monthly < 1_800) return { verdict: "maybe", floor: "S$1,800 a month", where: "Local Qualifying Salary", payText, detail: `${law.wageNote} The pay you entered (${shown}) is below S$1,800: if your company employs foreign workers, check the employee's gross monthly wages, not just the basic salary, against the Local Qualifying Salary. Which allowances count towards gross wages is pending lawyer review.`, basis: law.wageBasis };
    }
    const unread = country === "Singapore" && !(pay && (pay.currency === "SGD" || pay.currency === null));
    return { verdict: "unknown", floor: null, where: null, payText, detail: unread ? `${law.wageNote} The salary you entered (${payText}) could not be confirmed as a monthly amount in SGD, so it has not been compared with the Local Qualifying Salary: verify the salary.` : law.wageNote, basis: law.wageBasis };
  }
  const placeText = place ?? "";
  const region = w.headline.match.test(placeText) ? w.headline : w.regions.find((r) => r.match.test(placeText)) ?? null;
  const unit = w.per === "hour" ? "an hour" : `a ${w.per}`;
  const floorOf = (r: { amount: number; upper?: number }) => r.upper ? `${w.currency} ${r.amount.toLocaleString("en-US")}–${r.upper.toLocaleString("en-US")} ${unit}` : `${money(w.currency, r.amount)} ${unit}`;
  const national = !w.regions.length && w.lowest?.amount === w.headline.amount;
  const target = region ?? w.headline;
  if (!pay) return { verdict: "unknown", floor: floorOf(target), where: target.label, payText, detail: `The minimum wage is ${floorOf(target)}${national ? " nationwide" : ` in ${target.label}`}. Give the pay with its currency and period (for example ${law.payExample}) so it can be checked.`, basis: w.basis };
  if (pay.currency && pay.currency !== w.currency) {
    return { verdict: "unknown", floor: floorOf(target), where: target.label, payText, detail: `The pay is in ${pay.currency}. Convert it to ${w.currency} at the current rate and check it is at least ${floorOf(target)}${national ? "" : ` (${target.label})`}. ${w.note}`, basis: w.basis };
  }
  // A bare amount ("RM1500") is read in the usual pay period for the country.
  const per = pay.per ?? w.per;
  const assumed = pay.per ? "" : ` (read as ${unit})`;
  const value = convert(pay.amount, per, w.per, w);
  const shown = per !== w.per ? ` (about ${money(w.currency, value)} ${unit})` : assumed;
  const said = `The pay you entered, ${payText}${shown},`;
  if (region) {
    const verdict = value < region.amount ? "below" : region.upper && value < region.upper ? "maybe" : "ok";
    return {
      verdict, floor: floorOf(region), where: region.label, payText,
      detail: verdict === "below" ? `${said} is below the ${national ? "national minimum wage" : "minimum wage"} of ${floorOf(region)}${national ? "" : ` for ${region.label}`}. ${w.note}`
        : verdict === "maybe" ? `${said} is below the higher rate in ${region.label}; check which rate applies where they will work. ${w.note}`
        : `${said} meets the ${national ? "national minimum wage" : "minimum wage"} of ${floorOf(region)}${national ? "" : ` for ${region.label}`}. ${w.note}`,
      basis: region.basis ?? w.basis,
    };
  }
  const known = [w.headline, ...w.regions.filter((r) => !w.regions.some((o) => o !== r && o.label.startsWith(r.label.split(",")[0]!) && o.upper))];
  const lowestKnown = w.lowest?.amount ?? Math.min(...known.map((r) => r.amount));
  if (value < lowestKnown) {
    return {
      verdict: "below", floor: `${money(w.currency, lowestKnown)} ${unit}`, where: w.lowest?.label ?? "every region listed", payText,
      detail: national ? `${said} is below the national minimum wage of ${floorOf(w.headline)}. ${w.note}`
        : w.lowest ? `${said} is below the minimum wage everywhere in ${country}: the lowest rate, in ${w.lowest.label}, is ${money(w.currency, w.lowest.amount)} ${unit}, and ${w.headline.label} is ${floorOf(w.headline)}. ${w.note}`
        : `${said} is below the minimum wage in ${known.map((r) => `${r.label.replace(/ \(.*$/, "")} (${floorOf(r)})`).join(" and ")}. ${w.note} Check the wage order for the region where they will work.`,
      basis: w.basis,
    };
  }
  if (value < w.headline.amount) return { verdict: "maybe", floor: floorOf(w.headline), where: w.headline.label, payText, detail: `${said} is below the minimum wage in ${w.headline.label} (${floorOf(w.headline)}). Whether it is lawful depends on the rate for the place where they will work. ${w.note}`, basis: w.headline.basis ?? w.basis };
  return { verdict: "ok", floor: floorOf(w.headline), where: w.headline.label, payText, detail: `${said} meets the minimum wage in ${w.headline.label} (${floorOf(w.headline)}). ${w.note}`, basis: w.headline.basis ?? w.basis };
}

// ---------------------------------------------------------------- sources, dates and comparison

/** When the figures and rules in these profiles were last checked against their sources. */
export const LAW_CHECKED_ON = "2026-12-15";
/** Countries whose profile was re-checked after LAW_CHECKED_ON. */
const LAW_CHECKED_ON_FOR: Record<string, string> = { Singapore: "2026-12-16" };
/** Items whose wording was re-checked later than their country's date. */
const TOPIC_CHECKED_ON: Record<string, Record<string, string>> = {
  Singapore: {
    "Hours and overtime": "2026-12-17", "Work injury compensation insurance": "2026-12-17", "Written key employment terms": "2026-12-17",
    // Step 7: re-checked against MOM, CPF Board and IRAS pages on 2026-12-17.
    "Progressive Wage Model and Local Qualifying Salary": "2026-12-17", "Salary payment": "2026-12-17", "CPF contributions": "2026-12-17",
    "Leave and holidays": "2026-12-17", "Employment income reporting to IRAS": "2026-12-17", "Tax clearance (Form IR21)": "2026-12-17",
    // Step 13: re-checked against SSO (Employment Act 1968), MOM, CPF Board, IRAS and TAFEP pages on 2026-12-17.
    "Ending employment": "2026-12-17", "Self-help group contributions": "2026-12-17",
  },
};

export interface LawSource { title: string; url: string }
type SourceKey = "wage" | "employment" | "salary" | "taxReporting" | "taxClearance" | "hours" | "injury" | "contributions" | "levy" | "selfHelp" | "permit" | "contractor" | "tax" | "privacy" | "ip" | "recovery" | "court";

/** Official or reputable sources per country and topic (URLs checked on LAW_CHECKED_ON). */
const SOURCES: Record<string, Partial<Record<SourceKey, LawSource>>> = {
  Philippines: {
    wage: { title: "NCR wage order NCR-28 takes effect (Philstar)", url: "https://www.philstar.com/headlines/2026/09/27/2559226/ncr-wage-hike-takes-effect" },
    employment: { title: "Labor Code of the Philippines (Lawphil)", url: "https://lawphil.net/statutes/presdecs/pd1974/pd_442_1974.html" },
    contributions: { title: "Social Security System", url: "https://www.sss.gov.ph/" },
    permit: { title: "Department of Labor and Employment", url: "https://www.dole.gov.ph/" },
    contractor: { title: "Labor Code of the Philippines (Lawphil)", url: "https://lawphil.net/statutes/presdecs/pd1974/pd_442_1974.html" },
    tax: { title: "Bureau of Internal Revenue", url: "https://www.bir.gov.ph/" },
    privacy: { title: "Data Privacy Act of 2012 (National Privacy Commission)", url: "https://privacy.gov.ph/data-privacy-act/" },
    ip: { title: "Intellectual Property Office of the Philippines", url: "https://www.ipophil.gov.ph/" },
    recovery: { title: "Supreme Court of the Philippines", url: "https://sc.judiciary.gov.ph/" },
    court: { title: "Supreme Court of the Philippines", url: "https://sc.judiciary.gov.ph/" },
  },
  India: {
    wage: { title: "Labour codes come into force (PIB)", url: "https://pib.gov.in/PressReleasePage.aspx?PRID=2192463" },
    employment: { title: "Ministry of Labour and Employment", url: "https://labour.gov.in/" },
    contributions: { title: "Employees' Provident Fund Organisation", url: "https://www.epfindia.gov.in/" },
    contractor: { title: "Labour codes come into force (PIB)", url: "https://pib.gov.in/PressReleasePage.aspx?PRID=2192463" },
    tax: { title: "Income Tax Department", url: "https://www.incometax.gov.in/" },
    privacy: { title: "Ministry of Electronics and IT (DPDP Act)", url: "https://www.meity.gov.in/" },
    ip: { title: "Copyright Office", url: "https://copyright.gov.in/" },
    recovery: { title: "MSME Samadhaan (delayed payments)", url: "https://samadhaan.msme.gov.in/" },
    court: { title: "India Code", url: "https://www.indiacode.nic.in/" },
  },
  Singapore: {
    wage: { title: "MOM: Local Qualifying Salary", url: "https://www.mom.gov.sg/employment-practices/progressive-wage-model/local-qualifying-salary" },
    salary: { title: "MOM: Paying salary", url: "https://www.mom.gov.sg/employment-practices/salary/paying-salary" },
    taxReporting: { title: "IRAS: Filing employee earnings (Form IR8A and appendices)", url: "https://www.iras.gov.sg/taxes/individual-income-tax/employers/filing-employee-earnings-(ir8a-appendix-8a-appendix-8b-ir8s)" },
    taxClearance: { title: "IRAS: Tax clearance for employees (IR21)", url: "https://www.iras.gov.sg/taxes/individual-income-tax/employers/tax-clearance-for-foreign-spr-employees-(ir21)/tax-clearance-for-employees" },
    employment: { title: "MOM: Employment Act", url: "https://www.mom.gov.sg/employment-practices/employment-act" },
    contributions: { title: "CPF Board: how much CPF contributions to pay", url: "https://www.cpf.gov.sg/employer/employer-obligations/how-much-cpf-contributions-to-pay" },
    hours: { title: "MOM: Hours of work, overtime and rest days", url: "https://www.mom.gov.sg/employment-practices/hours-of-work-overtime-and-rest-days" },
    injury: { title: "MOM: Work injury compensation insurance", url: "https://www.mom.gov.sg/workplace-safety-and-health/work-injury-compensation/work-injury-compensation-insurance" },
    levy: { title: "CPF Board: Skills Development Levy", url: "https://www.cpf.gov.sg/employer/employer-obligations/skills-development-levy" },
    selfHelp: { title: "CPF Board: contributions to self-help groups", url: "https://www.cpf.gov.sg/employer/employer-obligations/contributions-to-self-help-groups" },
    permit: { title: "MOM: Passes and permits", url: "https://www.mom.gov.sg/passes-and-permits" },
    contractor: { title: "MOM: Employment Act", url: "https://www.mom.gov.sg/employment-practices/employment-act" },
    tax: { title: "Inland Revenue Authority of Singapore", url: "https://www.iras.gov.sg/" },
    privacy: { title: "Personal Data Protection Commission", url: "https://www.pdpc.gov.sg/" },
    ip: { title: "Copyright Act 2021 (Singapore Statutes Online)", url: "https://sso.agc.gov.sg/Act/CA2021" },
    recovery: { title: "Singapore Courts: Small Claims Tribunals", url: "https://www.judiciary.gov.sg/civil/cases-eligible-small-claim" },
    court: { title: "Rules of Court 2021 (Singapore Statutes Online)", url: "https://sso.agc.gov.sg/SL/SCJA1969-S914-2021" },
  },
  Malaysia: {
    wage: { title: "Budget 2027: minimum wage to RM2,000 from June 2027 (NST)", url: "https://www.nst.com.my/amp/news/nation/2026/10/1551498/2027-budget-minimum-wage-raised-rm2000-june" },
    employment: { title: "Department of Labour Peninsular Malaysia", url: "https://jtksm.mohr.gov.my/" },
    contributions: { title: "Employees Provident Fund", url: "https://www.kwsp.gov.my/" },
    contractor: { title: "Department of Labour Peninsular Malaysia", url: "https://jtksm.mohr.gov.my/" },
    tax: { title: "Inland Revenue Board of Malaysia", url: "https://www.hasil.gov.my/" },
    privacy: { title: "Personal Data Protection Department", url: "https://www.pdp.gov.my/" },
    recovery: { title: "Office of the Chief Registrar, Federal Court of Malaysia", url: "https://www.kehakiman.gov.my/" },
    court: { title: "Office of the Chief Registrar, Federal Court of Malaysia", url: "https://www.kehakiman.gov.my/" },
  },
  Thailand: {
    wage: { title: "Thailand raises minimum wage for Bangkok (Tilleke & Gibbins)", url: "https://www.tilleke.com/insights/thailand-raises-minimum-wage-for-bangkok-and-certain-businesses-nationwide/" },
    employment: { title: "Ministry of Labour", url: "https://www.mol.go.th/" },
    contributions: { title: "Social Security Office", url: "https://www.sso.go.th/" },
    contractor: { title: "Ministry of Labour", url: "https://www.mol.go.th/" },
    tax: { title: "Revenue Department", url: "https://www.rd.go.th/" },
    privacy: { title: "Personal Data Protection Committee", url: "https://www.pdpc.or.th/" },
    ip: { title: "Department of Intellectual Property", url: "https://www.ipthailand.go.th/" },
    recovery: { title: "Small claims in Thailand (Thai Law Online)", url: "https://www.thailawonline.com/small-claims-in-thailand/" },
    court: { title: "Court of Justice", url: "https://www.coj.go.th/" },
  },
  Vietnam: {
    wage: { title: "Vietnam: regional minimum wage 2026 (Baker McKenzie)", url: "https://www.bakermckenzie.com/en/insight/publications/2026/03/vietnam-change-to-the-regional-minimum-wage-in-2026" },
    employment: { title: "National Database of Legal Documents", url: "https://vbpl.vn/" },
    contractor: { title: "National Database of Legal Documents", url: "https://vbpl.vn/" },
    tax: { title: "General Department of Taxation", url: "https://www.gdt.gov.vn/" },
    privacy: { title: "Government portal", url: "https://chinhphu.vn/" },
    ip: { title: "National Database of Legal Documents", url: "https://vbpl.vn/" },
    recovery: { title: "National Database of Legal Documents", url: "https://vbpl.vn/" },
    court: { title: "Supreme People's Court", url: "https://toaan.gov.vn/" },
  },
  Japan: {
    wage: { title: "MHLW: minimum wages by prefecture", url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/" },
    employment: { title: "e-Gov law search", url: "https://laws.e-gov.go.jp/" },
    contributions: { title: "Ministry of Health, Labour and Welfare", url: "https://www.mhlw.go.jp/" },
    contractor: { title: "Japan Fair Trade Commission (Freelance Act)", url: "https://www.jftc.go.jp/en/" },
    tax: { title: "National Tax Agency", url: "https://www.nta.go.jp/english/" },
    privacy: { title: "Personal Information Protection Commission", url: "https://www.ppc.go.jp/en/" },
    ip: { title: "Agency for Cultural Affairs: copyright", url: "https://www.bunka.go.jp/english/" },
    recovery: { title: "Ministry of Justice: statutory interest rate", url: "https://www.moj.go.jp/MINJI/minji07_00366.html" },
    court: { title: "Courts in Japan", url: "https://www.courts.go.jp/english/" },
  },
};

/** The topic of a checklist item decides which source it links to. */
function sourceKeyFor(topic: string): SourceKey {
  const t = topic.toLowerCase();
  if (/minimum wage|progressive wage model/.test(t)) return "wage";
  // Singapore-only topics (Step 7); no other country uses these titles.
  if (/^salary payment$/.test(t)) return "salary";
  if (/^employment income reporting to iras$/.test(t)) return "taxReporting";
  if (/^tax clearance \(form ir21\)$/.test(t)) return "taxClearance";
  if (/privacy|data,/.test(t)) return "privacy";
  if (/ownership|copyright|\bip\b|work product|their work/.test(t)) return "ip";
  if (/permit|right to work/.test(t)) return "permit";
  if (/skills development levy/.test(t)) return "levy";
  if (/work injury/.test(t)) return "injury";
  if (/^hours and overtime$/.test(t)) return "hours";
  if (/self-help group/.test(t)) return "selfHelp";
  if (/classification|presumption|contractor status|recharacteris|freelance act|really an employee|employment\?/.test(t)) return "contractor";
  if (/tax|withholding|bir/.test(t)) return "tax";
  if (/sss|philhealth|cpf|epf|socso|pf, esi|insurance|social|contribution/.test(t)) return "contributions";
  if (/court|deadline|summons|arbitration|dispute|penalty/.test(t)) return "court";
  if (/demand|interest|small claims|time limit|statutory demand|winding|debt|courts|msme|recovery|evidence|payment|invoice/.test(t)) return "recovery";
  return "employment";
}

export interface SourcedItem { topic: string; detail: string; status: string; basis: string | null; source?: LawSource | null; checked_on?: string | null; reverify?: boolean }

/**
 * Rules and figures checked longer ago than this are shown with a re-verify warning, never as
 * current (the freshness rule in docs/SG_LEGAL_AI_DESIGN.md: "older than 180 days ... re-verify").
 */
export const LAW_REVERIFY_AFTER_DAYS = 180;

/** Whether a check made on `checkedOn` (YYYY-MM-DD) is too old to present as current on `now`. */
export function needsReverification(checkedOn: string | null | undefined, now: Date): boolean {
  if (!checkedOn) return true;
  const t = Date.parse(`${checkedOn}T00:00:00Z`);
  return !Number.isFinite(t) || now.getTime() - t > LAW_REVERIFY_AFTER_DAYS * 86_400_000;
}

/** Adds a source link and the date the rules were checked to each checklist item, for the covered countries. */
export function attachSources<T extends SourcedItem>(country: string | null, items: T[], now: Date = new Date()): T[] {
  const s = country ? SOURCES[country] : undefined;
  if (!s) return items;
  return items.map((c) => {
    const src = s[sourceKeyFor(c.topic)] ?? s.employment ?? null;
    const checked = TOPIC_CHECKED_ON[country!]?.[c.topic] ?? LAW_CHECKED_ON_FOR[country!] ?? LAW_CHECKED_ON;
    if (!needsReverification(checked, now)) return { ...c, source: src, checked_on: checked };
    // An out-of-date point keeps its text but says plainly that it may no longer be current.
    const warning = ` Re-verify before relying on this: it was last checked against the official source on ${checked}, more than ${LAW_REVERIFY_AFTER_DAYS} days ago, and may be out of date.`;
    return { ...c, detail: c.detail.trimEnd() + warning, source: src, checked_on: checked, reverify: true };
  });
}

interface CompareFacts {
  severance: string; notice: string; contractorTest: string; demand: string; smallClaims: string; interest: string; limitation: string; courtAnswer: string;
}
const COMPARE: Record<string, CompareFacts> = {
  Philippines: {
    notice: "Just or authorised cause with due process; 30 days' notice to the employee and DOLE for an authorised cause",
    severance: "Separation pay for authorised causes (half a month to one month per year of service)",
    contractorTest: "Four-fold test, control above all",
    demand: "Formal demand letter (puts the debtor in delay)",
    smallClaims: "Small claims up to PHP 1,000,000",
    interest: "Legal interest 6% a year from demand, unless agreed",
    limitation: "10 years on a written contract, 6 years if oral",
    courtAnswer: "30 calendar days to file an answer",
  },
  India: {
    notice: "As the appointment letter says; for a 'worker', 1 month's notice for retrenchment",
    severance: "Retrenchment compensation of 15 days' wages per year (workers); gratuity after 5 years",
    contractorTest: "Control and integration; broad 'employee' definitions in the labour codes",
    demand: "Legal notice sent by an advocate",
    smallClaims: "No small claims track; commercial courts from INR 3 lakh; MSE Facilitation Council for registered micro and small suppliers",
    interest: "As agreed or as the court allows; MSMED Act interest at 3 times the bank rate for registered micro and small suppliers",
    limitation: "3 years",
    courtAnswer: "30 days for the written statement (120 days at most in commercial suits)",
  },
  Singapore: {
    notice: "As the contract says, or 1 day to 4 weeks by length of service",
    severance: "No statutory severance; retrenchment benefits by contract or tripartite guidelines",
    contractorTest: "Common law tests (control, integration, own account)",
    demand: "Letter of demand, and consider amicable resolution first",
    smallClaims: "Small Claims Tribunals up to S$20,000 (S$30,000 by consent)",
    interest: "As agreed; judgment debts 5.33% a year",
    limitation: "6 years",
    courtAnswer: "Notice of intention to contest in 14 days, defence 21 days after",
  },
  Malaysia: {
    notice: "As the contract says, or at least 4, 6 or 8 weeks by length of service",
    severance: "Termination benefits of 10 to 20 days' wages per year (covered employees)",
    contractorTest: "Presumption of employment under s. 101C",
    demand: "Letter of demand, usually through a lawyer",
    smallClaims: "Small claims procedure up to RM5,000",
    interest: "As agreed; judgment debts usually 5% a year",
    limitation: "6 years",
    courtAnswer: "Appearance in 14 days, defence 14 days after",
  },
  Thailand: {
    notice: "At least one pay period, or pay in lieu",
    severance: "30 to 400 days' wages after 120 days' service",
    contractorTest: "Hire of service vs hire of work; control and pay by time",
    demand: "Demand under s. 204 of the Civil and Commercial Code",
    smallClaims: "Small claims up to THB 300,000",
    interest: "Default interest 5% a year, unless agreed",
    limitation: "Often only 2 years for trade debts (10 years general)",
    courtAnswer: "15 days to file an answer",
  },
  Vietnam: {
    notice: "Lawful ground only, with 45, 30 or 3 days' notice by contract type",
    severance: "Half a month's salary per year not covered by unemployment insurance",
    contractorTest: "Any paid work under management is a labour contract (art. 13)",
    demand: "Formal demand, then negotiation",
    smallClaims: "Simplified procedure in the People's Court for clear, simple claims",
    interest: "Commercial: market overdue rate unless agreed; civil: agreed (max 20%) or 10% a year",
    limitation: "2 years for commercial disputes, 3 years for civil contracts",
    courtAnswer: "15 days after the court accepts the case",
  },
  Japan: {
    notice: "30 days' notice or pay; dismissal must be objectively reasonable",
    severance: "No statutory severance",
    contractorTest: "Direction and supervision (Labor Standards Act art. 9); Freelance Act for freelancers",
    demand: "Demand by content-certified mail (pauses limitation for 6 months)",
    smallClaims: "Small-claims litigation up to JPY 600,000; payment demand orders",
    interest: "Statutory rate 3% a year, unless agreed",
    limitation: "5 years from knowing you can claim (10 at most)",
    courtAnswer: "Written answer before the first hearing date",
  },
};

export interface CountryComparison {
  countries: string[];
  checked_on: string;
  sections: Array<{ title: string; rows: Array<{ label: string; values: string[] }> }>;
  sources: Array<{ country: string; scope: string | null; sources: LawSource[] }>;
  note: string;
}

/** Shown where a country's checked notes don't cover a row yet. */
export const NOT_IN_NOTES = "Not in our checked notes yet";

function profileCells(country: string): Record<CompareRow, string> {
  const l = COUNTRY_LAW[country]!;
  const f = COMPARE[country]!;
  return {
    wage: wageCell(l), contributions: l.contributions, extras: l.statutoryExtras, notice: f.notice, severance: f.severance, permit: l.workPermit,
    contractor: f.contractorTest, ip: l.ip.creatorOwns ? "The freelancer, unless assigned in writing" : "Generally the client who commissioned it, but assign it expressly", privacy: l.privacy.law,
    demand: f.demand, smallClaims: f.smallClaims, interest: f.interest, limitation: f.limitation, courtAnswer: f.courtAnswer,
  };
}

function checkedCells(country: string): Record<CompareRow, string> {
  const c = CHECKED_COMPARE[country]!;
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v ?? NOT_IN_NOTES])) as Record<CompareRow, string>;
}

function wageCell(law: CountryLaw): string {
  const w = law.minWage;
  if (!w) return law.country === "Singapore" ? "No general minimum wage (Local Qualifying Salary S$1,800 a month for firms with foreign workers; sector rates under the Progressive Wage Model)" : "Set by each state under the Code on Wages, 2019; check the state rate";
  const unit = w.per === "hour" ? "an hour" : `a ${w.per}`;
  const n = (x: number) => x.toLocaleString("en-US");
  if (!w.regions.length && w.lowest?.amount === w.headline.amount) return `${w.currency} ${n(w.headline.amount)} ${unit} nationwide`;
  if (w.lowest) return `${w.currency} ${n(w.lowest.amount)}–${n(w.headline.amount)} ${unit} by area (${w.headline.label.replace(/ \(.*$/, "")}: ${w.currency} ${n(w.headline.amount)})`;
  const parts = [w.headline, ...w.regions.filter((r) => r.upper)].map((r) => `${r.label.replace(/ \(.*$/, "").replace(/,.*$/, "")}: ${w.currency} ${n(r.amount)}${r.upper ? `–${n(r.upper)}` : ""} ${unit}`);
  return `${parts.join("; ")}; other regions set by their wage boards`;
}

/** Side-by-side rules for the covered countries. */
export function compareCountries(countries: string[]): CountryComparison {
  const profiled = (c: string) => !!(COUNTRY_LAW[c] && COMPARE[c]);
  const list = [...new Set(countries)].filter((c) => profiled(c) || CHECKED_COMPARE[c]);
  const cells = list.map((c) => (profiled(c) ? profileCells(c) : checkedCells(c)));
  const row = (label: string, key: CompareRow) => ({ label, values: cells.map((x) => x[key].charAt(0).toUpperCase() + x[key].slice(1)) });
  const checkedOn = (c: string) => (profiled(c) ? LAW_CHECKED_ON_FOR[c] ?? LAW_CHECKED_ON : CHECKED_NOTES[c]!.checked_on);
  const dates = [...new Set(list.map(checkedOn))].sort();
  const sourcesFor = (c: string): LawSource[] => {
    const all = profiled(c) ? Object.values(SOURCES[c] ?? {}) : CHECKED_NOTES[c]!.notes.map((n) => n.source);
    return [...new Map(all.map((s) => [s.url, s])).values()];
  };
  return {
    countries: list,
    checked_on: dates[0] ?? LAW_CHECKED_ON,
    sections: [
      { title: "Employing someone", rows: [
        row("Minimum wage", "wage"),
        row("Employer contributions", "contributions"),
        row("Statutory extras", "extras"),
        row("Ending employment", "notice"),
        row("Severance", "severance"),
        row("Foreign employee", "permit"),
      ] },
      { title: "Engaging a freelancer", rows: [
        row("Employee or freelancer?", "contractor"),
        row("Who owns their work", "ip"),
        row("Privacy law", "privacy"),
      ] },
      { title: "Unpaid invoices and legal notices", rows: [
        row("First step", "demand"),
        row("Small claims", "smallClaims"),
        row("Late-payment interest", "interest"),
        row("Time limit to sue", "limitation"),
        row("If you are sued", "courtAnswer"),
      ] },
    ],
    sources: list.map((c) => ({ country: c, scope: countryScope(c), sources: sourcesFor(c) })),
    note: `Figures and rules checked ${dates.length > 1 ? `between ${dates[0]} and ${dates[dates.length - 1]}` : `on ${dates[0] ?? LAW_CHECKED_ON}`}. Wage orders, rates and procedures change; confirm current figures with a local lawyer before you act. Not legal advice.`,
  };
}

// ---------------------------------------------------------------- notes for questions across countries

/** Which rules a country's notes describe, where that needs saying (e.g. federal rules; states differ). */
export function countryScope(country: string): string | null {
  return CHECKED_NOTES[country]?.scope ?? null;
}

/** One checked statement about a country's law, numbered so an answer can cite it. */
export interface CountryNote { id: string; topic: string; detail: string; basis: string | null; source: LawSource | null; checked_on: string; reverify: boolean }

/**
 * Everything GLD has checked about one country, as numbered notes ("N1", "N2", ...). Answers to a
 * customer's own question are built from these notes only. Empty for a country without a profile.
 */
export function countryNotes(country: string, now: Date = new Date()): CountryNote[] {
  const law = COUNTRY_LAW[country];
  if (!law) {
    // Countries without a full profile have a shorter set of checked notes.
    const checked = CHECKED_NOTES[country];
    if (!checked) return [];
    return checked.notes.map((n, i) => ({ id: `N${i + 1}`, topic: n.topic, detail: n.detail, basis: n.basis, source: n.source, checked_on: checked.checked_on, reverify: needsReverification(checked.checked_on, now) }));
  }
  const cf = COMPARE[country];
  const raw: { topic: string; detail: string; basis: string | null; key?: SourceKey }[] = [
    { topic: "Minimum wage", detail: law.wageNote, basis: law.wageBasis, key: "wage" },
    ...law.employee.map((p) => ({ topic: p.topic, detail: p.detail, basis: p.basis })),
    { topic: "Employer contributions", detail: law.contributions, basis: null, key: "contributions" },
    { topic: "Statutory extras", detail: law.statutoryExtras, basis: null },
    { topic: "Foreign employee: right to work", detail: law.workPermit, basis: null, key: "permit" },
    { topic: "Employing someone who works from abroad", detail: law.employeeAbroad, basis: null },
    ...law.contractor.map((p) => ({ topic: p.topic, detail: p.detail, basis: p.basis })),
    { topic: "Freelancer or employee: how it is decided", detail: law.classificationBasis, basis: null, key: "contractor" },
    { topic: "Privacy law", detail: law.privacy.law, basis: null, key: "privacy" },
    { topic: "Who owns a freelancer's work", detail: law.ip.commissioned, basis: law.ip.basis, key: "ip" },
    { topic: "Leaving a job", detail: law.exit.asEmployee, basis: law.exit.basis },
    ...law.exit.extra.map((p) => ({ topic: p.topic, detail: p.detail, basis: p.basis })),
    { topic: "Recovering unpaid money: where", detail: `${law.recovery.forum}. ${law.recovery.legalEffect}`, basis: null, key: "recovery" },
    ...law.recovery.points.map((p) => ({ topic: p.topic, detail: p.detail, basis: p.basis })),
    { topic: "If you are sued: court", detail: law.received.court, basis: law.received.courtBasis, key: "court" },
    ...law.received.points.map((p) => ({ topic: p.topic, detail: p.detail, basis: p.basis })),
    ...(cf
      ? [
          { topic: "Ending employment: in short", detail: cf.notice, basis: null },
          { topic: "Severance: in short", detail: cf.severance, basis: null },
          { topic: "Freelancer or employee: the test", detail: cf.contractorTest, basis: null, key: "contractor" as SourceKey },
          { topic: "Unpaid invoice: first step", detail: cf.demand, basis: null, key: "recovery" as SourceKey },
          { topic: "Small claims", detail: cf.smallClaims, basis: null, key: "recovery" as SourceKey },
          { topic: "Late-payment interest", detail: cf.interest, basis: null, key: "recovery" as SourceKey },
          { topic: "Time limit to sue", detail: cf.limitation, basis: null, key: "recovery" as SourceKey },
          { topic: "If you are sued: time to answer", detail: cf.courtAnswer, basis: null, key: "court" as SourceKey },
        ]
      : []),
  ];
  const sources = SOURCES[country] ?? {};
  const checkedFor = (topic: string) => TOPIC_CHECKED_ON[country]?.[topic] ?? LAW_CHECKED_ON_FOR[country] ?? LAW_CHECKED_ON;
  return raw
    .filter((r) => r.detail?.trim())
    .map((r, i) => {
      const checked = checkedFor(r.topic);
      return { id: `N${i + 1}`, topic: r.topic, detail: r.detail.trim(), basis: r.basis, source: sources[r.key ?? sourceKeyFor(r.topic)] ?? sources.employment ?? null, checked_on: checked, reverify: needsReverification(checked, now) };
    });
}

// ---------------------------------------------------------------- checking AI-written figures

export interface FigureWarning { found: string; expected: string; source: LawSource | null }

/**
 * Finds minimum-wage figures in AI-written text that don't match the checked country rules
 * (for example an old wage order), so they can be flagged or removed.
 */
export function checkFigures(country: string | null, text: string | null | undefined, ignore: number[] = []): FigureWarning[] {
  const law = countryLaw(country);
  const w = law?.minWage;
  if (!w || !text) return [];
  // Other checked figures that may legitimately appear with the headline rate.
  const extras: Record<string, number[]> = { Philippines: [718, 780], Malaysia: [2_000, 8.72], Japan: [1_177], Vietnam: [25_500] };
  const unit = w.per === "hour" ? "an hour" : `a ${w.per}`;
  const fmtR = (r: WageRegion) => `${w.currency} ${r.amount.toLocaleString("en-US")}${r.upper ? `–${r.upper.toLocaleString("en-US")}` : ""} ${unit} in ${r.label}`;
  const allKnown = [w.headline, ...w.regions].flatMap((r) => [r.amount, ...(r.upper ? [r.upper] : [])]);
  const hi = Math.max(...allKnown, ...(extras[law!.country] ?? []));
  const out: FigureWarning[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (!/minimum wage|min\.? wage|wage order|wage floor/i.test(sentence)) continue;
    // Which checked rate applies: the place named in the sentence, else the country's range.
    const national = !w.regions.length && w.lowest?.amount === w.headline.amount;
    const region = national ? w.headline : w.headline.match.test(sentence) ? w.headline : w.regions.find((r) => r.match.test(sentence)) ?? null;
    const re = /(?:PHP|₱|RM|MYR|THB|฿|VND|₫|JPY|¥|INR|₹|Rs\.?)\s?(\d[\d,]*(?:\.\d+)?)(?:\s?[–-]\s?(?:PHP|₱|RM|MYR|THB|฿|VND|₫|JPY|¥)?\s?(\d[\d,]*(?:\.\d+)?))?|(\d[\d,]*(?:\.\d+)?)\s?(?:pesos|ringgit|baht|dong|yen)/gi;
    for (const m of sentence.matchAll(re)) {
      const nums = [m[1], m[2], m[3]].filter(Boolean).map((n) => Number(n!.replace(/,/g, ""))).filter((n) => !ignore.includes(n));
      // Only figures of the right size for a wage (not salaries, fees or claim amounts).
      const relevant = nums.filter((n) => n >= (w.lowest?.amount ?? Math.min(...allKnown)) / 3 && n <= hi * 1.5);
      let wrong: number[] = [];
      if (region) {
        const ok = new Set([region.amount, ...(region.upper ? [region.upper] : []), ...(region === w.headline ? extras[law!.country] ?? [] : []), ...(w.lowest && national ? [w.lowest.amount] : [])]);
        wrong = relevant.filter((n) => !ok.has(n));
      } else if (w.lowest) {
        // No place named: only figures outside the country's whole range are certainly wrong.
        wrong = relevant.filter((n) => n < w.lowest!.amount || n > hi);
      }
      if (wrong.length) {
        const r = region ?? w.headline;
        out.push({ found: m[0].trim(), expected: region ? fmtR(r) : `${w.currency} ${w.lowest!.amount.toLocaleString("en-US")}–${w.headline.amount.toLocaleString("en-US")} ${unit}`, source: SOURCES[law!.country]?.wage ?? null });
      }
    }
  }
  return out;
}

/** Removes sentences with wrong minimum-wage figures from short AI-written text such as a question's "why". */
export function dropWrongFigures(country: string | null, text: string, ignore: number[] = []): string {
  if (!checkFigures(country, text, ignore).length) return text;
  return text.split(/(?<=[.!?])\s+/).filter((s) => !checkFigures(country, s, ignore).length).join(" ");
}
