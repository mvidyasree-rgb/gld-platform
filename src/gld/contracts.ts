// Input and output contracts for GLD's five AI modules:
//
//   Triage -> Research -> Draft & Review -> AI Answer, with the Document Vault supplying documents.
//
// Each module depends only on this file (and its own core module), never on another module.
// The matter workflow (MatterService) is the only place that passes one module's output into
// another's input, and it does that through the mapping functions at the end of this file.
// RunLogger.call() checks every input and output against these schemas at run time, and the
// type checks below fail the build if a schema drifts from the TypeScript types in model.ts.

import { z } from "zod";
import { GLD_LEGAL_AREAS, RISK_LEVELS, type AnswerOutput, type ContractTerms, type ExtractedFact, type GldDocument, type FollowUpQuestion, type Provenance, type ResearchOutput, type TriageOutput } from "./model.js";

// ---------------------------------------------------------------- shared

const s = z.string();
const nullableString = s.nullable();
const confidence = z.enum(["high", "medium", "low"]);
const channel = z.enum(["web", "voice", "upload", "email", "slack", "teams", "api"]);

export const ProvenanceSchema = z
  .object({ engine: z.enum(["rules", "claude", "gemini", "sample-data", "mock", "human"]), label: s, verified: z.boolean() })
  .strict();

/** A module contract: one input and one output schema per operation. */
export interface AiModuleContract {
  name: string;
  version: string;
  description: string;
  operations: Record<string, { input: z.ZodType; output: z.ZodType }>;
}

// ---------------------------------------------------------------- 1. Triage

export const TRIAGE_VERSION = "triage@1.0.0";

export const TriageInputSchema = z
  .object({
    description: z.string().trim().max(20_000).default(""),
    documents: z.array(z.object({ title: z.string().max(300), text: z.string().max(500_000) })).max(20).default([]),
    channel: channel.default("web"),
    /** Answers to earlier follow-up questions, by question id. */
    answers: z.record(z.string(), z.string().max(2_000)).default({}),
    /** Facts the customer corrected, by fact key (country, deadline, ...). */
    overrides: z.record(z.string(), z.string().max(2_000)).default({}),
    entities: z.array(z.string()).default([]),
    /** The customer organisation's country: offered first when the country has to be asked. */
    home_country: z.string().max(100).nullable().optional(),
    /** Hiring matters: questions planned by the AI (or the rules) for the current answers. */
    questions: z.array(z.object({ id: z.string(), question: z.string(), why: z.string(), field: z.string(), options: z.array(z.string()).optional(), required: z.boolean(), label: z.string().optional(), source: z.enum(["ai", "rules"]).optional() }).strict()).optional(),
  })
  .strict()
  .refine((i) => i.description.length >= 10 || i.documents.some((d) => d.text.trim().length >= 20), { message: "Describe the issue (10+ characters) or add a document." });
export type TriageInput = z.input<typeof TriageInputSchema>;

const FactSchema = z.object({ key: s, label: s, value: s, source: z.enum(["document", "description", "answer", "customer"]), editable: z.boolean(), excerpt: s.optional() }).strict();
const FollowUpSchema = z.object({ id: s, question: s, why: s, field: s, options: z.array(s).optional(), required: z.boolean(), label: s.optional(), source: z.enum(["ai", "rules"]).optional() }).strict();
const labelled = z.object({ label: s, value: s }).strict();

export const TriageOutputSchema = z
  .object({
    version: s,
    provenance: ProvenanceSchema,
    country: nullableString,
    jurisdiction: nullableString,
    legal_area: z.enum(GLD_LEGAL_AREAS),
    legal_area_label: s,
    secondary_areas: z.array(z.enum(GLD_LEGAL_AREAS)),
    matter_type: z.enum(["question_review", "document_review", "contract_review", "drafting", "notice_response", "consultation"]),
    urgency: z.enum(["low", "normal", "high", "urgent"]),
    risk_level: z.enum(RISK_LEVELS),
    risk_score: z.number(),
    attorney_review_required: z.boolean(),
    flags: z.array(s),
    summary: s,
    facts: z.array(FactSchema),
    parties: z.array(z.object({ role: s, name: s }).strict()),
    dates: z.array(labelled),
    amounts: z.array(labelled),
    deadlines: z.array(s),
    missing_info: z.array(FollowUpSchema),
    document_request: z
      .object({ issue: s, issue_label: s, message: s, documents: z.array(z.object({ id: s, label: s, why: s, required: z.boolean(), received: z.boolean(), received_from: nullableString }).strict()) })
      .strict()
      .optional(),
    reasons: z.array(s),
  })
  .strict();

