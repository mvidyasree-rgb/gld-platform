// Live legal research: Claude searches official legal publishers on the web, then a second
// call shapes the findings into a research memo. Every citation must come from a URL the web
// search actually returned in this run; anything else is dropped before it reaches the user.
// Nothing here is invented by the platform: no source list, no URLs, no fallback citations.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { DEFAULT_CLAUDE_MODEL } from "../../ai_answer/index.js";
import type { Citation, JurisdictionSection, ResearchMemo } from "../../research/index.js";
import type { LegalResearchProvider } from "./research.js";

/** Official publishers of legislation, regulations, case law and government guidance. */
export const OFFICIAL_LEGAL_DOMAINS: Record<string, string[]> = {
  India: ["indiacode.nic.in", "legislative.gov.in", "egazette.gov.in", "labour.gov.in", "sci.gov.in", "meity.gov.in", "mca.gov.in", "incometaxindia.gov.in", "cbic.gov.in", "rbi.org.in", "sebi.gov.in"],
  "United Kingdom": ["legislation.gov.uk", "gov.uk", "caselaw.nationalarchives.gov.uk", "judiciary.uk", "ico.org.uk", "acas.org.uk"],
  Germany: ["gesetze-im-internet.de", "bundesarbeitsgericht.de", "bundesgerichtshof.de", "bmas.de", "bundesfinanzministerium.de"],
  France: ["legifrance.gouv.fr", "service-public.fr", "travail-emploi.gouv.fr", "cnil.fr", "courdecassation.fr"],
  Ireland: ["irishstatutebook.ie", "revisedacts.lawreform.ie", "workplacerelations.ie", "courts.ie", "dataprotection.ie", "revenue.ie"],
  Singapore: ["sso.agc.gov.sg", "mom.gov.sg", "elitigation.sg", "pdpc.gov.sg", "iras.gov.sg", "acra.gov.sg"],
  "United States": ["uscode.house.gov", "ecfr.gov", "govinfo.gov", "federalregister.gov", "dol.gov", "eeoc.gov", "supremecourt.gov", "uscourts.gov", "ftc.gov", "irs.gov", "uscis.gov"],
  Australia: ["legislation.gov.au", "fairwork.gov.au", "oaic.gov.au", "ato.gov.au", "hcourt.gov.au"],
  Canada: ["laws-lois.justice.gc.ca", "canada.ca", "scc-csc.ca", "priv.gc.ca"],
  Netherlands: ["wetten.overheid.nl", "rechtspraak.nl", "government.nl", "autoriteitpersoonsgegevens.nl"],
  Spain: ["boe.es", "poderjudicial.es", "aepd.es"],
  "United Arab Emirates": ["uaelegislation.gov.ae", "mohre.gov.ae", "u.ae"],
};
const EU_DOMAINS = ["eur-lex.europa.eu", "curia.europa.eu", "edpb.europa.eu", "commission.europa.eu"];
const EU_MEMBERS = new Set(["Germany", "France", "Ireland", "Netherlands", "Spain"]);

export function domainsFor(jurisdiction: string): string[] | null {
  const own = OFFICIAL_LEGAL_DOMAINS[jurisdiction];
  if (!own) return null;
  return EU_MEMBERS.has(jurisdiction) ? [...own, ...EU_DOMAINS] : own;
}

/** A source the web search returned during this run. */
export interface RetrievedSource {
  url: string;
  title: string;
  page_age: string | null;
  excerpts: string[];
}

const MemoDraftSchema = z.object({
  short_answer: z.string().describe("Two to four sentences answering the question, citing nothing that is not in the sources."),
  sections: z.array(
    z.object({
      jurisdiction: z.string(),
      summary: z.string(),
      points: z.array(z.object({ text: z.string(), source_ids: z.array(z.number().int()).describe("ids from the numbered source list that support this point") })),
    }),
  ),
  sources: z.array(
    z.object({
      id: z.number().int().describe("id from the numbered source list"),
      citation: z.string().describe("formal citation as it appears in the source, e.g. 'Industrial Disputes Act, 1947, s.25F'"),
      jurisdiction: z.string(),
      source_type: z.enum(["statute", "regulation", "case_law", "guidance", "treaty"]),
      status: z.enum(["in_force", "repealed", "not_yet_in_force", "unknown"]),
      effective_from: z.string().nullable().describe("YYYY-MM-DD if the source states it, else null"),
    }),
  ),
  changing_law: z.array(z.object({ jurisdiction: z.string(), message: z.string() })).describe("pending or recent changes the sources mention; empty if none"),
  confidence: z.enum(["high", "medium", "low"]),
  confidence_reasons: z.array(z.string()),
});
type MemoDraft = z.infer<typeof MemoDraftSchema>;

