// Rich sample fixtures for `npm run web`: a fuller vault, more legal sources, a larger
// attorney network, sample contracts for review, and matters at every lifecycle stage.
//
// Companies, people, attorneys, matters and documents are fictional. Legal sources are
// short summaries of real provisions for demonstration only: verify them against the
// official text before relying on them.
//
// This builds on the basic demo data in demo_data.ts, which the tests use unchanged.

import type { Actor, AttorneyInput, EscalationService, LegalArea, MatterType, OpinionInput, ServiceLevel, TicketSource } from "../attorney_escalation/index.js";
import type { AdviceInput, DocVault, DocumentInput } from "../doc_vault/index.js";
import type { ContractType } from "../draft_review/index.js";
import type { LegalSourceInput } from "../research/index.js";
import { DEMO_ATTORNEYS, DEMO_CONTRACT, DEMO_SOURCES, demoVaultRecords } from "./demo_data.js";
import type { ProposalDesk } from "./proposals.js";

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export type FixtureSet = "basic" | "rich";

// ---------------------------------------------------------------- doc_vault

/** The basic vault plus documents and advice across Germany, the UK, France and Ireland. */
export function richVaultRecords(today: string): { documents: DocumentInput[]; advice: AdviceInput[] } {
  const basic = demoVaultRecords(today);
  return {
    documents: [
      ...basic.documents,
      {
        title: "Employment contract: Jana Schmidt",
        entity: "Acme GmbH",
        country: "Germany",
        doc_type: "employment_contract",
        effective_date: addDays(today, -1_450),
        key_terms: ["Software Engineer", "40 hours a week", "28 vacation days", "notice per § 622 BGB"],
        summary: "Permanent contract with a six-month probation period, long since completed.",
        tags: ["employment", "engineering"],
      },
      {
        title: "Works agreement on remote working",
        entity: "Acme GmbH",
        country: "Germany",
        doc_type: "policy",
        effective_date: addDays(today, -400),
        expiry_date: addDays(today, 330),
        deadlines: [{ label: "Start renegotiation with the works council", date: addDays(today, 60), type: "review" }],
        key_terms: ["works council", "up to three remote days a week", "equipment allowance"],
        summary: "Agreed with the works council; it lapses unless renewed.",
        tags: ["employment", "works_council"],
      },
      {
        title: "Office lease: Hauptstraße 1, Berlin",
        entity: "Acme GmbH",
        country: "Germany",
        counterparty: "Spree Immobilien GmbH",
        doc_type: "contract",
        effective_date: addDays(today, -1_100),
        expiry_date: addDays(today, 725),
        deadlines: [{ label: "Break option notice deadline", date: addDays(today, 95), type: "break_option" }],
        key_terms: ["break option after year four", "indexed rent", "six months' notice"],
        summary: "Headquarters lease with one tenant break option.",
        tags: ["real_estate"],
      },
      {
        title: "Northwind Supplies framework agreement",
        entity: "Acme Ltd",
        country: "United Kingdom",
        counterparty: "Northwind Supplies Ltd",
        doc_type: "contract",
        effective_date: addDays(today, -520),
        expiry_date: addDays(today, 210),
        deadlines: [{ label: "Price review window closes", date: addDays(today, 25), type: "price_review" }],
        key_terms: ["30-day payment terms", "annual price review", "English law"],
        summary: "Supply of office consumables. Two invoices are currently disputed.",
        tags: ["vendor", "procurement"],
      },
      {
        title: "Tribunal claim: R. Patel v Acme Ltd",
        entity: "Acme Ltd",
        country: "United Kingdom",
        counterparty: "R. Patel",
        doc_type: "court_filing",
        deadlines: [{ label: "Tribunal response (ET3) due", date: addDays(today, 18), type: "response" }],
        key_terms: ["unfair dismissal", "notice pay", "employment tribunal"],
        summary: "Former warehouse supervisor claims unfair dismissal and unpaid notice pay. Handled by external counsel.",
        tags: ["litigation", "employment"],
      },
      {
        title: "UK employee handbook 2026",
        entity: "Acme Ltd",
        country: "United Kingdom",
        doc_type: "policy",
        effective_date: addDays(today, -300),
        key_terms: ["disciplinary procedure", "grievance procedure", "holiday booking"],
        summary: "Non-contractual policies for UK staff.",
        tags: ["employment", "policy"],
      },
      {
        title: "Payroll services agreement with PayFlow SAS",
        entity: "Acme SAS",
        country: "France",
        counterparty: "PayFlow SAS",
        doc_type: "contract",
        effective_date: addDays(today, -260),
        expiry_date: addDays(today, 105),
        deadlines: [{ label: "Non-renewal notice due", date: addDays(today, 15), type: "renewal_notice" }],
        key_terms: ["processor terms (GDPR art. 28)", "payroll data", "French law"],
        summary: "Outsourced payroll; PayFlow processes employee personal data on Acme's behalf.",
        tags: ["vendor", "privacy"],
      },
      {
        title: "Record of processing activities",
        entity: "Acme SAS",
        country: "France",
        doc_type: "policy",
        effective_date: addDays(today, -90),
        deadlines: [{ label: "Annual review of the record", date: addDays(today, 275), type: "review" }],
        key_terms: ["GDPR art. 30", "HR data", "customer data"],
        summary: "Lists processing activities, purposes and retention periods.",
        tags: ["privacy"],
      },
      {
        title: "Dublin office lease",
        entity: "Acme Ireland Ltd",
        country: "Ireland",
        counterparty: "Liffey Property DAC",
        doc_type: "contract",
        effective_date: addDays(today, -800),
        expiry_date: addDays(today, 1_025),
        deadlines: [{ label: "Rent review", date: addDays(today, 40), type: "rent_review" }],
        key_terms: ["five-yearly rent review", "upward-only"],
        summary: "Lease of the Dublin sales office.",
        tags: ["real_estate"],
      },
      {
        title: "ACME trade mark licence to Acme Ireland",
        entity: "Acme Ireland Ltd",
        country: "Ireland",
        counterparty: "Acme GmbH",
        doc_type: "license",
        effective_date: addDays(today, -700),
        expiry_date: addDays(today, 30),
        deadlines: [{ label: "Licence renewal", date: addDays(today, 30), type: "renewal" }],
        key_terms: ["intra-group licence", "royalty-free", "EU trade mark"],
        summary: "Intra-group licence of the ACME word mark.",
        tags: ["ip", "intra_group"],
      },
    ],
    advice: [
      ...basic.advice,
      {
        title: "Standard terms in vendor contracts",
        entity: "Acme GmbH",
        country: "Germany",
        source_type: "external_counsel",
        question: "Can a supplier's standard terms let it change the contract on its own?",
        advice: "Under § 307 BGB, standard business terms are ineffective if they unreasonably disadvantage the other party contrary to good faith. Unilateral change clauses without a valid reason and a right to terminate are a common example. Negotiate a mutual change procedure instead.",
        summary: "Unilateral change clauses in standard terms are often ineffective.",
        key_terms: ["standard terms", "unilateral change", "vendor"],
        tags: ["contracts"],
      },
      {
        title: "Qualifying period for unfair dismissal (UK)",
        entity: "Acme Ltd",
        country: "United Kingdom",
        source_type: "in_house_counsel",
        question: "When can an employee bring an ordinary unfair dismissal claim?",
        advice: "Employees generally need two years' continuous employment to claim ordinary unfair dismissal (Employment Rights Act 1996, s.108). Automatically unfair reasons, such as whistleblowing, need no qualifying period. Check whether a change to the qualifying period has come into force before relying on this.",
        summary: "Two years' service for ordinary unfair dismissal; exceptions apply.",
        key_terms: ["unfair dismissal", "qualifying period", "employee"],
        tags: ["employment"],
      },
      {
        title: "Late payment interest on supplier invoices",
        entity: "Acme Ltd",
        country: "United Kingdom",
        source_type: "memo",
        advice: "Unless the contract provides a substantial remedy, suppliers can claim statutory interest at 8% above the Bank of England base rate on late commercial invoices, plus fixed compensation per invoice, under the Late Payment of Commercial Debts (Interest) Act 1998.",
        summary: "Statutory interest of 8% over base rate on late B2B payments.",
        key_terms: ["late payment", "invoices", "interest"],
        tags: ["contracts", "finance"],
      },
      {
        title: "Handling subject access requests",
        entity: "Acme SAS",
        country: "France",
        source_type: "in_house_counsel",
        question: "How fast must we answer a customer's request for access to their data?",
        advice: "Respond without undue delay and within one month of receipt (GDPR art. 12(3)). The period can be extended by two further months for complex or numerous requests, if the requester is told within the first month. Log every request and the response date.",
        summary: "One month to respond; extendable by two months with notice.",
        key_terms: ["access request", "personal data", "deadline"],
        tags: ["privacy"],
      },
      {
        title: "Probation and dismissal in Ireland",
        entity: "Acme Ireland Ltd",
        country: "Ireland",
        source_type: "external_counsel",
        advice: "The Unfair Dismissals Acts generally apply after twelve months' continuous service, so most probationary dismissals fall outside them. Fair procedures still matter, and claims on other grounds, such as discrimination, need no minimum service.",
        summary: "Twelve months' service for most unfair dismissal claims.",
        key_terms: ["probation", "dismissal", "employee"],
        tags: ["employment"],
      },
    ],
  };
}