export const TRIAGE_CONTRACT: AiModuleContract = {
  name: "TriageService",
  version: TRIAGE_VERSION,
  description: "Legal intake: extraction, jurisdiction, legal area, matter type, urgency, risk, missing information and follow-up questions.",
  operations: { analyse: { input: TriageInputSchema, output: TriageOutputSchema } },
};

// ---------------------------------------------------------------- 2. Research

export const RESEARCH_VERSION = "research@1.0.0";

export const ResearchInputSchema = z
  .object({
    question: z.string().trim().min(10).max(5_000),
    jurisdictions: z.array(z.string().trim().min(2).max(100)).min(1).max(10),
    legal_area: z.string().trim().max(50),
    facts: z.array(z.string().max(500)).max(50).default([]),
    title: z.string().trim().max(300).optional(),
  })
  .strict();
export type ResearchInput = z.input<typeof ResearchInputSchema>;

const LawSchema = z
  .object({ n: z.number(), citation: s, title: s, jurisdiction: s, source_type: s, status: s, effective_from: nullableString, last_verified_on: nullableString, url: nullableString })
  .strict();
const FindingSchema = z.object({ jurisdiction: s, points: z.array(z.object({ text: s, citations: z.array(z.number()) }).strict()) }).strict();

export const ResearchOutputSchema = z
  .object({
    version: s,
    provenance: ProvenanceSchema,
    research_date: s,
    jurisdictions: z.array(s),
    applicable_laws: z.array(LawSchema),
    findings: z.array(FindingSchema),
    relevant_facts: z.array(s),
    interpretation: s,
    risks: z.array(s),
    changing_law: z.array(z.object({ message: s, severity: s }).strict()),
    conflicts: z.array(s),
    gaps: z.array(s),
    limitations: z.array(s),
    confidence,
    confidence_reasons: z.array(s),
    provider_error: s.optional(),
  })
  .strict();

export const RESEARCH_CONTRACT: AiModuleContract = {
  name: "ResearchService",
  version: RESEARCH_VERSION,
  description: "Jurisdiction-specific research memo with applicable laws, findings, risks, changing law and limitations, from a replaceable provider.",
  operations: { research: { input: ResearchInputSchema, output: ResearchOutputSchema } },
};

// ---------------------------------------------------------------- 3. Draft & Review

export const DRAFT_REVIEW_VERSION = "draft_review@1.0.0";

export const CONTRACT_TYPES = ["vendor", "customer", "nda", "employment", "lease", "other"] as const;
export const ReviewInputSchema = z
  .object({
    title: z.string().trim().max(300).optional(),
    country: z.string().trim().min(2).max(100),
    contract_type: z.enum(CONTRACT_TYPES).default("vendor"),
    counterparty: z.string().trim().max(200).optional(),
    text: z.string().trim().min(20).max(500_000),
  })
  .strict();
export type ReviewInput = z.input<typeof ReviewInputSchema>;

export const ReviewOutputSchema = z
  .object({
    version: s,
    provenance: ProvenanceSchema,
    recommendation: s,
    overall: s,
    score: z.number(),
    summary: s,
    top_issues: z.array(s),
    findings: z.array(z.object({ title: s, severity: s, clause: nullableString, issue: s, guidance: s, source: s }).strict()),
    redlines: z.array(z.object({ clause: nullableString, action: s, original: nullableString, proposed: s, rationale: s }).strict()),
    clauses_reviewed: z.number(),
    disclaimer: s,
    /** The Singapore contract review agent, when it ran (findings with source "agent"). */
    agent: z
      .object({ method: z.enum(["agent", "none"]), engine: nullableString, fallback_reason: nullableString, findings: z.number(), dropped: z.number(), ms: z.number(), tokens: z.object({ prompt: z.number(), output: z.number() }).strict() })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;

export const DRAFT_REVIEW_CONTRACT: AiModuleContract = {
  name: "DraftReviewService",
  version: DRAFT_REVIEW_VERSION,
  description: "Contract review against playbooks and local-law checks, with risky clauses, suggested redlines and a recommendation.",
  operations: { review: { input: ReviewInputSchema, output: ReviewOutputSchema } },
};

// ---------------------------------------------------------------- 4. Document Vault (what the other modules read)

export const VAULT_VERSION = "document_vault@1.0.0";

export const UploadSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    filename: z.string().trim().min(1).max(255),
    mime_type: z.string().trim().max(150).default("text/plain"),
    text: z.string().max(400_000),
    matter_id: z.string().max(100).nullable().default(null),
    doc_type: z.string().trim().max(60).optional(),
    country: z.string().trim().max(100).optional(),
    counterparty: z.string().trim().max(200).optional(),
    size_bytes: z.number().int().nonnegative().optional(),
  })
  .strict();
