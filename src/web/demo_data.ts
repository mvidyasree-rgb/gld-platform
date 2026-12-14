// Sample data for the local web UI. Companies, people and attorneys are fictional.
// Legal sources are short summaries of real provisions, for demonstration only:
// verify them before relying on them.

import type { AttorneyInput, FeeScheduleInput } from "../attorney_escalation/index.js";
import type { AdviceInput, DocumentInput } from "../doc_vault/index.js";
import type { LegalSourceInput } from "../research/index.js";

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Vault records; dates are relative to `today` so deadlines are always upcoming. */
export function demoVaultRecords(today: string): { documents: DocumentInput[]; advice: AdviceInput[] } {
  return {
    documents: [
      {
        title: "CloudCo master services agreement",
        entity: "Acme GmbH",
        country: "Germany",
        counterparty: "CloudCo Ltd",
        doc_type: "contract",
        effective_date: addDays(today, -700),
        expiry_date: addDays(today, 45),
        deadlines: [{ label: "Renewal notice due", date: addDays(today, 12), type: "renewal_notice" }],
        key_terms: ["auto-renewal", "liability cap 12 months fees", "data processing agreement"],
        summary: "Hosting services for HR systems. Renews automatically unless notice is given 30 days before expiry.",
        tags: ["vendor", "it"],
      },
      {
        title: "Mutual NDA with Beta Analytics",
        entity: "Acme Ltd",
        country: "United Kingdom",
        counterparty: "Beta Analytics plc",
        doc_type: "nda",
        effective_date: addDays(today, -200),
        expiry_date: addDays(today, 20),
        key_terms: ["3-year confidentiality", "English law"],
        summary: "Covers a data analytics pilot.",
        tags: ["nda"],
      },
      {
        title: "Data protection authority inquiry (complaint 2026-114)",
        entity: "Acme SAS",
        country: "France",
        doc_type: "regulator_correspondence",
        deadlines: [{ label: "Response to the authority", date: addDays(today, 5), type: "response" }],
        summary: "Request for information about a customer's access request.",
        tags: ["privacy", "regulator"],
      },
    ],
    advice: [
      {
        title: "Notice periods for long-serving staff",
        entity: "Acme GmbH",
        country: "Germany",
        source_type: "in_house_counsel",
        question: "Which notice period applies when we dismiss employees with long service?",
        advice: "The employer's notice period grows with length of service under § 622(2) BGB. Check the employment contract and any collective agreement for longer periods.",
        summary: "Extended employer notice applies after two years of service.",
        key_terms: ["notice period", "dismissal", "employee"],
        tags: ["employment"],
      },
      {
        title: "Breach notification process",
        entity: "Acme SAS",
        country: "France",
        source_type: "memo",
        advice: "Notify the data protection authority within 72 hours of becoming aware of a personal data breach, unless it is unlikely to result in a risk to individuals.",
        summary: "72-hour notification to the authority.",
        key_terms: ["data breach", "notification"],
        tags: ["privacy"],
      },
    ],
  };
}

