// Phase 3: contract review, drafting and fixed-step workflows.
export * from "./schemas.js";
export { DraftReviewValidationError, parseOrThrow, type DraftReviewIssue } from "./errors.js";
export { normalizeCountry, sameCountry, GDPR_COUNTRIES } from "./countries.js";
export { BUILTIN_LOCAL_LAW_RULES } from "./local_law.js";
export { BASELINE_RISK_RULES, DEFAULT_VENDOR_PLAYBOOK } from "./playbooks.js";
export { reviewContract, splitClauses, evaluateRule, ruleApplies, summarizeRisk, REVIEW_DISCLAIMER } from "./review.js";
export {
  draftDocument,
  defineTemplate,
  TemplateRegistry,
  BUILTIN_TEMPLATES,
  DRAFT_DISCLAIMER,
  DraftDocTypeSchema,
  DraftRequestSchema,
  mutualNdaTemplate,
  employmentAgreementGermanyTemplate,
  employmentAgreementUkTemplate,
  noticeReplyTemplate,
  formatDate,
  formatMoney,
  contextNotes,
  type DraftDocType,
  type DraftDocument,
  type DraftRequest,
  type DraftSection,
  type DraftTemplate,
  type RenderedDraft,
} from "./drafting.js";
export {
  docVaultContextSource,
  staticContextSource,
  type ContextQuery,
  type ReviewContextSource,
  type VaultReader,
  type DocVaultContextOptions,
} from "./context.js";
export {
  runWorkflow,
  defineWorkflow,
  type StepContext,
  type StepOutcome,
  type StepResult,
  type StepStatus,
  type WorkflowDefinition,
  type WorkflowHooks,
  type WorkflowRun,
  type WorkflowRunOptions,
  type WorkflowStatus,
  type WorkflowStep,
} from "./workflow.js";
export {
  vendorContractReviewWorkflow,
  createChecklistWorkflow,
  VendorReviewInputSchema,
  type VendorReviewInput,
  type VendorReviewInputRaw,
  type ApprovalRoute,
  type ChecklistItem,
  type ChecklistItemDefinition,
} from "./workflows.js";
