// DraftReviewService v1: contract review and drafting, wrapping the `draft_review` module.
// Reviews against the organisation's playbook (or the default vendor playbook) plus the
// built-in local-law checks, and fills the module's templates.

import { DEFAULT_VENDOR_PLAYBOOK, reviewContract, type ContractReviewResult } from "../../draft_review/index.js";
import { parse } from "../core.js";

import { DRAFT_REVIEW_CONTRACT, DRAFT_REVIEW_VERSION, ReviewInputSchema, type ReviewInput, type ReviewOutput } from "../contracts.js";
export { DRAFT_REVIEW_CONTRACT, DRAFT_REVIEW_VERSION, ReviewInputSchema };
export type { ReviewInput, ReviewOutput };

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
