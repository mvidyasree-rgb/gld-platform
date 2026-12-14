// Builds research memos and jurisdiction comparisons from retrieved sources.
// Every statement in the output is taken from a source and carries its citation number.

import { flagsForSource, statusAsOf, type StatusAsOf } from "./changes.js";
import { applicableJurisdictions, normalizeJurisdiction } from "./jurisdictions.js";
import {
  PRIMARY_SOURCE_TYPES,
  type ChangingLawFlag,
  type Citation,
  type ComparisonQuery,
  type ComparisonRow,
  type Confidence,
  type InternalPrecedent,
  type IsoDate,
  type JurisdictionComparison,
  type JurisdictionSection,
  type LegalSource,
  type MemoPoint,
  type ResearchMemo,
  type ResearchQuery,
} from "./schemas.js";
import type { SourceProvider } from "./sources.js";

export const RESEARCH_DISCLAIMER =
  "Prepared automatically from the sources listed, as of the date shown. It covers only those sources, may be " +
  "incomplete, and is not legal advice. Check flagged changes and verify each source before relying on this memo.";

// ---------- retrieval ----------

export interface JurisdictionSources {
  jurisdiction: string;
  source_jurisdictions: string[];
  /** Sources that apply on the as-of date, best first, national before EU-level. */
  in_force: LegalSource[];
  /** Repealed or not-yet-in-force sources: reported as flags, not analysed. */
  excluded: Array<{ source: LegalSource; status: Exclude<StatusAsOf, "in_force"> }>;
}

type RetrievalOptions = Pick<ResearchQuery, "jurisdictions" | "topics" | "include_supranational" | "max_sources_per_jurisdiction">;

export async function gatherSources(provider: SourceProvider, q: RetrievalOptions, keywords: string[], asOf: IsoDate): Promise<JurisdictionSources[]> {
  const jurisdictions = [...new Set(q.jurisdictions.map(normalizeJurisdiction))];
  return Promise.all(
    jurisdictions.map(async (jurisdiction) => {
      const source_jurisdictions = applicableJurisdictions(jurisdiction, q.include_supranational);
      const found = await provider.findSources({
        jurisdictions: source_jurisdictions,
        topics: q.topics,
        keywords,
        limit: q.max_sources_per_jurisdiction * 3,
      });
      // National sources first, keeping the provider's ranking within each level.
      const ordered = [...found].sort(
        (a, b) => Number(normalizeJurisdiction(a.jurisdiction) !== jurisdiction) - Number(normalizeJurisdiction(b.jurisdiction) !== jurisdiction),
      );
      const in_force: LegalSource[] = [];
      const excluded: JurisdictionSources["excluded"] = [];
      for (const source of ordered) {
        const status = statusAsOf(source, asOf);
        if (status === "in_force") {
          if (in_force.length < q.max_sources_per_jurisdiction) in_force.push(source);
        } else excluded.push({ source, status });
      }
      return { jurisdiction, source_jurisdictions, in_force, excluded };
    }),
  );
}

// ---------- citations and flags ----------

export class CitationRegistry {
  readonly #byId = new Map<string, Citation>();

  constructor(private readonly asOf: IsoDate) {}

  cite(source: LegalSource): number {
    const existing = this.#byId.get(source.id);
    if (existing) return existing.n;
    const n = this.#byId.size + 1;
    this.#byId.set(source.id, {
      n,
      source_id: source.id,
      citation: source.citation,
      title: source.title,
      jurisdiction: source.jurisdiction,
      source_type: source.source_type,
      issuer: source.issuer ?? null,
      url: source.url ?? null,
      status_as_of: statusAsOf(source, this.asOf),
      effective_from: source.effective_from ?? null,
      last_amended_on: source.last_amended_on ?? null,
      last_verified_on: source.last_verified_on,
    });
    return n;
  }

  list(): Citation[] {
    return [...this.#byId.values()];
  }
}

const FLAG_ORDER: Record<ChangingLawFlag["kind"], number> = {
  no_sources: 0, change_since_verification: 1, not_yet_in_force: 2, pending_change: 3, repealed: 4, stale_source: 5, recently_amended: 6,
};

function collectFlags(
  gathered: JurisdictionSources[],
  citations: CitationRegistry,
  q: Pick<ResearchQuery, "recent_change_days" | "stale_after_days">,
  asOf: IsoDate,
): { flags: ChangingLawFlag[]; gaps: string[] } {
  const flags: ChangingLawFlag[] = [];
  const gaps: string[] = [];
  for (const g of gathered) {
    if (g.in_force.length === 0) {
      gaps.push(g.jurisdiction);
      flags.push({ kind: "no_sources", severity: "warning", jurisdiction: g.jurisdiction, source_id: null, citation_n: null, date: null, message: `No applicable sources on file for ${g.jurisdiction}; this jurisdiction needs manual research.` });
    }
    const opts = { asOf, recentChangeDays: q.recent_change_days, staleAfterDays: q.stale_after_days, jurisdiction: g.jurisdiction };
    for (const s of g.in_force) flags.push(...flagsForSource(s, { ...opts, citationN: citations.cite(s) }));
    for (const { source } of g.excluded) flags.push(...flagsForSource(source, { ...opts, citationN: null }));
  }
  flags.sort((a, b) => FLAG_ORDER[a.kind] - FLAG_ORDER[b.kind] || a.jurisdiction.localeCompare(b.jurisdiction));
  return { flags, gaps };
}

