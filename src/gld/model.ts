// GLD domain model: the records every service shares, connected by matter id.

import type { Quote } from "../attorney_escalation/index.js";
import type { DocumentRequest } from "../triage/document_requests.js";
export type { DocumentRequest };

/** Countries GLD serves: offered when creating accounts, in follow-up questions and fact corrections. */
export const GLD_COUNTRIES = ["India", "United Kingdom", "Germany", "France", "Ireland", "Singapore", "United States", "Australia", "Canada", "Netherlands", "Spain", "United Arab Emirates", "Philippines", "Malaysia", "Thailand", "Vietnam", "Japan"] as const;
const COUNTRY_ALIASES: Record<string, string> = { uk: "United Kingdom", gb: "United Kingdom", "great britain": "United Kingdom", england: "United Kingdom", us: "United States", usa: "United States", "united states of america": "United States", uae: "United Arab Emirates", de: "Germany", deutschland: "Germany", in: "India", bharat: "India", fr: "France", ie: "Ireland", nl: "Netherlands", es: "Spain", sg: "Singapore", au: "Australia", ca: "Canada", ph: "Philippines", "the philippines": "Philippines", phillipines: "Philippines", philipines: "Philippines", phillippines: "Philippines", "republic of the philippines": "Philippines", my: "Malaysia", th: "Thailand", vn: "Vietnam", "viet nam": "Vietnam", "việt nam": "Vietnam", jp: "Japan", nippon: "Japan", nihon: "Japan" };
/** The supported country a customer typed (any case, common codes and aliases), or null. */
export function supportedCountry(input: string): string | null {
  const key = input.trim().toLowerCase().replace(/\s+/g, " ");
  return GLD_COUNTRIES.find((c) => c.toLowerCase() === key) ?? COUNTRY_ALIASES[key] ?? null;
}
export const GLD_LEGAL_AREAS = ["employment", "contracts", "intellectual_property", "data_privacy", "corporate", "tax", "disputes", "immigration"] as const;
export type GldLegalArea = (typeof GLD_LEGAL_AREAS)[number];
export const LEGAL_AREA_LABELS: Record<GldLegalArea, string> = {
  employment: "Employment",
  contracts: "Contracts",
  intellectual_property: "Intellectual Property",
  data_privacy: "Data Privacy",
  corporate: "Corporate",
  tax: "Tax",
  disputes: "Disputes",
  immigration: "Immigration",
};
export const RISK_LEVELS = ["low", "medium", "high", "critical"] as const;
export type GldRiskLevel = (typeof RISK_LEVELS)[number];
export type Urgency = "low" | "normal" | "high" | "urgent";
export type Role = "customer" | "attorney" | "admin";

/** Where an output came from, shown next to it in the UI. */
export interface Provenance {
  engine: "rules" | "claude" | "gemini" | "sample-data" | "mock" | "human";
  label: string;
  /** False for sample research data and demo outputs. */
  verified: boolean;
}

export interface Organisation {
  id: string;
  name: string;
  type: "business" | "contractor";
  country: string;
  /** Entities (companies) the organisation acts for; vault records are scoped by these. */
  entities: string[];
  sample: boolean;
  created_at: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  org_id: string | null;
  org_role: "owner" | "member" | null;
  attorney_id: string | null;
  password_hash: string;
  title: string | null;
  created_at: string;
  /** Set on accounts a PYNK Admin creates with a temporary password; cleared when the user sets their own password. */
  must_change_password?: boolean;
  /** When that temporary password stops working (7 days after the account was created). */
  temporary_password_expires_at?: string;
}
export type PublicUser = Omit<User, "password_hash">;

export interface Session {
  id: string; // sha256 of the token
  user_id: string;
  expires_at: string;
  created_at: string;
}

export interface Subscription {
  id: string;
  org_id: string;
  plan: "business_essentials" | "business_pro" | "contractor";
  status: "active" | "trialing" | "cancelled";
  seats: number;
  price_minor: number;
  currency: string;
  interval: "month" | "year";
  started_at: string;
  renews_at: string;
}

export interface ExtractedFact {
  key: string;
  label: string;
  value: string;
  source: "document" | "description" | "answer" | "customer";
  editable: boolean;
  /** For a fact read from a document: the sentence it came from. */
  excerpt?: string;
}

