// Pure filtering, keyword search and deadline functions over vault records.
// No storage concerns: any store can reuse these.

import type { DeadlineQuery, IsoDate, UpcomingDeadline, VaultQuery, VaultRecord } from "./schemas.js";

const norm = (s: string) => s.trim().toLowerCase();
const asList = <T>(v: T | T[] | undefined): T[] | undefined => (v === undefined ? undefined : Array.isArray(v) ? v : [v]);

/** Lowercase word tokens of length >= 2. Keeps letters/digits across scripts. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).filter((t) => t.length >= 2);
}

/** All text a keyword search looks at. */
export function searchableText(record: VaultRecord): string {
  const parts = [
    record.title,
    record.entity,
    record.country,
    record.counterparty ?? "",
    record.summary,
    ...record.key_terms,
    ...record.tags,
    ...record.deadlines.map((d) => d.label),
  ];
  if (record.kind === "document") parts.push(record.doc_type, record.content ?? "");
  else parts.push(record.source_type, record.question ?? "", record.advice);
  return parts.join(" \n ").toLowerCase();
}

/** Number of distinct query words found in the record (0 when none). */
export function keywordScore(record: VaultRecord, words: string[]): number {
  const unique = [...new Set(words)];
  if (unique.length === 0) return 0;
  const text = searchableText(record);
  const tokens = new Set(tokenize(text));
  // Whole-token match, or substring for longer words (so "renew" finds "renewal").
  return unique.filter((w) => tokens.has(w) || (w.length >= 4 && text.includes(w))).length;
}

export function matchesFilters(record: VaultRecord, q: VaultQuery): boolean {
  if (q.kind && record.kind !== q.kind) return false;
  if (q.entity && norm(record.entity) !== norm(q.entity)) return false;
  if (q.country && norm(record.country) !== norm(q.country)) return false;
  if (q.counterparty && norm(record.counterparty ?? "") !== norm(q.counterparty)) return false;

  const docTypes = asList(q.doc_type);
  if (docTypes && (record.kind !== "document" || !docTypes.includes(record.doc_type))) return false;
  const sourceTypes = asList(q.source_type);
  if (sourceTypes && (record.kind !== "advice" || !sourceTypes.includes(record.source_type))) return false;

  if (q.tags?.length) {
    const have = new Set(record.tags.map(norm));
    if (!q.tags.every((t) => have.has(norm(t)))) return false;
  }
  return true;
}

export interface ScoredRecord {
  record: VaultRecord;
  /** Keyword matches; 0 when the query had no text. */
  score: number;
}

/**
 * Applies filters, then keyword search. With `text`, every word must match (AND).
 * With `any_text`, at least one must match (OR). Results with text are ranked by
 * score, then most recently updated; otherwise most recently updated first.
 */
export function runQuery(records: Iterable<VaultRecord>, q: VaultQuery): ScoredRecord[] {
  const allWords = q.text ? [...new Set(tokenize(q.text))] : [];
  const anyWords = q.any_text ? [...new Set(tokenize(q.any_text))] : [];
  const hasText = allWords.length > 0 || anyWords.length > 0;

  const results: ScoredRecord[] = [];
  for (const record of records) {
    if (!matchesFilters(record, q)) continue;
    let score = 0;
    if (allWords.length) {
      const s = keywordScore(record, allWords);
      if (s < allWords.length) continue;
      score += s;
    }
    if (anyWords.length) {
      const s = keywordScore(record, anyWords);
      if (s === 0) continue;
      score += s;
    }
    results.push({ record, score });
  }

  results.sort(
    (a, b) =>
      (hasText ? b.score - a.score : 0) ||
      b.record.updated_at.localeCompare(a.record.updated_at) ||
      a.record.id.localeCompare(b.record.id),
  );
  return q.limit ? results.slice(0, q.limit) : results;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD), negative if `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const ms = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10)) -
    Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  return Math.round(ms / 86_400_000);
}

/** Deadlines (and optionally expiry dates) in the window, soonest first. `q.from` must be set. */
export function findDeadlines(records: Iterable<VaultRecord>, q: DeadlineQuery & { from: IsoDate }): UpcomingDeadline[] {
  const filter: VaultQuery = { kind: q.kind, entity: q.entity, country: q.country, counterparty: q.counterparty };
  const out: UpcomingDeadline[] = [];

  for (const record of records) {
    if (!matchesFilters(record, filter)) continue;
    const events: Array<Pick<UpcomingDeadline, "label" | "type" | "date" | "source">> = record.deadlines.map((d) => ({
      label: d.label,
      type: d.type ?? null,
      date: d.date,
      source: "deadline",
    }));
    if (q.include_expiry && record.expiry_date) {
      events.push({ label: "Expiry", type: "expiry", date: record.expiry_date, source: "expiry" });
    }
    for (const e of events) {
      const days = daysBetween(q.from, e.date);
      if (days > q.within_days || (days < 0 && !q.include_overdue)) continue;
      out.push({
        record_id: record.id,
        record_kind: record.kind,
        title: record.title,
        entity: record.entity,
        country: record.country,
        counterparty: record.counterparty ?? null,
        label: e.label,
        type: e.type,
        date: e.date,
        days_until: days,
        source: e.source,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