const RESEARCH_SYSTEM = `You are a legal researcher. Research the user's question for each listed jurisdiction using the web_search tool, which is restricted to official publishers of legislation, regulations, case law and government guidance.

- Search before answering. Prefer primary law (statutes, regulations, judgments) over guidance.
- Rely only on what the search results say. Do not cite or describe any provision you did not find in a result.
- Note the exact provision (section, article, rule) each point rests on, and whether the source says it is in force, amended, repealed or not yet in force.
- If the law has changed recently or a new code is replacing older law, say which regime applies and what is uncertain.
- If you cannot find an official source for a jurisdiction, say so plainly instead of answering from memory.
- Write concise research notes, not advice to the user.`;

const SHAPE_SYSTEM = `You turn legal research notes into a structured memo. Use only the numbered sources provided. Every point must list the ids of the sources that support it; drop any point no source supports. Never add a source, citation, URL or figure that is not in the notes or sources. Confidence is high only when primary law from an official source directly answers the question, medium when the answer depends on facts or recent changes, and low when sources are thin.`;

export interface LiveResearchOptions {
  client?: Anthropic;
  model?: string;
  now?: () => Date;
  /** Web searches per research run (cost control). */
  maxSearches?: number;
}

const normalise = (url: string) => url.replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();

export class WebResearchProvider implements LegalResearchProvider {
  readonly id = "research-live-web";
  readonly kind = "live" as const;
  readonly label: string;
  readonly #model: string;
  readonly #now: () => Date;
  readonly #maxSearches: number;
  #client: Anthropic | undefined;

  constructor(
    private readonly configured: boolean,
    options: LiveResearchOptions = {},
  ) {
    this.#client = options.client;
    this.#model = options.model ?? DEFAULT_CLAUDE_MODEL;
    this.#now = options.now ?? (() => new Date());
    this.#maxSearches = options.maxSearches ?? 6;
    this.label = `Live research: Claude web search of official legal sources (${this.#model})`;
  }

  connected(): boolean {
    return this.configured;
  }

