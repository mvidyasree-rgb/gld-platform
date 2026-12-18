// TriageService v1: intelligent legal intake.
//
// Builds the structured matter from what the customer gave us: a description, documents
// (uploaded, emailed or dictated) and answers to follow-up questions. It reuses the
// rule-based `triage` module for category, risk, route and missing jurisdiction, and the
// intake extractor for country, document type, deadline and parties, then adds the GLD
// legal areas, facts, dates, amounts, urgency, a risk score and conversational follow-ups.
// Deterministic rules: provenance says so.

import { triage } from "../../triage/index.js";
import { extractIntake, documentRequests, detectScenario, TERMINATION_LETTER } from "../../triage/index.js";
import { HIRING_LABELS, inCountry } from "./hiring.js";
import { scenarioFor } from "./scenarios.js";
import { parse } from "../core.js";
import { GLD_COUNTRIES, LEGAL_AREA_LABELS, type ExtractedFact, type FollowUpQuestion, type GldLegalArea, type GldRiskLevel, type TriageOutput, type Urgency } from "../model.js";

import { TRIAGE_CONTRACT, TRIAGE_VERSION, TriageInputSchema, type TriageInput } from "../contracts.js";
export { TRIAGE_CONTRACT, TRIAGE_VERSION, TriageInputSchema };
export type { TriageInput };

// ---------------------------------------------------------------- classification
const AREA_KEYWORDS: Record<GldLegalArea, RegExp[]> = {
  employment: [/\bemploy(ee|er|ment)\b/, /\bdismiss/, /\btermination of employment\b/, /\bnotice period\b/, /\bseverance\b/, /\bsalary\b/, /\bgratuity\b/, /\bworking hours\b/, /\bprobation\b/, /\bhuman resources\b|\bhr\b/, /\bworks council\b/, /\blast working day\b/],
  contracts: [/\bcontract\b/, /\bagreement\b/, /\bclause\b/, /\bvendor\b/, /\bsupplier\b/, /\bsaas\b/, /\brenewal\b/, /\bindemn/, /\bnda\b/, /\bterms and conditions\b/],
  intellectual_property: [/\btrade ?mark/, /\bpatent/, /\bcopyright/, /\binfring/, /\bintellectual property\b/, /\blicen[cs]e\b/, /\bbrand\b/],
  data_privacy: [/\bgdpr\b/, /\bdata protection\b/, /\bpersonal data\b/, /\bprivacy\b/, /\bdpdp\b/, /\baccess request\b/, /\bdata breach\b/, /\bcnil\b/, /\bsupervisory authority\b/],
  corporate: [/\bshareholder/, /\bboard of directors\b|\bdirectors?\b/, /\bincorporat/, /\bcompany (setup|formation|registration)\b/, /\bset up a company\b|\bsubsidiary\b/, /\bmerger\b|\bacquisition\b/, /\barticles of association\b/, /\bequity\b|\bcap table\b/, /\bboard seat\b|\bveto rights?\b/, /\bseed round\b|\binvestors?\b|\bfunding round\b/],
  tax: [/\btax\b/, /\bvat\b/, /\bgst\b/, /\bwithholding\b/, /\btransfer pricing\b/, /\bhmrc\b/, /\bpermanent establishment\b/],
  disputes: [/\bclaim\b/, /\bcourt\b/, /\btribunal\b/, /\blawsuit\b|\blitigation\b/, /\barbitration\b/, /\bdemand\b/, /\bdispute\b/, /\bsummons\b/, /\blegal notice\b/],
  immigration: [/\bvisa\b/, /\bwork permit\b/, /\bimmigration\b/, /\bsponsor(ship)?\b/, /\bresidence permit\b/, /\bblue card\b/],
};
const TRIAGE_TO_GLD: Record<string, GldLegalArea | null> = {
  employment: "employment", contracts: "contracts", privacy: "data_privacy", intellectual_property: "intellectual_property", litigation_regulatory: "disputes", general: null,
};

