// Optional context plug-in: internal precedents (past advice, related documents).
// research depends only on ResearchContextSource; docVaultResearchContext adapts a
// doc_vault DocVault via a type-only import, so there is no runtime dependency.

import type { VaultAdvice, VaultDocument, VaultQueryInput } from "../doc_vault/index.js";
import type { InternalPrecedent } from "./schemas.js";

export interface ResearchContextQuery {
  jurisdictions: string[];
  topics: string[];
  keywords: string[];
  entity?: string | undefined;
}

export interface ResearchContextSource {
  getPrecedents(query: ResearchContextQuery): Promise<InternalPrecedent[]>;
}

/** The DocVault methods the adapter uses. */
export interface VaultSearchReader {
  advice(query?: Omit<VaultQueryInput, "kind" | "doc_type">): Promise<VaultAdvice[]>;
  documents(query?: Omit<VaultQueryInput, "kind" | "source_type">): Promise<VaultDocument[]>;
}

export interface DocVaultResearchOptions {
  maxAdvicePerJurisdiction?: number;
  maxDocumentsPerJurisdiction?: number;
}

export function docVaultResearchContext(vault: VaultSearchReader, options: DocVaultResearchOptions = {}): ResearchContextSource {
  return {
    async getPrecedents(q) {
      const any_text = [...q.keywords, ...q.topics.flatMap((t) => t.split(/[._]/))].join(" ").trim();
      if (!any_text) return [];
      const perJurisdiction = await Promise.all(
        q.jurisdictions.map(async (country) => {
          const scope = { country, any_text, ...(q.entity ? { entity: q.entity } : {}) };
          const [advice, documents] = await Promise.all([
            vault.advice({ ...scope, limit: options.maxAdvicePerJurisdiction ?? 3 }),
            vault.documents({ ...scope, limit: options.maxDocumentsPerJurisdiction ?? 2 }),
          ]);
          return [
            ...advice.map((a): InternalPrecedent => ({ kind: "advice", id: a.id, title: a.title, jurisdiction: a.country, summary: a.summary || a.advice.slice(0, 300) })),
            ...documents.map((d): InternalPrecedent => ({ kind: "document", id: d.id, title: d.title, jurisdiction: d.country, summary: d.summary || d.doc_type.replace(/_/g, " ") })),
          ];
        }),
      );
      const seen = new Set<string>();
      return perJurisdiction.flat().filter((p) => !seen.has(p.id) && seen.add(p.id));
    },
  };
}

export function staticResearchContext(precedents: InternalPrecedent[]): ResearchContextSource {
  return { getPrecedents: async () => precedents };
}