  async memo(query: { question: string; jurisdictions: string[]; topics: string[]; title?: string }): Promise<ResearchMemo> {
    const client = (this.#client ??= new Anthropic({ timeout: 240_000, maxRetries: 2 }));
    const today = this.#now().toISOString().slice(0, 10);
    const supported = query.jurisdictions.filter((j) => domainsFor(j));
    const unsupported = query.jurisdictions.filter((j) => !domainsFor(j));
    if (!supported.length) return this.#emptyMemo(query, today, unsupported, "No official source list is configured for these jurisdictions.");

    const domains = [...new Set(supported.flatMap((j) => domainsFor(j)!))];
    const retrieved = new Map<string, RetrievedSource>();
    const notes = await this.#research(client, query, supported, domains, retrieved);
    const sources = [...retrieved.values()];
    if (!sources.length) return this.#emptyMemo(query, today, query.jurisdictions, "The web search returned no official sources for this question.");

    const draft = await this.#shape(client, query, notes, sources);
    return this.#toMemo(query, today, draft, sources, unsupported);
  }

  /** Step 1: Claude researches with web search; collects every URL the search returned. */
  async #research(client: Anthropic, query: { question: string }, jurisdictions: string[], domains: string[], retrieved: Map<string, RetrievedSource>): Promise<string> {
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      { role: "user", content: `Jurisdictions: ${jurisdictions.join(", ")}\n\n<question>\n${query.question}\n</question>` },
    ];
    const notes: string[] = [];
    for (let turn = 0; turn < 4; turn++) {
      const response = await client.beta.messages.create({
        model: this.#model,
        max_tokens: 16_000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: RESEARCH_SYSTEM,
        // Direct calls only, so every search result comes back as a block we can check.
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: this.#maxSearches, allowed_domains: domains, allowed_callers: ["direct"] }],
        messages,
      });
      if (response.stop_reason === "refusal") throw new Error(`Claude declined the research request (${response.stop_details?.category ?? "unspecified"}).`);
      for (const block of response.content) {
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) {
            const key = normalise(r.url);
            if (!retrieved.has(key)) retrieved.set(key, { url: r.url, title: r.title, page_age: r.page_age ?? null, excerpts: [] });
          }
        }
        if (block.type === "text") {
          notes.push(block.text);
          for (const c of block.citations ?? []) {
            if (c.type !== "web_search_result_location") continue;
            const src = retrieved.get(normalise(c.url));
            if (src && c.cited_text && src.excerpts.length < 4) src.excerpts.push(c.cited_text.slice(0, 600));
          }
        }
      }
      if (response.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
    }
    return notes.join("").trim();
  }

  /** Step 2: shape the notes into a memo that may only reference the retrieved sources. */
  async #shape(client: Anthropic, query: { question: string; jurisdictions: string[] }, notes: string, sources: RetrievedSource[]): Promise<MemoDraft> {
    const list = sources
      .map((s, i) => `[${i + 1}] ${s.title}\nURL: ${s.url}${s.page_age ? `\nPage age: ${s.page_age}` : ""}${s.excerpts.length ? `\nExcerpts:\n${s.excerpts.map((e) => `- ${e}`).join("\n")}` : ""}`)
      .join("\n\n");
    const response = await client.beta.messages.parse({
      model: this.#model,
      max_tokens: 16_000,
      output_config: { effort: "low", format: betaZodOutputFormat(MemoDraftSchema) },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SHAPE_SYSTEM,
      messages: [
        {
          role: "user",
          content: `Question: ${query.question}\nJurisdictions: ${query.jurisdictions.join(", ")}\n\n<sources>\n${list}\n</sources>\n\n<research_notes>\n${notes || "(no notes)"}\n</research_notes>`,
        },
      ],
    });
    if (response.stop_reason === "refusal") throw new Error("Claude declined to structure the research.");
    if (response.stop_reason === "max_tokens") throw new Error("The research memo was truncated.");
    const parsed = response.parsed_output;
    if (!parsed) throw new Error("Claude returned research that did not match the memo format.");
    return MemoDraftSchema.parse(parsed);
  }

  /** Keeps only citations backed by retrieved URLs, renumbers them and builds the memo. */
  #toMemo(query: { question: string; jurisdictions: string[]; topics: string[]; title?: string }, today: string, draft: MemoDraft, sources: RetrievedSource[], unsupported: string[]): ResearchMemo {
    const byId = new Map(draft.sources.filter((s) => s.id >= 1 && s.id <= sources.length).map((s) => [s.id, s]));
    const numbering = new Map<number, number>();
    const citations: Citation[] = [];
    const cite = (id: number): number | null => {
      const meta = byId.get(id);
      const src = sources[id - 1];
      if (!meta || !src) return null;
      if (!numbering.has(id)) {
        const n = citations.length + 1;
        numbering.set(id, n);
        citations.push({
          n,
          source_id: `web:${normalise(src.url)}`,
          citation: meta.citation.trim() || src.title,
          title: src.title,
          jurisdiction: meta.jurisdiction,
          source_type: meta.source_type,
          issuer: new URL(src.url).hostname.replace(/^www\./, ""),
          url: src.url,
          status_as_of: meta.status === "unknown" ? "in_force" : meta.status,
          effective_from: meta.effective_from && /^\d{4}-\d{2}-\d{2}$/.test(meta.effective_from) ? meta.effective_from : null,
          last_amended_on: null,
          last_verified_on: today,
        });
      }
      return numbering.get(id)!;
    };

    const sections: JurisdictionSection[] = [];
    for (const s of draft.sections) {
      const points = s.points
        .map((p) => ({ text: p.text.trim(), citations: [...new Set(p.source_ids.map(cite).filter((n): n is number => n !== null))] }))
        .filter((p) => p.text && p.citations.length);
      if (points.length) sections.push({ jurisdiction: s.jurisdiction, source_jurisdictions: [s.jurisdiction], summary: s.summary.trim(), points, positions: [] });
    }
    const covered = new Set(sections.map((s) => s.jurisdiction.toLowerCase()));
    const gaps = query.jurisdictions.filter((j) => !covered.has(j.toLowerCase()));
    const flags = draft.changing_law.map((c) => ({ kind: "pending_change" as const, severity: "warning" as const, jurisdiction: c.jurisdiction, source_id: null, citation_n: null, date: null, message: c.message }));
    const confidence = citations.length ? draft.confidence : "low";
    const reasons = [
      ...draft.confidence_reasons,
      ...(unsupported.length ? [`No official source list is configured for ${unsupported.join(", ")}.`] : []),
      ...(citations.length ? [] : ["No claim could be tied to an official source found in this search."]),
    ];
    const text = [`# ${query.title ?? "Research memo"}`, "", draft.short_answer, ...sections.flatMap((s) => ["", `## ${s.jurisdiction}`, s.summary, ...s.points.map((p) => `- ${p.text} ${p.citations.map((n) => `[${n}]`).join("")}`)]), "", "## Sources", ...citations.map((c) => `[${c.n}] ${c.citation}: ${c.url}`)].join("\n");
    return {
      title: query.title ?? "Research memo",
      question: query.question,
      as_of: today,
      jurisdictions: query.jurisdictions,
      topics: query.topics,
      short_answer: draft.short_answer.trim(),
      sections,
      citations,
      changing_law_flags: flags,
      gaps,
      internal_precedents: [],
      context_error: null,
      confidence,
      confidence_reasons: reasons,
      text,
      disclaimer: "AI-assisted research from official sources retrieved on the date shown. Not reviewed by a lawyer.",
    };
  }

  #emptyMemo(query: { question: string; jurisdictions: string[]; topics: string[]; title?: string }, today: string, gaps: string[], reason: string): ResearchMemo {
    return {
      title: query.title ?? "Research memo",
      question: query.question,
      as_of: today,
      jurisdictions: query.jurisdictions,
      topics: query.topics,
      short_answer: reason,
      sections: [],
      citations: [],
      changing_law_flags: [],
      gaps,
      internal_precedents: [],
      context_error: null,
      confidence: "low",
      confidence_reasons: [reason],
      text: reason,
      disclaimer: "No sources were found.",
    };
  }
}