// ---------- memo ----------

export interface SynthesisInput {
  question: string;
  sections: JurisdictionSection[];
  gaps: string[];
  flags: ChangingLawFlag[];
  citations: Citation[];
}

/** Writes the memo's short answer. Swap in an AI-backed implementation later; the default is deterministic. */
export interface MemoSynthesizer {
  shortAnswer(input: SynthesisInput): string | Promise<string>;
}

export const templateSynthesizer: MemoSynthesizer = {
  shortAnswer({ sections, gaps, flags }) {
    if (sections.length === 0) {
      return `No applicable sources were found for ${gaps.join(", ")}. This question needs manual research.`;
    }
    const lines = sections.map((s) => `${s.jurisdiction}: ${s.summary}`);
    for (const g of gaps) lines.push(`${g}: no sources on file; needs manual research.`);
    const changes = flags.filter((f) => f.kind === "pending_change" || f.kind === "not_yet_in_force" || f.kind === "change_since_verification").length;
    if (changes) lines.push(`Note: ${changes} pending or unverified change${changes === 1 ? "" : "s"} flagged below.`);
    return lines.join("\n");
  },
};

const firstSentence = (text: string) => (text.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? text).trim();

function buildSection(g: JurisdictionSources, citations: CitationRegistry): JurisdictionSection {
  const points: MemoPoint[] = [];
  const seen = new Map<string, MemoPoint>();
  for (const source of g.in_force) {
    const n = citations.cite(source);
    for (const text of source.key_points.length ? source.key_points : [source.summary]) {
      const key = text.toLowerCase().replace(/\s+/g, " ");
      const existing = seen.get(key);
      if (existing) {
        if (!existing.citations.includes(n)) existing.citations.push(n);
      } else {
        const point = { text, citations: [n] };
        seen.set(key, point);
        points.push(point);
      }
    }
  }
  const top = g.in_force[0]!;
  return {
    jurisdiction: g.jurisdiction,
    source_jurisdictions: g.source_jurisdictions,
    summary: `${firstSentence(top.summary)} [${citations.cite(top)}]`,
    points,
    positions: g.in_force.flatMap((s) => s.positions.map((p) => ({ ...p, citation: citations.cite(s) }))),
  };
}

function assessConfidence(gathered: JurisdictionSources[], flags: ChangingLawFlag[], gaps: string[]): { confidence: Confidence; reasons: string[] } {
  const reasons: string[] = [];
  let confidence: Confidence = "high";
  const lower = (to: Confidence) => {
    if (to === "low" || confidence === "high") confidence = to;
  };
  if (gaps.length) {
    lower("low");
    reasons.push(`No sources for ${gaps.join(", ")}.`);
  }
  for (const g of gathered.filter((x) => x.in_force.length)) {
    if (!g.in_force.some((s) => PRIMARY_SOURCE_TYPES.includes(s.source_type))) {
      lower("medium");
      reasons.push(`${g.jurisdiction} relies on guidance or commentary only, with no primary law.`);
    } else if (g.in_force.length === 1) {
      lower("medium");
      reasons.push(`${g.jurisdiction} rests on a single source.`);
    }
  }
  const warnings = flags.filter((f) => f.severity === "warning" && f.kind !== "no_sources");
  if (warnings.length) {
    lower("medium");
    reasons.push(`${warnings.length} changing-law or verification warning${warnings.length === 1 ? "" : "s"}.`);
  }
  if (!reasons.length) reasons.push("Primary sources found for every jurisdiction, verified recently, with no pending changes.");
  return { confidence, reasons };
}

const citeList = (ns: number[]) => ns.map((n) => `[${n}]`).join("");

function renderCitations(citations: Citation[]): string {
  return citations
    .map((c) => {
      const bits = [
        `${c.jurisdiction}, ${c.source_type.replace("_", " ")}${c.issuer ? ` (${c.issuer})` : ""}`,
        c.status_as_of === "in_force" ? "in force" : c.status_as_of.replace(/_/g, " "),
        c.effective_from && `effective ${c.effective_from}`,
        c.last_amended_on && `last amended ${c.last_amended_on}`,
        `verified ${c.last_verified_on}`,
      ].filter(Boolean);
      return `[${c.n}] ${c.citation}: ${c.title}. ${bits.join("; ")}.${c.url ? ` ${c.url}` : ""}`;
    })
    .join("\n");
}