// ---------------------------------------------------------------- research

export const RICH_SOURCES: LegalSourceInput[] = [
  ...DEMO_SOURCES,
  {
    id: "de.bgb.307",
    jurisdiction: "Germany",
    source_type: "statute",
    citation: "§ 307 BGB",
    title: "Review of standard business terms (Inhaltskontrolle)",
    url: "https://www.gesetze-im-internet.de/bgb/__307.html",
    topics: ["contracts.standard_terms"],
    summary: "Provisions in standard business terms are ineffective if, contrary to good faith, they unreasonably disadvantage the other party. An unreasonable disadvantage may also arise from a provision that is not clear and comprehensible.",
    key_points: ["Applies to pre-formulated terms used for many contracts.", "Unclear terms can themselves be an unreasonable disadvantage."],
    last_verified_on: "2026-10-01",
  },
  {
    id: "de.kschg.1",
    jurisdiction: "Germany",
    source_type: "statute",
    citation: "§ 1 KSchG",
    title: "Socially unjustified dismissals",
    url: "https://www.gesetze-im-internet.de/kschg/__1.html",
    topics: ["employment.termination.unfair_dismissal"],
    summary: "A dismissal is invalid if it is not socially justified: it must be based on the employee's person, conduct or urgent operational requirements. Protection applies after six months' employment, in businesses with more than ten employees (§ 23 KSchG).",
    positions: [{ aspect: "unfair_dismissal_qualifying_period", value: "6 months", summary: "Businesses with more than ten employees." }],
    last_verified_on: "2026-10-01",
  },
  {
    id: "uk.era.108",
    jurisdiction: "United Kingdom",
    source_type: "statute",
    citation: "Employment Rights Act 1996, s.108",
    title: "Qualifying period of employment",
    url: "https://www.legislation.gov.uk/ukpga/1996/18/section/108",
    topics: ["employment.termination.unfair_dismissal"],
    summary: "The right not to be unfairly dismissed generally requires two years' continuous employment. Many automatically unfair reasons are exempt from the qualifying period.",
    positions: [{ aspect: "unfair_dismissal_qualifying_period", value: "2 years", summary: "Exceptions for automatically unfair reasons." }],
    last_verified_on: "2026-09-15",
    upcoming_change: {
      effective_date: "2027-01-01",
      summary: "The Employment Rights Act 2025 is expected to reduce the qualifying period to six months. Verify the commencement date before relying on either period.",
      citation: "Employment Rights Act 2025",
    },
  },
  {
    id: "uk.late_payment.1998",
    jurisdiction: "United Kingdom",
    source_type: "statute",
    citation: "Late Payment of Commercial Debts (Interest) Act 1998",
    title: "Statutory interest on late commercial payments",
    url: "https://www.legislation.gov.uk/ukpga/1998/20",
    topics: ["contracts.payment.late_payment"],
    summary: "Implies a term into business-to-business contracts for the supply of goods or services that late payments carry statutory interest at 8% above the Bank of England base rate, plus a fixed sum of compensation per debt, unless the contract provides a substantial remedy.",
    key_points: ["Interest: 8% above the reference base rate.", "Fixed compensation of £40, £70 or £100, depending on the size of the debt."],
    last_verified_on: "2026-09-15",
  },
  {
    id: "ie.mnte.1973",
    jurisdiction: "Ireland",
    source_type: "statute",
    citation: "Minimum Notice and Terms of Employment Act 1973, s.4",
    title: "Minimum notice to be given by employer",
    topics: ["employment.termination.notice"],
    summary: "After 13 weeks' continuous service, the employer must give at least one week's notice, rising with service: two weeks from two years, four weeks from five years, six weeks from ten years and eight weeks from fifteen years.",
    positions: [
      { aspect: "statutory_notice_basic", value: "1 week", summary: "13 weeks to two years of service." },
      { aspect: "statutory_notice_max_employer", value: "8 weeks", summary: "After fifteen years' service." },
    ],
    last_verified_on: "2026-11-02",
  },
  {
    id: "ie.uda.1977",
    jurisdiction: "Ireland",
    source_type: "statute",
    citation: "Unfair Dismissals Act 1977",
    title: "Unfair dismissal",
    topics: ["employment.termination.unfair_dismissal"],
    summary: "Employees generally need twelve months' continuous service to claim unfair dismissal. Complaints go to the Workplace Relations Commission within six months of dismissal, extendable to twelve months for reasonable cause.",
    positions: [{ aspect: "unfair_dismissal_qualifying_period", value: "12 months", summary: "Exceptions apply, e.g. pregnancy or trade union membership." }],
    last_verified_on: "2026-11-02",
  },
  {
    id: "fr.ct.l1234-9",
    jurisdiction: "France",
    source_type: "statute",
    citation: "Code du travail, art. L1234-9",
    title: "Indemnité de licenciement",
    topics: ["employment.termination.severance"],
    summary: "An employee on a permanent contract who is dismissed, other than for serious misconduct, is entitled to statutory severance after eight months' uninterrupted service with the employer.",
    last_verified_on: "2026-11-02",
  },
  {
    id: "eu.gdpr.12",
    jurisdiction: "European Union",
    source_type: "regulation",
    citation: "Regulation (EU) 2016/679 (GDPR), art. 12(3)",
    title: "Time limit for responding to data subject requests",
    url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
    topics: ["data_protection.data_subject_rights.access"],
    summary: "The controller must act on a data subject's request without undue delay and within one month of receipt. The period may be extended by two further months where necessary, if the data subject is told within the first month.",
    positions: [{ aspect: "access_request_deadline", value: "1 month (+2 months if complex)", summary: "Extension must be notified within the first month." }],
    last_verified_on: "2026-08-01",
  },
  {
    id: "eu.gdpr.15",
    jurisdiction: "European Union",
    source_type: "regulation",
    citation: "Regulation (EU) 2016/679 (GDPR), art. 15",
    title: "Right of access by the data subject",
    url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
    topics: ["data_protection.data_subject_rights.access"],
    summary: "Data subjects may obtain confirmation of whether their personal data is processed, a copy of the data, and information including the purposes, recipients, retention period and source.",
    last_verified_on: "2026-08-01",
  },
  {
    id: "eu.gdpr.28",
    jurisdiction: "European Union",
    source_type: "regulation",
    citation: "Regulation (EU) 2016/679 (GDPR), art. 28",
    title: "Processor",
    url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
    topics: ["data_protection.processors"],
    summary: "Processing by a processor must be governed by a contract that sets out the subject matter, duration, nature and purpose of processing, and requires the processor to act only on documented instructions, keep data confidential and secure, and assist the controller.",
    last_verified_on: "2026-08-01",
  },
  {
    id: "uk.ukgdpr.12",
    jurisdiction: "United Kingdom",
    source_type: "regulation",
    citation: "UK GDPR, art. 12(3)",
    title: "Time limit for responding to data subject requests",
    topics: ["data_protection.data_subject_rights.access"],
    summary: "Requests must be answered without undue delay and within one month of receipt, extendable by two further months for complex or numerous requests.",
    positions: [{ aspect: "access_request_deadline", value: "1 month (+2 months if complex)", summary: "Same structure as the EU GDPR." }],
    last_verified_on: "2026-08-01",
  },
];

