import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const id = text(100);
const isoDateTime = z.iso.datetime();
const currency = z.string().regex(/^[A-Z]{3}$/, "must be a 3-letter ISO currency code");
/** Money in minor units (e.g. cents), so arithmetic stays exact. */
const minorUnits = z.number().int().nonnegative();

// ---------- countries ----------

const ALIASES: Record<string, string> = {
  uk: "United Kingdom", gb: "United Kingdom", "great britain": "United Kingdom", england: "United Kingdom",
  de: "Germany", deutschland: "Germany", fr: "France", us: "United States", usa: "United States",
  ie: "Ireland", nl: "Netherlands", es: "Spain", it: "Italy",
};
export function normalizeCountry(country: string): string {
  const key = country.trim().toLowerCase().replace(/\s+/g, " ");
  return ALIASES[key] ?? key.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}
const country = text(100).transform(normalizeCountry);

// ---------- shared enums ----------

/** Same values as triage categories, so a triaged request maps across directly. */
export const LegalAreaSchema = z.enum([
  "employment",
  "contracts",
  "privacy",
  "intellectual_property",
  "litigation_regulatory",
  "general",
]);
export type LegalArea = z.infer<typeof LegalAreaSchema>;

export const MatterTypeSchema = z.enum([
  "question_review",
  "document_review",
  "contract_review",
  "drafting",
  "notice_response",
  "consultation",
]);
export type MatterType = z.infer<typeof MatterTypeSchema>;

export const ServiceLevelSchema = z.enum(["standard", "rush"]);
export type ServiceLevel = z.infer<typeof ServiceLevelSchema>;

// ---------- attorneys ----------

export const AttorneySchema = z
  .object({
    id,
    name: text(200),
    countries: z.array(country).min(1).max(50),
    legal_areas: z.array(LegalAreaSchema).min(1),
    languages: z.array(text(50)).default([]),
    active: z.boolean().default(true),
    /** Average client rating 1-5 and how many ratings it is based on. */
    rating: z.number().min(1).max(5).optional(),
    rating_count: z.number().int().nonnegative().default(0),
    availability: z
      .object({
        status: z.enum(["available", "limited", "unavailable"]),
        open_tickets: z.number().int().nonnegative(),
        max_open_tickets: z.number().int().positive(),
      })
      .strict(),
    sla_history: z
      .object({
        tickets_completed: z.number().int().nonnegative(),
        /** Share of tickets resolved within SLA, 0 to 1. */
        on_time_rate: z.number().min(0).max(1),
        avg_first_response_hours: z.number().nonnegative(),
      })
      .strict()
      .default({ tickets_completed: 0, on_time_rate: 0, avg_first_response_hours: 0 }),
  })
  .strict()
  .refine((a) => a.rating === undefined || a.rating_count > 0, { message: "rating_count must be positive when rating is set", path: ["rating_count"] });
export type AttorneyInput = z.input<typeof AttorneySchema>;
export type Attorney = z.output<typeof AttorneySchema>;

export const MatchRequestSchema = z
  .object({
    country,
    legal_area: LegalAreaSchema,
    service_level: ServiceLevelSchema.default("standard"),
    language: text(50).optional(),
    exclude_attorney_ids: z.array(id).default([]),
    limit: z.number().int().min(1).max(50).default(3),
  })
  .strict();
export type MatchRequestInput = z.input<typeof MatchRequestSchema>;
export type MatchRequest = z.output<typeof MatchRequestSchema>;

export interface ScoreBreakdown {
  availability: number;
  rating: number;
  sla: number;
}

export interface AttorneyMatch {
  attorney: Attorney;
  /** 0 to 100. */
  score: number;
  breakdown: ScoreBreakdown;
  reasons: string[];
}

// ---------- fees and quotes ----------

export const FeeEntrySchema = z
  .object({
    matter_type: MatterTypeSchema,
    /** A country, or "*" for the default price. */
    country: z.union([z.literal("*"), country]),
    /** Optional: price applies only to this legal area. */
    legal_area: LegalAreaSchema.optional(),
    currency,
    base_fee_minor: minorUnits,
    sla_hours: z.number().int().positive().max(24 * 60),
    /** What the fixed fee covers, shown to the client. */
    includes: text(1_000),
    included_pages: z.number().int().nonnegative().optional(),
    per_extra_page_minor: minorUnits.optional(),
    rush: z.object({ surcharge_percent: z.number().int().min(0).max(500), sla_hours: z.number().int().positive() }).strict().optional(),
  })
  .strict()
  .refine((e) => (e.included_pages === undefined) === (e.per_extra_page_minor === undefined), {
    message: "set both included_pages and per_extra_page_minor, or neither",
    path: ["per_extra_page_minor"],
  })
  .refine((e) => !e.rush || e.rush.sla_hours < e.sla_hours, { message: "rush sla_hours must be shorter than standard sla_hours", path: ["rush", "sla_hours"] });
export type FeeEntryInput = z.input<typeof FeeEntrySchema>;
export type FeeEntry = z.output<typeof FeeEntrySchema>;

export const FeeScheduleSchema = z
  .object({
    entries: z.array(FeeEntrySchema).min(1),
    /** Tax rate per country in percent, e.g. { Germany: 19 }. Countries not listed are untaxed. */
    tax_rates: z.record(z.string(), z.number().min(0).max(100)).default({}),
    quote_valid_days: z.number().int().min(1).max(90).default(7),
  })
  .strict();
export type FeeScheduleInput = z.input<typeof FeeScheduleSchema>;
export type FeeSchedule = z.output<typeof FeeScheduleSchema>;

