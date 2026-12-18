// Built-in workflows: vendor contract review, and a factory for simple checklist workflows.

import { z } from "zod";
import { normalizeCountry } from "./countries.js";
import { DEFAULT_VENDOR_PLAYBOOK } from "./playbooks.js";
import { reviewContract } from "./review.js";
import { PlaybookSchema, type ContractReviewResult, type ReviewContext } from "./schemas.js";
import { defineWorkflow, type StepOutcome, type WorkflowDefinition } from "./workflow.js";

// ---------- vendor contract review ----------

export const VendorReviewInputSchema = z
  .object({
    contract_title: z.string().trim().min(1).max(300),
    counterparty: z.string().trim().min(1).max(200),
    entity: z.string().trim().min(1).max(200),
    country: z.string().trim().min(2).max(100),
    contract_text: z.string().trim().min(20, "contract text must be at least 20 characters").max(500_000),
    contract_value: z.object({ amount: z.number().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) }).strict().optional(),
    /** Contracts above this value need legal review even when clean (same currency as contract_value). */
    approval_threshold: z.number().positive().default(100_000),
    playbook: PlaybookSchema.default(DEFAULT_VENDOR_PLAYBOOK),
    /** Days ahead at which a vault deadline with this counterparty needs attention. */
    deadline_alert_days: z.number().int().min(0).max(365).default(14),
  })
  .strict();
export type VendorReviewInputRaw = z.input<typeof VendorReviewInputSchema>;
export type VendorReviewInput = z.output<typeof VendorReviewInputSchema>;

export type ApprovalRoute = "standard_approval" | "legal_review" | "senior_counsel";

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
  note: string;
}

const CHECKLIST: Array<{ id: string; label: string; failsOn: string[] }> = [
  { id: "liability_cap", label: "Limitation of liability in place", failsOn: ["vendor.liability_cap_required", "vendor.no_unlimited_customer_liability"] },
  { id: "indemnity", label: "Indemnities mutual or fault-based", failsOn: ["vendor.one_sided_indemnity"] },
  { id: "termination", label: "Customer can terminate for convenience", failsOn: ["vendor.termination_for_convenience"] },
  { id: "renewal_and_changes", label: "No auto-renewal or unilateral changes", failsOn: ["vendor.auto_renewal", "vendor.unilateral_changes"] },
  { id: "payment", label: "Payment terms at least 30 days", failsOn: ["vendor.payment_terms"] },
  { id: "governing_law", label: "Governing law stated", failsOn: ["vendor.governing_law"] },
  { id: "data_protection", label: "Data protection terms where personal data is processed", failsOn: ["local.gdpr_processor_terms"] },
];

const reviewOf = (results: Record<string, { data: unknown }>) => results["contract_review"]?.data as ContractReviewResult | undefined;

