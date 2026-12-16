// Exact input-token counts for the Singapore agent prompts, using the token-counting endpoint
// (client.messages.countTokens in @anthropic-ai/sdk). Not production code.
//
// Run: node scripts/sg/measure-tokens.mjs [model]      (default claude-opus-5-5)
// Needs credentials (ANTHROPIC_API_KEY, or a profile from `ant auth login`). Without them it writes
// docs/sg/demo/token-counts.json with status "not_run" and exits 0, so cost-model.mjs keeps using estimates.
// Token counting may have its own rate limits; its price was not confirmed when this was written - check before running at volume.
// This counts INPUT tokens only. Output and thinking tokens can only be measured from response.usage of real runs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outFile = path.join(root, "docs/sg/demo/token-counts.json");
const model = process.argv[2] ?? "claude-opus-5-5";
const write = (o) => { fs.writeFileSync(outFile, JSON.stringify({ generated_on: new Date().toISOString().slice(0, 10), model, ...o }, null, 2) + "\n"); console.log(JSON.stringify(o, null, 1)); };

const kbDir = path.join(root, "src/gld/knowledge/sg");
const packs = fs.readdirSync(kbDir).map((f) => JSON.parse(fs.readFileSync(path.join(kbDir, f), "utf8"))).filter((j) => j.provisions);
// The pack text as it would be placed in a specialist's cached system prompt (same serialisation as cost-model.mjs).
const packText = (j) => j.provisions.map((p) => `[${p.id}] ${p.title}. ${p.rule} Basis: ${p.basis}. Effective: ${p.effective_from ?? "n/a"}. Applies: ${p.applies_to}. Exceptions: ${p.exceptions ?? "none"}. Source: ${p.url}. Status: source-checked ${p.verification.source_checked.on}; not lawyer-reviewed.${p.ket_items ? " KET items: " + p.ket_items.map((k) => `${k.n} ${k.item}`).join("; ") : ""}`).join("\n")
  + "\n" + j.checklist.map((c) => `${c.id} (${c.severity}${c.scope ? ", " + c.scope : ""}): ${c.check} -> ${c.provision_ids.join(",")}`).join("\n")
  + "\n" + (j.deadlines ?? []).map((d) => `${d.id}: ${d.what} | ${d.when}`).join("\n");

let client;
try {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  client = new Anthropic();
} catch (e) {
  write({ status: "not_run", reason: `No usable credentials or SDK: ${e.message.split("\n")[0]}` });
  process.exit(0);
}

try {
  const count = async (system, user) => (await client.messages.countTokens({ model, system, messages: [{ role: "user", content: user }] })).input_tokens;
  const base = await count("x", "x"); // overhead of an almost empty request, subtracted below
  const result = { status: "counted", overhead_tokens: base, packs: {}, contract: null };
  for (const j of packs) result.packs[j.topic] = (await count(packText(j), "x")) - base;
  result.contract = (await count("x", fs.readFileSync(path.join(root, "docs/sg/demo/sample-employment-contract.txt"), "utf8"))) - base;
  write(result);
} catch (e) {
  write({ status: "not_run", reason: `Token counting failed: ${e.status ?? ""} ${e.message.split("\n")[0]}` });
  process.exit(0);
}
