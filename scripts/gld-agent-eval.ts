// Tests how well the Singapore research agent finds knowledge-base provisions, against the keyword
// search, on the fixed test set (src/gld/agents/eval/sg_questions.json) and, optionally, on cases
// lawyers have approved (learned cases, from the GLD database).
//
//   npm run agent-eval                                   # Ollama on this machine
//   GLD_RESEARCH_AGENT=bedrock npm run agent-eval        # Amazon Bedrock (AWS sign-in needed)
//   npm run agent-eval -- --limit 5 --topic leave        # a few questions
//   npm run agent-eval -- --learned                      # add learned cases from GLD_DB
//   npm run agent-eval -- --json report.json             # write every result to a file
//   npm run agent-eval -- --min-hit 0.9                  # exit 1 if the agent finds less (the gate)
//
// PRICE_IN_PER_M / PRICE_OUT_PER_M (USD per million tokens) print the cost. Synthetic questions only.
import { writeFileSync } from "node:fs";
import { loadEvalQuestions, runEval, type EvalQuestion, type EvalResult, type EvalSummary } from "../src/gld/agents/eval.js";
import { keywordRetriever, researchAgentFromEnv } from "../src/gld/agents/sg_research.js";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? "") : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

const now = new Date();
let questions: EvalQuestion[] = loadEvalQuestions(now);
if (flag("learned")) {
  const { learnedEvalQuestions } = await import("../src/gld/services/learned_cases.js");
  const extra = learnedEvalQuestions(process.env.GLD_DB ?? "data/gld.sqlite", now);
  console.log(`Learned cases from the database: ${extra.length}`);
  questions = [...questions, ...extra];
}
const topic = opt("topic");
if (topic) questions = questions.filter((q) => q.topic === topic || q.id.startsWith(topic));
const limit = Number(opt("limit") ?? 0);
if (limit > 0) questions = questions.slice(0, limit);
if (!questions.length) throw new Error("No questions selected.");

const agent = researchAgentFromEnv({ ...process.env, GLD_RESEARCH_AGENT: process.env.GLD_RESEARCH_AGENT || "ollama" })!;
console.log(`Agent: ${agent.label}. Questions: ${questions.length}.\n`);

const kw = await runEval(keywordRetriever, questions, now);
const kwById = new Map(kw.results.map((r) => [r.id, r]));
const line = (r: EvalResult) => `${r.hit ? "HIT " : "miss"} ${r.picked.join(", ") || "(none)"}`;
const ag = await runEval(agent.retriever, questions, now, (r) => {
  const q = questions.find((x) => x.id === r.id)!;
  console.log(`${r.id}  ${r.q}`);
  console.log(`   expected: ${q.expect.join(", ") || "(nothing: not covered)"}`);
  console.log(`   keyword:  ${line(kwById.get(r.id)!)}`);
  console.log(`   agent:    ${r.method !== "agent" ? `FELL BACK ${line(r)}` : line(r)}  [${(r.ms / 1000).toFixed(1)} s, ${r.tokens.prompt}+${r.tokens.output} tokens]`);
  if (r.off_topic.length) console.log(`   off-topic (review): ${r.off_topic.join(", ")}`);
});

const pct = (n: number, d: number) => `${n}/${d} (${Math.round((100 * n) / d)}%)`;
const show = (name: string, s: EvalSummary) =>
  console.log(`${name.padEnd(15)} hit ${pct(s.hits, s.questions)}, all expected ${pct(s.full, s.questions)}, off-topic picks ${s.off_topic_picks}${s.fallbacks ? `, fell back ${s.fallbacks}` : ""}`);
console.log("\n=== Summary ===");
show("Keyword search", kw.summary);
show("Agent", ag.summary);
console.log("\nBy topic (agent / keyword):");
for (const [t, s] of Object.entries(ag.summary.by_topic)) console.log(`  ${t.padEnd(18)} ${s.hits}/${s.questions}  vs  ${kw.summary.by_topic[t]!.hits}/${s.questions}`);
const n = questions.length;
console.log(`\nAgent time: ${(ag.summary.ms / 1000).toFixed(0)} s in all, ${(ag.summary.ms / 1000 / n).toFixed(1)} s per question.`);
console.log(`Tokens: ${ag.summary.tokens.prompt} read, ${ag.summary.tokens.output} written (${Math.round(ag.summary.tokens.prompt / n)} + ${Math.round(ag.summary.tokens.output / n)} per question).`);
const pin = Number(process.env.PRICE_IN_PER_M), pout = Number(process.env.PRICE_OUT_PER_M);
if (pin > 0 && pout > 0) {
  const usd = (ag.summary.tokens.prompt * pin + ag.summary.tokens.output * pout) / 1e6;
  console.log(`Cost at $${pin}/M in and $${pout}/M out: $${usd.toFixed(4)} for ${n} questions, $${(usd / n).toFixed(6)} per question, about $${((usd / n) * 1000).toFixed(2)} per 1,000.`);
}

const out = opt("json");
if (out) {
  writeFileSync(out, JSON.stringify({ at: now.toISOString(), agent: agent.label, summary: { agent: ag.summary, keyword: kw.summary }, results: ag.results, keyword_results: kw.results }, null, 2));
  console.log(`Report written to ${out}.`);
}

// The gate: a change to the agent or its model should not go live if this fails.
const minHit = Number(opt("min-hit") ?? 0);
if (minHit > 0) {
  const rate = ag.summary.hits / n;
  const failures = [
    rate < minHit ? `agent hit rate ${Math.round(rate * 100)}% is below ${Math.round(minHit * 100)}%` : null,
    ag.summary.hits < kw.summary.hits ? `agent found fewer (${ag.summary.hits}) than the keyword search (${kw.summary.hits})` : null,
  ].filter(Boolean);
  if (failures.length) {
    console.log(`\nGATE FAILED: ${failures.join("; ")}.`);
    process.exit(1);
  }
  console.log(`\nGate passed (hit rate at least ${Math.round(minHit * 100)}% and not below the keyword search).`);
}