function scoreAreas(text: string): Record<GldLegalArea, number> {
  const t = text.toLowerCase();
  return Object.fromEntries(Object.entries(AREA_KEYWORDS).map(([area, res]) => [area, res.reduce((n, re) => n + (re.test(t) ? 1 : 0), 0)])) as Record<GldLegalArea, number>;
}

// ---------------------------------------------------------------- fact extraction
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const DATE = new RegExp(`\\b(\\d{1,2}(?:st|nd|rd|th)? (?:${MONTHS}),? \\d{4}|\\d{4}-\\d{2}-\\d{2})\\b`, "g");
const DATE_LABELS: Array<[RegExp, string]> = [
  [/(began|commenced|joined|start(ed)? (on|date)|employed since|date of joining)\s*(on)?\s*$/i, "Employment start"],
  [/(with effect from|effective|last working day|terminat\w*|end (on|with effect))[^.]{0,40}$/i, "Termination date"],
  [/(respond|response|reply)[^.]{0,40}(by|before)\s*$/i, "Response deadline"],
  [/(renew\w*|renewal)[^.]{0,30}$/i, "Renewal date"],
  [/(expir\w*)[^.]{0,30}$/i, "Expiry date"],
  [/(^|\n)\s*date\s*:?\s*$/i, "Document date"],
];
const AMOUNT = /(?:₹|rs\.?|inr|£|€|\bs\$|sgd|\$|usd|eur|gbp)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:lakh|crore|k|m))?|\d[\d,]*(?:\.\d+)?\s?(?:euros?|pounds|rupees|dollars)/gi;

function isoOf(d: string): Date | null {
  const t = Date.parse(d.replace(/(\d)(st|nd|rd|th)/, "$1"));
  return Number.isNaN(t) ? null : new Date(t);
}

function extractFacts(text: string, now: Date) {
  const dates: { label: string; value: string }[] = [];
  for (const m of text.matchAll(DATE)) {
    const before = text.slice(Math.max(0, (m.index ?? 0) - 80), m.index);
    const label = DATE_LABELS.find(([re]) => re.test(before))?.[1] ?? "Date mentioned";
    if (!dates.some((d) => d.value === m[1] && d.label === label)) dates.push({ label, value: m[1]! });
  }
  const amounts = [...new Set([...text.matchAll(AMOUNT)].map((m) => m[0].trim()))].slice(0, 6).map((value) => {
    const i = text.indexOf(value);
    const ctx = text.slice(Math.max(0, i - 60), i).toLowerCase();
    const label = /severance|compensation/.test(ctx) ? "Severance / compensation" : /salary|pay/.test(ctx) ? "Salary" : /invoice|owed?s?\b|outstanding|demand|unpaid/.test(ctx) ? "Amount claimed" : /fee|price/.test(ctx) ? "Fee" : "Amount mentioned";
    return { label, value };
  });

  let tenure: Located | null = null;
  const start = dates.find((d) => d.label === "Employment start");
  const end = dates.find((d) => d.label === "Termination date");
  const s = start ? isoOf(start.value) : null;
  if (start && s) {
    const e = (end && isoOf(end.value)) || now;
    const years = Math.floor((e.getTime() - s.getTime()) / (365.25 * 86_400_000));
    tenure = { value: years >= 1 ? `${years} year${years === 1 ? "" : "s"}` : "Under 1 year", index: text.indexOf(start.value) };
  } else {
    tenure = tenureStated(text);
  }

  const person = text.match(/\b(?:Dear|To:?)\s+((?:Mr|Ms|Mrs|Dr)\.?\s+)?([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){0,2})/);
  const employee = person ? person[2]!.trim() : null;
  return { dates, amounts, tenure, employee, notice: noticeOf(text), severance: severanceOf(text) };
}

/** A fact's value and where in the text it was found. */
interface Located { value: string; index: number }

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, sixty: 60, ninety: 90,
};
const NUM = `\\d{1,3}|${Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).join("|")}`;
const numberOf = (s: string) => (/^\d+$/.test(s) ? Number(s) : WORD_NUMBERS[s.toLowerCase()] ?? NaN);

