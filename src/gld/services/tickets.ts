// TicketService v1: the GLD ticket, the record of a paid attorney engagement.
//
// A ticket is created from an accepted quote in "payment_pending". Only when the payment
// adapter confirms payment is the `attorney_escalation` ticket created and assigned:
// that starts the SLA clock, gives the attorney access and shares the matter's documents.
// All communication (messages, information requests, files, the final opinion) happens on
// the escalation ticket. On resolution the opinion is saved to the customer's legal record
// (doc_vault, through the module's post-resolution hook) and as an opinion document.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Actor, EscalationService, SlaStatus, Ticket } from "../../attorney_escalation/index.js";
import { AuditService, GldError, assertOrgAccess, parse, requireRole, requireUser, systemCtx, type Ctx, type ServiceContract } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import type { AuthService } from "../auth.js";
import type { AttorneyProfile, Dispute, GldQuote, GldTicket, GldTicketStatus, Matter, Organisation, Payment } from "../model.js";
import type { NotificationService } from "./notifications.js";
import type { PaymentService } from "./payments.js";
import type { RateCardService } from "./rate_cards.js";
import type { DocumentVaultService, PublicDocument } from "./vault.js";
import type { AttorneyMatchingService } from "./attorneys.js";

export const TICKET_VERSION = "tickets@1.0.0";
/** After a ticket is closed, its attorney keeps access to it and the matter's documents for this long. */
export const ATTORNEY_ACCESS_DAYS_AFTER_CLOSE = 7;
/** A resolved ticket that the customer neither closes nor disputes closes itself after this many days. */
export const AUTO_CLOSE_DAYS_AFTER_RESOLVED = 14;
const SYSTEM: Actor = { role: "system", id: "gld-platform" };

export const MessageSchema = z.object({ body: z.string().trim().min(1).max(20_000) }).strict();
export const RequestInfoSchema = z.object({ body: z.string().trim().min(5).max(20_000) }).strict();
export const OpinionSchema = z
  .object({
    summary: z.string().trim().min(5).max(1_000),
    advice: z.string().trim().min(20).max(50_000),
    caveats: z.array(z.string().trim().min(1).max(1_000)).max(20).default([]),
    follow_up_recommended: z.boolean().default(false),
  })
  .strict();
/** The assigned attorney's confidentiality and conflict-of-interest confirmation. */
export const AcknowledgeSchema = z.object({ confidentiality: z.literal(true), conflict: z.boolean(), note: z.string().trim().max(2_000).optional() }).strict();
export const DisputeSchema = z.object({ reason: z.string().trim().min(10).max(5_000) }).strict();

export const TICKET_CONTRACT: ServiceContract = {
  name: "TicketService",
  version: TICKET_VERSION,
  description: "GLD tickets: payment-gated activation, SLA, in-ticket communication, information requests, final opinion, closure, disputes and audit.",
  operations: {
    message: { input: MessageSchema as never, output: "TicketView" },
    request_info: { input: RequestInfoSchema as never, output: "TicketView" },
    resolve: { input: OpinionSchema as never, output: "TicketView" },
    dispute: { input: DisputeSchema as never, output: "Dispute" },
  },
};

export interface TicketView {
  ticket: GldTicket;
  status: GldTicketStatus;
  matter: { id: string; number: string; title: string; country: string | null; legal_area: string | null; risk: string | null; urgency: string | null };
  ai: {
    summary: string | null;
    findings: string[];
    laws: { n: number; citation: string; title: string }[];
    research_label: string | null;
    facts: string[];
    /** The contract review the customer saw, with every finding (older answers: the first 6, without guidance). */
    contract: { recommendation: string; overall: string; summary: string; findings: { title: string; clause: string | null; severity: string; issue: string; guidance: string | null; source: string | null }[] } | null;
  } | null;
  customer: { name: string; organisation: string };
  attorney: Pick<AttorneyProfile, "id" | "name" | "headline" | "sample" | "countries"> | null;
  quote: GldQuote | null;
  payments: Payment[];
  sla: (SlaStatus & { hours: number }) | null;
  messages: { id: string; author_role: string; author_name: string; body: string; at: string; kind: "message" | "info_request" | "system" }[];
  files: { id: string; name: string; document_id: string | null; uploaded_by: string; at: string }[];
  documents: PublicDocument[];
  opinion: Ticket["opinion"];
  history: { from: string | null; to: string; at: string; by: string; note: string | null }[];
  disputes: Dispute[];
  /**
   * For the assigned attorney: the confidentiality and conflict-of-interest confirmation. Until it is
   * given, the view leaves out the AI brief, messages, files, documents and opinion. Null for others.
   */
  acknowledgement: { required: boolean; at: string | null; parties: string[] } | null;
  /** For admins: why the assigned attorney can't work on the ticket, so it needs reassigning. */
  needs_reassignment: string | null;
}

export class TicketService {
  readonly contract = TICKET_CONTRACT;
  readonly tickets: Repo<GldTicket>;
  readonly disputes: Repo<Dispute>;
  constructor(
    db: GldDatabase,
    private readonly deps: {
      escalation: EscalationService;
      payments: PaymentService;
      rates: RateCardService;
      vault: DocumentVaultService;
      matching: AttorneyMatchingService;
      notifications: NotificationService;
      audit: AuditService;
      auth: AuthService;
      matters: Repo<Matter>;
      orgs: Repo<Organisation>;
      onMatterChange: (m: Matter) => void;
      now: () => Date;
    },
  ) {
    this.tickets = db.table<GldTicket>("tickets", (t) => ({ org_id: t.org_id, ref: t.matter_id, status: t.status, owner_id: t.attorney_id }));
    this.disputes = db.table<Dispute>("disputes", (d) => ({ org_id: d.org_id, ref: d.ticket_id, status: d.status }));
  }

