import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { aiAnswer } from "../src/ai_answer/index.js";
import {
  autoAssign,
  canTransition,
  docVaultAdviceRecorder,
  EscalationError,
  EscalationService,
  EscalationValidationError,
  escalationFromAiAnswer,
  formatMoney,
  InMemoryAttorneyDirectory,
  matchAttorneys,
  parseFeeSchedule,
  shouldOfferEscalation,
  TRANSITIONS,
  type Actor,
  type AttorneyInput,
  type FeeScheduleInput,
  type PostResolutionHook,
} from "../src/attorney_escalation/index.js";
import { DocVault } from "../src/doc_vault/index.js";
import { triage } from "../src/triage/index.js";

// ---------- fixtures ----------

const sla = (tickets_completed: number, on_time_rate: number, avg_first_response_hours: number) => ({ tickets_completed, on_time_rate, avg_first_response_hours });
const avail = (open_tickets: number, max_open_tickets: number, status: "available" | "limited" | "unavailable" = "available") => ({ status, open_tickets, max_open_tickets });

const ATTORNEYS: AttorneyInput[] = [
  { id: "att-anna", name: "Anna Becker", countries: ["DE"], legal_areas: ["employment", "contracts"], languages: ["German", "English"], rating: 4.8, rating_count: 45, availability: avail(2, 10), sla_history: sla(60, 0.95, 4) },
  { id: "att-ben", name: "Ben Hoffmann", countries: ["Germany"], legal_areas: ["employment"], rating: 4.2, rating_count: 10, availability: avail(8, 10), sla_history: sla(20, 0.8, 12) },
  { id: "att-cleo", name: "Cleo Wagner", countries: ["Germany"], legal_areas: ["employment"], availability: avail(0, 5) },
  { id: "att-dan", name: "Dan Price", countries: ["UK"], legal_areas: ["employment", "litigation_regulatory"], rating: 4.5, rating_count: 20, availability: avail(1, 8), sla_history: sla(30, 0.9, 6) },
  { id: "att-eve", name: "Eve Klein", countries: ["Germany"], legal_areas: ["employment"], rating: 5, rating_count: 99, availability: avail(0, 5, "unavailable"), sla_history: sla(80, 1, 1) },
  { id: "att-finn", name: "Finn Weber", countries: ["Germany"], legal_areas: ["employment"], rating: 5, rating_count: 99, availability: avail(5, 5), sla_history: sla(80, 1, 1) },
  { id: "att-gil", name: "Gil Braun", countries: ["Germany"], legal_areas: ["employment"], active: false, availability: avail(0, 5) },
];

const FEES: FeeScheduleInput = {
  entries: [
    { matter_type: "question_review", country: "*", currency: "EUR", base_fee_minor: 25_000, sla_hours: 72, includes: "Written answer to one question.", rush: { surcharge_percent: 50, sla_hours: 24 } },
    { matter_type: "question_review", country: "Germany", currency: "EUR", base_fee_minor: 30_000, sla_hours: 48, includes: "Written answer to one question under German law.", rush: { surcharge_percent: 50, sla_hours: 24 } },
    { matter_type: "question_review", country: "Germany", legal_area: "litigation_regulatory", currency: "EUR", base_fee_minor: 45_000, sla_hours: 48, includes: "Assessment of a court or regulator matter." },
    { matter_type: "contract_review", country: "*", currency: "EUR", base_fee_minor: 60_000, sla_hours: 120, includes: "Review with redlines.", included_pages: 10, per_extra_page_minor: 2_500, rush: { surcharge_percent: 40, sla_hours: 48 } },
    { matter_type: "notice_response", country: "gb", currency: "GBP", base_fee_minor: 80_000, sla_hours: 72, includes: "Draft response to a notice." },
  ],
  tax_rates: { Germany: 19, UK: 20 },
};

const T0 = Date.parse("2026-12-14T09:00:00Z");
const HOUR = 3_600_000;
const ANNA: Actor = { role: "attorney", id: "att-anna" };
const BEN: Actor = { role: "attorney", id: "att-ben" };
const CLIENT: Actor = { role: "client", id: "client-1" };
const SYSTEM: Actor = { role: "system", id: "scheduler" };

let clock: number;
let directory: InMemoryAttorneyDirectory;
let vault: DocVault;
let ids: number;

