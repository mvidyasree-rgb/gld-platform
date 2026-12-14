import { z } from "zod";

/** Kinds of documents a requester may attach to a legal request. */
export const DocumentTypeSchema = z.enum([
  "none",
  "contract",
  "policy",
  "court_notice",
  "regulator_notice",
  "demand_letter",
  "other",
]);
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

/** Incoming legal request, as submitted by a business user. */
export const LegalRequestSchema = z.object({
  id: z.string().min(1).optional(),
  question: z.string().trim().min(10, "question must be at least 10 characters").max(10_000),
  /** Governing jurisdiction for the matter (country or ISO code), if known. */
  jurisdiction: z.string().trim().min(2).optional(),
  /** For employment matters: the country where the employee works. */
  employee_country: z.string().trim().min(2).optional(),
  document_type: DocumentTypeSchema.default("none"),
  /** Optional free-text deadline mentioned by the requester (e.g. "respond within 14 days"). */
  deadline: z.string().trim().optional(),
});
export type LegalRequestInput = z.input<typeof LegalRequestSchema>;
export type LegalRequest = z.output<typeof LegalRequestSchema>;

export const CategorySchema = z.enum([
  "employment",
  "contracts",
  "privacy",
  "intellectual_property",
  "litigation_regulatory",
  "general",
]);
export type Category = z.infer<typeof CategorySchema>;

export const RiskLevelSchema = z.enum(["low", "medium", "high"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

/** Where triage sends the request next. */
export const RouteSchema = z.enum(["self_serve", "needs_info", "escalate_to_counsel"]);
export type Route = z.infer<typeof RouteSchema>;

export const TriageResultSchema = z.object({
  category: CategorySchema,
  risk_level: RiskLevelSchema,
  high_risk_flag: z.boolean(),
  route: RouteSchema,
  resolved_jurisdiction: z.string().nullable(),
  missing_info_questions: z.array(z.string()),
  reasons: z.array(z.string()),
});
export type TriageResult = z.infer<typeof TriageResultSchema>;

/** Actions offered to the requester after an answer. */
export const NextActionSchema = z.enum([
  "close_matter",
  "open_matter",
  "provide_more_info",
  "ask_follow_up",
]);
export type NextAction = z.infer<typeof NextActionSchema>;

export const AiAnswerSchema = z.object({
  status: z.enum(["answered", "needs_info", "escalated"]),
  answer: z.string().nullable(),
  risk_level: RiskLevelSchema,
  high_risk_flag: z.boolean(),
  missing_info_questions: z.array(z.string()),
  disclaimer: z.string().min(1),
  next_actions: z.array(NextActionSchema).min(1),
  recommended_action: NextActionSchema,
  /** Set when the answer generator could not answer and the request was handed to counsel. */
  fallback_reason: z.string().optional(),
});
export type AiAnswer = z.infer<typeof AiAnswerSchema>;
