// Removes test matters, and everything that belongs to them, from a GLD database: the matter, its
// documents (with their encrypted content), AI runs, quotes, tickets with their escalation records,
// payments, disputes, lawyer source feedback, doc_vault advice records and the notifications that
// link to them. The audit log is kept (it is the record of what happened), and the purge itself is
// added to it.
//
// Safety: only matters of an organisation whose every user has an @example.com address (the
// synthetic QA accounts) can be removed; anything else is refused before a row is touched. The
// command in scripts/gld-purge-test-matters.ts takes and checks a backup first.

import { systemCtx } from "../core.js";
import type { Platform } from "../platform.js";

export class PurgeRefused extends Error {}

export interface PurgePlan {
  org_id: string;
  organisation: string;
  matters: string[];
  /** Rows to remove (or removed), by table. */
  rows: Record<string, number>;
  applied: boolean;
}

const TEST_EMAIL = /@example\.com$/i;

/**
 * Plans (and with `apply`, performs) the removal of the given matter numbers, which must all belong
 * to the organisation of `customerEmail`, a synthetic test organisation.
 */
export function purgeTestMatters(p: Platform, customerEmail: string, numbers: string[], apply = false): PurgePlan {
  const sql = p.db.db;
  const user = p.auth.findByEmail(customerEmail);
  if (!user || user.role !== "customer" || !user.org_id) throw new PurgeRefused(`No customer account ${customerEmail}.`);
  if (!TEST_EMAIL.test(customerEmail)) throw new PurgeRefused(`${customerEmail} is not a test account (@example.com).`);
  const orgId = user.org_id;
  const people = p.auth.listUsers({ org_id: orgId });
  const real = people.filter((u) => !TEST_EMAIL.test(u.email));
  if (real.length) throw new PurgeRefused(`The organisation has users who are not test accounts (${real.length}); refusing.`);
  if (!numbers.length) throw new PurgeRefused("No matter numbers given.");

  const matters = numbers.map((n) => {
    const row = sql.prepare("SELECT id, org_id FROM matters WHERE ref = ?").get(n) as { id: string; org_id: string } | undefined;
    if (!row) throw new PurgeRefused(`Matter ${n} not found.`);
    if (row.org_id !== orgId) throw new PurgeRefused(`Matter ${n} belongs to another organisation; refusing.`);
    return row.id;
  });

  // Collect every row that belongs to these matters.
  const ids: Record<string, Set<string>> = {};
  const add = (table: string, id: string | null | undefined) => { if (id) (ids[table] ??= new Set()).add(id); };
  const byRef = (table: string, ref: string) => (sql.prepare(`SELECT id, data FROM ${table} WHERE ref = ?`).all(ref) as { id: string; data: string }[]).map((r) => ({ id: r.id, data: JSON.parse(r.data) as Record<string, any> }));
  const linked = new Set<string>(matters);
  for (const m of matters) {
    add("matters", m);
    for (const d of byRef("documents", m)) { add("documents", d.id); add("vault_records", d.data.vault_record_id); linked.add(d.id); }
    for (const r of byRef("ai_runs", m)) add("ai_runs", r.id);
    for (const q of byRef("quotes", m)) add("quotes", q.id);
    for (const t of byRef("tickets", m)) {
      add("tickets", t.id);
      linked.add(t.id);
      for (const x of byRef("payments", t.id)) add("payments", x.id);
      for (const x of byRef("disputes", t.id)) add("disputes", x.id);
      for (const x of byRef("source_feedback", t.id)) add("source_feedback", x.id);
      const esc = t.data.esc_ticket_id as string | null;
      if (esc) {
        const e = sql.prepare("SELECT data FROM esc_tickets WHERE id = ?").get(esc) as { data: string } | undefined;
        add("esc_tickets", esc);
        for (const r of (e ? (JSON.parse(e.data).post_resolution ?? []) : []) as { record_id?: string | null }[]) add("vault_records", r.record_id);
        for (const x of byRef("esc_quotes", esc)) add("esc_quotes", x.id);
      }
    }
  }
  // Notifications for the organisation's users and admins that link to one of these matters or tickets.
  for (const n of sql.prepare("SELECT id, data FROM notifications").all() as { id: string; data: string }[]) {
    const link = String((JSON.parse(n.data) as { link?: string }).link ?? "");
    if ([...linked].some((id) => link.includes(id))) add("notifications", n.id);
  }

  const rows = Object.fromEntries(Object.entries(ids).map(([t, s]) => [t, s.size]));
  if (apply) {
    sql.exec("BEGIN");
    try {
      for (const [table, set] of Object.entries(ids)) for (const id of set) sql.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      sql.exec("COMMIT");
    } catch (e) {
      sql.exec("ROLLBACK");
      throw e;
    }
    // Verify nothing is left.
    for (const [table, set] of Object.entries(ids)) for (const id of set) if (sql.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw new Error(`Verification failed: ${table} ${id} is still there. Restore the backup.`);
    p.audit.record(systemCtx, "platform.test_matters_purged", { type: "platform", id: orgId, label: p.orgs.get(orgId)?.name ?? orgId }, `Test matters removed: ${numbers.join(", ")} (${Object.entries(rows).map(([t, n]) => `${t} ${n}`).join(", ")}). Audit log kept.`, orgId);
  }
  return { org_id: orgId, organisation: p.orgs.get(orgId)?.name ?? orgId, matters: numbers, rows, applied: apply };
}
