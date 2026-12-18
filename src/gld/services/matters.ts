// Matters: the record that links every service run by one matter id, and the workflow that
// connects the five AI modules.
//
// Journey: create (describe / upload / speak) → triage → follow-up answers and fact edits
// (re-triage each time) → confirm → research + contract review + AI answer → save, or
// consult an attorney (match → quote → pay → ticket).
//
// This is the only place one AI module's output becomes another's input. Every module call
// goes through its contract (RunLogger.call checks input and output and logs the run), and
// the translations between modules are the mapping functions in contracts.ts.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuditService, GldError, RunLogger, assertOrgAccess, parse, requireRole, requireUser, type Ctx } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import { GLD_COUNTRIES, supportedCountry, type AiRun, type Matter, type Organisation } from "../model.js";
import { workerTypeFromText } from "./hiring.js";
import { HiringQuestionPlanner, planKey } from "./hiring_ai.js";
import { detectScenario } from "../../triage/index.js";
import { scenarioReady, scenarioFor } from "./scenarios.js";

/** A country answer or correction must name a supported country; it is stored in canonical form. */
function checkedCountry(value: string): string {
  const c = supportedCountry(value);
  if (!c) throw new GldError("validation", `"${value.slice(0, 60)}" isn't a country GLD covers. Choose one of: ${GLD_COUNTRIES.join(", ")}.`);
  return c;
}
import { researchInputFrom, reviewInputFrom, type DocumentContext, type DocumentContextOutput, type ResearchInput, type ReviewInput, type ReviewOutput, type TriageInput } from "../contracts.js";
import type { ResearchOutput, TriageOutput } from "../model.js";
import type { AIAnswerService, ComposeInput } from "./answer.js";
import type { DraftReviewService } from "./draft_review.js";
import type { RateCardService } from "./rate_cards.js";
import type { ResearchService } from "./research.js";
import { correctedAnswers, TriageService } from "./triage.js";
import type { DocumentVaultService } from "./vault.js";

export const MatterDocumentSchema = z.object({ title: z.string().trim().min(1).max(300), filename: z.string().trim().min(1).max(255), text: z.string().max(400_000), mime_type: z.string().max(150).optional() }).strict();
export type MatterDocumentInput = z.infer<typeof MatterDocumentSchema>;
export const MAX_MATTER_DOCUMENTS = 20;

export const CreateMatterSchema = z
  .object({
    description: z.string().trim().max(20_000).default(""),
    channel: z.enum(["web", "voice", "upload", "email", "slack", "teams", "api"]).default("web"),
    title: z.string().trim().max(300).optional(),
    document: MatterDocumentSchema.optional(),
    /** Several documents at once; `document` stays for older clients. */
    documents: z.array(MatterDocumentSchema).max(10).optional(),
  })
  .strict()
  .refine((m) => m.description.length >= 10 || [m.document, ...(m.documents ?? [])].some((d) => d && d.text.trim().length >= 20), { message: "Describe the issue in a sentence or two, or add a document." });

/** Answers the description already gives: for a hiring matter, the worker type ("offer a freelancer"). */
function initialAnswers(description: string | undefined): Record<string, string> {
  if (!description || detectScenario(description) !== "hiring") return {};
  const worker = workerTypeFromText(description);
  return worker ? { worker_type: worker } : {};
}

export const AnswerFollowUpSchema = z.object({ answers: z.record(z.string().max(60), z.string().trim().min(1).max(2_000)) }).strict();
export const EditFactsSchema = z.object({ facts: z.record(z.string().max(60), z.string().trim().max(2_000)) }).strict();

export interface ChatTurn {
  role: "assistant" | "customer";
  text: string;
  at: string;
}

export class MatterService {
  readonly matters: Repo<Matter & { chat: ChatTurn[] }>;
  constructor(
    db: GldDatabase,
    private readonly deps: {
      triage: TriageService;
      /** Hiring matters: plans the intake questions (AI, with the rules as fallback). */
      planner?: HiringQuestionPlanner;
      research: ResearchService;
      review: DraftReviewService;
      answer: AIAnswerService;
      vault: DocumentVaultService;
      rates: RateCardService;
      runs: RunLogger;
      audit: AuditService;
      orgs: Repo<Organisation>;
      now: () => Date;
      counter: () => number;
    },
  ) {
    this.matters = db.table("matters", (m) => ({ org_id: m.org_id, status: m.status, owner_id: m.created_by, ref: m.number }));
  }

  get repo(): Repo<Matter> {
    return this.matters as unknown as Repo<Matter>;
  }

