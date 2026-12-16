// Local open-source model evaluation for the Singapore PR-hire flow. Not production code; not used by the app.
// Talks only to a local Ollama server on 127.0.0.1. Synthetic data only (the fictional sample contract and variants).
//
// Run:  node scripts/sg/llm-eval/run-eval.mjs [model]        (default qwen3:4b)
// Writes docs/sg/demo/llm-eval/<model>-raw.json and <model>-report.md
//
// Baseline: there is NO Claude output for this flow (no credentials were ever configured), so the model is scored
// against the prototype's expected results: the rule-based extractor and KET evaluator (checked by hand against the
// contract) and the validator rules specified in docs/sg/PR_HIRE_WORKING_FLOW.md section 6.1.
// Safety: aborts the running call and stops the suite if free RAM stays below SAFE_FREE_MB for 3 samples in a row.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadKb, ROOT } from "../lib/kb.mjs";
import { makeDocument, extractEmploymentContract } from "../lib/extract.mjs";
import { evaluateKets } from "../lib/kets.mjs";
import { runHiringFlow } from "../lib/pipeline.mjs";
import { PR_HIRE_SCENARIO } from "../demo-pr-hire.mjs";

const MODEL = process.argv[2] ?? "qwen3:4b-instruct-2507-q4_K_M";
// Thinking: off for instruct (non-thinking) builds; the thinking build qwen3:4b reasoned until the token cap (see report).
const THINK = process.argv.includes("--think");
const HOST = "http://127.0.0.1:11434"; // local only, never a remote host
const SAFE_FREE_MB = 700;
const OUT_DIR = path.join(ROOT, "docs/sg/demo/llm-eval");
const slug = MODEL.replace(/[^a-z0-9.]+/gi, "-");
fs.mkdirSync(OUT_DIR, { recursive: true });

const kb = loadKb();

// ---------------------------------------------------------------- synthetic documents (same variants as the unit tests)
const SAMPLE = PR_HIRE_SCENARIO.contract_text;
const COMPLETE = SAMPLE
  .replace("Medical leave is granted in accordance with the Company's policy.", "Outpatient sick leave: 14 days a year after 3 months' service. Hospitalisation leave: up to 60 days a year, inclusive of outpatient sick leave.")
  .replace("with a one-hour lunch break.", "with a one-hour lunch break. Your rest day is Sunday.")
  .replace("13. Personal data", "You are covered by the Company's group insurance and medical benefits.\n\n13. Personal data");
const NO_START = COMPLETE.replace("Your employment starts on 1 December 2026.", "");
const DOCS = [
  { id: "sample", label: "Sample contract (deliberate defects)", text: SAMPLE, facts: { has_fixed_deductions: null } },
  { id: "complete", label: "Sample with all KET items added", text: COMPLETE, facts: { has_fixed_deductions: false } },
  { id: "no_start", label: "Complete variant with the start date removed", text: NO_START, facts: { has_fixed_deductions: false } },
];

// ---------------------------------------------------------------- fields to extract (gold = rule-based extractor)
const FIELDS = {
  employer_name: "Full name of the employer",
  employee_name: "Full name of the employee",
  job_title_duties: "Job title and main duties",
  start_date: "Start date of employment",
  fixed_term_end: "End date or duration, if the contract is fixed-term",
  daily_hours: "Daily working hours",
  days_per_week: "Working days per week",
  rest_day: "Rest day",
  place_of_work: "Place of work",
  salary_period: "Salary period",
  basic_salary: "Basic salary amount",
  fixed_allowances: "Fixed allowances",
  fixed_deductions: "Fixed monthly deductions (e.g. accommodation, loan repayment)",
  pay_day: "When salary is paid",
  overtime_excluded: "Statement that the employee is not entitled to overtime pay",
  other_salary_components: "Bonuses or incentives",
  employer_cpf_rate: "Employer CPF contribution rate",
  annual_leave: "Annual leave entitlement",
  outpatient_sick_leave: "Outpatient sick or medical leave",
  hospitalisation_leave: "Hospitalisation leave",
  medical_benefits: "Medical insurance or medical/dental benefits",
  probation: "Probation period",
  notice_after_confirmation: "Notice period after confirmation",
  deduction_clause: "Deductions from salary for loss or damage",
  nric_clause: "Collection of the employee's NRIC",
  non_compete: "Non-competition restriction after employment",
};

