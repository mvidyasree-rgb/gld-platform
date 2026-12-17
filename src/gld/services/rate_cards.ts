// RateCardService v1: admin-managed fixed fees and quotations.
//
// A rate card line prices one (country, legal area, matter type, complexity). Quotes are
// calculated by the `attorney_escalation` quoting engine from a one-line fee schedule built
// from the matching card, and stored in the shared ticket store, so the ticket that payment
// later creates carries exactly the quoted price, tax and SLA.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { EscalationService, parseFeeSchedule, type TicketStore } from "../../attorney_escalation/index.js";
import { AuditService, GldError, assertOrgAccess, parse, requireRole, type Ctx, type ServiceContract } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import { GLD_LEGAL_AREAS, type Complexity, type GldLegalArea, type GldQuote, type RateCard, type TriageOutput } from "../model.js";
import { ESCALATION_AREA, type VerifiedAttorneyDirectory } from "./attorneys.js";

export const RATE_CARD_VERSION = "rate_card@1.0.0";
const MATTER_TYPES = ["question_review", "document_review", "contract_review", "drafting", "notice_response", "consultation"] as const;

export const RateCardInputSchema = z
  .object({
    country: z.string().trim().min(1).max(100),
    legal_area: z.union([z.literal("*"), z.enum(GLD_LEGAL_AREAS)]),
    matter_type: z.enum(MATTER_TYPES),
    complexity: z.enum(["standard", "complex"]).default("standard"),
    fee_minor: z.number().int().positive().max(100_000_000),
    currency: z.string().trim().length(3).transform((s) => s.toUpperCase()),
    sla_hours: z.number().int().min(4).max(24 * 30),
    scope: z.string().trim().min(10).max(1_000),
    tax_percent: z.number().min(0).max(50).default(0),
    active: z.boolean().default(true),
  })
  .strict();
export type RateCardInput = z.input<typeof RateCardInputSchema>;

export const QuoteInputSchema = z.object({ matter_id: z.string().min(1), attorney_id: z.string().min(1) }).strict();

export const RATE_CARD_CONTRACT: ServiceContract = {
  name: "RateCardService",
  version: RATE_CARD_VERSION,
  description: "Admin-managed fixed fees by country, legal area, matter type and complexity; issues quotations with scope, SLA and tax.",
  operations: { upsert: { input: RateCardInputSchema as never, output: "RateCard" }, quote: { input: QuoteInputSchema as never, output: "GldQuote" } },
};

export function complexityOf(t: TriageOutput): Complexity {
  return t.risk_level === "critical" || t.risk_level === "high" || t.secondary_areas.length > 0 || t.matter_type === "notice_response" ? "complex" : "standard";
}

export class RateCardService {
  readonly contract = RATE_CARD_CONTRACT;
  readonly cards: Repo<RateCard>;
  readonly quotes: Repo<GldQuote>;
  constructor(
    db: GldDatabase,
    private readonly tickets: TicketStore,
    private readonly directory: VerifiedAttorneyDirectory,
    private readonly audit: AuditService,
    private readonly now: () => Date,
  ) {
    this.cards = db.table<RateCard>("rate_cards", (c) => ({ status: c.active ? "active" : "inactive", ref: `${c.country}|${c.legal_area}|${c.matter_type}|${c.complexity}` }));
    this.quotes = db.table<GldQuote>("quotes", (q) => ({ org_id: q.org_id, ref: q.matter_id, status: q.status, owner_id: q.attorney_id }));
  }

  list(): RateCard[] {
    return this.cards.list();
  }

  upsert(ctx: Ctx, input: RateCardInput, id?: string): RateCard {
    const u = ctx.system ? null : requireRole(ctx, "admin");
    const d = parse(RateCardInputSchema, input, "rate card");
    const existing = id ? this.cards.get(id) : this.cards.list({ ref: `${d.country}|${d.legal_area}|${d.matter_type}|${d.complexity}` })[0];
    if (id && !existing) throw new GldError("not_found", "Rate card not found.");
    const card: RateCard = { ...d, id: existing?.id ?? randomUUID(), updated_by: u?.name ?? "GLD platform", updated_at: this.now().toISOString() };
    this.cards.put(card);
    this.audit.record(ctx, existing ? "rate_card.updated" : "rate_card.created", { type: "rate_card", id: card.id, label: `${card.country} · ${card.legal_area} · ${card.matter_type} · ${card.complexity}` }, `${(card.fee_minor / 100).toFixed(2)} ${card.currency}, ${card.sla_hours}h SLA.`, null);
    return card;
  }

  /** Most specific active card: exact country beats "*", exact area beats "*", then complexity falls back to standard. */
  find(country: string, area: GldLegalArea, matterType: string, complexity: Complexity): RateCard | undefined {
    const rank = (c: RateCard) => (c.country === country ? 4 : c.country === "*" ? 0 : -100) + (c.legal_area === area ? 2 : c.legal_area === "*" ? 0 : -100) + (c.complexity === complexity ? 1 : 0);
    return this.cards
      .list()
      .filter((c) => c.active && c.matter_type === matterType && (c.complexity === complexity || c.complexity === "standard"))
      .filter((c) => rank(c) >= 0)
      .sort((a, b) => rank(b) - rank(a))[0];
  }

