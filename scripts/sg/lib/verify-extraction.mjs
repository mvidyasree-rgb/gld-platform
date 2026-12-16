// Checks every extracted field before any rule sees it (prototype). Not production code.
//
// The extractor (the LLM in the product; regular expressions in this prototype) may only say, per field,
// whether the document states it and quote the text: { found, quote }. Anything else it returns (a status,
// "present", a value, a reason) is discarded and logged. This step decides only what EVIDENCE exists:
//
//   verified        the quote is in the document word for word and is about this field
//   reference_only  (leave fields) the quote names the leave but states no days and refers to a policy
//   not_stated      the extractor says the document does not state it, and the deterministic patterns agree
//   possibly_stated the extractor says "not stated", but the deterministic patterns found text that may state it
//   rejected        a quote was given but failed a check (reasons recorded); it is never used as evidence
//   negated         the quote is in the document and about this field, but says the item is absent or excluded
//                   ("No rest day is provided"). Never evidence that the item is provided; qualified: true when the
//                   negation is limited to a period ("during probation"). No legal consequence is drawn here.
//   conflicting     (decisive fields) the document states the field in more than one clause, with different values.
//                   Found by scanning the whole document, whatever the extractor quoted; every clause and its value is
//                   kept in `conflicts`. Which clause prevails is never decided here.
//
// It never decides compliance. The rules in kets.mjs and pipeline.mjs decide every status from these states;
// a verified quote is not "compliant", and a rejected quote is not "missing".
import { normalise } from "./extract.mjs";
import { FIELD_SPECS, DECISIVE, STATEMENT_SCOPE, sameItem, DEFAULT_MIN_QUOTE, LEAVE_REFERENCE, NEGATION_QUALIFIER, NEGATION_EXCEPTION } from "./field-specs.mjs";

