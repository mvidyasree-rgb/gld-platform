// Database backup and restore verification for a GLD deployment. Never modifies the live database.
//
//   npm run backup -- backup [--out DIR] [--keep N]
//       Consistent online snapshot (SQLite VACUUM INTO, safe while the server runs and with WAL),
//       written to DIR (default: <GLD_DB dir>/backups) as gld-<UTC time>.sqlite plus a manifest
//       (sha256, size, table row counts). The snapshot is checked with PRAGMA integrity_check.
//       --keep N removes the oldest snapshots made by this script beyond the newest N (opt-in).
//   npm run backup -- verify FILE
//       Integrity check and row counts of a snapshot.
//   npm run backup -- restore-test FILE
//       Opens a temporary copy of the snapshot with the server's keys (GLD_DATA_KEY / GLD_URL_SECRET,
//       or the gld.keys.json beside GLD_DB) and decrypts every document and sealed doc_vault record.
//       Proves the backup can actually be restored. Reports counts only, never content.
//
// The snapshot holds encrypted document text; it is useless without the keys, and the keys are not
// in it. Back the keys up separately (a secrets manager), never next to the snapshots.
// Restoring is a manual, deliberate step: stop the server, keep the current file aside, copy the
// verified snapshot to GLD_DB, start the server. See README "Backups and restore".

import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SNAPSHOT = /^gld-\d{8}T\d{6}Z\.sqlite$/;
const dbFile = resolve(process.env.GLD_DB ?? "data/gld.sqlite");
const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Integrity check and row counts; throws if the file is not a healthy SQLite database. */
function inspect(file: string): { integrity: string; tables: Record<string, number> } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
    const integrity = rows.map((r) => r.integrity_check).join("; ");
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    const tables: Record<string, number> = {};
    for (const n of names) tables[n] = (db.prepare(`SELECT COUNT(*) AS c FROM "${n.replace(/"/g, '""')}"`).get() as { c: number }).c;
    return { integrity, tables };
  } finally {
    db.close();
  }
}

function backup(): void {
  if (!existsSync(dbFile)) fail(`No database at ${dbFile}. Set GLD_DB.`);
  const out = resolve(flag("--out") ?? join(dirname(dbFile), "backups"));
  mkdirSync(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const target = join(out, `gld-${stamp}.sqlite`);
  if (existsSync(target)) fail(`${target} already exists; not overwriting.`);

  const live = new DatabaseSync(dbFile);
  try {
    live.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    live.close();
  }
  const { integrity, tables } = inspect(target);
  if (integrity !== "ok") fail(`Backup written to ${target} but its integrity check failed: ${integrity}`);
  const manifest = { file: target, source: dbFile, created_at: new Date().toISOString(), bytes: statSync(target).size, sha256: sha256(target), integrity, tables };
  writeFileSync(`${target}.json`, JSON.stringify(manifest, null, 2));
  console.log(`Backup ${target} (${manifest.bytes} bytes, sha256 ${manifest.sha256.slice(0, 16)}…), integrity ok.`);

  const keep = flag("--keep");
  if (keep !== undefined) {
    const n = Number(keep);
    if (!Number.isInteger(n) || n < 1) fail("--keep must be a whole number of at least 1.");
    const snapshots = readdirSync(out).filter((f) => SNAPSHOT.test(f)).sort();
    for (const old of snapshots.slice(0, Math.max(0, snapshots.length - n))) {
      rmSync(join(out, old));
      rmSync(join(out, `${old}.json`), { force: true });
      console.log(`Removed old backup ${old}.`);
    }
  }
}

function verify(file: string | undefined): void {
  if (!file || !existsSync(file)) fail("Usage: backup verify FILE");
  const { integrity, tables } = inspect(file);
  const manifestFile = `${file}.json`;
  if (existsSync(manifestFile)) {
    const m = JSON.parse(readFileSync(manifestFile, "utf8")) as { sha256: string };
    if (m.sha256 !== sha256(file)) fail(`Checksum mismatch: ${file} differs from its manifest.`);
    console.log("Checksum matches the manifest.");
  }
  console.log(`Integrity: ${integrity}`);
  for (const [t, c] of Object.entries(tables)) console.log(`  ${t}: ${c}`);
  if (integrity !== "ok") process.exit(1);
}

async function restoreTest(file: string | undefined): Promise<void> {
  if (!file || !existsSync(file)) fail("Usage: backup restore-test FILE");
  const dir = mkdtempSync(join(tmpdir(), "gld-restore-test-"));
  try {
    const copy = join(dir, "gld.sqlite");
    copyFileSync(file, copy);
    // Keys: the environment's, or the data-dir key file the live server uses.
    const keyFile = join(dirname(dbFile), "gld.keys.json");
    if (!(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET)) {
      if (!existsSync(keyFile)) fail("No keys: set GLD_DATA_KEY and GLD_URL_SECRET (the server's keys).");
      copyFileSync(keyFile, join(dir, "gld.keys.json"));
    }
    const { createPlatform } = await import("../src/gld/platform.js");
    const p = createPlatform({ dbFile: copy });
    try {
      let docsOk = 0;
      let docsFailed = 0;
      for (const d of p.vault.docs.list()) {
        try {
          p.secrets.decrypt(d.content_enc);
          docsOk++;
        } catch {
          docsFailed++;
        }
      }
      let sealedOk = 0;
      let sealedFailed = 0;
      let legacyPlain = 0;
      for (const r of p.db.db.prepare("SELECT data FROM vault_records").all() as { data: string }[]) {
        const row = JSON.parse(r.data) as { sealed?: unknown };
        if (typeof row.sealed !== "string") {
          legacyPlain++;
          continue;
        }
        try {
          p.secrets.decrypt(row.sealed);
          sealedOk++;
        } catch {
          sealedFailed++;
        }
      }
      const users = p.auth.users.list().length;
      console.log(`Restore test of ${file}:`);
      console.log(`  users ${users}; documents decrypted ${docsOk}, failed ${docsFailed}; doc_vault sealed ok ${sealedOk}, failed ${sealedFailed}, legacy unsealed ${legacyPlain}`);
      if (docsFailed || sealedFailed) fail("Restore test FAILED: some records cannot be decrypted with these keys.");
      console.log("Restore test passed.");
    } finally {
      p.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (command === "backup") backup();
else if (command === "verify") verify(rest[0]);
else if (command === "restore-test") await restoreTest(rest[0]);
else fail("Usage: backup <backup [--out DIR] [--keep N] | verify FILE | restore-test FILE>");
