// Fixed-fee quotes from a fee schedule. Amounts are integer minor units (cents).

import { EscalationError, parseOrThrow } from "./errors.js";
import {
  FeeScheduleSchema,
  normalizeCountry,
  QuoteRequestSchema,
  type FeeEntry,
  type FeeSchedule,
  type FeeScheduleInput,
  type Quote,
  type QuoteLineItem,
  type QuoteRequestInput,
} from "./schemas.js";

export function parseFeeSchedule(input: FeeScheduleInput): FeeSchedule {
  return parseOrThrow(FeeScheduleSchema, input, "fee schedule");
}

/**
 * Most specific fee entry for the request: exact country and legal area, then exact
 * country, then the default ("*") with legal area, then the default.
 */
export function findFeeEntry(schedule: FeeSchedule, matterType: string, country: string, legalArea: string): FeeEntry | undefined {
  const candidates = schedule.entries.filter((e) => e.matter_type === matterType && (!e.legal_area || e.legal_area === legalArea));
  const rank = (e: FeeEntry) => (e.country === country ? 2 : e.country === "*" ? 0 : -1) + (e.legal_area ? 1 : 0);
  return candidates
    .filter((e) => rank(e) >= 0)
    .sort((a, b) => rank(b) - rank(a))[0];
}

export function taxRateFor(schedule: FeeSchedule, country: string): number {
  const entry = Object.entries(schedule.tax_rates).find(([c]) => normalizeCountry(c) === country);
  return entry ? entry[1] : 0;
}

/** Rounds half up to whole minor units. */
const percentOf = (amount: number, percent: number) => Math.round((amount * percent) / 100);

export function formatMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
}

export function calculateQuote(
  schedule: FeeSchedule,
  request: QuoteRequestInput,
  options: { id: string; now: Date },
): Quote {
  const req = parseOrThrow(QuoteRequestSchema, request, "quote request");
  const entry = findFeeEntry(schedule, req.matter_type, req.country, req.legal_area);
  if (!entry) {
    throw new EscalationError("no_fee", `No fixed fee for ${req.matter_type} in ${req.country}; this matter needs a custom quote.`);
  }

  const line_items: QuoteLineItem[] = [{ label: `${req.matter_type.replace(/_/g, " ")} (fixed fee)`, amount_minor: entry.base_fee_minor }];

  if (entry.included_pages !== undefined && req.page_count !== undefined && req.page_count > entry.included_pages) {
    const extra = req.page_count - entry.included_pages;
    line_items.push({ label: `${extra} page${extra === 1 ? "" : "s"} over the ${entry.included_pages} included`, amount_minor: extra * entry.per_extra_page_minor! });
  }

  let sla_hours = entry.sla_hours;
  if (req.service_level === "rush") {
    if (!entry.rush) throw new EscalationError("no_fee", `Rush service isn't offered for ${req.matter_type} in ${req.country}.`);
    const base = line_items.reduce((s, l) => s + l.amount_minor, 0);
    line_items.push({ label: `Rush service (+${entry.rush.surcharge_percent}%)`, amount_minor: percentOf(base, entry.rush.surcharge_percent) });
    sla_hours = entry.rush.sla_hours;
  }

  const subtotal_minor = line_items.reduce((s, l) => s + l.amount_minor, 0);
  const tax_rate_percent = taxRateFor(schedule, req.country);
  const tax_minor = percentOf(subtotal_minor, tax_rate_percent);
  const valid_until = new Date(options.now.getTime() + schedule.quote_valid_days * 86_400_000);

  return {
    id: options.id,
    matter_type: req.matter_type,
    country: req.country,
    legal_area: req.legal_area,
    service_level: req.service_level,
    currency: entry.currency,
    line_items,
    subtotal_minor,
    tax_rate_percent,
    tax_minor,
    total_minor: subtotal_minor + tax_minor,
    sla_hours,
    includes: entry.includes,
    created_at: options.now.toISOString(),
    valid_until: valid_until.toISOString(),
  };
}