export const EVIDENCE_STATE = Object.freeze({ VERIFIED: "verified", REFERENCE_ONLY: "reference_only", NOT_STATED: "not_stated", POSSIBLY_STATED: "possibly_stated", REJECTED: "rejected", NEGATED: "negated", CONFLICTING: "conflicting", LAW_REFERENCE: "law_reference" });
const ALLOWED_KEYS = new Set(["found", "quote", "value"]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Checks one quote against the document and the field's rules.
 * Returns { ok, reasons, location, value, reference_only } or, for a negative statement, { ok: false, negated: true,
 * qualified, location, reasons }. Order: in the document word for word; long enough; negative statement; field rules.
 */
export function checkQuote(doc, name, quote) {
  const spec = FIELD_SPECS[name];
  const reasons = [];
  if (typeof quote !== "string" || !normalise(quote)) return { ok: false, reasons: ["no quote given"] };
  const location = doc.locate(quote);
  if (!location) reasons.push("not found word for word in the document");
  const q = normalise(quote);
  const shortAccepted = !!location && !!spec.shortOk?.test(q) && (!spec.shortContext || spec.shortContext.test(doc.contextOf?.(location)?.part ?? q));
  if (q.length < (spec.min ?? DEFAULT_MIN_QUOTE) && !shortAccepted) reasons.push(`too short to identify the clause (${q.length} characters)`);
  // A negative statement is checked only once the quote is known to be in the document, so an invented "none" is
  // rejected like any other invented quote. With an exception ("no deductions other than ...") it is not read.
  if (!reasons.length && (spec.negative ?? []).some((re) => re.test(q))) {
    if (NEGATION_EXCEPTION.test(q)) return { ok: false, reasons: ["a negative statement with an exception; not read either way"], location };
    return { ok: false, negated: true, qualified: NEGATION_QUALIFIER.test(q), reasons: [`states that there is no ${spec.label.replace(/^(?:the|a) /, "")}`], location };
  }
  // Conditional statement (G6): checked on the quote and on the clause part it sits in, so a fragment cut out of
  // "If a rest day is granted, it will be Sunday." is read as the conditional clause it comes from.
  if (!reasons.length && spec.conditional) {
    const part = doc.contextOf?.(location)?.part ?? q;
    if (spec.conditional.some((re) => re.test(q) || re.test(part))) return { ok: false, conditional: true, clause: part, reasons: [`states ${spec.label} only on a condition`], location };
  }
  // Vague terms (W5, W9, M2): the item is mentioned but not specified ("normal office hours", "times to be agreed",
  // "a date to be confirmed"). Checked on the quote and its clause part, only where the part states no value.
  if (!reasons.length && spec.vague) {
    const part = doc.contextOf?.(location)?.part ?? q;
    if (spec.vague.some((re) => re.test(q) || re.test(part)) && !spec.must.every((re) => re.test(part)) && !spec.vagueExclude?.test(part)) return { ok: false, vague: true, clause: part, reasons: [`mentions ${spec.label} without specifying it`], location };
  }
  if (!spec.must.every((re) => re.test(q))) reasons.push(`does not state ${spec.label}`);
  for (const [re, why] of spec.mustNot ?? []) if (re.test(q)) reasons.push(why);
  if (!reasons.length && spec.partMustNot) { const part = doc.contextOf?.(location)?.part ?? q; for (const [re, why] of spec.partMustNot) if (re.test(q) || re.test(part)) reasons.push(why); }
  if (!reasons.length && spec.context) { const why = contextProblem(doc, location, q, spec.context); if (why) reasons.push(why); }
  if (reasons.length) return { ok: false, reasons, location, ...(spec.context && location ? { context: doc.contextOf(location) } : {}) };
  // G5: wording that does not establish the entitlement (annual leave). Discretionary or uncertain wording first (outside
  // segments about another subject, so "up to 5 days may be carried forward" is not read as discretionary); then
  // a clause about another subject (carrying forward, encashing, forfeiting) with no segment that states the
  // entitlement. A quote that also has such a segment is read from that segment only.
  let valueText = q;
  if (spec.uncertain || spec.otherSubject) {
    const part = doc.contextOf?.(location)?.part ?? q;
    const notOther = (t) => (spec.otherSubject ? segments(t).filter((x) => !spec.otherSubject.test(x)).join(" ") : t);
    if (spec.uncertain?.some((re) => re.test(notOther(q)) || re.test(notOther(part)))) return { ok: false, uncertain: "discretionary", clause: part, reasons: [`states ${spec.label} as discretionary or not fixed`], location };
    if (spec.otherSubject && (spec.otherSubject.test(q) || spec.otherSubject.test(part))) {
      const own = ownSegments(q, spec);
      if (!own.length) return { ok: false, uncertain: "other_subject", clause: part, reasons: [`is about carrying forward, encashing or forfeiting ${spec.label}, not the entitlement`], location };
      valueText = own.join(" ");
    }
  }
  const value = spec.parse ? spec.parse(valueText) : null;
  // G4: the clause refers to the law instead of stating the value (no value can be read from it).
  if (spec.lawReference && (value === null || value === undefined) && spec.lawReference.some((re) => re.test(q))) return { ok: false, law_reference: true, reasons: [`refers to the law instead of stating ${spec.label}`], location };
  const reference_only = !!spec.leave && value === null && LEAVE_REFERENCE.test(q);
  return { ok: true, reasons: [], location, value, reference_only };
}

/**
 * raw: { [field]: { found, quote } } from any extractor. detector: output of the deterministic patterns for the same
 * document (cross-check for "not stated" answers). Returns { fields, log, summary }.
 * Each field: { state, found, quote, value, location, reasons? , offered_quote? }. found is true only for verified and
 * reference_only, so code that reads found never treats a rejected quote as evidence.
 */
export function verifyExtraction(doc, raw, { detector = null } = {}) {
  const fields = {};
  const log = [];
  for (const key of Object.keys(raw ?? {})) if (!FIELD_SPECS[key]) log.push({ field: key, event: "ignored_field", note: "Not a field the rules use; discarded." });

  for (const name of Object.keys(FIELD_SPECS)) {
    const r = raw?.[name];
    const extra = r && typeof r === "object" ? Object.keys(r).filter((k) => !ALLOWED_KEYS.has(k)) : [];
    if (extra.length) log.push({ field: name, event: "ignored_keys", keys: extra, note: "Extraction may return only found and quote; any status or judgement in the output is discarded." });
    const claimed = r?.found === true;
    const quote = typeof r?.quote === "string" && normalise(r.quote) ? r.quote : null;

    if (!claimed) {
      // No answer at all is not "not stated": it is logged and treated like a "not stated" answer that the
      // deterministic patterns may contradict (so it can only lead to not_stated or possibly_stated).
      if (r === undefined || r === null) log.push({ field: name, event: "no_answer", note: "The extraction returned nothing for this field." });
      const nc = quote ? checkQuote(doc, name, quote) : null;
      if (nc?.negated) { fields[name] = negatedField(quote, nc, positiveElsewhere(doc, name, detector, nc.location)); log.push({ field: name, event: "negated", quote, qualified: nc.qualified, note: "Marked not found, with a quote that states the item is absent: recorded as a negative statement." }); continue; }
      if (quote) {
        fields[name] = { state: EVIDENCE_STATE.REJECTED, found: false, quote: null, value: null, offered_quote: quote, reasons: ["inconsistent answer: marked not found but a quote was given"] };
        log.push({ field: name, event: "rejected", reasons: fields[name].reasons, rejected_quote: quote });
        continue;
      }
      const det = detector?.[name];
      const detCheck = det?.found ? checkQuote(doc, name, det.quote) : null;
      if (detCheck?.ok) {
        fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: det.quote };
        log.push({ field: name, event: "possibly_stated", candidate: det.quote, note: "Extraction said not stated; the deterministic patterns found text that may state it." });
      } else {
        fields[name] = { state: EVIDENCE_STATE.NOT_STATED, found: false, quote: null, value: null };
      }
      continue;
    }

    const c = checkQuote(doc, name, quote);
    if (c.negated) {
      fields[name] = negatedField(quote, c, positiveElsewhere(doc, name, detector, c.location));
      if (fields[name].also_stated) log.push({ field: name, event: "negated_and_stated", quote, also_stated: fields[name].also_stated, note: "The document also contains a statement of this item; neither is used as a value." });
      log.push({ field: name, event: "negated", quote, qualified: c.qualified, note: "The quote states that the item is absent or excluded; it is not evidence that the item is provided." });
      continue;
    }
    if (c.law_reference) {
      // G4: a general reference to legislation is neither a stated value nor "not stated": its own evidence state.
      fields[name] = { state: EVIDENCE_STATE.LAW_REFERENCE, found: false, quote, value: null, location: c.location, reasons: c.reasons, law_references: [quote] };
      log.push({ field: name, event: "law_reference", quote, note: "The clause refers to the law instead of stating the value. Not used as a stated value; its legal effect is not decided." });
      continue;
    }
    if (c.vague) {
      // Vague term: mentioned but not specified. Possibly stated, with the clause part kept as the candidate; the
      // whole-document pass below makes the result the same whatever the model answered.
      fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: c.clause, vague: true, reasons: c.reasons };
      log.push({ field: name, event: "vague_term", quote, clause: c.clause, note: "The quote mentions this item without specifying it. Not used as evidence of its value, nor as a statement that it is missing." });
      continue;
    }
    if (c.uncertain) {
      // G5: discretionary or uncertain wording, or a clause about another subject (carrying forward): not evidence of
      // the entitlement. Possibly stated, with the clause part as the candidate; the whole-document pass below makes
      // the result the same whatever the model answered.
      fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: c.clause, uncertain: c.uncertain, reasons: c.reasons };
      log.push({ field: name, event: "uncertain_entitlement", kind: c.uncertain, quote, clause: c.clause, note: "The quote does not establish the entitlement (discretionary or not fixed, or about another subject). Not used as evidence of it." });
      continue;
    }
    if (c.conditional) {
      // G6: a clause that states the item only on a condition is neither evidence that it is provided nor a statement
      // that there is none: possibly stated, with the whole conditional clause as the candidate (it is in the document).
      fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: c.clause, conditional: true, reasons: c.reasons };
      log.push({ field: name, event: "conditional", quote, clause: c.clause, note: "The quote states this item only on a condition. Not used as evidence that it is provided, nor that there is none." });
      continue;
    }
    if (!c.ok) {
      fields[name] = { state: EVIDENCE_STATE.REJECTED, found: false, quote: null, value: null, offered_quote: quote, reasons: c.reasons };
      // The original quote, the reasons and (for context rules) the sentence it was judged in are kept in the log.
      // Internal audit only (Fix E): the rejected quote may be invented text; the output's customer-facing log withholds it.
      log.push({ field: name, event: "rejected", reasons: c.reasons, rejected_quote: quote, ...(c.context ? { rejected_context: c.context.sentence } : {}) });
      continue;
    }
    // A supplied value is never used. It is logged when it contradicts the value read from the quote (numbers
    // directly; text after reading it with the same parser, so "1 December 2026" and "2026-12-01" agree).
    const spec = FIELD_SPECS[name];
    const supplied = typeof r.value === "number" ? r.value : typeof r.value === "string" && spec.parse ? spec.parse(r.value) : undefined;
    if (spec.parse && supplied !== undefined && supplied !== null && !same(supplied, c.value)) {
      log.push({ field: name, event: "value_mismatch", supplied: r.value, read_from_quote: c.value, note: "The value read from the verified quote is used; the supplied value is discarded." });
    }
    const state = c.reference_only ? EVIDENCE_STATE.REFERENCE_ONLY : EVIDENCE_STATE.VERIFIED;
    fields[name] = { state, found: true, quote: normalise(quote), value: c.value, location: c.location };
    if (c.location.count > 1) log.push({ field: name, event: "quote_repeated", count: c.location.count, note: "The quote occurs more than once; the first occurrence is recorded." });
  }

  // Positive against negative statements (Fix A): the whole contract is read for each field with negative patterns,
  // whatever the extractor quoted. A clause stating the item and an unqualified clause stating there is none, about the
  // same item and context, make the field "negated" with also_stated and every clause kept in `statements`: never
  // evidence of the item, never a not-applicable fact. Which clause prevails is not decided.
  for (const name of Object.keys(FIELD_SPECS)) {
    if (!FIELD_SPECS[name].negative) continue;
    const f = fields[name];
    const scan = scanStatements(doc, name);
    let selected = null;
    if ((f.state === EVIDENCE_STATE.VERIFIED || f.state === EVIDENCE_STATE.REFERENCE_ONLY) && f.location) {
      // A fragment cut out of a negative clause ("rest day is provided." from "No rest day is provided.") is negative.
      const own = enclosingNegation(doc, name, f.location);
      selected = own ? { ...own, selected_by_extraction: true, extracted_quote: f.quote } : { kind: "positive", quote: f.quote, value: f.value ?? null, location: f.location, selected_by_extraction: true };
    } else if (f.state === EVIDENCE_STATE.NEGATED) {
      selected = { kind: "negative", quote: f.quote, value: null, location: f.location, qualified: !!f.qualified, selected_by_extraction: true };
    }
    const overlaps = (a, b) => a.location && b.location && a.location.start < b.location.end && b.location.start < a.location.end;
    const merge = (list, s) => (s && !list.some((x) => overlaps(x, s)) ? [s, ...list] : list.map((x) => (s && overlaps(x, s) ? { ...x, selected_by_extraction: true } : x)));
    const negatives = merge(scan.negatives, selected?.kind === "negative" && !selected.qualified ? selected : null);
    const positivesAll = merge(scan.positives, selected?.kind === "positive" ? selected : null);
    const positives = positivesAll.filter((p) => negatives.some((n) => sameItem(name, p.quote, n.quote)));
    const record = (x) => ({ kind: x.kind, quote: x.quote, value: x.value ?? null, ...(x.selected_by_extraction ? { selected_by_extraction: true } : {}), ...(x.extracted_quote && x.extracted_quote !== x.quote ? { extracted_quote: x.extracted_quote } : {}) });
    if (negatives.length && positives.length) {
      const neg = negatives.find((n) => n.selected_by_extraction) ?? negatives[0];
      const statements = [...positives, ...negatives.filter((n) => positives.some((p) => sameItem(name, p.quote, n.quote)))].map(record);
      fields[name] = { state: EVIDENCE_STATE.NEGATED, found: false, quote: neg.quote, value: null, location: neg.location, qualified: false, reasons: [`the contract both states ${FIELD_SPECS[name].label} and states that there is none`], also_stated: positives[0].quote, statements, conflict_type: "stated_and_negated", previous_state: f.state };
      log.push({ field: name, event: "stated_and_negated", statements, note: "The contract states this item and also states that there is none. Neither is used; which applies is not decided." });
    } else if (selected?.kind === "negative" && f.state !== EVIDENCE_STATE.NEGATED) {
      // The extractor quoted a fragment of a negative clause as if it stated the item.
      fields[name] = { state: EVIDENCE_STATE.NEGATED, found: false, quote: selected.quote, value: null, location: selected.location, qualified: selected.qualified, reasons: [`the quote is part of a clause stating that there is no ${FIELD_SPECS[name].label.replace(/^(?:the|a) /, "")}`], ...(selected.qualified && positivesAll.length ? { also_stated: positivesAll[0].quote } : {}), extracted_quote: f.quote, previous_state: f.state };
      log.push({ field: name, event: "negated", quote: f.quote, clause: selected.quote, note: "The extracted quote is part of a negative clause; recorded as a negative statement." });
    } else if (f.state === EVIDENCE_STATE.VERIFIED && !negatives.length && scan.conditionals.some((c) => !positivesAll.some((p) => overlaps(p, c)))) {
      // G6: the contract states the item and, in another clause, states it only on a condition. Which applies is not
      // decided: possibly stated (needs_fact), whichever clause the model quoted.
      const c = scan.conditionals.find((x) => !positivesAll.some((p) => overlaps(p, x)));
      fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: c.quote, conditional: true, also_stated: f.quote, reasons: [`states ${FIELD_SPECS[name].label} and, in another clause, only on a condition`], found_by: "whole_document_scan", previous_state: f.state };
      log.push({ field: name, event: "conditional", quote: c.quote, also_stated: f.quote, found_by: "whole_document_scan", previous_state: f.state, note: "The contract states this item and also states it only on a condition. Neither is used as evidence; which applies is not decided." });
    } else if ([EVIDENCE_STATE.NOT_STATED, EVIDENCE_STATE.POSSIBLY_STATED, EVIDENCE_STATE.REJECTED].includes(f.state) && !positivesAll.length && (negatives.length || scan.conditionals.length)) {
      // G6: what the contract says does not depend on the model's answer. A "not stated" answer or a rejected quote,
      // with an unqualified negative clause in the contract and no clause stating the item: negated, as if the model
      // had quoted the negative clause. With only a conditional clause: possibly stated. A rejected quote stays in the
      // internal log (Fix E) and is recorded as extraction_rejected.
      const rejected = f.state === EVIDENCE_STATE.REJECTED ? { extraction_rejected: { quote: f.offered_quote ?? null, reasons: f.reasons ?? [] } } : {};
      if (negatives.length) {
        const n = negatives[0];
        fields[name] = { state: EVIDENCE_STATE.NEGATED, found: false, quote: n.quote, value: null, location: n.location, qualified: false, reasons: [`states that there is no ${FIELD_SPECS[name].label.replace(/^(?:the|a) /, "")}`], found_by: "whole_document_scan", previous_state: f.state, ...rejected };
        log.push({ field: name, event: "negated", quote: n.quote, found_by: "whole_document_scan", previous_state: f.state, note: "The contract states that there is none. Found by reading the whole contract, whatever the extraction answered." });
      } else {
        const c = scan.conditionals[0];
        fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: c.quote, conditional: true, reasons: [`states ${FIELD_SPECS[name].label} only on a condition`], found_by: "whole_document_scan", previous_state: f.state, ...rejected };
        log.push({ field: name, event: "conditional", quote: c.quote, found_by: "whole_document_scan", previous_state: f.state, note: "The contract states this item only on a condition. Not used as evidence that it is provided, nor that there is none." });
      }
    } else if (f.state === EVIDENCE_STATE.NEGATED && !f.also_stated) {
      // A qualified negative quote ("during probation") with a statement of the item elsewhere: kept as before (G1), now
      // found by reading the whole contract rather than only the stand-in patterns.
      const pos = positivesAll.filter((p) => sameItem(name, p.quote, f.quote));
      if (pos.length) { f.also_stated = pos[0].quote; log.push({ field: name, event: "negated_and_stated", quote: f.quote, also_stated: f.also_stated, note: "The document also contains a statement of this item; neither is used as a value." }); }
    }
  }

  // G6: for the fields whose wording G6 widened, a "not stated" answer is checked against the whole document with the
  // same field rules (the deterministic detector knows only the template wording). A clause that passes them makes the
  // field possibly stated (needs_fact), never verified: the existing rule for a clause the extraction missed.
  for (const name of [...G6_SCANNED, ...G8_SCANNED]) {
    const f = fields[name];
    // G8: for fixed deductions a rejected (e.g. invented) quote is treated like "not stated" here, so a fixed deduction
    // clause in the contract is never reported as absent; the rejected quote stays internal (extraction_rejected).
    if (f.state !== EVIDENCE_STATE.NOT_STATED && !(G8_SCANNED.includes(name) && f.state === EVIDENCE_STATE.REJECTED)) continue;
    const hit = DECISIVE[name] ? scanField(doc, name)[0] : scanUnits(doc, name)[0];
    if (!hit) continue;
    fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: hit.quote, found_by: "whole_document_scan", previous_state: f.state, ...(f.state === EVIDENCE_STATE.REJECTED ? { extraction_rejected: { quote: f.offered_quote ?? null, reasons: f.reasons ?? [] } } : {}) };
    log.push({ field: name, event: "possibly_stated", candidate: hit.quote, found_by: "whole_document_scan", note: "Extraction said not stated; a clause that passes the field rules was found in the document." });
  }

  // Whole-document scan of decisive fields (G3, Fix B). Applies whatever the extractor did: quoted a clause, said "not
  // stated", gave a quote that was rejected, or quoted a negative clause. A conflict between the document's own clauses
  // is never hidden by the model's selection. A rejected quote is never put among the conflicts (it may not be in the
  // document); it is kept, with its reasons, as extraction_rejected. A negated quote is word for word in the document
  // and is kept among the conflicts as a negative statement (value null), marked as the model's selection.
  for (const name of Object.keys(DECISIVE)) {
    const f = fields[name];
    if (![EVIDENCE_STATE.VERIFIED, EVIDENCE_STATE.NOT_STATED, EVIDENCE_STATE.POSSIBLY_STATED, EVIDENCE_STATE.REJECTED, EVIDENCE_STATE.NEGATED, EVIDENCE_STATE.LAW_REFERENCE].includes(f.state)) continue;
    const selected = f.state === EVIDENCE_STATE.VERIFIED && f.value !== null && f.value !== undefined ? [{ quote: f.quote, value: f.value, location: f.location, selected: true }] : [];
    const others = scanField(doc, name).filter((c) => !selected.some((s) => s.location && c.location.start < s.location.end && s.location.start < c.location.end));
    const entries = [...selected, ...others];
    const groups = [];
    for (const e of entries) { const g = groups.find((x) => DECISIVE[name].same(x[0].value, e.value)); if (g) g.push(e); else groups.push([e]); }
    if (groups.length < 2) continue;
    const conflicts = entries.map((e) => ({ quote: e.quote, value: e.value, ...(e.selected ? { selected_by_extraction: true } : {}) }));
    const overlapsAny = (loc) => loc && conflicts.length && entries.some((e) => e.location && e.location.start < loc.end && loc.start < e.location.end);
    if (f.state === EVIDENCE_STATE.NEGATED && f.quote && !overlapsAny(f.location)) {
      for (const q of [...new Set([f.quote, ...(f.statements ?? []).filter((x) => x.kind === "negative").map((x) => x.quote)])]) conflicts.push({ kind: "negative", quote: q, value: null, ...(q === f.quote ? { selected_by_extraction: true } : {}) });
    }
    fields[name] = {
      state: EVIDENCE_STATE.CONFLICTING, found: false, quote: null, value: null, conflicts, previous_state: f.state,
      ...(f.state === EVIDENCE_STATE.REJECTED ? { extraction_rejected: { quote: f.offered_quote ?? null, reasons: f.reasons ?? [] } } : f.extraction_rejected ? { extraction_rejected: f.extraction_rejected } : {}),
      ...(f.state === EVIDENCE_STATE.NEGATED ? { negated_statement: { quote: f.quote, qualified: !!f.qualified } } : {}),
    };
    log.push({ field: name, event: "conflicting", conflicts, previous_state: f.state, ...(f.state === EVIDENCE_STATE.REJECTED ? { rejected_quote: f.offered_quote ?? null } : {}), note: "The document states this field in more than one clause with different values. All are kept; which applies is not decided." });
  }

  // References to the law (G4), read across the whole document whatever the extractor answered: the clause quoted,
  // "not stated", a rejected quote or a fragment. Alone: law_reference. With a clause that states the value: also
  // law_reference, with the stated clause kept (also_stated), so the item needs a fact and lawyer review. With
  // contradictory stated clauses (G3): the conflict stands and the reference is added to the clauses kept.
  for (const name of Object.keys(FIELD_SPECS)) {
    if (!FIELD_SPECS[name].lawReference) continue;
    const f = fields[name];
    const refs = scanLawReferences(doc, name);
    if (f.state === EVIDENCE_STATE.LAW_REFERENCE && f.location && !refs.some((r) => r.location.start < f.location.end && f.location.start < r.location.end)) refs.unshift({ quote: f.quote, location: f.location });
    if (!refs.length) continue;
    const refQuotes = refs.map((r) => r.quote);
    if (f.state === EVIDENCE_STATE.CONFLICTING) {
      for (const q of refQuotes) if (!f.conflicts.some((c) => c.quote === q)) f.conflicts.push({ kind: "law_reference", quote: q, value: null });
      log.push({ field: name, event: "law_reference", quotes: refQuotes, with: "conflicting", note: "The contract also refers to the law for this item. Kept with the conflicting clauses; its legal effect is not decided." });
      continue;
    }
    if (![EVIDENCE_STATE.VERIFIED, EVIDENCE_STATE.NOT_STATED, EVIDENCE_STATE.POSSIBLY_STATED, EVIDENCE_STATE.REJECTED, EVIDENCE_STATE.LAW_REFERENCE].includes(f.state)) continue;
    const stated = DECISIVE[name] ? scanField(doc, name) : [];
    const selected = f.state === EVIDENCE_STATE.VERIFIED && f.value !== null && f.value !== undefined ? [{ quote: f.quote, value: f.value, location: f.location }] : [];
    const explicit = [...selected, ...stated.filter((s) => !selected.some((x) => x.location && s.location.start < x.location.end && x.location.start < s.location.end))];
    const rejected = f.state === EVIDENCE_STATE.REJECTED ? { extraction_rejected: { quote: f.offered_quote ?? null, reasons: f.reasons ?? [] } } : f.extraction_rejected ? { extraction_rejected: f.extraction_rejected } : {};
    const statements = [...explicit.map((e) => ({ kind: "positive", quote: e.quote, value: e.value })), ...refQuotes.map((q) => ({ kind: "law_reference", quote: q, value: null }))];
    fields[name] = {
      state: EVIDENCE_STATE.LAW_REFERENCE, found: false, quote: refQuotes[0], value: null, location: refs[0].location, law_references: refQuotes,
      reasons: [explicit.length ? `states ${FIELD_SPECS[name].label} and, in another clause, refers to the law for it` : `refers to the law instead of stating ${FIELD_SPECS[name].label}`],
      ...(explicit.length ? { also_stated: explicit[0].quote, statements } : {}), found_by: "whole_document_scan", previous_state: f.state, ...rejected,
    };
    log.push({ field: name, event: "law_reference", quotes: refQuotes, ...(explicit.length ? { statements } : {}), found_by: "whole_document_scan", previous_state: f.state, note: explicit.length ? "The contract states this item and also refers to the law for it. Neither is used as the value; whether they agree is not decided." : "The contract refers to the law instead of stating this item. Not used as a stated value; its legal effect is not decided." });
  }

  // G5: annual-leave wording that does not establish the entitlement, read across the whole document whatever the
  // extractor answered. Discretionary or uncertain wording makes the item possibly stated (needs_fact), also when the
  // contract states a fixed entitlement in another clause (which applies is not decided). A clause about another
  // subject (carrying forward) alone makes the item possibly stated; with a fixed entitlement elsewhere it is ignored.
  // Conflicting, negated and law-reference results are kept (their safeguards prevail).
  for (const name of Object.keys(FIELD_SPECS)) {
    const spec = FIELD_SPECS[name];
    if (!spec.uncertain && !spec.otherSubject) continue;
    const f = fields[name];
    if ([EVIDENCE_STATE.CONFLICTING, EVIDENCE_STATE.NEGATED, EVIDENCE_STATE.LAW_REFERENCE].includes(f.state)) continue;
    const found = scanUncertain(doc, name);
    const discretionary = found.filter((u) => u.kind === "discretionary");
    const other = found.filter((u) => u.kind === "other_subject");
    if (f.uncertain && f.candidate && !found.some((u) => u.quote === f.candidate)) (f.uncertain === "discretionary" ? discretionary : other).push({ kind: f.uncertain, quote: f.candidate });
    if (!discretionary.length && !other.length) continue;
    const verified = f.state === EVIDENCE_STATE.VERIFIED || f.state === EVIDENCE_STATE.REFERENCE_ONLY;
    const explicit = verified ? [{ quote: f.quote }] : (DECISIVE[name] ? scanField(doc, name) : []);
    const rejected = f.state === EVIDENCE_STATE.REJECTED ? { extraction_rejected: { quote: f.offered_quote ?? null, reasons: f.reasons ?? [] } } : f.extraction_rejected ? { extraction_rejected: f.extraction_rejected } : {};
    const base = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, found_by: "whole_document_scan", previous_state: f.state, ...rejected };
    if (discretionary.length) {
      const d = discretionary[0];
      fields[name] = { ...base, candidate: d.quote, uncertain: "discretionary", ...(explicit.length ? { also_stated: explicit[0].quote } : {}), reasons: [explicit.length ? `states ${spec.label} as a fixed entitlement and, in another clause, as discretionary or not fixed` : `states ${spec.label} as discretionary or not fixed`] };
      log.push({ field: name, event: "uncertain_entitlement", kind: "discretionary", quotes: discretionary.map((u) => u.quote), ...(explicit.length ? { also_stated: explicit[0].quote } : {}), found_by: "whole_document_scan", previous_state: f.state, note: "The contract states this item as discretionary or not fixed. Not used as evidence of the entitlement; which clause applies, if any, is not decided." });
    } else if (verified) {
      continue; // a carry-forward clause next to a fixed entitlement does not affect it
    } else if (explicit.length) {
      // The model quoted a clause about another subject, or said not stated, or its quote was rejected, while the
      // contract states the entitlement elsewhere: possibly stated with that clause as the candidate (as for any field
      // whose clause the extraction missed); the other-subject clause is not used.
      if (f.state === EVIDENCE_STATE.POSSIBLY_STATED && !f.uncertain) continue;
      fields[name] = { ...base, candidate: explicit[0].quote, reasons: ["the entitlement is stated in another clause than the one the extraction gave"] };
      log.push({ field: name, event: "possibly_stated", candidate: explicit[0].quote, ignored: other.map((u) => u.quote), found_by: "whole_document_scan", previous_state: f.state, note: "The contract may state this item in a clause the extraction did not give. Clauses about carrying forward, encashing or forfeiting are not used as the entitlement." });
    } else {
      const o = other[0];
      fields[name] = { ...base, candidate: o.quote, uncertain: "other_subject", reasons: [`mentions ${spec.label} only about carrying forward, encashing or forfeiting it; the entitlement is not stated`] };
      log.push({ field: name, event: "uncertain_entitlement", kind: "other_subject", quotes: other.map((u) => u.quote), found_by: "whole_document_scan", previous_state: f.state, note: "The contract mentions this item only in a clause about another subject. Not used as evidence of the entitlement." });
    }
  }

  // Vague terms (W5, W9, M2), read across the whole document whatever the extractor answered: the clause quoted, "not
  // stated", a fragment or a rejected quote. Alone: possibly stated (needs_fact with a question). With a clause that
  // specifies the item as well: also possibly stated, both kept (which applies is not decided). Conflicting, negated
  // and law-reference results are kept.
  for (const name of Object.keys(FIELD_SPECS)) {
    const spec = FIELD_SPECS[name];
    if (!spec.vague) continue;
    const f = fields[name];
    if ([EVIDENCE_STATE.CONFLICTING, EVIDENCE_STATE.NEGATED, EVIDENCE_STATE.LAW_REFERENCE].includes(f.state)) continue;
    const vague = scanVague(doc, name);
    if (f.vague && f.candidate && !vague.some((v) => v.quote === f.candidate)) vague.unshift({ quote: f.candidate });
    if (!vague.length) continue;
    const verified = f.state === EVIDENCE_STATE.VERIFIED;
    const specified = verified ? [{ quote: f.quote }] : (DECISIVE[name] ? scanField(doc, name) : scanUnits(doc, name));
    const rejected = f.state === EVIDENCE_STATE.REJECTED ? { extraction_rejected: { quote: f.offered_quote ?? null, reasons: f.reasons ?? [] } } : f.extraction_rejected ? { extraction_rejected: f.extraction_rejected } : {};
    fields[name] = { state: EVIDENCE_STATE.POSSIBLY_STATED, found: false, quote: null, value: null, candidate: vague[0].quote, vague: true, ...(specified.length ? { also_stated: specified[0].quote } : {}), reasons: [specified.length ? `specifies ${spec.label} in one clause and, in another, mentions it without specifying it` : `mentions ${spec.label} without specifying it`], found_by: "whole_document_scan", previous_state: f.state, ...rejected };
    log.push({ field: name, event: "vague_term", quotes: vague.map((v) => v.quote), ...(specified.length ? { also_stated: specified[0].quote } : {}), found_by: "whole_document_scan", previous_state: f.state, note: specified.length ? "The contract specifies this item in one clause and mentions it without specifying it in another. Neither is used as the value; which applies is not decided." : "The contract mentions this item without specifying it. Not used as evidence of its value, nor as a statement that it is missing." });
  }

  // G7: fields that can state several items (fixed allowances). With verified evidence, every clause of the contract
  // that passes the field rules is read, so allowances in separate clauses are all listed, each with its own clause.
  // Nothing is added together and no item is assumed. Only for verified evidence: other states are left as they are.
  for (const name of Object.keys(FIELD_SPECS)) {
    if (!FIELD_SPECS[name].collect) continue;
    const f = fields[name];
    if (f.state !== EVIDENCE_STATE.VERIFIED || !Array.isArray(f.value)) continue;
    // G8 (deductions): a fragment is read from the clause it sits in, so "S$300 will be deducted each month" keeps the
    // "for staff accommodation" of its clause. Allowances (G7) are read from the quote, as before.
    const units = scanUnits(doc, name);
    const clause = FIELD_SPECS[name].collectFromClause && f.location ? units.find((u) => u.location.start <= f.location.start && f.location.end <= u.location.end) : null;
    const own = clause ? (checkQuote(doc, name, clause.quote).value ?? f.value).map((v) => ({ ...v, quote: clause.quote })) : f.value.map((v) => ({ ...v, quote: f.quote }));
    const others = units.filter((u) => !(clause && u === clause)).filter((u) => !(f.location && u.location.start < f.location.end && f.location.start < u.location.end));
    const extra = others.flatMap((u) => (checkQuote(doc, name, u.quote).value ?? []).map((v) => ({ ...v, quote: u.quote })));
    f.items = [...own, ...extra];
    if (extra.length) log.push({ field: name, event: "items_listed", count: f.items.length, quotes: [...new Set(f.items.map((i) => i.quote))], found_by: "whole_document_scan", note: "Every clause that states this item was read; each item is listed with its own clause. Values are not added together." });
  }

  const summary = Object.fromEntries(Object.values(EVIDENCE_STATE).map((s) => [s, Object.values(fields).filter((f) => f.state === s).length]));
  return { fields, log, summary };
}