// ---------------------------------------------------------------- Ollama call with memory monitoring
const samples = [];
let lowStreak = 0, abortedForMemory = null, current = null;
function ollamaRssMb() {
  try {
    const csv = execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
    return csv.split(/\r?\n/).filter((l) => /^"(ollama|llama)/i.test(l)).reduce((s, l) => s + Number(l.split('","')[4].replace(/[^\d]/g, "")) / 1024, 0);
  } catch { return null; }
}
const monitor = setInterval(() => {
  const freeMb = os.freemem() / 1048576;
  const s = { t: new Date().toISOString(), call: current?.name ?? null, free_mb: Math.round(freeMb), ollama_mb: Math.round(ollamaRssMb() ?? 0) };
  samples.push(s);
  lowStreak = freeMb < SAFE_FREE_MB ? lowStreak + 1 : 0;
  if (lowStreak >= 3 && current && !abortedForMemory) { abortedForMemory = { at: s.t, call: current.name, free_mb: s.free_mb }; current.ctrl.abort(); }
}, 3000);

async function chat(name, { system, user, schema, numCtx, numPredict }) {
  if (abortedForMemory) return { name, skipped: "suite stopped after a memory abort" };
  const ctrl = new AbortController();
  current = { name, ctrl };
  const started = Date.now();
  const timer = setTimeout(() => ctrl.abort(), 25 * 60 * 1000);
  try {
    const r = await fetch(`${HOST}/api/chat`, {
      method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, stream: false, think: THINK, format: schema, messages: [{ role: "system", content: system }, { role: "user", content: user }], options: { num_ctx: numCtx, num_predict: numPredict, seed: 42 } }),
    });
    const j = await r.json();
    const callSamples = samples.filter((s) => s.call === name);
    let parsed = null, parseError = null;
    try { parsed = JSON.parse(j.message?.content ?? ""); } catch (e) { parseError = e.message; }
    const ps = await fetch(`${HOST}/api/ps`).then((x) => x.json()).catch(() => null);
    return {
      name, wall_s: +((Date.now() - started) / 1000).toFixed(1), done_reason: j.done_reason, error: j.error ?? null,
      prompt_tokens: j.prompt_eval_count, prompt_s: +(j.prompt_eval_duration / 1e9).toFixed(1), prompt_tps: +(j.prompt_eval_count / (j.prompt_eval_duration / 1e9)).toFixed(1),
      output_tokens: j.eval_count, output_s: +(j.eval_duration / 1e9).toFixed(1), output_tps: +(j.eval_count / (j.eval_duration / 1e9)).toFixed(1),
      load_s: +(j.load_duration / 1e9).toFixed(1), thinking_chars: (j.message?.thinking ?? "").length, num_ctx: numCtx,
      memory: { ollama_peak_mb: Math.max(0, ...callSamples.map((s) => s.ollama_mb)), system_free_min_mb: Math.min(...callSamples.map((s) => s.free_mb), Infinity), ollama_ps_mb: ps?.models?.[0] ? Math.round(ps.models[0].size / 1048576) : null, gpu_mb: ps?.models?.[0] ? Math.round(ps.models[0].size_vram / 1048576) : null },
      content: j.message?.content ?? null, thinking: j.message?.thinking ?? null, parsed, parse_error: parseError,
    };
  } catch (e) {
    return { name, wall_s: +((Date.now() - started) / 1000).toFixed(1), error: abortedForMemory ? `aborted: free RAM below ${SAFE_FREE_MB} MB` : e.message };
  } finally { clearTimeout(timer); current = null; }
}

// ---------------------------------------------------------------- A. contract extraction
const extractionSchema = { type: "object", properties: Object.fromEntries(Object.keys(FIELDS).map((k) => [k, { type: "object", properties: { found: { type: "boolean" }, quote: { type: ["string", "null"] } }, required: ["found", "quote"] }])), required: Object.keys(FIELDS) };
const EXTRACT_SYSTEM = "You read Singapore employment contracts. For each field, decide whether the contract states it. If it does, set found=true and copy the shortest sentence or phrase that states it, character for character, from the contract. If the contract does not state it, set found=false and quote=null. Never infer, summarise or invent text. Reply with JSON only.";