// ---------------------------------------------------------------- attorney network

const avail = (open_tickets: number, max_open_tickets: number) => ({ status: "available" as const, open_tickets, max_open_tickets });

export const RICH_ATTORNEYS: AttorneyInput[] = [
  ...DEMO_ATTORNEYS,
  { id: "att-schulz", name: "Lena Schulz", countries: ["Germany"], legal_areas: ["privacy", "intellectual_property", "contracts"], languages: ["German", "English"], rating: 4.6, rating_count: 28, availability: avail(4, 10), sla_history: { tickets_completed: 35, on_time_rate: 0.91, avg_first_response_hours: 6 } },
  { id: "att-walsh", name: "Owen Walsh", countries: ["United Kingdom"], legal_areas: ["privacy", "employment"], languages: ["English", "Welsh"], rating: 4.3, rating_count: 14, availability: avail(2, 6), sla_history: { tickets_completed: 18, on_time_rate: 0.89, avg_first_response_hours: 8 } },
  { id: "att-dubois", name: "Marc Dubois", countries: ["France"], legal_areas: ["contracts", "intellectual_property", "general"], languages: ["French", "English"], rating: 4.4, rating_count: 19, availability: avail(1, 8), sla_history: { tickets_completed: 22, on_time_rate: 0.86, avg_first_response_hours: 7 } },
  { id: "att-keane", name: "Siobhán Keane", countries: ["Ireland"], legal_areas: ["employment", "contracts", "litigation_regulatory"], languages: ["English", "Irish"], rating: 4.9, rating_count: 37, availability: avail(2, 8), sla_history: { tickets_completed: 44, on_time_rate: 0.97, avg_first_response_hours: 3 } },
  { id: "att-fischer", name: "Tobias Fischer", countries: ["Germany", "Ireland"], legal_areas: ["general", "contracts"], languages: ["German", "English"], availability: { status: "unavailable", open_tickets: 0, max_open_tickets: 6 }, sla_history: { tickets_completed: 9, on_time_rate: 1, avg_first_response_hours: 10 } },
];