export interface FollowUpQuestion {
  id: string;
  question: string;
  why: string;
  field: string;
  options?: string[];
  required: boolean;
  /** Short label for the answer when it becomes a fact. */
  label?: string;
  /** Who wrote the question: the AI, or the platform's rules. */
  source?: "ai" | "rules";
}

/** One compliance point for a hiring matter. */
export interface ComplianceItem {
  topic: string;
  detail: string;
  /** required: the law requires it; check: confirm before signing; risk: a problem to resolve; ok: covered. */
  status: "required" | "check" | "risk" | "ok";
  basis: string | null;
  /** Where to check the point: an official or reputable source (covered countries only). */
  source?: { title: string; url: string } | null;
  /** When the country's rules behind this point were last checked (YYYY-MM-DD). */
  checked_on?: string | null;
  /** Set when that check is older than LAW_REVERIFY_AFTER_DAYS: the point must be re-verified. */
  reverify?: boolean;
}
/** A sample contract generated from the hiring answers. Not legal advice. */
export interface SampleContract {
  /** employment, contractor, offer_letter, termination_notice, payment_demand, legal_notice, notice_reply. */
  kind: string;
  /** Section heading in the analysis, e.g. "Sample contract" or "Draft letter". */
  section?: string;
  title: string;
  country: string;
  text: string;
  placeholders: string[];
  /** The clause headings, so the customer sees at a glance what the contract deals with. */
  covers: string[];
  review_note: string;
}
/** A comparison of engagement routes: one column per route, one row per question. */
export interface EngagementOptions {
  routes: string[];
  rows: { label: string; values: string[] }[];
  /** The route that fits the customer's answers, if one does. */
  suggested: string | null;
  note: string;
}

/** TriageService output: the structured matter. */
export interface TriageOutput {
  version: string;
  provenance: Provenance;
  country: string | null;
  jurisdiction: string | null;
  legal_area: GldLegalArea;
  legal_area_label: string;
  secondary_areas: GldLegalArea[];
  matter_type: "question_review" | "document_review" | "contract_review" | "drafting" | "notice_response" | "consultation";
  urgency: Urgency;
  risk_level: GldRiskLevel;
  risk_score: number;
  attorney_review_required: boolean;
  flags: string[];
  summary: string;
  facts: ExtractedFact[];
  parties: { role: string; name: string }[];
  dates: { label: string; value: string }[];
  amounts: { label: string; value: string }[];
  deadlines: string[];
  missing_info: FollowUpQuestion[];
  /** Documents the analysis needs for the issue described, and which uploads cover them. */
  /** Optional: matters triaged before document-first intake don't have it until re-triaged. */
  document_request?: DocumentRequest;
  reasons: string[];
}

export type MatterStatus = "intake" | "awaiting_details" | "processing" | "answered" | "escalated" | "closed";

export interface Matter {
  id: string;
  number: string;
  org_id: string;
  created_by: string;
  title: string;
  channel: "web" | "voice" | "upload" | "email" | "slack" | "teams" | "api";
  status: MatterStatus;
  description: string;
  document_ids: string[];
  /** Customer answers to follow-up questions, by question id. */
  answers: Record<string, string>;
  /** Facts the customer edited or confirmed, by key. */
  fact_overrides: Record<string, string>;
  triage: TriageOutput | null;
  /** Hiring matters: the questions planned for the current answers, and who planned them. */
  question_plan?: { key: string; engine: "claude" | "gemini" | "rules"; error: string | null; questions: FollowUpQuestion[] } | null;
  confirmed_at: string | null;
  answer: AnswerOutput | null;
  ticket_id: string | null;
  saved: boolean;
  created_at: string;
  updated_at: string;
}

export interface ResearchFinding {
  jurisdiction: string;
  points: { text: string; citations: number[] }[];
}
export interface ResearchOutput {
  version: string;
  provenance: Provenance;
  research_date: string;
  jurisdictions: string[];
  applicable_laws: { citation: string; title: string; jurisdiction: string; source_type: string; status: string; effective_from: string | null; last_verified_on: string | null; url: string | null; n: number }[];
  findings: ResearchFinding[];
  relevant_facts: string[];
  interpretation: string;
  risks: string[];
  changing_law: { message: string; severity: string }[];
  conflicts: string[];
  gaps: string[];
  limitations: string[];
  confidence: "high" | "medium" | "low";
  confidence_reasons: string[];
  /** Set when the live provider failed and the sample library was used instead. */
  provider_error?: string;
}

