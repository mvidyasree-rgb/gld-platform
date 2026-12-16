// Reproducible API cost model for the Singapore agent design. Not production code.
// Token sizes are MEASURED from the real knowledge packs and the sample contract (characters / 4),
// then raised by 35% as a conservative margin for the Claude Opus 5.5 tokenizer, which can produce
// up to ~1.35x the tokens of older tokenizers. Replace with count_tokens measurements in phase 1.
//
// Prices: Anthropic pricing page (platform.claude.com/docs/en/about-claude/pricing), read 16 Dec 2026.
// Run: node scripts/sg/cost-model.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MARGIN = 1.35;
const tok = (chars) => Math.round((chars / 4) * MARGIN);

const PRICES = { // USD per million tokens
  "claude-opus-5-5": { in: 4, cw5m: 5, cw1h: 8, cr: 0.2, out: 20 },
  "claude-sonnet-5-5": { in: 2, cw5m: 2.5, cw1h: 4, cr: 0.1, out: 10 },
  "claude-haiku-5-5": { in: 0.1, cw5m: 0.125, cw1h: 0.2, cr: 0.01, out: 0.5 }, // prompts up to 100k tokens
};
const WEB_SEARCH_PER_SEARCH = 10 / 1000;

// ---- measured sizes
const kbDir = path.join(root, "src/gld/knowledge/sg");
const packTokens = {}, checklistTok = {}, checklistCount = {};
for (const f of fs.readdirSync(kbDir)) {
  const j = JSON.parse(fs.readFileSync(path.join(kbDir, f), "utf8"));
  const text = j.provisions.map((p) => `[${p.id}] ${p.title}. ${p.rule} Basis: ${p.basis}. Effective: ${p.effective_from ?? "n/a"}. Applies: ${p.applies_to}. Exceptions: ${p.exceptions ?? "none"}. Source: ${p.url}`).join("\n")
    + "\n" + j.checklist.map((c) => `${c.id} (${c.severity}): ${c.check} -> ${c.provision_ids.join(",")}`).join("\n")
    + "\n" + (j.deadlines ?? []).map((d) => `${d.id}: ${d.what} | ${d.when}`).join("\n");
  packTokens[j.topic] = tok(text.length);
  checklistTok[j.topic] = tok(j.checklist.map((c) => `${c.id} (${c.severity}): ${c.check}`).join("\n").length);
  checklistCount[j.topic] = j.checklist.length;
}
const sampleContract = tok(fs.readFileSync(path.join(root, "docs/sg/demo/sample-employment-contract.txt"), "utf8").length);
const SYSTEM_PROMPT = 1500; // per agent, planned (role, scope, schema, cite-or-drop, escalation)

// ---- call plan per scenario. cached = tokens served from the prompt cache (frozen system prompt + pack).
// thinking: Opus 5.5 cannot disable thinking; it is billed as output. Estimated at effort "medium".
function plan({ agents, docTokens, followUpRound }) {
  const calls = [];
  const engaged = agents.map((a) => packTokens[a]);
  const checklistTokens = agents.reduce((s, a) => s + checklistTok[a], 0);
  const items = agents.reduce((s, a) => s + checklistCount[a], 0); // measured: 60 for the PR-hire demo
  calls.push({ name: "Orchestrator: scope gate, topics, facts", input: 1200 + 400 + Math.min(docTokens, 6000), cached: 0, output: 600, thinking: 1200 });
  if (followUpRound) calls.push({ name: "Orchestrator: re-check facts after answers", input: 1200 + 800, cached: 0, output: 300, thinking: 600 });
  if (docTokens) calls.push({ name: "Clause extraction (verbatim quotes) for all engaged checklist items", input: 1500 + checklistTokens + docTokens, cached: 0, output: 80 * items, thinking: 2000 });
  agents.forEach((a, i) => calls.push({ name: `Specialist ${a}: explanation from verified provisions + rule results`, input: SYSTEM_PROMPT + packTokens[a] + 2500, cached: SYSTEM_PROMPT + packTokens[a], output: 1200, thinking: 1500 }));
  calls.push({ name: "Composer: executive summary", input: 3500, cached: 0, output: 500, thinking: 800 });
  return calls;
}

function cost(calls, model, cacheMode) {
  const p = PRICES[model];
  let usd = 0, inTok = 0, outTok = 0;
  for (const c of calls) {
    const fresh = c.input - c.cached;
    const cachedPrice = cacheMode === "warm" ? p.cr : cacheMode === "cold" ? p.cw5m : p.in;
    usd += (fresh * p.in + c.cached * cachedPrice + (c.output + c.thinking) * p.out) / 1e6;
    inTok += c.input; outTok += c.output + c.thinking;
  }
  return { usd, inTok, outTok };
}

const scenarios = {
  "S1 Simple question, one agent, no document": { agents: ["cpf_payroll"], docTokens: 0, followUpRound: false },
  "S2 PR-hire demo: 4 agents, sample contract, one clarifying round": { agents: ["employment_terms", "cpf_payroll", "pdpa", "termination"], docTokens: sampleContract, followUpRound: true },
  "S3 Heavy: 4 agents, 15-page contract + handbook extract (~12k tokens)": { agents: ["employment_terms", "cpf_payroll", "pdpa", "termination"], docTokens: 12000, followUpRound: true },
};

const out = { measured: { packTokens, checklistTok, checklistCount, sampleContractTokens: sampleContract, margin: MARGIN }, prices: PRICES, scenarios: {} };
for (const [name, s] of Object.entries(scenarios)) {
  const calls = plan(s);
  const row = { calls: calls.map((c) => ({ ...c })) };
  for (const model of Object.keys(PRICES)) for (const mode of ["warm", "cold"]) row[`${model}/${mode}`] = cost(calls, model, mode);
  out.scenarios[name] = row;
}
// Today's default path (for comparison): live research with up to 6 web searches per matter.
out.current_live_research_search_fees = { max_searches: 6, usd_per_matter_max: 6 * WEB_SEARCH_PER_SEARCH };

fs.writeFileSync(path.join(root, "docs/sg/demo/cost-model-output.json"), JSON.stringify(out, null, 2) + "\n");
console.log("pack tokens", packTokens, "contract", sampleContract);
for (const [name, r] of Object.entries(out.scenarios)) {
  console.log("\n" + name);
  for (const c of r.calls) console.log(`  ${c.name}: in ${c.input} (cached ${c.cached}), out ${c.output}+${c.thinking} thinking`);
  for (const k of Object.keys(r).filter((k) => k !== "calls")) console.log(`  ${k.padEnd(26)} $${r[k].usd.toFixed(4)}  in ${r[k].inTok}  out ${r[k].outTok}`);
}
