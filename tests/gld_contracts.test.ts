// Architecture checks for the five AI modules: each has schema-checked input/output contracts,
// depends on no other module, and is called through its contract by the matter workflow.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AI_MODULE_CONTRACTS, ResearchOutputSchema, TriageOutputSchema, researchInputFrom, reviewInputFrom } from "../src/gld/contracts.js";
import { RunLogger, systemCtx } from "../src/gld/core.js";
import { GldDatabase } from "../src/gld/db.js";
import { createPlatform } from "../src/gld/platform.js";
import { ResearchService, SampleLibraryProvider, type LegalResearchProvider } from "../src/gld/services/research.js";
import { RICH_SOURCES } from "../src/web/fixtures.js";

const now = () => new Date("2026-12-14T09:00:00Z");
const MODULE_FILES = { triage: "triage", research: "research", draft_review: "draft_review", vault: "vault", answer: "answer" } as const;

describe("AI module contracts", () => {
  it("define an input and an output schema for every operation of all five modules", () => {
    expect(AI_MODULE_CONTRACTS.map((c) => c.name)).toEqual(["TriageService", "ResearchService", "DraftReviewService", "DocumentVaultService", "AIAnswerService"]);
    for (const c of AI_MODULE_CONTRACTS) {
      expect(c.version).toMatch(/^[a-z_]+@\d+\.\d+\.\d+$/);
      for (const [name, op] of Object.entries(c.operations)) {
        expect(op.input, `${c.name}.${name} input`).toBeInstanceOf(z.ZodType);
        expect(op.output, `${c.name}.${name} output`).toBeInstanceOf(z.ZodType);
      }
    }
    // The platform registers the same contract objects the modules expose.
    const p = createPlatform({ claude: null, research: null });
    for (const c of AI_MODULE_CONTRACTS) expect(p.contracts).toContain(c);
    expect([p.triage.contract, p.research.contract, p.review.contract, p.vault.contract, p.answer.contract]).toEqual([...AI_MODULE_CONTRACTS]);
    p.close();
  });

  it("keep the modules independent: no module imports another module or the web prototype", () => {
    const names = Object.values(MODULE_FILES);
    for (const file of names) {
      const src = readFileSync(`src/gld/services/${file}.ts`, "utf8");
      const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
      const others = imports.filter((i) => names.some((n) => n !== file && (i === `./${n}.js` || i.endsWith(`/services/${n}.js`))));
      expect(others, `${file}.ts imports ${others.join(", ")}`).toEqual([]);
      expect(imports.filter((i) => i.includes("/web/")), `${file}.ts imports the web prototype`).toEqual([]);
    }
    // Only the workflow joins modules, and only through contracts.ts mappings.
    const matters = readFileSync("src/gld/services/matters.ts", "utf8");
    expect(matters).not.toMatch(/vault\.docs\.|textFor|inputFor|active\(\)\.kind/);
    expect(matters).toContain("researchInputFrom(");
    expect(matters).toContain("reviewInputFrom(");
  });
});

describe("RunLogger.call", () => {
  const contract = AI_MODULE_CONTRACTS[1]; // research
  const scope = { org_id: null, matter_id: "m1", engine: "claude" as const };
  const fakeOutput = (engine: "claude" | "sample-data") => ({
    version: "research@1.0.0", provenance: { engine, label: "x", verified: false }, research_date: "2026-12-14", jurisdictions: ["India"], applicable_laws: [], findings: [],
    relevant_facts: [], interpretation: "", risks: [], changing_law: [], conflicts: [], gaps: [], limitations: [], confidence: "low" as const, confidence_reasons: [],
  });

  it("rejects input that breaks the contract before the module runs", async () => {
    const runs = new RunLogger(new GldDatabase(":memory:"), now);
    let called = false;
    await expect(runs.call(contract, "research", scope, { question: "short", jurisdictions: [] }, () => { called = true; return fakeOutput("claude"); }, () => "")).rejects.toThrow(/Invalid ResearchService.research input/);
    expect(called).toBe(false);
    expect(runs.runs.list()[0]).toMatchObject({ service: "ResearchService", status: "error" });
  });

  it("rejects output that breaks the contract", async () => {
    const runs = new RunLogger(new GldDatabase(":memory:"), now);
    const input = { question: "What notice is due on termination?", jurisdictions: ["India"], legal_area: "employment" };
    await expect(runs.call(contract, "research", scope, input, () => ({ ...fakeOutput("claude"), confidence: "certain" }), () => "")).rejects.toThrow(/breaks its contract.*confidence/);
    await expect(runs.call(contract, "research", scope, input, () => ({ ...fakeOutput("claude"), surprise: 1 }), () => "")).rejects.toThrow(/breaks its contract/);
  });

  it("logs the engine that produced the output, not the one expected", async () => {
    const runs = new RunLogger(new GldDatabase(":memory:"), now);
    const input = { question: "What notice is due on termination?", jurisdictions: ["India"], legal_area: "employment" };
    await runs.call(contract, "research", scope, input, () => fakeOutput("sample-data"), () => "fallback");
    expect(runs.runs.list()[0]).toMatchObject({ service: "ResearchService", version: "research@1.0.0", operation: "research", engine: "sample-data", status: "ok" });
  });

  it("records a live research failure that fell back to sample data as sample-data", async () => {
    const failing: LegalResearchProvider = { id: "live", label: "Live", kind: "live", connected: () => true, memo: async () => { throw new Error("search unavailable"); } };
    const research = new ResearchService([failing, new SampleLibraryProvider(now, RICH_SOURCES)], now);
    const runs = new RunLogger(new GldDatabase(":memory:"), now);
    const out = await runs.call(research.contract, "research", { org_id: null, matter_id: null, engine: research.engine }, { question: "What notice is due when ending employment in India?", jurisdictions: ["India"], legal_area: "employment" }, (i: never) => research.research(i), () => "");
    expect(research.engine).toBe("claude");
    expect(out.provider_error).toBe("search unavailable");
    expect(runs.runs.list()[0]!.engine).toBe("sample-data");
  });
});

