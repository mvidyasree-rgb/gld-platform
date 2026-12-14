// JSON API for the web UI: one small set of routes per module. Handlers call the
// modules' public functions only; validation errors surface with their field paths.

import { z } from "zod";
import { EscalationError, type Actor, type CreateTicketInput, type Ticket, type TicketStatus } from "../attorney_escalation/index.js";
import { VaultNotFoundError, type DeadlineQueryInput, type VaultQueryInput } from "../doc_vault/index.js";
import { DEFAULT_VENDOR_PLAYBOOK, docVaultContextSource, draftDocument, reviewContract, runWorkflow, type ContractReviewInput } from "../draft_review/index.js";
import { SAMPLE_CONTRACTS } from "./fixtures.js";
import { DEMO_CONTRACT, DEMO_INTAKE_DOCUMENTS, demoTemplateInputs, demoWorkflowInputs, demoVaultRecords } from "./demo_data.js";
import type { Workspace } from "./workspace.js";
import { extractIntake, followUps } from "./intake_extract.js";
import { ProposalError, type ProposalRequestStatus } from "./proposals.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: () => Promise<unknown>;
}

type Handler = (ws: Workspace, req: ApiRequest, params: Record<string, string>) => Promise<unknown>;
interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
}

const routes: Route[] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), "([^/]+)"))}$`);
  routes.push({ method, pattern, keys, handler });
}

const obj = async (req: ApiRequest) => {
  const body = await req.body();
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "Request body must be a JSON object.");
  return body as Record<string, unknown>;
};
const param = (q: URLSearchParams, key: string) => q.get(key)?.trim() || undefined;
const intParam = (q: URLSearchParams, key: string) => {
  const v = param(q, key);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new HttpError(400, `${key} must be a whole number.`);
  return n;
};

// ---------- overview ----------

route("GET", "/api/overview", async (ws) => {
  const [records, deadlines, tickets, attorneys] = await Promise.all([
    ws.vault.query(),
    ws.vault.upcomingDeadlines({ within_days: 30 }),
    ws.escalation.list(),
    ws.attorneys.list(),
  ]);
  return {
    today: ws.vault.today(),
    vault: { documents: records.filter((r) => r.kind === "document").length, advice: records.filter((r) => r.kind === "advice").length, deadlines_30_days: deadlines.length },
    research: { sources: ws.sources.all().length },
    escalation: { attorneys: attorneys.length, tickets: tickets.length, open_tickets: tickets.filter((t) => t.status !== "resolved" && t.status !== "cancelled").length },
    drafting: { templates: ws.templates.list().length, workflows: Object.keys(ws.workflows).length },
  };
});

/** Where the data came from and, when persistence is on, where it is saved. */
route("GET", "/api/workspace", async (ws) => {
  if (ws.persistence) await ws.persistence.flush();
  return { fixtures: ws.fixtures, persistence: ws.persistence ? { enabled: true, ...ws.persistence.status } : { enabled: false } };
});

// ---------- intake samples ----------

route("GET", "/api/intake/samples", async (ws) => {
  const { documents, advice } = demoVaultRecords(ws.vault.today());
  return { documents: DEMO_INTAKE_DOCUMENTS, vault_document: documents[0], vault_advice: advice[0] };
});

/**
 * Auto-fill for intake: suggests fields from an uploaded document's text or a dictated
 * question. Heuristic and local; the customer checks the fields before analysis.
 */
route("POST", "/api/intake/extract", async (_ws, req) => {
  const body = await obj(req);
  const text = typeof body.text === "string" ? body.text : "";
  if (!text.trim()) throw new HttpError(400, "text is required.");
  if (text.length > 200_000) throw new HttpError(413, "text is too long (200,000 characters at most).");
  return {
    suggestion: extractIntake({
      text,
      ...(typeof body.filename === "string" && body.filename ? { filename: body.filename } : {}),
      ...(typeof body.entity === "string" && body.entity ? { ourEntities: [body.entity] } : {}),
    }),
  };
});

/** Pynk AI's follow-up questions for the current intake and analysis, most important first. */
route("POST", "/api/intake/follow-ups", async (_ws, req) => {
  const body = await obj(req);
  const request = (body.request ?? {}) as Record<string, unknown>;
  const view = (body.view ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  if (!s(request.question)?.trim()) throw new HttpError(400, "request.question is required.");
  return {
    follow_ups: followUps({
      question: s(request.question)!,
      country: s(request.jurisdiction) ?? s(request.employee_country),
      document_type: s(request.document_type),
      deadline: s(request.deadline),
      entity: s(body.entity),
      has_document: body.has_document === true,
      document_text: s(body.document_text),
      legal_area: s(view.legal_area),
      missing_info_questions: Array.isArray(view.missing_info_questions) ? (view.missing_info_questions as string[]) : [],
      answered: Array.isArray(body.answered) ? (body.answered as string[]) : [],
    }),
  };
});

// ---------- doc_vault ----------

route("GET", "/api/vault/records", async (ws, { query: q }) => {
  const kind = param(q, "kind");
  if (kind && kind !== "document" && kind !== "advice") throw new HttpError(400, "kind must be document or advice.");
  const filter: VaultQueryInput = {
    ...(kind ? { kind: kind as "document" | "advice" } : {}),
    ...(param(q, "country") ? { country: param(q, "country")! } : {}),
    ...(param(q, "entity") ? { entity: param(q, "entity")! } : {}),
    ...(param(q, "counterparty") ? { counterparty: param(q, "counterparty")! } : {}),
  };
  const text = param(q, "q");
  if (!text) return { records: (await ws.vault.query(filter)).map((record) => ({ record, score: 0 })) };
  return { records: await ws.vault.search({ ...filter, any_text: text }) };
});
route("POST", "/api/vault/documents", async (ws, req) => ({ record: await ws.vault.addDocument((await obj(req)) as never) }));
route("POST", "/api/vault/advice", async (ws, req) => ({ record: await ws.vault.addAdvice((await obj(req)) as never) }));
route("DELETE", "/api/vault/records/:id", async (ws, _req, { id }) => {
  if (!(await ws.vault.remove(id!))) throw new VaultNotFoundError(id!);
  return { removed: id };
});
route("GET", "/api/vault/deadlines", async (ws, { query: q }) => {
  const filter: DeadlineQueryInput = {
    within_days: intParam(q, "within_days") ?? 30,
    include_overdue: param(q, "include_overdue") === "true",
    ...(param(q, "country") ? { country: param(q, "country")! } : {}),
    ...(param(q, "entity") ? { entity: param(q, "entity")! } : {}),
  };
  return { today: ws.vault.today(), deadlines: await ws.vault.upcomingDeadlines(filter) };
});

// ---------- draft_review ----------

route("GET", "/api/draft/examples", async (ws) => ({
  contract: { text: DEMO_CONTRACT, country: "Germany", contract_type: "vendor", counterparty: "CloudCo Ltd", title: "CloudCo SaaS agreement" },
  /** Sample contracts for review, from a risky one to one that is fine to sign. */
  contracts: SAMPLE_CONTRACTS,
  playbook: DEFAULT_VENDOR_PLAYBOOK,
  templates: ws.templates.list().map((t) => ({ id: t.id, name: t.name, doc_type: t.doc_type, countries: t.countries, description: t.description })),
  template_examples: demoTemplateInputs(ws.vault.today()),
  workflows: Object.values(ws.workflows).map((w) => ({ id: w.id, name: w.name, description: w.description, steps: w.steps.map((s) => s.title) })),
  workflow_examples: demoWorkflowInputs(),
}));
route("POST", "/api/draft/review", async (ws, req) => {
  const { use_vault_context, entity, ...input } = await obj(req);
  const review = input as Omit<ContractReviewInput, "playbook"> & { playbook?: ContractReviewInput["playbook"] };
  let context;
  if (use_vault_context === true && typeof review.country === "string") {
    context = await docVaultContextSource(ws.vault).getReviewContext({
      country: review.country,
      ...(typeof review.counterparty === "string" ? { counterparty: review.counterparty } : {}),
      ...(typeof entity === "string" && entity ? { entity } : {}),
      ...(typeof review.contract_type === "string" ? { contract_type: review.contract_type } : {}),
    });
  }
  return { review: reviewContract({ ...review, playbook: review.playbook ?? DEFAULT_VENDOR_PLAYBOOK, ...(context ? { context } : {}) }) };
});
route("POST", "/api/draft/documents", async (ws, req) => ({ draft: draftDocument((await obj(req)) as never, ws.templates) }));
route("POST", "/api/draft/workflows/:id/run", async (ws, req, { id }) => {
  const workflow = ws.workflows[id!];
  if (!workflow) throw new HttpError(404, `No workflow "${id}".`);
  const { input, use_vault_context } = await obj(req);
  return { run: await runWorkflow(workflow, input, { now: ws.now, ...(use_vault_context === true ? { contextSource: docVaultContextSource(ws.vault) } : {}) }) };
});

// ---------- research ----------

route("GET", "/api/research/sources", async (ws) => ({ sources: ws.sources.all() }));
route("POST", "/api/research/sources", async (ws, req) => ({ source: ws.sources.add((await obj(req)) as never) }));
route("POST", "/api/research/memo", async (ws, req) => ({ memo: await ws.research.memo((await obj(req)) as never) }));
route("POST", "/api/research/compare", async (ws, req) => ({ comparison: await ws.research.compare((await obj(req)) as never) }));

// ---------- attorney_escalation ----------

const ActorBody = z.object({ role: z.enum(["client", "attorney", "system"]), id: z.string().trim().min(1) });
const actorOf = (body: Record<string, unknown>): Actor => {
  const parsed = ActorBody.safeParse(body.actor);
  if (!parsed.success) throw new HttpError(400, "actor is required: { role: client | attorney | system, id }.");
  return parsed.data;
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

// Attorneys are only ever shown as recommendations for a specific matter (from intake,
// or for an open ticket), never as a browsable or searchable directory.

/** Names of the attorneys referenced by these tickets. */
async function attorneyNames(ws: Workspace, tickets: Ticket[]): Promise<Record<string, string>> {
  const ids = [...new Set(tickets.flatMap((t) => [t.attorney_id, ...t.messages.map((m) => (m.author.role === "attorney" ? m.author.id : null))]).filter((x): x is string => !!x))];
  const found = await Promise.all(ids.map(async (id) => [id, (await ws.attorneys.get(id))?.name ?? id] as const));
  return Object.fromEntries(found);
}

route("POST", "/api/escalation/quote", async (ws, req) => ({ quote: await ws.escalation.quote((await obj(req)) as never) }));
route("GET", "/api/escalation/tickets", async (ws, { query: q }) => {
  const status = param(q, "status");
  const clientId = param(q, "client_id");
  const attorneyId = param(q, "attorney_id");
  const tickets = await ws.escalation.list({
    ...(status ? { status: status as TicketStatus } : {}),
    ...(clientId ? { client_id: clientId } : {}),
    ...(attorneyId ? { attorney_id: attorneyId } : {}),
  });
  return { tickets, attorney_names: await attorneyNames(ws, tickets) };
});

/**
 * Demo sign-in personas for the client, counsel and admin views. It stands in for a
 * login: the page uses it to choose who it acts as. It is not an attorney directory:
 * clients never see it, and it can't be searched or filtered. There is no
 * authentication; the escalation module still enforces what each role may do.
 */
export const DEMO_CLIENT = { id: "client-1", name: "Priya Shah", entity: "Acme Ltd" };
route("GET", "/api/personas", async (ws) => {
  const clients = new Map<string, { id: string; name: string; entity: string | null }>([[DEMO_CLIENT.id, DEMO_CLIENT]]);
  for (const t of await ws.escalation.list()) if (!clients.has(t.client.id)) clients.set(t.client.id, t.client);
  const counsel = (await ws.attorneys.list()).map((a) => ({ id: a.id, name: a.name, countries: a.countries }));
  return { clients: [...clients.values()], counsel, admin: { id: "ops-console", name: "Legal operations" } };
});
/**
 * Accepts a quote and opens the matter. Optional extras from intake:
 * - attorney_id: one of the recommended attorneys, chosen by the client (else auto-assign)
 * - document: { title, text } attached at intake; filed in doc_vault and referenced on the ticket
 */
route("POST", "/api/escalation/tickets", async (ws, req) => {
  const { attorney_id, document, ...input } = await obj(req);
  const ticketInput = input as CreateTicketInput;
  const files = [...(ticketInput.files ?? [])];
  const chosen = typeof attorney_id === "string" && attorney_id ? attorney_id : null;
  // Check the client's choice before anything is created, so a bad choice leaves no ticket, used quote or filed document behind.
  if (chosen) {
    const quote = await ws.escalation.getQuote(String(ticketInput.quote_id ?? ""));
    if (!quote) throw new EscalationError("not_found", `Quote ${String(ticketInput.quote_id)} not found.`);
    const fits = await ws.escalation.matchAttorneys({ country: quote.country, legal_area: quote.legal_area, service_level: quote.service_level, limit: 50 });
    if (!fits.some((m) => m.attorney.id === chosen)) {
      throw new EscalationError("attorney_ineligible", `Attorney ${chosen} is not one of the recommended attorneys for this matter.`);
    }
  }
  let filed: string | null = null;
  if (document !== undefined) {
    const doc = document as { title?: unknown; text?: unknown; doc_type?: unknown };
    if (typeof doc.text !== "string" || !doc.text.trim()) throw new HttpError(400, "document.text is required.");
    const quote = await ws.escalation.getQuote(String(ticketInput.quote_id ?? ""));
    if (!quote) throw new EscalationError("not_found", `Quote ${String(ticketInput.quote_id)} not found.`);
    const client = ticketInput.client as { name?: string; entity?: string } | undefined;
    const title = typeof doc.title === "string" && doc.title.trim() ? doc.title.trim() : "Document submitted at intake";
    const record = await ws.vault.addDocument({
      title,
      entity: client?.entity || client?.name || "Unknown",
      country: quote.country,
      doc_type: typeof doc.doc_type === "string" ? (doc.doc_type as never) : "other",
      content: doc.text,
      summary: "Submitted with an escalated matter at intake.",
      tags: ["intake"],
    });
    filed = record.id;
    files.push({ name: `${title}.txt`, mime_type: "text/plain", size_bytes: Buffer.byteLength(doc.text, "utf8"), storage_ref: `vault://${record.id}` });
  }
  let created;
  try {
    created = await ws.escalation.createTicket({ ...ticketInput, files, ...(chosen ? { auto_assign: false } : {}) });
  } catch (error) {
    if (filed) await ws.vault.remove(filed); // don't leave an orphaned document behind
    throw error;
  }
  let { ticket, assignment } = created;
  if (chosen) {
    ticket = await ws.escalation.assign(ticket.id, chosen, { role: "system", id: "intake" });
    assignment = { assigned: true, reason: `Assigned to ${(await ws.attorneys.get(chosen))?.name ?? chosen}, chosen by the client from the recommendations.` };
  }
  return { ticket, assignment, vault_document_id: filed, attorney_names: await attorneyNames(ws, [ticket]) };
});
route("GET", "/api/escalation/tickets/:id", async (ws, _req, { id }) => {
  const ticket = await ws.escalation.getOrThrow(id!);
  return { ticket, sla: await ws.escalation.sla(id!), attorney_names: await attorneyNames(ws, [ticket]) };
});
route("POST", "/api/escalation/tickets/:id/:action", async (ws, req, { id, action }) => {
  const body = await obj(req);
  const actor = actorOf(body);
  const s = ws.escalation;
  let ticket;
  switch (action) {
    case "assign": ticket = await s.assign(id!, str(body.attorney_id), actor); break;
    case "start": ticket = await s.start(id!, actor); break;
    case "messages": ticket = await s.addMessage(id!, { author: actor, body: str(body.body), file_ids: (body.file_ids as string[] | undefined) ?? [] }); break;
    case "files": await s.attachFile(id!, body.file as never, actor); ticket = await s.getOrThrow(id!); break;
    case "request-info": ticket = await s.requestClientInfo(id!, actor, str(body.body)); break;
    case "resume": ticket = await s.resume(id!, actor, typeof body.note === "string" && body.note ? body.note : undefined); break;
    case "resolve": ticket = await s.resolve(id!, actor, body.opinion as never); break;
    case "cancel": ticket = await s.cancel(id!, actor, str(body.reason) || "Cancelled"); break;
    default: throw new HttpError(404, `Unknown ticket action "${action}".`);
  }
  return { ticket, sla: await s.sla(id!), matches: ticket.status === "open" ? await s.matchForTicket(id!) : [], attorney_names: await attorneyNames(ws, [ticket]) };
});
route("GET", "/api/escalation/tickets/:id/matches", async (ws, _req, { id }) => ({ matches: await ws.escalation.matchForTicket(id!) }));

