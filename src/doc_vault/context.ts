// Plug-in helpers so triage / ai_answer (or the web layer) can use the vault later
// without any change to those modules. Everything here is opt-in: nothing calls it yet.
//
// Typical wiring later:
//   const provider = createVaultContextProvider(vault);
//   const ctx = await provider.getContext(request, triageResult, { entity: "Acme GmbH" });
//   const promptBlock = formatVaultContext(ctx);   // e.g. appended to an answer prompt
//   await vault.addAdvice(adviceFromAiAnswer(request, triageResult, answer, { entity: "Acme GmbH" })!);

import type { AiAnswer, TriageResult } from "../schemas.js";
import { tokenize } from "./query.js";
import type { AdviceInput, UpcomingDeadline, VaultAdvice, VaultDocument } from "./schemas.js";
import type { DocVault } from "./vault.js";

/** The parts of a triage LegalRequest the vault looks at (structural, so no runtime coupling). */
export interface ContextRequest {
  question: string;
  jurisdiction?: string | undefined;
  employee_country?: string | undefined;
}

export interface VaultContextOptions {
  /** Restrict to one entity (LegalRequest has no entity field yet). */
  entity?: string;
  counterparty?: string;
  maxDocuments?: number;
  maxAdvice?: number;
  /** Deadline look-ahead in days. */
  deadlineWindowDays?: number;
}

export interface VaultContext {
  country: string | null;
  keywords: string[];
  documents: VaultDocument[];
  advice: VaultAdvice[];
  upcoming_deadlines: UpcomingDeadline[];
}

export interface VaultContextProvider {
  getContext(request: ContextRequest, triage?: TriageResult, options?: VaultContextOptions): Promise<VaultContext>;
}

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could do does did for from has have how i if in into is it its " +
    "may me might must my no not of on or our should so than that the their them then there these they this " +
    "to too us was we were what when where which who why will with would you your about any some also " +
    "need needs want get got make one two after before under over between without within more most other such"
  ).split(" "),
);

/** Distinct content words from a question, in order, stopwords removed. */
export function extractKeywords(question: string, max = 12): string[] {
  const words = tokenize(question).filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(words)].slice(0, max);
}

/** Country to scope the lookup by: triage's resolved jurisdiction first, then the request's own fields. */
export function contextCountry(request: ContextRequest, triage?: TriageResult): string | null {
  return triage?.resolved_jurisdiction ?? request.employee_country ?? request.jurisdiction ?? null;
}

export function createVaultContextProvider(vault: DocVault): VaultContextProvider {
  return {
    async getContext(request, triage, options = {}) {
      const country = contextCountry(request, triage);
      const keywords = extractKeywords(request.question);
      const scope = {
        ...(country ? { country } : {}),
        ...(options.entity ? { entity: options.entity } : {}),
        ...(options.counterparty ? { counterparty: options.counterparty } : {}),
      };
      const anyText = keywords.join(" ");

      const [documents, advice, upcoming_deadlines] = await Promise.all([
        keywords.length ? vault.documents({ ...scope, any_text: anyText, limit: options.maxDocuments ?? 5 }) : [],
        keywords.length ? vault.advice({ ...scope, any_text: anyText, limit: options.maxAdvice ?? 5 }) : [],
        vault.upcomingDeadlines({ ...scope, within_days: options.deadlineWindowDays ?? 30 }),
      ]);
      return { country, keywords, documents, advice, upcoming_deadlines };
    },
  };
}

/** Compact plain-text block describing the context, suitable for an answer prompt. Empty string if nothing found. */
export function formatVaultContext(ctx: VaultContext): string {
  const sections: string[] = [];
  if (ctx.documents.length) {
    sections.push(
      "Relevant documents on file:\n" +
        ctx.documents
          .map((d) => {
            const meta = [d.doc_type, d.counterparty && `with ${d.counterparty}`, d.effective_date && `effective ${d.effective_date}`, d.expiry_date && `expires ${d.expiry_date}`]
              .filter(Boolean)
              .join(", ");
            const terms = d.key_terms.length ? ` Key terms: ${d.key_terms.join("; ")}.` : "";
            return `- ${d.title} (${meta}). ${d.summary}${terms}`.trim();
          })
          .join("\n"),
    );
  }
  if (ctx.advice.length) {
    sections.push(
      "Past advice on similar questions:\n" +
        ctx.advice.map((a) => `- ${a.title} (${a.source_type}, ${a.country}): ${a.summary || a.advice}`).join("\n"),
    );
  }
  if (ctx.upcoming_deadlines.length) {
    sections.push(
      "Upcoming deadlines:\n" +
        ctx.upcoming_deadlines
          .map((d) => `- ${d.date} (${d.days_until < 0 ? `${-d.days_until} days overdue` : `in ${d.days_until} days`}): ${d.label} — ${d.title}`)
          .join("\n"),
    );
  }
  return sections.join("\n\n");
}

export interface AdviceFromAnswerOptions {
  entity: string;
  title?: string;
  counterparty?: string;
  tags?: string[];
  related_document_ids?: string[];
}

/**
 * Builds an AdviceInput from a completed aiAnswer so it can be saved with vault.addAdvice.
 * Returns null when there is no answered response to keep (needs_info, escalated).
 */
export function adviceFromAiAnswer(
  request: ContextRequest,
  triage: TriageResult,
  answer: AiAnswer,
  options: AdviceFromAnswerOptions,
): AdviceInput | null {
  if (answer.status !== "answered" || !answer.answer) return null;
  const country = contextCountry(request, triage);
  if (!country) return null;
  const question = request.question.trim();
  return {
    title: options.title ?? (question.length > 120 ? `${question.slice(0, 117)}...` : question),
    entity: options.entity,
    country,
    ...(options.counterparty ? { counterparty: options.counterparty } : {}),
    source_type: "ai_answer",
    question,
    advice: answer.answer,
    summary: "",
    key_terms: extractKeywords(question, 8),
    tags: [triage.category, `risk:${answer.risk_level}`, ...(options.tags ?? [])],
    related_document_ids: options.related_document_ids ?? [],
  };
}
