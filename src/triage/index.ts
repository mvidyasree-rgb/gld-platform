export { triage, classifyCategory } from "./triage.js";
export { extractIntake, findDeadline, followUps, TERMINATION_LETTER } from "./intake_extract.js";
export { documentRequests, detectIssue, detectScenario, isHiringRequest, SCENARIO_IDS } from "./document_requests.js";
export type { DocumentRequest, RequestedDocument } from "./document_requests.js";
export type { IntakeSuggestion, IntakeDocumentType, FollowUp, FollowUpInput } from "./intake_extract.js";