export const vendorContractReviewWorkflow: WorkflowDefinition<VendorReviewInput> = defineWorkflow<VendorReviewInput>({
  id: "vendor_contract_review",
  name: "Vendor contract review",
  description: "Intake, vault context, playbook review, checklist and approval routing for a supplier contract.",
  input_schema: VendorReviewInputSchema as z.ZodType<VendorReviewInput>,

  contextQuery: (input) => ({
    country: input.country,
    counterparty: input.counterparty,
    entity: input.entity,
    contract_type: "vendor",
    keywords: [input.counterparty, "vendor", "contract"],
  }),

  steps: [
    {
      id: "intake",
      title: "Intake",
      run({ input }): StepOutcome {
        const data = {
          contract_title: input.contract_title,
          counterparty: input.counterparty,
          entity: input.entity,
          country: normalizeCountry(input.country),
          contract_value: input.contract_value ?? null,
        };
        if (!input.contract_value) {
          return { status: "needs_attention", summary: "Contract value not provided, so the approval threshold can't be checked.", data };
        }
        return { status: "passed", summary: `Intake complete for ${input.counterparty} (${data.country}).`, data };
      },
    },
    {
      id: "vault_context",
      title: "Related documents and deadlines",
      run({ input, context }): StepOutcome {
        if (!context) return { status: "skipped", summary: "No document vault connected." };
        const urgent = context.upcoming_deadlines.filter((d) => d.days_until <= input.deadline_alert_days);
        const parts = [
          `${context.related_documents.length} related document(s)`,
          `${context.past_advice.length} past advice note(s)`,
          `${context.upcoming_deadlines.length} upcoming deadline(s)`,
        ];
        const data = { ...context, urgent_deadlines: urgent };
        if (urgent.length) {
          return {
            status: "needs_attention",
            summary: `Found ${parts.join(", ")}. Due within ${input.deadline_alert_days} days: ${urgent.map((d) => `${d.label} (${d.date})`).join("; ")}.`,
            data,
          };
        }
        return { status: "passed", summary: `Found ${parts.join(", ")}.`, data };
      },
    },
    {
      id: "contract_review",
      title: "Playbook and local-law review",
      run({ input, context }): StepOutcome {
        const result = reviewContract({
          title: input.contract_title,
          country: input.country,
          contract_type: "vendor",
          counterparty: input.counterparty,
          text: input.contract_text,
          playbook: input.playbook,
          ...(context ? { context } : {}),
        });
        return {
          // "Passed" only means the playbook found nothing; the summary says it is not a full review.
          status: result.risk_summary.recommendation === "no_issues_detected" ? "passed" : "needs_attention",
          summary: result.risk_summary.text,
          data: result,
        };
      },
    },
    {
      id: "checklist",
      title: "Signing checklist",
      run({ results }): StepOutcome {
        const review = reviewOf(results)!;
        const failed = new Set(review.findings.map((f) => f.rule_id));
        const items: ChecklistItem[] = CHECKLIST.map((c) => {
          const hit = c.failsOn.find((id) => failed.has(id));
          const finding = hit ? review.findings.find((f) => f.rule_id === hit) : undefined;
          return { id: c.id, label: c.label, done: !hit, note: finding ? finding.issue : "OK" };
        });
        items.push({
          id: "no_critical",
          label: "No critical issues",
          done: review.risk_summary.counts.critical === 0,
          note: review.risk_summary.counts.critical ? `${review.risk_summary.counts.critical} critical issue(s)` : "OK",
        });
        const open = items.filter((i) => !i.done);
        return {
          status: open.length ? "needs_attention" : "passed",
          summary: open.length ? `${open.length} of ${items.length} checklist items open.` : `All ${items.length} checklist items complete.`,
          data: { items },
        };
      },
    },
    {
      id: "approval",
      title: "Approval routing",
      run({ input, results }): StepOutcome {
        const review = reviewOf(results)!;
        const reasons: string[] = [];
        let route: ApprovalRoute = "standard_approval";

        if (review.risk_summary.recommendation === "escalate_to_counsel") {
          route = "senior_counsel";
          reasons.push("Review recommends escalation to counsel.");
        } else if (review.risk_summary.recommendation === "negotiate") {
          route = "legal_review";
          reasons.push("Flagged clauses need negotiation.");
        }
        if (input.contract_value && input.contract_value.amount > input.approval_threshold) {
          if (route === "standard_approval") route = "legal_review";
          reasons.push(`Contract value ${input.contract_value.amount} ${input.contract_value.currency} exceeds the ${input.approval_threshold} threshold.`);
        } else if (!input.contract_value && route === "standard_approval") {
          route = "legal_review";
          reasons.push("Contract value unknown.");
        }
        if (!reasons.length) reasons.push("Clean review and value within threshold.");

        const labels: Record<ApprovalRoute, string> = {
          standard_approval: "Standard business approval",
          legal_review: "Legal review",
          senior_counsel: "Senior counsel",
        };
        return {
          status: route === "standard_approval" ? "passed" : "needs_attention",
          summary: `Route: ${labels[route]}. ${reasons.join(" ")}`,
          data: { route, reasons },
        };
      },
    },
  ],

  summarize(run) {
    const approval = run.steps.find((s) => s.id === "approval");
    const route = (approval?.data as { route?: ApprovalRoute } | null)?.route;
    if (run.status === "failed") return `Vendor contract review failed: ${run.steps.find((s) => s.status === "failed")?.summary}`;
    return `Vendor contract review ${run.status === "completed" ? "complete" : "needs attention"}; route: ${route ?? "n/a"}.`;
  },
});

// ---------- generic checklist workflows ----------

export interface ChecklistItemDefinition<I> {
  id: string;
  title: string;
  /** Return true when the item is satisfied, or a string explaining why it isn't. */
  check(input: I, context: ReviewContext | null): boolean | string | Promise<boolean | string>;
}

/** Builds a workflow where each checklist item is one fixed step (passed / needs_attention). */
export function createChecklistWorkflow<I>(definition: {
  id: string;
  name: string;
  description: string;
  input_schema: z.ZodType<I>;
  items: ChecklistItemDefinition<I>[];
  contextQuery?: WorkflowDefinition<I>["contextQuery"];
}): WorkflowDefinition<I> {
  return defineWorkflow<I>({
    id: definition.id,
    name: definition.name,
    description: definition.description,
    input_schema: definition.input_schema,
    ...(definition.contextQuery ? { contextQuery: definition.contextQuery } : {}),
    steps: definition.items.map((item) => ({
      id: item.id,
      title: item.title,
      async run({ input, context }): Promise<StepOutcome> {
        const outcome = await item.check(input, context);
        return outcome === true
          ? { status: "passed", summary: "Done." }
          : { status: "needs_attention", summary: typeof outcome === "string" ? outcome : "Not done." };
      },
    })),
  });
}