function makeService(hooks: PostResolutionHook[] = []) {
  return new EscalationService({
    attorneys: directory,
    fees: parseFeeSchedule(FEES),
    postResolutionHooks: hooks,
    now: () => new Date(clock),
    generateId: () => `id-${++ids}`,
  });
}

beforeEach(() => {
  clock = T0;
  ids = 0;
  directory = new InMemoryAttorneyDirectory(ATTORNEYS);
  vault = new DocVault({ now: () => new Date(clock) });
});

const at = (hours: number) => {
  clock = T0 + hours * HOUR;
};

async function openTicket(service: EscalationService, extra: Record<string, unknown> = {}) {
  const quote = await service.quote({ matter_type: "question_review", country: "Germany", legal_area: "employment" });
  return service.createTicket({
    quote_id: quote.id,
    client: { id: "client-1", name: "Priya Shah", entity: "Acme GmbH" },
    title: "Notice period for a long-serving employee",
    question: "What notice must we give an employee with twelve years' service in Germany?",
    ...extra,
  });
}

async function expectError(fn: () => Promise<unknown>, code: string, message?: RegExp) {
  const error = await fn().then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(EscalationError);
  expect((error as EscalationError).code).toBe(code);
  if (message) expect((error as Error).message).toMatch(message);
}

async function validationIssues(fn: () => unknown) {
  const error = await Promise.resolve().then(fn).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(EscalationValidationError);
  return (error as EscalationValidationError).issues;
}

// ---------------------------------------------------------------------------

describe("attorney matching", () => {
  it("filters by country and legal area and ranks by availability, rating and SLA history", async () => {
    const matches = matchAttorneys(await directory.list(), { country: "de", legal_area: "employment", limit: 10 });
    expect(matches.map((m) => [m.attorney.id, m.score])).toEqual([
      ["att-anna", 87.7],
      ["att-cleo", 73.8],
      ["att-ben", expect.any(Number)],
    ]);
    // Eve (unavailable), Finn (at capacity), Gil (inactive) and Dan (UK only) are excluded.
    expect(matches[0]!.breakdown).toEqual({ availability: 32, rating: 27.5, sla: 28.2 });
    expect(matches[0]!.reasons).toEqual([
      "Covers employment in Germany",
      "2 of 10 ticket slots in use",
      "Rated 4.8 from 45 reviews",
      "95% on time over 60 tickets; first response 4h on average",
    ]);
    expect(matches[1]!.reasons).toContain("No ratings yet");
    expect(matches[1]!.reasons).toContain("Limited SLA history");
    expect(matches[2]!.score).toBeLessThan(60);
  });

  it("returns the top matches, honouring limit, language and exclusions", async () => {
    const all = await directory.list();
    expect(matchAttorneys(all, { country: "Germany", legal_area: "employment" })).toHaveLength(3);
    expect(matchAttorneys(all, { country: "Germany", legal_area: "employment", limit: 1 }).map((m) => m.attorney.id)).toEqual(["att-anna"]);
    expect(matchAttorneys(all, { country: "Germany", legal_area: "employment", language: "german" }).map((m) => m.attorney.id)).toEqual(["att-anna"]);
    expect(matchAttorneys(all, { country: "Germany", legal_area: "employment", exclude_attorney_ids: ["att-anna"] }).map((m) => m.attorney.id)).toEqual(["att-cleo", "att-ben"]);
    expect(matchAttorneys(all, { country: "Germany", legal_area: "contracts" }).map((m) => m.attorney.id)).toEqual(["att-anna"]);
    expect(matchAttorneys(all, { country: "France", legal_area: "employment" })).toEqual([]);
  });

  it("weights rush work toward capacity and SLA record", async () => {
    const [anna] = matchAttorneys(await directory.list(), { country: "Germany", legal_area: "employment", service_level: "rush" });
    expect(anna!.breakdown.availability).toBe(36);
    expect(anna!.breakdown.sla).toBe(32.9);
  });

  it("halves the availability score for limited availability", async () => {
    const limited = new InMemoryAttorneyDirectory([{ ...ATTORNEYS[2]!, availability: avail(0, 5, "limited") }]);
    const [cleo] = matchAttorneys(await limited.list(), { country: "Germany", legal_area: "employment" });
    expect(cleo!.breakdown.availability).toBe(20);
    expect(cleo!.reasons).toContain("0 of 5 ticket slots in use (limited availability)");
  });

  it("auto-assigns the best match above the minimum score", async () => {
    const all = await directory.list();
    expect(autoAssign(all, { country: "UK", legal_area: "employment" })).toMatchObject({ match: { attorney: { id: "att-dan" } }, reason: expect.stringMatching(/^Assigned to Dan Price \(score [\d.]+\)\.$/) });
    expect(autoAssign(all, { country: "Germany", legal_area: "employment" }, 95)).toEqual({
      match: null,
      reason: "Best match Anna Becker scored 87.7, below the auto-assign minimum of 95; assign manually.",
    });
    expect(autoAssign(all, { country: "Spain", legal_area: "privacy" })).toEqual({ match: null, reason: "No eligible attorney is available for this country and legal area." });
  });
});