// ---------------------------------------------------------------- draft_review sample contracts

export interface SampleContract {
  id: string;
  label: string;
  title: string;
  country: string;
  contract_type: ContractType;
  counterparty: string;
  entity: string;
  text: string;
}

export const SAMPLE_CONTRACTS: SampleContract[] = [
  {
    id: "cloudco_saas",
    label: "Risky SaaS agreement (CloudCo, Germany)",
    title: "CloudCo SaaS agreement",
    country: "Germany",
    contract_type: "vendor",
    counterparty: "CloudCo Ltd",
    entity: "Acme GmbH",
    text: DEMO_CONTRACT,
  },
  {
    id: "payflow_payroll",
    label: "Payroll processor agreement (PayFlow, France)",
    title: "PayFlow payroll services agreement",
    country: "France",
    contract_type: "vendor",
    counterparty: "PayFlow SAS",
    entity: "Acme SAS",
    text: `PAYROLL SERVICES AGREEMENT between Acme SAS (Customer) and PayFlow SAS (Provider).

1. Services
The Provider shall run monthly payroll and process personal data of the Customer's employees on the Customer's documented instructions.

2. Data Protection
The Provider acts as processor under Article 28 GDPR, keeps the data confidential, applies appropriate security measures, assists the Customer with data subject requests and deletes the data at the end of the services.

3. Fees and Payment
Invoices are payable within 30 days of the invoice date.

4. Liability
Each party's total liability is limited to the fees paid in the twelve months before the claim.

5. Term and Renewal
This Agreement shall automatically renew for successive one-year terms unless terminated with 90 days notice.

6. Governing Law
This Agreement is governed by the laws of France.`,
  },
  {
    id: "liffey_facilities",
    label: "Balanced facilities agreement (Ireland)",
    title: "Facilities management agreement",
    country: "Ireland",
    contract_type: "vendor",
    counterparty: "Liffey Facilities Ltd",
    entity: "Acme Ireland Ltd",
    text: `FACILITIES MANAGEMENT AGREEMENT between Acme Ireland Ltd (Customer) and Liffey Facilities Ltd (Supplier).

1. Services
The Supplier shall provide cleaning and maintenance services at the Customer's Dublin office.

2. Fees and Payment
Invoices are payable within 30 days of the invoice date.

3. Liability
Each party's total liability is limited to the fees paid in the twelve months before the claim.

4. Term
This Agreement runs for an initial term of two years. Either party may terminate this Agreement for convenience on 60 days written notice.

5. Changes
Changes to this Agreement are effective only if agreed in writing by both parties.

6. Governing Law
This Agreement is governed by the laws of Ireland.`,
  },
];

