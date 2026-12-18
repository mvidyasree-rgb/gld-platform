// AIAnswerService v1: the customer-facing AI legal answer in eleven sections. Structure,
// risk and confidence come from rules over triage, research and review results; the
// executive summary comes from the AI provider (Claude when configured, otherwise rules).
// Risk and confidence are separate: risk is how serious the matter is, confidence is how
// sure the analysis is.

import type { AiProvider } from "../ai.js";
import type { AnswerOutput, GldRiskLevel } from "../model.js";
import { attachSources, checkFigures } from "./country_law.js";
import { inCountry } from "./hiring.js";
import { scenarioFor } from "./scenarios.js";
import { keywordRetriever, type KnowledgeRetriever } from "../agents/sg_research.js";

import { ANSWER_CONTRACT, ANSWER_VERSION, type ComposeInput } from "../contracts.js";
export { ANSWER_CONTRACT, ANSWER_VERSION };
export type { ComposeInput };

/** Shown on every AI analysis, wherever it appears. Stakeholder-approved wording. */
export const AI_DISCLAIMER = "This is AI-generated information and is not legal advice. This analysis has not been reviewed by a qualified lawyer. Please consult a qualified legal professional for advice specific to your circumstances.";

const JURISDICTION_NOTES: Record<string, string> = {
  India: "It does not create an advocate–client relationship. Indian employment law also varies by state; consult an advocate enrolled in India before acting.",
  "United Kingdom": "It does not create a solicitor–client relationship. Law differs between England & Wales, Scotland and Northern Ireland; consult a qualified solicitor before acting.",
  Germany: "Keine Rechtsberatung. It does not create a lawyer–client relationship; consult a Rechtsanwalt before acting.",
  France: "Ne constitue pas un conseil juridique. Consult an avocat before acting.",
  Ireland: "Consult a solicitor qualified in Ireland before acting.",
  Philippines: "It does not create a lawyer–client relationship. Consult a lawyer admitted to the Philippine Bar before acting.",
};
export function disclaimerFor(country: string | null): string {
  const note = (country && JURISDICTION_NOTES[country]) ?? `It does not create a lawyer–client relationship. Consult a lawyer qualified in ${country ?? "the relevant jurisdiction"} before acting.`;
  return `${AI_DISCLAIMER} ${note}`;
}

const AREA_STEPS: Record<string, string[]> = {
  employment: [
    "Confirm the employee's role and duties, which decide which statutory protections apply.",
    "Check the employment contract and policies for notice, severance and garden-leave terms.",
    "Calculate the full and final settlement: salary to the last day, notice pay, leave encashment and any statutory payments.",
    "Keep a written record of the reasons for termination and the process followed.",
  ],
  contracts: ["Identify the governing law and dispute-resolution clause.", "List the obligations, deadlines and termination rights for each party.", "Record any notices sent or received, with dates."],
  disputes: ["Diarise the response deadline and any limitation period.", "Collect the correspondence, invoices and contract terms the claim relies on.", "Avoid admissions in writing until the position is assessed."],
  data_privacy: ["Identify the personal data, the data subjects and your role (controller or processor).", "Check statutory response deadlines (for example, data subject requests).", "Record decisions and the reasons for them."],
  intellectual_property: ["Identify who owns the rights and where they are registered.", "Gather evidence of use and of the alleged infringement, with dates."],
  corporate: ["Check the constitutional documents and shareholder agreements.", "Confirm which approvals (board, shareholders) are needed."],
  tax: ["Identify the tax years and authorities involved.", "Gather filings and correspondence; note any assessment deadlines."],
  immigration: ["Confirm the visa or permit category and its expiry date.", "Check sponsor duties and reporting deadlines."],
};

const RISK_ORDER: GldRiskLevel[] = ["low", "medium", "high", "critical"];
const maxRisk = (a: GldRiskLevel, b: GldRiskLevel) => (RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b);

const ATTORNEY_KIND: Record<string, string> = {
  employment: "employment law", contracts: "commercial contracts", disputes: "commercial disputes", data_privacy: "data protection", intellectual_property: "intellectual property", corporate: "corporate law", tax: "tax", immigration: "immigration",
};

