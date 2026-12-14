import { VaultRecordSchema, type VaultRecord } from "./schemas.js";

/**
 * Storage adapter. Async so a database or file-backed store can implement it later
 * without changing DocVault or its callers. Records passed in are already validated.
 */
export interface VaultStore {
  get(id: string): Promise<VaultRecord | undefined>;
  put(record: VaultRecord): Promise<void>;
  delete(id: string): Promise<boolean>;
  all(): Promise<VaultRecord[]>;
}

/** Map-backed store. Copies on the way in and out so callers can't mutate stored records. */
export class InMemoryVaultStore implements VaultStore {
  readonly #records = new Map<string, VaultRecord>();

  /** Optionally seed with records (e.g. from `snapshot()`); each is validated. */
  constructor(initial: unknown[] = []) {
    for (const raw of initial) {
      const record = VaultRecordSchema.parse(raw) as VaultRecord;
      this.#records.set(record.id, record);
    }
  }

  async get(id: string) {
    const r = this.#records.get(id);
    return r && structuredClone(r);
  }

  async put(record: VaultRecord) {
    this.#records.set(record.id, structuredClone(record));
  }

  async delete(id: string) {
    return this.#records.delete(id);
  }

  async all() {
    return [...this.#records.values()].map((r) => structuredClone(r));
  }

  /** Plain JSON-serialisable copy of every record. */
  snapshot(): VaultRecord[] {
    return [...this.#records.values()].map((r) => structuredClone(r));
  }
}
