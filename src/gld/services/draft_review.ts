// DraftReviewService v1: contract review and drafting, wrapping the `draft_review` module.
// Reviews against the organisation's playbook (or the default vendor playbook) plus the
// built-in local-law checks, and fills the module's templates.

import { z } from "zod";
import { DEFAULT_VENDOR_PLAYBOOK, reviewContract, type ContractReviewResult } from "../../draft_review/index.js";
import { parse, type ServiceContract } from "../core.js";
import type { Provenance } from "../model.js";

export const DRAFT_REVIEW_VERSION = "draft_review@1.0.0";

export const ReviewInputSchema = z
  .object({
    title: z.string().trim().max(300).optional(),
    country: z.string().trim().min(2).max(100),
    contract_type: z.enum(["vendor", "customer", "nda", "employment", "lease", "other"]).default("vendor"),
    counterparty: z.string().trim().max(200).optional(),
    text: z.string().trim().min(20).max(500_000),
  })
  .strict();
export type ReviewInput = z.input<typeof ReviewInputSchema>;

export interface ReviewOutput {
  version: string;
  provenance: Provenance;
  recommendation: string;
  overall: string;
  score: number;
  summary: string;
  top_issues: string[];
  findings: { title: string; severity: string; clause: string | null; issue: string; guidance: string; source: string }[];
  redlines: { clause: string | null; action: string; original: string | null; proposed: string; rationale: string }[];
  clauses_reviewed: number;
  disclaimer: string;
}

export const DRAFT_REVIEW_CONTRACT: ServiceContract = {
  name: "DraftReviewService",
  version: DRAFT_REVIEW_VERSION,
  description: "Contract review against playbooks and local-law checks, with risky clauses, suggested redlines and a recommendation.",
  operations: { review: { input: ReviewInputSchema as never, output: "ReviewOutput" } },
};

export class DraftReviewService {
  readonly contract = DRAFT_REVIEW_CONTRACT;

  review(input: ReviewInput): ReviewOutput {
    const data = parse(ReviewInputSchema, input, "contract review input");
    const r: ContractReviewResult = reviewContract({ ...data, playbook: DEFAULT_VENDOR_PLAYBOOK });
    return {
      version: DRAFT_REVIEW_VERSION,
      provenance: { engine: "rules", label: "GLD contract rules (default vendor playbook + local-law checks)", verified: false },
      recommendation: r.risk_summary.recommendation,
      overall: r.risk_summary.overall,
      score: r.risk_summary.score,
      summary: r.risk_summary.text,
      top_issues: r.risk_summary.top_issues,
      findings: r.findings.map((f) => ({ title: f.title, severity: f.severity, clause: f.clause_number, issue: f.issue, guidance: f.guidance, source: f.source })),
      redlines: r.suggested_redlines.map((x) => ({ clause: x.clause_number, action: x.action, original: x.original_text, proposed: x.proposed_text, rationale: x.rationale })),
      clauses_reviewed: r.clauses_reviewed,
      disclaimer: r.disclaimer,
    };
  }
}
