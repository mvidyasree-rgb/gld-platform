// Attorney matching: eligibility filter, then a 0-100 score from availability,
// rating and SLA history. Pure functions over a list of attorneys.

import { parseOrThrow } from "./errors.js";
import { MatchRequestSchema, type Attorney, type AttorneyMatch, type MatchRequest, type MatchRequestInput, type ServiceLevel } from "./schemas.js";

/** Points available per factor. Rush work weights capacity and SLA record over rating. */
export const SCORE_WEIGHTS: Record<ServiceLevel, { availability: number; rating: number; sla: number }> = {
  standard: { availability: 40, rating: 30, sla: 30 },
  rush: { availability: 45, rating: 20, sla: 35 },
};

/** Ratings are pulled toward this prior when there are few of them. */
const RATING_PRIOR = 3.5;
const RATING_PRIOR_WEIGHT = 5;
/** Fewer completed tickets than this counts as "no SLA history yet". */
const MIN_SLA_HISTORY = 3;
/** A first response slower than this scores zero for responsiveness. */
const RESPONSE_HOURS_CEILING = 48;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Why an attorney can't take the matter, or null if they can. */
export function ineligibilityReason(a: Attorney, req: MatchRequest): string | null {
  if (!a.active) return "inactive";
  if (req.exclude_attorney_ids.includes(a.id)) return "excluded";
  if (!a.countries.includes(req.country)) return `not licensed for ${req.country}`;
  if (!a.legal_areas.includes(req.legal_area)) return `does not cover ${req.legal_area}`;
  if (req.language && !a.languages.some((l) => l.toLowerCase() === req.language!.toLowerCase())) return `does not work in ${req.language}`;
  if (a.availability.status === "unavailable") return "unavailable";
  if (a.availability.open_tickets >= a.availability.max_open_tickets) return "at capacity";
  return null;
}

export function scoreAttorney(a: Attorney, serviceLevel: ServiceLevel): Pick<AttorneyMatch, "score" | "breakdown" | "reasons"> {
  const w = SCORE_WEIGHTS[serviceLevel];
  const reasons: string[] = [];

  const { open_tickets, max_open_tickets, status } = a.availability;
  const free = 1 - open_tickets / max_open_tickets;
  const availability = free * w.availability * (status === "limited" ? 0.5 : 1);
  reasons.push(`${open_tickets} of ${max_open_tickets} ticket slots in use${status === "limited" ? " (limited availability)" : ""}`);

  const adjusted = a.rating === undefined ? RATING_PRIOR : (a.rating * a.rating_count + RATING_PRIOR * RATING_PRIOR_WEIGHT) / (a.rating_count + RATING_PRIOR_WEIGHT);
  const rating = ((adjusted - 1) / 4) * w.rating;
  reasons.push(a.rating === undefined ? "No ratings yet" : `Rated ${a.rating.toFixed(1)} from ${a.rating_count} review${a.rating_count === 1 ? "" : "s"}`);

  // Records stored before defaults were applied may lack a history: treat them as new.
  const h = a.sla_history ?? { tickets_completed: 0, on_time_rate: 0, avg_first_response_hours: 0 };
  let slaShare: number;
  if (h.tickets_completed < MIN_SLA_HISTORY) {
    slaShare = 0.5;
    reasons.push("Limited SLA history");
  } else {
    const responsiveness = Math.max(0, 1 - h.avg_first_response_hours / RESPONSE_HOURS_CEILING);
    slaShare = h.on_time_rate * 0.7 + responsiveness * 0.3;
    reasons.push(`${Math.round(h.on_time_rate * 100)}% on time over ${h.tickets_completed} tickets; first response ${h.avg_first_response_hours}h on average`);
  }
  const sla = slaShare * w.sla;

  const breakdown = { availability: round1(availability), rating: round1(rating), sla: round1(sla) };
  return { score: round1(breakdown.availability + breakdown.rating + breakdown.sla), breakdown, reasons };
}

/** Eligible attorneys for the request, best first (ties broken by id). */
export function matchAttorneys(attorneys: Iterable<Attorney>, request: MatchRequestInput): AttorneyMatch[] {
  const req = parseOrThrow(MatchRequestSchema, request, "match request");
  const matches: AttorneyMatch[] = [];
  for (const attorney of attorneys) {
    if (ineligibilityReason(attorney, req)) continue;
    const scored = scoreAttorney(attorney, req.service_level);
    matches.push({
      attorney,
      ...scored,
      reasons: [`Covers ${req.legal_area.replace(/_/g, " ")} in ${req.country}`, ...scored.reasons],
    });
  }
  matches.sort((a, b) => b.score - a.score || a.attorney.id.localeCompare(b.attorney.id));
  return matches.slice(0, req.limit);
}

export interface AutoAssignResult {
  match: AttorneyMatch | null;
  reason: string;
}

/** The top match if it scores at least `minScore`; otherwise null with the reason. */
export function autoAssign(attorneys: Iterable<Attorney>, request: MatchRequestInput, minScore = 40): AutoAssignResult {
  const [best] = matchAttorneys(attorneys, { ...request, limit: 1 });
  if (!best) return { match: null, reason: "No eligible attorney is available for this country and legal area." };
  if (best.score < minScore) {
    return { match: null, reason: `Best match ${best.attorney.name} scored ${best.score}, below the auto-assign minimum of ${minScore}; assign manually.` };
  }
  return { match: best, reason: `Assigned to ${best.attorney.name} (score ${best.score}).` };
}