/** Length of service written out: "after six years", "for 6 years", "8 years of service". */
function tenureStated(text: string): Located | null {
  for (const m of text.matchAll(new RegExp(`\\b(${NUM})\\s+(?:full\\s+)?(?:years?|yrs?)\\b`, "gi"))) {
    const i = m.index!;
    const before = text.slice(Math.max(0, i - 60), i);
    const after = text.slice(i + m[0].length, i + m[0].length + 40);
    // "for five years after termination …" is a restriction's length, not service.
    if (/^\s*(?:after|following|from)\b/i.test(after) || /non-?compet|restrict|shall not|not\s+(?:to\s+)?compete/i.test(before)) continue;
    const service = /^\s*(?:of\s+)?(?:service|employment|tenure|continuous)/i.test(after) || /\b(?:service|employ\w*|tenure|worked|working|joined)\b[^.]{0,40}$/i.test(before);
    const span = /\b(?:after|for|over|nearly|almost|about|around)\s+$/i.test(before) && /\b(?:employ\w*|worked|working|service|dismiss\w*|terminat\w*|let go|staff)\b/i.test(text);
    if (!service && !span) continue;
    const n = numberOf(m[1]!);
    if (!Number.isFinite(n) || n < 1 || n > 60) continue;
    return { value: `${n} year${n === 1 ? "" : "s"}`, index: i };
  }
  return null;
}

/** The notice period the text states: a duration ("60 days"), pay in lieu, or no notice. */
function noticeOf(text: string): Located | null {
  const pilon = /\b(?:pay(?:ment)?|paid|salary)\s+in\s+lieu\s+of\s+notice\b|\bPILON\b/i.exec(text);
  const negatedPilon = pilon && /\b(?:no|not|without)\b[^.]{0,30}$/i.test(text.slice(Math.max(0, pilon.index - 40), pilon.index));
  const unit = `(${NUM})\\s*(?:\\(\\s*\\d+\\s*\\)\\s*)?(day|week|month)s?`;
  const dur =
    new RegExp(`\\bnotice(?:\\s+period)?\\b[^.\\d\\n]{0,40}?\\b${unit}\\b`, "i").exec(text) ??
    new RegExp(`\\b${unit}['’]?\\s+(?:prior\\s+|advance\\s+)?(?:written\\s+)?notice\\b`, "i").exec(text);
  const duration = dur ? `${numberOf(dur[1]!)} ${dur[2]!.toLowerCase()}${numberOf(dur[1]!) === 1 ? "" : "s"}` : null;
  if (pilon && !negatedPilon) return { value: duration ? `Paid in lieu of notice (${duration})` : "Paid in lieu of notice", index: pilon.index };
  if (dur && duration) return { value: duration, index: dur.index };
  const none = /\bwithout\s+(?:any\s+)?notice\b|\bno\s+notice\s+(?:was\s+|has\s+been\s+|is\s+)?(?:given|served|provided)\b/i.exec(text);
  if (none) return { value: "No notice given", index: none.index };
  return null;
}

/**
 * What the text says about severance. `stated` is false when the text mentions severance only to
 * say it is not stated, so the customer is still asked.
 */
function severanceOf(text: string): (Located & { stated: boolean }) | null {
  const re = /\b(?:severance|retrenchment\s+compensation|redundancy\s+pay(?:ment)?|termination\s+(?:benefits|compensation)|compensation\s+of)\b/gi;
  let first: (Located & { stated: boolean }) | null = null;
  for (const m of text.matchAll(re)) {
    const sentence = sentenceAt(text, m.index!);
    const negated = /\b(?:no|not|none|nil|without|neither|nor)\b/i.test(sentence);
    const found = !negated
      ? { value: "Mentioned in the document", index: m.index!, stated: true }
      : /\b(?:stated|specified|mentioned|set\s+out|included|confirmed|indicated|given)\b/i.test(sentence) && !/\b(?:will|shall|is|are)\s+not\s+be\s+(?:paid|payable)|\bnot\s+(?:entitled|eligible)\b/i.test(sentence)
        ? { value: "Not stated in the document", index: m.index!, stated: false }
        : { value: "None offered, according to the document", index: m.index!, stated: true };
    if (found.stated) return found;
    first ??= found;
  }
  return first;
}

