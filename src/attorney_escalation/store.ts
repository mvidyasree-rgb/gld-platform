// Storage interfaces with in-memory defaults. Swap in a database by implementing them.

import { EscalationError, EscalationValidationError, parseOrThrow } from "./errors.js";
import { AttorneySchema, type Attorney, type AttorneyInput, type Quote, type Ticket, type TicketStatus } from "./schemas.js";

const clone = <T>(value: T): T => structuredClone(value);

export interface AttorneyDirectory {
  list(): Promise<Attorney[]>;
  get(id: string): Promise<Attorney | undefined>;
  /** Changes the attorney's open-ticket count by delta (never below zero). */
  adjustOpenTickets(id: string, delta: number): Promise<void>;
}

export class InMemoryAttorneyDirectory implements AttorneyDirectory {
  readonly #attorneys = new Map<string, Attorney>();

  constructor(attorneys: AttorneyInput[] = []) {
    attorneys.forEach((a, i) => this.#add(a, `attorneys.${i}`));
  }

  #add(input: AttorneyInput, label: string): Attorney {
    const attorney = parseOrThrow(AttorneySchema, input, label === "attorney" ? "attorney" : `attorney (${label})`);
    if (this.#attorneys.has(attorney.id)) {
      throw new EscalationValidationError("attorney", [{ path: "id", message: `duplicate attorney id "${attorney.id}"` }]);
    }
    this.#attorneys.set(attorney.id, attorney);
    return clone(attorney);
  }

  add(input: AttorneyInput): Attorney {
    return this.#add(input, "attorney");
  }

  async list(): Promise<Attorney[]> {
    return [...this.#attorneys.values()].map(clone);
  }

  async get(id: string): Promise<Attorney | undefined> {
    const a = this.#attorneys.get(id);
    return a && clone(a);
  }

  async adjustOpenTickets(id: string, delta: number): Promise<void> {
    const a = this.#attorneys.get(id);
    if (!a) throw new EscalationError("not_found", `Attorney ${id} not found.`);
    a.availability.open_tickets = Math.max(0, a.availability.open_tickets + delta);
  }
}

export interface StoredQuote {
  quote: Quote;
  used_by_ticket: string | null;
}

export interface TicketQuery {
  status?: TicketStatus | TicketStatus[];
  attorney_id?: string;
  client_id?: string;
}

export interface TicketStore {
  saveQuote(quote: StoredQuote): Promise<void>;
  getQuote(id: string): Promise<StoredQuote | undefined>;
  save(ticket: Ticket): Promise<void>;
  get(id: string): Promise<Ticket | undefined>;
  list(query?: TicketQuery): Promise<Ticket[]>;
  /** Next sequence number for human-readable ticket numbers. */
  nextNumber(): Promise<number>;
}

export class InMemoryTicketStore implements TicketStore {
  readonly #tickets = new Map<string, Ticket>();
  readonly #quotes = new Map<string, StoredQuote>();
  #sequence = 0;

  async saveQuote(quote: StoredQuote) {
    this.#quotes.set(quote.quote.id, clone(quote));
  }
  async getQuote(id: string) {
    const q = this.#quotes.get(id);
    return q && clone(q);
  }
  async save(ticket: Ticket) {
    this.#tickets.set(ticket.id, clone(ticket));
  }
  async get(id: string) {
    const t = this.#tickets.get(id);
    return t && clone(t);
  }
  async list(query: TicketQuery = {}) {
    const statuses = query.status === undefined ? null : [query.status].flat();
    return [...this.#tickets.values()]
      .filter((t) => (!statuses || statuses.includes(t.status)) && (!query.attorney_id || t.attorney_id === query.attorney_id) && (!query.client_id || t.client.id === query.client_id))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.number.localeCompare(b.number))
      .map(clone);
  }
  async nextNumber() {
    return ++this.#sequence;
  }
}
