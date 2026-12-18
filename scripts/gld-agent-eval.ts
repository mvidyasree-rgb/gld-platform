// Compares the Singapore research agent with the keyword search on a fixed set of questions.
//
//   npm run agent-eval                 # Ollama on this machine, default model
//   GLD_OLLAMA_MODEL=qwen3:8b npm run agent-eval
//   GLD_RESEARCH_AGENT=bedrock npm run agent-eval    # Amazon Bedrock (AWS sign-in needed)
//
// With PRICE_IN_PER_M and PRICE_OUT_PER_M (USD per million tokens, from the provider's price list)
// it also prints what the run cost.
//
// For each question: does each method find at least one expected provision ("hit"), what did the
// agent pick that is not expected (to review by hand: not necessarily wrong), and how long it took.
// A question with no expected provision passes only if nothing is picked. Synthetic questions only.
import { researchAgentFromEnv } from "../src/gld/agents/sg_research.js";
import { searchSgKnowledge } from "../src/gld/knowledge/sg_kb.js";

const CASES: { q: string; expect: string[] }[] = [
  { q: "What notice must an employer in Singapore give to end employment?", expect: ["notice-contractual", "notice-statutory-minimum"] },
  { q: "Can we dismiss an employee in Singapore without notice? Do we have to pay salary in lieu of notice?", expect: ["termination-without-notice-breach", "salary-in-lieu-of-notice"] },
  { q: "We had a data breach of customer personal data in Singapore last week. Must we tell PDPC?", expect: ["data-breach-notification", "data-breach-assessment"] },
  { q: "By when must we pay our staff their monthly salary in Singapore?", expect: ["salary-payment-timing"] },
  { q: "How many days of annual leave does an employee in Singapore get?", expect: ["annual-leave"] },
  { q: "One of our workers in Singapore got hurt on the job. Did we need insurance for that?", expect: ["wica-compulsory-insurance"] },
  { q: "Do we have to pay CPF for a permanent resident we hired in Singapore?", expect: ["cpf-who-must-contribute", "cpf-pr-graduated-rates"] },
  { q: "An employee we let go in Singapore says it was unfair. What can they do against us?", expect: ["wrongful-dismissal-claim", "wrongful-dismissal-burden", "tripartite-guidelines-wrongful-dismissal"] },
  { q: "Is overtime in Singapore paid at a higher rate, and how many extra hours are allowed?", expect: ["overtime", "hours-of-work"] },
  { q: "How do I register a trademark for my company's brand name in Singapore?", expect: [] },
];

const agent = researchAgentFromEnv({ ...process.env, GLD_RESEARCH_AGENT: process.env.GLD_RESEARCH_AGENT || "ollama" })!;
console.log(`Agent: ${agent.label}\n`);
const now = new Date();
let kwHits = 0, agHits = 0, agFallbacks = 0, totalMs = 0, tokIn = 0, tokOut = 0;
for (const c of CASES) {
  const kw = searchSgKnowledge(c.q, now).map((m) => m.provision.id);
  const r = await agent.retriever(c.q, now);
  const ag = r.matches.map((m) => m.provision.id);
  const hit = (ids: string[]) => (c.expect.length ? ids.some((id) => c.expect.includes(id)) : ids.length === 0);
  kwHits += hit(kw) ? 1 : 0;
  agHits += r.method === "agent" && hit(ag) ? 1 : 0;
  agFallbacks += r.method === "agent" ? 0 : 1;
  totalMs += r.ms;
  tokIn += r.tokens.prompt;
  tokOut += r.tokens.output;
  console.log(`Q: ${c.q}`);
  console.log(`   expected: ${c.expect.join(", ") || "(nothing relevant)"}`);
  console.log(`   keyword:  ${hit(kw) ? "HIT " : "miss"} ${kw.join(", ") || "(none)"}`);
  console.log(`   agent:    ${r.method !== "agent" ? `FELL BACK (${r.stop})` : hit(ag) ? "HIT " : "miss"} ${ag.join(", ") || "(none)"}  [${(r.ms / 1000).toFixed(0)} s, ${r.steps.length} steps, ${r.tokens.prompt}+${r.tokens.output} tokens]`);
  const extra = ag.filter((id) => !c.expect.includes(id));
  if (r.method === "agent" && extra.length) console.log(`   also picked (review): ${extra.join(", ")}`);
  console.log();
}
console.log(`Keyword search: ${kwHits}/${CASES.length} hit. Agent: ${agHits}/${CASES.length} hit, ${agFallbacks} fell back to keywords. Agent time: ${(totalMs / 1000).toFixed(0)} s in all, ${(totalMs / 1000 / CASES.length).toFixed(0)} s per question.`);
console.log(`Tokens: ${tokIn} read, ${tokOut} written (${Math.round(tokIn / CASES.length)} + ${Math.round(tokOut / CASES.length)} per question).`);
const pin = Number(process.env.PRICE_IN_PER_M), pout = Number(process.env.PRICE_OUT_PER_M);
if (pin > 0 && pout > 0) {
  const usd = (tokIn * pin + tokOut * pout) / 1e6;
  console.log(`Cost at $${pin}/M in and $${pout}/M out: $${usd.toFixed(5)} for ${CASES.length} questions, $${(usd / CASES.length).toFixed(6)} per question, about $${((usd / CASES.length) * 1000).toFixed(2)} per 1,000 questions.`);
}
