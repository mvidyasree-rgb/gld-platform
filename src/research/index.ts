// Phase 4: jurisdiction/topic research memos and multi-jurisdiction comparisons.
export * from "./schemas.js";
export { ResearchValidationError, type ResearchIssue } from "./errors.js";
export { normalizeJurisdiction, applicableJurisdictions, EU_MEMBER_STATES } from "./jurisdictions.js";
export {
  InMemorySourceLibrary,
  rankSources,
  scoreSource,
  topicsRelated,
  extractKeywords,
  type SourceProvider,
  type SourceSearch,
} from "./sources.js";
export { daysBetween, statusAsOf, flagsForSource, type StatusAsOf } from "./changes.js";
export {
  buildMemo,
  buildComparison,
  gatherSources,
  CitationRegistry,
  templateSynthesizer,
  RESEARCH_DISCLAIMER,
  type JurisdictionSources,
  type MemoSynthesizer,
  type SynthesisInput,
} from "./research.js";
export { ResearchService, type ResearchServiceOptions } from "./service.js";
export {
  docVaultResearchContext,
  staticResearchContext,
  type ResearchContextQuery,
  type ResearchContextSource,
  type VaultSearchReader,
  type DocVaultResearchOptions,
} from "./context.js";
export { researchQueryFromTriage, formatMemoForPrompt, CATEGORY_TOPICS, type TriageLikeRequest, type TriageLikeResult } from "./hooks.js";