export type UploadInput = z.input<typeof UploadSchema>;

const TermsSchema = z
  .object({ governing_law: nullableString, renewal_date: nullableString, expiry_date: nullableString, notice_period: nullableString, liability_cap: nullableString, auto_renewal: z.boolean().nullable(), parties: z.array(s) })
  .strict();
/** A document as stored, without its encrypted content. */
export const StoredDocumentSchema = z
  .object({
    id: s, org_id: s, matter_id: nullableString, title: s, filename: s, mime_type: s, size_bytes: z.number(), doc_type: s, country: nullableString, entity: nullableString,
    counterparty: nullableString, sha256: s, uploaded_by: s, shared_with_attorneys: z.array(s), terms: TermsSchema, vault_record_id: nullableString, sample: z.boolean(), created_at: s,
  })
  .strict();

export const DocumentContextInputSchema = z.object({ ids: z.array(z.string().min(1).max(100)).max(50) }).strict();
/** A document's text and the facts the other modules need, without storage details. */
export const DocumentContextSchema = z.object({ id: s, title: s, doc_type: s, country: nullableString, text: s }).strict();
export type DocumentContext = z.infer<typeof DocumentContextSchema>;
export const DocumentContextOutputSchema = z.object({ provenance: ProvenanceSchema, documents: z.array(DocumentContextSchema) }).strict();
export type DocumentContextOutput = z.infer<typeof DocumentContextOutputSchema>;

export const VAULT_CONTRACT: AiModuleContract = {
  name: "DocumentVaultService",
  version: VAULT_VERSION,
  description: "Encrypted document storage per organisation with search, key-term extraction, renewal alerts, permissions, signed URLs and audit; gives the other modules access-checked document text.",
  operations: {
    upload: { input: UploadSchema, output: StoredDocumentSchema },
    context: { input: DocumentContextInputSchema, output: DocumentContextOutputSchema },
  },
};

// ---------------------------------------------------------------- 5. AI Answer

export const ANSWER_VERSION = "ai_answer@1.0.0";

const FeeSchema = z.object({ total_minor: z.number(), currency: s, sla_hours: z.number() }).strict();

export const ComposeInputSchema = z
  .object({
    question: z.string().min(1).max(25_000),
    triage: TriageOutputSchema,
    research: ResearchOutputSchema.nullable(),
    review: ReviewOutputSchema.nullable(),
    documents: z.array(z.object({ id: s, title: s, doc_type: s, excerpt: z.string().max(4_000).optional() }).strict()).max(50),
    consult_fee: FeeSchema.nullable(),
    now: z.date(),
  })
  .strict();
export type ComposeInput = z.infer<typeof ComposeInputSchema>;

