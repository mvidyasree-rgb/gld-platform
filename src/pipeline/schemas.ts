import { z } from "zod";
import { MatterTypeSchema, ServiceLevelSchema } from "../attorney_escalation/index.js";
import { ContractTypeSchema } from "../draft_review/index.js";
import { LegalRequestSchema } from "../schemas.js";

const text = (max: number) => z.string().trim().min(1).max(max);

export const PipelineInputSchema = z
  .object({
    request: LegalRequestSchema,
    /** The client's entity; scopes vault lookups and is stored with recorded advice. */
    entity: text(200).optional(),
    /** A contract to review alongside the question. */
    contract: z
      .object({
        text: z.string().trim().min(20, "contract text must be at least 20 characters").max(500_000),
        contract_type: ContractTypeSchema,
        counterparty: text(200).optional(),
        title: text(300).optional(),
      })
      .strict()
      .optional(),
    research: z
      .object({
        /** Also research these jurisdictions, e.g. for a comparison. */
        extra_jurisdictions: z.array(text(100)).max(10).default([]),
        as_of: z.iso.date().optional(),
      })
      .strict()
      .default({ extra_jurisdictions: [] }),
    escalation: z
      .object({
        matter_type: MatterTypeSchema.optional(),
        service_level: ServiceLevelSchema.default("standard"),
        page_count: z.number().int().positive().optional(),
      })
      .strict()
      .default({ service_level: "standard" }),
  })
  .strict();
export type PipelineInput = z.input<typeof PipelineInputSchema>;
export type ParsedPipelineInput = z.output<typeof PipelineInputSchema>;

export const PipelineStepNameSchema = z.enum(["triage", "vault_context", "research", "contract_review", "answer", "record_answer", "escalation_quote", "attorney_recommendation"]);
export type PipelineStepName = z.infer<typeof PipelineStepNameSchema>;

export interface PipelineStep {
  step: PipelineStepName;
  status: "ok" | "skipped" | "failed";
  detail: string;
}

export interface PipelineIssue {
  path: string;
  message: string;
}

export class PipelineValidationError extends Error {
  constructor(
    readonly issues: PipelineIssue[],
    cause?: unknown,
  ) {
    super(`Invalid pipeline input: ${issues.map((i) => `${i.path || "(root)"}: ${i.message}`).join("; ")}`, { cause });
    this.name = "PipelineValidationError";
  }
}