describe("fixed-fee quotes", () => {
  it("quotes the country price with tax and SLA before any ticket exists", async () => {
    const quote = await makeService().quote({ matter_type: "question_review", country: "DE", legal_area: "employment" });
    expect(quote).toMatchObject({
      country: "Germany",
      currency: "EUR",
      line_items: [{ label: "question review (fixed fee)", amount_minor: 30_000 }],
      subtotal_minor: 30_000,
      tax_rate_percent: 19,
      tax_minor: 5_700,
      total_minor: 35_700,
      sla_hours: 48,
      includes: "Written answer to one question under German law.",
      created_at: "2026-12-14T09:00:00.000Z",
      valid_until: "2026-12-21T09:00:00.000Z",
    });
    expect(formatMoney(quote.total_minor, quote.currency)).toBe("€357.00");
    expect(await makeService().list()).toEqual([]);
  });

  it("prefers a legal-area price, then the country price, then the default", async () => {
    const s = makeService();
    expect((await s.quote({ matter_type: "question_review", country: "Germany", legal_area: "litigation_regulatory" })).subtotal_minor).toBe(45_000);
    const france = await s.quote({ matter_type: "question_review", country: "France", legal_area: "employment" });
    expect([france.subtotal_minor, france.tax_minor, france.sla_hours]).toEqual([25_000, 0, 72]);
  });

  it("adds extra pages and a rush surcharge, and uses the rush SLA", async () => {
    const quote = await makeService().quote({ matter_type: "contract_review", country: "Germany", legal_area: "contracts", page_count: 14, service_level: "rush" });
    expect(quote.line_items).toEqual([
      { label: "contract review (fixed fee)", amount_minor: 60_000 },
      { label: "4 pages over the 10 included", amount_minor: 10_000 },
      { label: "Rush service (+40%)", amount_minor: 28_000 },
    ]);
    expect([quote.subtotal_minor, quote.tax_minor, quote.total_minor, quote.sla_hours]).toEqual([98_000, 18_620, 116_620, 48]);
    const short = await makeService().quote({ matter_type: "contract_review", country: "Germany", legal_area: "contracts", page_count: 8 });
    expect(short.line_items).toHaveLength(1);
  });

  it("resolves country aliases in fees and tax rates", async () => {
    const quote = await makeService().quote({ matter_type: "notice_response", country: "United Kingdom", legal_area: "litigation_regulatory" });
    expect([quote.currency, quote.subtotal_minor, quote.tax_minor, quote.total_minor]).toEqual(["GBP", 80_000, 16_000, 96_000]);
  });

  it("refuses matters with no fixed fee", async () => {
    await expectError(() => makeService().quote({ matter_type: "notice_response", country: "Germany", legal_area: "employment" }), "no_fee", /needs a custom quote/);
    await expectError(() => makeService().quote({ matter_type: "notice_response", country: "UK", legal_area: "employment", service_level: "rush" }), "no_fee", /Rush service isn't offered/);
  });
});

describe("ticket lifecycle", () => {
  it("runs a ticket from quote to resolved opinion, with thread, files, SLA pause and doc_vault record", async () => {
    const service = makeService([docVaultAdviceRecorder(vault)]);
    const request = { question: "What notice must we give an employee with twelve years' service in Germany?", employee_country: "Germany" };
    const draft = escalationFromAiAnswer(request, { status: "answered", answer: "Generally five months to the end of a calendar month.", risk_level: "medium", high_risk_flag: false, missing_info_questions: [], recommended_action: "open_matter" }, triage(request), [
      { kind: "research", label: "Notice periods", citation: "§ 622 BGB", date: "2026-10-01" },
    ]);

    const { ticket, assignment } = await openTicket(service, {
      ai_context: draft.ai_context,
      sources: draft.sources,
      files: [{ name: "contract.pdf", mime_type: "application/pdf", size_bytes: 120_000, storage_ref: "s3://bucket/contract.pdf" }],
      auto_assign: true,
    });
    expect(assignment).toEqual({ assigned: true, reason: "Assigned to Anna Becker (score 87.7)." });
    expect(ticket).toMatchObject({
      number: "GLD-000001",
      status: "open",
      attorney_id: "att-anna",
      country: "Germany",
      legal_area: "employment",
      ai_context: { status: "answered", risk_level: "medium", recommended_action: "open_matter" },
      sources: [{ kind: "research", citation: "§ 622 BGB" }],
      files: [{ id: expect.any(String), name: "contract.pdf", uploaded_by: CLIENT }],
      sla: { target_hours: 48, due_at: "2026-12-16T09:00:00.000Z", first_response_at: null, met: null },
    });
    expect((await directory.get("att-anna"))!.availability.open_tickets).toBe(3);

    at(1);
    expect((await service.start(ticket.id, ANNA)).status).toBe("in_progress");

    at(2);
    const waiting = await service.requestClientInfo(ticket.id, ANNA, "Please send the signed employment contract and the start date.");
    expect(waiting.status).toBe("awaiting_client");
    expect(waiting.sla.paused_since).toBe("2026-12-14T11:00:00.000Z");
    at(5);
    expect(await service.sla(ticket.id)).toMatchObject({ paused: true, minutes_remaining: 46 * 60, breached: false });

    at(12);
    const file = await service.attachFile(ticket.id, { name: "signed.pdf", mime_type: "application/pdf", size_bytes: 80_000, storage_ref: "s3://bucket/signed.pdf" }, CLIENT);
    const replied = await service.addMessage(ticket.id, { author: CLIENT, body: "Signed contract attached; start date 3 March 2014.", file_ids: [file.id] });
    expect(replied.status).toBe("in_progress");
    expect(replied.sla).toMatchObject({ paused_since: null, paused_minutes_total: 600, due_at: "2026-12-16T19:00:00.000Z", first_response_at: "2026-12-14T10:00:00.000Z" });

    at(20);
    const resolved = await service.resolve(ticket.id, ANNA, {
      summary: "Employer notice is five months to the end of a calendar month.",
      advice: "With twelve years' service, § 622(2) BGB requires five months' notice to the end of a calendar month; check the contract for longer terms.",
      caveats: ["Collective agreements may override."],
    });
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolved_at).toBe("2026-12-15T05:00:00.000Z");
    expect(resolved.sla.met).toBe(true);
    expect(resolved.opinion).toMatchObject({ attorney_id: "att-anna", attorney_name: "Anna Becker", issued_at: "2026-12-15T05:00:00.000Z", follow_up_recommended: false });
    expect(resolved.history.map((h) => [h.from, h.to, h.by.role])).toEqual([
      [null, "open", "client"],
      ["open", "in_progress", "attorney"],
      ["in_progress", "awaiting_client", "attorney"],
      ["awaiting_client", "in_progress", "client"],
      ["in_progress", "resolved", "attorney"],
    ]);
    expect(resolved.messages.map((m) => [m.author.role, m.file_ids.length])).toEqual([["attorney", 0], ["client", 1]]);
    expect((await directory.get("att-anna"))!.availability.open_tickets).toBe(2);

    // Post-resolution: the opinion is recorded in doc_vault.
    expect(resolved.post_resolution).toEqual([{ hook: "doc_vault", ok: true, record_id: expect.any(String), error: null }]);
    const [advice] = await vault.advice({ country: "Germany" });
    expect(advice).toMatchObject({
      id: resolved.post_resolution[0]!.record_id,
      title: "GLD-000001: Notice period for a long-serving employee",
      entity: "Acme GmbH",
      source_type: "external_counsel",
      advised_by: "Anna Becker",
      summary: "Employer notice is five months to the end of a calendar month.",
      tags: ["attorney_opinion", "GLD-000001"],
    });
    expect(advice!.advice).toContain("Caveats:\n- Collective agreements may override.");
    expect((await service.get(ticket.id))!.post_resolution).toHaveLength(1);

    // Final: nothing more can happen.
    await expectError(() => service.addMessage(ticket.id, { author: CLIENT, body: "Thanks!" }), "invalid_transition", /is resolved/);
    await expectError(() => service.cancel(ticket.id, CLIENT, "late"), "invalid_transition");
  });

  it("defines the allowed transitions", () => {
    expect(TRANSITIONS).toEqual({
      open: ["in_progress", "cancelled"],
      in_progress: ["awaiting_client", "resolved"],
      awaiting_client: ["in_progress"],
      resolved: [],
      cancelled: [],
    });
    expect(canTransition("awaiting_client", "resolved")).toBe(false);
  });

  it("rejects invalid transitions", async () => {
    const service = makeService();
    const { ticket } = await openTicket(service);
    await expectError(() => service.start(ticket.id, ANNA), "not_assigned");
    await service.assign(ticket.id, "att-anna", SYSTEM);
    await expectError(() => service.resolve(ticket.id, ANNA, { summary: "s", advice: "Twenty characters or more of advice." }), "invalid_transition", /cannot move from open to resolved/);
    await expectError(() => service.requestClientInfo(ticket.id, ANNA, "Please send details."), "invalid_transition", /open to awaiting_client/);
    await expectError(() => service.resume(ticket.id, ANNA), "invalid_transition", /not awaiting_client/);
    await service.start(ticket.id, ANNA);
    await expectError(() => service.start(ticket.id, ANNA), "invalid_transition", /in_progress to in_progress/);
    await expectError(() => service.cancel(ticket.id, CLIENT, "changed my mind"), "invalid_transition", /in_progress to cancelled/);
  });

  it("enforces who may act on a ticket", async () => {
    const service = makeService();
    const { ticket } = await openTicket(service, { auto_assign: true });
    await expectError(() => service.start(ticket.id, BEN), "forbidden", /not assigned/);
    await expectError(() => service.start(ticket.id, CLIENT), "forbidden");
    await expectError(() => service.assign(ticket.id, "att-ben", CLIENT), "forbidden");
    await expectError(() => service.addMessage(ticket.id, { author: { role: "client", id: "someone-else" }, body: "Hello" }), "forbidden", /not a participant/);
    await service.start(ticket.id, ANNA);
    await expectError(() => service.resolve(ticket.id, CLIENT, { summary: "s", advice: "Twenty characters or more of advice." }), "forbidden");
    await expectError(() => service.addMessage(ticket.id, { author: ANNA, body: "See file", file_ids: ["nope"] }), "not_found", /file nope is not attached/);
  });

  it("lets the client cancel an open ticket and frees the attorney's slot", async () => {
    const service = makeService();
    const { ticket } = await openTicket(service, { auto_assign: true });
    const cancelled = await service.cancel(ticket.id, CLIENT, "Resolved internally");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.history.at(-1)).toMatchObject({ from: "open", to: "cancelled", note: "Resolved internally" });
    expect((await directory.get("att-anna"))!.availability.open_tickets).toBe(2);
    expect(await service.list({ status: "cancelled", client_id: "client-1" })).toHaveLength(1);
  });

  it("reassigns to another eligible attorney, returning the ticket to open", async () => {
    const service = makeService();
    const { ticket } = await openTicket(service, { auto_assign: true });
    await service.start(ticket.id, ANNA);
    expect((await service.matchForTicket(ticket.id)).map((m) => m.attorney.id)).toEqual(["att-cleo", "att-ben"]);
    await expectError(() => service.assign(ticket.id, "att-dan", SYSTEM), "attorney_ineligible", /not licensed for Germany/);
    await expectError(() => service.assign(ticket.id, "att-finn", SYSTEM), "attorney_ineligible", /at capacity/);
    const moved = await service.assign(ticket.id, "att-cleo", SYSTEM);
    expect([moved.status, moved.attorney_id, moved.history.at(-1)!.note]).toEqual(["open", "att-cleo", "Reassigned to Cleo Wagner"]);
    expect((await directory.get("att-anna"))!.availability.open_tickets).toBe(2);
    expect((await directory.get("att-cleo"))!.availability.open_tickets).toBe(1);
    expect(await service.list({ attorney_id: "att-cleo" })).toHaveLength(1);
  });

  it("reports SLA breaches and records a late resolution as missed", async () => {
    const service = makeService();
    const { ticket } = await openTicket(service, { auto_assign: true });
    await service.start(ticket.id, ANNA);
    at(50);
    expect(await service.sla(ticket.id)).toMatchObject({ breached: true, minutes_remaining: -120, met: null });
    const done = await service.resolve(ticket.id, ANNA, { summary: "Late answer.", advice: "Five months' notice to the end of a calendar month." });
    expect(done.sla.met).toBe(false);
    expect(await service.sla(ticket.id)).toMatchObject({ breached: true, met: false });
  });

  it("guards quotes: unknown, already used, expired", async () => {
    const service = makeService();
    await expectError(() => service.createTicket({ quote_id: "missing", client: { id: "c", name: "C" }, title: "T", question: "A question of some length" }), "not_found");
    const { ticket } = await openTicket(service);
    await expectError(() => service.createTicket({ quote_id: ticket.quote.id, client: { id: "c", name: "C" }, title: "T", question: "A question of some length" }), "quote_used");
    const quote = await service.quote({ matter_type: "question_review", country: "Germany", legal_area: "employment" });
    at(24 * 7 + 1);
    await expectError(() => service.createTicket({ quote_id: quote.id, client: { id: "c", name: "C" }, title: "T", question: "A question of some length" }), "quote_expired", /request a new quote/);
  });

  it("reports auto-assign failures without blocking ticket creation", async () => {
    const service = makeService();
    const quote = await service.quote({ matter_type: "question_review", country: "France", legal_area: "privacy" });
    const { ticket, assignment } = await service.createTicket({ quote_id: quote.id, client: { id: "c", name: "C" }, title: "T", question: "A question of some length", auto_assign: true });
    expect(ticket.attorney_id).toBeNull();
    expect(assignment).toEqual({ assigned: false, reason: "No eligible attorney is available for this country and legal area." });
  });

  it("keeps the resolution when a post-resolution hook fails", async () => {
    const failing: PostResolutionHook = { name: "crm", onResolved: async () => { throw new Error("CRM offline"); } };
    const service = makeService([failing, docVaultAdviceRecorder(vault)]);
    const { ticket } = await openTicket(service, { auto_assign: true });
    await service.start(ticket.id, ANNA);
    const resolved = await service.resolve(ticket.id, ANNA, { summary: "Answer.", advice: "Five months' notice to the end of a calendar month.", follow_up_recommended: true });
    expect(resolved.status).toBe("resolved");
    expect(resolved.post_resolution).toEqual([
      { hook: "crm", ok: false, record_id: null, error: "CRM offline" },
      { hook: "doc_vault", ok: true, record_id: expect.any(String), error: null },
    ]);
    expect((await vault.advice())[0]!.tags).toContain("follow_up");
  });
});

