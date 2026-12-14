import { randomUUID } from "node:crypto";
import { EscalationError, parseOrThrow } from "./errors.js";
import type { PostResolutionHook } from "./hooks.js";
import { canTransition, isFinal, TRANSITION_ROLES } from "./lifecycle.js";
import { autoAssign, ineligibilityReason, matchAttorneys } from "./matching.js";
import { calculateQuote } from "./quoting.js";
import {
  ActorSchema,
  CreateTicketInputSchema,
  FileInputSchema,
  MatchRequestSchema,
  MessageInputSchema,
  OpinionInputSchema,
  type Actor,
  type AttorneyMatch,
  type CreateTicketInput,
  type FeeSchedule,
  type FileInput,
  type MatchRequestInput,
  type MessageInput,
  type OpinionInput,
  type Quote,
  type QuoteRequestInput,
  type Ticket,
  type TicketFile,
  type TicketStatus,
} from "./schemas.js";
import { completeSla, pauseSla, resumeSla, slaStatus, startSla, type SlaStatus } from "./sla.js";
import { InMemoryTicketStore, type AttorneyDirectory, type TicketQuery, type TicketStore } from "./store.js";

export interface EscalationServiceOptions {
  attorneys: AttorneyDirectory;
  fees: FeeSchedule;
  tickets?: TicketStore;
  /** Run after resolution, e.g. docVaultAdviceRecorder(vault). */
  postResolutionHooks?: PostResolutionHook[];
  /** Minimum match score for auto-assignment (0-100). Default 40. */
  autoAssignMinScore?: number;
  now?: () => Date;
  generateId?: () => string;
}

export interface CreateTicketResult {
  ticket: Ticket;
  /** Set when auto_assign was requested. */
  assignment: { assigned: boolean; reason: string } | null;
}

/** Paid attorney escalation: quotes, matching, and the ticket lifecycle. */
export class EscalationService {
  readonly #attorneys: AttorneyDirectory;
  readonly #fees: FeeSchedule;
  readonly #tickets: TicketStore;
  readonly #hooks: PostResolutionHook[];
  readonly #minScore: number;
  readonly #now: () => Date;
  readonly #id: () => string;

  constructor(options: EscalationServiceOptions) {
    this.#attorneys = options.attorneys;
    this.#fees = options.fees;
    this.#tickets = options.tickets ?? new InMemoryTicketStore();
    this.#hooks = options.postResolutionHooks ?? [];
    this.#minScore = options.autoAssignMinScore ?? 40;
    this.#now = options.now ?? (() => new Date());
    this.#id = options.generateId ?? randomUUID;
  }

  // ---------- quotes and matching ----------

