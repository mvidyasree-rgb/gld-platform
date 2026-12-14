import { z } from "zod";

/** Calendar date, `YYYY-MM-DD`. Impossible dates (e.g. 2026-02-30) are rejected. */
export const IsoDateSchema = z.iso.date({ error: "must be a valid date in YYYY-MM-DD format" });
export type IsoDate = z.infer<typeof IsoDateSchema>;

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const stringList = z.array(trimmed(200)).max(100).default([]);

export const DocTypeSchema = z.enum([
  "contract",
  "nda",
  "employment_contract",
  "policy",
  "court_filing",
  "regulator_correspondence",
  "corporate_record",
  "license",
  "other",
]);
export type DocType = z.infer<typeof DocTypeSchema>;

/** Where a piece of past advice came from. */
export const SourceTypeSchema = z.enum(["ai_answer", "in_house_counsel", "external_counsel", "memo", "other"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const DeadlineSchema = z.object({
  label: trimmed(200),
  date: IsoDateSchema,
  /** e.g. "renewal_notice", "response", "filing". Free text so callers can use their own taxonomy. */
  type: trimmed(60).optional(),
});
export type Deadline = z.infer<typeof DeadlineSchema>;

/** Metadata shared by documents and advice. */
const baseInputShape = {
  title: trimmed(300),
  entity: trimmed(200),
  country: trimmed(100),
  counterparty: trimmed(200).optional(),
  effective_date: IsoDateSchema.optional(),
  expiry_date: IsoDateSchema.optional(),
  deadlines: z.array(DeadlineSchema).max(100).default([]),
  key_terms: stringList,
  summary: z.string().trim().max(5_000).default(""),
  tags: stringList,
};

function checkDateOrder(
  value: { effective_date?: string | undefined; expiry_date?: string | undefined },
  ctx: z.core.$RefinementCtx,
): void {
  if (value.effective_date && value.expiry_date && value.expiry_date < value.effective_date) {
    ctx.addIssue({
      code: "custom",
      path: ["expiry_date"],
      message: "expiry_date must be on or after effective_date",
    });
  }
}

export const DocumentInputSchema = z
  .object({
    ...baseInputShape,
    doc_type: DocTypeSchema,
    /** Optional extracted text, searchable by keyword. */
    content: z.string().max(200_000).optional(),
    /** Optional pointer to the original file (path, URL, storage key). */
    file_ref: trimmed(1_000).optional(),
  })
  .strict()
  .superRefine(checkDateOrder);
export type DocumentInput = z.input<typeof DocumentInputSchema>;

export const AdviceInputSchema = z
  .object({
    ...baseInputShape,
    source_type: SourceTypeSchema,
    /** The question that was asked, if any. */
    question: z.string().trim().max(10_000).optional(),
    /** The advice given. */
    advice: z.string().trim().min(1).max(50_000),
    advised_by: trimmed(200).optional(),
    related_document_ids: z.array(trimmed(100)).max(100).default([]),
  })
  .strict()
  .superRefine(checkDateOrder);
export type AdviceInput = z.input<typeof AdviceInputSchema>;

const storedShape = {
  id: trimmed(100),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
};

export const VaultDocumentSchema = z
  .object({ kind: z.literal("document"), ...storedShape, ...DocumentInputSchema.shape })
  .strict()
  .superRefine(checkDateOrder);
export type VaultDocument = z.output<typeof VaultDocumentSchema>;

export const VaultAdviceSchema = z
  .object({ kind: z.literal("advice"), ...storedShape, ...AdviceInputSchema.shape })
  .strict()
  .superRefine(checkDateOrder);
export type VaultAdvice = z.output<typeof VaultAdviceSchema>;

export const VaultRecordSchema = z.discriminatedUnion("kind", [VaultDocumentSchema, VaultAdviceSchema]);
export type VaultRecord = VaultDocument | VaultAdvice;
export type VaultRecordKind = VaultRecord["kind"];

export const VaultQuerySchema = z
  .object({
    kind: z.enum(["document", "advice"]).optional(),
    entity: trimmed(200).optional(),
    country: trimmed(100).optional(),
    counterparty: trimmed(200).optional(),
    doc_type: z.union([DocTypeSchema, z.array(DocTypeSchema).min(1)]).optional(),
    source_type: z.union([SourceTypeSchema, z.array(SourceTypeSchema).min(1)]).optional(),
    /** Records must carry every listed tag. */
    tags: z.array(trimmed(200)).optional(),
    /** Keyword search; every word must appear somewhere in the record's searchable text. */
    text: z.string().trim().max(1_000).optional(),
    /** Keyword search where any word may match; results ranked by matches. */
    any_text: z.string().trim().max(1_000).optional(),
    limit: z.number().int().min(1).max(1_000).optional(),
  })
  .strict();
export type VaultQueryInput = z.input<typeof VaultQuerySchema>;
export type VaultQuery = z.output<typeof VaultQuerySchema>;

export const DeadlineQuerySchema = z
  .object({
    /** Reference date; defaults to today (from the vault's clock). */
    from: IsoDateSchema.optional(),
    /** Look-ahead window in days, inclusive. */
    within_days: z.number().int().min(0).max(3_650).default(30),
    /** Also return deadlines already past `from`. */
    include_overdue: z.boolean().default(false),
    /** Count expiry_date as a deadline. */
    include_expiry: z.boolean().default(true),
    kind: z.enum(["document", "advice"]).optional(),
    entity: trimmed(200).optional(),
    country: trimmed(100).optional(),
    counterparty: trimmed(200).optional(),
  })
  .strict();
export type DeadlineQueryInput = z.input<typeof DeadlineQuerySchema>;
export type DeadlineQuery = z.output<typeof DeadlineQuerySchema>;

export interface UpcomingDeadline {
  record_id: string;
  record_kind: VaultRecordKind;
  title: string;
  entity: string;
  country: string;
  counterparty: string | null;
  label: string;
  type: string | null;
  date: IsoDate;
  /** Negative when overdue. */
  days_until: number;
  source: "deadline" | "expiry";
}
