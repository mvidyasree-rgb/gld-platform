// Re-checks the checked country notes against their official sources (see src/gld/services/notes_check.ts).
//
//   npm run notes-check                              # every country with checked notes
//   npm run notes-check -- --country "United States" # one country (repeat for more)
//   npm run notes-check -- --json report.json        # also save the full result
//
// Exits with code 1 if any note's quote has gone from its page ("changed") or a figure needs a
// look ("review"), so it can run on a schedule. Pages that refuse automated reads are listed to
// check by hand; they don't fail the run. Nothing in the app is changed.
import { writeFileSync } from "node:fs";
import { checkNotes, type NoteCheckResult } from "../src/gld/services/notes_check.js";

const args = process.argv.slice(2);
const countries = args.flatMap((a, i) => (a === "--country" && args[i + 1] ? [args[i + 1]!] : []));
const jsonAt = args.indexOf("--json");
const jsonFile = jsonAt >= 0 ? args[jsonAt + 1] : undefined;

const results = await checkNotes({ countries });
const by = (s: NoteCheckResult["status"]) => results.filter((r) => r.status === s);
const pages = new Set(results.map((r) => r.url)).size;
console.log(`${results.length} notes on ${pages} pages: ${by("ok").length} ok, ${by("changed").length} changed, ${by("review").length} to review, ${by("unreachable").length} unreachable, ${by("unreadable").length} unreadable.`);

const list = (title: string, rows: NoteCheckResult[], extra: (r: NoteCheckResult) => string) => {
  if (!rows.length) return;
  console.log(`\n${title}`);
  for (const r of rows) console.log(`  ${r.country} | ${r.topic} | ${extra(r)}${r.url}`);
};
list("Changed: the quote is no longer on the page. Re-check these notes against the source:", by("changed"), () => "");
list("Review: the quote is there, but a number in the note is not:", by("review"), (r) => `missing ${r.missing_numbers.join(", ")} | `);
const hand = [...by("unreachable"), ...by("unreadable")];
const seen = new Set<string>();
list("Check by hand (the page refused automated reads, didn't load, or draws its text with JavaScript):", hand.filter((r) => !seen.has(r.url) && seen.add(r.url)), (r) => `${r.reason} | `);

if (jsonFile) {
  writeFileSync(jsonFile, JSON.stringify({ checked_at: new Date().toISOString(), results }, null, 1));
  console.log(`\nFull result saved to ${jsonFile}`);
}
process.exitCode = by("changed").length || by("review").length ? 1 : 0;
