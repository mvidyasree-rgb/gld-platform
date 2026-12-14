import type { ResearchContextSource } from "./context.js";
import { parseOrThrow, ResearchValidationError } from "./errors.js";
import { normalizeJurisdiction } from "./jurisdictions.js";
import { buildComparison, buildMemo, gatherSources, type MemoSynthesizer } from "./research.js";
import {
  ComparisonQuerySchema,
  ResearchQuerySchema,
  type ComparisonQueryInput,
  type InternalPrecedent,
  type IsoDate,
  type JurisdictionComparison,
  type ResearchMemo,
  type ResearchQueryInput,
} from "./schemas.js";
import { extractKeywords, type SourceProvider } from "./sources.js";

export interface ResearchServiceOptions {
  sources: SourceProvider;
  /** Optional internal precedents, e.g. docVaultResearchContext(vault). */
  context?: ResearchContextSource;
  /** Writes the memo's short answer; defaults to a deterministic template. */
  synthesizer?: MemoSynthesizer;
  /** Clock for the default as-of date (UTC). */
  now?: () => Date;
}

/** Phase 4 research: jurisdiction/topic memos and multi-jurisdiction comparisons with citations and change flags. */
export class ResearchService {
  readonly #sources: SourceProvider;
  readonly #context: ResearchContextSource | undefined;
  readonly #synthesizer: MemoSynthesizer | undefined;
  readonly #now: () => Date;

  constructor(options: ResearchServiceOptions) {
    this.#sources = options.sources;
    this.#context = options.context;
    this.#synthesizer = options.synthesizer;
    this.#now = options.now ?? (() => new Date());
  }

  today(): IsoDate {
    return this.#now().toISOString().slice(0, 10);
  }

  async memo(input: ResearchQueryInput): Promise<ResearchMemo> {
    const q = parseOrThrow(ResearchQuerySchema, input, "research query");
    const asOf = q.as_of ?? this.today();
    const keywords = extractKeywords(q.question);
    const gathered = await gatherSources(this.#sources, q, keywords, asOf);

    let internal_precedents: InternalPrecedent[] = [];
    let context_error: string | null = null;
    if (this.#context) {
      try {
        internal_precedents = await this.#context.getPrecedents({
          jurisdictions: gathered.map((g) => g.jurisdiction),
          topics: q.topics,
          keywords,
          entity: q.entity,
        });
      } catch (error) {
        // Precedents are optional: note the failure and continue.
        context_error = error instanceof Error ? error.message : String(error);
      }
    }
    return buildMemo(q, gathered, asOf, {
      internal_precedents,
      context_error,
      ...(this.#synthesizer ? { synthesizer: this.#synthesizer } : {}),
    });
  }

  async compare(input: ComparisonQueryInput): Promise<JurisdictionComparison> {
    const q = parseOrThrow(ComparisonQuerySchema, input, "comparison query");
    // Aliases collapse ("UK" and "GB" are one jurisdiction), so check distinctness after normalising.
    if (new Set(q.jurisdictions.map(normalizeJurisdiction)).size < 2) {
      throw new ResearchValidationError("comparison query", [
        { path: "jurisdictions", message: "compare at least two different jurisdictions" },
      ]);
    }
    const asOf = q.as_of ?? this.today();
    const gathered = await gatherSources(this.#sources, q, extractKeywords(q.question), asOf);
    return buildComparison(q, gathered, asOf);
  }
}
