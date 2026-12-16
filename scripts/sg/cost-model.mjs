// API cost model for the Singapore agent design. Not production code.
//
// Three kinds of number are kept apart and labelled in the output:
//   ESTIMATED  - token sizes approximated from the real knowledge packs and sample contract (characters / 4,
//                plus a 35% tokenizer margin), call plan and output/thinking sizes assumed. This is all we have today.
//   COUNTED    - exact input tokens from the token-counting endpoint (scripts/sg/measure-tokens.mjs writes
//                docs/sg/demo/token-counts.json). Used in place of the estimate when present.
//   MEASURED   - real usage from response.usage of real runs (docs/sg/demo/measured-usage.json, schema below).
//                None exists: no API credentials were available and no model call has been made for this flow.
//
// Run: node scripts/sg/cost-model.mjs   -> docs/sg/demo/cost-model-output.json

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MARGIN = 1.35;
const tok = (chars) => Math.round((chars / 4) * MARGIN);

// ---- prices (USD per million tokens). Source and date are part of the output.
export const PRICING = {
  source: "Anthropic pricing page (platform.claude.com/docs/en/about-claude/pricing) and the claude-api reference, read 2026-12-16",
  checked_on: "2026-12-16",
  note: "Re-check before any budget decision; prices change. Batch API (50% off) is not used: the flow is interactive.",
  models: {
    "claude-opus-5-5": { in: 4, cw5m: 5, cw1h: 8, cr: 0.2, out: 20 },
    "claude-sonnet-5-5": { in: 2, cw5m: 2.5, cw1h: 4, cr: 0.1, out: 10 },
    "claude-haiku-5-5": { in: 0.1, cw5m: 0.125, cw1h: 0.2, cr: 0.01, out: 0.5, note: "prompts up to 100k tokens" },
  },
  web_search_per_1000: 10,
  validation: [],
};
// Ratio checks against the documented multipliers (cache write 1.25x for 5 min, 2x for 1 h; reads 0.05x on Opus/Sonnet 5.5, 0.1x on Haiku 5.5).
for (const [m, p] of Object.entries(PRICING.models)) {
  const expectRead = m === "claude-haiku-5-5" ? 0.1 : 0.05;
  const ok = Math.abs(p.cw5m / p.in - 1.25) < 1e-9 && Math.abs(p.cw1h / p.in - 2) < 1e-9 && Math.abs(p.cr / p.in - expectRead) < 1e-9;
  PRICING.validation.push(`${m}: write 5m ${p.cw5m / p.in}x, write 1h ${p.cw1h / p.in}x, read ${+(p.cr / p.in).toFixed(3)}x of input -> ${ok ? "consistent with documented multipliers" : "INCONSISTENT, re-check"}`);
}

// ---- caching assumptions (each one is stated in the output)
export const CACHING = {
  min_cacheable_prefix_tokens: 512,
  min_prefix_source: "claude-api reference: 512 tokens for Opus 5.5, Sonnet 5.5 and Haiku 5.5, with the instruction to check the prompt-caching docs before relying on it (not independently confirmed)",
  ttl: "5 minutes (default ephemeral). The 1-hour TTL costs 2x to write and is not assumed.",
  scope: "Cache entries are per model and per workspace/organisation, and match on an exact prefix (tools -> system -> messages). Switching model per agent forfeits cache reuse.",
  cold: "First matter in a 5-minute window: every agent's prefix (system prompt + knowledge pack) is WRITTEN at 1.25x. Agents run in parallel, so they cannot read each other's writes.",
  warm: "Another matter for the same agent within 5 minutes: the prefix is READ at the cache-read price. Only plausible at steady traffic; a low-volume pilot should budget for cold.",
  not_cached: "Prefixes below the minimum, the uploaded document, rule results and the composer input (all per-matter).",
};

