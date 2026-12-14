export * from "./schemas.js";
export { VaultValidationError, VaultNotFoundError, type VaultIssue } from "./errors.js";
export { InMemoryVaultStore, type VaultStore } from "./store.js";
export { DocVault, type DocVaultOptions, type DocumentPatch, type AdvicePatch } from "./vault.js";
export { runQuery, findDeadlines, keywordScore, tokenize, daysBetween, type ScoredRecord } from "./query.js";
export {
  createVaultContextProvider,
  formatVaultContext,
  extractKeywords,
  contextCountry,
  adviceFromAiAnswer,
  type ContextRequest,
  type VaultContext,
  type VaultContextOptions,
  type VaultContextProvider,
  type AdviceFromAnswerOptions,
} from "./context.js";