/** The sentence of `text` containing `index`, whitespace collapsed and at most 240 characters. */
function sentenceAt(text: string, index: number): string {
  const head = text.slice(0, index);
  const start = Math.max(0, ...[". ", "! ", "? ", "\n"].map((sep) => { const i = head.lastIndexOf(sep); return i < 0 ? 0 : i + sep.length; }));
  const rest = text.slice(index);
  const ends = [/[.!?](?:\s|$)/, /\n/].map((re) => rest.search(re)).filter((n) => n >= 0);
  const end = index + (ends.length ? Math.min(...ends) + 1 : rest.length);
  const out = text.slice(start, end).replace(/\s+/g, " ").trim();
  return out.length > 240 ? `${out.slice(0, 239).trimEnd()}…` : out;
}

/** The sentence in `text` where `value` first appears, or undefined. */
function excerptOf(text: string, value: string | null | undefined): string | undefined {
  if (!text || !value) return undefined;
  const i = text.toLowerCase().indexOf(value.toLowerCase());
  return i >= 0 ? sentenceAt(text, i) : undefined;
}

// ---------------------------------------------------------------- service
const DOC_TYPE_LABEL: Record<string, string> = {
  court_notice: "court or tribunal notice", regulator_notice: "regulator's letter", demand_letter: "demand letter", contract: "contract", policy: "policy", other: "document", none: "question",
};

/** The answers with the customer's corrections applied: a correction ("Add or correct a fact") to an
 *  answered question replaces that answer. Corrections to other facts are handled where those facts are read. */
export function correctedAnswers(answers: Record<string, string>, overrides: Record<string, string>): Record<string, string> {
  const out = { ...answers };
  for (const k of Object.keys(answers)) if (overrides[k]) out[k] = overrides[k];
  return out;
}

export class TriageService {
  readonly contract = TRIAGE_CONTRACT;
  constructor(private readonly now: () => Date = () => new Date()) {}

