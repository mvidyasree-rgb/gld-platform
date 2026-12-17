// Removes plain-text document copies left in doc_vault by uploads made before encryption.
// See src/gld/maintenance/plaintext_cleanup.ts for exactly what is changed and what is kept.
//
//   npm run cleanup:plaintext                 dry run: counts only, changes nothing
//   npm run cleanup:plaintext -- --apply      backup, verify the backup, then clean up
//
// Stop the GLD server first. Uses GLD_DB (default data/gld.sqlite) and the server's keys
// (GLD_DATA_KEY / GLD_URL_SECRET, or the gld.keys.json beside GLD_DB). With --apply it first writes a
// consistent snapshot (VACUUM INTO) to <GLD_DB dir>/backups/gld-pre-cleanup-<UTC time>.sqlite, opens
// a copy of that snapshot with the same keys and checks every document decrypts, and only then
// changes the live database. To undo: stop the server and copy the snapshot back to GLD_DB.

import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createPlatform } from "../src/gld/platform.js";
import { CleanupRefused, plaintextCleanup } from "../src/gld/maintenance/plaintext_cleanup.js";

const dbFile = resolve(process.env.GLD_DB ?? "data/gld.sqlite");
const apply = process.argv.includes("--apply");
const keyFile = join(dirname(dbFile), "gld.keys.json");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!existsSync(dbFile)) fail(`No database at ${dbFile}. Set GLD_DB.`);
// Never let the platform create a new key file: with new keys nothing could be decrypted.
if (!(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET) && !existsSync(keyFile)) fail("No keys: set GLD_DATA_KEY and GLD_URL_SECRET (the server's keys), or keep gld.keys.json beside GLD_DB.");

async function run(file: string, doApply: boolean) {
  const p = createPlatform({ dbFile: file });
  try {
    return await plaintextCleanup(p.db, p.secrets, p.vault.docs.list(), doApply);
  } finally {
    p.close();
  }
}

function print(label: string, r: Awaited<ReturnType<typeof run>>) {
  console.log(`${label}:`);
  console.log(`  documents ${r.documents} (all open with these keys: ${r.documents_ok === r.documents ? "yes" : "no"})`);
  console.log(`  doc_vault records ${r.vault_records}: already encrypted ${r.already_encrypted}, with plain text ${r.plaintext_records}`);
  console.log(`  plain-text document copies ${r.applied ? "removed" : "to remove"}: ${r.copies_removed}`);
  console.log(`  records ${r.applied ? "encrypted" : "to encrypt"} in place (nothing deleted): ${r.encrypted_in_place}`);
  for (const n of r.notes) console.log(`  note ${n.id}: ${n.note}`);
}

try {
  const plan = await run(dbFile, false);
  print(`Plan for ${dbFile}`, plan);
  if (!apply) {
    console.log("Dry run: nothing changed. Run with --apply to back up and clean up.");
    process.exit(0);
  }
  if (!plan.plaintext_records) {
    console.log("Nothing to clean up.");
    process.exit(0);
  }

  // 1. Backup, then prove the backup opens with the same keys before touching the live file.
  const dir = join(dirname(dbFile), "backups");
  mkdirSync(dir, { recursive: true });
  const backup = join(dir, `gld-pre-cleanup-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}.sqlite`);
  const src = new DatabaseSync(dbFile);
  try {
    src.prepare("VACUUM INTO ?").run(backup);
  } finally {
    src.close();
  }
  const check = new DatabaseSync(backup, { readOnly: true });
  const integrity = (check.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
  check.close();
  if (integrity !== "ok") fail(`Backup ${backup} failed its integrity check (${integrity}). Nothing changed.`);
  const tmp = mkdtempSync(join(tmpdir(), "gld-cleanup-check-"));
  try {
    copyFileSync(backup, join(tmp, "gld.sqlite"));
    if (existsSync(keyFile)) copyFileSync(keyFile, join(tmp, "gld.keys.json"));
    const fromBackup = await run(join(tmp, "gld.sqlite"), false);
    if (fromBackup.documents !== plan.documents || fromBackup.vault_records !== plan.vault_records || fromBackup.documents_ok !== plan.documents) fail("Backup check failed: the backup does not match the live database. Nothing changed.");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`Backup written and verified (integrity ok, every document decrypts): ${backup}`);

  // 2. Clean up and verify.
  print("Cleanup", await run(dbFile, true));
  console.log("Verified after cleanup: every document opens, every doc_vault record reads back, no record was lost, no plain text left.");
  console.log(`Keep the backup until you have checked the application: ${backup}. Note: the backup still holds the old plain-text copies; delete it securely once no longer needed.`);
} catch (e) {
  if (e instanceof CleanupRefused) fail(`${e.message}\nNothing changed.`);
  throw e;
}