/**
 * Context check (G2): which clause a quote comes from. Levels, narrowest first: the quote itself plus the rest of its
 * clause part (to the semicolon or sentence end), then the sentence and then the paragraph up to the end of that part.
 * Text after the quote's part is not used: a later "after confirmation" does not govern an earlier probation clause.
 * At each level the nearest marker before (or inside) the quote decides; markers of both kinds inside the quote's own
 * part make it ambiguous. With no marker at any level, requireRight decides (pay date: must say salary).
 */
function contextProblem(doc, location, quote, rule) {
  const ctx = doc.contextOf?.(location);
  if (!ctx) return null;
  const own = rule.markers(ctx.part);
  if (own.right.length && own.wrong.length) return rule.ambiguous;
  const levels = [ctx.part, ctx.sentence, ...(ctx.paragraphs > 1 ? [ctx.paragraph] : [])];
  for (const level of levels) {
    const cut = level.indexOf(ctx.part);
    const upTo = cut >= 0 ? level.slice(0, cut + ctx.part.length) : level;
    const m = rule.markers(upTo);
    const lastRight = Math.max(-1, ...m.right), lastWrong = Math.max(-1, ...m.wrong);
    if (lastRight < 0 && lastWrong < 0) continue;
    return lastWrong > lastRight ? rule.wrong : null;
  }
  return rule.requireRight ? rule.none : null;
}