  analyse(input: TriageInput): TriageOutput {
    const data = parse(TriageInputSchema, input, "triage input");
    const ov = data.overrides;
    // A correction to an answered question replaces that answer everywhere: facts, questions and results.
    const answers = correctedAnswers(data.answers, ov);
    const docText = data.documents.map((d) => d.text).join("\n\n");
    const answerLines = Object.entries(answers).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`);
    const allText = [data.description, docText, ...answerLines].filter(Boolean).join("\n\n");

    // Auto-fill from the documents (or the description when there are none).
    const ex = extractIntake({ text: docText || data.description, ...(data.documents[0] ? { filename: `${data.documents[0].title}.txt` } : {}), ourEntities: data.entities });
    const exDesc = docText ? extractIntake({ text: data.description || "-", ourEntities: data.entities }) : ex;
    const country = (ov.country ?? answers.country ?? ex.country ?? exDesc.country)?.trim() || null;
    const documentType = (ov.document_type as never) ?? (data.documents.length ? ex.document_type : exDesc.document_type === "none" ? "none" : exDesc.document_type);
    const deadline = (ov.deadline ?? answers.deadline ?? ex.deadline ?? exDesc.deadline)?.trim() || null;
    // Facts come from what the customer wrote or uploaded; answers are recorded separately.
    const facts0 = extractFacts([data.description, docText].filter(Boolean).join("\n\n"), this.now());
    // Tenure, notice and severance are read from the documents first, then the description, so each
    // fact says where it came from. The description is the customer's question: "advice on notice pay
    // and severance" says nothing about what was paid, so severance is read from documents only.
    const fDoc = docText ? extractFacts(docText, this.now()) : null;
    const fDesc = data.description ? extractFacts(data.description, this.now()) : null;
    const pick = <T>(get: (f: ReturnType<typeof extractFacts>) => T | null) => {
      const d = fDoc ? get(fDoc) : null;
      if (d) return { ...d, from: "document" as const };
      const q = fDesc ? get(fDesc) : null;
      return q ? { ...q, from: "description" as const } : null;
    };
    const tenure = pick((f) => f.tenure);
    const noticeFact = pick((f) => f.notice);
    const severance = fDoc?.severance ?? null;
    const severanceStated = !!severance?.stated;

    // Existing rule-based triage for category, risk, route and missing jurisdiction.
    const question = [data.description, docText ? `Document received:\n${docText.slice(0, 6_000)}` : "", answerLines.length ? `Additional facts:\n${answerLines.join("\n")}` : ""].filter(Boolean).join("\n\n").slice(0, 10_000);
    const tri = triage({
      question: question.length >= 10 ? question : `${question} (document attached)`,
      document_type: documentType === "none" && data.documents.length ? "other" : documentType,
      ...(country ? { jurisdiction: country, employee_country: country } : {}),
      ...(deadline ? { deadline } : {}),
    });

    // GLD legal area: keyword scores, with triage's category as a strong hint.
    const scores = scoreAreas(allText);
    const hinted = TRIAGE_TO_GLD[tri.category];
    if (hinted) scores[hinted] += 2;
    if (tri.category === "litigation_regulatory" && scores.employment > 1) scores.employment += 2; // e.g. a tribunal claim about a dismissal
    const ranked = (Object.entries(scores) as [GldLegalArea, number][]).sort((a, b) => b[1] - a[1]);
    // A guided scenario (hiring, ending a contractor, unpaid invoice, legal notices) sets the legal area.
    const scenario = scenarioFor(detectScenario(data.description));
    const legal_area = (ov.legal_area as GldLegalArea) ?? (scenario ? scenario.area : ranked[0]![1] > 0 ? ranked[0]![0] : "contracts");
    const secondary_areas = ranked.filter(([a, s]) => a !== legal_area && s >= 2).map(([a]) => a).slice(0, 2);

    const notice = ["court_notice", "regulator_notice"].includes(documentType);
    const isDraft = /\b(draft|prepare|write)\b.{0,40}\b(agreement|contract|nda|policy|notice|letter)\b/i.test(data.description);
    const matter_type: TriageOutput["matter_type"] = scenario ? scenario.matter_type
      : isDraft && !data.documents.length ? "drafting"
      : documentType === "contract" ? "contract_review"
      : ["court_notice", "regulator_notice", "demand_letter"].includes(documentType) ? "notice_response"
      : data.documents.length ? "document_review" : "question_review";

    // Urgency from the deadline and the kind of document.
    const days = deadline ? Number(deadline.match(/(\d+)\s*day/i)?.[1] ?? (/week/i.test(deadline) ? Number(deadline.match(/(\d+)/)?.[1] ?? 1) * 7 : NaN)) : NaN;
    const urgency: Urgency = notice && (Number.isNaN(days) || days <= 14) ? "urgent"
      : !Number.isNaN(days) && days <= 7 ? "urgent"
      : notice || documentType === "demand_letter" || (!Number.isNaN(days) && days <= 30) ? "high"
      : tri.risk_level === "low" ? "low" : "normal";

    const baseRisk: GldRiskLevel = tri.risk_level;
    const risk_level: GldRiskLevel = tri.high_risk_flag && urgency === "urgent" ? "critical" : baseRisk;
    const risk_score = Math.min(100, { low: 20, medium: 50, high: 72, critical: 90 }[risk_level] + (urgency === "urgent" ? 8 : urgency === "high" ? 4 : 0) + Math.min(6, facts0.amounts.length * 2));
    const attorney_review_required = notice || tri.route === "escalate_to_counsel" || risk_level === "critical";
    const flags = [
      ...(notice ? [`${DOC_TYPE_LABEL[documentType]} received: flagged for attorney review`] : []),
      ...(tri.high_risk_flag ? ["High-risk event"] : []),
      ...(deadline ? [`Deadline: ${deadline}`] : []),
    ];

    // Facts the customer can check and edit.
    const parties: TriageOutput["parties"] = [];
    if (ex.entity ?? exDesc.entity) parties.push({ role: "Your company", name: (ex.entity ?? exDesc.entity)! });
    if (ex.counterparty) parties.push({ role: legal_area === "employment" ? "Other party" : "Counterparty", name: ex.counterparty });
    if (facts0.employee && legal_area === "employment") parties.push({ role: "Employee", name: facts0.employee });
    const facts: ExtractedFact[] = [];
    // `excerpt` is the sentence of the document a fact was read from; only document facts carry one.
    // Without an explicit excerpt, the sentence where the value appears; null for inferred facts (legal area, document type).
    const add = (key: string, label: string, value: string | null | undefined, source: ExtractedFact["source"], excerpt?: string | null) => {
      const v = ov[key] ?? value;
      if (!v) return;
      const quote = !ov[key] && source === "document" && excerpt !== null ? (excerpt ?? excerptOf(docText, v)) : undefined;
      facts.push({ key, label, value: v, source: ov[key] ? "customer" : source, editable: true, ...(quote ? { excerpt: quote } : {}) });
    };
    const src: ExtractedFact["source"] = data.documents.length ? "document" : "description";
    // A value found in the description but not the documents came from the description.
    const srcOf = (value: string | null | undefined): ExtractedFact["source"] => (src === "document" && value && !excerptOf(docText, value) && excerptOf(data.description, value) ? "description" : src);
    const at = (from: "document" | "description", index: number) => (from === "document" ? sentenceAt(docText, index) : undefined);
    const countryFrom: ExtractedFact["source"] = answers.country ? "answer" : ex.country ? src : exDesc.country ? "description" : "answer";
    add("country", "Country", country, countryFrom, ex.country && countryFrom === "document" ? excerptOf(docText, ex.found.find((f) => f.field === "country")?.reason.match(/"(.+)"/)?.[1]) ?? null : null);
    add("legal_area", "Legal area", LEGAL_AREA_LABELS[legal_area], src, null);
    const docLabel = TERMINATION_LETTER.test(docText) || /termination of employment|your employment[^.]{0,80}will end/i.test(docText) ? "Termination letter" : documentType !== "none" ? DOC_TYPE_LABEL[documentType]!.replace(/^\w/, (c) => c.toUpperCase()) : data.documents.length ? "Document" : null;
    add("document_type", "Document", docLabel, src, null);
    for (const p of parties) add(`party_${p.role.toLowerCase().replace(/\W+/g, "_")}`, p.role, p.name, srcOf(p.name));
    if (legal_area === "employment" && !scenario) {
      add("tenure", "Employee tenure", tenure?.value ?? null, tenure?.from ?? src, tenure ? at(tenure.from, tenure.index) : undefined);
      add("notice_given", "Notice period", noticeFact?.value ?? answers.notice_given, noticeFact ? noticeFact.from : "answer", noticeFact ? at(noticeFact.from, noticeFact.index) : undefined);
      // "Not stated in the document" gives way to the customer's answer.
      const sev = severanceStated ? severance!.value : answers.severance ?? severance?.value;
      add("severance", "Severance", sev, severance && (severanceStated || !answers.severance) ? "document" : "answer", severance && (severanceStated || !answers.severance) ? sentenceAt(docText, severance.index) : undefined);
    }
    for (const d of facts0.dates) add(`date_${d.label.toLowerCase().replace(/\W+/g, "_")}`, d.label, d.value, srcOf(d.value));
    for (const a of facts0.amounts) {
      // The unpaid-invoice and notice scenarios ask for the claimed amount as `amount`, and their
      // letters read `amount`: a claimed amount found in the text answers that question.
      const claimed = a.label === "Amount claimed" && !!scenario?.labels.amount && !answers.amount && !facts.some((f) => f.key === "amount");
      if (claimed) add("amount", scenario!.labels.amount!, a.value, srcOf(a.value));
      else add(`amount_${a.label.toLowerCase().replace(/\W+/g, "_")}`, a.label, a.value, srcOf(a.value));
    }
    add("deadline", "Deadline", deadline, ex.deadline ? src : exDesc.deadline && !answers.deadline ? "description" : "answer");
    for (const [k, v] of Object.entries(answers)) {
      if (!facts.some((f) => f.key === k) && !["country", "deadline"].includes(k)) facts.push({ key: k, label: scenario?.countryLabels?.[country ?? ""]?.[k] ?? scenario?.labels[k] ?? HIRING_LABELS[k] ?? data.questions?.find((q) => q.id === k)?.label ?? k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), value: v, source: ov[k] ? "customer" : "answer", editable: true });
    }

    // Follow-up questions, most important first; never ask what we already know.
    const known = new Set([...Object.keys(answers), ...facts.map((f) => f.key)]);
    const missing: FollowUpQuestion[] = [];
    const ask = (q: FollowUpQuestion) => { if (!known.has(q.id) && !missing.some((m) => m.id === q.id)) missing.push(q); };
    if (!country || tri.missing_info_questions.some((m) => /country|jurisdiction/i.test(m))) {
      ask({ id: "country", field: "country", required: true, question: "Which country is this about?", why: "The law differs by country, and I match attorneys by jurisdiction.", options: data.home_country && (GLD_COUNTRIES as readonly string[]).includes(data.home_country) ? [data.home_country, ...GLD_COUNTRIES.filter((c) => c !== data.home_country)] : [...GLD_COUNTRIES] });
    }
    if (!scenario && ["court_notice", "regulator_notice", "demand_letter"].includes(documentType) && !deadline) {
      ask({ id: "deadline", field: "deadline", required: true, question: "By when do you have to respond?", why: "Missing a response deadline can decide the outcome by default.", options: ["7 days", "14 days", "28 days", "Not stated"] });
    }
    // Hiring: nothing to upload yet, so the facts come from questions, asked one at a time.
    // The AI's plan when the matter service supplied one; the rules otherwise.
    if (scenario) for (const q of data.questions ?? scenario.questions(country, answers)) if (answers[q.id] === undefined && !(q.id === "bir_registered" && answers.tax_registration !== undefined) && !(q.id === "tax_registration" && answers.bir_registered !== undefined)) ask(q);
    // Fact questions only once documents are in: the documents usually answer them.
    const hasDocs = data.documents.length > 0;
    // Not for a contract under review: its termination clause is not a dismissal.
    if (!scenario && hasDocs && legal_area === "employment" && matter_type !== "contract_review" && /terminat|dismiss|let go|redundan|retrench|last working day/i.test(allText)) {
      // Tenure stated in the description ("after six years") or derived from a start date is not asked again.
      if (!tenure) ask({ id: "tenure", field: "fact", required: false, question: "How long has the employee worked for the company?", why: "Notice and severance entitlements usually depend on length of service.", options: ["Under 1 year", "1–2 years", "2–5 years", "Over 5 years"] });
      if (!noticeFact) ask({ id: "notice_given", field: "fact", required: true, question: "Was the employee given a notice period?", why: "Whether notice was served or paid in lieu decides what is still owed.", options: ["Yes, notice served", "Paid in lieu of notice", "No notice given", "Not sure"] });
      // A document that says severance is "not stated" doesn't answer the question: still ask it.
      if (!severanceStated && !answers.severance && !missing.some((m) => m.id === "severance")) missing.push({ id: "severance", field: "fact", required: true, question: "Was any severance payment offered?", why: "Statutory compensation may be due on termination, depending on the country and the reason.", options: ["Yes", "No", "Not yet decided"] });
    }
    if (!scenario && hasDocs && legal_area === "contracts" && documentType === "contract") {
      ask({ id: "paper", field: "fact", required: false, question: "Is this the other party's template or yours?", why: "Counterparty paper usually needs more negotiation.", options: ["Theirs", "Ours", "Jointly drafted"] });
    }
    if (!scenario && documentType === "demand_letter") {
      ask({ id: "dispute_amount", field: "fact", required: true, question: "Do you accept that the amount is owed?", why: "It decides between paying, negotiating and defending.", options: ["Yes", "Partly", "No, we dispute it"] });
    }
    if (documentType === "regulator_notice") {
      ask({ id: "prior_contact", field: "fact", required: false, question: "Have you already replied to the authority?", why: "Anything already said to a regulator shapes the response.", options: ["No", "Yes, informally", "Yes, in writing"] });
    }

    const areaLabel = LEGAL_AREA_LABELS[legal_area];
    const what = legal_area === "employment" && matter_type !== "contract_review" && /terminat|dismiss|last working day/i.test(allText) ? "an employment termination"
      : documentType !== "none" ? `a ${DOC_TYPE_LABEL[documentType]} (${areaLabel.toLowerCase()})` : `a ${areaLabel.toLowerCase()} question`;
    const document_request = documentRequests({ description: data.description, legal_area, documents: data.documents });
    // The customer's issue ("a vendor dispute") reads better than the document type, except for formal notices.
    const issueWhat = scenario ? document_request.issue_label : document_request.issue !== "general" && !["court_notice", "regulator_notice", "demand_letter"].includes(documentType) && !/termination/.test(what) ? document_request.issue_label : what;
    const summary = `It appears to concern ${issueWhat}${country ? ` in ${inCountry(country)}` : ""}.`;

    return {
      version: TRIAGE_VERSION,
      provenance: { engine: "rules", label: "GLD rules engine (deterministic, no AI model)", verified: false },
      country,
      jurisdiction: tri.resolved_jurisdiction ?? country,
      legal_area,
      legal_area_label: areaLabel,
      secondary_areas,
      matter_type,
      urgency,
      risk_level,
      risk_score,
      attorney_review_required,
      flags,
      summary,
      facts,
      parties,
      dates: facts0.dates,
      amounts: facts0.amounts,
      deadlines: deadline ? [deadline] : [],
      missing_info: missing,
      document_request,
      reasons: tri.reasons,
    };
  }

  /** The assistant's chat message for a triage result, in the customer's terms. */
  static message(t: TriageOutput, fromDocument: boolean): string {
    const req = t.document_request ?? { issue: "general", issue_label: "your legal issue", message: "Please upload the main document this issue is about.", documents: [] };
    if (scenarioFor(req.issue)) {
      const first = t.missing_info[0];
      return [`${t.summary} ${req.message}`, ...(first ? [`\n${first.question}`] : ["\nI have what I need. Check the details, then confirm."])].join("\n");
    }
    if (!fromDocument) {
      // Document-first: ask for the documents, not a questionnaire.
      return [
        `${t.summary} ${req.message}`,
        "\nI'll read them for the parties, dates, key clauses and jurisdiction, so I only ask what they don't answer. You can also continue without documents, but the analysis will be less specific.",
        ...(t.missing_info.some((m) => m.field === "country") ? ["\nWhich country is this about?"] : []),
      ].join("\n");
    }
    const lines = [`I've read your document${req.documents.filter((d) => d.received).length > 1 ? "s" : ""}. ${t.summary}`];
    const shown = t.facts.filter((f) => f.key !== "legal_area" && f.key !== "country").slice(0, 5);
    if (shown.length) lines.push(`\nI identified the following:\n${shown.map((f) => `• ${f.label}: ${f.value}`).join("\n")}`);
    const required = t.missing_info.filter((m) => m.required);
    if (t.missing_info.length && !required.length) {
      lines.push("\nOne optional question below would help. You can also check the details and confirm now.");
    } else if (t.missing_info.length) {
      const n = required.length;
      lines.push(`\nI need ${n === 1 ? "one more detail" : `${n === 2 ? "two" : n === 3 ? "three" : n} more details`} before proceeding.`);
    } else {
      lines.push("\nI have what I need. Check the details, then confirm to run the analysis.");
    }
    if (req.documents.some((d) => !d.received)) lines.push(`\n${req.message}`);
    return lines.join("\n");
  }
}
