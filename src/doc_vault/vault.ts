import { randomUUID } from "node:crypto";
import type { ZodType } from "zod";
import { VaultNotFoundError, VaultValidationError } from "./errors.js";
import { findDeadlines, runQuery, type ScoredRecord } from "./query.js";
import {
  AdviceInputSchema,
  DeadlineQuerySchema,
  DocumentInputSchema,
  VaultQuerySchema,
  type AdviceInput,
  type DeadlineQueryInput,
  type DocumentInput,
  type IsoDate,
  type UpcomingDeadline,
  type VaultAdvice,
  type VaultDocument,
  type VaultQueryInput,
  type VaultRecord,
} from "./schemas.js";
import { InMemoryVaultStore, type VaultStore } from "./store.js";

export interface DocVaultOptions {
  store?: VaultStore;
  /** Clock, injectable for tests. "Today" is the UTC date of this value. */
  now?: () => Date;
  generateId?: () => string;
}

export type DocumentPatch = Partial<DocumentInput>;
export type AdvicePatch = Partial<AdviceInput>;

function validate<T>(schema: ZodType<T>, input: unknown, operation: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new VaultValidationError(operation, result.error);
  return result.data;
}

/** Fields the caller may not set or change through add/update. */
function editableFields<R extends VaultRecord>(record: R) {
  const { id: _id, kind: _kind, created_at: _c, updated_at: _u, ...rest } = record;
  return rest;
}

/**
 * Phase 2 document and advice vault. Validates every write with zod, delegates
 * storage to a VaultStore, and offers filtered/keyword queries and deadline lookups.
 */
export class DocVault {
  readonly #store: VaultStore;
  readonly #now: () => Date;
  readonly #generateId: () => string;

  constructor(options: DocVaultOptions = {}) {
    this.#store = options.store ?? new InMemoryVaultStore();
    this.#now = options.now ?? (() => new Date());
    this.#generateId = options.generateId ?? randomUUID;
  }

  /** Today's date (UTC) according to the vault's clock. */
  today(): IsoDate {
    return this.#now().toISOString().slice(0, 10);
  }

  async addDocument(input: DocumentInput): Promise<VaultDocument> {
    const data = validate(DocumentInputSchema, input, "document");
    const ts = this.#now().toISOString();
    const record: VaultDocument = { kind: "document", id: this.#generateId(), created_at: ts, updated_at: ts, ...data };
    await this.#store.put(record);
    return record;
  }

  async addAdvice(input: AdviceInput): Promise<VaultAdvice> {
    const data = validate(AdviceInputSchema, input, "advice");
    const ts = this.#now().toISOString();
    const record: VaultAdvice = { kind: "advice", id: this.#generateId(), created_at: ts, updated_at: ts, ...data };
    await this.#store.put(record);
    return record;
  }

  get(id: string): Promise<VaultRecord | undefined> {
    return this.#store.get(id);
  }

  async getOrThrow(id: string): Promise<VaultRecord> {
    const record = await this.#store.get(id);
    if (!record) throw new VaultNotFoundError(id);
    return record;
  }

  /**
   * Merges `patch` over the record's current fields and re-validates the result.
   * `id`, `kind` and `created_at` cannot be changed; unknown fields are rejected.
   */
  async update(id: string, patch: DocumentPatch | AdvicePatch): Promise<VaultRecord> {
    const existing = await this.getOrThrow(id);
    const merged = { ...editableFields(existing), ...patch };
    const updated_at = this.#now().toISOString();

    const record: VaultRecord =
      existing.kind === "document"
        ? { kind: "document", id, created_at: existing.created_at, updated_at, ...validate(DocumentInputSchema, merged, "document update") }
        : { kind: "advice", id, created_at: existing.created_at, updated_at, ...validate(AdviceInputSchema, merged, "advice update") };
    await this.#store.put(record);
    return record;
  }

  remove(id: string): Promise<boolean> {
    return this.#store.delete(id);
  }

  /** Filtered/keyword search with relevance scores. */
  async search(query: VaultQueryInput = {}): Promise<ScoredRecord[]> {
    const q = validate(VaultQuerySchema, query, "query");
    return runQuery(await this.#store.all(), q);
  }

  /** Filtered/keyword search returning records only. */
  async query(query: VaultQueryInput = {}): Promise<VaultRecord[]> {
    return (await this.search(query)).map((r) => r.record);
  }

  async documents(query: Omit<VaultQueryInput, "kind" | "source_type"> = {}): Promise<VaultDocument[]> {
    return (await this.query({ ...query, kind: "document" })) as VaultDocument[];
  }

  async advice(query: Omit<VaultQueryInput, "kind" | "doc_type"> = {}): Promise<VaultAdvice[]> {
    return (await this.query({ ...query, kind: "advice" })) as VaultAdvice[];
  }

  /** Deadlines and expiry dates in the window (default: next 30 days from today), soonest first. */
  async upcomingDeadlines(query: DeadlineQueryInput = {}): Promise<UpcomingDeadline[]> {
    const q = validate(DeadlineQuerySchema, query, "deadline query");
    return findDeadlines(await this.#store.all(), { ...q, from: q.from ?? this.today() });
  }
}
