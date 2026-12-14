// Composition layer: runs triage → vault context → research → contract review →
// answer → escalation quote. This is the only module that imports the others at
// runtime; each of them still works on its own. Every service is optional, and a
// failing optional step is recorded and skipped rather than stopping the run.

import { aiAnswer, templateAnswerGenerator, type AnswerGenerator } from "../ai_answer/index.js";
import {
  EscalationError,
  escalationFromAiAnswer,
  shouldOfferEscalation,
  type AttorneyMatch,
  type CreateTicketResult,
  type LegalArea,
  type EscalationService,
  type MatterType,
  type Quote,
  type TicketSource,
} from "../attorney_escalation/index.js";
import { adviceFromAiAnswer, createVaultContextProvider, formatVaultContext, type DocVault, type VaultContext } from "../doc_vault/index.js";
import { DEFAULT_VENDOR_PLAYBOOK, docVaultContextSource, reviewContract, type ContractReviewResult, type Playbook } from "../draft_review/index.js";
import { formatMemoForPrompt, researchQueryFromTriage, type ResearchMemo, type ResearchService } from "../research/index.js";
import type { AiAnswer, LegalRequest, TriageResult } from "../schemas.js";
import { triage } from "../triage/index.js";
import { PipelineInputSchema, PipelineValidationError, type PipelineInput, type PipelineStep, type PipelineStepName } from "./schemas.js";

/** Everything gathered before the answer is written; given to a generator factory. */
export interface AnswerContext {
  request: LegalRequest;
  triage: TriageResult;
  vault_context: VaultContext | null;
  research_memo: ResearchMemo | null;
  contract_review: ContractReviewResult | null;
  /** The gathered context as one prompt-ready text block ("" if none). */
  context_text: string;
}

export interface PipelineOptions {
  vault?: DocVault;
  research?: ResearchService;
  escalation?: EscalationService;
  /** Playbooks by contract type; vendor contracts default to DEFAULT_VENDOR_PLAYBOOK. */
  playbooks?: Partial<Record<string, Playbook>>;
  /**
   * The answer writer. Pass a factory to build one from the gathered context, e.g. a
   * Claude generator whose prompt includes `ctx.context_text`. Default: the template writer.
   */
  answerGenerator?: AnswerGenerator | ((ctx: AnswerContext) => AnswerGenerator);
  /** Save self-serve answers to the vault as ai_answer advice (needs `entity` on the input). */
  recordAnswers?: boolean;
}

export interface EscalationOffer {
  offered: boolean;
  reasons: string[];
  matter_type: MatterType | null;
  legal_area: LegalArea;
  quote: Quote | null;
  /** Top attorneys for this matter (country, legal area, service level), best first, with reasons. */
  recommended_attorneys: AttorneyMatch[];
  /** Ticket prefill for createTicket once the client accepts the quote. */
  ai_context: ReturnType<typeof escalationFromAiAnswer>["ai_context"] | null;
  sources: TicketSource[];
  title: string;
  question: string;
}