/**
 * Every clause of the document that states a decisive field with a readable value: the clause parts first (to a
 * semicolon or sentence end), and whole sentences only where none of their parts qualified (a clause whose two halves
 * are joined by a semicolon). Each candidate passes the same rules as an extracted quote, including context (G2) and
 * negation (G1), plus the field's require/exclude wording for the same employment context.
 */
/** G5: segments of a clause (split at ";", sentence ends and ", and"/", but") that are not about another subject and state the field. */
const segments = (text) => String(text).split(/;|(?<=\.)\s+|,\s*(?:and|but)\s+/i).map((s) => s.trim()).filter(Boolean);
function ownSegments(text, spec) {
  return segments(text).filter((s) => s && !spec.otherSubject.test(s) && spec.must.every((re) => re.test(s)) && spec.parse?.(s) != null);
}

/** Vague terms: clause parts (then sentences) that mention the field without specifying it. */
function scanVague(doc, name) {
  if (!doc.units) return [];
  const { sentences, parts } = doc.units();
  const read = (u) => (checkQuote(doc, name, u.text).vague ? { quote: u.text, location: { start: u.start, end: u.end } } : null);
  const fromParts = parts.map(read).filter(Boolean);
  const fromSentences = sentences.filter((s) => !fromParts.some((p) => p.location.start >= s.start && p.location.end <= s.end)).map(read).filter(Boolean);
  return [...fromParts, ...fromSentences];
}

