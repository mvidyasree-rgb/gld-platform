// Replays SAVED model extraction output through the deterministic rules. No model is called; no network.
// Not production code. This is the path the design uses: the model extracts { found, quote } per field,
// verifyExtraction checks the evidence, and the rules decide every status. The model's own KET judgements
// (test B of run-eval.mjs) are not used here.
//
// Run:  node scripts/sg/llm-eval/replay.mjs <raw.json> [--before-lib <dir>]
//   --before-lib: a directory holding an earlier copy of scripts/sg/lib (e.g. extracted with git show) to produce
//   the "before" column. Writes <raw>-replay.json and <raw>-replay.md next to the raw file.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { loadKb } from "../lib/kb.mjs";
import { DOCS, scenarioFor } from "./documents.mjs";
import { makeDocument, extractEmploymentContract } from "../lib/extract.mjs";

const clone = (o) => JSON.parse(JSON.stringify(o));

/** Facts the earlier pipeline derived for the KET check, recomputed from given fields (used only when it cannot run end to end). */
function legacyKetFacts(fields, doc) {
  return { fixed_term: false, has_fixed_allowances: fields.fixed_allowances?.found ? true : null, has_fixed_deductions: doc.facts.has_fixed_deductions, overtime_pay_applies: fields.overtime_excluded?.found ? false : null, has_other_salary_components: fields.other_salary_components?.found ? true : null, has_medical_benefits: null, has_probation: fields.probation?.found ? true : null, part4_covered: false, _evidence: {} };
}

/** lib: { runHiringFlow, evaluateKets }. Returns one entry per document. */
export function replay(kb, raw, lib, label) {
  return DOCS.map((doc) => {
    const model = raw.tests.extraction.find((t) => t.doc === doc.id)?.call?.parsed;
    if (!model) return { doc: doc.id, error: "no saved model output" };
    const scenario = scenarioFor(doc);
    // The evaluation asked the model for 26 fields. The others are taken from the rule-based extractor (marked in the
    // output), so that only the model's own answers are compared with the reference.
    const patterns = extractEmploymentContract(makeDocument(doc.text));
    const notAsked = Object.keys(patterns).filter((k) => !(k in model));
    const input = { ...clone(model), ...Object.fromEntries(notAsked.map((k) => [k, { found: patterns[k].found, quote: patterns[k].quote }])) };
    const reference = lib.runHiringFlow(kb, scenario); // the stand-in extractor, same rules
    const refKet = Object.fromEntries(reference.ket_check.items.map((i) => [i.n, i.status]));
    const refChecks = Object.fromEntries(reference.checklist.map((r) => [r.item, r.status]));
    const entry = { doc: doc.id, label: doc.label, lib: label, fields_not_asked: notAsked, reference: { ket: reference.ket_check.status, release: reference.release.status } };
    let run = null;
    try { run = lib.runHiringFlow(kb, scenario, { extract: () => clone(input) }); }
    catch (e) { entry.pipeline_error = `${e.name}: ${e.message}`; }
    let ketItems;
    if (run) {
      ketItems = run.ket_check.items;
      entry.model = { ket: run.ket_check.status, release: run.release.status, validation_failures: run.validation.failures, extraction: run.extraction_check?.summary ?? null, extraction_log: run.internal_audit?.extraction_log ?? run.extraction_check?.log ?? null };
      entry.checks_differing = run.checklist.filter((r) => r.status !== refChecks[r.item]).map((r) => ({ item: r.item, reference: refChecks[r.item], model_path: r.status }));
      entry.checks_false_pass = entry.checks_differing.filter((d) => d.model_path === "compliant").map((d) => d.item);
    } else {
      // The earlier pipeline could not run on model output; show what its KET evaluator alone would have decided.
      const k = lib.evaluateKets(kb, clone(input), legacyKetFacts(input, doc));
      ketItems = k.items;
      entry.model = { ket: k.status, release: "pipeline crashed", note: "KET evaluator run on its own, with the facts the earlier pipeline would have derived." };
    }
    entry.ket_items = ketItems.map((i) => ({ n: i.n, reference: refKet[i.n], model_path: i.status, ...(i.parts ? { parts: i.parts.map((p) => `${p.part}: ${p.status}`) } : {}) }));
    const d = makeDocument(doc.text);
    entry.ket_quotes_not_in_document = ketItems.flatMap((i) => [i.quote, i.candidate_quote, ...(i.parts ?? []).flatMap((p) => [p.quote, p.candidate_quote])]).filter(Boolean).filter((q) => !d.contains(q));
    entry.ket_false_pass = entry.ket_items.filter((i) => i.model_path === "compliant" && i.reference !== "compliant").map((i) => i.n);
    entry.ket_false_missing = entry.ket_items.filter((i) => i.model_path === "risk" && i.reference !== "risk").map((i) => i.n);
    entry.ket_agree = entry.ket_items.filter((i) => i.model_path === i.reference).length;
    return entry;
  });
}

