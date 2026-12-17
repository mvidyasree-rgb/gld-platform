// One-off cleanup of plain-text document copies left in doc_vault by uploads made before the
// vault was encrypted (stakeholder decision, 2026-12-17: the product is not live, delete them).
//
// What it changes, and only this:
//  - a doc_vault record written before encryption (no `sealed` field) that is the search record of
//    a GLD document (documents.vault_record_id) loses its `content` field, when that text is exactly
//    the document's encrypted original (decrypted and compared, sha256 checked). The original stays
//    in `documents.content_enc`; the record itself (id, title, dates, tags, deadlines) stays.
//  - any other free text left unencrypted in such a record (question, advice, summary, or a copy
//    that differs from the original) is NOT deleted: it is encrypted in place, like new records.
// Nothing else is touched: no document, user, ticket or audit row is deleted or rewritten.
//
// Safety: it refuses to change anything unless every document decrypts and matches its checksum and
// every already-encrypted record decrypts, with the keys given. After applying it checks again that
// every document opens, every record reads back, and no record id was lost. Reports counts and ids
// only, never content.

import { createHash } from "node:crypto";
import { SqliteVaultStore, type GldDatabase } from "../db.js";
import type { Secrets } from "../secrets.js";
import type { GldDocument } from "../model.js";
import type { VaultRecord } from "../../doc_vault/index.js";

const SEALED_FIELDS = ["content", "question", "advice", "summary"] as const;

export interface PlaintextCleanupReport {
  applied: boolean;
  documents: number;
  /** Documents whose encrypted original decrypts and matches its sha256. */
  documents_ok: number;
  vault_records: number;
  /** Records already encrypted (left as they are). */
  already_encrypted: number;
  /** Records still holding free text in plain text before the cleanup. */
  plaintext_records: number;
  /** Plain-text document copies removed (identical to the encrypted original). */
  copies_removed: number;
  /** Records whose remaining free text was encrypted in place (nothing deleted). */
  encrypted_in_place: number;
  /** Notes per record id, e.g. a copy kept (encrypted) because it differs from the original. */
  notes: { id: string; note: string }[];
}

export class CleanupRefused extends Error {}

interface Row {
  id: string;
  data: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function checkDocuments(docs: GldDocument[], secrets: Secrets): Map<string, string> {
  const texts = new Map<string, string>();
  const bad: string[] = [];
  for (const d of docs) {
    try {
      const text = secrets.decrypt(d.content_enc);
      if (sha(text) !== d.sha256) bad.push(`${d.id} (checksum mismatch)`);
      else texts.set(d.id, text);
    } catch {
      bad.push(`${d.id} (cannot be decrypted)`);
    }
  }
  if (bad.length) throw new CleanupRefused(`Refused: ${bad.length} document(s) cannot be opened with these keys, so the cleanup cannot be proven safe: ${bad.slice(0, 10).join(", ")}`);
  return texts;
}

/**
 * Plans (apply=false, the default) or applies the cleanup. `docs` are the GLD documents
 * (platform.vault.docs.list()). Throws CleanupRefused, changing nothing, when safety cannot be shown.
 */
export async function plaintextCleanup(db: GldDatabase, secrets: Secrets, docs: GldDocument[], apply = false): Promise<PlaintextCleanupReport> {
  const texts = checkDocuments(docs, secrets);
  const byRecord = new Map(docs.filter((d) => d.vault_record_id).map((d) => [d.vault_record_id!, d]));
  const rows = db.db.prepare("SELECT id, data FROM vault_records").all() as unknown as Row[];
  const report: PlaintextCleanupReport = { applied: false, documents: docs.length, documents_ok: texts.size, vault_records: rows.length, already_encrypted: 0, plaintext_records: 0, copies_removed: 0, encrypted_in_place: 0, notes: [] };

  const updates: VaultRecord[] = [];
  for (const row of rows) {
    const rec = JSON.parse(row.data) as Record<string, unknown>;
    if (typeof rec.sealed === "string") {
      try {
        secrets.decrypt(rec.sealed);
      } catch {
        throw new CleanupRefused(`Refused: encrypted doc_vault record ${row.id} cannot be decrypted with these keys.`);
      }
      report.already_encrypted++;
      continue;
    }
    if (!SEALED_FIELDS.some((k) => typeof rec[k] === "string")) continue;
    report.plaintext_records++;
    const next: Record<string, unknown> = { ...rec };
    const doc = byRecord.get(row.id);
    if (typeof rec.content === "string" && doc) {
      if (texts.get(doc.id) === rec.content) {
        delete next.content;
        report.copies_removed++;
      } else report.notes.push({ id: row.id, note: "copy differs from the encrypted original: kept, encrypted instead of deleted" });
    } else if (typeof rec.content === "string") report.notes.push({ id: row.id, note: "no GLD document refers to it: content kept, encrypted instead of deleted" });
    if (SEALED_FIELDS.some((k) => typeof next[k] === "string")) report.encrypted_in_place++;
    updates.push(next as unknown as VaultRecord);
  }
  if (!apply || !updates.length) return { ...report, applied: apply };

  const store = new SqliteVaultStore(db, secrets);
  const ids = rows.map((r) => r.id).sort();
  db.db.exec("BEGIN");
  try {
    for (const u of updates) await store.put(u);
    db.db.exec("COMMIT");
  } catch (e) {
    db.db.exec("ROLLBACK");
    throw e;
  }
  // Verify: same record ids, every record reads back, no plain text left, documents still open.
  const after = db.db.prepare("SELECT id, data FROM vault_records").all() as unknown as Row[];
  if (after.map((r) => r.id).sort().join() !== ids.join()) throw new Error("Verification failed: doc_vault record ids changed. Restore the backup.");
  for (const r of after) {
    const rec = JSON.parse(r.data) as Record<string, unknown>;
    if (SEALED_FIELDS.some((k) => typeof rec[k] === "string")) throw new Error(`Verification failed: record ${r.id} still holds plain text. Restore the backup.`);
    if (!(await store.get(r.id))) throw new Error(`Verification failed: record ${r.id} cannot be read. Restore the backup.`);
  }
  checkDocuments(docs, secrets);
  // Remove the old plain text from free pages and the write-ahead log.
  db.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.db.exec("VACUUM");
  db.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  return { ...report, applied: true };
}