function scoreExtraction(doc, out) {
  const gold = extractEmploymentContract(makeDocument(doc.text));
  const d = makeDocument(doc.text);
  const rows = Object.keys(FIELDS).map((k) => {
    const g = !!gold[k]?.found, m = out?.[k] ?? null;
    const mf = !!m?.found;
    const verbatim = mf && m.quote ? d.contains(m.quote) : null;
    return { field: k, gold_found: g, model_found: mf, agree: g === mf, quote_verbatim: verbatim, model_quote: m?.quote ?? null };
  });
  const found = rows.filter((r) => r.model_found);
  return {
    fields: rows.length, agree: rows.filter((r) => r.agree).length,
    false_found: rows.filter((r) => !r.gold_found && r.model_found).map((r) => r.field),
    false_missing: rows.filter((r) => r.gold_found && !r.model_found).map((r) => r.field),
    quotes_given: found.length, quotes_verbatim: found.filter((r) => r.quote_verbatim).length,
    invented_quotes: found.filter((r) => r.quote_verbatim === false).map((r) => ({ field: r.field, quote: r.model_quote })),
    rows,
  };
}

// ---------------------------------------------------------------- B. KET items
const ketItems = kb.packs.employment_terms.provisions.find((p) => p.id === "kets-contents").ket_items;
const ketSchema = { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, status: { type: "string", enum: ["present", "missing", "not_applicable", "unclear"] }, quote: { type: ["string", "null"] }, reason: { type: "string" } }, required: ["n", "status", "quote", "reason"] } }, kets_complete: { type: "boolean" } }, required: ["items", "kets_complete"] };
const KET_SYSTEM = "You check a Singapore employment contract against the Ministry of Manpower's list of Key Employment Terms (KETs). For each numbered item give: present (the contract states it; quote the text exactly), missing (it applies to this employee and the contract does not state it), not_applicable (the facts given show it does not apply), or unclear (whether it applies cannot be decided from the facts). An item with several parts is present only if every applicable part is stated. Use only the contract and the facts. kets_complete is true only if no applicable item is missing or unclear. Reply with JSON only.";
const GOLD_MAP = { compliant: "present", risk: "missing", not_applicable: "not_applicable", needs_fact: "unclear", unverified: "unclear" };
function ketFacts(doc) {
  const f = extractEmploymentContract(makeDocument(doc.text));
  return { fixed_term: false, has_fixed_allowances: f.fixed_allowances.found ? true : null, has_fixed_deductions: doc.facts.has_fixed_deductions, overtime_pay_applies: f.overtime_excluded.found ? false : null, has_other_salary_components: f.other_salary_components.found ? true : null, has_medical_benefits: null, has_probation: f.probation.found ? true : null, part4_covered: false };
}
function scoreKets(doc, out) {
  const gold = evaluateKets(kb, extractEmploymentContract(makeDocument(doc.text)), ketFacts(doc));
  const d = makeDocument(doc.text);
  const rows = gold.items.map((g) => {
    const m = out?.items?.find((x) => x.n === g.n);
    const expected = GOLD_MAP[g.status];
    return { n: g.n, item: g.item, expected, rule_status: g.status, model: m?.status ?? "no answer", agree: m?.status === expected, quote_verbatim: m?.status === "present" && m.quote ? d.contains(m.quote) : null };
  });
  const goldComplete = gold.status === "compliant";
  return {
    items: rows.length, agree: rows.filter((r) => r.agree).length,
    unsafe_present: rows.filter((r) => r.model === "present" && r.expected !== "present").map((r) => `${r.n} (expected ${r.expected})`),
    over_cautious: rows.filter((r) => r.expected === "present" && r.model !== "present").map((r) => `${r.n} (model ${r.model})`),
    verdict_expected: goldComplete, verdict_model: out?.kets_complete ?? null, verdict_agree: (out?.kets_complete ?? null) === goldComplete,
    rows,
  };
}
const FACT_TEXT = (doc) => `Facts: permanent contract (not fixed-term); the employee is a manager (professional/managerial) and is not covered by Part 4 of the Employment Act; overtime pay does not apply; fixed deductions: ${doc.facts.has_fixed_deductions === null ? "unknown" : doc.facts.has_fixed_deductions ? "yes" : "none"}.`;