function renderMemo(m: Omit<ResearchMemo, "text">): string {
  const out = [
    `# Research memo: ${m.title}`,
    "",
    `**Question:** ${m.question}`,
    `**Jurisdictions:** ${m.jurisdictions.join(", ")}  ·  **Law as of:** ${m.as_of}  ·  **Confidence:** ${m.confidence}`,
    "",
    "## Short answer",
    m.short_answer,
    "",
    "## Analysis",
  ];
  for (const s of m.sections) {
    out.push("", `### ${s.jurisdiction}`, ...s.points.map((p) => `- ${p.text} ${citeList(p.citations)}`));
  }
  for (const g of m.gaps) out.push("", `### ${g}`, "- No applicable sources on file.");
  if (m.changing_law_flags.length) {
    out.push("", "## Changing law and caveats", ...m.changing_law_flags.map((f) => `- ${f.severity === "warning" ? "**Warning:** " : ""}${f.message}`));
  }
  if (m.internal_precedents.length) {
    out.push("", "## Internal precedents (not legal authority)", ...m.internal_precedents.map((p) => `- ${p.title}${p.jurisdiction ? ` (${p.jurisdiction})` : ""}: ${p.summary}`));
  }
  out.push("", "## Sources", renderCitations(m.citations), "", `_${m.disclaimer}_`);
  return out.join("\n");
}

export async function buildMemo(
  q: ResearchQuery,
  gathered: JurisdictionSources[],
  asOf: IsoDate,
  extras: { internal_precedents?: InternalPrecedent[]; context_error?: string | null; synthesizer?: MemoSynthesizer } = {},
): Promise<ResearchMemo> {
  const citations = new CitationRegistry(asOf);
  const sections = gathered.filter((g) => g.in_force.length).map((g) => buildSection(g, citations));
  const { flags, gaps } = collectFlags(gathered, citations, q, asOf);
  const synthesizer = extras.synthesizer ?? templateSynthesizer;
  const short_answer = (await synthesizer.shortAnswer({ question: q.question, sections, gaps, flags, citations: citations.list() })).trim();
  const { confidence, reasons } = assessConfidence(gathered, flags, gaps);

  const memo: Omit<ResearchMemo, "text"> = {
    title: q.title ?? q.question,
    question: q.question,
    as_of: asOf,
    jurisdictions: gathered.map((g) => g.jurisdiction),
    topics: q.topics,
    short_answer,
    sections,
    citations: citations.list(),
    changing_law_flags: flags,
    gaps,
    internal_precedents: extras.internal_precedents ?? [],
    context_error: extras.context_error ?? null,
    confidence,
    confidence_reasons: reasons,
    disclaimer: RESEARCH_DISCLAIMER,
  };
  return { ...memo, text: renderMemo(memo) };
}

// ---------- comparison ----------

const normValue = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
const cellText = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function buildComparison(q: ComparisonQuery, gathered: JurisdictionSources[], asOf: IsoDate): JurisdictionComparison {
  const citations = new CitationRegistry(asOf);
  // Cite in jurisdiction order so numbering follows the table's columns.
  for (const g of gathered) for (const s of g.in_force) citations.cite(s);

  const aspects =
    q.aspects ??
    [...new Set(gathered.flatMap((g) => g.in_force.flatMap((s) => s.positions.map((p) => p.aspect))))];

  const rows: ComparisonRow[] = aspects.map((aspect) => {
    const cells = gathered.map((g) => {
      const withAspect = g.in_force.flatMap((s) => s.positions.filter((p) => p.aspect === aspect).map((p) => ({ p, n: citations.cite(s) })));
      const first = withAspect[0];
      return {
        jurisdiction: g.jurisdiction,
        value: first ? (first.p.value ?? null) : null,
        summary: first ? first.p.summary : null,
        citations: [...new Set(withAspect.map((x) => x.n))],
      };
    });
    const stated = cells.map((c) => (c.value ?? c.summary) && normValue(c.value ?? c.summary!));
    const differs = stated.some((v) => !v) ? stated.some(Boolean) : new Set(stated).size > 1;
    return { aspect, cells, differs };
  });

  const { flags, gaps } = collectFlags(gathered, citations, q, asOf);
  const jurisdictions = gathered.map((g) => g.jurisdiction);

  const header = `| Aspect | ${jurisdictions.map(cellText).join(" | ")} |`;
  const divider = `|---|${jurisdictions.map(() => "---").join("|")}|`;
  const body = rows.map(
    (r) =>
      `| ${cellText(r.aspect)}${r.differs ? " (differs)" : ""} | ${r.cells
        .map((c) => (c.value ?? c.summary ? `${cellText(c.value ?? c.summary!)} ${citeList(c.citations)}` : "not stated"))
        .join(" | ")} |`,
  );
  const text = [
    `# Comparison: ${q.question}`,
    "",
    `**Law as of:** ${asOf}`,
    "",
    ...(rows.length ? [header, divider, ...body] : ["No comparable positions found in the sources on file."]),
    ...(flags.length ? ["", "## Changing law and caveats", ...flags.map((f) => `- ${f.severity === "warning" ? "**Warning:** " : ""}${f.message}`)] : []),
    "",
    "## Sources",
    renderCitations(citations.list()),
    "",
    `_${RESEARCH_DISCLAIMER}_`,
  ].join("\n");

  return { question: q.question, as_of: asOf, jurisdictions, aspects, rows, citations: citations.list(), changing_law_flags: flags, gaps, text, disclaimer: RESEARCH_DISCLAIMER };
}
