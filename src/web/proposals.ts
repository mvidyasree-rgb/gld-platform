// Counsel proposals: the step between the AI analysis and an engaged attorney.
//
// After the AI legal engine recommends counsel and quotes the platform's fixed fee, the
// customer can invite the matched attorneys to propose. Each invited attorney submits a
// proposal (their approach, delivery time within the fixed-fee SLA, and what is
// included) or declines. The customer accepts one proposal; that opens the matter through
// the escalation module with that attorney assigned. The fee is always the quoted fixed
// fee: attorneys compete on approach and turnaround, not price.
//
// This lives in the web app layer and only uses the escalation module's public API.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  type AiContext,
  type AttorneyMatch,
  type EscalationService,
  type Quote,
  type Ticket,
  type TicketFile,
  type TicketSource,
} from "../attorney_escalation/index.js";
import { parseOrThrow } from "../attorney_escalation/errors.js";

export type ProposalRequestStatus = "inviting" | "proposals_received" | "accepted" | "withdrawn";
export type InvitationStatus = "invited" | "proposed" | "declined" | "not_selected" | "accepted";

export interface Proposal {
  approach: string;
  /** Promised delivery, in hours; never longer than the fixed-fee SLA. */
  delivery_hours: number;
  includes: string[];
  submitted_at: string;
}

export interface Invitation {
  attorney_id: string;
  attorney_name: string;
  /** Match score and reasons at the time of invitation. */
  score: number;
  reasons: string[];
  status: InvitationStatus;
  proposal: Proposal | null;
  decline_reason: string | null;
  updated_at: string;
}

export interface ProposalRequest {
  id: string;
  number: string;
  status: ProposalRequestStatus;
  client: { id: string; name: string; entity: string | null };
  title: string;
  question: string;
  quote: Quote;
  ai_context: AiContext | null;
  /** The AI legal engine's analysis summary, shown to invited counsel. */
  analysis_summary: string | null;
  sources: TicketSource[];
  document: { title: string; text: string; doc_type: string } | null;
  invitations: Invitation[];
  accepted_attorney_id: string | null;
  ticket_id: string | null;
  created_at: string;
  updated_at: string;
}

export type ProposalErrorCode = "not_found" | "forbidden" | "invalid_transition" | "invalid_proposal" | "attorney_ineligible" | "no_match" | "quote_expired" | "quote_used";
/** A valid request that the proposal's current state doesn't allow. */
export class ProposalError extends Error {
  constructor(
    readonly code: ProposalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ProposalError";
  }
}

const text = (max: number) => z.string().trim().min(1).max(max);
export const CreateProposalRequestSchema = z
  .object({
    quote_id: text(100),
    client: z.object({ id: text(100), name: text(200), entity: text(200).optional() }).strict(),
    title: text(300),
    question: z.string().trim().min(10, "question must be at least 10 characters").max(20_000),
    ai_context: z.unknown().optional(),
    analysis_summary: text(5_000).optional(),
    sources: z.array(z.unknown()).max(50).default([]),
    document: z.object({ title: text(300), text: z.string().trim().min(1).max(200_000), doc_type: text(60).default("other") }).strict().optional(),
    /** Attorneys to invite; defaults to the best matches for the quote. */
    invite: z.array(text(100)).min(1).max(5).optional(),
  })
  .strict();
export const SubmitProposalSchema = z
  .object({
    attorney_id: text(100),
    approach: z.string().trim().min(20, "describe your approach in at least 20 characters").max(5_000),
    delivery_hours: z.number().int().min(1).max(24 * 30),
    includes: z.array(text(300)).max(10).default([]),
  })
  .strict();

const clone = <T>(v: T): T => structuredClone(v);

export interface ProposalDeskSnapshot {
  requests: ProposalRequest[];
  sequence: number;
}

export interface ProposalDeskOptions {
  escalation: EscalationService;
  now?: () => Date;
  generateId?: () => string;
  initial?: Partial<ProposalDeskSnapshot>;
  /** Files a document in the vault when a matter opens; returns the file to attach. */
  fileDocument?: (request: ProposalRequest) => Promise<{ file: Omit<TicketFile, "id" | "uploaded_by" | "uploaded_at"> & Record<string, unknown>; remove: () => Promise<void> } | null>;
}

export class ProposalDesk {
  readonly #requests = new Map<string, ProposalRequest>();
  #sequence: number;
  readonly #escalation: EscalationService;
  #now: () => Date;
  readonly #id: () => string;
  readonly #fileDocument: ProposalDeskOptions["fileDocument"];
  onChange: () => void = () => {};

