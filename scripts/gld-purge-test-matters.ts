// Removes synthetic QA test matters (and everything belonging to them) from a GLD database.
// See src/gld/maintenance/purge_test_matters.ts for exactly what is removed and what is kept.
//
//   npm run purge:test-matters -- qa-customer@example.com M-00034 M-00035 ...            dry run
//   npm run purge:test-matters -- qa-customer@example.com M-00034-M-00057                a range
//   npm run purge:test-matters -- --apply qa-customer@example.com M-00034-M-00057        backup, check, remove
//
// Only an organisation whose every user has an @example.com address can be purged. Uses GLD_DB
// (default data/gld.sqlite) and the server's keys. With --apply it first writes a consistent
// snapshot (VACUUM INTO) to <GLD_DB dir>/backups/gld-pre-purge-<UTC time>.sqlite, checks its
// integrity and that it holds the same rows, and only then changes the live database.
// To undo: stop the server and copy the snapshot back to GLD_DB.

import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createPlatform } from "../src/gld/platform.js";
import { PurgeRefused, purgeTestMatters, type PurgePlan } from "../src/gld/maintenance/purge_test_matters.js";

const dbFile = resolve(process.env.GLD_DB ?? "data/gld.sqlite");
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const [email, ...specs] = args.filter((a) => a !== "--apply");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
/** "M-00034-M-00057" expands to every number in the range; single numbers pass through. */
function expand(spec: string): string[] {
  const m = spec.match(/^M-(\d{5})-M-(\d{5})$/);
  if (!m) return [spec];
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (b < a || b - a > 500) fail(`Bad range ${spec}.`);
  return Array.from({ length: b - a + 1 }, (_, i) => `M-${String(a + i).padStart(5, "0")}`);
}

if (!email || !specs.length) fail("Usage: purge:test-matters [--apply] <test customer email> <M-xxxxx | M-xxxxx-M-yyyyy> ...");
if (!existsSync(dbFile)) fail(`No database at ${dbFile}. Set GLD_DB.`);
const keyFile = join(dirname(dbFile), "gld.keys.json");
if (!(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET) && !existsSync(keyFile)) fail("No keys: set GLD_DATA_KEY and GLD_URL_SECRET (the server's keys), or keep gld.keys.json beside GLD_DB.");
const numbers = [...new Set(specs.flatMap(expand))];

function run(file: string, doApply: boolean): PurgePlan {
  const p = createPlatform({ dbFile: file });
  try {
    return purgeTestMatters(p, email!, numbers, doApply);
  } finally {
    p.close();
  }
}
function print(label: string, r: PurgePlan) {
  console.log(`${label}: ${r.matters.length} matters of ${r.organisation}`);
  for (const [t, n] of Object.entries(r.rows)) console.log(`  ${t.padEnd(16)} ${n}`);
}

try {
  const plan = run(dbFile, false);
  print(`Plan for ${dbFile}`, plan);
  if (!apply) {
    console.log("Dry run: nothing changed. Run with --apply to back up and remove.");
    process.exit(0);
  }
  // 1. Backup, and prove the backup is sound and holds these rows before touching the live file.
  const dir = join(dirname(dbFile), "backups");
  mkdirSync(dir, { recursive: true });
  const backup = join(dir, `gld-pre-purge-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}.sqlite`);
  const src = new DatabaseSync(dbFile);
  try {
    src.prepare("VACUUM INTO ?").run(backup);
  } finally {
    src.close();
  }
  const check = new DatabaseSync(backup, { readOnly: true });
  try {
    const integrity = (check.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
    if (integrity !== "ok") fail(`Backup ${backup} failed its integrity check (${integrity}). Nothing changed.`);
    for (const n of numbers) if (!check.prepare("SELECT 1 FROM matters WHERE ref = ?").get(n)) fail(`Backup check failed: ${n} is not in the backup. Nothing changed.`);
  } finally {
    check.close();
  }
  console.log(`Backup written and checked (integrity ok, all ${numbers.length} matters present): ${backup}`);
  // 2. Remove and verify.
  print("Removed", run(dbFile, true));
  console.log("Verified: none of the removed rows remain. The audit log is kept and records this purge.");
} catch (e) {
  if (e instanceof PurgeRefused) fail(`Refused: ${e.message} Nothing changed.`);
  throw e;
}