/** A provision from GLD's Singapore knowledge base used in an answer (src/gld/knowledge/sg). */
export interface KnowledgeSource {
  /** Reference used in the answer text, e.g. "SG-1". */
  ref: string;
  provision_id: string;
  /** The knowledge pack (document) it comes from, e.g. "Singapore knowledge base, cpf_payroll.json". */
  document: string;
  title: string;
  /** The statute or official guidance the provision is based on, as written in the pack. */
  basis: string;
  /** The section cited in the pack, or null when none is recorded. */
  section: string | null;
  url: string;
  source_checked_on: string | null;
  /** Verification status in plain words (never "lawyer reviewed" without a recorded review). */
  status: string;
}

export interface AnswerOutput {
  version: string;
  provenance: Provenance;
  generated_at: string;
  executive_summary: string;
  matter_overview: { label: string; value: string }[];
  important_facts: string[];
  applicable_laws: ResearchOutput["applicable_laws"];
  legal_findings: ResearchFinding[];
  risk: { level: GldRiskLevel; score: number; reasons: string[] };
  confidence: { level: "high" | "medium" | "low"; score: number; reasons: string[] };
  next_steps: string[];
  supporting_documents: { id: string; title: string; kind: string }[];
  contract_review: { recommendation: string; overall: string; summary: string; top_issues: string[] } | null;
  research: ResearchOutput | null;
  limitations: string[];
  disclaimer: string;
  attorney_recommended: boolean;
  attorney_reasons: string[];
  attorney_message?: string | null;
  contract_clauses?: { title: string; clause: string | null; severity: string; issue: string }[];
  /** Every contract review finding (up to 30) with its guidance and source, for the assigned attorney. Older answers lack it. */
  contract_findings?: { title: string; clause: string | null; severity: string; issue: string; guidance: string; source: string }[];
  additional_documents?: string[];
  /** Singapore matters: the knowledge-base provisions the answer relied on, cited as [SG-n]. */
  knowledge_sources?: KnowledgeSource[];
  /** Singapore matters: whether the answer could be checked against the knowledge base, in plain words. */
  knowledge_note?: string | null;
  /** Singapore matters: how the sources were found (research agent or keyword search), with the agent's steps. */
  knowledge_retrieval?: { method: "agent" | "keyword"; engine: string | null; fallback_reason: string | null; ms: number; steps: { tool: string; args: string; ok: boolean }[] };
  /** Hiring matters: what the law requires for this engagement, from the customer's answers. */
  compliance_checklist?: ComplianceItem[];
  /** Hiring matters: a sample contract to start from, to be checked by counsel before use. */
  sample_contract?: SampleContract | null;
  /** Further drafts, such as an offer letter alongside the contractor agreement. */
  additional_drafts?: SampleContract[];
  /** Hiring matters: the direct answer, before the detail. */
  short_answer?: string | null;
  /** Hiring matters: the ways to engage someone in the country, side by side. */
  engagement_options?: EngagementOptions | null;
  /** The matter is outside the service's scope (Singapore MVP hiring): nothing was assessed, reviewed or drafted. */
  out_of_scope?: boolean;
  /** Indicative fee for consulting an attorney, shown before any commitment. */
  consult_fee: { total_minor: number; currency: string; sla_hours: number } | null;
}

export interface GldDocument {
  id: string;
  org_id: string;
  matter_id: string | null;
  title: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  doc_type: string;
  country: string | null;
  entity: string | null;
  counterparty: string | null;
  sha256: string;
  /** AES-256-GCM encrypted content (base64 iv.tag.ciphertext). */
  content_enc: string;
  uploaded_by: string;
  /** Who besides the organisation may read it: attorneys on the matter's ticket. */
  shared_with_attorneys: string[];
  terms: ContractTerms;
  vault_record_id: string | null;
  sample: boolean;
  created_at: string;
}

