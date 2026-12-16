// Builds src/gld/knowledge/sg/cpf_rate_tables.json from CPF Board's official rate-table PDFs.
// Not production code. Numbers are parsed from the PDF text, never typed by hand, and every row is
// cross-checked: rate x OW ceiling must equal the "Max. of $..." printed in the same PDF row.
//
// Run (from the repo root, with node_modules available):
//   node scripts/sg/extract-cpf-tables.mjs <2026.pdf> <2027.pdf>
// The PDFs are downloaded from the URLs in SOURCES below; the SHA-256 of each file read is recorded.

import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractText, getDocumentProxy } from "unpdf";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCES = {
  2026: "https://www.cpf.gov.sg/content/dam/web/employer/employer-obligations/documents/CPFcontributionratesfrom1Jan2026.pdf",
  2027: "https://www.cpf.gov.sg/content/dam/web/employer/employer-obligations/documents/jan2027cpfcontributionrates.pdf",
};
const SCHEME_BY_TABLE = { 1: "full", 2: "gg_year1", 3: "gg_year2", 4: "fg_year1", 5: "fg_year2" };
const BAND_KEY = { "55 & below": "55_and_below", "Above 55 - 60": "above_55_to_60", "Above 60 - 65": "above_60_to_65", "Above 65 - 70": "above_65_to_70", "Above 70": "above_70", "Above 65": "above_65" };
const pct = (s) => Math.round(parseFloat(s) * 100); // percent -> basis points (35.5% -> 3550)
const factorBp = (s) => Math.round(parseFloat(s) * 10000); // 0.57 -> 5700
const money = (s) => Number(s.replace(/[$,]/g, ""));

async function parse(file, year) {
  const bytes = fs.readFileSync(file);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text: pages } = await extractText(pdf, { mergePages: false });
  const tables = [];
  for (const [i, page] of pages.entries()) {
    const t = page.replace(/\r/g, "");
    const tableNo = Number(t.match(/Table (\d)/)?.[1]);
    const eff = t.match(/CPF Contribution Rate Table from (\d+ \w+ \d{4})/)?.[1];
    if (!tableNo || !eff) throw new Error(`page ${i + 1}: table header not found`);
    if (!eff.endsWith(String(year))) throw new Error(`page ${i + 1}: expected ${year}, found ${eff}`);
    const owCeiling = money(t.match(/capped at OW ceiling of (\$[\d,]+)/)[1]);
    const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
    const bands = [];
    for (let j = 0; j < lines.length; j++) {
      const key = BAND_KEY[lines[j]];
      if (!key) continue;
      const block = lines.slice(j + 1, j + 9).join("\n");
      const low = block.match(/> \$50 to \$500 ([\d.]+)% \(TW\) Nil/);
      const phase = block.match(/> \$500 to \$750 ([\d.]+)% \(TW\) \+ ([\d.]+) \(TW - \$500\) ([\d.]+) \(TW - \$500\)/);
      const full = block.match(/> \$750 \[([\d.]+)% \(OW\)\]\* \+ ([\d.]+)% \(AW\)\s*\n\s*\* ?Max\. of (\$[\d,]+)\s*\n\s*\[([\d.]+)% \(OW\)\]\* \+ ([\d.]+)% \(AW\)\s*\n\s*\* ?Max\. of (\$[\d,]+)/);
      if (!low || !phase || !full) throw new Error(`page ${i + 1}, band "${lines[j]}": row text not recognised`);
      const row = {
        band: key,
        source_label: lines[j],
        tw_50_to_500: { employer_bp_of_tw: pct(low[1]), employee: "nil" },
        tw_500_to_750: { employer_bp_of_tw: pct(phase[1]), phase_in_factor_bp: factorBp(phase[2]) },
        tw_above_750: { total_bp: pct(full[1]), employee_bp: pct(full[4]), max_total_on_ow: money(full[3]), max_employee_on_ow: money(full[6]) },
      };
      // Cross-checks against the PDF's own figures.
      if (pct(full[1]) !== pct(full[2]) || pct(full[4]) !== pct(full[5])) throw new Error(`${key}: OW and AW rates differ`);
      if (factorBp(phase[2]) !== factorBp(phase[3])) throw new Error(`${key}: phase-in factors differ`);
      if (Math.round((owCeiling * row.tw_above_750.total_bp) / 10000) !== row.tw_above_750.max_total_on_ow) throw new Error(`${key}: total max does not equal rate x OW ceiling`);
      if (Math.floor((owCeiling * row.tw_above_750.employee_bp) / 10000) !== row.tw_above_750.max_employee_on_ow) throw new Error(`${key}: employee max does not equal rate x OW ceiling`);
      bands.push(row);
    }
    if (bands.length < 4) throw new Error(`page ${i + 1}: only ${bands.length} age bands parsed`);
    tables.push({ table: tableNo, scheme: SCHEME_BY_TABLE[tableNo], page: i + 1, title: lines.find((l) => l.startsWith("for Singapore")) + (lines.find((l) => l.startsWith("under ")) ? " " + lines.find((l) => l.startsWith("under ")) : ""), ow_ceiling: owCeiling, bands });
  }
  return { year, effective_from: `${year}-01-01`, source_url: SOURCES[year], publisher: "CPF Board", sha256, pages: pages.length, tables };
}

const [f2026, f2027] = process.argv.slice(2);
if (!f2026 || !f2027) { console.error("usage: node scripts/sg/extract-cpf-tables.mjs <2026.pdf> <2027.pdf>"); process.exit(2); }
const out = {
  topic: "cpf_rate_tables",
  description: "CPF contribution rate tables (private sector / non-pensionable), parsed from CPF Board PDFs by scripts/sg/extract-cpf-tables.mjs. Rates are in basis points (1% = 100).",
  extracted_on: new Date().toISOString().slice(0, 10),
  verification: { source_checked: "yes: parsed from the official PDF text; every row cross-checked against the PDF's printed maximum", link_checked: "see docs/sg/KB_EVIDENCE.md", section_cited: "no: CPF Board rate tables, not statute sections", lawyer_reviewed: "no" },
  rules_from_source: {
    rounding: "Total CPF rounded to the nearest dollar (below 50 cents down, 50 cents and above up); employee share rounded down to the dollar; employer share = total - employee share. Where OW and AW are payable in the same month, compute and sum the contributions for OW and AW, then apply the rounding (PDF notes, steps 1-4).",
    schemes: "Tables 2 and 3 (G/G) apply by default to 1st and 2nd year SPRs; Tables 4 and 5 (F/G) and Table 1 (F/F) apply after CPF Board approves a joint application.",
    no_change_2027_graduated: "CPF Board announcement: 'There are no changes to the graduated contribution rates for first and second year Singapore Permanent Residents.'",
  },
  years: [await parse(f2026, 2026), await parse(f2027, 2027)],
};
const dest = path.join(root, "src/gld/knowledge/sg/cpf_rate_tables.json");
fs.writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
console.log("wrote", path.relative(root, dest));
for (const y of out.years) console.log(y.year, y.sha256.slice(0, 16), y.tables.map((t) => `T${t.table}:${t.scheme}:${t.bands.length} bands`).join(" "));