// ---------------------------------------------------------------- matters at every lifecycle stage

interface MatterScenario {
  /** Hours before "now" that the matter was opened. */
  opened_hours_ago: number;
  quote: { matter_type: MatterType; country: string; legal_area: LegalArea; service_level?: ServiceLevel; page_count?: number };
  client: { id: string; name: string; entity: string };
  title: string;
  question: string;
  sources?: TicketSource[];
  /** null leaves the matter unassigned. */
  attorney_id: string | null;
  /** Steps after opening, each `after_hours` after the previous one. */
  steps: Array<
    | { after_hours: number; do: "start" }
    | { after_hours: number; do: "message"; from: "client" | "attorney"; body: string }
    | { after_hours: number; do: "request_info"; body: string }
    | { after_hours: number; do: "resume"; note: string }
    | { after_hours: number; do: "resolve"; opinion: OpinionInput }
    | { after_hours: number; do: "cancel"; reason: string }
  >;
}

// In the order they were opened, so matter numbers follow the timeline.
const MATTERS: MatterScenario[] = [
  {
    opened_hours_ago: 24 * 11,
    quote: { matter_type: "question_review", country: "Germany", legal_area: "employment" },
    client: { id: "client-hr-de", name: "Katrin Vogel", entity: "Acme GmbH" },
    title: "Notice period for a twelve-year employee",
    question: "We plan to end the employment of a team lead who has worked for us for twelve years. Which notice period must we give, and are there formal requirements?",
    sources: [
      { kind: "research", label: "Notice periods for employment relationships", citation: "§ 622 BGB", ref_id: "de.bgb.622" },
      { kind: "research", label: "Written form for termination", citation: "§ 623 BGB", ref_id: "de.bgb.623" },
    ],
    attorney_id: "att-becker",
    steps: [
      { after_hours: 3, do: "start" },
      { after_hours: 2, do: "message", from: "attorney", body: "Is there a collective agreement or a longer contractual notice period in the employment contract?" },
      { after_hours: 5, do: "message", from: "client", body: "No collective agreement. The contract refers to the statutory periods." },
      {
        after_hours: 20,
        do: "resolve",
        opinion: {
          summary: "Five months' notice to the end of a calendar month, given in writing.",
          advice: "With twelve years' service, § 622(2) BGB requires the employer to give five months' notice to the end of a calendar month. Notice must be in writing with a wet-ink signature (§ 623 BGB); email or scanned copies are not enough. If the business has more than ten employees, the dismissal must also be socially justified under the Dismissal Protection Act, and the works council must be consulted beforehand.",
          caveats: ["Check whether the employee has special protection, for example as a works council member or severely disabled person."],
          follow_up_recommended: true,
        },
      },
    ],
  },
  {
    opened_hours_ago: 24 * 6,
    quote: { matter_type: "document_review", country: "United Kingdom", legal_area: "contracts" },
    client: { id: "client-legal-uk", name: "Sam Lee", entity: "Acme Ltd" },
    title: "Mutual NDA with Beta Analytics",
    question: "Please review the mutual NDA with Beta Analytics before the pilot starts.",
    attorney_id: "att-nolan",
    steps: [{ after_hours: 4, do: "cancel", reason: "The pilot was postponed; the NDA was signed on our standard terms." }],
  },
  {
    opened_hours_ago: 52,
    quote: { matter_type: "notice_response", country: "United Kingdom", legal_area: "litigation_regulatory" },
    client: { id: "client-legal-uk", name: "Sam Lee", entity: "Acme Ltd" },
    title: "Tribunal claim: R. Patel v Acme Ltd",
    question: "A former warehouse supervisor has filed an employment tribunal claim for unfair dismissal and notice pay. Please assess the claim and prepare our response.",
    sources: [
      { kind: "research", label: "Employment tribunals", citation: "Employment Tribunals Act 1996", ref_id: "uk.eta.1996" },
      { kind: "vault_document", label: "Tribunal claim: R. Patel v Acme Ltd" },
    ],
    attorney_id: "att-price",
    steps: [
      { after_hours: 2, do: "start" },
      { after_hours: 1, do: "message", from: "attorney", body: "I've read the claim form. Please send the dismissal letter, the disciplinary notes and Mr Patel's start date." },
      { after_hours: 6, do: "message", from: "client", body: "Uploading the dismissal letter and disciplinary notes now. He started on 3 March 2023." },
      { after_hours: 20, do: "message", from: "attorney", body: "Thanks. With more than two years' service he can bring the claim. I'm drafting the ET3 response and will send it for review tomorrow." },
    ],
  },
  {
    opened_hours_ago: 30,
    quote: { matter_type: "notice_response", country: "France", legal_area: "privacy" },
    client: { id: "client-dpo-fr", name: "Élodie Martin", entity: "Acme SAS" },
    title: "Authority inquiry: unanswered access request (complaint 2026-114)",
    question: "The data protection authority asks how we handled a customer's access request that the customer says was never answered. How should we respond?",
    sources: [
      { kind: "research", label: "Right of access by the data subject", citation: "Regulation (EU) 2016/679 (GDPR), art. 15", ref_id: "eu.gdpr.15" },
      { kind: "vault_advice", label: "Handling subject access requests" },
    ],
    attorney_id: "att-moreau",
    steps: [
      { after_hours: 1, do: "start" },
      { after_hours: 4, do: "request_info", body: "Please send the customer's original request, your request log for that month, and any reply that was sent." },
    ],
  },
  {
    opened_hours_ago: 3,
    quote: { matter_type: "question_review", country: "Ireland", legal_area: "employment", service_level: "rush" },
    client: { id: "client-hr-ie", name: "Aoife Byrne", entity: "Acme Ireland Ltd" },
    title: "Ending employment during probation",
    question: "A sales hire is four months into a six-month probation and is not meeting targets. Can we end the employment now, and how much notice is needed?",
    sources: [{ kind: "vault_advice", label: "Probation and dismissal in Ireland" }],
    attorney_id: "att-keane",
    steps: [],
  },
  {
    opened_hours_ago: 1,
    quote: { matter_type: "contract_review", country: "Germany", legal_area: "contracts", page_count: 14 },
    client: { id: "client-proc-de", name: "Jonas Weber", entity: "Acme GmbH" },
    title: "CloudCo SaaS agreement",
    question: "Please review the CloudCo SaaS agreement before signature. Our contract review flagged a one-sided indemnity and a unilateral change clause.",
    attorney_id: null,
    steps: [],
  },
];

