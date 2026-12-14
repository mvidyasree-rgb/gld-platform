// The services behind the web UI: one in-memory instance of each module, seeded with
// demo data. Everything lives in memory and resets when the server restarts.

import { z } from "zod";
import { EscalationService, InMemoryAttorneyDirectory, parseFeeSchedule, docVaultAdviceRecorder } from "../attorney_escalation/index.js";
import { DocVault } from "../doc_vault/index.js";
import { createChecklistWorkflow, TemplateRegistry, vendorContractReviewWorkflow, type WorkflowDefinition } from "../draft_review/index.js";
import { docVaultResearchContext, InMemorySourceLibrary, ResearchService } from "../research/index.js";
import { DEMO_ATTORNEYS, DEMO_FEES, DEMO_SOURCES, demoVaultRecords } from "./demo_data.js";

export const offboardingWorkflow = createChecklistWorkflow({
  id: "employee_offboarding",
  name: "Employee offboarding checklist",
  description: "Steps to complete before an employee's last day.",
  input_schema: z
    .object({
      employee_name: z.string().trim().min(1).max(200),
      country: z.string().trim().min(2).max(100),
      written_notice_sent: z.boolean(),
      final_pay_calculated: z.boolean(),
      equipment_returned: z.boolean(),
      data_access_revoked: z.boolean(),
    })
    .strict(),
  items: [
    { id: "notice", title: "Written notice sent", check: (i) => i.written_notice_sent || "Send written notice (in Germany, § 623 BGB requires written form)." },
    { id: "final_pay", title: "Final pay calculated", check: (i) => i.final_pay_calculated || "Calculate final pay including untaken holiday." },
    { id: "equipment", title: "Equipment returned", check: (i) => i.equipment_returned || "Collect laptop, badge and other equipment." },
    { id: "access", title: "Data access revoked", check: (i) => i.data_access_revoked || "Revoke system and data access on the last day." },
  ],
});

export interface Workspace {
  now: () => Date;
  vault: DocVault;
  sources: InMemorySourceLibrary;
  research: ResearchService;
  attorneys: InMemoryAttorneyDirectory;
  escalation: EscalationService;
  templates: TemplateRegistry;
  // Each workflow has its own input type; the API validates input before running.
  workflows: Record<string, WorkflowDefinition<any>>;
}

export interface WorkspaceOptions {
  now?: () => Date;
  /** Seed demo data (default true). */
  seed?: boolean;
}

export async function createWorkspace(options: WorkspaceOptions = {}): Promise<Workspace> {
  const now = options.now ?? (() => new Date());
  const seed = options.seed ?? true;
  const vault = new DocVault({ now });
  const sources = new InMemorySourceLibrary(seed ? DEMO_SOURCES : []);
  const attorneys = new InMemoryAttorneyDirectory(seed ? DEMO_ATTORNEYS : []);
  if (seed) {
    const { documents, advice } = demoVaultRecords(vault.today());
    for (const d of documents) await vault.addDocument(d);
    for (const a of advice) await vault.addAdvice(a);
  }
  return {
    now,
    vault,
    sources,
    research: new ResearchService({ sources, context: docVaultResearchContext(vault), now }),
    attorneys,
    escalation: new EscalationService({ attorneys, fees: parseFeeSchedule(DEMO_FEES), postResolutionHooks: [docVaultAdviceRecorder(vault)], now }),
    templates: new TemplateRegistry(),
    workflows: { [vendorContractReviewWorkflow.id]: vendorContractReviewWorkflow, [offboardingWorkflow.id]: offboardingWorkflow },
  };
}
