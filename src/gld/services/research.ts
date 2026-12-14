// ResearchService v1: jurisdiction-aware legal research behind a provider adapter.
//
// The research model is replaceable: GLD talks to a LegalResearchProvider. The built-in
// provider is the `research` module over a sample source library: real provisions,
// summarised, but a demo library, not a verified legal database; every output says so.
// Live providers are listed as adapters and report "not connected" until configured; they
// are never simulated. Nothing here writes citations, provisions or URLs that are not in
// the source library.

import { z } from "zod";
import { InMemorySourceLibrary, ResearchService as ResearchModule, type LegalSourceInput, type ResearchMemo } from "../../research/index.js";
import { RICH_SOURCES } from "../../web/fixtures.js";
import { parse, type ServiceContract } from "../core.js";
import type { ResearchOutput, TriageOutput } from "../model.js";

export const RESEARCH_VERSION = "research@1.0.0";

export interface LegalResearchProvider {
  id: string;
  label: string;
  kind: "sample" | "live";
  /** Whether it can be called now. Live providers need credentials and an integration. */
  connected(): boolean;
  memo(query: { question: string; jurisdictions: string[]; topics: string[]; title?: string }): Promise<ResearchMemo>;
}

/**
 * Indian employment-law provisions for the termination journey. Summaries of the statutes'
 * text; no URLs are given because none were verified. Marked as sample data in every output.
 */
const RAW_INDIA_SOURCES: LegalSourceInput[] = [
  {
    id: "in.ida.25f",
    jurisdiction: "India",
    source_type: "statute",
    citation: "Industrial Disputes Act, 1947, s.25F",
    title: "Conditions precedent to retrenchment of workmen",
    topics: ["employment.termination.retrenchment"],
    summary:
      "A workman in continuous service for at least one year may not be retrenched unless given one month's written notice stating the reasons (or wages in lieu of notice) and paid retrenchment compensation of fifteen days' average pay for every completed year of continuous service, or any part of a year over six months. Notice must also be served on the appropriate government.",
    positions: [
      { aspect: "retrenchment_notice", value: "1 month", summary: "Written notice with reasons, or wages in lieu." },
      { aspect: "retrenchment_compensation", value: "15 days' average pay per completed year", summary: "Part of a year over six months counts as a year." },
    ],
    key_points: ["Applies only to a 'workman' as defined in s.2(s); check the employee's role first."],
    last_verified_on: "2026-10-01",
  },
  {
    id: "in.ida.2s",
    jurisdiction: "India",
    source_type: "statute",
    citation: "Industrial Disputes Act, 1947, s.2(s)",
    title: "Definition of 'workman'",
    topics: ["employment.termination.retrenchment", "employment.status"],
    summary:
      "'Workman' covers people employed to do manual, unskilled, skilled, technical, operational, clerical or supervisory work, but excludes those employed mainly in a managerial or administrative capacity, and those in a supervisory capacity earning more than ten thousand rupees a month. Whether a software engineer is a workman depends on the duties actually performed, not the job title.",
    positions: [{ aspect: "workman_test", value: "Duties performed, not title", summary: "Managerial and administrative staff are excluded." }],
    last_verified_on: "2026-10-01",
  },
  {
    id: "in.pga.4",
    jurisdiction: "India",
    source_type: "statute",
    citation: "Payment of Gratuity Act, 1972, s.4",
    title: "Payment of gratuity",
    topics: ["employment.termination.gratuity", "employment.pay"],
    summary:
      "Gratuity is payable on termination of employment after at least five years' continuous service, at fifteen days' wages for every completed year of service or part of a year over six months, subject to the statutory ceiling (twenty lakh rupees under the 2018 notification).",
    positions: [
      { aspect: "gratuity_eligibility", value: "5 years' continuous service", summary: "Exceptions apply on death or disablement." },
      { aspect: "gratuity_rate", value: "15 days' wages per completed year", summary: "Subject to the statutory ceiling." },
    ],
    last_verified_on: "2026-10-01",
  },
  {
    id: "in.irc.2020",
    jurisdiction: "India",
    source_type: "statute",
    citation: "Industrial Relations Code, 2020",
    title: "Consolidation of industrial relations law",
    topics: ["employment.termination.retrenchment", "employment.reform"],
    summary:
      "The Industrial Relations Code, 2020 consolidates the Industrial Disputes Act, 1947 and related laws, including the rules on retrenchment. Which regime and which central and state rules apply depends on the date of termination and on notification of the rules; verify before relying on either.",
    key_points: ["Check the commencement of the Code and the applicable state rules for the employee's place of work."],
    last_verified_on: "2026-10-01",
  },
];

// Findings list key points when a source has them, so the main summary leads the list.
export const INDIA_SAMPLE_SOURCES: LegalSourceInput[] = RAW_INDIA_SOURCES.map((src) => (src.key_points?.length ? { ...src, key_points: [src.summary, ...src.key_points] } : src));

/** The built-in provider: the research module over the sample library. */
export class SampleLibraryProvider implements LegalResearchProvider {
  readonly id = "gld-sample-library";
  readonly label = "GLD sample source library";
  readonly kind = "sample" as const;
  readonly #module: ResearchModule;
  constructor(now: () => Date, extra: LegalSourceInput[] = []) {
    const library = new InMemorySourceLibrary([...RICH_SOURCES, ...INDIA_SAMPLE_SOURCES, ...extra]);
    this.#module = new ResearchModule({ sources: library, now });
  }
  connected() {
    return true;
  }
  memo(query: { question: string; jurisdictions: string[]; topics: string[]; title?: string }) {
    return this.#module.memo(query);
  }
}

