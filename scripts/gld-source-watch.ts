// Checks the official law sources cited by the Singapore knowledge base, once, against a GLD database.
//
//   npm run source-watch            # sources due a check (not checked for 7 days)
//   npm run source-watch -- --all   # every source
//
// Uses the same GLD_DB and GLD_DATA_KEY / GLD_URL_SECRET as the server. The server also runs this
// daily on its own (GLD_SOURCE_WATCH, on by default in production mode). Changes are reported, never
// applied: an admin reviews them in Law sources.
import { createPlatform } from "../src/gld/platform.js";

if (process.env.GLD_MODE === "production" && !(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET)) {
  console.error("Set GLD_DATA_KEY and GLD_URL_SECRET (the server's keys).");
  process.exit(1);
}
const p = createPlatform({ dbFile: process.env.GLD_DB ?? "data/gld.sqlite" });
try {
  const r = await p.sourceWatch.run({ all: process.argv.includes("--all") });
  console.log(`${r.checked} checked: ${r.unchanged} unchanged, ${r.baselines} first versions recorded, ${r.changed.length} changed, ${r.broken.length} not reachable, ${r.unreadable.length} to check by hand, ${r.errors} temporary errors.`);
  for (const u of r.changed) console.log(`  changed: ${u}`);
  for (const u of r.broken) console.log(`  not reachable: ${u}`);
  for (const u of r.unreadable) console.log(`  check by hand (text drawn with JavaScript): ${u}`);
  if (r.changed.length || r.broken.length) console.log("Review them in the admin screen: Law sources.");
} finally {
  p.close();
}
