// Tests the Singapore contract review agent on synthetic contracts with planted issues
// (src/gld/agents/eval/sg_contracts.json): how many planted issues it finds, and how many false
// alarms it raises on clauses written to comply.
//
//   GLD_CONTRACT_AGENT=bedrock npm run contract-eval            # Amazon Bedrock (AWS sign-in needed)
//   GLD_CONTRACT_AGENT=ollama npm run contract-eval             # Ollama on this machine
//   npm run contract-eval -- --set holdout                     # contracts not used for tuning
//   npm run contract-eval -- --limit 2 --json report.json
//   npm run contract-eval -- --min-found 0.75 --max-false 2     # exit 1 below the bar (the gate)
//
// PRICE_IN_PER_M / PRICE_OUT_PER_M (USD per million tokens) print the cost. Synthetic contracts only.
import { writeFileSync } from "node:fs";
import { loadContractCases, runContractEval } from "../src/gld/agents/contract_eval.js";
import { contractAgentFromEnv } from "../src/gld/agents/sg_contract.js";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? "") : undefined;
};

const now = new Date();
const set = opt("set") ?? "main";
if (set !== "main" && set !== "holdout") throw new Error("--set must be main or holdout.");
let cases = loadContractCases(now, new URL(`../src/gld/agents/eval/${set === "holdout" ? "sg_contracts_holdout" : "sg_contracts"}.json`, import.meta.url));
if (opt("limit")) cases = cases.slice(0, Number(opt("limit")));
const agent = contractAgentFromEnv({ ...process.env, GLD_CONTRACT_AGENT: process.env.GLD_CONTRACT_AGENT || "ollama" });
if (!agent) throw new Error("Set GLD_CONTRACT_AGENT to ollama or bedrock.");
console.log(`Contract review agent: ${agent.label}. ${cases.length} synthetic contracts (${set} set).\n`);

const { results, summary } = await runContractEval(agent.checker, cases, now, (r) => {
  const s = r.score;
  console.log(`${r.id}  ${r.title}`);
  console.log(`   found ${s.found}/${s.expected}${s.false_alarms.length ? `, FALSE ALARMS ${s.false_alarms.length}` : ""}${s.other.length ? `, other ${s.other.length}` : ""}${r.check.dropped.length ? `, dropped ${r.check.dropped.length}` : ""}  [${(r.check.ms / 1000).toFixed(1)} s, ${r.check.tokens.prompt}+${r.check.tokens.output} tokens]${r.check.method === "agent" ? "" : `  AGENT FAILED: ${r.check.fallback_reason}`}`);
  for (const f of r.check.findings) console.log(`   - clause ${f.clause} ${f.severity} ${f.provision_id}: "${f.quote.slice(0, 70)}"`);
  for (const m of s.missed) console.log(`   MISSED clause ${m.clause} ${m.provision}`);
  for (const f of r.check.uncertain) console.log(`   (held back, ${f.severity}) clause ${f.clause} ${f.provision_id}`);
  for (const d of r.check.dropped) console.log(`   dropped: ${d}`);
});

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "-");
console.log("\n=== Summary ===");
console.log(`Planted issues found: ${summary.found}/${summary.expected} (${pct(summary.found, summary.expected)}); clause flagged with any provision: ${summary.clause_flagged}/${summary.expected}`);
console.log(`False alarms on compliant clauses: ${summary.false_alarms}. Other findings (unscored): ${summary.other}. Held back as uncertain: ${summary.uncertain}. Findings dropped by the checks: ${summary.dropped}. Agent failures: ${summary.failed}.`);
console.log(`Time: ${(summary.ms / 1000).toFixed(0)} s in all, ${(summary.ms / 1000 / Math.max(1, summary.contracts)).toFixed(1)} s per contract. Tokens: ${summary.tokens.prompt} read, ${summary.tokens.output} written.`);
const pin = Number(process.env.PRICE_IN_PER_M), pout = Number(process.env.PRICE_OUT_PER_M);
if (pin > 0 && pout > 0) {
  const usd = (summary.tokens.prompt * pin + summary.tokens.output * pout) / 1e6;
  console.log(`Cost at $${pin}/M in and $${pout}/M out: $${usd.toFixed(4)} for ${summary.contracts} contracts, $${(usd / Math.max(1, summary.contracts)).toFixed(5)} per contract.`);
}
const json = opt("json");
if (json) {
  writeFileSync(json, JSON.stringify({ summary, results }, null, 2));
  console.log(`Report written to ${json}.`);
}
const minFound = opt("min-found"), maxFalse = opt("max-false");
const fails: string[] = [];
if (minFound && summary.found / Math.max(1, summary.expected) < Number(minFound)) fails.push(`found below ${minFound}`);
if (maxFalse && summary.false_alarms > Number(maxFalse)) fails.push(`more than ${maxFalse} false alarms`);
if (minFound || maxFalse) {
  console.log(fails.length ? `\nGate FAILED: ${fails.join("; ")}.` : "\nGate passed.");
  if (fails.length) process.exitCode = 1;
}
