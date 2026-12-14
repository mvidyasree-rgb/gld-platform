import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DocVault } from "../src/doc_vault/index.js";
import {
  docVaultResearchContext,
  formatMemoForPrompt,
  InMemorySourceLibrary,
  researchQueryFromTriage,
  ResearchService,
  ResearchValidationError,
  staticResearchContext,
  topicsRelated,
  type LegalSourceInput,
  type MemoSynthesizer,
} from "../src/research/index.js";
import { triage } from "../src/triage/index.js";

const NOW = new Date("2026-12-14T09:00:00Z");

// Real provisions, summarised; used as fixtures. Verification dates are fixture values.
const BGB_622: LegalSourceInput = {
  id: "de.bgb.622",
  jurisdiction: "Germany",
  source_type: "statute",
  citation: "§ 622 BGB",
  title: "Notice periods for employment relationships",
  url: "https://www.gesetze-im-internet.de/bgb/__622.html",
  topics: ["employment.termination.notice"],
  summary: "The basic notice period is four weeks to the 15th or the end of a calendar month. The employer's notice period increases with length of service.",
  key_points: [
    "Basic notice for either party: four weeks to the 15th or the end of a calendar month.",
    "Employer notice rises with service, from one month after two years to seven months after twenty years.",
    "During an agreed probation of up to six months, notice is two weeks.",
  ],
  positions: [
    { aspect: "statutory_notice_basic", value: "4 weeks to the 15th or month end", summary: "Basic notice for either party." },
    { aspect: "statutory_notice_max_employer", value: "7 months", summary: "After 20 years' service." },
  ],
  last_verified_on: "2026-10-01",
};
const BGB_623: LegalSourceInput = {
  id: "de.bgb.623",
  jurisdiction: "DE",
  source_type: "statute",
  citation: "§ 623 BGB",
  title: "Written form for termination",
  topics: ["employment.termination.form"],
  summary: "Termination of employment by notice or agreement must be in writing; electronic form is excluded.",
  positions: [{ aspect: "termination_form", value: "Written form; electronic form excluded", summary: "Notice must be in writing." }],
  last_verified_on: "2026-10-01",
};
const ERA_86: LegalSourceInput = {
  id: "uk.era.86",
  jurisdiction: "United Kingdom",
  source_type: "statute",
  citation: "Employment Rights Act 1996, s.86",
  title: "Rights of employer and employee to minimum notice",
  url: "https://www.legislation.gov.uk/ukpga/1996/18/section/86",
  topics: ["employment.termination.notice"],
  summary: "After one month's service an employer must give at least one week's notice, rising by a week per complete year of service after two years, to a maximum of twelve weeks.",
  key_points: [
    "Employer minimum notice: one week after one month's service.",
    "From two years' service, one week per complete year, up to twelve weeks.",
    "Employee minimum notice: one week after one month's service.",
  ],
  positions: [
    { aspect: "statutory_notice_basic", value: "1 week", summary: "After one month's service." },
    { aspect: "statutory_notice_max_employer", value: "12 weeks", summary: "After 12 years' service." },
  ],
  last_verified_on: "2026-09-15",
};
const CT_L1234_1: LegalSourceInput = {
  id: "fr.ct.l1234-1",
  jurisdiction: "France",
  source_type: "statute",
  citation: "Code du travail, art. L1234-1",
  title: "Préavis de licenciement",
  topics: ["employment.termination.notice"],
  summary: "On dismissal, the employee is entitled to one month's notice after six months to two years of service, and two months after two years, unless more favourable terms apply.",
  key_points: ["One month's notice for six months to two years of service.", "Two months' notice after two years of service."],
  positions: [
    { aspect: "statutory_notice_basic", value: "1 month", summary: "Six months to two years of service." },
    { aspect: "statutory_notice_max_employer", value: "2 months", summary: "After two years of service." },
  ],
  last_verified_on: "2026-11-02",
};
const EU_2019_1152: LegalSourceInput = {
  id: "eu.dir.2019-1152",
  jurisdiction: "EU",
  source_type: "regulation",
  citation: "Directive (EU) 2019/1152, art. 4",
  title: "Transparent and predictable working conditions",
  topics: ["employment.terms"],
  summary: "Employers must inform workers of the essential aspects of the employment relationship, including the procedure and notice periods for termination.",
  last_verified_on: "2026-08-01",
};