describe("workflow mappings between modules", () => {
  const triage = TriageOutputSchema.parse({
    version: "triage@1.0.0", provenance: { engine: "rules", label: "Rules", verified: false }, country: "India", jurisdiction: "India", legal_area: "employment", legal_area_label: "Employment",
    secondary_areas: [], matter_type: "document_review", urgency: "normal", risk_level: "medium", risk_score: 40, attorney_review_required: false, flags: [], summary: "s",
    facts: [{ key: "country", label: "Country", value: "India", source: "description", editable: true }], parties: [], dates: [], amounts: [], deadlines: [], missing_info: [], reasons: [],
  });

  it("turn triage output into research input, or nothing without a country", () => {
    expect(researchInputFrom("Is 30 days notice enough?", triage)).toEqual({ question: "Is 30 days notice enough?", jurisdictions: ["India"], legal_area: "employment", facts: ["Country: India"] });
    expect(researchInputFrom("Hi", triage)!.question).toBe("Employment matter in India");
    expect(researchInputFrom("Is 30 days notice enough?", { ...triage, country: null })).toBeNull();
  });

  it("send the first contract-like document to review, with the matter's country", () => {
    const docs = [
      { id: "1", title: "Letter", doc_type: "letter", country: null, text: "A letter that is long enough to count." },
      { id: "2", title: "MSA", doc_type: "contract", country: null, text: "This agreement is made between the parties..." },
    ];
    expect(reviewInputFrom(docs, "India")).toEqual({ title: "MSA", country: "India", contract_type: "vendor", text: docs[1]!.text });
    expect(reviewInputFrom(docs, null)).toBeNull();
    expect(reviewInputFrom([docs[0]!], "India")).toBeNull();
  });

  it("produce research output that satisfies the research contract", async () => {
    const research = new ResearchService([new SampleLibraryProvider(now, RICH_SOURCES)], now);
    const out = await research.research(researchInputFrom("What notice and severance apply when ending employment?", triage)!);
    expect(ResearchOutputSchema.safeParse(out).success).toBe(true);
  });
});

describe("matter workflow over contracts", () => {
  it("runs all five modules through their contracts for a matter with a contract", async () => {
    const p = createPlatform({ now, claude: null, research: null });
    const org = { id: "org-a", name: "A Ltd", type: "business" as const, country: "India", entities: ["A Ltd"], sample: false, created_at: now().toISOString() };
    p.orgs.put(org);
    p.orgs.put({ ...org, id: "org-b", name: "B Ltd" });
    const owner = p.auth.createUser({ email: "a@a.example", name: "A", role: "customer", org_id: "org-a", org_role: "owner", attorney_id: null, title: null, password: "a long password here" });
    const outsider = p.auth.createUser({ email: "b@b.example", name: "B", role: "customer", org_id: "org-b", org_role: "owner", attorney_id: null, title: null, password: "a long password here" });
    const ctx = { user: owner };
    const contract = "MASTER SERVICES AGREEMENT between A Ltd and CloudNova Pvt Ltd. Governing law: India. The supplier's liability is unlimited. Either party may terminate on 30 days notice. This agreement renews automatically each year.";
    const m = await p.matters.create(ctx, { description: "Please review our hosting contract with CloudNova in India before renewal.", document: { title: "CloudNova MSA", filename: "msa.txt", text: contract } });
    await p.matters.analyse(ctx, m.id);

    const runs = p.runs.runs.list({ ref: m.id });
    const seen = new Set(runs.map((r) => `${r.service}.${r.operation}:${r.status}`));
    for (const k of ["DocumentVaultService.context:ok", "TriageService.analyse:ok", "ResearchService.research:ok", "AIAnswerService.compose:ok"]) expect(seen).toContain(k);
    expect(runs.every((r) => r.status === "ok")).toBe(true);
    expect(p.vault.docs.list({ org_id: "org-a" })[0]!.doc_type).toBe("contract");
    expect(seen).toContain("DraftReviewService.review:ok");
    expect(p.matters.matters.get(m.id)!.answer!.contract_review).not.toBeNull();

    // The vault's context operation applies the same access check as reading a document.
    const ids = m.document_ids;
    expect(p.vault.context(ctx, { ids }).documents).toHaveLength(1);
    expect(p.vault.context({ user: outsider }, { ids }).documents).toHaveLength(0);
    expect(p.vault.context(systemCtx, { ids }).documents).toHaveLength(0);
    p.close();
  });
});