/** The AI's recommendation to consult an attorney, in terms of this matter. */
export function attorneyMessage(t: ComposeInput["triage"], reviewed: boolean, hasDocuments: boolean): string {
  const received = (t.document_request?.documents ?? []).find((d) => d.received);
  const what = received ? received.label.replace(/^(your|the|any) /, "").replace(/ \(.*\)$/, "").replace(/, if relevant$/, "") : reviewed ? "contract" : null;
  const basis = hasDocuments && what ? `the issues identified in your ${what}` : `the issues identified in your ${t.legal_area_label.toLowerCase()} matter`;
  const kind = ATTORNEY_KIND[t.legal_area] ?? `${t.legal_area_label.toLowerCase()} law`;
  return `Based on ${basis}, I recommend consulting a qualified ${kind} attorney${t.country ? ` in ${inCountry(t.country)}` : ""} for further guidance.`;
}

export class AIAnswerService {
  readonly contract = ANSWER_CONTRACT;
  constructor(
    private readonly ai: AiProvider,
    /** Open alerts from the law source watcher, by source URL (changed or unreachable, not yet reviewed). */
    private readonly opts: {
      sourceAlerts?: () => Map<string, { note: string }>;
      /** How Singapore sources are found: the research agent when it is on, otherwise the keyword search. */
      retriever?: KnowledgeRetriever;
    } = {},
  ) {}

  /** The writer that will produce the summary: claude, gemini or rules. */
  get engine(): "claude" | "gemini" | "rules" {
    return this.ai.active;
  }

