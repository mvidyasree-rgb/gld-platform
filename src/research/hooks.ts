// Opt-in helpers for triage / ai_answer. Nothing in those modules calls these yet.
//
//   const q = researchQueryFromTriage(request, triageResult);
//   if (q) {
//     const memo = await research.memo(q);
//     const promptBlock = formatMemoForPrompt(memo);   // e.g. for an answer prompt
//   }

import type { ResearchMemo, ResearchQueryInput } from "./schemas.js";

/** The parts of a triage request and result this module reads (structural; no runtime coupling). */
export interface TriageLikeRequest {
  question: string;
  jurisdiction?: string | undefined;
  employee_country?: string | undefined;
}
export interface TriageLikeResult {
  category: string;
  resolved_jurisdiction: string | null;
}

/** Triage categories mapped to research topic paths. */
export const CATEGORY_TOPICS: Record<string, string[]> = {
  employment: ["employment"],
  contracts: ["contracts"],
  privacy: ["data_protection"],
  intellectual_property: ["intellectual_property"],
  litigation_regulatory: ["litigation", "regulatory"],
  general: [],
};

/**
 * Builds a research query from a triaged request. Returns null when no jurisdiction is
 * known, since research without one would be misleading.
 */
export function researchQueryFromTriage(
  request: TriageLikeRequest,
  triage: TriageLikeResult,
  options: { extraJurisdictions?: string[]; as_of?: string; entity?: string } = {},
): ResearchQueryInput | null {
  const primary = triage.resolved_jurisdiction ?? request.employee_country ?? request.jurisdiction;
  if (!primary) return null;
  return {
    question: request.question,
    jurisdictions: [primary, ...(options.extraJurisdictions ?? [])],
    topics: CATEGORY_TOPICS[triage.category] ?? [],
    ...(options.as_of ? { as_of: options.as_of } : {}),
    ...(options.entity ? { entity: options.entity } : {}),
  };
}

/** Compact memo text for a prompt: short answer, cited points, warnings and sources. */
export function formatMemoForPrompt(memo: ResearchMemo, maxChars = 6_000): string {
  const lines = [`Research (law as of ${memo.as_of}, confidence ${memo.confidence}):`, memo.short_answer];
  for (const s of memo.sections) {
    lines.push(`${s.jurisdiction}:`, ...s.points.map((p) => `- ${p.text} ${p.citations.map((n) => `[${n}]`).join("")}`));
  }
  const warnings = memo.changing_law_flags.filter((f) => f.severity === "warning");
  if (warnings.length) lines.push("Caveats:", ...warnings.map((f) => `- ${f.message}`));
  lines.push("Sources:", ...memo.citations.map((c) => `[${c.n}] ${c.citation} (${c.jurisdiction}, verified ${c.last_verified_on})`));
  const text = lines.join("\n");
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}
