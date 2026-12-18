// Lawyer feedback on the Singapore sources of an answer, and the learned cases built from it.
//
// The attorney assigned to a paid ticket marks each knowledge-base provision the answer cited as
// right or wrong, may add provisions the answer missed, and writes a short case summary (pre-filled
// from the question with contact details and ID numbers removed; the attorney is asked to remove
// anything else that identifies the client). Each saved feedback is a learned case:
//   - the research agent is shown the most similar learned cases ("lawyers found these relevant /
//     not relevant") before it chooses, so it improves at once, without retraining;
//   - learned cases join the test set (npm run agent-eval -- --learned).
// Only assigned attorneys write feedback; admins can switch a case off. Everything is audited.
// Customers never see feedback or learned cases. The case summary is shown to the model when it
// handles other questions, so it must not identify anyone.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { GldError, parse, requireRole, type AuditService, type Ctx } from "../core.js";
import { GldDatabase, type Repo } from "../db.js";
import { loadSgKnowledge } from "../knowledge/sg_kb.js";
import type { EvalQuestion } from "../agents/eval.js";
import { terms, type LearnedHint } from "../agents/sg_research.js";
import type { Matter, GldTicket } from "../model.js";

export type SourceVerdict = "right" | "wrong";

export interface SourceFeedback {
  id: string;
  ticket_id: string;
  matter_id: string;
  org_id: string;
  attorney_id: string;
  attorney_name: string;
  /** What the question was about, without identifying details; shown to the model as guidance. */
  case_summary: string;
  /** The attorney's verdict on each provision the answer cited. */
  sources: { provision_id: string; verdict: SourceVerdict }[];
  /** Provisions the answer should have cited but did not. */
  missing: string[];
  note: string | null;
  /** How the answer's sources had been found, for measuring the agent against the keyword search. */
  retrieval: { method: "agent" | "keyword"; engine: string | null } | null;
  status: "active" | "disabled";
  disabled: { by: string; at: string; reason: string } | null;
  created_at: string;
  updated_at: string;
}

export const MAX_MISSING = 5;
const SIMILAR_MIN = 0.35;
const SIMILAR_MAX = 3;