// ---- estimated sizes from the real files
const kbDir = path.join(root, "src/gld/knowledge/sg");
const packTokens = {}, checklistTok = {}, checklistCount = {};
for (const f of fs.readdirSync(kbDir)) {
  const j = JSON.parse(fs.readFileSync(path.join(kbDir, f), "utf8"));
  if (!j.provisions) continue; // cpf_rate_tables.json is used by code, never sent to the model
  const text = j.provisions.map((p) => `[${p.id}] ${p.title}. ${p.rule} Basis: ${p.basis}. Effective: ${p.effective_from ?? "n/a"}. Applies: ${p.applies_to}. Exceptions: ${p.exceptions ?? "none"}. Source: ${p.url}. Status: source-checked ${p.verification.source_checked.on}; not lawyer-reviewed.${p.ket_items ? " KET items: " + p.ket_items.map((k) => `${k.n} ${k.item}`).join("; ") : ""}`).join("\n")
    + "\n" + j.checklist.map((c) => `${c.id} (${c.severity}${c.scope ? ", " + c.scope : ""}): ${c.check} -> ${c.provision_ids.join(",")}`).join("\n")
    + "\n" + (j.deadlines ?? []).map((d) => `${d.id}: ${d.what} | ${d.when}`).join("\n");
  packTokens[j.topic] = tok(text.length);
  checklistTok[j.topic] = tok(j.checklist.map((c) => `${c.id} (${c.severity}): ${c.check}`).join("\n").length);
  checklistCount[j.topic] = j.checklist.length;
}
const ketItems = JSON.parse(fs.readFileSync(path.join(kbDir, "employment_terms.json"), "utf8")).provisions.find((p) => p.id === "kets-contents").ket_items.length;
const sampleContract = tok(fs.readFileSync(path.join(root, "docs/sg/demo/sample-employment-contract.txt"), "utf8").length);
const SYSTEM_PROMPT = 1500; // per agent, planned, not yet written (role, scope, schema, cite-or-drop, escalation)

// Exact counts override estimates when present.
const countsFile = path.join(root, "docs/sg/demo/token-counts.json");
const counted = fs.existsSync(countsFile) ? JSON.parse(fs.readFileSync(countsFile, "utf8")) : null;
const countedOk = counted?.status === "counted";
if (countedOk) { for (const [k, v] of Object.entries(counted.packs ?? {})) packTokens[k] = v; }

// ---- call plan (ESTIMATED). Thinking cannot be disabled on Opus 5.5 and is billed as output; sizes assume effort "medium".
function plan({ agents, docTokens, followUpRound }) {
  const calls = [];
  const checklistTokens = agents.reduce((s, a) => s + checklistTok[a], 0);
  const items = agents.reduce((s, a) => s + checklistCount[a], 0) + (agents.includes("employment_terms") ? ketItems : 0);
  calls.push({ name: "Orchestrator: scope gate, topics, facts", prefix: 1200, input: 1200 + 400 + Math.min(docTokens, 6000), output: 600, thinking: 1200 });
  if (followUpRound) calls.push({ name: "Orchestrator: re-check facts after answers", prefix: 1200, input: 1200 + 800, output: 300, thinking: 600 });
  if (docTokens) calls.push({ name: `Clause extraction: verbatim quotes for ${items} checklist and KET items`, prefix: 1500 + checklistTokens, input: 1500 + checklistTokens + docTokens, output: 80 * items, thinking: 2000 });
  for (const a of agents) calls.push({ name: `Specialist ${a}: explanation from provisions + rule results`, prefix: SYSTEM_PROMPT + packTokens[a], input: SYSTEM_PROMPT + packTokens[a] + 2500, output: 1200, thinking: 1500 });
  calls.push({ name: "Composer: summary", prefix: 0, input: 3500, output: 500, thinking: 800 });
  return calls.map((c) => ({ ...c, cacheable: c.prefix >= CACHING.min_cacheable_prefix_tokens }));
}

function cost(calls, model, mode) {
  const p = PRICING.models[model];
  let usd = 0, inTok = 0, outTok = 0;
  for (const c of calls) {
    const cachedPart = mode === "none" || !c.cacheable ? 0 : c.prefix;
    const cachedPrice = mode === "warm" ? p.cr : p.cw5m;
    usd += ((c.input - cachedPart) * p.in + cachedPart * cachedPrice + (c.output + c.thinking) * p.out) / 1e6;
    inTok += c.input; outTok += c.output + c.thinking;
  }
  return { usd: +usd.toFixed(4), input_tokens: inTok, output_tokens_incl_thinking: outTok };
}