const SampleContractSchema = z.object({ kind: s, section: s.optional(), title: s, country: s, text: s, placeholders: z.array(s), covers: z.array(s), review_note: s }).strict();
export const AnswerOutputSchema = z
  .object({
    version: s,
    provenance: ProvenanceSchema,
    generated_at: s,
    executive_summary: s,
    matter_overview: z.array(labelled),
    important_facts: z.array(s),
    applicable_laws: z.array(LawSchema),
    legal_findings: z.array(FindingSchema),
    risk: z.object({ level: z.enum(RISK_LEVELS), score: z.number(), reasons: z.array(s) }).strict(),
    confidence: z.object({ level: confidence, score: z.number(), reasons: z.array(s) }).strict(),
    next_steps: z.array(s),
    supporting_documents: z.array(z.object({ id: s, title: s, kind: s }).strict()),
    contract_review: z.object({ recommendation: s, overall: s, summary: s, top_issues: z.array(s) }).strict().nullable(),
    research: ResearchOutputSchema.nullable(),
    limitations: z.array(s),
    disclaimer: s,
    attorney_recommended: z.boolean(),
    attorney_reasons: z.array(s),
    /** Contextual recommendation to consult an attorney; null when none is needed. Older answers lack it. */
    attorney_message: nullableString.optional(),
    contract_clauses: z.array(z.object({ title: s, clause: nullableString, severity: s, issue: s }).strict()).optional(),
    /** Every contract review finding (up to 30) with its guidance and source, for the assigned attorney. Older answers lack it. */
    contract_findings: z.array(z.object({ title: s, clause: nullableString, severity: s, issue: s, guidance: s, source: s }).strict()).max(30).optional(),
    additional_documents: z.array(s).optional(),
    knowledge_sources: z.array(z.object({ ref: s, provision_id: s, document: s, title: s, basis: s, section: nullableString, url: s, source_checked_on: nullableString, status: s }).strict()).optional(),
    knowledge_note: nullableString.optional(),
    knowledge_retrieval: z.object({ method: z.enum(["agent", "keyword"]), engine: nullableString, fallback_reason: nullableString, ms: z.number(), steps: z.array(z.object({ tool: s, args: z.string(), ok: z.boolean() }).strict()) }).strict().optional(),
    compliance_checklist: z.array(z.object({ topic: s, detail: s, status: z.enum(["required", "check", "risk", "ok"]), basis: nullableString, source: z.object({ title: s, url: z.string().url() }).strict().nullable().optional(), checked_on: nullableString.optional(), reverify: z.boolean().optional() }).strict()).optional(),
    sample_contract: SampleContractSchema.nullable().optional(),
    additional_drafts: z.array(SampleContractSchema).optional(),
    short_answer: nullableString.optional(),
    engagement_options: z.object({ routes: z.array(s), rows: z.array(z.object({ label: s, values: z.array(s) }).strict()), suggested: nullableString, note: s }).strict().nullable().optional(),
    out_of_scope: z.boolean().optional(),
    consult_fee: FeeSchema.nullable(),
  })
  .strict();
/** compose() also reports a failed AI call, which the workflow logs but does not store. */
export const ComposeOutputSchema = AnswerOutputSchema.extend({ ai_error: nullableString }).strict();

export const ANSWER_CONTRACT: AiModuleContract = {
  name: "AIAnswerService",
  version: ANSWER_VERSION,
  description: "Structured AI legal answer: summary, overview, facts, laws, findings, risk, confidence, next steps, documents, limitations and a jurisdiction disclaimer.",
  operations: { compose: { input: ComposeInputSchema, output: ComposeOutputSchema } },
};

export const AI_MODULE_CONTRACTS = [TRIAGE_CONTRACT, RESEARCH_CONTRACT, DRAFT_REVIEW_CONTRACT, VAULT_CONTRACT, ANSWER_CONTRACT] as const;

// ---------------------------------------------------------------- workflow mappings (one module's output -> another's input)

/** Triage -> Research. Null when the country is unknown, so there is nothing to research. */
export function researchInputFrom(question: string, t: TriageOutput): ResearchInput | null {
  if (!t.country) return null;
  return {
    question: (question.length >= 10 ? question : `${t.legal_area_label} matter in ${t.country}`).slice(0, 5_000),
    jurisdictions: [t.country],
    legal_area: t.legal_area,
    facts: t.facts.map((f) => `${f.label}: ${f.value}`).slice(0, 50),
  };
}

const REVIEWABLE: Record<string, (typeof CONTRACT_TYPES)[number]> = { contract: "vendor", nda: "nda", employment_contract: "employment" };
/** Vault -> Draft & Review: the first contract-like document, reviewed under the matter's country. */
export function reviewInputFrom(documents: DocumentContext[], country: string | null): ReviewInput | null {
  const doc = documents.find((d) => d.doc_type in REVIEWABLE && d.text.trim().length >= 20);
  if (!doc || !country) return null;
  return { title: doc.title, country, contract_type: REVIEWABLE[doc.doc_type]!, text: doc.text };
}

// ---------------------------------------------------------------- compile-time checks: schemas match model.ts

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type _ContractChecks = [
  Assert<Same<z.infer<typeof ProvenanceSchema>, Provenance>>,
  Assert<Same<z.infer<typeof FactSchema>, ExtractedFact>>,
  Assert<Same<z.infer<typeof FollowUpSchema>, FollowUpQuestion>>,
  Assert<Same<z.infer<typeof TriageOutputSchema>, TriageOutput>>,
  Assert<Same<z.infer<typeof ResearchOutputSchema>, ResearchOutput>>,
  Assert<Same<z.infer<typeof AnswerOutputSchema>, AnswerOutput>>,
  Assert<Same<z.infer<typeof TermsSchema>, ContractTerms>>,
  Assert<Same<z.infer<typeof StoredDocumentSchema>, Omit<GldDocument, "content_enc">>>,
];