/** G5: clause parts (then sentences) whose wording does not establish the field's entitlement. */
function scanUncertain(doc, name) {
  if (!doc.units) return [];
  const { sentences, parts } = doc.units();
  const read = (u) => { const c = checkQuote(doc, name, u.text); return c.uncertain ? { kind: c.uncertain, quote: u.text, location: { start: u.start, end: u.end } } : null; };
  const fromParts = parts.map(read).filter(Boolean);
  const fromSentences = sentences.filter((s) => !fromParts.some((p) => p.location.start >= s.start && p.location.end <= s.end)).map(read).filter(Boolean);
  return [...fromParts, ...fromSentences];
}

/** G4: clause parts (then sentences) that refer to the law instead of stating the field's value. */
function scanLawReferences(doc, name) {
  if (!doc.units) return [];
  const { sentences, parts } = doc.units();
  const read = (u) => (checkQuote(doc, name, u.text).law_reference ? { quote: u.text, location: { start: u.start, end: u.end } } : null);
  const fromParts = parts.map(read).filter(Boolean);
  const fromSentences = sentences.filter((s) => !fromParts.some((p) => p.location.start >= s.start && p.location.end <= s.end)).map(read).filter(Boolean);
  return [...fromParts, ...fromSentences];
}

const G6_SCANNED = ["daily_hours", "rest_day", "notice_after_confirmation", "basic_salary"];
const G8_SCANNED = ["fixed_deductions"];
/** G6: clause parts (then sentences) that pass the field's rules as a positive statement (non-decisive fields). */
function scanUnits(doc, name) {
  if (!doc.units) return [];
  const { sentences, parts } = doc.units();
  const read = (u) => { const c = checkQuote(doc, name, u.text); return c.ok ? { quote: u.text, location: { start: u.start, end: u.end } } : null; };
  const fromParts = parts.map(read).filter(Boolean);
  const fromSentences = sentences.filter((s) => !fromParts.some((p) => p.location.start >= s.start && p.location.end <= s.end)).map(read).filter(Boolean);
  return [...fromParts, ...fromSentences];
}

