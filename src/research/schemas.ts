import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
export const IsoDateSchema = z.iso.date({ error: "must be a valid date in YYYY-MM-DD format" });
export type IsoDate = z.infer<typeof IsoDateSchema>;

/** Dotted topic path, e.g. "employment.termination.notice". Lowercase letters, digits, _ and dots. */
export const TopicSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/, 'must be a dotted topic path such as "employment.termination.notice"');

export const SourceTypeSchema = z.enum(["statute", "regulation", "case_law", "guidance", "treaty", "commentary"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;
/** Primary law, as opposed to guidance and commentary. */
export const PRIMARY_SOURCE_TYPES: readonly SourceType[] = ["statute", "regulation", "case_law", "treaty"];

export const SourceStatusSchema = z.enum(["in_force", "repealed", "pending"]);
export type SourceStatus = z.infer<typeof SourceStatusSchema>;

/** One comparable statement a source makes, e.g. aspect "statutory_notice_employer" = "4 weeks". */
export const PositionSchema = z
  .object({
    aspect: TopicSchema,
    summary: text(1_000),
    /** Short comparable value, e.g. "4 weeks". */
    value: text(200).optional(),
  })
  .strict();
export type Position = z.infer<typeof PositionSchema>;

export const LegalSourceSchema = z
  .object({
    id: text(100),
    jurisdiction: text(100),
    source_type: SourceTypeSchema,
    /** Formal citation, e.g. "§ 622 BGB" or "Employment Rights Act 1996, s.86". */
    citation: text(300),
    title: text(300),
    url: z.url().optional(),
    /** Issuing court or authority, for case law and guidance. */
    issuer: text(200).optional(),
    topics: z.array(TopicSchema).min(1).max(50),
    summary: text(5_000),
    key_points: z.array(text(2_000)).max(50).default([]),
    positions: z.array(PositionSchema).max(50).default([]),
    status: SourceStatusSchema.default("in_force"),
    enacted_on: IsoDateSchema.optional(),
    effective_from: IsoDateSchema.optional(),
    last_amended_on: IsoDateSchema.optional(),
    repealed_on: IsoDateSchema.optional(),
    /** When someone last checked this source against the official text. Required: undated sources can't be trusted. */
    last_verified_on: IsoDateSchema,
    /** A known future change, e.g. an amendment already passed but not yet in force. */
    upcoming_change: z
      .object({ effective_date: IsoDateSchema, summary: text(2_000), citation: text(300).optional() })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.enacted_on && s.effective_from && s.effective_from < s.enacted_on)
      ctx.addIssue({ code: "custom", path: ["effective_from"], message: "effective_from must be on or after enacted_on" });
    if (s.status === "repealed" && !s.repealed_on)
      ctx.addIssue({ code: "custom", path: ["repealed_on"], message: "repealed_on is required when status is repealed" });
    if (s.repealed_on && s.effective_from && s.repealed_on < s.effective_from)
      ctx.addIssue({ code: "custom", path: ["repealed_on"], message: "repealed_on must be on or after effective_from" });
    if (s.status === "pending" && !s.effective_from)
      ctx.addIssue({ code: "custom", path: ["effective_from"], message: "effective_from is required when status is pending" });
  });
export type LegalSourceInput = z.input<typeof LegalSourceSchema>;
export type LegalSource = z.output<typeof LegalSourceSchema>;

const researchOptionsShape = {
  /** Date the law is assessed at; defaults to today from the service clock. */
  as_of: IsoDateSchema.optional(),
  /** Also use EU-level sources for EU member states (default true). */
  include_supranational: z.boolean().default(true),
  max_sources_per_jurisdiction: z.number().int().min(1).max(50).default(8),
  /** Amendments within this many days before as_of are flagged as recent. */
  recent_change_days: z.number().int().min(0).max(3_650).default(180),
  /** Sources not verified within this many days are flagged as possibly stale. */
  stale_after_days: z.number().int().min(1).max(3_650).default(365),
  /** Optional entity, passed to the context source (e.g. doc_vault) to find internal precedents. */
  entity: text(200).optional(),
};

export const ResearchQuerySchema = z
  .object({
    question: z.string().trim().min(10, "question must be at least 10 characters").max(5_000),
    jurisdictions: z.array(text(100)).min(1, "give at least one jurisdiction").max(20),
    topics: z.array(TopicSchema).max(20).default([]),
    title: text(300).optional(),
    ...researchOptionsShape,
  })
  .strict();
export type ResearchQueryInput = z.input<typeof ResearchQuerySchema>;
export type ResearchQuery = z.output<typeof ResearchQuerySchema>;

export const ComparisonQuerySchema = z
  .object({
    question: z.string().trim().min(10, "question must be at least 10 characters").max(5_000),
    jurisdictions: z.array(text(100)).min(2, "compare at least two jurisdictions").max(20),
    topics: z.array(TopicSchema).max(20).default([]),
    /** Aspects (rows) to compare; defaults to every aspect the matching sources state. */
    aspects: z.array(TopicSchema).max(50).optional(),
    ...researchOptionsShape,
  })
  .strict();
export type ComparisonQueryInput = z.input<typeof ComparisonQuerySchema>;
export type ComparisonQuery = z.output<typeof ComparisonQuerySchema>;

// ---------- outputs ----------

export interface Citation {
  /** Number used inline, e.g. [1]. */
  n: number;
  source_id: string;
  citation: string;
  title: string;
  jurisdiction: string;
  source_type: SourceType;
  issuer: string | null;
  url: string | null;
  status_as_of: "in_force" | "repealed" | "not_yet_in_force";
  effective_from: IsoDate | null;
  last_amended_on: IsoDate | null;
  last_verified_on: IsoDate;
}

export type ChangingLawFlagKind =
  | "pending_change"
  | "change_since_verification"
  | "recently_amended"
  | "not_yet_in_force"
  | "repealed"
  | "stale_source"
  | "no_sources";

export interface ChangingLawFlag {
  kind: ChangingLawFlagKind;
  severity: "info" | "warning";
  jurisdiction: string;
  source_id: string | null;
  citation_n: number | null;
  date: IsoDate | null;
  message: string;
}

export interface MemoPoint {
  text: string;
  citations: number[];
}

export interface JurisdictionSection {
  jurisdiction: string;
  /** Includes EU-level sources for member states. */
  source_jurisdictions: string[];
  summary: string;
  points: MemoPoint[];
  positions: Array<Position & { citation: number }>;
}

export interface InternalPrecedent {
  kind: "advice" | "document";
  id: string;
  title: string;
  jurisdiction: string | null;
  summary: string;
}

export type Confidence = "high" | "medium" | "low";

export interface ResearchMemo {
  title: string;
  question: string;
  as_of: IsoDate;
  jurisdictions: string[];
  topics: string[];
  short_answer: string;
  sections: JurisdictionSection[];
  citations: Citation[];
  changing_law_flags: ChangingLawFlag[];
  /** Jurisdictions with no applicable sources. */
  gaps: string[];
  /** Matching internal documents and past advice (e.g. from doc_vault). Not legal authority. */
  internal_precedents: InternalPrecedent[];
  context_error: string | null;
  confidence: Confidence;
  confidence_reasons: string[];
  /** The memo rendered as Markdown. */
  text: string;
  disclaimer: string;
}

export interface ComparisonCell {
  jurisdiction: string;
  value: string | null;
  summary: string | null;
  citations: number[];
}

export interface ComparisonRow {
  aspect: string;
  cells: ComparisonCell[];
  /** True when the jurisdictions' values differ (ignoring case and spacing) or some are missing. */
  differs: boolean;
}

export interface JurisdictionComparison {
  question: string;
  as_of: IsoDate;
  jurisdictions: string[];
  aspects: string[];
  rows: ComparisonRow[];
  citations: Citation[];
  changing_law_flags: ChangingLawFlag[];
  gaps: string[];
  /** The comparison rendered as a Markdown table plus sources. */
  text: string;
  disclaimer: string;
}
