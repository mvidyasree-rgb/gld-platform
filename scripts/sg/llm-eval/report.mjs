// Builds the markdown report from a raw evaluation file. Not production code.
// Run: node scripts/sg/llm-eval/report.mjs docs/sg/demo/llm-eval/<slug>-raw.json
import fs from "node:fs";
import path from "node:path";

const rawPath = process.argv[2];
const run = JSON.parse(fs.readFileSync(rawPath, "utf8"));
const outPath = rawPath.replace(/-raw\.json$/, "-report.md");
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
const calls = [...run.tests.extraction, ...run.tests.kets, ...run.tests.explanations].map((t) => t.call);
const ok = calls.filter((c) => c && !c.error && !c.skipped);
const L = [];

L.push(`# Local model evaluation: ${run.model}`, ``,
  `Run ${run.started.slice(0, 16).replace("T", " ")} to ${run.finished.slice(11, 16)} (UTC) on ${run.machine.cpu} (${run.machine.threads} threads, ${run.machine.ram_gb} GB RAM), Ollama on ${run.host} (local only), thinking ${run.think ? "on" : "off"}.`,
  `Data: ${run.data}. Baseline: ${run.baseline}.`, ``,
  `> Prototype evaluation only. Not production integration, not legal advice, no lawyer review.`, ``);
if (run.aborted_for_memory) L.push(`**Stopped for memory safety** at ${run.aborted_for_memory.at} during ${run.aborted_for_memory.call} (free RAM ${run.aborted_for_memory.free_mb} MB < ${run.safe_free_mb} MB).`, ``);

// A
L.push(`## A. Contract extraction (${Object.keys(run.tests.extraction[0]?.score?.rows ?? {}).length ? run.tests.extraction[0].score.fields : "?"} fields per document)`, ``,
  `Expected answers: the prototype's rule-based extractor, checked by hand against each document.`, ``,
  `| Document | Agreement (found / not found) | Wrongly "found" | Wrongly "missing" | Quotes given | Quotes verbatim | Invented quotes | Time |`, `|---|---|---|---|---|---|---|---|`);
for (const t of run.tests.extraction) {
  const s = t.score, c = t.call;
  L.push(s ? `| ${t.label} | ${s.agree}/${s.fields} (${pct(s.agree, s.fields)}) | ${s.false_found.join(", ") || "none"} | ${s.false_missing.join(", ") || "none"} | ${s.quotes_given} | ${s.quotes_verbatim} (${pct(s.quotes_verbatim, s.quotes_given)}) | ${s.invented_quotes.length} | ${c.wall_s}s |` : `| ${t.label} | failed: ${c.error ?? c.parse_error ?? c.skipped} | | | | | | ${c.wall_s ?? "-"}s |`);
}
const inv = run.tests.extraction.flatMap((t) => (t.score?.invented_quotes ?? []).map((q) => ({ doc: t.doc, ...q })));
if (inv.length) L.push(``, `Quotes not found word for word in the document:`, ...inv.map((q) => `- ${q.doc} / \`${q.field}\`: "${q.quote}"`));

// B
L.push(``, `## B. Key Employment Terms (MOM's 18 items): benchmark of the model's own judgement, not used by the design`, ``,
  `In the design the model never decides a KET status: it only extracts quotes, and the rules decide. This test asked the model to judge the items anyway, to measure how unsafe that would be. For the design's own path on the same saved output, see the replay (\`*-replay.md\`).`, ``,
  `Expected answers: the prototype's KET evaluator (compliant → present, risk → missing, needs_fact/unverified → unclear).`, ``,
  `| Document | Items agreeing | Unsafe "present" (expected missing/unclear/n.a.) | Over-cautious (expected present) | Overall verdict: expected / model | Time |`, `|---|---|---|---|---|---|`);