const scenarios = {
  "S1 Simple question, one agent, no document": { agents: ["cpf_payroll"], docTokens: 0, followUpRound: false },
  "S2 PR-hire demo: 4 agents, sample contract, one clarifying round": { agents: ["employment_terms", "cpf_payroll", "pdpa", "termination"], docTokens: sampleContract, followUpRound: true },
  "S3 Heavy: 4 agents, 15-page contract + handbook extract (~12k tokens)": { agents: ["employment_terms", "cpf_payroll", "pdpa", "termination"], docTokens: 12000, followUpRound: true },
};

// ---- measured usage (none today). Expected schema: { runs: [{ scenario, model, calls: [{ name, usage: { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } }] }] }
const measuredFile = path.join(root, "docs/sg/demo/measured-usage.json");
const measuredRuns = fs.existsSync(measuredFile) ? JSON.parse(fs.readFileSync(measuredFile, "utf8")).runs ?? [] : [];
const measured = measuredRuns.length
  ? measuredRuns.map((r) => { const p = PRICING.models[r.model]; const usd = r.calls.reduce((s, c) => s + (c.usage.input_tokens * p.in + (c.usage.cache_creation_input_tokens ?? 0) * p.cw5m + (c.usage.cache_read_input_tokens ?? 0) * p.cr + c.usage.output_tokens * p.out) / 1e6, 0); return { scenario: r.scenario, model: r.model, usd: +usd.toFixed(4) }; })
  : { status: "none", reason: "No API credentials were available in this environment and no model call has been made for this flow. Every dollar figure in this file is an estimate." };

const out = {
  generated_on: new Date().toISOString().slice(0, 10),
  labels: { estimated: "all scenario costs below", counted: countedOk ? `input sizes from ${path.relative(root, countsFile)}` : "not run (see measure-tokens.mjs)", measured },
  pricing: PRICING,
  caching_assumptions: CACHING,
  estimation_method: { chars_per_token: 4, tokenizer_margin: MARGIN, system_prompt_per_agent: SYSTEM_PROMPT, thinking: "assumed sizes at effort medium; not measured", extraction_output: "80 tokens per item" },
  sizes: { source: countedOk ? "counted" : "estimated", packTokens, checklistTok, checklistCount, ketItems, sampleContractTokens: sampleContract },
  scenarios: {},
  current_live_research_search_fees: { max_searches: 6, usd_per_matter_max: (6 * PRICING.web_search_per_1000) / 1000 },
};
for (const [name, s] of Object.entries(scenarios)) {
  const calls = plan(s);
  const row = { calls, estimated_usd: {} };
  for (const model of Object.keys(PRICING.models)) row.estimated_usd[model] = { no_cache: cost(calls, model, "none"), cold_cache_5m: cost(calls, model, "cold"), warm_cache: cost(calls, model, "warm") };
  out.scenarios[name] = row;
}

fs.writeFileSync(path.join(root, "docs/sg/demo/cost-model-output.json"), JSON.stringify(out, null, 2) + "\n");
console.log("sizes:", out.sizes.source, packTokens, "contract", sampleContract);
console.log("measured:", JSON.stringify(measured));
for (const v of PRICING.validation) console.log("price check:", v);
for (const [name, r] of Object.entries(out.scenarios)) {
  console.log("\n" + name);
  for (const c of r.calls) console.log(`  ${c.name}: in ${c.input} (cacheable prefix ${c.cacheable ? c.prefix : 0}), out ${c.output}+${c.thinking} thinking`);
  for (const [m, v] of Object.entries(r.estimated_usd)) console.log(`  ${m.padEnd(18)} ESTIMATED no-cache $${v.no_cache.usd}  cold $${v.cold_cache_5m.usd}  warm $${v.warm_cache.usd}`);
}