// ---------- counsel proposals ----------
// After the analysis, the customer invites matched counsel to propose; counsel propose or
// decline on their desk; the customer accepts one proposal, which opens the matter.

route("GET", "/api/proposals", async (ws, { query: q }) => {
  const status = param(q, "status");
  const clientId = param(q, "client_id");
  const attorneyId = param(q, "attorney_id");
  const requests = await ws.proposals.list({
    ...(status ? { status: status as ProposalRequestStatus } : {}),
    ...(clientId ? { client_id: clientId } : {}),
    ...(attorneyId ? { attorney_id: attorneyId } : {}),
  });
  return { requests };
});
route("GET", "/api/proposals/:id", async (ws, _req, { id }) => {
  const request = await ws.proposals.get(id!);
  if (!request) throw new ProposalError("not_found", `Proposal request ${id} not found.`);
  return { request, ticket: request.ticket_id ? await ws.escalation.get(request.ticket_id) : null };
});
route("POST", "/api/proposals", async (ws, req) => ({ request: await ws.proposals.create((await obj(req)) as never) }));
route("POST", "/api/proposals/:id/:action", async (ws, req, { id, action }) => {
  const body = await obj(req);
  switch (action) {
    case "submit": return { request: await ws.proposals.submitProposal(id!, body as never) };
    case "decline": return { request: await ws.proposals.decline(id!, str(body.attorney_id), str(body.reason)) };
    case "withdraw": return { request: await ws.proposals.withdraw(id!, str(body.client_id)) };
    case "accept": {
      const result = await ws.proposals.accept(id!, str(body.attorney_id), str(body.client_id));
      return { ...result, attorney_names: await attorneyNames(ws, [result.ticket]) };
    }
    default: throw new HttpError(404, `Unknown proposal action "${action}".`);
  }
});

