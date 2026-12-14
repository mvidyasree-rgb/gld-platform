// Plug-in points for ai_answer and doc_vault. Neither module is imported at runtime:
// ai_answer output is read structurally, and doc_vault types are imported as types only.

import type { AdviceInput, VaultAdvice } from "../doc_vault/index.js";
import type { AiContext, LegalArea, Ticket, TicketSource } from "./schemas.js";

// ---------- ai_answer → escalation ----------

/** The parts of an ai_answer result this module reads. */
export interface AiAnswerLike {
  status: "answered" | "needs_info" | "escalated";
  answer: string | null;
  risk_level: "low" | "medium" | "high";
  high_risk_flag: boolean;
  missing_info_questions: string[];
  recommended_action: string;
  next_actions?: string[];
  fallback_reason?: string | undefined;
}

/**
 * True when the answer recommends a paid matter. ai_answer lists open_matter as an
 * option on every answer, so only the recommended action counts.
 */
export function shouldOfferEscalation(answer: AiAnswerLike): boolean {
  return answer.recommended_action === "open_matter";
}

export interface EscalationDraft {
  title: string;
  question: string;
  country: string | null;
  legal_area: LegalArea;
  ai_context: AiContext;
  sources: TicketSource[];
}

const LEGAL_AREAS: readonly LegalArea[] = ["employment", "contracts", "privacy", "intellectual_property", "litigation_regulatory", "general"];

/**
 * Prefills a ticket from a request, its triage result and the AI answer. Pass the
 * returned country/legal_area to quote(), then the rest to createTicket().
 */
export function escalationFromAiAnswer(
  request: { question: string; jurisdiction?: string | undefined; employee_country?: string | undefined },
  answer: AiAnswerLike,
  triage?: { category: string; resolved_jurisdiction: string | null },
  sources: TicketSource[] = [],
): EscalationDraft {
  const category = triage?.category as LegalArea | undefined;
  const firstLine = request.question.trim().split(/\r?\n/)[0]!;
  return {
    title: firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine,
    question: request.question,
    country: triage?.resolved_jurisdiction ?? request.employee_country ?? request.jurisdiction ?? null,
    legal_area: category && LEGAL_AREAS.includes(category) ? category : "general",
    ai_context: {
      status: answer.status,
      answer: answer.answer,
      risk_level: answer.risk_level,
      high_risk_flag: answer.high_risk_flag,
      missing_info_questions: answer.missing_info_questions,
      recommended_action: answer.recommended_action,
      ...(answer.fallback_reason ? { fallback_reason: answer.fallback_reason } : {}),
    },
    sources,
  };
}

// ---------- post-resolution ----------

/** Runs after a ticket is resolved. A failure is recorded on the ticket; it never undoes the resolution. */
export interface PostResolutionHook {
  name: string;
  onResolved(ticket: Ticket): Promise<{ record_id?: string | null } | void>;
}

/** The DocVault method the recorder uses. */
export interface AdviceWriter {
  addAdvice(input: AdviceInput): Promise<Pick<VaultAdvice, "id">>;
}

export function adviceFromTicket(ticket: Ticket): AdviceInput {
  const opinion = ticket.opinion;
  if (!opinion) throw new Error(`Ticket ${ticket.number} has no attorney opinion.`);
  const caveats = opinion.caveats.length ? `\n\nCaveats:\n${opinion.caveats.map((c) => `- ${c}`).join("\n")}` : "";
  return {
    title: `${ticket.number}: ${ticket.title}`,
    entity: ticket.client.entity ?? ticket.client.name,
    country: ticket.country,
    source_type: "external_counsel",
    question: ticket.question,
    advice: `${opinion.advice}${caveats}`,
    advised_by: opinion.attorney_name,
    summary: opinion.summary,
    key_terms: [ticket.legal_area.replace(/_/g, " "), ticket.matter_type.replace(/_/g, " ")],
    tags: ["attorney_opinion", ticket.number, ...(opinion.follow_up_recommended ? ["follow_up"] : [])],
  };
}

/** Records the final attorney opinion in doc_vault as external-counsel advice. */
export function docVaultAdviceRecorder(vault: AdviceWriter): PostResolutionHook {
  return {
    name: "doc_vault",
    async onResolved(ticket) {
      const saved = await vault.addAdvice(adviceFromTicket(ticket));
      return { record_id: saved.id };
    },
  };
}