const FeedbackSchema = z
  .object({
    case_summary: z.string().trim().min(10, "Write a short case summary (at least 10 characters).").max(500),
    sources: z.array(z.object({ provision_id: z.string().min(1).max(100), verdict: z.enum(["right", "wrong"]) }).strict()).max(10),
    missing: z.array(z.string().min(1).max(100)).max(MAX_MISSING).default([]),
    note: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
const DisableSchema = z.object({ reason: z.string().trim().min(3, "Give a reason.").max(500) }).strict();

/**
 * Removes details that identify people from a question before it becomes a case summary: email
 * addresses, phone numbers, NRIC/FIN numbers, web links and long numbers. Names cannot be removed
 * reliably by code; the attorney is asked to remove them.
 */
export function stripIdentifiers(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\bhttps?:\/\/\S+/gi, "[link]")
    .replace(/\b[STFGM]\d{7}[A-Z]\b/gi, "[ID number]")
    .replace(/(\+?\d[\d\s-]{6,}\d)/g, "[number]")
    .replace(/\s+/g, " ")
    .trim();
}

export class LearnedCaseService {
  readonly feedback: Repo<SourceFeedback>;

  constructor(
    db: GldDatabase,
    private readonly deps: { audit: AuditService; now: () => Date; feedbackTarget: (ctx: Ctx, ticketId: string) => { ticket: GldTicket; matter: Matter; editable: boolean } },
  ) {
    this.feedback = db.table<SourceFeedback>("source_feedback", (f) => ({ org_id: f.org_id, ref: f.ticket_id, status: f.status, owner_id: f.attorney_id }));
  }

  /** What the feedback panel on a ticket needs. Not applicable unless the answer is a Singapore one. */
  forTicket(ctx: Ctx, ticketId: string) {
    const { matter, editable } = this.deps.feedbackTarget(ctx, ticketId);
    const a = matter.answer;
    if (!a || (matter.triage?.country ?? null) !== "Singapore" || !a.knowledge_sources) return { applicable: false as const };
    const now = this.deps.now();
    const catalogue = loadSgKnowledge(now)
      .provisions.filter((p) => p.status !== "expired")
      .map((p) => ({ id: p.id, title: p.title }));
    return {
      applicable: true as const,
      editable,
      sources: a.knowledge_sources.map((k) => ({ ref: k.ref, provision_id: k.provision_id, title: k.title, url: k.url })),
      retrieval: a.knowledge_retrieval ? { method: a.knowledge_retrieval.method, engine: a.knowledge_retrieval.engine } : null,
      summary_suggestion: stripIdentifiers(matter.description).slice(0, 500),
      feedback: this.feedback.list({ ref: ticketId })[0] ?? null,
      catalogue,
    };
  }

  /** Saves (or replaces) the assigned attorney's feedback on a ticket's sources. */
  save(ctx: Ctx, ticketId: string, input: unknown): SourceFeedback {
    const u = requireRole(ctx, "attorney");
    const { ticket, matter, editable } = this.deps.feedbackTarget(ctx, ticketId);
    if (!editable) throw new GldError("forbidden", "Only the assigned attorney can give source feedback.");
    const a = matter.answer;
    if (!a || (matter.triage?.country ?? null) !== "Singapore" || !a.knowledge_sources) throw new GldError("conflict", "Source feedback applies to Singapore answers with knowledge-base sources.");
    const f = parse(FeedbackSchema, input, "source feedback");
    const cited = new Set(a.knowledge_sources.map((k) => k.provision_id));
    const given = new Set(f.sources.map((s) => s.provision_id));
    if (given.size !== f.sources.length) throw new GldError("validation", "Each cited provision can have one verdict only.");
    const unknown = [...given].filter((id) => !cited.has(id));
    if (unknown.length) throw new GldError("validation", `Not cited in this answer: ${unknown.join(", ")}.`);
    const unmarked = [...cited].filter((id) => !given.has(id));
    if (unmarked.length) throw new GldError("validation", `Mark every cited provision as right or wrong (missing: ${unmarked.join(", ")}).`);
    const valid = new Set(loadSgKnowledge(this.deps.now()).provisions.filter((p) => p.status !== "expired").map((p) => p.id));
    const missing = [...new Set(f.missing)];
    const bad = missing.filter((id) => !valid.has(id));
    if (bad.length) throw new GldError("validation", `Not in the knowledge base: ${bad.join(", ")}.`);
    const dup = missing.filter((id) => cited.has(id));
    if (dup.length) throw new GldError("validation", `Already cited in the answer: ${dup.join(", ")}. Mark it right instead.`);

    const at = this.deps.now().toISOString();
    const prev = this.feedback.list({ ref: ticketId })[0];
    const row: SourceFeedback = {
      id: prev?.id ?? randomUUID(),
      ticket_id: ticket.id,
      matter_id: matter.id,
      org_id: matter.org_id,
      attorney_id: u.attorney_id!,
      attorney_name: u.name,
      case_summary: stripIdentifiers(f.case_summary),
      sources: f.sources,
      missing,
      note: f.note?.trim() || null,
      retrieval: a.knowledge_retrieval ? { method: a.knowledge_retrieval.method, engine: a.knowledge_retrieval.engine } : null,
      status: prev?.status ?? "active",
      disabled: prev?.disabled ?? null,
      created_at: prev?.created_at ?? at,
      updated_at: at,
    };
    this.feedback.put(row);
    const wrong = row.sources.filter((s) => s.verdict === "wrong").length;
    this.deps.audit.record(
      ctx,
      prev ? "source_feedback.updated" : "source_feedback.created",
      { type: "ticket", id: ticket.id, label: ticket.number },
      `Sources: ${row.sources.length - wrong} right, ${wrong} wrong, ${missing.length} missing added.`,
      matter.org_id,
    );
    return row;
  }

  /** Learned cases for the admin screen, newest first. */
  list(ctx: Ctx): SourceFeedback[] {
    requireRole(ctx, "admin");
    return this.feedback.list().sort((x, y) => y.updated_at.localeCompare(x.updated_at));
  }

  setStatus(ctx: Ctx, id: string, status: "active" | "disabled", input: unknown): SourceFeedback {
    const u = requireRole(ctx, "admin");
    const f = this.feedback.get(id);
    if (!f) throw new GldError("not_found", "No such learned case.");
    const reason = status === "disabled" ? parse(DisableSchema, input, "reason").reason : null;
    const row = this.feedback.put({ ...f, status, disabled: reason ? { by: u.name, at: this.deps.now().toISOString(), reason } : null, updated_at: this.deps.now().toISOString() });
    this.deps.audit.record(ctx, status === "disabled" ? "learned_case.disabled" : "learned_case.enabled", { type: "learned_case", id, label: f.case_summary.slice(0, 60) }, reason ?? "Switched back on.", null);
    return row;
  }

  /**
   * The active learned cases most similar to a question, for the research agent. Similarity is the
   * share of the question's informative words (weighted by rarity across cases) that a case shares.
   */
  similar(question: string, limit = SIMILAR_MAX): LearnedHint[] {
    return similarCases(question, this.feedback.list({ status: "active" }), limit);
  }
}

const relevantOf = (f: SourceFeedback) => [...f.sources.filter((s) => s.verdict === "right").map((s) => s.provision_id), ...f.missing];
const notRelevantOf = (f: SourceFeedback) => f.sources.filter((s) => s.verdict === "wrong").map((s) => s.provision_id);

export function similarCases(question: string, cases: SourceFeedback[], limit = SIMILAR_MAX): LearnedHint[] {
  const q = terms(question);
  if (!q.length || !cases.length) return [];
  const docs = cases.map((c) => ({ c, t: new Set(terms(c.case_summary)) }));
  const idf = (t: string) => Math.log((docs.length + 1) / (1 + docs.filter((d) => d.t.has(t)).length)) + 1;
  const total = q.reduce((s, t) => s + idf(t), 0);
  return docs
    .map((d) => ({ d, score: q.filter((t) => d.t.has(t)).reduce((s, t) => s + idf(t), 0) / total }))
    .filter((x) => x.score >= SIMILAR_MIN)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ d }) => ({ summary: d.c.case_summary, relevant: relevantOf(d.c), not_relevant: notRelevantOf(d.c) }));
}

/**
 * Active learned cases as test questions (npm run agent-eval -- --learned). The eval runs the agent
 * without the learned-case hints, so a case is not answered by being shown to itself.
 */
export function learnedEvalQuestions(dbFile: string, now: Date): EvalQuestion[] {
  const db = new GldDatabase(dbFile);
  try {
    const valid = new Set(loadSgKnowledge(now).provisions.filter((p) => p.status !== "expired").map((p) => p.id));
    return db
      .table<SourceFeedback>("source_feedback")
      .list()
      .filter((f) => f.status === "active")
      .map((f) => ({
        id: `learned-${f.id.slice(0, 8)}`,
        topic: "learned",
        q: f.case_summary,
        expect: relevantOf(f).filter((id) => valid.has(id)),
        also_ok: [],
        source: "learned" as const,
      }));
  } finally {
    db.db.close();
  }
}