// ---------- Pynk Admin case tracker ----------

export const TRACKER_STAGES = [
  { key: "proposals_out", label: "Awaiting proposals" },
  { key: "proposals_in", label: "Proposals received" },
  { key: "engaged", label: "Engaged, not started" },
  { key: "in_progress", label: "In progress" },
  { key: "awaiting_client", label: "Waiting on customer" },
  { key: "resolved", label: "Resolved" },
  { key: "closed", label: "Cancelled or withdrawn" },
] as const;

/** Every case from proposal request to resolution, by stage, with what needs attention. */
route("GET", "/api/tracker", async (ws) => {
  const [requests, tickets, attorneys] = await Promise.all([ws.proposals.list(), ws.escalation.list(), ws.attorneys.list()]);
  const names = new Map(attorneys.map((a) => [a.id, a.name]));
  const nowMs = ws.now().getTime();
  const viaRequest = new Map(requests.filter((r) => r.ticket_id).map((r) => [r.ticket_id!, r.number]));
  const items: Array<Record<string, unknown> & { stage: string; flags: string[] }> = [];

  for (const r of requests) {
    if (r.status === "accepted") continue; // shown as its matter
    const proposed = r.invitations.filter((i) => i.status === "proposed").length;
    const waiting = r.invitations.filter((i) => i.status === "invited").length;
    const ageHours = (nowMs - Date.parse(r.created_at)) / 3_600_000;
    const flags: string[] = [];
    if (r.status === "inviting" && ageHours >= 24) flags.push("no proposal after 24h");
    if (r.invitations.length && r.invitations.every((i) => i.status === "declined")) flags.push("all invited counsel declined");
    if (proposed) flags.push(`${proposed} proposal${proposed === 1 ? "" : "s"} to review`);
    items.push({
      kind: "proposal", id: r.id, number: r.number, title: r.title, client: r.client, country: r.quote.country, legal_area: r.quote.legal_area,
      counsel: null, invited: r.invitations.map((i) => ({ name: i.attorney_name, status: i.status })), waiting_on: waiting,
      fee: { total_minor: r.quote.total_minor, currency: r.quote.currency }, updated_at: r.updated_at,
      stage: r.status === "withdrawn" ? "closed" : r.status === "proposals_received" ? "proposals_in" : "proposals_out", flags,
    });
  }
  for (const t of tickets) {
    const sla = await ws.escalation.sla(t.id);
    const flags: string[] = [];
    if (t.status === "open" && !t.attorney_id) flags.push("unassigned");
    if (sla.breached && t.status !== "resolved" && t.status !== "cancelled") flags.push("SLA breached");
    else if (!sla.paused && sla.minutes_remaining !== null && sla.minutes_remaining < 12 * 60 && t.status !== "resolved" && t.status !== "cancelled") flags.push("due within 12h");
    if (t.status === "resolved" && sla.met === false) flags.push("SLA missed");
    items.push({
      kind: "matter", id: t.id, number: t.number, title: t.title, client: t.client, country: t.country, legal_area: t.legal_area,
      counsel: t.attorney_id ? names.get(t.attorney_id) ?? t.attorney_id : null, via: viaRequest.get(t.id) ?? null,
      fee: { total_minor: t.quote.total_minor, currency: t.quote.currency }, updated_at: t.updated_at, due_at: sla.due_at, sla: { paused: sla.paused, met: sla.met, breached: sla.breached, minutes_remaining: sla.minutes_remaining },
      stage: t.status === "open" ? "engaged" : t.status === "cancelled" ? "closed" : t.status, flags,
    });
  }
  items.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const active = items.filter((i) => i.stage !== "resolved" && i.stage !== "closed");
  return {
    summary: {
      active: active.length,
      awaiting_proposals: items.filter((i) => i.stage === "proposals_out" || i.stage === "proposals_in").length,
      needs_attention: active.filter((i) => i.flags.some((f) => f !== "due within 12h" && !/proposals? to review/.test(f))).length,
      resolved: items.filter((i) => i.stage === "resolved").length,
    },
    stages: TRACKER_STAGES.map((st) => ({ ...st, items: items.filter((i) => i.stage === st.key) })),
  };
});