export function replayMarkdown(rawFile, after, before) {
  const L = [];
  L.push(`# Replay of saved model output through the deterministic rules`, ``);
  L.push(`Source: \`${path.basename(rawFile)}\` (test A extraction output, saved during the local run). No model was called for this replay.`);
  L.push(`Path replayed: model extraction ({found, quote} per field) → intake check (verifyExtraction) → existing rules → statuses.`);
  L.push(`Reference: the same rules on the prototype's rule-based extractor. Synthetic data only. Not production; no lawyer review.`);
  L.push(`The evaluation asked the model for 26 of the 34 fields; the other ${after[0]?.fields_not_asked?.length ?? ""} (${(after[0]?.fields_not_asked ?? []).join(", ")}) are filled from the rule-based extractor in both columns, so only the model's own answers differ.`, ``);
  const table = (rows, title) => {
    L.push(`## ${title}`, ``, `| Document | KET result: reference / model path | KET items agreeing | False passes (model path compliant, reference not) | False "missing" (model path risk, reference not) | Release | Notes |`, `|---|---|---|---|---|---|---|`);
    for (const r of rows) L.push(`| ${r.doc} | ${r.reference.ket} / ${r.model.ket} | ${r.ket_agree}/18 | ${r.ket_false_pass.length ? r.ket_false_pass.map((n) => `item ${n}`).join(", ") : "none"} | ${r.ket_false_missing.length ? r.ket_false_missing.map((n) => `item ${n}`).join(", ") : "none"} | ${r.model.release} | ${[r.pipeline_error ? `pipeline crashed (${r.pipeline_error}); KET evaluator run alone` : "", r.model.validation_failures?.length ? `blocked: ${r.model.validation_failures.join("; ")}` : "", r.ket_quotes_not_in_document.length ? `KET evidence includes ${r.ket_quotes_not_in_document.length} quote(s) not in the document: ${r.ket_quotes_not_in_document.map((q) => `"${q}"`).join(", ")}` : ""].filter(Boolean).join("; ")} |`);
    L.push(``);
  };
  if (before) table(before, "Before (commit 26a6780 rules, no intake check)");
  table(after, "After (intake check + rules)");
  L.push(`## After: item-level differences from the reference`, ``);
  for (const r of after) {
    const diff = r.ket_items.filter((i) => i.model_path !== i.reference);
    L.push(`**${r.doc}**: KET items ${diff.length ? diff.map((i) => `${i.n} ${i.reference} → ${i.model_path}${i.parts ? ` (${i.parts.join(", ")})` : ""}`).join("; ") : "identical"}.`);
    L.push(`Other checks: ${r.checks_differing.length ? r.checks_differing.map((d) => `\`${d.item}\` ${d.reference} → ${d.model_path}`).join("; ") : "identical"}. False passes among all checks: ${r.checks_false_pass.length ? r.checks_false_pass.join(", ") : "none"}.`);
    const ev = (r.model.extraction_log ?? []).filter((l) => l.event !== "value_mismatch");
    L.push(`Intake log: ${ev.length ? ev.map((l) => `${l.field} ${l.event}${l.reasons ? ` (${l.reasons.join("; ")})` : ""}`).join("; ") : "nothing rejected or flagged"}.`, ``);
  }
  return L.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rawFile = path.resolve(process.argv[2] ?? "");
  const raw = JSON.parse(fs.readFileSync(rawFile, "utf8"));
  const kb = loadKb();
  const libAt = async (dir) => ({ ...(await import(pathToFileURL(path.join(dir, "pipeline.mjs")).href)), ...(await import(pathToFileURL(path.join(dir, "kets.mjs")).href)) });
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib");
  const after = replay(kb, raw, await libAt(here), "current");
  const bi = process.argv.indexOf("--before-lib");
  const before = bi > 0 ? replay(kb, raw, await libAt(path.resolve(process.argv[bi + 1])), "before") : null;
  const base = rawFile.replace(/-raw\.json$/, "");
  fs.writeFileSync(`${base}-replay.json`, JSON.stringify({ generated_at: new Date().toISOString(), source: path.basename(rawFile), before, after }, null, 2) + "\n");
  fs.writeFileSync(`${base}-replay.md`, replayMarkdown(rawFile, after, before) + "\n");
  console.log(JSON.stringify({ before: before?.map((r) => ({ doc: r.doc, ket: r.model.ket, false_pass: r.ket_false_pass, false_missing: r.ket_false_missing, error: r.pipeline_error })), after: after.map((r) => ({ doc: r.doc, ket: r.model.ket, ref: r.reference.ket, false_pass: r.ket_false_pass, false_missing: r.ket_false_missing, checks_false_pass: r.checks_false_pass, release: r.model.release })) }, null, 1));
}
