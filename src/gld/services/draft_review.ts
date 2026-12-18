// DraftReviewService v1: contract review and drafting, wrapping the `draft_review` module.
// Reviews against the default vendor playbook (vendor contracts only) plus the
// built-in local-law checks, and fills the module's templates. For Singapore contracts, the
// contract review agent (when switched on) adds clauses that conflict with GLD's Singapore
// knowledge base; its findings are checked by code (see agents/sg_contract.ts) and marked
// with source "agent". The rule-based review always runs; if the agent fails, it stands alone.

import { DEFAULT_VENDOR_PLAYBOOK, normalizeCountry, reviewContract, summarizeRisk, type ContractReviewResult, type Finding } from "../../draft_review/index.js";
import type { ContractCheck, ContractChecker } from "../agents/sg_contract.js";
import { parse } from "../core.js";

import { DRAFT_REVIEW_CONTRACT, DRAFT_REVIEW_VERSION, ReviewInputSchema, type ReviewInput, type ReviewOutput } from "../contracts.js";
export { DRAFT_REVIEW_CONTRACT, DRAFT_REVIEW_VERSION, ReviewInputSchema };
export type { ReviewInput, ReviewOutput };

const CATEGORY: Record<string, Finding["category"]> = { termination: "termination", employment_terms: "payment", cpf_payroll: "payment", pdpa: "data_protection" };

export class DraftReviewService {
  readonly contract = DRAFT_REVIEW_CONTRACT;

  constructor(private readonly opts: { agent?: ContractChecker | null; now?: () => Date } = {}) {}

  async review(input: ReviewInput): Promise<ReviewOutput> {
    const data = parse(ReviewInputSchema, input, "contract review input");
    const r: ContractReviewResult = reviewContract({ ...data, playbook: DEFAULT_VENDOR_PLAYBOOK });

    let check: ContractCheck | null = null;
    if (this.opts.agent && normalizeCountry(data.country) === "Singapore") {
      const now = this.opts.now?.() ?? new Date();
      check = await this.opts.agent({ text: data.text, contract_type: data.contract_type, title: data.title ?? null }, now).catch((e: unknown) => ({
        findings: [], method: "none" as const, engine: null, fallback_reason: `The contract review agent failed (${e instanceof Error ? e.message : String(e)}), so only the rule-based review was used.`, dropped: [], uncertain: [], checked: 0, clauses: r.clauses_reviewed, steps: [], ms: 0, tokens: { prompt: 0, output: 0 },
      }));
    }
    const agentFindings: Finding[] = (check?.findings ?? []).map((f, i) => ({
      id: `A${i + 1}`,
      rule_id: `sg_kb:${f.provision_id}`,
      source: "agent",
      title: `${f.provision_title} (Singapore law check)`,
      category: CATEGORY[f.provision_id.split("-")[0] ?? ""] ?? "other",
      severity: f.severity,
      clause_id: null,
      clause_number: f.clause,
      excerpt: f.quote,
      issue: `"${f.quote}": ${f.issue}`,
      guidance: `GLD's Singapore knowledge base, ${f.provision_title} (${f.basis}): ${f.rule} ${f.checked_by === "code" ? "The figure in the clause was compared with this rule automatically" : "Checked by the contract review agent"}, not by a lawyer: confirm before relying on it.`,
    }));
    const all = [...r.findings, ...agentFindings];
    // The default playbook's rules apply to vendor contracts only (see draft_review/playbooks.ts).
    const rulesLabel = data.contract_type === "vendor" ? "GLD contract rules (default vendor playbook + baseline and local-law checks)" : "GLD contract rules (baseline and local-law checks)";
    const risk = agentFindings.length ? summarizeRisk(all) : r.risk_summary;

    return {
      version: DRAFT_REVIEW_VERSION,
      provenance: {
        engine: "rules",
        label: check?.method === "agent" ? `${rulesLabel} and the contract review agent (${check.engine}) checked against GLD's Singapore knowledge base` : rulesLabel,
        verified: false,
      },
      recommendation: risk.recommendation,
      overall: risk.overall,
      score: risk.score,
      summary: risk.text,
      top_issues: risk.top_issues,
      findings: all.map((f) => ({ title: f.title, severity: f.severity, clause: f.clause_number, issue: f.issue, guidance: f.guidance, source: f.source })),
      redlines: r.suggested_redlines.map((x) => ({ clause: x.clause_number, action: x.action, original: x.original_text, proposed: x.proposed_text, rationale: x.rationale })),
      clauses_reviewed: r.clauses_reviewed,
      disclaimer: r.disclaimer,
      agent: check ? { method: check.method, engine: check.engine, fallback_reason: check.fallback_reason, findings: check.findings.length, dropped: check.dropped.length, ms: check.ms, tokens: check.tokens } : null,
    };
  }
}
