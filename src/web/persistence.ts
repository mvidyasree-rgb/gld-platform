// Optional JSON file persistence for the web workspace.
//
// Each store below implements a module's existing storage interface (VaultStore,
// TicketStore, AttorneyDirectory) or extends its in-memory class (the source library),
// and reports every change. A JsonFilePersistence then writes one snapshot of the whole
// workspace to disk. The modules themselves are unchanged and know nothing about files.

import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import {
  InMemoryAttorneyDirectory,
  type Attorney,
  type AttorneyDirectory,
  type AttorneyInput,
  type StoredQuote,
  type Ticket,
  type TicketQuery,
  type TicketStore,
} from "../attorney_escalation/index.js";
import { InMemoryVaultStore, type VaultRecord, type VaultStore } from "../doc_vault/index.js";
import { InMemorySourceLibrary, type LegalSource, type LegalSourceInput } from "../research/index.js";

const clone = <T>(value: T): T => structuredClone(value);
type OnChange = () => void;

// ---------------------------------------------------------------- stores that report changes

/** A VaultStore that delegates to another store and reports every write. */
export class ObservedVaultStore implements VaultStore {
  constructor(
    private readonly inner: VaultStore,
    private readonly onChange: OnChange,
  ) {}
  get(id: string) {
    return this.inner.get(id);
  }
  all() {
    return this.inner.all();
  }
  async put(record: VaultRecord) {
    await this.inner.put(record);
    this.onChange();
  }
  async delete(id: string) {
    const deleted = await this.inner.delete(id);
    if (deleted) this.onChange();
    return deleted;
  }
}

/** The in-memory source library, reporting each added source. */
export class ObservedSourceLibrary extends InMemorySourceLibrary {
  onChange: OnChange = () => {};
  override add(input: LegalSourceInput): LegalSource {
    const source = super.add(input);
    this.onChange();
    return source;
  }
}

/** An AttorneyDirectory that delegates to another one and reports workload changes. */
export class ObservedAttorneyDirectory implements AttorneyDirectory {
  constructor(
    private readonly inner: AttorneyDirectory,
    private readonly onChange: OnChange,
  ) {}
  list() {
    return this.inner.list();
  }
  get(id: string) {
    return this.inner.get(id);
  }
  async adjustOpenTickets(id: string, delta: number) {
    await this.inner.adjustOpenTickets(id, delta);
    this.onChange();
  }
}

export interface TicketStoreSnapshot {
  tickets: Ticket[];
  quotes: StoredQuote[];
  sequence: number;
}

/**
 * Map-backed TicketStore (same behaviour as InMemoryTicketStore) that can start from a
 * snapshot, export one, and report every write.
 */
export class SnapshotTicketStore implements TicketStore {
  readonly #tickets = new Map<string, Ticket>();
  readonly #quotes = new Map<string, StoredQuote>();
  #sequence: number;
  onChange: OnChange = () => {};