export interface ContractTerms {
  governing_law: string | null;
  renewal_date: string | null;
  expiry_date: string | null;
  notice_period: string | null;
  liability_cap: string | null;
  auto_renewal: boolean | null;
  parties: string[];
}

export interface AiRun {
  id: string;
  org_id: string | null;
  matter_id: string | null;
  service: string;
  version: string;
  operation: string;
  engine: Provenance["engine"];
  status: "ok" | "error";
  duration_ms: number;
  summary: string;
  error: string | null;
  created_at: string;
}

export interface AttorneyProfile {
  id: string; // same id as the attorney_escalation directory
  name: string;
  email: string;
  sample: boolean;
  countries: string[];
  /** Cities or states the attorney practises from (older records may not have them). */
  regions?: string[];
  practice_areas: GldLegalArea[];
  languages: string[];
  headline: string;
  credentials: { kind: "bar_admission" | "certification" | "degree"; jurisdiction: string; detail: string; year: number }[];
  verification: { status: "verified" | "pending" | "rejected"; checked_at: string | null; checked_by: string | null; note: string | null };
  payout_share_percent: number;
}

export type Complexity = "standard" | "complex";
export interface RateCard {
  id: string;
  country: string; // or "*"
  legal_area: GldLegalArea | "*";
  matter_type: TriageOutput["matter_type"];
  complexity: Complexity;
  fee_minor: number;
  currency: string;
  sla_hours: number;
  scope: string;
  tax_percent: number;
  active: boolean;
  updated_by: string;
  updated_at: string;
}

export interface GldQuote {
  id: string;
  org_id: string;
  matter_id: string;
  attorney_id: string;
  /** The rate card that priced it, or null when no price is set (the service is free for now). */
  rate_card_id: string | null;
  /** True when no price is configured for this service: it is provided without charge for now. */
  free?: boolean;
  escalation_quote: Quote;
  complexity: Complexity;
  scope: string;
  sla_hours: number;
  total_minor: number;
  currency: string;
  valid_until: string;
  status: "offered" | "accepted" | "expired";
  created_at: string;
}

export type PaymentStatus = "requires_confirmation" | "succeeded" | "failed" | "refunded";
export interface Payment {
  id: string;
  org_id: string;
  matter_id: string;
  ticket_id: string;
  quote_id: string;
  amount_minor: number;
  currency: string;
  status: PaymentStatus;
  adapter: string;
  reference: string;
  failure_reason: string | null;
  created_by: string;
  created_at: string;
  confirmed_at: string | null;
}

export type GldTicketStatus = "payment_pending" | "open" | "in_progress" | "awaiting_client" | "resolved" | "closed" | "cancelled";
export interface GldTicket {
  id: string;
  number: string;
  org_id: string;
  matter_id: string;
  customer_user_id: string;
  attorney_id: string;
  quote_id: string;
  payment_id: string | null;
  /** The attorney_escalation ticket, created only after payment succeeds. */
  esc_ticket_id: string | null;
  status: GldTicketStatus;
  closed_at: string | null;
  /** When the final opinion was delivered: a resolved ticket closes itself AUTO_CLOSE_DAYS_AFTER_RESOLVED days later. */
  resolved_at?: string | null;
  /** The assigned attorney's confirmation of confidentiality and no conflict of interest (per attorney: a reassigned ticket asks again). */
  attorney_ack?: { attorney_id: string; at: string } | null;
  /** Attorneys who declared a conflict of interest on this ticket: they lose access until it is reassigned. */
  conflicts?: { attorney_id: string; at: string; note: string | null }[];
  created_at: string;
  updated_at: string;
}

export interface Dispute {
  id: string;
  org_id: string;
  ticket_id: string;
  raised_by: string;
  reason: string;
  status: "open" | "resolved";
  resolution: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  user_id: string;
  org_id: string | null;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  org_id: string | null;
  actor: { user_id: string | null; role: Role | "system"; name: string };
  action: string;
  target: { type: string; id: string; label?: string };
  detail: string;
  created_at: string;
}

export interface Playbook {
  id: string;
  org_id: string;
  name: string;
  contract_type: string;
  approved_clauses: { title: string; text: string }[];
  preferences: string[];
  updated_at: string;
}
