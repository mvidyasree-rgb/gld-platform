// Paid attorney / ticket escalation: matching, fixed-fee quotes, ticket lifecycle, hooks.
export * from "./schemas.js";
export { AttorneySchema } from "./schemas.js";
export { EscalationError, EscalationValidationError, type EscalationErrorCode, type EscalationIssue } from "./errors.js";
export { matchAttorneys, autoAssign, scoreAttorney, ineligibilityReason, SCORE_WEIGHTS, type AutoAssignResult } from "./matching.js";
export { calculateQuote, parseFeeSchedule, findFeeEntry, taxRateFor, formatMoney } from "./quoting.js";
export { startSla, pauseSla, resumeSla, completeSla, slaStatus, type SlaStatus } from "./sla.js";
export { TRANSITIONS, TRANSITION_ROLES, FINAL_STATUSES, canTransition, isFinal } from "./lifecycle.js";
export {
  InMemoryAttorneyDirectory,
  InMemoryTicketStore,
  type AttorneyDirectory,
  type TicketStore,
  type TicketQuery,
  type StoredQuote,
} from "./store.js";
export {
  shouldOfferEscalation,
  escalationFromAiAnswer,
  docVaultAdviceRecorder,
  adviceFromTicket,
  type AiAnswerLike,
  type EscalationDraft,
  type PostResolutionHook,
  type AdviceWriter,
} from "./hooks.js";
export { EscalationService, type EscalationServiceOptions, type CreateTicketResult } from "./service.js";