  constructor(initial: Partial<TicketStoreSnapshot> = {}) {
    for (const t of initial.tickets ?? []) this.#tickets.set(t.id, clone(t));
    for (const q of initial.quotes ?? []) this.#quotes.set(q.quote.id, clone(q));
    // Never reuse a ticket number, even if the stored sequence is missing or too low.
    const highest = Math.max(0, ...[...this.#tickets.values()].map((t) => Number(t.number.replace(/\D/g, "")) || 0));
    this.#sequence = Math.max(initial.sequence ?? 0, highest);
  }

  async saveQuote(quote: StoredQuote) {
    this.#quotes.set(quote.quote.id, clone(quote));
    this.onChange();
  }
  async getQuote(id: string) {
    const q = this.#quotes.get(id);
    return q && clone(q);
  }
  async save(ticket: Ticket) {
    this.#tickets.set(ticket.id, clone(ticket));
    this.onChange();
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
    this.#sequence += 1;
    this.onChange();
    return this.#sequence;
  }
  snapshot(): TicketStoreSnapshot {
    return { tickets: [...this.#tickets.values()].map(clone), quotes: [...this.#quotes.values()].map(clone), sequence: this.#sequence };
  }
}

// ---------------------------------------------------------------- the snapshot file

export const SNAPSHOT_FORMAT = "gld-workspace";
export const SNAPSHOT_VERSION = 1;

/**
 * File layout. Records, sources and attorneys are fully re-validated by their modules'
 * own schemas when loaded; tickets and quotes are checked for their identifying fields.
 */
export const WorkspaceSnapshotSchema = z.object({
  format: z.literal(SNAPSHOT_FORMAT),
  version: z.literal(SNAPSHOT_VERSION),
  saved_at: z.string(),
  fixtures: z.string(),
  vault: z.array(z.unknown()),
  sources: z.array(z.unknown()),
  attorneys: z.array(z.unknown()),
  tickets: z.array(z.looseObject({ id: z.string().min(1), number: z.string().min(1), status: z.string(), client: z.looseObject({ id: z.string() }) })),
  quotes: z.array(z.looseObject({ quote: z.looseObject({ id: z.string().min(1) }), used_by_ticket: z.string().nullable() })),
  ticket_sequence: z.number().int().min(0),
  // Added with the proposal desk; files saved before it load with none.
  proposals: z.array(z.looseObject({ id: z.string().min(1), number: z.string().min(1), status: z.string() })).default([]),
  proposal_sequence: z.number().int().min(0).default(0),
});
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;

export class SnapshotFileError extends Error {
  constructor(
    readonly file: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`${file}: ${message}`, options);
    this.name = "SnapshotFileError";
  }
}

/** Reads and checks a snapshot file. Returns null when the file does not exist. */
export function readSnapshot(file: string): WorkspaceSnapshot | null {
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new SnapshotFileError(file, "is not valid JSON. Fix or delete the file to start again from the fixtures.", { cause: error });
  }
  const parsed = WorkspaceSnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new SnapshotFileError(file, `is not a workspace snapshot (${issue.path.join(".") || "root"}: ${issue.message}). Fix or delete the file to start again from the fixtures.`);
  }
  return parsed.data;
}

/** Builds the stores from a snapshot, validating each item with its module's schema. */
export function restoreStores(file: string, snapshot: WorkspaceSnapshot) {
  try {
    return {
      vaultStore: new InMemoryVaultStore(snapshot.vault),
      sources: snapshot.sources as LegalSourceInput[],
      attorneys: snapshot.attorneys as AttorneyInput[],
      tickets: new SnapshotTicketStore({ tickets: snapshot.tickets as unknown as Ticket[], quotes: snapshot.quotes as unknown as StoredQuote[], sequence: snapshot.ticket_sequence }),
    };
  } catch (error) {
    throw new SnapshotFileError(file, `contains invalid data: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export interface PersistenceStatus {
  file: string;
  /** "loaded" when the workspace came from the file, "created" when it was seeded and then saved. */
  origin: "loaded" | "created";
  saves: number;
  last_saved_at: string | null;
  last_error: string | null;
}

/**
 * Writes workspace snapshots to one JSON file. Changes are coalesced: while a write is in
 * progress, further changes mark the workspace dirty and trigger one more write. Each
 * write goes to a temporary file that is then renamed over the target, so a crash never
 * leaves a half-written snapshot.
 */
export class JsonFilePersistence {
  readonly file: string;
  readonly status: PersistenceStatus;
  #collect: (() => Promise<WorkspaceSnapshot>) | null = null;
  #dirty = false;
  #running: Promise<void> | null = null;

  constructor(file: string, origin: PersistenceStatus["origin"]) {
    this.file = resolve(file);
    this.status = { file: this.file, origin, saves: 0, last_saved_at: null, last_error: null };
  }

  /** Sets how a snapshot is gathered. Changes reported before this are saved once it is set. */
  attach(collect: () => Promise<WorkspaceSnapshot>) {
    this.#collect = collect;
  }

  /** Call after every change. */
  readonly changed = (): void => {
    this.#dirty = true;
    if (this.#collect && !this.#running) this.#running = this.#drain();
  };

  async #drain(): Promise<void> {
    try {
      while (this.#dirty && this.#collect) {
        this.#dirty = false;
        try {
          this.#write(await this.#collect());
          this.status.last_error = null;
        } catch (error) {
          this.status.last_error = error instanceof Error ? error.message : String(error);
          console.error(`Could not save the workspace to ${this.file}:`, error);
        }
      }
    } finally {
      this.#running = null;
    }
  }

  #write(snapshot: WorkspaceSnapshot) {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    renameSync(tmp, this.file);
    this.status.saves += 1;
    this.status.last_saved_at = snapshot.saved_at;
  }

  /** Resolves once every reported change has been written. */
  async flush(): Promise<void> {
    if (this.#dirty && this.#collect && !this.#running) this.#running = this.#drain();
    while (this.#running) await this.#running;
  }
}

/** Gathers a snapshot from the live stores. */
export async function collectSnapshot(parts: {
  now: () => Date;
  fixtures: string;
  vaultStore: VaultStore;
  sources: InMemorySourceLibrary;
  attorneys: AttorneyDirectory;
  tickets: SnapshotTicketStore;
  proposals?: () => { requests: unknown[]; sequence: number };
}): Promise<WorkspaceSnapshot> {
  const tickets = parts.tickets.snapshot();
  const proposals = parts.proposals?.() ?? { requests: [], sequence: 0 };
  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    saved_at: parts.now().toISOString(),
    fixtures: parts.fixtures,
    vault: await parts.vaultStore.all(),
    sources: parts.sources.all(),
    attorneys: (await parts.attorneys.list()) satisfies Attorney[],
    tickets: tickets.tickets as unknown as WorkspaceSnapshot["tickets"],
    quotes: tickets.quotes as unknown as WorkspaceSnapshot["quotes"],
    ticket_sequence: tickets.sequence,
    proposals: proposals.requests as WorkspaceSnapshot["proposals"],
    proposal_sequence: proposals.sequence,
  };
}

/** The attorney directory used by the workspace: in memory, reporting workload changes. */
export function observedDirectory(attorneys: AttorneyInput[], onChange: OnChange): ObservedAttorneyDirectory {
  return new ObservedAttorneyDirectory(new InMemoryAttorneyDirectory(attorneys), onChange);
}
