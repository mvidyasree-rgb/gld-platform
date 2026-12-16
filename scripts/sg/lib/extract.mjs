// Document text handling for the prototype. Not production code.
// In the product, values are extracted by the LLM; here regular expressions stand in for that step.
// Either way the same rule applies: every extracted value carries a quote that must be found verbatim
// in the normalised document (see verify-extraction.mjs), and a value that cannot be found is "not found", never assumed.

/**
 * Normalisation applied to both the document and every quote before matching. It removes only typographic
 * differences that do not change wording: curly quotes and apostrophes, dash variants, non-breaking spaces and
 * runs of whitespace. Matching stays case-sensitive and no word may differ.
 */
export const normalise = (text) => String(text ?? "")
  .replace(/[‘’‚‛′]/g, "'")
  .replace(/[“”„″]/g, '"')
  .replace(/[‐-―−]/g, "-")
  .replace(/\s+/g, " ")
  .trim();

// Context of a quote (G2). Sentences end at . ! ? followed by a capital, digit or opening mark (not after common
// abbreviations such as "Pte." or "Mr."); a clause part also ends at a semicolon; paragraphs are separated by a blank
// line in the original text. Line breaks inside a clause do not matter: normalise() has already joined them.
const SENTENCE_END = /(?<!\b(?:Mr|Ms|Mrs|Mdm|Dr|Pte|No|Co|Inc|St|cl|para|e\.g|i\.e))[.!?]["')]?\s+(?=["'(]?[A-Z0-9])/g;
const PART_END = /;\s+/g;

/** Paragraph start offsets in the normalised text, from blank lines in the original. Falls back to one paragraph. */
function paragraphStarts(text, norm) {
  const paras = String(text ?? "").split(/\n[ \t]*\n/).map(normalise).filter(Boolean);
  if (paras.length < 2 || paras.join(" ") !== norm) return [0];
  const starts = [];
  let at = 0;
  for (const p of paras) { starts.push(at); at += p.length + 1; }
  return starts;
}

export function makeDocument(text) {
  const norm = normalise(text);
  const paraStarts = paragraphStarts(text, norm);
  const cutsOf = (re) => [...norm.matchAll(re)].map((m) => m.index + m[0].length);
  const sentenceCuts = [...new Set([0, ...paraStarts, ...cutsOf(SENTENCE_END)])].sort((a, b) => a - b);
  const partCuts = [...new Set([...sentenceCuts, ...cutsOf(PART_END)])].sort((a, b) => a - b);
  // The unit (between two cuts) containing [start, end); a quote spanning several units gets all of them.
  const unit = (cuts, start, end) => {
    const from = Math.max(...cuts.filter((c) => c <= start));
    const nexts = cuts.filter((c) => c >= Math.max(end, start + 1));
    return norm.slice(from, nexts.length ? Math.min(...nexts) : norm.length).trim();
  };
  const spans = (cuts) => cuts.map((c, i) => ({ start: c, end: i + 1 < cuts.length ? cuts[i + 1] : norm.length }))
    .map(({ start, end }) => { const raw = norm.slice(start, end); const lead = raw.length - raw.trimStart().length; const text = raw.trim(); return { text, start: start + lead, end: start + lead + text.length }; })
    .filter((u) => u.text);
  return {
    text: norm,
    /** Every sentence and clause part of the document, with positions (G3: whole-document scan). */
    units() { return { sentences: spans(sentenceCuts), parts: spans(partCuts) }; },
    /**
     * Surrounding text of a located quote: { part, sentence, paragraph, paragraphs }. part ends at a semicolon or a
     * sentence end; paragraph includes the previous paragraph when that one ends with ":" (a lead-in to a list);
     * paragraphs is the number of paragraphs found (1 when the text had no blank lines).
     */
    contextOf(location) {
      if (!location) return null;
      const { start, end } = location;
      const pi = paraStarts.filter((p) => p <= start).length - 1;
      const pStart = paraStarts[pi], pEnd = pi + 1 < paraStarts.length ? paraStarts[pi + 1] : norm.length;
      let paragraph = norm.slice(pStart, Math.max(pEnd, end)).trim();
      if (pi > 0) { const prev = norm.slice(paraStarts[pi - 1], pStart).trim(); if (prev.endsWith(":")) paragraph = `${prev} ${paragraph}`; }
      return { part: unit(partCuts, start, end), sentence: unit(sentenceCuts, start, end), paragraph, paragraphs: paraStarts.length };
    },
    /** First match of re; returns { quote, groups } or null. */
    find(re) { const m = norm.match(re); return m ? { quote: m[0], groups: m.slice(1) } : null; },
    /** Where a quote sits in the normalised document: { start, end, count }, or null if it is not there word for word. */
    locate(quote) {
      const q = normalise(quote);
      if (!q) return null;
      const start = norm.indexOf(q);
      if (start < 0) return null;
      let count = 0;
      for (let i = start; i >= 0; i = norm.indexOf(q, i + 1)) count++;
      return { start, end: start + q.length, count };
    },
    contains(quote) { return this.locate(quote) !== null; },
  };
}

/**
 * Stand-in extraction for an employment contract. Each field: { found, quote, value }.
 * Patterns are deliberately literal; the product would use the LLM with the same quote rule.
 */
export function extractEmploymentContract(doc) {
  const f = (re, value = (g) => g[0] ?? true) => { const m = doc.find(re); return m ? { found: true, quote: m.quote, value: value(m.groups) } : { found: false, quote: null, value: null }; };
  return {
    employer_name: f(/Employer: ([^()]+?) \(fictional\)/),
    employee_name: f(/Employee: (Mr|Ms|Mrs|Mdm)? ?([A-Z][^()]+?) \(fictional\)/, (g) => g[1]),
    employee_title: f(/Employee: (Mr|Ms|Mrs|Mdm) /),
    job_title_duties: f(/You are appointed as ([^,.]+)[^.]*\. Your main duties are ([^.]+)\./, (g) => ({ title: g[0], duties: g[1] })),
    start_date: f(/Your employment starts on (\d{1,2} \w+ \d{4})\./),
    fixed_term_end: f(/(?:fixed[- ]term|ends on|end date)[^.]*\./i),
    daily_hours: f(/(\d{1,2}\.\d{2} ?[ap]m to \d{1,2}\.\d{2} ?[ap]m)/i),
    days_per_week: f(/(Monday to Friday|Monday to Saturday|\d (?:working )?days (?:a|per) week)/i),
    rest_day: f(/rest day[^.]*\./i),
    place_of_work: f(/Your place of work is ([^.]+)\./),
    salary_period: f(/The salary period is ([^.]+)\./),
    basic_salary: f(/Your basic salary is S?\$([\d,]+(?:\.\d{2})?) per month/, (g) => Number(g[0].replace(/,/g, ""))),
    fixed_allowances: f(/fixed monthly ([a-z ]*allowance) of S?\$([\d,]+)/i, (g) => ({ name: g[0], amount: Number(g[1].replace(/,/g, "")) })),
    fixed_deductions: f(/fixed (?:monthly )?deduction[^.]*\./i),
    pay_day: f(/Salary will be paid by the (\d+)(?:st|nd|rd|th) of the following month\./, (g) => Number(g[0])),
    payslip: f(/[^.]*\b(?:payslips?|pay slips?)\b[^.]*\./i),
    overtime_excluded: f(/As a managerial employee, you are not entitled to overtime pay\./),
    other_salary_components: f(/You (?:will receive|may be eligible for) (?:a|an) (?:one-time sign-on bonus|discretionary annual performance bonus|incentive)[^.]*\./),
    sign_on_bonus: f(/one-time sign-on bonus of S?\$([\d,]+), paid together with your (\w+ \d{4}) salary/, (g) => ({ amount: Number(g[0].replace(/,/g, "")), month: g[1] })),
    employer_cpf_rate: f(/The Company will contribute employer CPF at (\d+(?:\.\d+)?)% of your wages/, (g) => Number(g[0])),
    employee_cpf_deducted: f(/your employee contribution will be deducted from your salary at the prevailing rates/),
    annual_leave: f(/You are entitled to (\d+) days of paid annual leave[^.]*\./, (g) => Number(g[0])),
    outpatient_sick_leave: f(/(?:Medical|Sick|Outpatient sick) leave[^.]*\./i),
    hospitalisation_leave: f(/hospitali[sz]ation leave[^.]*\./i),
    medical_benefits: f(/(?:medical insurance|medical benefits|dental benefits|group insurance)[^.]*\./i),
    probation: f(/Your probation period is ([^.]+?)\./),
    notice_after_confirmation: f(/After confirmation, you may resign by giving ([^.]+?) written notice, and the Company may terminate your employment by giving ([^.]+?) notice or salary in lieu\./, (g) => ({ employee: g[0], company: g[1] })),
    deduction_clause: f(/The Company may deduct from your salary [^.]+\./),
    nric_clause: f(/You consent to the Company collecting a copy of your NRIC[^.]*\./),
    retention_clause: f(/retaining it, together with your other personal data, indefinitely[^.]*\./),
    any_purpose: f(/for any purpose/),
    non_compete: f(/For (\d+) months after your employment ends, you shall not [^.]+anywhere in the world\./, (g) => ({ months: Number(g[0]), worldwide: true })),
    letter_date: f(/Date: (\d{1,2} \w+ \d{4})/, (g) => g[0]),
  };
}
