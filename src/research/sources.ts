// Source retrieval. Research reads authorities through the SourceProvider interface;
// InMemorySourceLibrary is the default implementation (seed it with your own vetted
// sources). A database or a legal-research API can implement the same interface.

import { parseOrThrow, ResearchValidationError } from "./errors.js";
import { normalizeJurisdiction } from "./jurisdictions.js";
import { LegalSourceSchema, PRIMARY_SOURCE_TYPES, type LegalSource, type LegalSourceInput } from "./schemas.js";

export interface SourceSearch {
  /** Normalised jurisdiction names to search (may include "European Union"). */
  jurisdictions: string[];
  /** Topic paths; a source matches if one of its topics equals, contains or is contained by a query topic. */
  topics: string[];
  /** Keywords; used for ranking, and for matching when no topics are given. */
  keywords: string[];
  limit?: number;
}

export interface SourceProvider {
  findSources(search: SourceSearch): Promise<LegalSource[]>;
}

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could do does did for from has have how i if in into is it its may me " +
    "might must my no not of on or our should so than that the their them then there these they this to too us was " +
    "we were what when where which who why will with would you your about any some also need needs want get make " +
    "law laws legal rule rules under between across compare comparison jurisdiction jurisdictions country countries"
  ).split(" "),
);

export function extractKeywords(text: string, max = 15): string[] {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(words)].slice(0, max);
}

/** True when topic paths are equal or one is an ancestor of the other ("employment" ~ "employment.termination"). */
export function topicsRelated(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
}

export function scoreSource(source: LegalSource, search: Pick<SourceSearch, "topics" | "keywords">): { topic: number; keyword: number } {
  const topic = search.topics.filter((q) => source.topics.some((t) => topicsRelated(t, q))).length;
  const words = new Set(
    [source.title, source.citation, source.summary, ...source.key_points, ...source.topics.map((t) => t.replace(/[._]/g, " "))]
      .join(" ")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [],
  );
  // A keyword matches a word it starts (so "notice" finds "notices"), never the middle of a word ("form" ≠ "information").
  const keyword = search.keywords.filter((k) => [...words].some((w) => w.startsWith(k))).length;
  return { topic, keyword };
}

/**
 * Filters to the given jurisdictions and to sources matching the topics (or, with no
 * topics, the keywords). Ranks by topic matches, keyword matches, primary before secondary
 * sources, then citation.
 */
export function rankSources(sources: Iterable<LegalSource>, search: SourceSearch): LegalSource[] {
  const wanted = new Set(search.jurisdictions.map(normalizeJurisdiction));
  const scored: Array<{ source: LegalSource; topic: number; keyword: number }> = [];
  for (const source of sources) {
    if (!wanted.has(normalizeJurisdiction(source.jurisdiction))) continue;
    const s = scoreSource(source, search);
    if (search.topics.length ? s.topic === 0 : s.keyword === 0) continue;
    scored.push({ source, ...s });
  }
  const primary = (s: LegalSource) => (PRIMARY_SOURCE_TYPES.includes(s.source_type) ? 1 : 0);
  scored.sort(
    (a, b) =>
      b.topic - a.topic ||
      b.keyword - a.keyword ||
      primary(b.source) - primary(a.source) ||
      a.source.citation.localeCompare(b.source.citation, undefined, { numeric: true }),
  );
  const ranked = scored.map((s) => s.source);
  return search.limit ? ranked.slice(0, search.limit) : ranked;
}

/** Validated, in-memory set of legal sources. */
export class InMemorySourceLibrary implements SourceProvider {
  readonly #sources = new Map<string, LegalSource>();

  constructor(sources: LegalSourceInput[] = []) {
    sources.forEach((s, i) => this.#add(s, `source ${i}`));
  }

  #add(input: LegalSourceInput, label: string): LegalSource {
    const source = parseOrThrow(LegalSourceSchema, input, label);
    if (this.#sources.has(source.id)) {
      throw new ResearchValidationError(label, [{ path: "id", message: `duplicate source id "${source.id}"` }]);
    }
    const normalised = { ...source, jurisdiction: normalizeJurisdiction(source.jurisdiction) };
    this.#sources.set(source.id, normalised);
    return normalised;
  }

  add(input: LegalSourceInput): LegalSource {
    return structuredClone(this.#add(input, "legal source"));
  }

  get(id: string): LegalSource | undefined {
    const s = this.#sources.get(id);
    return s && structuredClone(s);
  }

  all(): LegalSource[] {
    return [...this.#sources.values()].map((s) => structuredClone(s));
  }

  async findSources(search: SourceSearch): Promise<LegalSource[]> {
    return rankSources(this.#sources.values(), search).map((s) => structuredClone(s));
  }
}