/**
 * Opens the sample matters through the real escalation service, so every ticket, quote,
 * SLA timer and history entry is produced by the module itself. `setClock` moves the
 * service's clock so each matter gets a realistic timeline before "now".
 */
export async function seedMatters(escalation: EscalationService, setClock: (date: Date) => void, now: Date): Promise<void> {
  const system: Actor = { role: "system", id: "fixtures" };
  for (const m of MATTERS) {
    let at = now.getTime() - m.opened_hours_ago * 3_600_000;
    setClock(new Date(at));
    const quote = await escalation.quote({ ...m.quote, service_level: m.quote.service_level ?? "standard" });
    const { ticket } = await escalation.createTicket({
      quote_id: quote.id,
      client: m.client,
      title: m.title,
      question: m.question,
      sources: m.sources ?? [],
      auto_assign: false,
    });
    if (m.attorney_id) await escalation.assign(ticket.id, m.attorney_id, system);
    const attorney: Actor = { role: "attorney", id: m.attorney_id ?? "unassigned" };
    const client: Actor = { role: "client", id: m.client.id };
    for (const step of m.steps) {
      at += step.after_hours * 3_600_000;
      setClock(new Date(Math.min(at, now.getTime())));
      if (step.do === "start") await escalation.start(ticket.id, attorney);
      else if (step.do === "message") await escalation.addMessage(ticket.id, { author: step.from === "client" ? client : attorney, body: step.body });
      else if (step.do === "request_info") await escalation.requestClientInfo(ticket.id, attorney, step.body);
      else if (step.do === "resume") await escalation.resume(ticket.id, client, step.note);
      else if (step.do === "resolve") await escalation.resolve(ticket.id, attorney, step.opinion);
      else await escalation.cancel(ticket.id, client, step.reason);
    }
  }
  setClock(now);
}

