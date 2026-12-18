// GLD persistence: SQLite through Node's built-in `node:sqlite` (no extra dependency).
//
// Each entity is a table of JSON documents with a few indexed columns used for scoping
// and filtering (organisation, owner, status, reference). The existing modules' store
// interfaces (TicketStore for attorney_escalation, VaultStore for doc_vault) are
// implemented on the same database, so those modules are reused unchanged.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { StoredQuote, Ticket, TicketQuery, TicketStore } from "../attorney_escalation/index.js";
import type { VaultRecord, VaultStore } from "../doc_vault/index.js";

export const TABLES = [
  "organisations",
  "users",
  "sessions",
  "subscriptions",
  "matters",
  "documents",
  "ai_runs",
  "attorney_profiles",
  "esc_attorneys",
  "rate_cards",
  "quotes",
  "payments",
  "tickets",
  "disputes",
  "notifications",
  "audit_logs",
  "playbooks",
  "password_resets",
  "reset_requests",
  "source_watch",
  "source_feedback",
  // stores of the reused modules
  "esc_tickets",
  "esc_quotes",
  "vault_records",
] as const;
export type TableName = (typeof TABLES)[number];

/** Indexed columns for a row; everything else lives in the JSON `data` column. */
export interface RowIndex {
  org_id?: string | null;
  owner_id?: string | null;
  status?: string | null;
  ref?: string | null;
}

export class GldDatabase {
  readonly db: DatabaseSync;
  readonly file: string;

