// Phase 1 presentation layer: derives the fields the web UI shows from the existing
// triage + aiAnswer outputs. Pure functions only; triage/ai_answer are not modified.

import type { AiAnswer, Category, LegalRequest, NextAction, RiskLevel, TriageResult } from "../schemas.js";

export type Urgency = "low" | "medium" | "high";
/** Phase 1 outcome: self-serve close, paid escalation to a lawyer, or waiting on the requester. */
export type Resolution = "close_matter" | "open_paid_ticket" | "awaiting_info";
export type UiAction = Exclude<NextAction, "open_matter"> | "open_paid_ticket";

export interface Phase1View {
  status: AiAnswer["status"];
  country: string | null;
  legal_area: Category;
  urgency: Urgency;
  key_facts: string[];
  missing_info_questions: string[];
  /** Rule-based heuristic (0 to 1) of how well the request matched the triage rules; not a model probability. */
  confidence: number;
  risk_level: RiskLevel;
  high_risk_flag: boolean;
  route: TriageResult["route"];
  answer: string | null;
  disclaimer: string;
  resolution: Resolution;
  recommended_action: UiAction;
  next_actions: UiAction[];
  reasons: string[];
  fallback_reason: string | null;
  generator: "template" | "claude";
}

const URGENT_TEXT =
  /\b(urgent|urgently|immediately|asap|today|tomorrow|within \d{1,2} (hours|days)|deadline|served)\b/i;
const HIGH_RISK_DOCUMENTS = new Set(["court_notice", "regulator_notice", "demand_letter"]);

/** Phase 1 renames open_matter to the paid escalation product. */
export function toUiAction(action: NextAction): UiAction {
  return action === "open_matter" ? "open_paid_ticket" : action;
}

export function deriveUrgency(request: LegalRequest, triage: TriageResult): Urgency {
  if (triage.high_risk_flag) return "high";
  if (URGENT_TEXT.test(request.question) || request.deadline) return "medium";
  return triage.risk_level === "medium" ? "medium" : "low";
}

export function deriveConfidence(request: LegalRequest, triage: TriageResult): number {
  let score = triage.category === "general" ? 0.55 : 0.85;
  if (triage.high_risk_flag && HIGH_RISK_DOCUMENTS.has(request.document_type)) score = 0.95;
  score -= 0.15 * triage.missing_info_questions.length;
  return Math.round(Math.min(0.95, Math.max(0.2, score)) * 100) / 100;
}

export function deriveKeyFacts(request: LegalRequest, triage: TriageResult): string[] {
  const facts = [`Legal area: ${triage.category.replace(/_/g, " ")}`];
  facts.push(triage.resolved_jurisdiction ? `Country: ${triage.resolved_jurisdiction}` : "Country: not provided");
  if (request.document_type !== "none") facts.push(`Document received: ${request.document_type.replace(/_/g, " ")}`);
  if (request.deadline) facts.push(`Stated deadline: ${request.deadline}`);
  for (const reason of triage.reasons) {
    // Skip reasons already shown as their own fact (category, document type, missing info).
    if (/^(Classified as|Required information|Attached document)/.test(reason)) continue;
    facts.push(reason);
  }
  return facts;
}

export function deriveResolution(answer: AiAnswer): Resolution {
  if (answer.status === "escalated") return "open_paid_ticket";
  if (answer.status === "needs_info") return "awaiting_info";
  return "close_matter";
}

export function buildPhase1View(
  request: LegalRequest,
  triage: TriageResult,
  answer: AiAnswer,
  generator: Phase1View["generator"],
): Phase1View {
  return {
    status: answer.status,
    country: triage.resolved_jurisdiction,
    legal_area: triage.category,
    urgency: deriveUrgency(request, triage),
    key_facts: deriveKeyFacts(request, triage),
    missing_info_questions: answer.missing_info_questions,
    confidence: deriveConfidence(request, triage),
    risk_level: answer.risk_level,
    high_risk_flag: answer.high_risk_flag,
    route: triage.route,
    answer: answer.answer,
    disclaimer: answer.disclaimer,
    resolution: deriveResolution(answer),
    recommended_action: toUiAction(answer.recommended_action),
    next_actions: answer.next_actions.map(toUiAction),
    reasons: triage.reasons,
    fallback_reason: answer.fallback_reason ?? null,
    generator,
  };
}
