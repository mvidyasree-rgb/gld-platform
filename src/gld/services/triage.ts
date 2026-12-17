// TriageService v1: intelligent legal intake.
//
// Builds the structured matter from what the customer gave us: a description, documents
// (uploaded, emailed or dictated) and answers to follow-up questions. It reuses the
// rule-based `triage` module for category, risk, route and missing jurisdiction, and the
// intake extractor for country, document type, deadline and parties, then adds the GLD
// legal areas, facts, dates, amounts, urgency, a risk score and conversational follow-ups.
// Deterministic rules: provenance says so.

import { triage } from "../../triage/index.js";
import { extractIntake, documentRequests, detectScenario } from "../../triage/index.js";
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

  let tenure: string | null = null;
  const explicit = text.match(/\b(\d{1,2})\s+(?:years?|yrs?)(?:\s+(?:of\s+)?(?:service|employment|tenure))?/i);
  const start = dates.find((d) => d.label === "Employment start");
  const end = dates.find((d) => d.label === "Termination date");
  if (start) {
    const s = isoOf(start.value);
    const e = (end && isoOf(end.value)) || now;
    if (s) {
      const years = Math.floor((e.getTime() - s.getTime()) / (365.25 * 86_400_000));
      tenure = years >= 1 ? `${years} year${years === 1 ? "" : "s"}` : "Under 1 year";
    }
  } else if (explicit && /service|employ|tenure|worked/i.test(text.slice(Math.max(0, (explicit.index ?? 0) - 40), (explicit.index ?? 0) + 40))) {
    tenure = `${explicit[1]} years`;
  }

  const person = text.match(/\b(?:Dear|To:?)\s+((?:Mr|Ms|Mrs|Dr)\.?\s+)?([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){0,2})/);
  const employee = person ? person[2]!.trim() : null;
  const t = text.toLowerCase();
  const notice = /in lieu of notice|notice pay/.test(t) ? "Paid in lieu of notice" : t.match(/notice period of ([^.,;\n]{2,40})/)?.[1] ?? null;
  const severance = /severance|retrenchment compensation|compensation of/.test(t) ? "Mentioned in the document" : null;
  return { dates, amounts, tenure, employee, notice, severance };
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
    const add = (key: string, label: string, value: string | null | undefined, source: ExtractedFact["source"]) => {
      const v = ov[key] ?? value;
      if (v) facts.push({ key, label, value: v, source: ov[key] ? "customer" : source, editable: true });
    };
    const src: ExtractedFact["source"] = data.documents.length ? "document" : "description";
    add("country", "Country", country, ex.country ? src : "answer");
    add("legal_area", "Legal area", LEGAL_AREA_LABELS[legal_area], src);
    const docLabel = /termination of employment|terminat\w+ (?:of )?your employment|your employment[^.]{0,80}will end/i.test(docText) ? "Termination letter" : documentType !== "none" ? DOC_TYPE_LABEL[documentType]!.replace(/^\w/, (c) => c.toUpperCase()) : data.documents.length ? "Document" : null;
    add("document_type", "Document", docLabel, src);
    for (const p of parties) add(`party_${p.role.toLowerCase().replace(/\W+/g, "_")}`, p.role, p.name, src);
    if (legal_area === "employment" && !scenario) {
      add("tenure", "Employee tenure", facts0.tenure, src);
      add("notice_given", "Notice period", facts0.notice ?? answers.notice_given, facts0.notice ? src : "answer");
      add("severance", "Severance", facts0.severance ?? answers.severance, facts0.severance ? src : "answer");
    }
    for (const d of facts0.dates) add(`date_${d.label.toLowerCase().replace(/\W+/g, "_")}`, d.label, d.value, src);
    for (const a of facts0.amounts) {
      // The unpaid-invoice and notice scenarios ask for the claimed amount as `amount`, and their
      // letters read `amount`: a claimed amount found in the text answers that question.
      const claimed = a.label === "Amount claimed" && !!scenario?.labels.amount && !answers.amount && !facts.some((f) => f.key === "amount");
      if (claimed) add("amount", scenario!.labels.amount!, a.value, src);
      else add(`amount_${a.label.toLowerCase().replace(/\W+/g, "_")}`, a.label, a.value, src);
    }
    add("deadline", "Deadline", deadline, ex.deadline ? src : "answer");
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
    if (!scenario && hasDocs && legal_area === "employment" && /terminat|dismiss|let go|redundan|retrench|last working day/i.test(allText)) {
      if (!facts0.tenure) ask({ id: "tenure", field: "fact", required: false, question: "How long has the employee worked for the company?", why: "Notice and severance entitlements usually depend on length of service.", options: ["Under 1 year", "1–2 years", "2–5 years", "Over 5 years"] });
      if (!facts0.notice) ask({ id: "notice_given", field: "fact", required: true, question: "Was the employee given a notice period?", why: "Whether notice was served or paid in lieu decides what is still owed.", options: ["Yes, notice served", "Paid in lieu of notice", "No notice given", "Not sure"] });
      if (!facts0.severance) ask({ id: "severance", field: "fact", required: true, question: "Was any severance payment offered?", why: "Statutory compensation may be due on termination, depending on the country and the reason.", options: ["Yes", "No", "Not yet decided"] });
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
    const what = legal_area === "employment" && /terminat|dismiss|last working day/i.test(allText) ? "an employment termination"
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