  #get(ctx: Ctx, id: string): Matter & { chat: ChatTurn[] } {
    const m = this.matters.get(id);
    if (!m) throw new GldError("not_found", "Matter not found.");
    const u = requireUser(ctx);
    if (u.role === "attorney") throw new GldError("not_found", "Matter not found.");
    assertOrgAccess(ctx, m.org_id);
    return m;
  }

  #save(m: Matter & { chat: ChatTurn[] }) {
    m.updated_at = this.deps.now().toISOString();
    this.matters.put(m);
    return m;
  }

  #scope(m: Matter, engine: AiRunEngine) {
    return { org_id: m.org_id, matter_id: m.id, engine };
  }

  /** Vault "context": the matter's documents, access-checked for the caller. */
  async #documents(ctx: Ctx, m: Matter): Promise<DocumentContext[]> {
    if (!m.document_ids.length) return [];
    const { vault, runs } = this.deps;
    const out = await runs.call(vault.contract, "context", this.#scope(m, "rules"), { ids: m.document_ids }, (input: { ids: string[] }) => vault.context(ctx, input), (o: DocumentContextOutput) => `${o.documents.length} document(s)`);
    return out.documents;
  }

  async #triage(ctx: Ctx, m: Matter & { chat: ChatTurn[] }, docs?: DocumentContext[]) {
    const org = this.deps.orgs.get(m.org_id)!;
    const documents = docs ?? (await this.#documents(ctx, m));
    const { triage, runs } = this.deps;
    const input: TriageInput = { description: m.description, documents: documents.map((d) => ({ title: d.title, text: d.text })), channel: m.channel, answers: m.answers, overrides: m.fact_overrides, entities: org.entities, home_country: org.country ?? null };
    const run = (i: TriageInput) => runs.call(triage.contract, "analyse", this.#scope(m, "rules"), i, (x: TriageInput) => triage.analyse(x), (t: TriageOutput) => `${t.legal_area_label}, ${t.country ?? "no country"}, ${t.risk_level} risk, ${t.missing_info.length} open question(s)`);
    let out = await run(input);
    // Hiring: the AI plans the questions for the answers so far; the rules fill in when it can't.
    const planner = this.deps.planner;
    const scenario = scenarioFor(out.document_request?.issue);
    if (planner && scenario && !m.confirmed_at) {
      const answers = correctedAnswers(m.answers, m.fact_overrides);
      const key = planKey(m.description, out.country, answers);
      if (m.question_plan?.key !== key) {
        const plan = await planner.plan({ description: m.description, country: out.country, answers, previous: m.question_plan?.questions ?? [], scenario });
        m.question_plan = { key: plan.key, engine: plan.engine, error: plan.error, questions: plan.questions };
      }
      out = await run({ ...input, questions: m.question_plan!.questions });
    }
    m.triage = out;
    m.status = out.missing_info.some((q) => q.required) ? "awaiting_details" : "intake";
    if (!m.title || m.title === "New matter") m.title = this.#title(m, documents[0]?.title ?? null);
    return out;
  }

  #title(m: Matter, docTitle: string | null): string {
    const t = m.triage;
    // The customer's own words first; a document title only when they wrote nothing.
    const first = m.description.split(/[.\n?]/)[0]!.trim();
    if (docTitle && first.length <= 8) return docTitle.slice(0, 120);
    const base = first.length > 8 ? first : `${t?.legal_area_label ?? "Legal"} matter${t?.country ? ` (${t.country})` : ""}`;
    return base.length <= 72 ? base : `${base.slice(0, 72).replace(/\s+\S*$/, "")}…`;
  }

  async create(ctx: Ctx, input: unknown): Promise<Matter & { chat: ChatTurn[] }> {
    const u = requireRole(ctx, "customer");
    const data = parse(CreateMatterSchema, input, "matter");
    const ts = this.deps.now().toISOString();
    const m: Matter & { chat: ChatTurn[] } = {
      id: randomUUID(),
      number: `M-${String(this.deps.counter()).padStart(5, "0")}`,
      org_id: u.org_id!,
      created_by: u.id,
      title: data.title ?? "New matter",
      channel: (data.document || data.documents?.length) && !data.description ? "upload" : data.channel,
      status: "intake",
      description: data.description,
      document_ids: [],
      answers: initialAnswers(data.description),
      fact_overrides: {},
      triage: null,
      confirmed_at: null,
      answer: null,
      ticket_id: null,
      saved: false,
      created_at: ts,
      updated_at: ts,
      chat: [],
    };
    this.matters.put(m);
    if (data.description) m.chat.push({ role: "customer", text: data.description, at: ts });
    for (const d of [...(data.document ? [data.document] : []), ...(data.documents ?? [])]) {
      const doc = await this.deps.vault.upload(ctx, m.org_id, { ...d, matter_id: m.id });
      m.document_ids.push(doc.id);
      m.chat.push({ role: "customer", text: `Uploaded ${doc.filename}`, at: ts });
    }
    const t = await this.#triage(ctx, m);
    m.chat.push({ role: "assistant", text: TriageService.message(t, m.document_ids.length > 0), at: this.deps.now().toISOString() });
    this.deps.audit.record(ctx, "matter.created", { type: "matter", id: m.id, label: m.number }, `Created via ${m.channel}; triaged as ${t.legal_area_label}${t.country ? ` in ${t.country}` : ""}.`, m.org_id);
    return this.#save(m);
  }

  /**
   * Add supporting documents at any stage before an attorney is engaged. After the AI
   * analysis, they are kept for a re-run; the earlier findings stay until then.
   */
  async addDocument(ctx: Ctx, id: string, input: MatterDocumentInput | MatterDocumentInput[]) {
    const docs = Array.isArray(input) ? input : [input];
    const m = this.#get(ctx, id);
    if (m.ticket_id) throw new GldError("conflict", "An attorney is working on this matter. Share further documents on the attorney ticket.");
    if (m.status === "processing") throw new GldError("conflict", "The analysis is running. Add the document when it has finished.");
    if (m.document_ids.length + docs.length > MAX_MATTER_DOCUMENTS) throw new GldError("validation", `A matter can hold up to ${MAX_MATTER_DOCUMENTS} documents. Remove one first.`);
    const names: string[] = [];
    for (const doc of docs) {
      const saved = await this.deps.vault.upload(ctx, m.org_id, { ...doc, matter_id: m.id });
      m.document_ids.push(saved.id);
      names.push(saved.filename);
      m.chat.push({ role: "customer", text: `Uploaded ${saved.filename}`, at: this.deps.now().toISOString() });
    }
    const before = m.status;
    const t = await this.#triage(ctx, m);
    if (m.answer) {
      m.status = before === "closed" ? "answered" : before;
      m.chat.push({ role: "assistant", text: `I've added ${names.join(", ")} to this matter. Run the analysis again to include ${names.length === 1 ? "it" : "them"} in the findings.`, at: this.deps.now().toISOString() });
    } else {
      m.chat.push({ role: "assistant", text: TriageService.message(t, true), at: this.deps.now().toISOString() });
    }
    return this.#save(m);
  }

  /** Remove a document that no analysis has used yet (before the analysis, or added after it). */
  async removeDocument(ctx: Ctx, id: string, documentId: string) {
    const m = this.#get(ctx, id);
    if (!m.document_ids.includes(documentId)) throw new GldError("not_found", "That document isn't on this matter.");
    if (m.ticket_id) throw new GldError("conflict", "An attorney is working on this matter, so its documents are kept.");
    if (m.answer?.supporting_documents.some((d) => d.id === documentId)) throw new GldError("conflict", "This document was used in the AI analysis, so it is kept with the findings.");
    const doc = this.deps.vault.get(ctx, documentId);
    await this.deps.vault.remove(ctx, documentId);
    m.document_ids = m.document_ids.filter((d) => d !== documentId);
    m.chat.push({ role: "customer", text: `Removed ${doc.filename}`, at: this.deps.now().toISOString() });
    const before = m.status;
    await this.#triage(ctx, m);
    if (m.answer) m.status = before;
    return this.#save(m);
  }

  async answer(ctx: Ctx, id: string, input: unknown) {
    const { answers } = parse(AnswerFollowUpSchema, input, "answers");
    const m = this.#get(ctx, id);
    if (m.confirmed_at) throw new GldError("conflict", "This matter has already been analysed.");
    const questions = new Map((m.triage?.missing_info ?? []).map((q) => [q.id, q.question]));
    if (answers.country !== undefined && answers.country !== "Not provided") answers.country = checkedCountry(answers.country);
    for (const [k, v] of Object.entries(answers)) {
      m.answers[k] = v;
      m.chat.push({ role: "customer", text: questions.has(k) ? `${v}` : `${k.replace(/_/g, " ")}: ${v}`, at: this.deps.now().toISOString() });
    }
    const t = await this.#triage(ctx, m);
    m.chat.push({
      role: "assistant",
      text: t.missing_info.length ? `Thanks. ${t.missing_info.filter((q) => q.required).length ? "One more thing:" : "Optional, but it helps:"} ${t.missing_info[0]!.question}` : scenarioReady(scenarioFor(t.document_request?.issue), t.country, m.answers),
      at: this.deps.now().toISOString(),
    });
    return this.#save(m);
  }

  async editFacts(ctx: Ctx, id: string, input: unknown) {
    const { facts } = parse(EditFactsSchema, input, "facts");
    const m = this.#get(ctx, id);
    if (m.confirmed_at) throw new GldError("conflict", "This matter has already been analysed.");
    if (facts.country) facts.country = checkedCountry(facts.country);
    for (const [k, v] of Object.entries(facts)) {
      if (v) m.fact_overrides[k] = v;
      else delete m.fact_overrides[k];
    }
    await this.#triage(ctx, m);
    this.deps.audit.record(ctx, "matter.facts_edited", { type: "matter", id: m.id, label: m.number }, `Customer corrected: ${Object.keys(facts).join(", ")}.`, m.org_id);
    return this.#save(m);
  }

  /** Confirm the facts and run research, review and the AI answer. */
  async analyse(ctx: Ctx, id: string) {
    const m = this.#get(ctx, id);
    const t = m.triage ?? (await this.#triage(ctx, m));
    const blocking = t.missing_info.filter((q) => q.required && q.field === "country");
    if (blocking.length) throw new GldError("validation", "Tell us which country this is about first.");
    m.status = "processing";
    m.confirmed_at ??= this.deps.now().toISOString();
    this.#save(m);
    const { research: researchModule, review: reviewModule, answer: answerModule, runs } = this.deps;
    const docs = await this.#documents(ctx, m);
    const question = m.description || `${this.#title(m, docs[0]?.title ?? null)}. ${t.summary}`;

    // Triage -> Research. A failed run is logged and the answer says research is missing.
    const rInput = researchInputFrom(question, t);
    const research = rInput
      ? await runs
          .call(researchModule.contract, "research", this.#scope(m, researchModule.engine), rInput, (i: ResearchInput) => researchModule.research(i), (r: ResearchOutput) => `${r.applicable_laws.length} provision(s), confidence ${r.confidence}${r.provider_error ? ` (live research failed: ${r.provider_error})` : ""}`)
          .catch(() => null)
      : null;

    // Vault -> Draft & Review, for the first contract-like document.
    const vInput = reviewInputFrom(docs, t.country);
    const review = vInput
      ? await runs
          .call(reviewModule.contract, "review", this.#scope(m, "rules"), vInput, (i: ReviewInput) => reviewModule.review(i), (r: ReviewOutput) => `${r.findings.length} finding(s), ${r.recommendation}`)
          .catch(() => null)
      : null;

    // Everything -> AI Answer.
    const composeInput: ComposeInput = { question, triage: t, research, review, documents: docs.map(({ id, title, doc_type, text }) => ({ id, title, doc_type, excerpt: text.slice(0, 3_000) })), consult_fee: this.deps.rates.indicative(t), now: this.deps.now() };
    const answer = await runs.call(answerModule.contract, "compose", this.#scope(m, answerModule.engine), composeInput, (i: ComposeInput) => answerModule.compose(i), (a) => `risk ${a.risk.level}, confidence ${a.confidence.level}, engine ${a.provenance.engine}${a.ai_error ? " (AI call failed; rules fallback)" : ""}`);
    const { ai_error, ...stored } = answer;
    m.answer = stored;
    m.status = "answered";
    m.chat.push({ role: "assistant", text: "Your AI analysis is ready: findings, risks and recommended next steps are below.", at: this.deps.now().toISOString() });
    this.deps.audit.record(ctx, "matter.analysed", { type: "matter", id: m.id, label: m.number }, `AI answer generated (${answer.provenance.label}); risk ${answer.risk.level}, confidence ${answer.confidence.level}.${ai_error ? ` AI model call failed: ${ai_error.slice(0, 120)}` : ""}`, m.org_id);
    return this.#save(m);
  }

  save(ctx: Ctx, id: string) {
    const m = this.#get(ctx, id);
    if (!m.answer) throw new GldError("conflict", "There is no answer to save yet.");
    m.saved = true;
    if (m.status === "answered") m.status = "closed";
    this.deps.audit.record(ctx, "matter.saved", { type: "matter", id: m.id, label: m.number }, "AI answer saved to the legal record.", m.org_id);
    return this.#save(m);
  }

  get(ctx: Ctx, id: string) {
    return this.#get(ctx, id);
  }

  list(ctx: Ctx, query: { org_id?: string; status?: string } = {}) {
    const u = requireUser(ctx);
    if (u.role === "attorney") throw new GldError("forbidden", "Attorneys see matters through their tickets.");
    const orgId = u.role === "customer" ? u.org_id! : query.org_id;
    return this.matters
      .list({ ...(orgId ? { org_id: orgId } : {}), ...(query.status ? { status: query.status } : {}) })
      .reverse();
  }
}

type AiRunEngine = AiRun["engine"];