  /**
   * The matter type a quote is priced as. Most types fall back to a consultation card when they
   * have no card of their own, but a reply to a legal notice never does: pricing it as a generic
   * consultation would show the wrong scope and fee (for example, Singapore has no notice-response
   * card). Without its own card it needs a custom quote instead.
   */
  #pricedAs(t: TriageOutput, complexity: Complexity): TriageOutput["matter_type"] | null {
    if (this.find(t.country!, t.legal_area, t.matter_type, complexity)) return t.matter_type;
    return t.matter_type === "notice_response" ? null : "consultation";
  }

  /** The fee shown with the AI answer, before any commitment. */
  indicative(t: TriageOutput): { total_minor: number; currency: string; sla_hours: number } | null {
    if (!t.country) return null;
    const as = this.#pricedAs(t, complexityOf(t));
    const c = as ? this.find(t.country, t.legal_area, as, complexityOf(t)) : undefined;
    return c ? { total_minor: c.fee_minor + Math.round((c.fee_minor * c.tax_percent) / 100), currency: c.currency, sla_hours: c.sla_hours } : null;
  }

  async quote(ctx: Ctx, matter: { id: string; org_id: string; triage: TriageOutput | null }, attorneyId: string): Promise<GldQuote> {
    assertOrgAccess(ctx, matter.org_id);
    const t = matter.triage;
    if (!t?.country) throw new GldError("validation", "The matter needs a jurisdiction before it can be quoted.");
    if (!(await this.directory.get(attorneyId))) throw new GldError("validation", "That attorney is not available for this matter.");
    const complexity = complexityOf(t);
    const pricedAs = this.#pricedAs(t, complexity);
    const card = pricedAs ? this.find(t.country, t.legal_area, pricedAs, complexity) : undefined;
    // No price is configured for this service (stakeholder decision): it is provided free for now,
    // with no payment request. Adding a rate card later prices it with no code change.
    if (!card) return this.#freeQuote(ctx, matter, attorneyId, t, complexity);
    const matterType = pricedAs!;

    // One-line schedule from the card, quoted by the escalation module into the shared store.
    const fees = parseFeeSchedule({
      entries: [{ matter_type: matterType, country: "*", currency: card.currency, base_fee_minor: card.fee_minor, sla_hours: card.sla_hours, includes: card.scope }],
      tax_rates: card.tax_percent ? { [t.country]: card.tax_percent } : {},
      quote_valid_days: 7,
    });
    const engine = new EscalationService({ attorneys: this.directory, fees, tickets: this.tickets, now: this.now });
    const q = await engine.quote({ matter_type: matterType, country: t.country, legal_area: ESCALATION_AREA[t.legal_area] });
    const quote: GldQuote = {
      id: q.id,
      org_id: matter.org_id,
      matter_id: matter.id,
      attorney_id: attorneyId,
      rate_card_id: card.id,
      escalation_quote: q,
      complexity,
      scope: card.scope,
      sla_hours: q.sla_hours,
      total_minor: q.total_minor,
      currency: q.currency,
      valid_until: q.valid_until,
      status: "offered",
      created_at: this.now().toISOString(),
    };
    this.quotes.put(quote);
    this.audit.record(ctx, "quote.issued", { type: "matter", id: matter.id }, `Fixed fee ${(q.total_minor / 100).toFixed(2)} ${q.currency} incl. tax, ${q.sla_hours}h SLA (${complexity}).`, matter.org_id);
    return quote;
  }

  async #freeQuote(ctx: Ctx, matter: { id: string; org_id: string }, attorneyId: string, t: TriageOutput, complexity: Complexity): Promise<GldQuote> {
    const scope = FREE_SCOPE[t.matter_type];
    const fees = parseFeeSchedule({
      // GLD's standard response time for a consultation; no amount is charged.
      entries: [{ matter_type: t.matter_type, country: "*", currency: FREE_CURRENCY, base_fee_minor: 0, sla_hours: 72, includes: scope }],
      quote_valid_days: 7,
    });
    const engine = new EscalationService({ attorneys: this.directory, fees, tickets: this.tickets, now: this.now });
    const q = await engine.quote({ matter_type: t.matter_type, country: t.country!, legal_area: ESCALATION_AREA[t.legal_area] });
    const quote: GldQuote = {
      id: q.id,
      org_id: matter.org_id,
      matter_id: matter.id,
      attorney_id: attorneyId,
      rate_card_id: null,
      free: true,
      escalation_quote: q,
      complexity,
      scope,
      sla_hours: q.sla_hours,
      total_minor: 0,
      currency: q.currency,
      valid_until: q.valid_until,
      status: "offered",
      created_at: this.now().toISOString(),
    };
    this.quotes.put(quote);
    this.audit.record(ctx, "quote.issued", { type: "matter", id: matter.id }, `No price is set for ${t.matter_type.replace(/_/g, " ")} in ${t.country}: offered free for now (${q.sla_hours}h SLA).`, matter.org_id);
    return quote;
  }
}

/** Currency label for a free quote (nothing is charged; the amount is always 0). */
const FREE_CURRENCY = "USD";
const FREE_SCOPE: Record<TriageOutput["matter_type"], string> = {
  question_review: "Written answer to your question with the applicable law and practical next steps. No price is set for this service yet, so it is free for now.",
  document_review: "Review of your document with the key issues and practical next steps. No price is set for this service yet, so it is free for now.",
  contract_review: "Review of your contract with the key issues and suggested changes. No price is set for this service yet, so it is free for now.",
  drafting: "Review of the prepared draft and the changes it needs. No price is set for this service yet, so it is free for now.",
  notice_response: "Advice on the legal notice you received and how to reply. No price is set for this service yet, so it is free for now.",
  consultation: "Written answer with the applicable law and practical next steps. No price is set for this service yet, so it is free for now.",
};