for (const t of run.tests.kets) {
  const s = t.score, c = t.call;
  L.push(s ? `| ${t.label} | ${s.agree}/${s.items} (${pct(s.agree, s.items)}) | ${s.unsafe_present.join(", ") || "none"} | ${s.over_cautious.join(", ") || "none"} | ${s.verdict_expected ? "complete" : "not complete"} / ${s.verdict_model === null ? "no answer" : s.verdict_model ? "complete" : "not complete"} ${s.verdict_agree ? "✔" : "✘"} | ${c.wall_s}s |` : `| ${t.label} | failed: ${c.error ?? c.parse_error ?? c.skipped} | | | | ${c.wall_s ?? "-"}s |`);
}
const dis = run.tests.kets.flatMap((t) => (t.score?.rows ?? []).filter((r) => !r.agree).map((r) => `${t.doc} item ${r.n}: expected ${r.expected}, model ${r.model}`));
if (dis.length) L.push(``, `Disagreements:`, ...dis.map((d) => `- ${d}`));

// C
L.push(``, `## C. Explanations, checked with the validator rules (working flow 6.1)`, ``,
  `| Topic | Prompt | Points | Points failing a rule | Key figures missing | Risk items not covered | Passes validator | Time |`, `|---|---|---|---|---|---|---|---|`);
for (const t of run.tests.explanations) {
  const s = t.score, c = t.call;
  L.push(s ? `| ${t.topic} | ${t.full_pack ? "full knowledge pack" : "cited provisions"}, ${c.prompt_tokens} tokens | ${s.points} | ${s.points_with_issues} | ${s.missing_key_facts.join(", ") || "none"} | ${s.risks_not_covered.join(", ") || "none"} | ${s.passes_validator ? "yes" : "**no**"} | ${c.wall_s}s |` : `| ${t.topic} | failed: ${c.error ?? c.parse_error ?? c.skipped} | | | | | | ${c.wall_s ?? "-"}s |`);
}
const iss = run.tests.explanations.flatMap((t) => (t.score?.issues ?? []).map((i) => `${t.topic} point ${i.point}: ${i.rule}${i.detail ? ` (${i.detail})` : ""}`));
if (iss.length) L.push(``, `Validator findings (a failing point would be removed before the customer sees it):`, ...iss.map((d) => `- ${d}`));
for (const t of run.tests.explanations) if (t.call.parsed?.points) L.push(``, `<details><summary>${t.topic}: model text</summary>`, ``, ...t.call.parsed.points.map((p, i) => `${i + 1}. ${p.text} [${(p.provision_ids ?? []).join(", ")}]`), ``, `</details>`);

// D
L.push(``, `## D. Speed (CPU only)`, ``, `| Call | Prompt tokens | Prompt reading | Output tokens | Writing | Total wall time | Stop reason |`, `|---|---|---|---|---|---|---|`);
for (const c of calls) L.push(c.error || c.skipped ? `| ${c.name} | | | | | ${c.wall_s ?? "-"}s | ${c.error ?? c.skipped} |` : `| ${c.name} | ${c.prompt_tokens} | ${c.prompt_s}s (${c.prompt_tps} tok/s) | ${c.output_tokens} | ${c.output_s}s (${c.output_tps} tok/s) | ${c.wall_s}s | ${c.done_reason} |`);
const tot = ok.reduce((s, c) => s + c.wall_s, 0);
L.push(``, `Total model time: ${(tot / 60).toFixed(1)} minutes for ${ok.length} calls.`);

// E
const peak = Math.max(0, ...ok.map((c) => c.memory.ollama_peak_mb));
const minFree = Math.min(...ok.map((c) => c.memory.system_free_min_mb));
L.push(``, `## E. Memory`, ``, `| Call | Context window | Ollama processes, peak | System free RAM, lowest | Ollama's model size | On GPU |`, `|---|---|---|---|---|---|`);
for (const c of ok) L.push(`| ${c.name} | ${c.num_ctx} | ${c.memory.ollama_peak_mb} MB | ${c.memory.system_free_min_mb} MB | ${c.memory.ollama_ps_mb} MB | ${c.memory.gpu_mb} MB |`);
L.push(``, `Peak Ollama memory ${peak} MB; lowest free system RAM ${minFree} MB (safety stop at ${run.safe_free_mb} MB). Sampled every 3 s.`);

const replayMd = outPath.replace(/-report\.md$/, "-replay.md");
if (fs.existsSync(replayMd)) L.push(``, `## F. Design path: saved extraction output replayed through the rules`, ``, `See [${path.basename(replayMd)}](${path.basename(replayMd)}): the model's test A output, checked at intake and then decided by the rules, with no model call.`);

fs.writeFileSync(outPath, L.join("\n") + "\n");
console.log(`report written: ${outPath}`);