  async compose(input: ComposeInput): Promise<AnswerOutput & { ai_error: string | null }> {
    const { triage: t, research: r, review } = input;
    const country = t.country;
    // Guided scenarios (hiring, ending a contractor, unpaid invoice, legal notices): the answers
    // drive a short answer, a checklist, next steps and a draft document.
    const scenario = scenarioFor(t.document_request?.issue);
    const hiring = !!scenario;
    const scenarioAnswers = Object.fromEntries(t.facts.map((f) => [f.key, f.value]));
    const result = scenario ? scenario.result(country, scenarioAnswers, { description: input.question }) : null;
    const checklist = attachSources(country, result?.checklist ?? [], input.now);
    const draft = result?.drafts[0] ?? null;
    const hiringRisks = checklist.filter((c) => c.status === "risk");
    const shortAnswer = result?.short_answer ?? null;
    const routes = result?.engagement_options ?? null;
    // Out of scope (Singapore MVP hiring): nothing is assessed, so no research, review or sources are reported.
    const oos = !!result?.out_of_scope;
    // Singapore: the knowledge-base provisions relevant to the question, cited as [SG-n]. Only what
    // was retrieved is cited; with nothing relevant, the answer says it could not be verified.
    const retrieval = country === "Singapore" && !oos ? await (this.opts.retriever ?? keywordRetriever)([input.question, ...t.facts.map((f) => `${f.label}: ${f.value}`)].join("\n"), input.now) : null;
    const sgMatches = retrieval?.matches ?? [];
    // A provision whose official source changed (or broke) since it was checked is flagged as possibly out of date.
    const alerts = sgMatches.length ? (this.opts.sourceAlerts?.() ?? new Map<string, { note: string }>()) : new Map<string, { note: string }>();
    const statusOf = (m: (typeof sgMatches)[number]) => {
      const a = alerts.get(m.provision.url);
      return a ? `${a.note} ${m.provision.status_note}` : m.provision.status_note;
    };
    const outdated = sgMatches.map((m, i) => (alerts.has(m.provision.url) ? `SG-${i + 1}` : null)).filter((x): x is string => x !== null);
    const knowledgeSources = sgMatches.map((m, i) => ({
      ref: `SG-${i + 1}`,
      provision_id: m.provision.id,
      document: `Singapore knowledge base, ${m.provision.pack}.json`,
      title: m.provision.title,
      basis: m.provision.basis,
      section: m.provision.section_cited,
      url: m.provision.url,
      source_checked_on: m.provision.source_checked_on,
      status: statusOf(m),
    }));
    const knowledgeNote = country !== "Singapore" || oos
      ? null
      : knowledgeSources.length
        ? `Checked against ${knowledgeSources.length} provision${knowledgeSources.length === 1 ? "" : "s"} of GLD's Singapore knowledge base (${knowledgeSources.map((k) => k.ref).join(", ")}). These sources were checked against official publications but have not been reviewed by a qualified Singapore lawyer, so this is not confirmed legal advice.${outdated.length ? ` Warning: the official source behind ${outdated.join(", ")} changed recently and the change has not been reviewed yet, so ${outdated.length === 1 ? "that point" : "those points"} may be out of date.` : ""}`
        : "This answer could not be verified against the available Singapore knowledge base: no relevant provision was found. Treat it as general information, not as confirmed Singapore law.";

    // Risk: triage, raised by the contract review and by research gaps on high-stakes matters.
    let risk = t.risk_level;
    const riskReasons = [...t.flags];
    if (review && ["high", "critical"].includes(review.overall)) {
      risk = maxRisk(risk, "high");
      riskReasons.push(`Contract review found ${review.overall}-severity issues.`);
    }
    if (t.urgency === "urgent") riskReasons.push("Time-critical: a deadline is close.");
    if (t.attorney_review_required) riskReasons.push("Formal notice or high-risk event: attorney review recommended.");
    if (hiringRisks.length) {
      risk = maxRisk(risk, hiringRisks.some((c) => /classification|entity|employee|court|deadline|minimum wage/i.test(c.topic)) ? "high" : "medium");
      riskReasons.push(...hiringRisks.map((c) => `${c.topic}: needs attention.`));
    }
    if (!riskReasons.length) riskReasons.push(`${t.legal_area_label} matter assessed as ${risk} risk from the facts given.`);
    const riskScore = Math.max(t.risk_score, review ? Math.round(review.score * 0.9) : 0);

    // Confidence: research coverage, fact completeness and source provenance.
    let conf = 50;
    const confReasons: string[] = [];
    if (r) {
      conf = r.confidence === "high" ? 80 : r.confidence === "medium" ? 62 : 40;
      confReasons.push(...r.confidence_reasons);
      if (!r.provenance.verified) {
        conf -= 8;
        confReasons.push(r.provenance.engine === "sample-data" ? "Sources come from a sample library, not a verified legal database." : "No claim could be tied to an official source.");
      }
    } else {
      conf = 30;
      confReasons.push(country ? "No research sources were available for this jurisdiction and area." : "The jurisdiction is unknown, so no research was run.");
    }
    const openQs = t.missing_info.filter((m) => m.required).length;
    if (openQs) {
      conf -= 10 * openQs;
      confReasons.push(`${openQs} key question${openQs === 1 ? " is" : "s are"} still unanswered.`);
    }
    // Unverified (sample) sources can never support high confidence.
    conf = Math.max(5, Math.min(r && !r.provenance.verified ? 69 : 95, conf));
    const confLevel = conf >= 70 ? "high" : conf >= 45 ? "medium" : "low";

    const laws = r?.applicable_laws ?? [];
    const findings = r?.findings ?? [];
    const nextSteps = result ? result.next_steps : [
      ...(t.deadlines.length ? [`Diarise the deadline (${t.deadlines[0]}) and work back from it.`] : []),
      ...(AREA_STEPS[t.legal_area] ?? []),
      ...laws.slice(0, 3).map((l) => `Check compliance with ${l.citation} [${l.n}].`),
      ...(review?.top_issues.slice(0, 2).map((i) => `Contract: ${i}`) ?? []),
      ...(t.attorney_review_required || risk === "high" || risk === "critical" ? ["Have a qualified attorney review the position before you act."] : []),
    ];

    const attorneyReasons = [
      ...(draft ? [`The ${(draft.section ?? "draft").toLowerCase()} must be checked by a qualified lawyer before use.`] : []),
      ...(t.attorney_review_required ? ["A formal notice or high-risk event is involved."] : []),
      ...(risk === "high" || risk === "critical" ? [`Risk is ${risk}.`] : []),
      ...(confLevel === "low" ? ["Confidence in the AI analysis is low."] : []),
      ...(r && !r.provenance.verified ? ["The research has not been verified against official sources."] : []),
    ];

    const lawsLine = laws.length ? ` The main provisions are ${laws.slice(0, 3).map((l) => `${l.citation} [${l.n}]`).join(", ")}.` : "";
    const fallback = shortAnswer && draft ? `${shortAnswer} Below are the points to check for your situation and a ${(draft.section ?? "draft").toLowerCase()} to have checked by a lawyer before use.` : `${t.summary}${lawsLine} Risk is ${risk} and confidence in this analysis is ${confLevel}. ${attorneyReasons.length ? "We recommend an attorney review before acting." : "You can act on the next steps below, keeping the limitations in mind."}`;
    const context = [
      ...(shortAnswer ? [`Short answer: ${shortAnswer}`] : []),
      `Facts: ${t.facts.map((f) => `${f.label}: ${f.value}`).join("; ")}`,
      ...checklist.map((c) => `Compliance (${c.status}): ${c.topic}: ${c.detail}${c.basis ? ` [${c.basis}]` : ""}`),
      ...(draft ? [`A ${(draft.section ?? "draft").toLowerCase()} (${draft.title}) has been prepared from these answers for the customer to have checked by a lawyer.`] : []),
      ...findings.flatMap((f) => f.points.map((p) => `${f.jurisdiction}: ${p.text} ${p.citations.map((n) => `[${n}]`).join("")}`)),
      ...(knowledgeSources.length ? ["Singapore knowledge base extracts (cite them as [SG-n]; checked against official sources, not reviewed by a lawyer):"] : []),
      ...sgMatches.map((m, i) => `[SG-${i + 1}] ${m.provision.title}: ${m.provision.rule} (Basis: ${m.provision.basis}${m.provision.section_cited ? `; ${m.provision.section_cited}` : ""}. ${statusOf(m)})`),
      ...(knowledgeNote && !knowledgeSources.length ? [`Note: no provision in GLD's Singapore knowledge base matched this question. Do not state Singapore law as confirmed.`] : []),
      ...laws.map((l) => `[${l.n}] ${l.citation}: ${l.title}`),
      ...(review?.findings.filter((f) => f.source === "agent").slice(0, 8).map((f) => `Contract clause ${f.clause ?? "?"} (${f.severity}; flagged by the contract review agent against GLD's Singapore knowledge base, not reviewed by a lawyer): ${f.issue} ${f.guidance}`) ?? []),
      ...input.documents.filter((d) => d.excerpt).map((d) => `Document "${d.title}" (extract):\n${d.excerpt}`),
    ].join("\n");
    // Out of scope (Singapore MVP): the scope message is the summary; no model writes advice for it.
    const summary = result?.out_of_scope
      ? { text: result.short_answer, provenance: { engine: "rules" as const, label: "Outside the scope of this service", verified: false }, error: null }
      : await this.ai.summarise({ question: input.question, country, context, fallback, risk: { level: risk, lawyer_review: attorneyReasons.length > 0, reasons: [...riskReasons, ...attorneyReasons].slice(0, 6) } });
    // Deterministic safeguard: for a high-risk matter or one that needs a lawyer, the summary always
    // opens with that warning, whatever the model wrote. It also applies to GLD's own fallback text
    // when the model is unavailable, so a high-risk matter never loses it; an out-of-scope message is
    // not advice and is left as it is.
    const lawyerFirst = !result?.out_of_scope && (risk === "high" || risk === "critical" || t.attorney_review_required);
    // The model is asked to open with this warning itself; when it did, only the risk label is added, so the warning isn't repeated.
    const warnedAlready = /\b(?:qualified )?lawyer (?:must|should) review\b/i.test(summary.text.slice(0, 300));
    const riskLabel = risk === "high" || risk === "critical" ? `${risk[0]!.toUpperCase()}${risk.slice(1)} risk. ` : "";
    const riskNote = lawyerFirst ? `${riskLabel}${warnedAlready ? "" : "A qualified lawyer should review this matter before you act on it. "}` : "";
    // The AI may quote an old or wrong minimum wage: compare its figures with the checked rules.
    const typed = [...`${input.question} ${t.facts.map((f) => f.value).join(" ")}`.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, "")));
    const figureWarnings = summary.provenance.engine === "rules" ? [] : checkFigures(country, summary.text, typed);
    const figureNote = figureWarnings.length
      ? ` Correction: this summary gives ${figureWarnings.map((w) => w.found).join(" and ")} as a minimum wage, which doesn't match the checked rate of ${figureWarnings[0]!.expected}${figureWarnings[0]!.source ? ` (source: ${figureWarnings[0]!.source.title})` : ""}. Rely on the checked figure.`
      : "";

    return {
      version: ANSWER_VERSION,
      provenance: summary.provenance,
      generated_at: input.now.toISOString(),
      executive_summary: riskNote + summary.text + figureNote,
      matter_overview: [
        { label: "Jurisdiction", value: t.jurisdiction ?? "Not identified" },
        { label: "Legal area", value: t.legal_area_label },
        { label: "Matter type", value: t.matter_type.replace(/_/g, " ") },
        { label: "Urgency", value: t.urgency },
        ...(t.parties.length ? [{ label: "Parties", value: t.parties.map((p) => `${p.name} (${p.role})`).join(", ") }] : []),
      ],
      important_facts: t.facts.filter((f) => !["legal_area", "country"].includes(f.key)).map((f) => `${f.label}: ${f.value}`),
      applicable_laws: oos ? [] : laws,
      legal_findings: oos ? [] : findings,
      risk: { level: risk, score: riskScore, reasons: riskReasons },
      confidence: { level: confLevel, score: conf, reasons: confReasons },
      next_steps: nextSteps,
      supporting_documents: input.documents.map((d) => ({ id: d.id, title: d.title, kind: d.doc_type })),
      contract_review: !oos && review ? { recommendation: review.recommendation, overall: review.overall, summary: review.summary, top_issues: review.top_issues } : null,
      research: oos ? null : r,
      limitations: oos ? ["This hire was not assessed: it is outside the scope of this service."] : [
        ...(r?.limitations ?? ["No legal research was available for this matter."]),
        ...(knowledgeNote ? [knowledgeNote] : []),
        ...(checklist.some((c) => c.reverify) ? ["Some compliance points were last checked against their sources more than 180 days ago and are marked for re-verification; they may no longer be current."] : []),
        "Based only on the facts and documents provided. Missing or incorrect facts can change the answer.",
        ...(draft ? ["The draft is a starting template. Laws, rates and procedures change, so check current figures and requirements before use."] : []),
        ...(figureWarnings.length ? [`The AI summary quoted a minimum wage (${figureWarnings.map((w) => w.found).join(", ")}) that doesn't match the checked rules; the checked figure is ${figureWarnings[0]!.expected}.`] : []),
        ...(summary.provenance.engine === "rules" ? ["The summary was written by rules, not an AI model."] : ["The summary was written by an AI model and has not been reviewed by a lawyer."]),
      ],
      disclaimer: disclaimerFor(country),
      attorney_recommended: oos || attorneyReasons.length > 0,
      attorney_reasons: oos ? ["This hire is outside the scope of this service."] : attorneyReasons,
      attorney_message: result
        ? result.attorney_message
        : attorneyReasons.length ? attorneyMessage(t, review !== null, input.documents.length > 0) : null,
      contract_clauses: oos ? [] : (review?.findings ?? []).slice(0, 6).map((f) => ({ title: f.title, clause: f.clause, severity: f.severity, issue: f.issue })),
      contract_findings: oos ? [] : (review?.findings ?? []).slice(0, 30).map((f) => ({ title: f.title, clause: f.clause, severity: f.severity, issue: f.issue, guidance: f.guidance, source: f.source })),
      ...(knowledgeNote ? { knowledge_sources: knowledgeSources, knowledge_note: knowledgeNote } : {}),
      ...(retrieval ? { knowledge_retrieval: { method: retrieval.method, engine: retrieval.engine, fallback_reason: retrieval.fallback_reason, ms: retrieval.ms, steps: retrieval.steps.map((s) => ({ tool: s.tool, args: JSON.stringify(s.args).slice(0, 200), ok: s.ok })) } } : {}),
      additional_documents: hiring ? [] : (t.document_request?.documents ?? []).filter((d) => !d.received).map((d) => d.label),
      ...(result ? { compliance_checklist: checklist, sample_contract: draft, additional_drafts: result.drafts.slice(1), short_answer: shortAnswer, engagement_options: routes } : {}),
      ...(oos ? { out_of_scope: true } : {}),
      consult_fee: input.consult_fee,
      ai_error: summary.error,
    };
  }
}