export const DEMO_SOURCES: LegalSourceInput[] = [
  {
    id: "de.bgb.622",
    jurisdiction: "Germany",
    source_type: "statute",
    citation: "§ 622 BGB",
    title: "Notice periods for employment relationships",
    url: "https://www.gesetze-im-internet.de/bgb/__622.html",
    topics: ["employment.termination.notice"],
    summary: "The basic notice period is four weeks to the 15th or the end of a calendar month. The employer's notice period increases with length of service.",
    key_points: [
      "Basic notice for either party: four weeks to the 15th or the end of a calendar month.",
      "Employer notice rises with service, from one month after two years to seven months after twenty years.",
      "During an agreed probation of up to six months, notice is two weeks.",
    ],
    positions: [
      { aspect: "statutory_notice_basic", value: "4 weeks to the 15th or month end", summary: "Either party." },
      { aspect: "statutory_notice_max_employer", value: "7 months", summary: "After 20 years' service." },
    ],
    last_verified_on: "2026-10-01",
  },
  {
    id: "de.bgb.623",
    jurisdiction: "Germany",
    source_type: "statute",
    citation: "§ 623 BGB",
    title: "Written form for termination",
    topics: ["employment.termination.form"],
    summary: "Termination of employment by notice or agreement must be in writing; electronic form is excluded.",
    positions: [{ aspect: "termination_form", value: "Written form; electronic form excluded", summary: "Notice must be in writing." }],
    last_verified_on: "2026-10-01",
  },
  {
    id: "uk.era.86",
    jurisdiction: "United Kingdom",
    source_type: "statute",
    citation: "Employment Rights Act 1996, s.86",
    title: "Rights of employer and employee to minimum notice",
    url: "https://www.legislation.gov.uk/ukpga/1996/18/section/86",
    topics: ["employment.termination.notice"],
    summary: "After one month's service an employer must give at least one week's notice, rising by a week per complete year of service after two years, to a maximum of twelve weeks.",
    key_points: [
      "Employer minimum notice: one week after one month's service.",
      "From two years' service, one week per complete year, up to twelve weeks.",
      "Employee minimum notice: one week after one month's service.",
    ],
    positions: [
      { aspect: "statutory_notice_basic", value: "1 week", summary: "After one month's service." },
      { aspect: "statutory_notice_max_employer", value: "12 weeks", summary: "After 12 years' service." },
    ],
    last_verified_on: "2026-09-15",
  },
  {
    id: "uk.eta.1996",
    jurisdiction: "United Kingdom",
    source_type: "statute",
    citation: "Employment Tribunals Act 1996",
    title: "Employment tribunals",
    topics: ["litigation.employment_tribunal"],
    summary: "Employment tribunals hear statutory employment claims, including unfair dismissal.",
    last_verified_on: "2026-09-15",
  },
  {
    id: "fr.ct.l1234-1",
    jurisdiction: "France",
    source_type: "statute",
    citation: "Code du travail, art. L1234-1",
    title: "Préavis de licenciement",
    topics: ["employment.termination.notice"],
    summary: "On dismissal, the employee is entitled to one month's notice after six months to two years of service, and two months after two years, unless more favourable terms apply.",
    key_points: ["One month's notice for six months to two years of service.", "Two months' notice after two years of service."],
    positions: [
      { aspect: "statutory_notice_basic", value: "1 month", summary: "Six months to two years of service." },
      { aspect: "statutory_notice_max_employer", value: "2 months", summary: "After two years of service." },
    ],
    last_verified_on: "2026-11-02",
  },
  {
    id: "eu.gdpr.33",
    jurisdiction: "European Union",
    source_type: "regulation",
    citation: "Regulation (EU) 2016/679 (GDPR), art. 33",
    title: "Notification of a personal data breach to the supervisory authority",
    url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
    topics: ["data_protection.breach_notification"],
    summary: "The controller must notify the supervisory authority of a personal data breach without undue delay and, where feasible, within 72 hours of becoming aware of it, unless the breach is unlikely to result in a risk to individuals.",
    positions: [{ aspect: "breach_notification_deadline", value: "72 hours", summary: "Where feasible, after becoming aware." }],
    last_verified_on: "2026-08-01",
  },
  {
    id: "uk.ukgdpr.33",
    jurisdiction: "United Kingdom",
    source_type: "regulation",
    citation: "UK GDPR, art. 33",
    title: "Notification of a personal data breach to the Commissioner",
    topics: ["data_protection.breach_notification"],
    summary: "The controller must notify the Information Commissioner of a notifiable personal data breach without undue delay and, where feasible, within 72 hours of becoming aware of it.",
    positions: [{ aspect: "breach_notification_deadline", value: "72 hours", summary: "Where feasible, after becoming aware." }],
    last_verified_on: "2026-08-01",
  },
];

const avail = (open_tickets: number, max_open_tickets: number) => ({ status: "available" as const, open_tickets, max_open_tickets });

export const DEMO_ATTORNEYS: AttorneyInput[] = [
  { id: "att-becker", name: "Anna Becker", countries: ["Germany"], legal_areas: ["employment", "contracts"], languages: ["German", "English"], rating: 4.8, rating_count: 45, availability: avail(2, 10), sla_history: { tickets_completed: 60, on_time_rate: 0.95, avg_first_response_hours: 4 } },
  { id: "att-hoffmann", name: "Ben Hoffmann", countries: ["Germany"], legal_areas: ["employment", "litigation_regulatory", "privacy"], languages: ["German"], rating: 4.2, rating_count: 10, availability: avail(7, 10), sla_history: { tickets_completed: 20, on_time_rate: 0.8, avg_first_response_hours: 12 } },
  { id: "att-price", name: "Dan Price", countries: ["United Kingdom"], legal_areas: ["employment", "litigation_regulatory", "contracts"], languages: ["English"], rating: 4.5, rating_count: 20, availability: avail(1, 8), sla_history: { tickets_completed: 30, on_time_rate: 0.9, avg_first_response_hours: 6 } },
  { id: "att-moreau", name: "Claire Moreau", countries: ["France"], legal_areas: ["privacy", "litigation_regulatory", "employment"], languages: ["French", "English"], rating: 4.7, rating_count: 32, availability: avail(3, 8), sla_history: { tickets_completed: 41, on_time_rate: 0.93, avg_first_response_hours: 5 } },
  { id: "att-nolan", name: "Grace Nolan", countries: ["United Kingdom", "Ireland"], legal_areas: ["privacy", "intellectual_property", "contracts"], languages: ["English"], availability: avail(0, 6) },
];