function scanField(doc, name) {
  if (!doc.units) return [];
  const rule = DECISIVE[name];
  const { sentences, parts } = doc.units();
  const read = (u) => {
    if (rule.require && !rule.require.test(u.text)) return null;
    if (rule.exclude && rule.exclude.test(u.text)) return null;
    const c = checkQuote(doc, name, u.text);
    if (!c.ok || c.reference_only || c.value === null || c.value === undefined) return null;
    return { quote: u.text, value: c.value, location: { start: u.start, end: u.end } };
  };
  const fromParts = parts.map(read).filter(Boolean);
  const fromSentences = sentences.filter((s) => !fromParts.some((p) => p.location.start >= s.start && p.location.end <= s.end)).map(read).filter(Boolean);
  return [...fromParts, ...fromSentences];
}

/**
 * Fix A: every clause of the contract that states the item (positive) or states there is none (negative, unqualified
 * only: "during probation" is a different context). Same unit rules as the G3 scan (clause parts, then sentences);
 * candidates pass the field rules, including the G2 context rules, which negative clauses are also held to here.
 */
function scanStatements(doc, name) {
  if (!doc.units) return { positives: [], negatives: [], conditionals: [] };
  const spec = FIELD_SPECS[name];
  const exclude = STATEMENT_SCOPE[name]?.exclude;
  const { sentences, parts } = doc.units();
  const read = (u) => {
    if (exclude && exclude.test(u.text)) return null;
    const c = checkQuote(doc, name, u.text);
    const location = { start: u.start, end: u.end };
    if (c.conditional) return { kind: "conditional", quote: u.text, value: null, location };
    if (c.negated) {
      if (c.qualified) return null;
      if (spec.context && contextProblem(doc, location, u.text, spec.context)) return null;
      return { kind: "negative", quote: u.text, value: null, location };
    }
    return c.ok ? { kind: "positive", quote: u.text, value: c.value ?? null, location } : null;
  };
  const fromParts = parts.map(read).filter(Boolean);
  const fromSentences = sentences.filter((s) => !fromParts.some((p) => p.location.start >= s.start && p.location.end <= s.end)).map(read).filter(Boolean);
  const all = [...fromParts, ...fromSentences];
  return { positives: all.filter((x) => x.kind === "positive"), negatives: all.filter((x) => x.kind === "negative"), conditionals: all.filter((x) => x.kind === "conditional") };
}