export const QuoteRequestSchema = z
  .object({
    matter_type: MatterTypeSchema,
    country,
    legal_area: LegalAreaSchema,
    service_level: ServiceLevelSchema.default("standard"),
    /** For document and contract review. */
    page_count: z.number().int().positive().max(10_000).optional(),
  })
  .strict();
export type QuoteRequestInput = z.input<typeof QuoteRequestSchema>;
export type QuoteRequest = z.output<typeof QuoteRequestSchema>;

export interface QuoteLineItem {
  label: string;
  amount_minor: number;
}

export interface Quote {
  id: string;
  matter_type: MatterType;
  country: string;
  legal_area: LegalArea;
  service_level: ServiceLevel;
  currency: string;
  line_items: QuoteLineItem[];
  subtotal_minor: number;
  tax_rate_percent: number;
  tax_minor: number;
  total_minor: number;
  sla_hours: number;
  includes: string;
  created_at: string;
  valid_until: string;
}

// ---------- tickets ----------

export const TicketStatusSchema = z.enum(["open", "in_progress", "awaiting_client", "resolved", "cancelled"]);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const ActorSchema = z.object({ role: z.enum(["client", "attorney", "system"]), id }).strict();
export type Actor = z.infer<typeof ActorSchema>;

/** The AI answer the ticket escalates (structurally the ai_answer output). */
export const AiContextSchema = z
  .object({
    status: z.enum(["answered", "needs_info", "escalated"]),
    answer: z.string().nullable(),
    risk_level: z.enum(["low", "medium", "high"]),
    high_risk_flag: z.boolean(),
    missing_info_questions: z.array(z.string()).default([]),
    recommended_action: z.string().optional(),
    fallback_reason: z.string().optional(),
  })
  .strip();
export type AiContext = z.output<typeof AiContextSchema>;

export const TicketSourceSchema = z
  .object({
    kind: z.enum(["research", "vault_document", "vault_advice", "ai_source", "other"]),
    label: text(300),
    citation: text(300).optional(),
    url: z.url().optional(),
    ref_id: id.optional(),
    date: z.iso.date().optional(),
  })
  .strict();
export type TicketSource = z.output<typeof TicketSourceSchema>;

export const FileInputSchema = z
  .object({
    name: text(255),
    mime_type: text(150),
    size_bytes: z.number().int().positive().max(100 * 1024 * 1024, "files are limited to 100 MB"),
    /** Where the bytes live (storage key, URL, vault id). The ticket stores references, not content. */
    storage_ref: text(1_000),
  })
  .strict();
export type FileInput = z.input<typeof FileInputSchema>;

export interface TicketFile extends z.output<typeof FileInputSchema> {
  id: string;
  uploaded_by: Actor;
  uploaded_at: string;
}

export interface TicketMessage {
  id: string;
  author: Actor;
  body: string;
  file_ids: string[];
  created_at: string;
}

export const MessageInputSchema = z
  .object({
    author: ActorSchema,
    body: z.string().trim().min(1, "message must not be empty").max(20_000),
    file_ids: z.array(id).max(20).default([]),
  })
  .strict();
export type MessageInput = z.input<typeof MessageInputSchema>;

export const OpinionInputSchema = z
  .object({
    summary: text(1_000),
    advice: z.string().trim().min(20, "advice must be at least 20 characters").max(50_000),
    caveats: z.array(text(1_000)).max(20).default([]),
    follow_up_recommended: z.boolean().default(false),
    file_ids: z.array(id).max(20).default([]),
  })
  .strict();
export type OpinionInput = z.input<typeof OpinionInputSchema>;

export interface AttorneyOpinion extends z.output<typeof OpinionInputSchema> {
  attorney_id: string;
  attorney_name: string;
  issued_at: string;
}

export interface SlaTimer {
  target_hours: number;
  started_at: string;
  /** Moves later while the ticket waits on the client. */
  due_at: string;
  paused_since: string | null;
  paused_minutes_total: number;
  first_response_at: string | null;
  /** null until resolved. */
  met: boolean | null;
}

export interface StatusChange {
  from: TicketStatus | null;
  to: TicketStatus;
  at: string;
  by: Actor;
  note: string | null;
}

export interface PostResolutionResult {
  hook: string;
  ok: boolean;
  record_id: string | null;
  error: string | null;
}

export interface Ticket {
  id: string;
  number: string;
  status: TicketStatus;
  title: string;
  question: string;
  client: { id: string; name: string; entity: string | null };
  country: string;
  legal_area: LegalArea;
  matter_type: MatterType;
  service_level: ServiceLevel;
  quote: Quote;
  attorney_id: string | null;
  ai_context: AiContext | null;
  sources: TicketSource[];
  messages: TicketMessage[];
  files: TicketFile[];
  sla: SlaTimer;
  history: StatusChange[];
  opinion: AttorneyOpinion | null;
  post_resolution: PostResolutionResult[];
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export const CreateTicketInputSchema = z
  .object({
    quote_id: id,
    client: z.object({ id, name: text(200), entity: text(200).optional() }).strict(),
    title: text(300),
    question: z.string().trim().min(10, "question must be at least 10 characters").max(20_000),
    ai_context: AiContextSchema.optional(),
    sources: z.array(TicketSourceSchema).max(100).default([]),
    files: z.array(FileInputSchema).max(50).default([]),
    /** Assign the best-matching attorney straight away. */
    auto_assign: z.boolean().default(false),
  })
  .strict();
export type CreateTicketInput = z.input<typeof CreateTicketInputSchema>;