// ---------- dispatch ----------

/** Returns null when no API route matches the path. */
export async function handleApi(ws: Workspace, req: ApiRequest): Promise<{ status: number; body: unknown } | null> {
  let pathMatched = false;
  for (const r of routes) {
    const m = r.pattern.exec(req.path);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== req.method) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1]!)]));
    return { status: 200, body: await r.handler(ws, req, params) };
  }
  if (pathMatched) throw new HttpError(405, "Method not allowed.");
  return null;
}

/** Maps module errors to HTTP status codes. Returns null for unexpected errors. */
export function errorResponse(error: unknown): { status: number; body: unknown } | null {
  if (error instanceof HttpError) return { status: error.status, body: { error: error.message, details: error.details } };
  if (error instanceof VaultNotFoundError) return { status: 404, body: { error: error.message } };
  if (error instanceof ProposalError) {
    const status = error.code === "not_found" ? 404 : error.code === "forbidden" ? 403 : error.code === "invalid_proposal" ? 400 : 409;
    return { status, body: { error: error.message, code: error.code } };
  }
  if (error instanceof EscalationError) {
    const status = error.code === "not_found" ? 404 : error.code === "forbidden" ? 403 : 409;
    return { status, body: { error: error.message, code: error.code } };
  }
  if (error instanceof z.ZodError) {
    return { status: 400, body: { error: "Invalid request.", issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } };
  }
  // Each module's validation error carries issues with field paths.
  if (error instanceof Error && /ValidationError$/.test(error.name) && Array.isArray((error as { issues?: unknown }).issues)) {
    return { status: 400, body: { error: error.message, issues: (error as unknown as { issues: unknown[] }).issues } };
  }
  return null;
}