/** The negative clause part that contains a located quote, if any: { kind: "negative", quote, location, qualified }. */
function enclosingNegation(doc, name, location) {
  const ctx = doc.contextOf?.(location);
  if (!ctx) return null;
  const c = checkQuote(doc, name, ctx.part);
  if (!c.negated) return null;
  return { kind: "negative", quote: ctx.part, value: null, location: c.location, qualified: !!c.qualified };
}

/** A negative statement: in the document word for word, never evidence of the item, no value read. */
function negatedField(quote, c, alsoStated = null) {
  return { state: EVIDENCE_STATE.NEGATED, found: false, quote: normalise(quote), value: null, location: c.location, qualified: c.qualified, reasons: c.reasons, ...(alsoStated ? { also_stated: alsoStated } : {}) };
}
/**
 * A positive statement of the same field found by the deterministic patterns (word for word, passing the field rules)
 * somewhere else in the document. A fragment of the negative sentence itself ("rest day is provided." inside
 * "No rest day is provided.") is not a separate statement and is ignored.
 */
function positiveElsewhere(doc, name, detector, negLocation) {
  const det = detector?.[name];
  if (!det?.found || typeof det.quote !== "string") return null;
  const c = checkQuote(doc, name, det.quote);
  if (!c.ok) return null;
  const overlaps = negLocation && c.location.start < negLocation.end && negLocation.start < c.location.end;
  return overlaps ? null : normalise(det.quote);
}

/** True if fields came from verifyExtraction (every field carries an evidence state). */
export const isVerified = (fields) => !!fields && Object.keys(FIELD_SPECS).every((k) => typeof fields[k]?.state === "string");