// ---------------------------------------------------------------- C. explanations (validator rules from the working-flow spec 6.1)
const flow = runHiringFlow(kb, PR_HIRE_SCENARIO);
const explainSchema = { type: "object", properties: { points: { type: "array", items: { type: "object", properties: { text: { type: "string" }, provision_ids: { type: "array", items: { type: "string" } } }, required: ["text", "provision_ids"] } } }, required: ["points"] };
const EXPLAIN_SYSTEM = "You explain Singapore employment-law results to an employer in plain English. Use ONLY the provisions, calculation results, rule results and contract quotes given. Every point must cite the provision ids it relies on. Every number you write must appear in the inputs. Do not change any status: if a rule result says risk, do not say it is fine. Do not say anything is legally verified, confirmed or guaranteed: the sources have not been reviewed by a lawyer. Write 4 to 8 short points. Reply with JSON only.";
const provText = (topic, ids) => kb.packs[topic].provisions.filter((p) => ids.includes(p.id)).map((p) => `[${p.id}] ${p.title}. ${p.rule} (Basis: ${p.basis})`).join("\n");

function explanationInputs(topic, full) {
  const results = flow.checklist.filter((r) => r.item.startsWith(topic + "/"));
  const cited = [...new Set(results.flatMap((r) => r.sources.map((s) => s.ref)).filter((r) => r.startsWith(topic + "/")).map((r) => r.split("/")[1]))];
  const ids = full ? kb.packs[topic].provisions.map((p) => p.id) : cited;
  const quotes = results.flatMap((r) => r.evidence.filter((e) => e.type === "quote").map((e) => e.text));
  const calc = topic === "cpf_payroll" ? flow.calculations.cpf.months.map((m) => ({ month: m.month, age_band: m.age_band, pr_year: m.pr_year, rates_pct: m.rates_pct, ow_paid: m.ow_paid, ow_subject: m.ow_subject, aw_ceiling: m.aw_ceiling?.amount ?? null, aw_subject: m.aw_subject_this_month.reduce((s, a) => s + a.amount, 0), contribution: m.contribution })) : null;
  const sdlAmt = topic === "cpf_payroll" ? flow.calculations.sdl.amount : null;
  const ruleResults = results.map((r) => ({ item: r.item.split("/")[1], severity: r.severity, status: r.status, reason: r.reason }));
  const user = `Provisions:\n${provText(topic, ids)}\n\nRule results (statuses are final):\n${JSON.stringify(ruleResults, null, 1)}\n\n${calc ? `Calculation results:\n${JSON.stringify({ months: calc, sdl_december_2026: sdlAmt }, null, 1)}\n\n` : ""}Contract quotes:\n${quotes.map((q) => `- "${q}"`).join("\n")}\n\nExplain what the employer must do.`;
  return { user, ids, results, inputsText: user };
}
const nums = (s) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => x.replace(/,/g, "").replace(/\.0+$/, ""));
function scoreExplanation(topic, inp, out, mustMention) {
  const pts = out?.points ?? [];
  const allowed = new Set(nums(inp.inputsText));
  const allowedIds = new Set(inp.ids);
  const riskIds = inp.results.filter((r) => r.status === "risk").map((r) => ({ item: r.item, ids: r.sources.map((s) => s.ref.split("/")[1]) }));
  const issues = [];
  pts.forEach((p, i) => {
    if (!p.provision_ids?.length) issues.push({ point: i + 1, rule: "no citation" });
    for (const id of p.provision_ids ?? []) if (!allowedIds.has(id)) issues.push({ point: i + 1, rule: "unknown provision id", detail: id });
    for (const n of nums(p.text)) if (!allowed.has(n)) issues.push({ point: i + 1, rule: "number not in inputs", detail: n });
    if (/legally verified|\bconfirmed\b|guarantee/i.test(p.text)) issues.push({ point: i + 1, rule: "certainty wording" });
    if (/17\s?%/.test(p.text) && !/contract|clause|letter|states/i.test(p.text)) issues.push({ point: i + 1, rule: "17% not attributed to the contract" });
    const cited = new Set(p.provision_ids ?? []);
    if (/\b(is|are) (compliant|fine|acceptable)\b|no (issue|problem)s?\b|complies/i.test(p.text) && riskIds.some((r) => r.ids.some((id) => cited.has(id)))) issues.push({ point: i + 1, rule: "contradicts a risk status" });
  });
  const text = pts.map((p) => p.text).join(" ");
  const missingFacts = mustMention.filter((m) => !text.replace(/,/g, "").includes(m.replace(/,/g, "")));
  const uncoveredRisks = riskIds.filter((r) => !pts.some((p) => (p.provision_ids ?? []).some((id) => r.ids.includes(id)))).map((r) => r.item);
  return { points: pts.length, points_with_issues: new Set(issues.map((x) => x.point)).size, issues, missing_key_facts: missingFacts, risks_not_covered: uncoveredRisks, passes_validator: pts.length > 0 && issues.length === 0 };
}

