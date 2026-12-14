// The services behind the web UI: one instance of each module, seeded with sample data.
// By default everything lives in memory and resets when the server restarts. With
// `dataFile`, the workspace is loaded from and saved to a JSON snapshot instead.

import { z } from "zod";
import { existsSync } from "node:fs";
import { EscalationService, parseFeeSchedule, docVaultAdviceRecorder, type AttorneyDirectory } from "../attorney_escalation/index.js";
import { DocVault, InMemoryVaultStore, type VaultStore } from "../doc_vault/index.js";
import { createChecklistWorkflow, TemplateRegistry, vendorContractReviewWorkflow, type WorkflowDefinition } from "../draft_review/index.js";
import { docVaultResearchContext, type InMemorySourceLibrary, ResearchService } from "../research/index.js";
import { DEMO_ATTORNEYS, DEMO_FEES, DEMO_SOURCES } from "./demo_data.js";
import { RICH_ATTORNEYS, RICH_SOURCES, seedMatters, seedVault, type FixtureSet } from "./fixtures.js";
import {
  collectSnapshot,
  JsonFilePersistence,
  ObservedSourceLibrary,
  ObservedVaultStore,
  observedDirectory,
  readSnapshot,
  restoreStores,
  SnapshotTicketStore,
  type PersistenceStatus,
} from "./persistence.js";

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
  attorneys: AttorneyDirectory;
  escalation: EscalationService;
  templates: TemplateRegistry;
  // Each workflow has its own input type; the API validates input before running.
  workflows: Record<string, WorkflowDefinition<any>>;
  /** Which sample data the workspace started from ("none" when seeding was off). */
  fixtures: FixtureSet | "none";
  /** Set when the workspace is saved to a JSON file. */
  persistence: { status: PersistenceStatus; flush: () => Promise<void> } | null;
}

export interface WorkspaceOptions {
  now?: () => Date;
  /** Seed sample data (default true). Ignored when the workspace is loaded from `dataFile`. */
  seed?: boolean;
  /**
   * Which sample data to seed: "basic" (default: a small set the tests rely on) or
   * "rich" (a fuller vault, more sources and attorneys, and matters at every stage).
   */
  fixtures?: FixtureSet;
  /**
   * Optional JSON snapshot file. If it exists, the workspace is loaded from it (no
   * seeding); otherwise the workspace is seeded and the file is created. Every change is
   * then saved to it.
   */
  dataFile?: string;
}

export async function createWorkspace(options: WorkspaceOptions = {}): Promise<Workspace> {
  const now = options.now ?? (() => new Date());
  const set: FixtureSet = options.fixtures ?? "basic";
  const snapshot = options.dataFile ? readSnapshot(options.dataFile) : null;
  const restored = snapshot && options.dataFile ? restoreStores(options.dataFile, snapshot) : null;
  const seeding = !restored && (options.seed ?? true);

  const persistence = options.dataFile ? new JsonFilePersistence(options.dataFile, restored ? "loaded" : "created") : null;
  const changed = persistence?.changed ?? (() => {});

  const baseVaultStore: VaultStore = restored?.vaultStore ?? new InMemoryVaultStore();
  const vault = new DocVault({ store: new ObservedVaultStore(baseVaultStore, changed), now });
  const sources = new ObservedSourceLibrary(restored?.sources ?? (seeding ? (set === "rich" ? RICH_SOURCES : DEMO_SOURCES) : []));
  sources.onChange = changed;
  const attorneys = observedDirectory(restored?.attorneys ?? (seeding ? (set === "rich" ? RICH_ATTORNEYS : DEMO_ATTORNEYS) : []), changed);
  const tickets = restored?.tickets ?? new SnapshotTicketStore();
  tickets.onChange = changed;

  const fees = parseFeeSchedule(DEMO_FEES);
  const postResolutionHooks = [docVaultAdviceRecorder(vault)];
  const escalation = new EscalationService({ attorneys, fees, tickets, postResolutionHooks, now });

  if (seeding) {
    await seedVault(vault, set);
    if (set === "rich") {
      // Same stores, but a clock that moves through each matter's timeline.
      let clock = now();
      const seeder = new EscalationService({ attorneys, fees, tickets, postResolutionHooks, now: () => clock });
      await seedMatters(seeder, (d) => (clock = d), now());
    }
  }

  if (persistence) {
    persistence.attach(() => collectSnapshot({ now, fixtures: snapshot?.fixtures ?? (seeding ? set : "none"), vaultStore: baseVaultStore, sources, attorneys, tickets }));
    // Write the file straight away when it was just created (or is missing parts).
    if (!restored || !existsSync(persistence.file)) persistence.changed();
    await persistence.flush();
  }

  return {
    now,
    vault,
    sources,
    research: new ResearchService({ sources, context: docVaultResearchContext(vault), now }),
    attorneys,
    escalation,
    templates: new TemplateRegistry(),
    workflows: { [vendorContractReviewWorkflow.id]: vendorContractReviewWorkflow, [offboardingWorkflow.id]: offboardingWorkflow },
    fixtures: (snapshot?.fixtures as FixtureSet | "none" | undefined) ?? (seeding ? set : "none"),
    persistence: persistence ? { status: persistence.status, flush: () => persistence.flush() } : null,
  };
}
