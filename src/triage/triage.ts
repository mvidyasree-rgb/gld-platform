import {
  LegalRequestSchema,
  TriageResultSchema,
  type Category,
  type LegalRequest,
  type LegalRequestInput,
  type RiskLevel,
  type TriageResult,
} from "../schemas.js";

const CATEGORY_KEYWORDS: Record<Exclude<Category, "general">, RegExp> = {
  litigation_regulatory:
    /\b(court|tribunal|lawsuit|sued|suing|summons|subpoena|claim form|regulator|regulatory|enforcement|investigation|dawn raid|penalt(y|ies))\b/i,
  employment:
    /\b(employee|employer|employment|hire|hiring|terminat\w*|dismiss\w*|fire|fired|redundan\w*|layoff|salary|payroll|overtime|notice period|probation|severance|parental leave|contractor)\b/i,
  privacy: /\b(gdpr|ccpa|personal data|data protection|privacy|data breach|dsar|cookie)\b/i,
  intellectual_property: /\b(trademark|copyright|patent|licen[cs]e|ip rights|infring\w*)\b/i,
  contracts: /\b(contract|agreement|nda|msa|sow|clause|indemnit\w*|liability cap|renewal|terms and conditions)\b/i,
};

/** Signals that a matter needs a lawyer regardless of category. */
const HIGH_RISK_PATTERNS: RegExp[] = [
  /\b(court|tribunal) (notice|order|summons|claim|papers|filing)\b/i,
  /\b(summons|subpoena|claim form|writ|statement of claim)\b/i,
  /\b(served|received) (with )?(a |an )?(legal |court )?(notice|papers|claim)\b/i,
  /\bregulator\w*\b.*\b(notice|letter|inquiry|enquiry|investigation|request)\b/i,
  /\b(notice|letter|inquiry|enquiry|investigation)\b.*\bregulator\w*\b/i,
  /\b(dawn raid|enforcement action|criminal|police)\b/i,
  /\b(lawsuit|being sued|threaten\w* (to sue|litigation|legal action))\b/i,
  /\bdata breach\b/i,
];

const HIGH_RISK_DOCUMENTS = new Set<LegalRequest["document_type"]>([
  "court_notice",
  "regulator_notice",
  "demand_letter",
]);

/** Categories that cannot be answered without knowing the governing jurisdiction. */
const JURISDICTION_SENSITIVE = new Set<Category>([
  "employment",
  "contracts",
  "privacy",
  "litigation_regulatory",
]);

const MEDIUM_RISK_PATTERNS: RegExp[] = [
  /\b(terminat\w*|dismiss\w*|fire|fired|redundan\w*|layoff|indemnit\w*|liability|penalt(y|ies)|breach)\b/i,
];

export function classifyCategory(question: string, documentType: LegalRequest["document_type"]): Category {
  if (documentType === "court_notice" || documentType === "regulator_notice") {
    return "litigation_regulatory";
  }
  for (const [category, pattern] of Object.entries(CATEGORY_KEYWORDS) as [Category, RegExp][]) {
    if (pattern.test(question)) return category;
  }
  return "general";
}

/**
 * Deterministic, rule-based triage of a legal request.
 * Validates the input, classifies it, assesses risk and lists any information
 * that must be collected before an answer can be given.
 */
export function triage(input: LegalRequestInput): TriageResult {
  const request = LegalRequestSchema.parse(input);
  const { question, document_type } = request;

  const category = classifyCategory(question, document_type);
  const reasons: string[] = [`Classified as ${category}.`];
  const missing_info_questions: string[] = [];

  // --- Risk assessment -----------------------------------------------------
  const highRiskDoc = HIGH_RISK_DOCUMENTS.has(document_type);
  const highRiskText = HIGH_RISK_PATTERNS.some((p) => p.test(question));
  const high_risk_flag = highRiskDoc || highRiskText;
  if (highRiskDoc) reasons.push(`Attached document is a ${document_type}.`);
  if (highRiskText) reasons.push("Question references a court, regulator, litigation or enforcement event.");

  let risk_level: RiskLevel = "low";
  if (high_risk_flag) {
    risk_level = "high";
  } else if (MEDIUM_RISK_PATTERNS.some((p) => p.test(question))) {
    risk_level = "medium";
    reasons.push("Question involves termination, liability or breach.");
  }

  // --- Missing information -------------------------------------------------
  const resolved_jurisdiction =
    category === "employment"
      ? request.employee_country ?? null
      : request.jurisdiction ?? request.employee_country ?? null;

  if (category === "employment" && !request.employee_country) {
    missing_info_questions.push("In which country is the employee based (where do they normally work)?");
  } else if (JURISDICTION_SENSITIVE.has(category) && !resolved_jurisdiction) {
    missing_info_questions.push(
      category === "contracts"
        ? "Which country's law governs the contract (see the governing-law clause)?"
        : "Which country or jurisdiction does this matter relate to?",
    );
  }
  if (high_risk_flag && !request.deadline) {
    missing_info_questions.push("What is the response deadline stated in the notice, and when was it received?");
  }
  if (missing_info_questions.length > 0) reasons.push("Required information is missing.");

  // --- Routing -------------------------------------------------------------
  // High risk always goes to counsel (even with gaps: counsel collects the rest).
  const route: TriageResult["route"] = high_risk_flag
    ? "escalate_to_counsel"
    : missing_info_questions.length > 0
      ? "needs_info"
      : "self_serve";

  return TriageResultSchema.parse({
    category,
    risk_level,
    high_risk_flag,
    route,
    resolved_jurisdiction,
    missing_info_questions,
    reasons,
  });
}
