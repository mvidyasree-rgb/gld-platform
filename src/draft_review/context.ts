// Context plug-in point. draft_review depends only on the ReviewContextSource
// interface; docVaultContextSource adapts a doc_vault DocVault to it. The vault is
// typed structurally, so draft_review has no runtime dependency on doc_vault.

import type { DeadlineQueryInput, UpcomingDeadline, VaultAdvice, VaultDocument, VaultQueryInput } from "../doc_vault/index.js";
import type { ContractType, ReviewContextInput } from "./schemas.js";

export interface ContextQuery {
  country: string;
  counterparty?: string | undefined;
  entity?: string | undefined;
  contract_type?: ContractType | undefined;
  /** Free-text keywords to find related advice. */
  keywords?: string[] | undefined;
}

export interface ReviewContextSource {
  getReviewContext(query: ContextQuery): Promise<ReviewContextInput>;
}

/** The DocVault methods the adapter uses. */
export interface VaultReader {
  documents(query?: Omit<VaultQueryInput, "kind" | "source_type">): Promise<VaultDocument[]>;
  advice(query?: Omit<VaultQueryInput, "kind" | "doc_type">): Promise<VaultAdvice[]>;
  upcomingDeadlines(query?: DeadlineQueryInput): Promise<UpcomingDeadline[]>;
}

export interface DocVaultContextOptions {
  maxDocuments?: number;
  maxAdvice?: number;
  deadlineWindowDays?: number;
}

/** Fetches related documents, past advice and deadlines from doc_vault for a review, draft or workflow. */
export function docVaultContextSource(vault: VaultReader, options: DocVaultContextOptions = {}): ReviewContextSource {
  const maxDocuments = options.maxDocuments ?? 10;
  const maxAdvice = options.maxAdvice ?? 5;

  return {
    async getReviewContext(q) {
      // Documents with the counterparty are the most relevant; otherwise fall back to the country.
      const scope = q.counterparty
        ? { counterparty: q.counterparty, ...(q.entity ? { entity: q.entity } : {}) }
        : { country: q.country, ...(q.entity ? { entity: q.entity } : {}) };
      const keywords = (q.keywords ?? []).join(" ").trim();

      const [documents, advice, deadlines] = await Promise.all([
        vault.documents({ ...scope, limit: maxDocuments }),
        q.counterparty || keywords
          ? vault.advice({ ...scope, ...(keywords ? { any_text: keywords } : {}), limit: maxAdvice })
          : Promise.resolve([]),
        vault.upcomingDeadlines({ ...scope, within_days: options.deadlineWindowDays ?? 60 }),
      ]);

      const notes = documents
        .filter((d) => q.counterparty && d.counterparty)
        .map(
          (d) =>
            `Existing ${d.doc_type.replace(/_/g, " ")} with ${d.counterparty} on file: "${d.title}"` +
            (d.expiry_date ? `, expires ${d.expiry_date}` : "") +
            ".",
        );

      return {
        related_documents: documents.map((d) => ({
          id: d.id,
          title: d.title,
          doc_type: d.doc_type,
          ...(d.expiry_date ? { expiry_date: d.expiry_date } : {}),
          summary: d.summary,
        })),
        past_advice: advice.map((a) => ({ id: a.id, title: a.title, summary: a.summary || a.advice.slice(0, 300) })),
        upcoming_deadlines: deadlines.map((d) => ({ label: d.label, date: d.date, title: d.title, days_until: d.days_until })),
        notes,
      };
    },
  };
}

/** Static context, e.g. for tests or when context comes from somewhere other than the vault. */
export function staticContextSource(context: ReviewContextInput): ReviewContextSource {
  return { getReviewContext: async () => context };
}