export const DEMO_FEES: FeeScheduleInput = {
  entries: [
    { matter_type: "question_review", country: "*", currency: "EUR", base_fee_minor: 25_000, sla_hours: 72, includes: "Written answer to one question.", rush: { surcharge_percent: 50, sla_hours: 24 } },
    { matter_type: "question_review", country: "United Kingdom", currency: "GBP", base_fee_minor: 22_000, sla_hours: 72, includes: "Written answer to one question under UK law.", rush: { surcharge_percent: 50, sla_hours: 24 } },
    { matter_type: "document_review", country: "*", currency: "EUR", base_fee_minor: 40_000, sla_hours: 96, includes: "Review of one document with comments.", included_pages: 10, per_extra_page_minor: 2_000 },
    { matter_type: "contract_review", country: "*", currency: "EUR", base_fee_minor: 60_000, sla_hours: 120, includes: "Contract review with redlines.", included_pages: 10, per_extra_page_minor: 2_500, rush: { surcharge_percent: 40, sla_hours: 48 } },
    { matter_type: "drafting", country: "*", currency: "EUR", base_fee_minor: 50_000, sla_hours: 120, includes: "One document drafted from instructions." },
    { matter_type: "notice_response", country: "*", currency: "EUR", base_fee_minor: 75_000, sla_hours: 72, includes: "Assessment of the notice and a draft response.", rush: { surcharge_percent: 50, sla_hours: 24 } },
    { matter_type: "notice_response", country: "United Kingdom", currency: "GBP", base_fee_minor: 65_000, sla_hours: 72, includes: "Assessment of the notice and a draft response.", rush: { surcharge_percent: 50, sla_hours: 24 } },
    { matter_type: "consultation", country: "*", currency: "EUR", base_fee_minor: 30_000, sla_hours: 48, includes: "A 45-minute call with written notes." },
  ],
  tax_rates: { Germany: 19, "United Kingdom": 20, France: 20, Ireland: 23 },
};

export const DEMO_CONTRACT = `SOFTWARE SERVICES AGREEMENT between Acme GmbH (Customer) and CloudCo Ltd (Supplier).

1. Services
The Supplier shall provide the hosted platform and process personal data of the Customer's employees.

2. Fees and Payment
Invoices are payable within 14 days of the invoice date.

3. Term and Renewal
This Agreement shall automatically renew for successive one-year terms unless terminated with 30 days notice.

4. Indemnity
The Customer shall indemnify the Supplier against all claims arising from use of the platform.

5. Changes
The Supplier may amend these terms at any time by posting a notice.

6. Governing Law
This Agreement is governed by the laws of Germany.`;

/** Example inputs for each drafting template, shown in the UI. */
export function demoTemplateInputs(today: string): Record<string, { country: string; inputs: Record<string, unknown> }> {
  return {
    nda_mutual: {
      country: "United Kingdom",
      inputs: { party_a: { name: "Acme Ltd", address: "1 King Street, London" }, party_b: { name: "Beta Analytics plc" }, purpose: "Evaluating a data analytics partnership", effective_date: today },
    },
    employment_agreement_de: {
      country: "Germany",
      inputs: {
        employer: { name: "Acme GmbH", address: "Hauptstraße 1, Berlin" },
        employee: { name: "Jana Schmidt" },
        job_title: "Software Engineer",
        start_date: addDays(today, 30),
        place_of_work: "Berlin",
        salary: { amount: 72_000, period: "annual" },
        hours_per_week: 40,
        vacation_days: 28,
      },
    },
    employment_agreement_uk: {
      country: "United Kingdom",
      inputs: {
        employer: { name: "Acme Ltd", address: "1 King Street, London" },
        employee: { name: "Sam Lee" },
        job_title: "Data Analyst",
        start_date: addDays(today, 30),
        place_of_work: "London",
        salary: { amount: 52_000, period: "annual" },
        hours_per_week: 37.5,
        holiday_days: 28,
      },
    },
    notice_reply: {
      country: "United Kingdom",
      inputs: {
        our_party: { name: "Acme Ltd" },
        sender: { name: "Northwind Supplies Ltd" },
        notice_reference: "NS/2026/118",
        notice_date: addDays(today, -3),
        position: "dispute",
        points: ["The goods were delivered on time.", "No invoice is overdue."],
        contact_name: "Priya Shah",
      },
    },
  };
}