  // ------------------------------------------------------------------ access
  #get(ctx: Ctx, id: string): GldTicket {
    const t = this.tickets.get(id);
    if (!t) throw new GldError("not_found", "Ticket not found.");
    const u = requireUser(ctx);
    if (u.role === "admin") return t;
    if (u.role === "customer" && u.org_id === t.org_id) return t;
    // Attorneys see a ticket only once it is paid and assigned to them, while their profile is
    // verified and they have not declared a conflict, and for 7 days after it closes.
    if (u.role === "attorney" && u.attorney_id === t.attorney_id && t.esc_ticket_id) {
      if (!this.#attorneyActive(t.attorney_id)) throw new GldError("forbidden", "Your GLD profile is not active, so you can no longer open this ticket. GLD will reassign it to another attorney.");
      if (this.#declaredConflict(t)) throw new GldError("forbidden", "You declared a conflict of interest on this ticket, so you can no longer open it. GLD will reassign it to another attorney.");
      if (this.attorneyAccessOpen(t)) return t;
    }
    throw new GldError("not_found", "Ticket not found.");
  }

  /** Whether the attorney's profile is verified: a suspended (rejected) attorney loses access to every ticket. */
  #attorneyActive(attorneyId: string): boolean {
    return this.deps.matching.profiles.get(attorneyId)?.verification.status === "verified";
  }
  #declaredConflict(t: GldTicket): boolean {
    return !!t.conflicts?.some((c) => c.attorney_id === t.attorney_id);
  }
  /** Whether the assigned attorney has confirmed confidentiality and no conflict of interest. */
  #acknowledged(t: GldTicket): boolean {
    return t.attorney_ack?.attorney_id === t.attorney_id;
  }
  /** The parties the attorney checks for a conflict: the client and the parties named in the matter. */
  #parties(t: GldTicket): string[] {
    const org = this.deps.orgs.get(t.org_id)?.name;
    const named = (this.deps.matters.get(t.matter_id)?.triage?.parties ?? []).map((p) => `${p.name} (${p.role.toLowerCase()})`);
    return [...new Set([...(org ? [`${org} (the client)`] : []), ...named])];
  }

  #attorneyActor(ctx: Ctx, t: GldTicket): Actor {
    const u = requireRole(ctx, "attorney");
    if (u.attorney_id !== t.attorney_id) throw new GldError("forbidden", "This ticket is assigned to another attorney.");
    if (!this.#acknowledged(t)) throw new GldError("conflict", "Confirm confidentiality and that you have no conflict of interest before working on this ticket.");
    return { role: "attorney", id: t.attorney_id };
  }

  #save(t: GldTicket, status?: GldTicketStatus): GldTicket {
    if (status) t.status = status;
    t.updated_at = this.deps.now().toISOString();
    this.tickets.put(t);
    return t;
  }

  async #sync(t: GldTicket): Promise<GldTicket> {
    if (!t.esc_ticket_id || t.status === "closed") return t;
    const esc = await this.deps.escalation.get(t.esc_ticket_id);
    if (esc && esc.status !== t.status) this.#save(t, esc.status);
    return t;
  }

  async #notifyCustomer(t: GldTicket, kind: string, title: string, body: string) {
    await this.deps.notifications.notify({ user_id: t.customer_user_id, org_id: t.org_id, kind, title, body, link: `#/tickets/${t.id}` });
  }
  async #notifyAttorney(t: GldTicket, kind: string, title: string, body: string) {
    const u = this.deps.auth.userForAttorney(t.attorney_id);
    if (u) await this.deps.notifications.notify({ user_id: u.id, org_id: null, kind, title, body, link: `#/tickets/${t.id}` });
  }

  // ------------------------------------------------------------------ lifecycle
  /** Accepts in progress, by quote: a double-click or retry joins the first request. */
  readonly #opening = new Map<string, Promise<{ ticket: GldTicket; payment: Payment | null }>>();

  /**
   * Customer accepts a quote: creates the ticket in payment_pending with a payment to confirm.
   * Accepting the same quote again returns that ticket; accepting a different quote for the same
   * matter (switching attorney before paying) replaces the unpaid ticket.
   */
  open(ctx: Ctx, quoteId: string): Promise<{ ticket: GldTicket; payment: Payment | null }> {
    try { requireRole(ctx, "customer"); } catch (e) { return Promise.reject(e); }
    const busy = this.#opening.get(quoteId);
    if (busy) return busy;
    const run = this.#open(ctx, quoteId).finally(() => this.#opening.delete(quoteId));
    this.#opening.set(quoteId, run);
    return run;
  }

  async #open(ctx: Ctx, quoteId: string): Promise<{ ticket: GldTicket; payment: Payment | null }> {
    const u = requireRole(ctx, "customer");
    const quote = this.deps.rates.quotes.get(quoteId);
    if (!quote) throw new GldError("not_found", "Quote not found.");
    assertOrgAccess(ctx, quote.org_id);
    if (quote.status !== "offered") throw new GldError("conflict", "This quote has already been accepted.");
    if (Date.parse(quote.valid_until) < this.deps.now().getTime()) throw new GldError("conflict", "This quote has expired. Request a new one.");
    const matter = this.deps.matters.get(quote.matter_id)!;
    const existing = this.tickets.list({ ref: matter.id }).find((t) => t.status !== "cancelled");
    if (existing && existing.status !== "payment_pending") throw new GldError("conflict", "This matter already has an active attorney ticket.");
    if (existing && existing.quote_id === quote.id) {
      const payment = existing.payment_id ? this.deps.payments.payments.get(existing.payment_id) : undefined;
      if (payment) return { ticket: existing, payment };
    }
    if (existing) {
      existing.status = "cancelled";
      this.#save(existing);
    }
    const ts = this.deps.now().toISOString();
    const n = this.tickets.list().length + 1;
    const ticket: GldTicket = {
      id: randomUUID(),
      number: `GLD-T-${String(n).padStart(5, "0")}`,
      org_id: quote.org_id,
      matter_id: matter.id,
      customer_user_id: u.id,
      attorney_id: quote.attorney_id,
      quote_id: quote.id,
      payment_id: null,
      esc_ticket_id: null,
      status: "payment_pending",
      closed_at: null,
      created_at: ts,
      updated_at: ts,
    };
    this.tickets.put(ticket);
    // A free service (no price configured) starts at once: no payment and no payment request.
    if (quote.free) {
      this.deps.audit.record(ctx, "ticket.created", { type: "ticket", id: ticket.id, label: ticket.number }, `Created for matter ${matter.number}; free for now (no price is set for this service).`, ticket.org_id);
      await this.#activate(ctx, ticket, quote);
      return { ticket, payment: null };
    }
    // With no payment provider connected (production default) the ticket waits for payment; paying
    // then reports that online payment is unavailable.
    const payment = !this.deps.payments.adapter.connected() ? null : await this.deps.payments.create(ctx, { org_id: quote.org_id, matter_id: matter.id, ticket_id: ticket.id, quote_id: quote.id, amount_minor: quote.total_minor, currency: quote.currency, description: `${ticket.number}: ${matter.title}` });
    ticket.payment_id = payment?.id ?? null;
    this.#save(ticket);
    this.deps.audit.record(ctx, "ticket.created", { type: "ticket", id: ticket.id, label: ticket.number }, `Created for matter ${matter.number}; awaiting payment.`, ticket.org_id);
    this.deps.audit.record(ctx, "ticket.created", { type: "matter", id: matter.id, label: matter.number }, `Ticket ${ticket.number} created; awaiting payment.`, ticket.org_id);
    return { ticket, payment };
  }

  /** Confirms payment; on success activates the ticket. A failed payment leaves it pending. */
  /** Runs payment confirmations for one ticket one at a time, so a double-click can't pay or activate twice. */
  readonly #paying = new Map<string, Promise<unknown>>();
  pay(ctx: Ctx, ticketId: string, input: unknown): Promise<{ ticket: GldTicket; payment: Payment }> {
    const prev = this.#paying.get(ticketId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => this.#pay(ctx, ticketId, input));
    const tail = run.catch(() => undefined).finally(() => { if (this.#paying.get(ticketId) === tail) this.#paying.delete(ticketId); });
    this.#paying.set(ticketId, tail);
    return run;
  }

  async #pay(ctx: Ctx, ticketId: string, input: unknown): Promise<{ ticket: GldTicket; payment: Payment }> {
    requireRole(ctx, "customer");
    const t = this.#get(ctx, ticketId);
    if (this.deps.rates.quotes.get(t.quote_id)?.free) throw new GldError("conflict", "This service is free for now: there is nothing to pay.");
    if (t.status !== "payment_pending") throw new GldError("conflict", "This ticket is already paid.");
    let payment = t.payment_id ? this.deps.payments.payments.get(t.payment_id) : undefined;
    const quote = this.deps.rates.quotes.get(t.quote_id)!;
    if (!payment || payment.status === "failed") {
      payment = await this.deps.payments.create(ctx, { org_id: t.org_id, matter_id: t.matter_id, ticket_id: t.id, quote_id: quote.id, amount_minor: quote.total_minor, currency: quote.currency, description: t.number });
      t.payment_id = payment.id;
      this.#save(t);
    }
    payment = await this.deps.payments.confirm(ctx, payment.id, input);
    if (payment.status !== "succeeded") {
      await this.#notifyCustomer(t, "payment.failed", "Payment failed", `${payment.failure_reason ?? "The payment did not go through."} Your ticket is not active yet.`);
      return { ticket: t, payment };
    }
    await this.#activate(ctx, t, quote);
    return { ticket: t, payment };
  }

  async #activate(ctx: Ctx, t: GldTicket, quote: GldQuote): Promise<void> {
    const matter = this.deps.matters.get(t.matter_id)!;
    const org = this.deps.orgs.get(t.org_id)!;
    const customer = this.deps.auth.getUser(t.customer_user_id)!;
    const a = matter.answer;
    const tri = matter.triage;
    const docs = this.deps.vault.docs.list({ ref: matter.id });
    const question = [matter.description || matter.title, tri ? `\nExtracted facts:\n${tri.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n")}` : "", Object.keys(matter.answers).length ? `\nCustomer answers:\n${Object.entries(matter.answers).map(([k, v]) => `- ${k.replace(/_/g, " ")}: ${v}`).join("\n")}` : ""]
      .join("\n")
      .trim()
      .padEnd(10, ".");
    const { ticket: esc } = await this.deps.escalation.createTicket({
      quote_id: quote.id,
      client: { id: customer.id, name: customer.name, entity: org.entities[0] ?? org.name },
      title: matter.title,
      question: question.slice(0, 20_000),
      ...(a
        ? { ai_context: { status: a.attorney_recommended ? "escalated" : "answered", answer: a.executive_summary, risk_level: a.risk.level === "critical" ? "high" : a.risk.level, high_risk_flag: a.risk.level === "critical" || a.risk.level === "high", missing_info_questions: tri?.missing_info.map((m) => m.question) ?? [] } }
        : {}),
      sources: [
        ...(a?.applicable_laws ?? []).slice(0, 20).map((l) => ({ kind: "research" as const, label: l.title, citation: l.citation, ...(l.url ? { url: l.url } : {}) })),
        ...(a?.knowledge_sources ?? []).slice(0, 10).map((k) => ({ kind: "research" as const, label: `[${k.ref}] ${k.title} (Singapore knowledge base, not lawyer reviewed)`, citation: k.section ?? k.basis, url: k.url })),
      ],
      files: docs.map((d) => ({ name: d.filename, mime_type: d.mime_type, size_bytes: Math.max(1, d.size_bytes), storage_ref: `gld-doc:${d.id}` })),
    });
    await this.deps.escalation.assign(esc.id, t.attorney_id, SYSTEM);
    await this.deps.escalation.addMessage(esc.id, { author: SYSTEM, body: `${quote.free ? "No charge: no price is set for this service yet, so it is free for now." : `Payment received (${(quote.total_minor / 100).toFixed(2)} ${quote.currency}).`} Ticket ${t.number} is active and assigned; the ${quote.sla_hours}-hour SLA has started.` });
    this.deps.vault.share(systemCtx, docs.map((d) => d.id), t.attorney_id);
    t.esc_ticket_id = esc.id;
    this.#save(t, "open");
    quote.status = "accepted";
    this.deps.rates.quotes.put(quote);
    matter.status = "escalated";
    matter.ticket_id = t.id;
    this.deps.onMatterChange(matter);
    this.deps.audit.record(ctx, "ticket.activated", { type: "ticket", id: t.id, label: t.number }, `Paid and assigned to ${this.deps.matching.profiles.get(t.attorney_id)?.name ?? t.attorney_id}; SLA ${quote.sla_hours}h started; ${docs.length} document(s) shared.`, t.org_id);
    this.deps.audit.record(ctx, "ticket.activated", { type: "matter", id: matter.id, label: matter.number }, `Ticket ${t.number} paid and active.`, t.org_id);
    await this.#notifyAttorney(t, "ticket.assigned", `New paid matter: ${matter.title}`, `${t.number} · ${tri?.legal_area_label ?? ""} · ${tri?.country ?? ""}. SLA ${quote.sla_hours}h.`);
    await this.#notifyCustomer(t, "ticket.active", "Your attorney ticket is active", `${t.number} is paid and assigned. You'll be notified when the attorney responds.`);
  }

  async start(ctx: Ctx, id: string) {
    const t = this.#get(ctx, id);
    await this.deps.escalation.start(this.#esc(t), this.#attorneyActor(ctx, t));
    this.deps.audit.record(ctx, "ticket.started", { type: "ticket", id: t.id, label: t.number }, "Attorney started work.", t.org_id);
    await this.#notifyCustomer(t, "ticket.in_progress", "Your attorney has started", `${t.number} is in progress.`);
    return this.view(ctx, id);
  }

  #esc(t: GldTicket): string {
    if (!t.esc_ticket_id) throw new GldError("conflict", "This ticket is not active until payment is confirmed.");
    return t.esc_ticket_id;
  }

  async message(ctx: Ctx, id: string, input: unknown) {
    const { body } = parse(MessageSchema, input, "message");
    const t = this.#get(ctx, id);
    const u = requireUser(ctx);
    if (u.role === "admin") throw new GldError("forbidden", "Admins can view the thread but not post in it.");
    const author: Actor = u.role === "attorney" ? this.#attorneyActor(ctx, t) : { role: "client", id: t.customer_user_id };
    const before = (await this.deps.escalation.getOrThrow(this.#esc(t))).status;
    await this.deps.escalation.addMessage(this.#esc(t), { author, body: u.role === "customer" && u.id !== t.customer_user_id ? `${u.name}: ${body}` : body });
    await this.#sync(t);
    this.deps.audit.record(ctx, "ticket.message", { type: "ticket", id: t.id, label: t.number }, `${u.role === "attorney" ? "Attorney" : "Customer"} message${before === "awaiting_client" && u.role === "customer" ? " (information provided; work resumed)" : ""}.`, t.org_id);
    if (u.role === "attorney") await this.#notifyCustomer(t, "ticket.message", "New message from your attorney", body.slice(0, 140));
    else await this.#notifyAttorney(t, "ticket.message", `Client replied on ${t.number}`, body.slice(0, 140));
    return this.view(ctx, id);
  }

  async requestInfo(ctx: Ctx, id: string, input: unknown) {
    const { body } = parse(RequestInfoSchema, input, "information request");
    const t = this.#get(ctx, id);
    await this.deps.escalation.requestClientInfo(this.#esc(t), this.#attorneyActor(ctx, t), body);
    await this.#sync(t);
    this.deps.audit.record(ctx, "ticket.info_requested", { type: "ticket", id: t.id, label: t.number }, "Attorney requested more information; SLA paused while awaiting client.", t.org_id);
    await this.#notifyCustomer(t, "ticket.awaiting_client", "Your attorney needs more information", body.slice(0, 160));
    return this.view(ctx, id);
  }

  /** Customer or attorney attaches a document to the ticket (stored in the customer's vault). */
  async attach(ctx: Ctx, id: string, input: { title: string; filename: string; text: string; mime_type?: string }) {
    const t = this.#get(ctx, id);
    const u = requireUser(ctx);
    if (u.role === "admin") throw new GldError("forbidden", "Admins cannot add files to a ticket.");
    const actor: Actor = u.role === "attorney" ? this.#attorneyActor(ctx, t) : { role: "client", id: t.customer_user_id };
    const doc = await this.deps.vault.upload(u.role === "attorney" ? systemCtx : ctx, t.org_id, { ...input, matter_id: t.matter_id });
    this.deps.vault.share(systemCtx, [doc.id], t.attorney_id);
    const file = await this.deps.escalation.attachFile(this.#esc(t), { name: doc.filename, mime_type: doc.mime_type, size_bytes: Math.max(1, doc.size_bytes), storage_ref: `gld-doc:${doc.id}` }, actor);
    // Leave a trace in the thread so both sides see when and by whom a document was shared.
    const who = u.role === "attorney" ? "The attorney" : "The client";
    await this.deps.escalation.addMessage(this.#esc(t), { author: SYSTEM, body: `${who} shared a document: "${doc.title}" (${doc.filename}). It is saved in the client's Document Vault.`, file_ids: [file.id] });
    this.deps.audit.record(ctx, "ticket.file", { type: "ticket", id: t.id, label: t.number }, `${u.role === "attorney" ? "Attorney" : "Customer"} shared "${doc.title}".`, t.org_id);
    if (u.role === "attorney") await this.#notifyCustomer(t, "ticket.file", "Your attorney shared a document", `"${doc.title}" on ${t.number}.`);
    else await this.#notifyAttorney(t, "ticket.file", `Client shared a document on ${t.number}`, `"${doc.title}"`);
    return this.view(ctx, id);
  }

  async resolve(ctx: Ctx, id: string, input: unknown) {
    const o = parse(OpinionSchema, input, "final opinion");
    const t = this.#get(ctx, id);
    const actor = this.#attorneyActor(ctx, t);
    const esc = await this.deps.escalation.getOrThrow(this.#esc(t));
    if (esc.status === "open") await this.deps.escalation.start(esc.id, actor);
    const done = await this.deps.escalation.resolve(esc.id, actor, o);
    // The opinion also becomes a document in the customer's vault (the legal record).
    const profile = this.deps.matching.profiles.get(t.attorney_id);
    const text = `${t.number}: Final attorney opinion\nAttorney: ${profile?.name ?? t.attorney_id}\nDate: ${done.resolved_at}\n\nSummary\n${o.summary}\n\nOpinion\n${o.advice}${o.caveats.length ? `\n\nCaveats\n${o.caveats.map((c) => `- ${c}`).join("\n")}` : ""}`;
    const doc = await this.deps.vault.upload(systemCtx, t.org_id, { title: `Attorney opinion: ${this.deps.matters.get(t.matter_id)?.title ?? t.number}`, filename: `${t.number}-opinion.txt`, text, matter_id: t.matter_id, doc_type: "opinion" });
    this.deps.vault.share(systemCtx, [doc.id], t.attorney_id);
    t.resolved_at = done.resolved_at ?? this.deps.now().toISOString();
    this.#save(t, "resolved");
    this.deps.audit.record(ctx, "ticket.resolved", { type: "ticket", id: t.id, label: t.number }, `Final opinion delivered and saved to the customer's legal record${done.post_resolution.some((p) => p.ok) ? " (doc_vault advice recorded)" : ""}.`, t.org_id);
    this.deps.audit.record(ctx, "ticket.resolved", { type: "matter", id: t.matter_id }, `Final opinion delivered on ${t.number}.`, t.org_id);
    await this.#notifyCustomer(t, "ticket.resolved", "Final opinion delivered", `${profile?.name ?? "Your attorney"} delivered the final opinion on ${t.number}.`);
    return this.view(ctx, id);
  }

  /**
   * The assigned attorney confirms confidentiality and that they have no conflict of interest with
   * the parties, before the matter's details open to them; or declares a conflict, which ends their
   * access and asks the admins to reassign the ticket.
   */
  async acknowledge(ctx: Ctx, id: string, input: unknown): Promise<TicketView | { conflict_declared: true; message: string }> {
    const a = parse(AcknowledgeSchema, input, "confirmation");
    const u = requireRole(ctx, "attorney");
    const t = this.#get(ctx, id);
    if (u.attorney_id !== t.attorney_id) throw new GldError("forbidden", "This ticket is assigned to another attorney.");
    const at = this.deps.now().toISOString();
    const parties = this.#parties(t);
    if (a.conflict) {
      t.conflicts = [...(t.conflicts ?? []), { attorney_id: t.attorney_id, at, note: a.note ?? null }];
      this.#save(t);
      this.deps.audit.record(ctx, "ticket.conflict_declared", { type: "ticket", id: t.id, label: t.number }, `Attorney declared a conflict of interest${a.note ? `: ${a.note.slice(0, 200)}` : ""}. Access ended; the ticket needs reassigning.`, t.org_id);
      for (const admin of this.deps.auth.listUsers({ role: "admin" })) await this.deps.notifications.notify({ user_id: admin.id, org_id: null, kind: "ticket.conflict_declared", title: `Reassign ${t.number}: conflict of interest`, body: `The assigned attorney declared a conflict of interest on ${t.number}${a.note ? ` (${a.note.slice(0, 120)})` : ""}. Reassign it to another attorney.`, link: `#/tickets/${t.id}` });
      return { conflict_declared: true, message: "Thank you. Your access to this ticket has ended and GLD will reassign it to another attorney." };
    }
    t.attorney_ack = { attorney_id: t.attorney_id, at };
    this.#save(t);
    this.deps.audit.record(ctx, "ticket.acknowledged", { type: "ticket", id: t.id, label: t.number }, `Attorney confirmed confidentiality and no conflict of interest with: ${parties.join("; ") || "the client"}.`, t.org_id);
    return this.view(ctx, id);
  }

  /**
   * An attorney's profile was suspended (rejected): their access already ends at every read; this
   * tells the admins which of their tickets still need reassigning. Returns the ticket numbers.
   */
  async attorneyDeactivated(ctx: Ctx, attorneyId: string): Promise<string[]> {
    requireRole(ctx, "admin");
    const held = this.tickets.list({ owner_id: attorneyId }).filter((t) => t.attorney_id === attorneyId && t.status !== "closed");
    if (!held.length) return [];
    const numbers = held.map((t) => t.number);
    this.deps.audit.record(ctx, "attorney.tickets_to_reassign", { type: "attorney", id: attorneyId, label: this.deps.matching.profiles.get(attorneyId)?.name ?? attorneyId }, `Profile no longer verified; tickets to reassign: ${numbers.join(", ")}.`, null);
    for (const admin of this.deps.auth.listUsers({ role: "admin" })) await this.deps.notifications.notify({ user_id: admin.id, org_id: null, kind: "attorney.tickets_to_reassign", title: `Reassign ${numbers.length} ticket${numbers.length === 1 ? "" : "s"}`, body: `${this.deps.matching.profiles.get(attorneyId)?.name ?? "An attorney"} is no longer verified and has lost access to ${numbers.join(", ")}. Reassign ${numbers.length === 1 ? "it" : "them"} to another attorney.`, link: `#/tickets/${held[0]!.id}` });
    return numbers;
  }

  async close(ctx: Ctx, id: string) {
    const u = requireRole(ctx, "customer", "admin");
    const t = this.#get(ctx, id);
    await this.#sync(t);
    if (t.status !== "resolved") throw new GldError("conflict", "Only a resolved ticket can be closed.");
    t.closed_at = this.deps.now().toISOString();
    this.#save(t, "closed");
    const m = this.deps.matters.get(t.matter_id);
    if (m) {
      m.status = "closed";
      this.deps.onMatterChange(m);
    }
    this.deps.audit.record(ctx, "ticket.closed", { type: "ticket", id: t.id, label: t.number }, `Closed by ${u.role === "admin" ? "GLD admin" : "the customer"}.`, t.org_id);
    return this.view(ctx, id);
  }

  async dispute(ctx: Ctx, id: string, input: unknown): Promise<Dispute> {
    const { reason } = parse(DisputeSchema, input, "dispute");
    const u = requireRole(ctx, "customer");
    const t = this.#get(ctx, id);
    const d: Dispute = { id: randomUUID(), org_id: t.org_id, ticket_id: t.id, raised_by: u.id, reason, status: "open", resolution: null, created_at: this.deps.now().toISOString() };
    this.disputes.put(d);
    this.deps.audit.record(ctx, "dispute.opened", { type: "ticket", id: t.id, label: t.number }, reason.slice(0, 200), t.org_id);
    for (const admin of this.deps.auth.listUsers({ role: "admin" })) await this.deps.notifications.notify({ user_id: admin.id, org_id: null, kind: "dispute.opened", title: `Dispute on ${t.number}`, body: reason.slice(0, 160), link: `#/tickets/${t.id}` });
    return d;
  }

  resolveDispute(ctx: Ctx, disputeId: string, resolution: string): Dispute {
    requireRole(ctx, "admin");
    const d = this.disputes.get(disputeId);
    if (!d) throw new GldError("not_found", "Dispute not found.");
    if (resolution.trim().length < 5) throw new GldError("validation", "Describe the resolution.");
    d.status = "resolved";
    d.resolution = resolution.trim();
    this.disputes.put(d);
    this.deps.audit.record(ctx, "dispute.resolved", { type: "ticket", id: d.ticket_id }, d.resolution.slice(0, 200), d.org_id);
    return d;
  }

  /** Admin: reassign an active ticket to another verified attorney. */
  async reassign(ctx: Ctx, id: string, attorneyId: string) {
    requireRole(ctx, "admin");
    const t = this.#get(ctx, id);
    await this.deps.escalation.assign(this.#esc(t), attorneyId, SYSTEM);
    const from = t.attorney_id;
    t.attorney_id = attorneyId;
    this.#save(t);
    const docIds = this.deps.vault.docs.list({ ref: t.matter_id }).map((d) => d.id);
    this.deps.vault.share(systemCtx, docIds, attorneyId);
    // The previous attorney loses the matter's documents at once, unless another paid ticket on
    // the same matter is still theirs. Ticket access already follows `attorney_id` (#get).
    const keeps = from !== attorneyId && this.tickets.list({ ref: t.matter_id }).some((o) => o.id !== t.id && o.attorney_id === from && !!o.esc_ticket_id && this.attorneyAccessOpen(o));
    if (from !== attorneyId && !keeps) this.deps.vault.unshare(systemCtx, docIds, from, `ticket ${t.number} reassigned to ${attorneyId}`);
    this.deps.audit.record(ctx, "ticket.reassigned", { type: "ticket", id: t.id, label: t.number }, `Reassigned from ${from} to ${attorneyId}.`, t.org_id);
    await this.#notifyAttorney(t, "ticket.assigned", `Matter assigned: ${t.number}`, "An admin assigned this ticket to you.");
    return this.view(ctx, id);
  }

  /**
   * Housekeeping: a resolved ticket that the customer has neither closed nor disputed for
   * AUTO_CLOSE_DAYS_AFTER_RESOLVED days closes itself, so the attorney's access ends 7 days later
   * instead of staying open. Returns the number closed now.
   */
  autoCloseResolved(now: Date = this.deps.now()): number {
    let closed = 0;
    for (const t of this.tickets.list({ status: "resolved" })) {
      if (t.status !== "resolved") continue;
      const since = Date.parse(t.resolved_at ?? t.updated_at);
      if (Number.isNaN(since) || now.getTime() < since + AUTO_CLOSE_DAYS_AFTER_RESOLVED * 86_400_000) continue;
      if (this.disputes.list({ ref: t.id }).some((d) => d.status === "open")) continue;
      t.closed_at = now.toISOString();
      this.#save(t, "closed");
      const m = this.deps.matters.get(t.matter_id);
      if (m) {
        m.status = "closed";
        this.deps.onMatterChange(m);
      }
      this.deps.audit.record(systemCtx, "ticket.closed", { type: "ticket", id: t.id, label: t.number }, `Closed automatically ${AUTO_CLOSE_DAYS_AFTER_RESOLVED} days after the final opinion (not closed or disputed by the customer).`, t.org_id);
      void this.#notifyCustomer(t, "ticket.closed", "Ticket closed", `${t.number} was closed automatically ${AUTO_CLOSE_DAYS_AFTER_RESOLVED} days after the final opinion. Your opinion stays in your legal record.`).catch(() => undefined);
      closed++;
    }
    return closed;
  }

  // ------------------------------------------------------------------ reads
  /**
   * Ids of the doc_vault advice records (final attorney opinions) written for this organisation's
   * own tickets. This is the boundary for the customer's legal record: an organisation's name is
   * free text and not unique, so it is never used to decide which opinions a customer may see.
   */
  async adviceRecordIds(ctx: Ctx, orgId: string): Promise<Set<string>> {
    assertOrgAccess(ctx, orgId);
    const ids = new Set<string>();
    for (const t of this.tickets.list({ org_id: orgId })) {
      if (t.org_id !== orgId || !t.esc_ticket_id) continue;
      const esc = await this.deps.escalation.get(t.esc_ticket_id);
      for (const r of esc?.post_resolution ?? []) if (r.hook === "doc_vault" && r.ok && r.record_id) ids.add(r.record_id);
    }
    return ids;
  }

  /** Whether the assigned attorney may still use the ticket: until 7 days after it is closed. */
  attorneyAccessOpen(t: GldTicket, now: Date = this.deps.now()): boolean {
    if (!this.#attorneyActive(t.attorney_id) || this.#declaredConflict(t)) return false;
    if (!t.closed_at) return true;
    return now.getTime() < Date.parse(t.closed_at) + ATTORNEY_ACCESS_DAYS_AFTER_CLOSE * 86_400_000;
  }

  /** Whether an attorney may read a matter's documents: a paid ticket on it is theirs and still open to them. */
  /**
   * A ticket and its matter for lawyer feedback on the answer's sources: the assigned attorney while
   * their access is open (may edit), or an admin (read only). Customers are refused.
   */
  feedbackTarget(ctx: Ctx, id: string): { ticket: GldTicket; matter: Matter; editable: boolean } {
    const u = requireUser(ctx);
    if (u.role !== "attorney" && u.role !== "admin") throw new GldError("forbidden", "Only the assigned attorney or an admin can see source feedback.");
    const t = this.#get(ctx, id);
    if (u.role === "attorney" && !this.#acknowledged(t)) throw new GldError("conflict", "Confirm confidentiality and that you have no conflict of interest before working on this ticket.");
    const matter = this.deps.matters.get(t.matter_id);
    if (!matter) throw new GldError("not_found", "Matter not found.");
    return { ticket: t, matter, editable: u.role === "attorney" };
  }

  attorneyMayReadMatter(attorneyId: string, matterId: string): boolean {
    return this.tickets.list({ ref: matterId }).some((t) => t.attorney_id === attorneyId && !!t.esc_ticket_id && this.attorneyAccessOpen(t) && this.#acknowledged(t));
  }

  /**
   * Housekeeping for the 7-day rule: removes an attorney from the documents of a matter whose ticket
   * closed more than 7 days ago (access is already refused at every read; this clears the share list
   * and records the revocation). Idempotent. Returns the number of tickets whose access ended now.
   */
  expireClosedAccess(): number {
    this.autoCloseResolved();
    let ended = 0;
    for (const t of this.tickets.list({ status: "closed" })) {
      if (!t.esc_ticket_id || this.attorneyAccessOpen(t) || this.attorneyMayReadMatter(t.attorney_id, t.matter_id)) continue;
      const docIds = this.deps.vault.docs.list({ ref: t.matter_id }).filter((d) => d.shared_with_attorneys.includes(t.attorney_id)).map((d) => d.id);
      if (!docIds.length) continue;
      this.deps.vault.unshare(systemCtx, docIds, t.attorney_id, `access ended ${ATTORNEY_ACCESS_DAYS_AFTER_CLOSE} days after ticket ${t.number} was closed`);
      ended++;
    }
    return ended;
  }

  async list(ctx: Ctx, query: { status?: string; org_id?: string } = {}): Promise<TicketView[]> {
    const u = requireUser(ctx);
    let rows: GldTicket[];
    if (u.role === "customer") rows = this.tickets.list({ org_id: u.org_id! });
    else if (u.role === "attorney") rows = this.tickets.list({ owner_id: u.attorney_id! }).filter((t) => t.esc_ticket_id && this.attorneyAccessOpen(t));
    else rows = this.tickets.list(query.org_id ? { org_id: query.org_id } : {});
    rows = rows.filter((t) => t.status !== "cancelled");
    const views = await Promise.all(rows.map((t) => this.view(ctx, t.id)));
    return views.filter((v) => !query.status || v.status === query.status).reverse();
  }

  async view(ctx: Ctx, id: string): Promise<TicketView> {
    const t = await this.#sync(this.#get(ctx, id));
    const matter = this.deps.matters.get(t.matter_id)!;
    const org = this.deps.orgs.get(t.org_id);
    const customer = this.deps.auth.getUser(t.customer_user_id);
    const profile = this.deps.matching.profiles.get(t.attorney_id) ?? null;
    const esc = t.esc_ticket_id ? await this.deps.escalation.get(t.esc_ticket_id) : undefined;
    const sla = esc ? { ...(await this.deps.escalation.sla(esc.id)), hours: esc.quote.sla_hours } : null;
    const nameOf = (a: Actor) => (a.role === "attorney" ? (profile?.name ?? "Attorney") : a.role === "client" ? (this.deps.auth.getUser(a.id)?.name ?? "Customer") : "Pynk Counsel");
    const infoAt = new Set((esc?.history ?? []).filter((h) => h.to === "awaiting_client").map((h) => h.at));
    const u = requireUser(ctx);
    // Until the assigned attorney confirms confidentiality and no conflict, they see only who the
    // parties are: no AI brief, messages, files, documents or opinion.
    const locked = u.role === "attorney" && !this.#acknowledged(t);
    const a = locked ? null : matter.answer;
    const reassign = u.role === "admin" && t.esc_ticket_id && t.status !== "closed"
      ? !this.#attorneyActive(t.attorney_id) ? "The assigned attorney's profile is no longer verified, so they can't work on this ticket. Reassign it."
        : this.#declaredConflict(t) ? "The assigned attorney declared a conflict of interest. Reassign it." : null
      : null;
    return {
      acknowledgement: u.role === "attorney" ? { required: locked, at: t.attorney_ack?.attorney_id === t.attorney_id ? t.attorney_ack.at : null, parties: this.#parties(t) } : null,
      needs_reassignment: reassign,
      ticket: t,
      status: t.status,
      matter: { id: matter.id, number: matter.number, title: matter.title, country: matter.triage?.country ?? null, legal_area: matter.triage?.legal_area_label ?? null, risk: a?.risk.level ?? matter.triage?.risk_level ?? null, urgency: matter.triage?.urgency ?? null },
      ai: a
        ? {
            summary: a.executive_summary,
            findings: a.legal_findings.flatMap((f) => f.points.map((p) => `${p.text}${p.citations.map((n) => ` [${n}]`).join("")}`)),
            laws: a.applicable_laws.map((l) => ({ n: l.n, citation: l.citation, title: l.title })),
            research_label: a.research?.provenance.label ?? null,
            facts: a.important_facts,
            contract: a.contract_review
              ? {
                  recommendation: a.contract_review.recommendation,
                  overall: a.contract_review.overall,
                  summary: a.contract_review.summary,
                  findings: a.contract_findings ?? (a.contract_clauses ?? []).map((f) => ({ ...f, guidance: null, source: null })),
                }
              : null,
          }
        : null,
      customer: { name: customer?.name ?? "Customer", organisation: org?.name ?? "" },
      attorney: profile ? { id: profile.id, name: profile.name, headline: profile.headline, sample: profile.sample, countries: profile.countries } : null,
      quote: this.deps.rates.quotes.get(t.quote_id) ?? null,
      payments: this.deps.payments.forTicket(t.id),
      sla,
      messages: (locked ? [] : esc?.messages ?? []).map((m) => ({
        id: m.id,
        author_role: m.author.role,
        author_name: nameOf(m.author),
        body: m.body,
        at: m.created_at,
        kind: m.author.role === "system" ? "system" : m.author.role === "attorney" && infoAt.has(m.created_at) ? "info_request" : "message",
      })),
      files: (locked ? [] : esc?.files ?? []).map((f) => ({ id: f.id, name: f.name, document_id: f.storage_ref.startsWith("gld-doc:") ? f.storage_ref.slice(8) : null, uploaded_by: nameOf(f.uploaded_by), at: f.uploaded_at })),
      documents: locked ? [] : this.deps.vault.list(ctx, { matter_id: matter.id }),
      opinion: locked ? null : esc?.opinion ?? null,
      history: [
        { from: null, to: "payment_pending", at: t.created_at, by: customer?.name ?? "Customer", note: "Quote accepted" },
        ...(esc?.history ?? []).map((h) => ({ from: h.from, to: h.to, at: h.at, by: nameOf(h.by), note: h.note })),
        ...(t.closed_at ? [{ from: "resolved", to: "closed", at: t.closed_at, by: "", note: null }] : []),
      ],
      disputes: this.disputes.list({ ref: t.id }),
    };
  }
}