  constructor(file = ":memory:") {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    for (const t of TABLES) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${t} (
        id TEXT PRIMARY KEY, org_id TEXT, owner_id TEXT, status TEXT, ref TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS ${t}_org ON ${t}(org_id); CREATE INDEX IF NOT EXISTS ${t}_ref ON ${t}(ref); CREATE INDEX IF NOT EXISTS ${t}_owner ON ${t}(owner_id)`);
    }
    const version = this.meta("schema_version");
    if (!version) this.setMeta("schema_version", "1");
  }

  meta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }
  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }
  /** Atomically increments a named counter and returns the new value. */
  next(counter: string): number {
    const n = Number(this.meta(`seq:${counter}`) ?? "0") + 1;
    this.setMeta(`seq:${counter}`, String(n));
    return n;
  }

  table<T extends { id: string }>(name: TableName, index: (row: T) => RowIndex = () => ({})): Repo<T> {
    return new Repo<T>(this.db, name, index);
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}

export interface ListQuery extends RowIndex {
  limit?: number;
}

/** A table of JSON documents. Returns copies, so callers can't change stored rows by accident. */
export class Repo<T extends { id: string }> {
  constructor(
    private readonly db: DatabaseSync,
    readonly name: TableName,
    private readonly index: (row: T) => RowIndex,
  ) {}

  put(row: T, now = new Date().toISOString()): T {
    const idx = this.index(row);
    const existing = this.db.prepare(`SELECT created_at FROM ${this.name} WHERE id = ?`).get(row.id) as { created_at: string } | undefined;
    this.db
      .prepare(`INSERT INTO ${this.name} (id, org_id, owner_id, status, ref, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET org_id = excluded.org_id, owner_id = excluded.owner_id, status = excluded.status, ref = excluded.ref, updated_at = excluded.updated_at, data = excluded.data`)
      .run(row.id, idx.org_id ?? null, idx.owner_id ?? null, idx.status ?? null, idx.ref ?? null, existing?.created_at ?? now, now, JSON.stringify(row));
    return structuredClone(row);
  }

  get(id: string): T | undefined {
    const row = this.db.prepare(`SELECT data FROM ${this.name} WHERE id = ?`).get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }

  list(query: ListQuery = {}): T[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    for (const key of ["org_id", "owner_id", "status", "ref"] as const) {
      const v = query[key];
      if (v !== undefined && v !== null) {
        where.push(`${key} = ?`);
        args.push(v);
      }
    }
    const sql = `SELECT data FROM ${this.name}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at, rowid${query.limit ? " LIMIT ?" : ""}`;
    if (query.limit) args.push(query.limit);
    return (this.db.prepare(sql).all(...args) as { data: string }[]).map((r) => JSON.parse(r.data) as T);
  }

  count(query: RowIndex = {}): number {
    return this.list(query).length;
  }

  delete(id: string): boolean {
    return Number(this.db.prepare(`DELETE FROM ${this.name} WHERE id = ?`).run(id).changes) > 0;
  }
}

/** attorney_escalation's TicketStore on SQLite. */
export class SqliteTicketStore implements TicketStore {
  readonly #tickets: Repo<Ticket>;
  readonly #quotes: Repo<StoredQuote & { id: string }>;
  constructor(private readonly gdb: GldDatabase) {
    this.#tickets = gdb.table<Ticket>("esc_tickets", (t) => ({ status: t.status, owner_id: t.attorney_id, ref: t.client.id }));
    this.#quotes = gdb.table<StoredQuote & { id: string }>("esc_quotes", (q) => ({ ref: q.used_by_ticket }));
  }
  async saveQuote(quote: StoredQuote): Promise<void> {
    this.#quotes.put({ ...quote, id: quote.quote.id });
  }
  async getQuote(id: string): Promise<StoredQuote | undefined> {
    const q = this.#quotes.get(id);
    if (!q) return undefined;
    const { id: _id, ...rest } = q;
    return rest as StoredQuote;
  }
  async save(ticket: Ticket): Promise<void> {
    this.#tickets.put(ticket);
  }
  async get(id: string): Promise<Ticket | undefined> {
    return this.#tickets.get(id);
  }
  async list(query: TicketQuery = {}): Promise<Ticket[]> {
    return this.#tickets
      .list()
      .filter((t) => (!query.status || (Array.isArray(query.status) ? query.status.includes(t.status) : t.status === query.status)) && (!query.client_id || t.client.id === query.client_id) && (!query.attorney_id || t.attorney_id === query.attorney_id))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async nextNumber(): Promise<number> {
    return this.gdb.next("esc_ticket");
  }
}

/** Encrypts and decrypts strings at rest (Secrets: AES-256-GCM with the document key). */
export interface FieldCipher {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
}

/** Free-text fields of doc_vault records that may hold client content (document text, opinions). */
const SEALED_FIELDS = ["content", "question", "advice", "summary"] as const;

/**
 * doc_vault's VaultStore on SQLite. Org scoping is applied by the GLD vault service.
 *
 * With a cipher, a record's free-text fields are written as one encrypted `sealed` field and are
 * decrypted on read, so no client text is stored in plain text. Rows written before encryption
 * (no `sealed` field) are read as they are; nothing is migrated or deleted.
 */
export class SqliteVaultStore implements VaultStore {
  readonly #records: Repo<VaultRecord>;
  readonly #cipher: FieldCipher | null;
  constructor(gdb: GldDatabase, cipher: FieldCipher | null = null) {
    this.#records = gdb.table<VaultRecord>("vault_records", (r) => ({ ref: r.entity }));
    this.#cipher = cipher;
  }
  #seal(record: VaultRecord): VaultRecord {
    if (!this.#cipher) return record;
    const rest: Record<string, unknown> = { ...record };
    const secret: Record<string, string> = {};
    for (const k of SEALED_FIELDS) {
      if (typeof rest[k] === "string") {
        secret[k] = rest[k] as string;
        delete rest[k];
      }
    }
    if (!Object.keys(secret).length) return record;
    return { ...rest, sealed: this.#cipher.encrypt(JSON.stringify(secret)) } as unknown as VaultRecord;
  }
  #open(row: VaultRecord | undefined): VaultRecord | undefined {
    const sealed = (row as { sealed?: unknown } | undefined)?.sealed;
    if (!row || typeof sealed !== "string") return row;
    if (!this.#cipher) throw new Error("This vault record is encrypted and no document key is configured.");
    const { sealed: _s, ...rest } = row as VaultRecord & { sealed: string };
    return { ...rest, ...(JSON.parse(this.#cipher.decrypt(sealed)) as Record<string, string>) } as VaultRecord;
  }
  async get(id: string) {
    return this.#open(this.#records.get(id));
  }
  async put(record: VaultRecord) {
    this.#records.put(this.#seal(record));
  }
  async delete(id: string) {
    return this.#records.delete(id);
  }
  /** Every record. One that cannot be decrypted (e.g. a changed key) is left out, so it cannot break
   * every organisation's record; only its id is logged, never its content. */
  async all() {
    const out: VaultRecord[] = [];
    for (const r of this.#records.list()) {
      try {
        out.push(this.#open(r)!);
      } catch {
        console.error(`doc_vault record ${r.id} could not be decrypted and was skipped.`);
      }
    }
    return out;
  }
}