/** Adds the vault records for a fixture set. */
export async function seedVault(vault: DocVault, set: FixtureSet): Promise<void> {
  const { documents, advice } = set === "rich" ? richVaultRecords(vault.today()) : demoVaultRecords(vault.today());
  for (const d of documents) await vault.addDocument(d);
  for (const a of advice) await vault.addAdvice(a);
}

/**
 * Proposal requests at two stages, so the counsel proposal desk and the admin case tracker
 * have work in them: one where a proposal has arrived and another attorney is still
 * invited, and one where both invited attorneys have yet to reply.
 */
export async function seedProposals(desk: ProposalDesk, escalation: EscalationService, now: Date): Promise<void> {
  const ago = (hours: number) => () => new Date(now.getTime() - hours * 3_600_000);

  const demand = await escalation.quote({ matter_type: "notice_response", country: "United Kingdom", legal_area: "contracts" });
  const r1 = await desk.withClock(ago(6), () => desk.create({
    quote_id: demand.id,
    client: { id: "client-1", name: "Priya Shah", entity: "Acme Ltd" },
    title: "Payment demand: Northwind Supplies",
    question: "Northwind Supplies has demanded £18,400 for invoices we dispute: two deliveries arrived late and incomplete. They threaten court action in 14 days. Do we have to pay, and how should we respond?",
    analysis_summary: "Creditor demand with a 14-day deadline and a threat of proceedings. The amount is disputed on delivery grounds, so the response should set out the dispute and any set-off before the deadline. A lawyer should review the contract's delivery and limitation clauses.",
    sources: [{ kind: "vault_document", label: "Northwind Supplies framework agreement" }],
    invite: ["att-price", "att-nolan"],
  }));
  await desk.withClock(ago(2), () => desk.submitProposal(r1.id, {
    attorney_id: "att-nolan",
    approach: "I will review the framework agreement's delivery, acceptance and limitation clauses against the invoices, then draft a response disputing the late and short deliveries and proposing a set-off.",
    delivery_hours: 48,
    includes: ["Clause-by-clause note on delivery and acceptance", "Draft response letter ready to send", "One follow-up call"],
  }));

  const shifts = await escalation.quote({ matter_type: "consultation", country: "Germany", legal_area: "employment" });
  await desk.withClock(ago(3), () => desk.create({
    quote_id: shifts.id,
    client: { id: "client-hr-de", name: "Katrin Vogel", entity: "Acme GmbH" },
    title: "Works council consultation on shift changes",
    question: "We want to move the warehouse team from two shifts to three from March. What do we have to agree with the works council, and how long does that take?",
    analysis_summary: "Changes to working-time arrangements need the works council's agreement in Germany. Timing depends on the consultation and, if no agreement is reached, the conciliation board. A lawyer should plan the consultation.",
    sources: [{ kind: "research", label: "Works Constitution Act (BetrVG), s. 87" }],
    invite: ["att-becker", "att-hoffmann"],
  }));
}