  constructor(options: ProposalDeskOptions) {
    this.#escalation = options.escalation;
    this.#now = options.now ?? (() => new Date());
    this.#id = options.generateId ?? randomUUID;
    this.#fileDocument = options.fileDocument;
    for (const r of options.initial?.requests ?? []) this.#requests.set(r.id, clone(r));
    const highest = Math.max(0, ...[...this.#requests.values()].map((r) => Number(r.number.replace(/\D/g, "")) || 0));
    this.#sequence = Math.max(options.initial?.sequence ?? 0, highest);
  }

  #ts() {
    return this.#now().toISOString();
  }
  #save(r: ProposalRequest): ProposalRequest {
    r.updated_at = this.#ts();
    this.#requests.set(r.id, clone(r));
    this.onChange();
    return clone(r);
  }
  #getOrThrow(id: string): ProposalRequest {
    const r = this.#requests.get(id);
    if (!r) throw new ProposalError("not_found", `Proposal request ${id} not found.`);
    return clone(r);
  }

  /** The customer asks matched counsel to propose on an analysed matter. */
  async create(input: z.input<typeof CreateProposalRequestSchema>): Promise<ProposalRequest> {
    const data = parseOrThrow(CreateProposalRequestSchema, input, "create proposal request");
    const quote = await this.#escalation.getQuote(data.quote_id);
    if (!quote) throw new ProposalError("not_found", `Quote ${data.quote_id} not found.`);
    if (Date.parse(quote.valid_until) < this.#now().getTime()) throw new ProposalError("quote_expired", `Quote ${quote.id} has expired; run the analysis again for a new quote.`);
    if ([...this.#requests.values()].some((r) => r.quote.id === quote.id && r.status !== "withdrawn")) {
      throw new ProposalError("quote_used", `Proposals were already requested for quote ${quote.id}.`);
    }
    const matches = await this.#escalation.matchAttorneys({ country: quote.country, legal_area: quote.legal_area, service_level: quote.service_level, limit: 50 });
    const invited: AttorneyMatch[] = data.invite
      ? data.invite.map((id) => {
          const m = matches.find((x) => x.attorney.id === id);
          if (!m) throw new ProposalError("attorney_ineligible", `Attorney ${id} is not a match for this matter.`);
          return m;
        })
      : matches.slice(0, 3);
    if (!invited.length) throw new ProposalError("no_match", `No available attorney for ${quote.legal_area.replace(/_/g, " ")} in ${quote.country}.`);

    const ts = this.#ts();
    const request: ProposalRequest = {
      id: this.#id(),
      number: `PR-${String(++this.#sequence).padStart(4, "0")}`,
      status: "inviting",
      client: { id: data.client.id, name: data.client.name, entity: data.client.entity ?? null },
      title: data.title,
      question: data.question,
      quote,
      ai_context: (data.ai_context as AiContext | undefined) ?? null,
      analysis_summary: data.analysis_summary ?? null,
      sources: data.sources as TicketSource[],
      document: data.document ?? null,
      invitations: invited.map((m) => ({ attorney_id: m.attorney.id, attorney_name: m.attorney.name, score: m.score, reasons: m.reasons, status: "invited", proposal: null, decline_reason: null, updated_at: ts })),
      accepted_attorney_id: null,
      ticket_id: null,
      created_at: ts,
      updated_at: ts,
    };
    return this.#save(request);
  }

  async get(id: string): Promise<ProposalRequest | undefined> {
    const r = this.#requests.get(id);
    return r && clone(r);
  }

  async list(query: { client_id?: string; attorney_id?: string; status?: ProposalRequestStatus } = {}): Promise<ProposalRequest[]> {
    return [...this.#requests.values()]
      .filter((r) => (!query.client_id || r.client.id === query.client_id) && (!query.attorney_id || r.invitations.some((i) => i.attorney_id === query.attorney_id)) && (!query.status || r.status === query.status))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(clone);
  }

  #openInvitation(r: ProposalRequest, attorneyId: string): Invitation {
    if (r.status === "accepted" || r.status === "withdrawn") throw new ProposalError("invalid_transition", `${r.number} is ${r.status}.`);
    const inv = r.invitations.find((i) => i.attorney_id === attorneyId);
    if (!inv) throw new ProposalError("forbidden", `Attorney ${attorneyId} was not invited to ${r.number}.`);
    return inv;
  }

  /** An invited attorney proposes (or revises their proposal). */
  async submitProposal(requestId: string, input: z.input<typeof SubmitProposalSchema>): Promise<ProposalRequest> {
    const data = parseOrThrow(SubmitProposalSchema, input, "submit proposal");
    const r = this.#getOrThrow(requestId);
    const inv = this.#openInvitation(r, data.attorney_id);
    if (data.delivery_hours > r.quote.sla_hours) {
      throw new ProposalError("invalid_proposal", `Delivery must be within the fixed-fee SLA of ${r.quote.sla_hours} hours.`);
    }
    inv.status = "proposed";
    inv.proposal = { approach: data.approach, delivery_hours: data.delivery_hours, includes: data.includes, submitted_at: this.#ts() };
    inv.decline_reason = null;
    inv.updated_at = this.#ts();
    r.status = "proposals_received";
    return this.#save(r);
  }

  async decline(requestId: string, attorneyId: string, reason: string): Promise<ProposalRequest> {
    const r = this.#getOrThrow(requestId);
    const inv = this.#openInvitation(r, attorneyId);
    inv.status = "declined";
    inv.proposal = null;
    inv.decline_reason = reason.trim() || "Declined";
    inv.updated_at = this.#ts();
    if (!r.invitations.some((i) => i.status === "proposed")) r.status = "inviting";
    return this.#save(r);
  }

  /** The customer accepts one proposal: opens the matter with that attorney. */
  async accept(requestId: string, attorneyId: string, clientId: string): Promise<{ request: ProposalRequest; ticket: Ticket; vault_document_id: string | null }> {
    const r = this.#getOrThrow(requestId);
    if (r.client.id !== clientId) throw new ProposalError("forbidden", `Only ${r.client.name} can accept proposals on ${r.number}.`);
    const inv = this.#openInvitation(r, attorneyId);
    if (inv.status !== "proposed" || !inv.proposal) throw new ProposalError("invalid_transition", `${inv.attorney_name} has not submitted a proposal on ${r.number}.`);

    const filed = this.#fileDocument ? await this.#fileDocument(r) : null;
    let ticket: Ticket;
    try {
      ({ ticket } = await this.#escalation.createTicket({
        quote_id: r.quote.id,
        client: { id: r.client.id, name: r.client.name, ...(r.client.entity ? { entity: r.client.entity } : {}) },
        title: r.title,
        question: r.question,
        ...(r.ai_context ? { ai_context: r.ai_context } : {}),
        sources: r.sources,
        files: filed ? [filed.file as never] : [],
        auto_assign: false,
      }));
    } catch (error) {
      await filed?.remove();
      throw error;
    }
    ticket = await this.#escalation.assign(ticket.id, attorneyId, { role: "system", id: "proposal-desk" });
    const p = inv.proposal;
    ticket = await this.#escalation.addMessage(ticket.id, {
      author: { role: "system", id: "proposal-desk" },
      body: `Engaged on ${inv.attorney_name}'s proposal (${r.number}). Approach: ${p.approach} Promised delivery: within ${p.delivery_hours} hours.${p.includes.length ? ` Includes: ${p.includes.join("; ")}.` : ""}`,
    });

    for (const i of r.invitations) {
      if (i.attorney_id === attorneyId) i.status = "accepted";
      else if (i.status === "invited" || i.status === "proposed") i.status = "not_selected";
      i.updated_at = this.#ts();
    }
    r.status = "accepted";
    r.accepted_attorney_id = attorneyId;
    r.ticket_id = ticket.id;
    const saved = this.#save(r);
    return { request: saved, ticket, vault_document_id: filed ? String(filed.file.storage_ref).replace(/^vault:\/\//, "") : null };
  }

  async withdraw(requestId: string, clientId: string): Promise<ProposalRequest> {
    const r = this.#getOrThrow(requestId);
    if (r.client.id !== clientId) throw new ProposalError("forbidden", `Only ${r.client.name} can withdraw ${r.number}.`);
    if (r.status === "accepted" || r.status === "withdrawn") throw new ProposalError("invalid_transition", `${r.number} is ${r.status}.`);
    r.status = "withdrawn";
    for (const i of r.invitations) if (i.status === "invited" || i.status === "proposed") i.status = "not_selected";
    return this.#save(r);
  }

  /** Runs `fn` with another clock (used to give fixtures a realistic timeline). */
  async withClock<T>(clock: () => Date, fn: () => Promise<T>): Promise<T> {
    const saved = this.#now;
    this.#now = clock;
    try {
      return await fn();
    } finally {
      this.#now = saved;
    }
  }

  snapshot(): ProposalDeskSnapshot {
    return { requests: [...this.#requests.values()].map(clone), sequence: this.#sequence };
  }
}