describe("ai_answer hooks", () => {
  it("offers escalation for a high-risk answer and prefills the ticket", async () => {
    const request = {
      question: "We received a court notice from a former employee's lawyer about unfair dismissal.",
      employee_country: "United Kingdom",
      document_type: "court_notice" as const,
    };
    const tri = triage(request);
    const answer = await aiAnswer(request, tri);
    expect(shouldOfferEscalation(answer)).toBe(true);
    const draft = escalationFromAiAnswer(request, answer, tri);
    expect(draft).toMatchObject({
      country: "United Kingdom",
      legal_area: tri.category,
      ai_context: { status: "escalated", high_risk_flag: true, recommended_action: "open_matter" },
    });
    expect(draft.title).toBe(request.question);
  });

  it("does not offer escalation for a self-serve answer that closes the matter", () => {
    expect(shouldOfferEscalation({ status: "answered", answer: "x", risk_level: "low", high_risk_flag: false, missing_info_questions: [], recommended_action: "close_matter", next_actions: ["close_matter", "ask_follow_up", "open_matter"] })).toBe(false);
  });
});

describe("validation errors", () => {
  it("rejects invalid attorneys", async () => {
    const issues = await validationIssues(() =>
      new InMemoryAttorneyDirectory([{ id: "x", name: "X", countries: [], legal_areas: ["tax" as never], rating: 6, availability: avail(0, 0) }]),
    );
    expect(issues.map((i) => i.path).sort()).toEqual(["availability.max_open_tickets", "countries", "legal_areas.0", "rating"]);
    expect(await validationIssues(() => new InMemoryAttorneyDirectory([{ ...ATTORNEYS[0]!, rating_count: 0 }]))).toEqual([
      { path: "rating_count", message: "rating_count must be positive when rating is set" },
    ]);
    expect(await validationIssues(() => new InMemoryAttorneyDirectory([ATTORNEYS[0]!, ATTORNEYS[0]!]))).toEqual([{ path: "id", message: 'duplicate attorney id "att-anna"' }]);
  });

  it("rejects invalid fee schedules", async () => {
    const issues = await validationIssues(() =>
      parseFeeSchedule({
        entries: [
          { matter_type: "drafting", country: "*", currency: "eur", base_fee_minor: 10.5, sla_hours: 24, includes: "x" },
          { matter_type: "drafting", country: "Germany", currency: "EUR", base_fee_minor: 100, sla_hours: 24, includes: "x", rush: { surcharge_percent: 10, sla_hours: 24 } },
          { matter_type: "drafting", country: "France", currency: "EUR", base_fee_minor: 100, sla_hours: 24, includes: "x", included_pages: 5 },
        ],
      }),
    );
    expect(issues.map((i) => i.path).sort()).toEqual(["entries.0.base_fee_minor", "entries.0.currency", "entries.1.rush.sla_hours", "entries.2.per_extra_page_minor"]);
    expect(issues.find((i) => i.path === "entries.0.currency")!.message).toBe("must be a 3-letter ISO currency code");
  });

  it("rejects invalid match, quote and ticket input", async () => {
    const service = makeService();
    expect((await validationIssues(() => service.matchAttorneys({ country: "", legal_area: "tax" as never, limit: 0 }))).map((i) => i.path).sort()).toEqual(["country", "legal_area", "limit"]);
    expect((await validationIssues(() => service.quote({ matter_type: "advice" as never, country: "Germany", legal_area: "employment", page_count: -1 }))).map((i) => i.path).sort()).toEqual(["matter_type", "page_count"]);
    const issues = await validationIssues(() =>
      service.createTicket({
        quote_id: "q",
        client: { id: "c" } as never,
        title: "",
        question: "short",
        files: [{ name: "big.zip", mime_type: "application/zip", size_bytes: 500 * 1024 * 1024, storage_ref: "s3://x" }],
        ai_context: { status: "maybe" } as never,
        priority: "high",
      } as never),
    );
    expect(issues.map((i) => i.path).sort()).toEqual(["", "ai_context.answer", "ai_context.high_risk_flag", "ai_context.risk_level", "ai_context.status", "client.name", "files.0.size_bytes", "question", "title"]);
    expect(issues.find((i) => i.path === "files.0.size_bytes")!.message).toBe("files are limited to 100 MB");
  });

  it("rejects invalid messages and opinions", async () => {
    const service = makeService();
    const { ticket } = await openTicket(service, { auto_assign: true });
    await service.start(ticket.id, ANNA);
    expect(await validationIssues(() => service.addMessage(ticket.id, { author: ANNA, body: "   " }))).toEqual([{ path: "body", message: "message must not be empty" }]);
    expect((await validationIssues(() => service.addMessage(ticket.id, { author: { role: "judge", id: "x" } as never, body: "Hi" })))[0]!.path).toBe("author.role");
    expect(await validationIssues(() => service.resolve(ticket.id, ANNA, { summary: "Done", advice: "Too short." }))).toEqual([
      { path: "advice", message: "advice must be at least 20 characters" },
    ]);
    expect((await service.get(ticket.id))!.status).toBe("in_progress");
  });
});

describe("module boundaries", () => {
  it("existing modules don't depend on attorney_escalation, which imports doc_vault only as types", () => {
    for (const file of ["src/triage/triage.ts", "src/ai_answer/ai_answer.ts", "src/schemas.ts", "src/doc_vault/vault.ts", "src/draft_review/review.ts", "src/research/service.ts", "src/web/server.ts"]) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).not.toMatch(/attorney_escalation/);
    }
    for (const file of ["errors.ts", "hooks.ts", "lifecycle.ts", "matching.ts", "quoting.ts", "schemas.ts", "service.ts", "sla.ts", "store.ts"]) {
      const src = readFileSync(new URL(`../src/attorney_escalation/${file}`, import.meta.url), "utf8");
      expect(src).not.toMatch(/^import \{[^}]+\} from "\.\.\/(triage|ai_answer|doc_vault|draft_review|research)/m);
    }
    expect(readFileSync(new URL("../src/attorney_escalation/hooks.ts", import.meta.url), "utf8")).toMatch(/^import type \{[^}]+\} from "\.\.\/doc_vault\/index\.js";$/m);
  });
});