/** A live provider slot. Reports not connected and refuses calls until an integration exists. */
export class UnconnectedProvider implements LegalResearchProvider {
  readonly kind = "live" as const;
  constructor(
    readonly id: string,
    readonly label: string,
  ) {}
  connected() {
    return false;
  }
  async memo(): Promise<ResearchMemo> {
    throw new Error(`${this.label} is not connected.`);
  }
}

const TOPICS: Record<string, string[]> = {
  employment: ["employment"],
  contracts: ["contracts"],
  intellectual_property: ["intellectual_property"],
  data_privacy: ["data_protection"],
  corporate: ["corporate"],
  tax: ["tax"],
  disputes: ["litigation", "regulatory", "contracts.late_payment"],
  immigration: ["immigration"],
};

export const ResearchInputSchema = z
  .object({
    question: z.string().trim().min(10).max(5_000),
    jurisdictions: z.array(z.string().trim().min(2).max(100)).min(1).max(10),
    legal_area: z.string().trim().max(50),
    facts: z.array(z.string().max(500)).max(50).default([]),
    title: z.string().trim().max(300).optional(),
  })
  .strict();
export type ResearchInput = z.input<typeof ResearchInputSchema>;

export const RESEARCH_CONTRACT: ServiceContract = {
  name: "ResearchService",
  version: RESEARCH_VERSION,
  description: "Jurisdiction-specific research memo with applicable laws, findings, risks, changing law and limitations, from a replaceable provider.",
  operations: { research: { input: ResearchInputSchema as never, output: "ResearchOutput" } },
};

export class ResearchService {
  readonly contract = RESEARCH_CONTRACT;
  constructor(
    readonly providers: LegalResearchProvider[],
    private readonly now: () => Date,
  ) {}

  /** The provider in use: the first connected live provider, otherwise the sample library. */
  active(): LegalResearchProvider {
    const live = this.providers.find((p) => p.kind === "live" && p.connected());
    const sample = this.providers.find((p) => p.connected());
    if (!live && !sample) throw new Error("No research provider is available.");
    return (live ?? sample)!;
  }

  static inputFor(question: string, t: TriageOutput): ResearchInput | null {
    if (!t.country) return null;
    return {
      question: question.length >= 10 ? question : `${t.legal_area_label} matter in ${t.country}: ${question}`,
      jurisdictions: [t.country],
      legal_area: t.legal_area,
      facts: t.facts.map((f) => `${f.label}: ${f.value}`),
    };
  }

  async research(input: ResearchInput): Promise<ResearchOutput> {
    const data = parse(ResearchInputSchema, input, "research input");
    const provider = this.active();
    const topics = TOPICS[data.legal_area] ?? [];
    const query = { question: data.question, jurisdictions: data.jurisdictions, topics, ...(data.title ? { title: data.title } : {}) };
    try {
      return toOutput(await provider.memo(query), data, provider);
    } catch (error) {
      // A failed live provider falls back to the sample library, and the output says so.
      const sample = provider.kind === "live" ? this.providers.find((p) => p.kind === "sample" && p.connected()) : undefined;
      if (!sample) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const out = toOutput(await sample.memo(query), data, sample);
      return { ...out, provider_error: message, limitations: [`Live research failed (${message}), so the sample library was used instead.`, ...out.limitations] };
    }
  }
}

function toOutput(memo: ResearchMemo, input: z.output<typeof ResearchInputSchema>, provider: LegalResearchProvider): ResearchOutput {
  const sample = provider.kind === "sample";
  const laws = memo.citations.map((c) => ({
    n: c.n,
    citation: c.citation,
    title: c.title,
    jurisdiction: c.jurisdiction,
    source_type: c.source_type,
    status: c.status_as_of,
    effective_from: c.effective_from,
    last_verified_on: c.last_verified_on,
    url: c.url,
  }));
  const findings = memo.sections.map((s) => ({ jurisdiction: s.jurisdiction, points: s.points.map((p) => ({ text: p.text, citations: p.citations })) }));
  const risks: string[] = [];
  if (memo.gaps.length) risks.push(`No ${sample ? "sources in the library" : "official sources found"} for ${memo.gaps.join(", ")}: the analysis there is incomplete.`);
  for (const f of memo.changing_law_flags.filter((f) => f.severity === "warning")) risks.push(f.message);
  const limitations = [
    ...(sample ? ["Research used GLD's sample source library, not a live legal database. Verify each provision against an official source before relying on it."] : []),
    ...(memo.gaps.length ? [`Not covered: ${memo.gaps.join(", ")}.`] : []),
    sample
      ? "Research covers statute and guidance in the library only; case law and local practice may change the position."
      : `Research is limited to official sources found by web search on ${memo.as_of}. Claude summarised them; a lawyer has not reviewed the analysis, and unsearched case law or local practice may change the position.`,
  ];
  return {
    version: RESEARCH_VERSION,
    provenance: sample
      ? { engine: "sample-data", label: "Sample research data: not verified legal research", verified: false }
      : { engine: "claude", label: `Live research from official sources, retrieved ${memo.as_of}; AI-summarised, not reviewed by a lawyer`, verified: memo.citations.length > 0 },
    research_date: memo.as_of,
    jurisdictions: memo.jurisdictions,
    applicable_laws: laws,
    findings,
    relevant_facts: input.facts,
    interpretation: memo.short_answer,
    risks,
    changing_law: memo.changing_law_flags.map((f) => ({ message: f.message, severity: f.severity })),
    conflicts: [],
    gaps: memo.gaps,
    limitations,
    confidence: memo.confidence,
    confidence_reasons: memo.confidence_reasons,
  };
}