// Synthetic sources in a made-up jurisdiction, for date-logic tests.
const T = (id: string, extra: Partial<LegalSourceInput>): LegalSourceInput => ({
  id,
  jurisdiction: "Testland",
  source_type: "statute",
  citation: `Test Act, s.${id}`,
  title: `Test provision ${id}`,
  topics: ["employment.termination.notice"],
  summary: `Test provision ${id} summary.`,
  last_verified_on: "2026-11-01",
  ...extra,
});

const REAL_SOURCES = [BGB_622, BGB_623, ERA_86, CT_L1234_1, EU_2019_1152];
const service = (sources: LegalSourceInput[] = REAL_SOURCES, extra: Partial<ConstructorParameters<typeof ResearchService>[0]> = {}) =>
  new ResearchService({ sources: new InMemorySourceLibrary(sources), now: () => NOW, ...extra });

async function validationIssues(fn: () => unknown) {
  let error: unknown;
  try {
    await fn();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(ResearchValidationError);
  return (error as ResearchValidationError).issues;
}

// ---------------------------------------------------------------------------

describe("research memos", () => {
  it("writes a cited single-jurisdiction memo", async () => {
    const memo = await service().memo({
      question: "What notice must an employer give to dismiss an employee?",
      jurisdictions: ["Germany"],
      topics: ["employment.termination"],
    });
    expect(memo.as_of).toBe("2026-12-14");
    expect(memo.jurisdictions).toEqual(["Germany"]);
    expect(memo.citations.map((c) => [c.n, c.citation, c.status_as_of, c.last_verified_on])).toEqual([
      [1, "§ 622 BGB", "in_force", "2026-10-01"],
      [2, "§ 623 BGB", "in_force", "2026-10-01"],
    ]);
    const [section] = memo.sections;
    expect(section!.summary).toBe("The basic notice period is four weeks to the 15th or the end of a calendar month. [1]");
    expect(section!.points.map((p) => [p.citations, p.text.slice(0, 30)])).toEqual([
      [[1], "Basic notice for either party:"],
      [[1], "Employer notice rises with ser"],
      [[1], "During an agreed probation of "],
      [[2], "Termination of employment by n"],
    ]);
    expect(section!.positions.map((p) => [p.aspect, p.citation])).toEqual([
      ["statutory_notice_basic", 1],
      ["statutory_notice_max_employer", 1],
      ["termination_form", 2],
    ]);
    expect(memo.short_answer).toBe("Germany: The basic notice period is four weeks to the 15th or the end of a calendar month. [1]");
    expect(memo.changing_law_flags).toEqual([]);
    expect(memo.confidence).toBe("high");
  });

  it("renders Markdown with analysis, sources and the disclaimer", async () => {
    const memo = await service().memo({ question: "Notice periods for dismissal of employees", jurisdictions: ["Germany"], topics: ["employment.termination"], title: "German notice periods" });
    expect(memo.text).toContain("# Research memo: German notice periods");
    expect(memo.text).toContain("**Jurisdictions:** Germany  ·  **Law as of:** 2026-12-14  ·  **Confidence:** high");
    expect(memo.text).toContain("### Germany\n- Basic notice for either party: four weeks to the 15th or the end of a calendar month. [1]");
    expect(memo.text).toContain(
      "[1] § 622 BGB: Notice periods for employment relationships. Germany, statute; in force; verified 2026-10-01. https://www.gesetze-im-internet.de/bgb/__622.html",
    );
    expect(memo.text).toMatch(/_Prepared automatically from the sources listed.*not legal advice/);
  });

  it("covers several jurisdictions, flags gaps and lowers confidence", async () => {
    const memo = await service().memo({
      question: "Statutory notice periods for dismissing an employee",
      jurisdictions: ["Germany", "UK", "GB", "Spain"],
      topics: ["employment.termination.notice"],
    });
    expect(memo.jurisdictions).toEqual(["Germany", "United Kingdom", "Spain"]);
    expect(memo.sections.map((s) => s.jurisdiction)).toEqual(["Germany", "United Kingdom"]);
    expect(memo.gaps).toEqual(["Spain"]);
    expect(memo.changing_law_flags[0]).toMatchObject({ kind: "no_sources", jurisdiction: "Spain", severity: "warning" });
    expect(memo.confidence).toBe("low");
    expect(memo.confidence_reasons).toEqual([
      "No sources for Spain.",
      "Germany rests on a single source.",
      "United Kingdom rests on a single source.",
    ]);
    expect(memo.short_answer.split("\n")).toEqual([
      "Germany: The basic notice period is four weeks to the 15th or the end of a calendar month. [1]",
      "United Kingdom: After one month's service an employer must give at least one week's notice, rising by a week per complete year of service after two years, to a maximum of twelve weeks. [2]",
      "Spain: no sources on file; needs manual research.",
    ]);
    expect(memo.text).toContain("### Spain\n- No applicable sources on file.");
  });

  it("includes EU-level sources for member states only, unless turned off", async () => {
    const q = { question: "Employment terms and notice periods for workers", topics: ["employment"] };
    const de = await service().memo({ ...q, jurisdictions: ["Germany"] });
    expect(de.sections[0]!.source_jurisdictions).toEqual(["Germany", "European Union"]);
    expect(de.citations.map((c) => c.citation)).toEqual(["§ 622 BGB", "§ 623 BGB", "Directive (EU) 2019/1152, art. 4"]);

    const uk = await service().memo({ ...q, jurisdictions: ["UK"] });
    expect(uk.citations.map((c) => c.citation)).toEqual(["Employment Rights Act 1996, s.86"]);

    const deOnly = await service().memo({ ...q, jurisdictions: ["Germany"], include_supranational: false });
    expect(deOnly.citations.map((c) => c.jurisdiction)).toEqual(["Germany", "Germany"]);
  });

  it("matches by keywords when no topics are given, and respects the per-jurisdiction limit", async () => {
    const memo = await service().memo({ question: "Does termination need written form?", jurisdictions: ["Germany"] });
    // § 623 matches "termination", "written" and "form"; the others only "termination" ("form" must not match "information").
    expect(memo.citations.map((c) => c.citation)).toEqual(["§ 623 BGB", "§ 622 BGB", "Directive (EU) 2019/1152, art. 4"]);
    const limited = await service().memo({ question: "Does termination need written form?", jurisdictions: ["Germany"], max_sources_per_jurisdiction: 1 });
    expect(limited.citations.map((c) => c.citation)).toEqual(["§ 623 BGB"]);
  });

  it("uses a pluggable synthesizer for the short answer", async () => {
    const synthesizer: MemoSynthesizer = { shortAnswer: vi.fn(async ({ sections }) => `Custom answer for ${sections.length} jurisdiction(s).`) };
    const memo = await service(REAL_SOURCES, { synthesizer }).memo({ question: "Notice periods for dismissal", jurisdictions: ["France"], topics: ["employment"] });
    expect(memo.short_answer).toBe("Custom answer for 1 jurisdiction(s).");
    expect(synthesizer.shortAnswer).toHaveBeenCalledWith(expect.objectContaining({ question: "Notice periods for dismissal", gaps: [] }));
  });

  it("returns a low-confidence memo with no sources at all", async () => {
    const memo = await service([]).memo({ question: "Notice periods for dismissal", jurisdictions: ["Italy"] });
    expect(memo.sections).toEqual([]);
    expect(memo.short_answer).toBe("No applicable sources were found for Italy. This question needs manual research.");
    expect(memo.confidence).toBe("low");
  });
});

describe("changing-law flags and dates", () => {
  const ask = (sources: LegalSourceInput[], extra: Record<string, unknown> = {}) =>
    service(sources).memo({ question: "Notice periods for dismissal", jurisdictions: ["Testland"], topics: ["employment"], ...extra });
  const flags = (memo: Awaited<ReturnType<typeof ask>>) => memo.changing_law_flags.map((f) => [f.kind, f.severity, f.citation_n, f.date]);

  it("flags a passed amendment that is not yet in force", async () => {
    const memo = await ask([T("1", { upcoming_change: { effective_date: "2027-03-01", summary: "Notice rises to six weeks." } })]);
    expect(flags(memo)).toEqual([["pending_change", "warning", 1, "2027-03-01"]]);
    expect(memo.changing_law_flags[0]!.message).toBe("Change to Test Act, s.1 [1] from 2027-03-01 (in 77 days): Notice rises to six weeks.");
    expect(memo.short_answer).toContain("Note: 1 pending or unverified change flagged below.");
    expect(memo.confidence).toBe("medium");
  });

  it("flags a change that took effect after the source was last verified", async () => {
    const memo = await ask([T("1", { last_verified_on: "2026-06-01", upcoming_change: { effective_date: "2026-10-01", summary: "Notice rose to six weeks." } })]);
    expect(flags(memo)).toEqual([["change_since_verification", "warning", 1, "2026-10-01"]]);
  });

  it("does not flag a past change the source was verified after", async () => {
    const memo = await ask([T("1", { last_verified_on: "2026-11-01", upcoming_change: { effective_date: "2026-10-01", summary: "x" } })]);
    expect(memo.changing_law_flags).toEqual([]);
  });

  it("flags recent amendments (info) and stale verification (warning)", async () => {
    const memo = await ask([T("1", { last_amended_on: "2026-09-01" }), T("2", { last_verified_on: "2025-06-30" })]);
    expect(flags(memo)).toEqual([
      ["stale_source", "warning", 2, "2025-06-30"],
      ["recently_amended", "info", 1, "2026-09-01"],
    ]);
    expect(memo.changing_law_flags[0]!.message).toBe("Test Act, s.2 [2] was last verified on 2025-06-30 (532 days ago); check it is still current.");
    expect((await ask([T("1", { last_amended_on: "2026-09-01" })], { recent_change_days: 30 })).changing_law_flags).toEqual([]);
  });

  it("excludes repealed and not-yet-in-force sources from the analysis but flags them", async () => {
    const memo = await ask([
      T("old", { status: "repealed", effective_from: "2001-01-01", repealed_on: "2026-01-01" }),
      T("new", { status: "pending", effective_from: "2027-01-01" }),
      T("current", { repealed_on: "2027-06-30" }),
    ]);
    expect(memo.citations.map((c) => c.source_id)).toEqual(["current"]);
    expect(flags(memo)).toEqual([
      ["not_yet_in_force", "warning", null, "2027-01-01"],
      ["pending_change", "warning", 1, "2027-06-30"],
      ["repealed", "warning", null, "2026-01-01"],
    ]);
  });

  it("assesses the law at an explicit as-of date", async () => {
    const sources = [T("old", { status: "repealed", effective_from: "2001-01-01", repealed_on: "2026-01-01" }), T("new", { status: "pending", effective_from: "2027-01-01" })];
    expect((await ask(sources, { as_of: "2025-06-01" })).citations.map((c) => c.source_id)).toEqual(["old"]);
    expect((await ask(sources, { as_of: "2027-02-01" })).citations.map((c) => c.source_id)).toEqual(["new"]);
  });

  it("relates topics by ancestry", () => {
    expect(topicsRelated("employment", "employment.termination.notice")).toBe(true);
    expect(topicsRelated("employment.termination.notice", "employment")).toBe(true);
    expect(topicsRelated("employment.term", "employment.termination")).toBe(false);
  });
});

describe("multi-jurisdiction comparison", () => {
  it("builds a cited comparison table of positions", async () => {
    const result = await service().compare({
      question: "Statutory notice periods on dismissal",
      jurisdictions: ["Germany", "UK", "France"],
      topics: ["employment.termination.notice"],
    });
    expect(result.jurisdictions).toEqual(["Germany", "United Kingdom", "France"]);
    expect(result.aspects).toEqual(["statutory_notice_basic", "statutory_notice_max_employer"]);
    expect(result.rows.map((r) => [r.aspect, r.differs, r.cells.map((c) => `${c.value} ${c.citations}`)])).toEqual([
      ["statutory_notice_basic", true, ["4 weeks to the 15th or month end 1", "1 week 2", "1 month 3"]],
      ["statutory_notice_max_employer", true, ["7 months 1", "12 weeks 2", "2 months 3"]],
    ]);
    expect(result.text).toContain("| Aspect | Germany | United Kingdom | France |");
    expect(result.text).toContain("| statutory_notice_max_employer (differs) | 7 months [1] | 12 weeks [2] | 2 months [3] |");
    expect(result.text).toContain("[3] Code du travail, art. L1234-1: Préavis de licenciement. France, statute; in force; verified 2026-11-02.");
  });

  it("compares chosen aspects and marks missing positions", async () => {
    const result = await service().compare({
      question: "Form requirements for termination notices",
      jurisdictions: ["Germany", "United Kingdom"],
      topics: ["employment.termination"],
      aspects: ["termination_form"],
    });
    expect(result.rows).toEqual([
      {
        aspect: "termination_form",
        differs: true,
        cells: [
          { jurisdiction: "Germany", value: "Written form; electronic form excluded", summary: "Notice must be in writing.", citations: [1] },
          { jurisdiction: "United Kingdom", value: null, summary: null, citations: [] },
        ],
      },
    ]);
    expect(result.text).toContain("| termination_form (differs) | Written form; electronic form excluded [1] | not stated |");
  });

  it("marks identical positions as not differing and escapes table pipes", async () => {
    const same = (id: string, jurisdiction: string): LegalSourceInput => ({
      ...T(id, { jurisdiction }),
      positions: [{ aspect: "notice", value: "4 Weeks | min", summary: "s" }],
    });
    const result = await service([same("a", "Testland"), same("b", "Otherland")]).compare({
      question: "Compare the notice periods",
      jurisdictions: ["Testland", "Otherland"],
      topics: ["employment"],
    });
    expect(result.rows[0]!.differs).toBe(false);
    expect(result.text).toContain("| notice | 4 Weeks \\| min [1] | 4 Weeks \\| min [2] |");
  });

  it("reports gaps and flags in comparisons", async () => {
    const result = await service().compare({ question: "Statutory notice periods on dismissal", jurisdictions: ["Germany", "Italy"], topics: ["employment.termination.notice"] });
    expect(result.gaps).toEqual(["Italy"]);
    expect(result.rows[0]!.cells[1]).toEqual({ jurisdiction: "Italy", value: null, summary: null, citations: [] });
    expect(result.text).toContain("**Warning:** No applicable sources on file for Italy");
  });
});

describe("doc_vault context hook", () => {
  async function vaultWithAdvice() {
    const vault = new DocVault({ now: () => NOW });
    await vault.addAdvice({
      title: "Notice for long-serving staff in Germany",
      entity: "Acme GmbH",
      country: "Germany",
      source_type: "in_house_counsel",
      advice: "Check the employer's extended notice period under the employment contract and § 622 BGB.",
      summary: "Extended notice applies after two years.",
      key_terms: ["notice period", "dismissal"],
    });
    await vault.addAdvice({ title: "UK holiday pay", entity: "Acme Ltd", country: "United Kingdom", source_type: "memo", advice: "Holiday pay includes regular overtime." });
    return vault;
  }

  it("adds internal precedents, clearly separated from authorities", async () => {
    const research = service(REAL_SOURCES, { context: docVaultResearchContext(await vaultWithAdvice()) });
    const memo = await research.memo({ question: "Notice periods for dismissing long-serving employees", jurisdictions: ["Germany", "UK"], topics: ["employment.termination"] });
    expect(memo.internal_precedents).toEqual([
      expect.objectContaining({ kind: "advice", title: "Notice for long-serving staff in Germany", jurisdiction: "Germany", summary: "Extended notice applies after two years." }),
    ]);
    expect(memo.citations.every((c) => !c.source_id.startsWith("id"))).toBe(true);
    expect(memo.text).toContain("## Internal precedents (not legal authority)\n- Notice for long-serving staff in Germany (Germany): Extended notice applies after two years.");
  });

  it("scopes precedents by entity when given", async () => {
    const research = service(REAL_SOURCES, { context: docVaultResearchContext(await vaultWithAdvice()) });
    const memo = await research.memo({ question: "Notice periods for dismissal", jurisdictions: ["Germany"], topics: ["employment"], entity: "Other Corp" });
    expect(memo.internal_precedents).toEqual([]);
  });

  it("records a context failure and still returns the memo", async () => {
    const failing = { getPrecedents: vi.fn(async () => { throw new Error("vault offline"); }) };
    const memo = await service(REAL_SOURCES, { context: failing }).memo({ question: "Notice periods for dismissal", jurisdictions: ["Germany"], topics: ["employment"] });
    expect(memo.context_error).toBe("vault offline");
    expect(memo.sections).toHaveLength(1);
  });

  it("accepts static precedents", async () => {
    const memo = await service(REAL_SOURCES, {
      context: staticResearchContext([{ kind: "document", id: "d1", title: "Handbook", jurisdiction: null, summary: "Staff handbook." }]),
    }).memo({ question: "Notice periods for dismissal", jurisdictions: ["France"], topics: ["employment"] });
    expect(memo.text).toContain("- Handbook: Staff handbook.");
  });
});

describe("triage / ai_answer hooks", () => {
  it("builds a research query from a triaged request", async () => {
    const request = { question: "What is the statutory notice period for an employee who resigns?", employee_country: "Germany" };
    const query = researchQueryFromTriage(request, triage(request), { extraJurisdictions: ["France"] });
    expect(query).toEqual({ question: request.question, jurisdictions: ["Germany", "France"], topics: ["employment"] });
    const memo = await service().memo(query!);
    expect(memo.sections.map((s) => s.jurisdiction)).toEqual(["Germany", "France"]);
  });

  it("returns null without a jurisdiction", () => {
    const request = { question: "Can we change an employee's working hours without consent?" };
    expect(researchQueryFromTriage(request, triage(request))).toBeNull();
  });

  it("formats a memo compactly for a prompt, with a length cap", async () => {
    const memo = await service([T("1", { upcoming_change: { effective_date: "2027-03-01", summary: "Six weeks." } })]).memo({
      question: "Notice periods for dismissal",
      jurisdictions: ["Testland"],
      topics: ["employment"],
    });
    const text = formatMemoForPrompt(memo);
    expect(text.split("\n")).toEqual([
      "Research (law as of 2026-12-14, confidence medium):",
      "Testland: Test provision 1 summary. [1]",
      "Note: 1 pending or unverified change flagged below.",
      "Testland:",
      "- Test provision 1 summary. [1]",
      "Caveats:",
      "- Change to Test Act, s.1 [1] from 2027-03-01 (in 77 days): Six weeks.",
      "Sources:",
      "[1] Test Act, s.1 (Testland, verified 2026-11-01)",
    ]);
    expect(formatMemoForPrompt(memo, 40)).toHaveLength(40);
  });
});

describe("validation errors", () => {
  it("rejects invalid sources with field paths", async () => {
    const issues = await validationIssues(
      () =>
        new InMemorySourceLibrary([
          { ...BGB_622, last_verified_on: undefined as never, topics: ["Employment Notice"], url: "not a url", status: "repealed", extra: 1 } as never,
        ]),
    );
    expect(issues.map((i) => i.path).sort()).toEqual(["", "last_verified_on", "topics.0", "url"]);
    expect(issues.find((i) => i.path === "topics.0")!.message).toMatch(/dotted topic path/);
  });

  it("checks date consistency and status requirements", async () => {
    expect(await validationIssues(() => new InMemorySourceLibrary([T("1", { status: "repealed" })]))).toEqual([
      { path: "repealed_on", message: "repealed_on is required when status is repealed" },
    ]);
    expect(await validationIssues(() => new InMemorySourceLibrary([T("1", { status: "pending" })]))).toEqual([
      { path: "effective_from", message: "effective_from is required when status is pending" },
    ]);
    expect((await validationIssues(() => new InMemorySourceLibrary([T("1", { enacted_on: "2020-05-01", effective_from: "2020-01-01" })])))[0]!.path).toBe("effective_from");
    expect((await validationIssues(() => new InMemorySourceLibrary([T("1", { last_verified_on: "2026-02-30" })])))[0]!.message).toMatch(/YYYY-MM-DD/);
  });

  it("rejects duplicate source ids", async () => {
    const library = new InMemorySourceLibrary([BGB_622]);
    expect(await validationIssues(() => library.add(BGB_622))).toEqual([{ path: "id", message: 'duplicate source id "de.bgb.622"' }]);
  });

  it("rejects invalid research queries", async () => {
    const issues = await validationIssues(() => service().memo({ question: "short", jurisdictions: [], topics: ["Not A Topic"], as_of: "yesterday" }));
    expect(issues.map((i) => i.path).sort()).toEqual(["as_of", "jurisdictions", "question", "topics.0"]);
    expect((await validationIssues(() => service().memo({ question: "A valid question here", jurisdictions: ["DE"], max_sources_per_jurisdiction: 0 })))[0]!.path).toBe(
      "max_sources_per_jurisdiction",
    );
  });

  it("requires at least two distinct jurisdictions to compare", async () => {
    expect((await validationIssues(() => service().compare({ question: "Compare notice periods", jurisdictions: ["Germany"] })))[0]).toEqual({
      path: "jurisdictions",
      message: "compare at least two jurisdictions",
    });
    expect(await validationIssues(() => service().compare({ question: "Compare notice periods", jurisdictions: ["UK", "GB"] }))).toEqual([
      { path: "jurisdictions", message: "compare at least two different jurisdictions" },
    ]);
  });
});

describe("module boundaries", () => {
  it("earlier phases do not depend on research, and research imports doc_vault only as types", () => {
    for (const file of ["src/triage/triage.ts", "src/ai_answer/ai_answer.ts", "src/schemas.ts", "src/doc_vault/vault.ts", "src/draft_review/review.ts", "src/web/server.ts"]) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).not.toMatch(/research/);
    }
    const ctx = readFileSync(new URL("../src/research/context.ts", import.meta.url), "utf8");
    expect(ctx).toMatch(/^import type \{[^}]+\} from "\.\.\/doc_vault\/index\.js";$/m);
    for (const file of ["context.ts", "hooks.ts", "research.ts", "service.ts", "sources.ts"]) {
      const src = readFileSync(new URL(`../src/research/${file}`, import.meta.url), "utf8");
      expect(src).not.toMatch(/^import \{[^}]+\} from "\.\.\/(triage|ai_answer|doc_vault|draft_review)/m);
    }
  });
});