export function demoWorkflowInputs(): Record<string, unknown> {
  return {
    vendor_contract_review: {
      contract_title: "CloudCo SaaS agreement",
      counterparty: "CloudCo Ltd",
      entity: "Acme GmbH",
      country: "Germany",
      contract_text: DEMO_CONTRACT,
      contract_value: { amount: 150_000, currency: "EUR" },
    },
    employee_offboarding: {
      employee_name: "Jana Schmidt",
      country: "Germany",
      written_notice_sent: true,
      final_pay_calculated: true,
      equipment_returned: false,
      data_access_revoked: false,
    },
  };
}

export interface IntakeSampleDocument {
  id: string;
  label: string;
  title: string;
  document_type: "contract" | "court_notice" | "regulator_notice" | "demand_letter";
  /** Intake defaults that go with the document. */
  country: string;
  entity: string;
  question: string;
  /** For contracts: drives the contract review step. */
  contract_type?: "vendor";
  counterparty?: string;
  text: string;
}

/** Fictional documents a requester can attach at intake. */
export const DEMO_INTAKE_DOCUMENTS: IntakeSampleDocument[] = [
  {
    id: "cloudco_contract",
    label: "Vendor contract to sign (CloudCo, Germany)",
    title: "CloudCo SaaS agreement",
    document_type: "contract",
    country: "Germany",
    entity: "Acme GmbH",
    question: "Can we sign this cloud software agreement with CloudCo as it stands?",
    contract_type: "vendor",
    counterparty: "CloudCo Ltd",
    text: DEMO_CONTRACT,
  },
  {
    id: "tribunal_claim",
    label: "Employment tribunal claim (United Kingdom)",
    title: "Tribunal claim: J. Doe v Acme Ltd",
    document_type: "court_notice",
    country: "United Kingdom",
    entity: "Acme Ltd",
    question: "We received an employment tribunal claim from a former employee alleging unfair dismissal. What should we do?",
    text: `EMPLOYMENT TRIBUNAL: NOTICE OF CLAIM

Claimant: J. Doe
Respondent: Acme Ltd
Case number: 0000000/2026 (sample)

The claimant alleges unfair dismissal and failure to pay notice pay following the termination of their employment.
The respondent must submit a response within 28 days of the date this notice was sent. If no response is received, a judgment may be issued without a hearing.

This is a fictional document for testing.`,
  },
  {
    id: "dpa_letter",
    label: "Data protection authority letter (France)",
    title: "Authority request for information, complaint 2026-114",
    document_type: "regulator_notice",
    country: "France",
    entity: "Acme SAS",
    question: "The data protection authority has asked how we handled a customer's access request. How should we respond?",
    text: `Data protection authority: request for information

To: Acme SAS
Reference: complaint 2026-114 (sample)

We have received a complaint from a customer who says their request for access to personal data was not answered.
Please explain within 30 days how you handled the request, and provide your procedure for responding to access requests.

This is a fictional document for testing.`,
  },
  {
    id: "demand_letter",
    label: "Supplier demand letter (United Kingdom)",
    title: "Northwind Supplies demand for payment",
    document_type: "demand_letter",
    country: "United Kingdom",
    entity: "Acme Ltd",
    question: "A supplier's lawyers demand payment of two invoices under our supply contract within 14 days and threaten proceedings. Do we have to pay?",
    text: `Dear Sirs,

Northwind Supplies Ltd v Acme Ltd: invoices NS-1182 and NS-1190

Our client demands payment of GBP 48,300 within 14 days, failing which it will issue proceedings without further notice.

This is a fictional document for testing.`,
  },
];