  /** Fixed-fee quote, required before a ticket can be created. */
  async quote(request: QuoteRequestInput): Promise<Quote> {
    const quote = calculateQuote(this.#fees, request, { id: this.#id(), now: this.#now() });
    await this.#tickets.saveQuote({ quote, used_by_ticket: null });
    return quote;
  }

  async getQuote(id: string): Promise<Quote | undefined> {
    return (await this.#tickets.getQuote(id))?.quote;
  }

  async matchAttorneys(request: MatchRequestInput): Promise<AttorneyMatch[]> {
    return matchAttorneys(await this.#attorneys.list(), request);
  }

  /** Top matches for an existing ticket, excluding its current attorney. */
  async matchForTicket(ticketId: string, limit = 3): Promise<AttorneyMatch[]> {
    const t = await this.getOrThrow(ticketId);
    return this.matchAttorneys({
      country: t.country,
      legal_area: t.legal_area,
      service_level: t.service_level,
      exclude_attorney_ids: t.attorney_id ? [t.attorney_id] : [],
      limit,
    });
  }

  // ---------- tickets ----------

  async createTicket(input: CreateTicketInput): Promise<CreateTicketResult> {
    const data = parseOrThrow(CreateTicketInputSchema, input, "ticket");
    const stored = await this.#tickets.getQuote(data.quote_id);
    if (!stored) throw new EscalationError("not_found", `Quote ${data.quote_id} not found.`);
    if (stored.used_by_ticket) throw new EscalationError("quote_used", `Quote ${data.quote_id} was already used for another ticket.`);
    const now = this.#now();
    if (now.getTime() > Date.parse(stored.quote.valid_until)) {
      throw new EscalationError("quote_expired", `Quote ${data.quote_id} expired on ${stored.quote.valid_until}; request a new quote.`);
    }
    const q = stored.quote;
    const ts = now.toISOString();
    const client: Actor = { role: "client", id: data.client.id };
    const ticket: Ticket = {
      id: this.#id(),
      number: `GLD-${String(await this.#tickets.nextNumber()).padStart(6, "0")}`,
      status: "open",
      title: data.title,
      question: data.question,
      client: { id: data.client.id, name: data.client.name, entity: data.client.entity ?? null },
      country: q.country,
      legal_area: q.legal_area,
      matter_type: q.matter_type,
      service_level: q.service_level,
      quote: q,
      attorney_id: null,
      ai_context: data.ai_context ?? null,
      sources: data.sources,
      messages: [],
      files: data.files.map((f) => ({ ...f, id: this.#id(), uploaded_by: client, uploaded_at: ts })),
      sla: startSla(q.sla_hours, now),
      history: [{ from: null, to: "open", at: ts, by: client, note: null }],
      opinion: null,
      post_resolution: [],
      created_at: ts,
      updated_at: ts,
      resolved_at: null,
    };

    let assignment: CreateTicketResult["assignment"] = null;
    if (data.auto_assign) {
      const result = autoAssign(await this.#attorneys.list(), { country: q.country, legal_area: q.legal_area, service_level: q.service_level }, this.#minScore);
      if (result.match) {
        ticket.attorney_id = result.match.attorney.id;
        await this.#attorneys.adjustOpenTickets(ticket.attorney_id, 1);
      }
      assignment = { assigned: result.match !== null, reason: result.reason };
    }

    await this.#tickets.saveQuote({ quote: q, used_by_ticket: ticket.id });
    await this.#tickets.save(ticket);
    return { ticket, assignment };
  }

  async get(id: string): Promise<Ticket | undefined> {
    return this.#tickets.get(id);
  }

  async getOrThrow(id: string): Promise<Ticket> {
    const t = await this.#tickets.get(id);
    if (!t) throw new EscalationError("not_found", `Ticket ${id} not found.`);
    return t;
  }

  async list(query?: TicketQuery): Promise<Ticket[]> {
    return this.#tickets.list(query);
  }

  async sla(id: string): Promise<SlaStatus> {
    return slaStatus((await this.getOrThrow(id)).sla, this.#now());
  }

  /** Assigns, or reassigns, an attorney who is eligible for the ticket's country and area. */
  async assign(ticketId: string, attorneyId: string, by: Actor): Promise<Ticket> {
    const actor = parseOrThrow(ActorSchema, by, "actor");
    if (actor.role === "client") throw new EscalationError("forbidden", "Clients cannot assign attorneys.");
    const t = await this.getOrThrow(ticketId);
    if (isFinal(t.status)) throw new EscalationError("invalid_transition", `Ticket ${t.number} is ${t.status}.`);
    if (t.attorney_id === attorneyId) return t;
    const attorney = await this.#attorneys.get(attorneyId);
    if (!attorney) throw new EscalationError("not_found", `Attorney ${attorneyId} not found.`);
    const req = parseOrThrow(MatchRequestSchema, { country: t.country, legal_area: t.legal_area }, "match request");
    const reason = ineligibilityReason(attorney, req);
    if (reason) throw new EscalationError("attorney_ineligible", `${attorney.name} cannot take ${t.number}: ${reason}.`);

    if (t.attorney_id) await this.#attorneys.adjustOpenTickets(t.attorney_id, -1);
    await this.#attorneys.adjustOpenTickets(attorneyId, 1);
    t.attorney_id = attorneyId;
    // A reassigned ticket goes back to open until the new attorney starts.
    if (t.status !== "open") this.#move(t, "open", actor, `Reassigned to ${attorney.name}`, true);
    return this.#save(t);
  }

  /** The assigned attorney starts work: open → in_progress. */
  async start(ticketId: string, by: Actor): Promise<Ticket> {
    const t = await this.getOrThrow(ticketId);
    await this.#requireAssignedAttorney(t, by);
    this.#move(t, "in_progress", by, null);
    t.sla.first_response_at ??= this.#ts();
    return this.#save(t);
  }

  async attachFile(ticketId: string, file: FileInput, by: Actor): Promise<TicketFile> {
    const f = parseOrThrow(FileInputSchema, file, "file");
    const t = await this.getOrThrow(ticketId);
    this.#requireParticipant(t, by);
    this.#requireNotFinal(t);
    const stored: TicketFile = { ...f, id: this.#id(), uploaded_by: by, uploaded_at: this.#ts() };
    t.files.push(stored);
    await this.#save(t);
    return stored;
  }

  /**
   * Adds to the message thread. An attorney's first message counts as the first
   * response; a client reply to a ticket awaiting the client resumes work.
   */
  async addMessage(ticketId: string, input: MessageInput): Promise<Ticket> {
    const m = parseOrThrow(MessageInputSchema, input, "message");
    const t = await this.getOrThrow(ticketId);
    this.#requireParticipant(t, m.author);
    this.#requireNotFinal(t);
    this.#requireFiles(t, m.file_ids, "file_ids");
    const ts = this.#ts();
    t.messages.push({ id: this.#id(), author: m.author, body: m.body, file_ids: m.file_ids, created_at: ts });
    if (m.author.role === "attorney") t.sla.first_response_at ??= ts;
    if (m.author.role === "client" && t.status === "awaiting_client") this.#move(t, "in_progress", m.author, "Client replied");
    return this.#save(t);
  }

  /** Attorney asks the client for information: in_progress → awaiting_client. The SLA clock pauses. */
  async requestClientInfo(ticketId: string, by: Actor, body: string): Promise<Ticket> {
    const t = await this.getOrThrow(ticketId);
    await this.#requireAssignedAttorney(t, by);
    const m = parseOrThrow(MessageInputSchema, { author: by, body }, "message");
    this.#move(t, "awaiting_client", by, "Waiting for client information");
    const ts = this.#ts();
    t.messages.push({ id: this.#id(), author: m.author, body: m.body, file_ids: [], created_at: ts });
    t.sla.first_response_at ??= ts;
    return this.#save(t);
  }

  /** awaiting_client → in_progress without a client message (e.g. info arrived another way). */
  async resume(ticketId: string, by: Actor, note?: string): Promise<Ticket> {
    const t = await this.getOrThrow(ticketId);
    if (by.role === "attorney") await this.#requireAssignedAttorney(t, by);
    else this.#requireParticipant(t, by);
    if (t.status !== "awaiting_client") throw new EscalationError("invalid_transition", `Ticket ${t.number} is ${t.status}, not awaiting_client.`);
    this.#move(t, "in_progress", by, note ?? null);
    return this.#save(t);
  }

  /** The assigned attorney resolves the ticket with a final opinion, then post-resolution hooks run. */
  async resolve(ticketId: string, by: Actor, opinion: OpinionInput): Promise<Ticket> {
    const o = parseOrThrow(OpinionInputSchema, opinion, "opinion");
    const t = await this.getOrThrow(ticketId);
    const attorney = await this.#requireAssignedAttorney(t, by);
    this.#requireFiles(t, o.file_ids, "file_ids");
    this.#move(t, "resolved", by, null);
    const ts = this.#ts();
    t.opinion = { ...o, attorney_id: attorney.id, attorney_name: attorney.name, issued_at: ts };
    t.resolved_at = ts;
    await this.#attorneys.adjustOpenTickets(attorney.id, -1);
    await this.#save(t);

    for (const hook of this.#hooks) {
      try {
        const out = await hook.onResolved(structuredClone(t));
        t.post_resolution.push({ hook: hook.name, ok: true, record_id: (out && out.record_id) ?? null, error: null });
      } catch (error) {
        t.post_resolution.push({ hook: hook.name, ok: false, record_id: null, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return this.#hooks.length ? this.#save(t) : t;
  }

  /** Client or system cancels a ticket that hasn't started. */
  async cancel(ticketId: string, by: Actor, reason: string): Promise<Ticket> {
    const t = await this.getOrThrow(ticketId);
    if (by.role === "client") this.#requireParticipant(t, by);
    this.#move(t, "cancelled", by, reason);
    if (t.attorney_id) await this.#attorneys.adjustOpenTickets(t.attorney_id, -1);
    return this.#save(t);
  }

  // ---------- internals ----------

  #ts() {
    return this.#now().toISOString();
  }

  async #save(t: Ticket): Promise<Ticket> {
    t.updated_at = this.#ts();
    await this.#tickets.save(t);
    return t;
  }

  /** Applies a status change, checking the transition table and the actor's role, and updates the SLA clock. */
  #move(t: Ticket, to: TicketStatus, by: Actor, note: string | null, reassignment = false) {
    const actor = parseOrThrow(ActorSchema, by, "actor");
    if (!reassignment) {
      if (!canTransition(t.status, to)) {
        throw new EscalationError("invalid_transition", `Ticket ${t.number} cannot move from ${t.status} to ${to}.`);
      }
      if (!TRANSITION_ROLES[to].includes(actor.role)) {
        throw new EscalationError("forbidden", `A ${actor.role} cannot move a ticket to ${to}.`);
      }
    }
    const now = this.#now();
    if (to === "awaiting_client") t.sla = pauseSla(t.sla, now);
    else if (to === "resolved" || to === "cancelled") t.sla = to === "resolved" ? completeSla(t.sla, now) : resumeSla(t.sla, now);
    else t.sla = resumeSla(t.sla, now);
    t.history.push({ from: t.status, to, at: now.toISOString(), by: actor, note });
    t.status = to;
  }

  async #requireAssignedAttorney(t: Ticket, by: Actor) {
    parseOrThrow(ActorSchema, by, "actor");
    if (by.role !== "attorney") throw new EscalationError("forbidden", "Only the assigned attorney can do this.");
    if (!t.attorney_id) throw new EscalationError("not_assigned", `Ticket ${t.number} has no attorney assigned.`);
    if (t.attorney_id !== by.id) throw new EscalationError("forbidden", `Attorney ${by.id} is not assigned to ${t.number}.`);
    const attorney = await this.#attorneys.get(by.id);
    if (!attorney) throw new EscalationError("not_found", `Attorney ${by.id} not found.`);
    return attorney;
  }

  #requireParticipant(t: Ticket, by: Actor) {
    parseOrThrow(ActorSchema, by, "actor");
    const ok = by.role === "system" || (by.role === "client" && by.id === t.client.id) || (by.role === "attorney" && by.id === t.attorney_id);
    if (!ok) throw new EscalationError("forbidden", `${by.role} ${by.id} is not a participant in ${t.number}.`);
  }

  #requireNotFinal(t: Ticket) {
    if (isFinal(t.status)) throw new EscalationError("invalid_transition", `Ticket ${t.number} is ${t.status}.`);
  }

  #requireFiles(t: Ticket, ids: string[], path: string) {
    const missing = ids.filter((id) => !t.files.some((f) => f.id === id));
    if (missing.length) throw new EscalationError("not_found", `${path}: file ${missing.join(", ")} is not attached to ${t.number}.`);
  }
}
