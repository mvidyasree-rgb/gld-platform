// Date logic: whether a source applies on the as-of date, and changing-law flags.

import type { ChangingLawFlag, IsoDate, LegalSource } from "./schemas.js";

export function daysBetween(from: IsoDate, to: IsoDate): number {
  const t = (d: IsoDate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((t(to) - t(from)) / 86_400_000);
}

export type StatusAsOf = "in_force" | "repealed" | "not_yet_in_force";

export function statusAsOf(source: LegalSource, asOf: IsoDate): StatusAsOf {
  if (source.repealed_on && source.repealed_on <= asOf) return "repealed";
  if (source.effective_from && source.effective_from > asOf) return "not_yet_in_force";
  return "in_force";
}

export interface FlagOptions {
  asOf: IsoDate;
  recentChangeDays: number;
  staleAfterDays: number;
  /** The jurisdiction the research was asked about (sources may be EU-level). */
  jurisdiction: string;
  citationN: number | null;
}

/** Every changing-law flag for one source. */
export function flagsForSource(source: LegalSource, o: FlagOptions): ChangingLawFlag[] {
  const flags: ChangingLawFlag[] = [];
  const base = { jurisdiction: o.jurisdiction, source_id: source.id, citation_n: o.citationN };
  const ref = o.citationN ? ` [${o.citationN}]` : "";
  const status = statusAsOf(source, o.asOf);

  if (status === "repealed") {
    flags.push({ ...base, kind: "repealed", severity: "warning", date: source.repealed_on!, message: `${source.citation} was repealed on ${source.repealed_on}; it was excluded from the analysis.` });
  } else if (status === "not_yet_in_force") {
    const days = daysBetween(o.asOf, source.effective_from!);
    flags.push({ ...base, kind: "not_yet_in_force", severity: "warning", date: source.effective_from!, message: `${source.citation} takes effect on ${source.effective_from} (in ${days} days); it was excluded from the analysis but will change the position.` });
  } else if (source.repealed_on) {
    flags.push({ ...base, kind: "pending_change", severity: "warning", date: source.repealed_on, message: `${source.citation}${ref} is due to be repealed on ${source.repealed_on}.` });
  }

  if (source.upcoming_change) {
    const change = source.upcoming_change;
    if (change.effective_date > o.asOf) {
      const days = daysBetween(o.asOf, change.effective_date);
      flags.push({ ...base, kind: "pending_change", severity: "warning", date: change.effective_date, message: `Change to ${source.citation}${ref} from ${change.effective_date} (in ${days} days): ${change.summary}` });
    } else if (source.last_verified_on < change.effective_date) {
      flags.push({ ...base, kind: "change_since_verification", severity: "warning", date: change.effective_date, message: `A change to ${source.citation}${ref} took effect on ${change.effective_date}, after the source was last verified (${source.last_verified_on}): ${change.summary} Re-verify before relying on it.` });
    }
  }

  if (status === "in_force" && source.last_amended_on && source.last_amended_on <= o.asOf) {
    const ago = daysBetween(source.last_amended_on, o.asOf);
    if (ago <= o.recentChangeDays) {
      flags.push({ ...base, kind: "recently_amended", severity: "info", date: source.last_amended_on, message: `${source.citation}${ref} was amended on ${source.last_amended_on} (${ago} days ago); older commentary may be out of date.` });
    }
  }

  const sinceVerified = daysBetween(source.last_verified_on, o.asOf);
  if (status === "in_force" && sinceVerified > o.staleAfterDays) {
    flags.push({ ...base, kind: "stale_source", severity: "warning", date: source.last_verified_on, message: `${source.citation}${ref} was last verified on ${source.last_verified_on} (${sinceVerified} days ago); check it is still current.` });
  }
  return flags;
}