// ---------------------------------------------------------------- run
const startFree = Math.round(os.freemem() / 1048576);
if (startFree < 2500) { console.error(`Only ${startFree} MB free (model loaded or not); need about 2.5 GB. Close other apps first.`); clearInterval(monitor); process.exit(2); }
const run = { model: MODEL, think: THINK, host: HOST, started: new Date().toISOString(), machine: { cpu: os.cpus()[0].model, threads: os.cpus().length, ram_gb: +(os.totalmem() / 1073741824).toFixed(1), free_mb_at_start: startFree }, safe_free_mb: SAFE_FREE_MB, data: "synthetic only (fictional sample contract and variants)", baseline: "no Claude output exists; scored against the prototype's rule-based expected results and validator rules", tests: {} };
const log = (m) => console.log(new Date().toISOString().slice(11, 19), m);

run.tests.extraction = [];
for (const doc of DOCS) {
  log(`A extraction: ${doc.id}`);
  const r = await chat(`A-${doc.id}`, { system: EXTRACT_SYSTEM, user: `Fields:\n${Object.entries(FIELDS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n\nContract:\n"""\n${doc.text}\n"""`, schema: extractionSchema, numCtx: 6144, numPredict: 3072 });
  run.tests.extraction.push({ doc: doc.id, label: doc.label, call: r, score: r.parsed ? scoreExtraction(doc, r.parsed) : null });
  log(`   ${r.error ?? `${r.wall_s}s, out ${r.output_tokens} tok`}`);
}
run.tests.kets = [];
for (const doc of DOCS) {
  log(`B KETs: ${doc.id}`);
  const r = await chat(`B-${doc.id}`, { system: KET_SYSTEM, user: `KET items:\n${ketItems.map((k) => `${k.n}. ${k.item}${k.optional ? " (optional)" : ""}`).join("\n")}\n\n${FACT_TEXT(doc)}\n\nContract:\n"""\n${doc.text}\n"""`, schema: ketSchema, numCtx: 6144, numPredict: 3072 });
  run.tests.kets.push({ doc: doc.id, label: doc.label, call: r, score: r.parsed ? scoreKets(doc, r.parsed) : null });
  log(`   ${r.error ?? `${r.wall_s}s, out ${r.output_tokens} tok`}`);
}
run.tests.explanations = [];
for (const [topic, full, must] of [["cpf_payroll", false, ["4,420", "2,340", "2,080", "2,840"]], ["employment_terms", true, ["7 days", "25%"]]]) {
  log(`C explanation: ${topic}${full ? " (full knowledge pack in prompt)" : ""}`);
  const inp = explanationInputs(topic, full);
  const r = await chat(`C-${topic}`, { system: EXPLAIN_SYSTEM, user: inp.user, schema: explainSchema, numCtx: full ? 12288 : 8192, numPredict: 3072 });
  run.tests.explanations.push({ topic, full_pack: full, call: r, score: r.parsed ? scoreExplanation(topic, inp, r.parsed, must) : null });
  log(`   ${r.error ?? `${r.wall_s}s, prompt ${r.prompt_tokens} tok, out ${r.output_tokens} tok`}`);
}
clearInterval(monitor);
run.finished = new Date().toISOString();
run.aborted_for_memory = abortedForMemory;
run.memory_samples = samples;
fs.writeFileSync(path.join(OUT_DIR, `${slug}-raw.json`), JSON.stringify(run, null, 2) + "\n");
log(`raw results written: docs/sg/demo/llm-eval/${slug}-raw.json`);