export interface PipelineResult {
  request: LegalRequest;
  entity: string | null;
  triage: TriageResult;
  vault_context: VaultContext | null;
  research_memo: ResearchMemo | null;
  contract_review: ContractReviewResult | null;
  answer: AiAnswer;
  recorded_advice_id: string | null;
  escalation: EscalationOffer;
  steps: PipelineStep[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function matterTypeFor(request: LegalRequest, hasContract: boolean): MatterType {
  if (hasContract) return "contract_review";
  if (["court_notice", "regulator_notice", "demand_letter"].includes(request.document_type)) return "notice_response";
  if (request.document_type !== "none") return "document_review";
  return "question_review";
}

function ticketSources(memo: ResearchMemo | null, vault: VaultContext | null): TicketSource[] {
  return [
    ...(memo?.citations ?? []).map((c): TicketSource => ({
      kind: "research",
      label: c.title,
      citation: c.citation,
      ref_id: c.source_id,
      date: c.last_verified_on,
      ...(c.url ? { url: c.url } : {}),
    })),
    ...(vault?.advice ?? []).map((a): TicketSource => ({ kind: "vault_advice", label: a.title, ref_id: a.id })),
    ...(vault?.documents ?? []).map((d): TicketSource => ({ kind: "vault_document", label: d.title, ref_id: d.id })),
  ].slice(0, 100);
}

export function buildContextText(ctx: Omit<AnswerContext, "context_text">): string {
  const blocks: string[] = [];
  if (ctx.vault_context) {
    const v = formatVaultContext(ctx.vault_context);
    if (v) blocks.push(`Internal context (documents and past advice; not legal authority):\n${v}`);
  }
  if (ctx.research_memo) blocks.push(formatMemoForPrompt(ctx.research_memo));
  if (ctx.contract_review) blocks.push(`Contract review: ${ctx.contract_review.risk_summary.text}`);
  return blocks.join("\n\n");
}

export class LegalPipeline {
  constructor(private readonly options: PipelineOptions = {}) {}

  async run(input: PipelineInput): Promise<PipelineResult> {
    const parsed = PipelineInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new PipelineValidationError(parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })), parsed.error);
    }
    const data = parsed.data;
    const request = data.request;
    const entity = data.entity ?? null;
    const steps: PipelineStep[] = [];
    const record = (step: PipelineStepName, status: PipelineStep["status"], detail: string) => steps.push({ step, status, detail });
    const o = this.options;

    // 1. triage (always)
    const tri = triage(request);
    record("triage", "ok", `${tri.category}, ${tri.risk_level} risk, route ${tri.route}.`);
    const country = tri.resolved_jurisdiction;

    // 2. vault context
    let vault_context: VaultContext | null = null;
    if (!o.vault) record("vault_context", "skipped", "No vault configured.");
    else {
      try {
        vault_context = await createVaultContextProvider(o.vault).getContext(request, tri, entity ? { entity } : {});
        record("vault_context", "ok", `${vault_context.documents.length} documents, ${vault_context.advice.length} advice, ${vault_context.upcoming_deadlines.length} deadlines.`);
      } catch (e) {
        record("vault_context", "failed", message(e));
      }
    }

    // 3. research
    let research_memo: ResearchMemo | null = null;
    if (!o.research) record("research", "skipped", "No research service configured.");
    else {
      const q = researchQueryFromTriage(request, tri, {
        extraJurisdictions: data.research.extra_jurisdictions,
        ...(data.research.as_of ? { as_of: data.research.as_of } : {}),
        ...(entity ? { entity } : {}),
      });
      if (!q) record("research", "skipped", "No jurisdiction to research.");
      else {
        try {
          research_memo = await o.research.memo(q);
          record("research", "ok", `${research_memo.citations.length} sources, confidence ${research_memo.confidence}, ${research_memo.changing_law_flags.length} flags.`);
        } catch (e) {
          record("research", "failed", message(e));
        }
      }
    }

    // 4. contract review
    let contract_review: ContractReviewResult | null = null;
    const contract = data.contract;
    if (!contract) record("contract_review", "skipped", "No contract supplied.");
    else if (!country) record("contract_review", "skipped", "Contract review needs a jurisdiction.");
    else {
      const playbook = o.playbooks?.[contract.contract_type] ?? (contract.contract_type === "vendor" ? DEFAULT_VENDOR_PLAYBOOK : undefined);
      if (!playbook) record("contract_review", "skipped", `No playbook for ${contract.contract_type} contracts.`);
      else {
        try {
          const context = o.vault
            ? await docVaultContextSource(o.vault).getReviewContext({
                country,
                contract_type: contract.contract_type,
                ...(contract.counterparty ? { counterparty: contract.counterparty } : {}),
                ...(entity ? { entity } : {}),
              })
            : undefined;
          contract_review = reviewContract({
            country,
            contract_type: contract.contract_type,
            text: contract.text,
            playbook,
            ...(contract.title ? { title: contract.title } : {}),
            ...(contract.counterparty ? { counterparty: contract.counterparty } : {}),
            ...(context ? { context } : {}),
          });
          record("contract_review", "ok", `${contract_review.findings.length} findings; recommendation ${contract_review.risk_summary.recommendation}.`);
        } catch (e) {
          record("contract_review", "failed", message(e));
        }
      }
    }

    // 5. answer (aiAnswer unchanged; context reaches the writer through the factory)
    const base = { request, triage: tri, vault_context, research_memo, contract_review };
    const ctx: AnswerContext = { ...base, context_text: buildContextText(base) };
    const gen = o.answerGenerator;
    const generator = typeof gen === "function" ? gen(ctx) : (gen ?? templateAnswerGenerator);
    const answer = await aiAnswer(request, tri, { generator });
    record("answer", "ok", `${answer.status}; recommended ${answer.recommended_action}${answer.fallback_reason ? ` (fallback: ${answer.fallback_reason})` : ""}.`);

    // 6. record self-serve answer
    let recorded_advice_id: string | null = null;
    if (!o.recordAnswers || !o.vault) record("record_answer", "skipped", "Answer recording is off.");
    else if (!entity) record("record_answer", "skipped", "Recording needs an entity.");
    else {
      const advice = adviceFromAiAnswer(request, tri, answer, { entity });
      if (!advice) record("record_answer", "skipped", "Only answered questions with a jurisdiction are recorded.");
      else {
        try {
          recorded_advice_id = (await o.vault.addAdvice(advice)).id;
          record("record_answer", "ok", `Saved as advice ${recorded_advice_id}.`);
        } catch (e) {
          record("record_answer", "failed", message(e));
        }
      }
    }

    // 7. escalation offer and quote
    const reasons: string[] = [];
    if (shouldOfferEscalation(answer)) reasons.push(answer.fallback_reason ? `Answer unavailable: ${answer.fallback_reason}` : "The answer recommends opening a matter.");
    if (contract_review?.risk_summary.recommendation === "escalate_to_counsel") reasons.push("The contract review recommends counsel.");
    const draft = escalationFromAiAnswer(request, answer, tri, ticketSources(research_memo, vault_context));
    const offer: EscalationOffer = {
      offered: reasons.length > 0,
      reasons,
      matter_type: null,
      legal_area: draft.legal_area,
      quote: null,
      recommended_attorneys: [],
      ai_context: reasons.length ? draft.ai_context : null,
      sources: reasons.length ? draft.sources : [],
      title: contract?.title ?? draft.title,
      question: request.question,
    };
    if (!offer.offered) record("escalation_quote", "skipped", "Escalation not needed.");
    else if (!o.escalation) record("escalation_quote", "skipped", "No escalation service configured.");
    else if (!country) record("escalation_quote", "skipped", "A quote needs a jurisdiction.");
    else {
      offer.matter_type = data.escalation.matter_type ?? matterTypeFor(request, contract !== undefined);
      try {
        offer.quote = await o.escalation.quote({
          matter_type: offer.matter_type,
          country,
          legal_area: draft.legal_area,
          service_level: data.escalation.service_level,
          ...(data.escalation.page_count ? { page_count: data.escalation.page_count } : {}),
        });
        record("escalation_quote", "ok", `Quote ${offer.quote.id}: ${offer.quote.total_minor} ${offer.quote.currency} minor units, SLA ${offer.quote.sla_hours}h.`);
      } catch (e) {
        record("escalation_quote", e instanceof EscalationError && e.code === "no_fee" ? "skipped" : "failed", message(e));
      }
    }

    // 8. attorney recommendation for this matter (not a directory search)
    // Recorded only when an escalation is offered and can be quoted, so non-escalated runs keep the same steps.
    if (offer.offered && o.escalation && country) {
      try {
        offer.recommended_attorneys = await o.escalation.matchAttorneys({ country, legal_area: draft.legal_area, service_level: data.escalation.service_level, limit: 3 });
        record(
          "attorney_recommendation",
          offer.recommended_attorneys.length ? "ok" : "skipped",
          offer.recommended_attorneys.length
            ? `Recommended ${offer.recommended_attorneys.map((m) => `${m.attorney.name} (${m.score})`).join(", ")}.`
            : `No available attorney for ${draft.legal_area.replace(/_/g, " ")} in ${country}.`,
        );
      } catch (e) {
        record("attorney_recommendation", "failed", message(e));
      }
    }

    return { request, entity, triage: tri, vault_context, research_memo, contract_review, answer, recorded_advice_id, escalation: offer, steps };
  }

  /**
   * After the client accepts the quote: opens the ticket with the answer and source
   * context attached. Pass attorney_id to choose one of the recommended attorneys;
   * otherwise the best match is assigned automatically.
   */
  async acceptQuote(
    result: PipelineResult,
    client: { id: string; name: string; entity?: string },
    options: { auto_assign?: boolean; attorney_id?: string } = {},
  ): Promise<CreateTicketResult> {
    const escalation = this.options.escalation;
    if (!escalation) throw new Error("No escalation service configured.");
    const { quote, ai_context, sources, title, question } = result.escalation;
    if (!quote) throw new Error("This result has no quote to accept.");
    const entity = client.entity ?? result.entity ?? undefined;
    const created = await escalation.createTicket({
      quote_id: quote.id,
      client: { id: client.id, name: client.name, ...(entity ? { entity } : {}) },
      title,
      question,
      ...(ai_context ? { ai_context } : {}),
      sources,
      auto_assign: options.attorney_id ? false : (options.auto_assign ?? true),
    });
    if (!options.attorney_id) return created;
    const ticket = await escalation.assign(created.ticket.id, options.attorney_id, { role: "system", id: "pipeline" });
    return { ticket, assignment: { assigned: true, reason: `Assigned to the client's chosen attorney (${options.attorney_id}).` } };
  }
}

