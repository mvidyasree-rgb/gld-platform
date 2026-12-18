import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);

export const SeveritySchema = z.enum(["low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof SeveritySchema>;
export const SEVERITY_ORDER: Record<Severity, number> = { low: 1, medium: 2, high: 3, critical: 4 };

export const ContractTypeSchema = z.enum(["vendor", "customer", "nda", "employment", "lease", "other"]);
export type ContractType = z.infer<typeof ContractTypeSchema>;

export const ClauseCategorySchema = z.enum([
  "liability",
  "indemnity",
  "termination",
  "renewal",
  "payment",
  "confidentiality",
  "governing_law",
  "intellectual_property",
  "data_protection",
  "non_compete",
  "amendment",
  "other",
]);
export type ClauseCategory = z.infer<typeof ClauseCategorySchema>;

/** A regex source string, compiled case-insensitively. Invalid regexes fail validation. */
export const PatternSchema = z
  .string()
  .min(1)
  .max(500)
  .refine((src) => {
    try {
      new RegExp(src, "i");
      return true;
    } catch {
      return false;
    }
  }, "must be a valid regular expression");

const patternList = z.array(PatternSchema).min(1).max(50);

/** How a rule decides whether a contract breaks it. */
export const RuleCheckSchema = z.discriminatedUnion("kind", [
  z
    .object({
      /** Flags each clause matching any pattern, unless the same clause also matches an `unless` pattern. */
      kind: z.literal("prohibited"),
      patterns: patternList,
      unless: z.array(PatternSchema).max(50).default([]),
    })
    .strict(),
  z
    .object({
      /** Flags the contract when no clause matches any pattern. */
      kind: z.literal("required"),
      patterns: patternList,
    })
    .strict(),
  z
    .object({
      /** Flags the contract when some clause matches `when` but no clause matches `patterns`. */
      kind: z.literal("required_if"),
      when: patternList,
      patterns: patternList,
    })
    .strict(),
  z
    .object({
      /** Flags each clause with a sentence in which every group has a matching pattern, unless that sentence also matches an `unless` pattern. */
      kind: z.literal("all_of"),
      groups: z.array(patternList).min(2).max(5),
      unless: z.array(PatternSchema).max(50).default([]),
    })
    .strict(),
  z
    .object({
      /** In clauses matching `clause_patterns`, reads the number captured by `value_pattern` and checks it against min/max. */
      kind: z.literal("numeric_limit"),
      clause_patterns: patternList,
      value_pattern: PatternSchema.refine(
        (src) => (new RegExp(`${src}|`).exec("")?.length ?? 0) > 1,
        "must contain a capture group for the number",
      ),
      min: z.number().optional(),
      max: z.number().optional(),
      unit: text(30).optional(),
    })
    .strict()
    .refine((c) => c.min !== undefined || c.max !== undefined, { message: "set min, max or both", path: ["min"] })
    .refine((c) => c.min === undefined || c.max === undefined || c.min <= c.max, {
      message: "min must not exceed max",
      path: ["max"],
    }),
]);
export type RuleCheck = z.output<typeof RuleCheckSchema>;

export const RedlineTemplateSchema = z
  .object({
    action: z.enum(["replace", "insert", "delete"]),
    /** Proposed wording; required for replace and insert. */
    text: z.string().trim().max(5_000).optional(),
    rationale: text(1_000),
  })
  .strict()
  .refine((r) => r.action === "delete" || !!r.text, { message: "text is required for replace and insert", path: ["text"] });
export type RedlineTemplate = z.output<typeof RedlineTemplateSchema>;

export const PlaybookRuleSchema = z
  .object({
    id: text(100),
    title: text(200),
    category: ClauseCategorySchema,
    severity: SeveritySchema,
    check: RuleCheckSchema,
    /** Explanation shown with each finding. */
    guidance: text(2_000),
    redline: RedlineTemplateSchema.optional(),
    /** Limit the rule to these contract types (default: all). */
    applies_to: z.array(ContractTypeSchema).min(1).optional(),
    /** Limit the rule to these countries (default: all). */
    countries: z.array(text(100)).min(1).optional(),
  })
  .strict();
export type PlaybookRuleInput = z.input<typeof PlaybookRuleSchema>;
export type PlaybookRule = z.output<typeof PlaybookRuleSchema>;

export const PlaybookSchema = z
  .object({
    id: text(100),
    name: text(200),
    rules: z.array(PlaybookRuleSchema).max(500),
  })
  .strict()
  .superRefine((p, ctx) => {
    const seen = new Set<string>();
    p.rules.forEach((r, i) => {
      if (seen.has(r.id)) ctx.addIssue({ code: "custom", path: ["rules", i, "id"], message: `duplicate rule id "${r.id}"` });
      seen.add(r.id);
    });
  });
export type PlaybookInput = z.input<typeof PlaybookSchema>;
export type Playbook = z.output<typeof PlaybookSchema>;

/**
 * Optional background for a review or workflow, e.g. from doc_vault. Informational:
 * it is reported alongside findings and never changes which rules fire.
 */
export const ReviewContextSchema = z
  .object({
    related_documents: z
      .array(z.object({ id: text(100), title: text(300), doc_type: text(60), expiry_date: z.string().optional(), summary: z.string().default("") }))
      .default([]),
    past_advice: z.array(z.object({ id: text(100), title: text(300), summary: z.string().default("") })).default([]),
    upcoming_deadlines: z.array(z.object({ label: text(200), date: z.string(), title: text(300), days_until: z.number() })).default([]),
    notes: z.array(text(1_000)).default([]),
  })
  .strict();
export type ReviewContextInput = z.input<typeof ReviewContextSchema>;
export type ReviewContext = z.output<typeof ReviewContextSchema>;

export const ContractReviewInputSchema = z
  .object({
    title: text(300).optional(),
    country: text(100),
    contract_type: ContractTypeSchema,
    counterparty: text(200).optional(),
    text: z.string().trim().min(20, "contract text must be at least 20 characters").max(500_000),
    playbook: PlaybookSchema,
    /** Add the built-in local-law checks for `country` (default true). */
    use_local_law: z.boolean().default(true),
    /** Add GLD's built-in checks for plainly one-sided clauses, for every contract type and country (default true). */
    use_baseline_checks: z.boolean().default(true),
    /** Extra local-law rules, e.g. from your own knowledge base. */
    local_law_rules: z.array(PlaybookRuleSchema).max(500).default([]),
    context: ReviewContextSchema.optional(),
  })
  .strict();
export type ContractReviewInput = z.input<typeof ContractReviewInputSchema>;

export interface Clause {
  id: string;
  /** e.g. "7" or "7.2"; null for unnumbered text such as a preamble. */
  number: string | null;
  heading: string | null;
  text: string;
}

export interface Finding {
  id: string;
  rule_id: string;
  source: "playbook" | "local_law" | "baseline" | "agent";
  title: string;
  category: ClauseCategory;
  severity: Severity;
  /** null when the finding is about a missing clause. */
  clause_id: string | null;
  clause_number: string | null;
  excerpt: string | null;
  issue: string;
  guidance: string;
}

export interface RiskyClause {
  clause_id: string;
  number: string | null;
  heading: string | null;
  excerpt: string;
  severity: Severity;
  finding_ids: string[];
}

export interface SuggestedRedline {
  finding_id: string;
  clause_id: string | null;
  clause_number: string | null;
  action: "replace" | "insert" | "delete";
  original_text: string | null;
  proposed_text: string;
  rationale: string;
}

/**
 * "no_issues_detected" means the automatic checks recognised no issue. It is deliberately not a
 * signing verdict: rules only see what they were written for, so an empty result never means the
 * contract is safe to sign.
 */
export type Recommendation = "no_issues_detected" | "negotiate" | "escalate_to_counsel";

export interface RiskSummary {
  overall: Severity | "none";
  /** 0 to 100, weighted by severity. */
  score: number;
  counts: Record<Severity, number>;
  recommendation: Recommendation;
  top_issues: string[];
  text: string;
}

export interface ContractReviewResult {
  title: string | null;
  country: string;
  contract_type: ContractType;
  counterparty: string | null;
  clauses_reviewed: number;
  rules_applied: string[];
  findings: Finding[];
  risky_clauses: RiskyClause[];
  suggested_redlines: SuggestedRedline[];
  risk_summary: RiskSummary;
  context: ReviewContext | null;
  disclaimer: string;
}
