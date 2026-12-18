// The 50-question test set for Singapore source finding, and lawyer feedback that becomes learned
// cases the research agent is shown. The model is scripted (no Ollama or Bedrock needed).
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEvalQuestions, runEval, scorePicks } from "../src/gld/agents/eval.js";
import { keywordRetriever, sgResearchAgent, stem } from "../src/gld/agents/sg_research.js";
import type { ChatMessage, ChatReply } from "../src/gld/ollama.js";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { similarCases, stripIdentifiers, type SourceFeedback } from "../src/gld/services/learned_cases.js";
import { createTestCustomer } from "./helpers/accounts.js";

const NOW = new Date("2026-12-18T09:00:00Z");
const PW = "a long test password for learned cases";

describe("the Singapore source-finding test set", () => {
  const qs = loadEvalQuestions(NOW);

  it("has 50 questions whose provisions all exist in the knowledge base", () => {
    expect(qs).toHaveLength(50);
    expect(new Set(qs.map((q) => q.id)).size).toBe(50);
    expect(qs.filter((q) => !q.expect.length).length).toBeGreaterThanOrEqual(2); // questions the knowledge base does not cover
    expect(new Set(qs.map((q) => q.topic))).toEqual(new Set(["termination", "pay and hours", "leave", "CPF and payroll", "personal data", "work passes", "not covered"]));
  });

  it("scores hits, full recall and off-topic picks", () => {
    const q = { expect: ["a", "b"], also_ok: ["c"] };
    expect(scorePicks(q, ["a"])).toEqual({ hit: true, full: false, off_topic: [] });
    expect(scorePicks(q, ["b", "a", "c"])).toEqual({ hit: true, full: true, off_topic: [] });
    expect(scorePicks(q, ["c", "x"])).toEqual({ hit: false, full: false, off_topic: ["x"] });
    expect(scorePicks({ expect: [], also_ok: [] }, [])).toMatchObject({ hit: true });
    expect(scorePicks({ expect: [], also_ok: [] }, ["x"])).toMatchObject({ hit: false, off_topic: ["x"] });
  });

  it("runs end to end with the keyword search (baseline)", async () => {
    const { summary, results } = await runEval(keywordRetriever, qs, NOW);
    expect(summary.questions).toBe(50);
    expect(results.every((r) => r.method === "keyword")).toBe(true);
    // A baseline, not a target: the keyword search finds something useful for most questions.
    expect(summary.hits).toBeGreaterThan(25);
  });
});

describe("learned cases", () => {
  it("strips contact details and ID numbers from case summaries", () => {
    expect(stripIdentifiers("Email tan@acme.sg or call +65 9123 4567 about S1234567D, see https://x.example/a")).toBe("Email [email] or call [number] about [ID number], see [link]");
    expect(stripIdentifiers("Salary $5,600 in 2026, 3 years of service")).toBe("Salary $5,600 in 2026, 3 years of service");
  });

  const fb = (id: string, summary: string, right: string[], wrong: string[], missing: string[] = []): SourceFeedback => ({
    id, ticket_id: `t-${id}`, matter_id: "m", org_id: "o", attorney_id: "a", attorney_name: "A", case_summary: summary,
    sources: [...right.map((p) => ({ provision_id: p, verdict: "right" as const })), ...wrong.map((p) => ({ provision_id: p, verdict: "wrong" as const }))],
    missing, note: null, retrieval: null, status: "active", disabled: null, created_at: "", updated_at: "",
  });

  it("finds similar cases by shared informative words, and ignores unrelated ones", () => {
    const cases = [
      fb("1", "Employer wants to end the employment of a staff member; how much notice is needed", ["notice-statutory-minimum"], ["probation-notice"]),
      fb("2", "Customer personal data was leaked after a cyber attack", ["data-breach-notification"], []),
    ];
    const hits = similarCases("How much notice must we give to end a staff member's employment?", cases);
    expect(hits).toEqual([{ summary: cases[0]!.case_summary, relevant: ["notice-statutory-minimum"], not_relevant: ["probation-notice"] }]);
    expect(similarCases("How do I register a trademark?", cases)).toEqual([]);
  });

  it("folds word forms, so a question matches a case written differently", () => {
    expect(["dismissed", "dismissing", "dismiss", "policies", "workers", "business", "need"].map(stem)).toEqual(["dismiss", "dismiss", "dismiss", "policy", "worker", "business", "need"]);
    // Seen on UAT: "dismiss" in the question did not match "dismissed" in the lawyer's summary.
    const c = fb("3", "Employer asks whether an employee who keeps missing work can be dismissed without notice", ["termination-without-notice-breach"], [], ["misconduct-due-inquiry"]);
    expect(similarCases("An employee keeps missing work. Can we dismiss them without notice?", [c])).toHaveLength(1);
  });

  it("the agent is shown similar cases and may choose their provisions without searching", async () => {
    const seen: ChatMessage[][] = [];
    const reply = (r: Partial<ChatReply>): ChatReply => ({ content: "", tool_calls: [], prompt_tokens: 1, output_tokens: 1, ...r });
    const retriever = sgResearchAgent({
      engine: "test",
      chat: async (m) => {
        seen.push(m);
        return reply({ tool_calls: [{ function: { name: "finish", arguments: { ids: ["notice-statutory-minimum"] } } }] });
      },
      learned: () => [{ summary: "Ending employment: notice needed", relevant: ["notice-statutory-minimum", "not-a-provision"], not_relevant: ["probation-notice"] }],
    });
    const r = await retriever("How much notice do we give?", NOW);
    expect(seen[0]![1]!.content).toMatch(/Similar questions reviewed by lawyers .*\n- "Ending employment: notice needed": relevant notice-statutory-minimum; not relevant probation-notice/);
    expect(seen[0]![1]!.content).not.toMatch(/not-a-provision/); // unknown ids are dropped
    expect(r.method).toBe("agent");
    expect(r.matches.map((m) => m.provision.id)).toEqual(["notice-statutory-minimum"]);
  });
});

describe("lawyer feedback on a Singapore ticket's sources", () => {
  let p: Platform;
  let server: Server;
  let base = "";
  let ticketId = "";
  class Client {
    cookie = "";
    async call(method: string, path: string, body?: unknown) {
      const res = await fetch(`${base}/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) }, ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}) });
      const set = res.headers.get("set-cookie");
      if (set) this.cookie = set.split(";")[0]!;
      return { status: res.status, body: (await res.json().catch(() => null)) as any };
    }
    get = (path: string) => this.call("GET", path);
    post = (path: string, b?: unknown) => this.call("POST", path, b);
  }
  const as = async (email: string, password = DEMO_PASSWORD) => {
    const c = new Client();
    expect((await c.post("/auth/login", { email, password })).status, email).toBe(200);
    return c;
  };
  let customer: Client, lawyer: Client, otherLawyer: Client, admin: Client;

  beforeAll(async () => {
    p = createPlatform({ now: () => NOW, claude: null, research: null });
    await seedDemo(p);
    createTestCustomer(p, { organisation: "Feedback Test Pte Ltd", country: "Singapore", name: "FB Owner", email: "owner@feedback.example", password: PW });
    p.auth.createUser({ email: "rachel.lim@counsel.example", name: "Rachel Lim", role: "attorney", org_id: null, org_role: null, attorney_id: "att-lim", title: null, password: PW });
    server = createGldServer({ platform: p, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    customer = await as("owner@feedback.example", PW);
    lawyer = await as("rachel.lim@counsel.example", PW);
    otherLawyer = await as("meera@counsel.example");
    admin = await as("ops@gld.example");

    let m = (await customer.post("/matters", { description: "Our staff member Tan (tan@feedback.example, S1234567D) in Singapore keeps missing work. Can we dismiss the employee without notice? Do we have to pay salary in lieu of notice?" })).body;
    for (let i = 0; i < 8 && m.triage.missing_info.length; i++) m = (await customer.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.id === "country" ? "Singapore" : (q.options?.[0] ?? "Not sure")])) })).body;
    const analysed = await customer.post(`/matters/${m.id}/analyse`);
    expect(analysed.status, JSON.stringify(analysed.body).slice(0, 300)).toBe(200);
    expect(analysed.body.answer.knowledge_sources.length).toBeGreaterThan(0);
    const q = await customer.post(`/matters/${m.id}/quote`, { attorney_id: "att-lim" });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const accepted = await customer.post(`/quotes/${q.body.id}/accept`);
    ticketId = accepted.body.ticket.id;
    if (accepted.body.payment) expect((await customer.post(`/tickets/${ticketId}/pay`, { scenario: "succeed" })).status).toBe(200);
    await lawyer.post(`/tickets/${ticketId}/acknowledge`, { confidentiality: true, conflict: false });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("the assigned lawyer sees the cited sources and a summary with identifiers removed", async () => {
    const r = await lawyer.get(`/tickets/${ticketId}/source-feedback`);
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    expect(r.body).toMatchObject({ applicable: true, editable: true, feedback: null });
    expect(r.body.sources.length).toBeGreaterThan(0);
    expect(r.body.summary_suggestion).toMatch(/\[email\], \[ID number\]/);
    expect(r.body.summary_suggestion).not.toMatch(/S1234567D|tan@/);
    expect(r.body.catalogue.length).toBeGreaterThan(100);
  });

  it("customers and other lawyers cannot see or give feedback", async () => {
    expect((await customer.get(`/tickets/${ticketId}/source-feedback`)).status).toBe(403);
    expect((await customer.post(`/tickets/${ticketId}/source-feedback`, {})).status).toBe(403);
    expect((await otherLawyer.get(`/tickets/${ticketId}/source-feedback`)).status).toBe(404);
    expect((await otherLawyer.post(`/tickets/${ticketId}/source-feedback`, {})).status).toBe(404);
  });

  it("checks the review: every cited source marked, only real provisions added", async () => {
    const sources = (await lawyer.get(`/tickets/${ticketId}/source-feedback`)).body.sources as { provision_id: string }[];
    const ids = sources.map((s) => s.provision_id);
    const all = ids.map((id) => ({ provision_id: id, verdict: "right" }));
    const post = (b: unknown) => lawyer.post(`/tickets/${ticketId}/source-feedback`, b);
    expect((await post({ case_summary: "Notice to end employment", sources: all.slice(1), missing: [] })).body.error).toMatch(/Mark every cited provision/);
    expect((await post({ case_summary: "Notice to end employment", sources: all, missing: ["made-up-law"] })).body.error).toMatch(/Not in the knowledge base: made-up-law/);
    expect((await post({ case_summary: "Notice to end employment", sources: all, missing: [ids[0]] })).body.error).toMatch(/Already cited/);
    expect((await post({ case_summary: "Notice to end employment", sources: [...all, { provision_id: "annual-leave", verdict: "right" }], missing: [] })).body.error).toMatch(/Not cited in this answer: annual-leave/);
    expect((await post({ case_summary: "short", sources: all, missing: [] })).status).toBe(400);
  });

  it("saves the review, audits it, and admins see it as a learned case", async () => {
    const view = (await lawyer.get(`/tickets/${ticketId}/source-feedback`)).body;
    const ids = (view.sources as { provision_id: string }[]).map((s) => s.provision_id);
    const verdicts = ids.map((id) => ({ provision_id: id, verdict: id === "notice-statutory-minimum" ? "right" : "wrong" }));
    const missing = ids.includes("notice-statutory-minimum") ? ["notice-counting-and-leave"] : ["notice-statutory-minimum"];
    const saved = await lawyer.post(`/tickets/${ticketId}/source-feedback`, { case_summary: "Employer asks how much notice to give a 3-year employee when the contract is silent. Call +65 9123 4567.", sources: verdicts, missing, note: "Statutory minimum applies." });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.case_summary).toMatch(/Call \[number\]\.$/);
    expect(saved.body).toMatchObject({ attorney_id: "att-lim", status: "active", missing });
    expect(p.audit.list().some((l) => l.action === "source_feedback.created")).toBe(true);

    // Editing replaces the same review.
    const again = await lawyer.post(`/tickets/${ticketId}/source-feedback`, { case_summary: saved.body.case_summary, sources: verdicts, missing });
    expect(again.body.id).toBe(saved.body.id);
    expect(p.learnedCases.feedback.list()).toHaveLength(1);

    // Admins read it on the ticket (not editable) and in the learned-case list.
    const adminView = (await admin.get(`/tickets/${ticketId}/source-feedback`)).body;
    expect(adminView).toMatchObject({ editable: false, feedback: { id: saved.body.id } });
    expect((await admin.post(`/tickets/${ticketId}/source-feedback`, {})).status).toBe(403);
    const list = (await admin.get("/admin/learned-cases")).body;
    expect(list).toHaveLength(1);
    expect((await lawyer.get("/admin/learned-cases")).status).toBe(403);

    // The agent would now be shown this case for a similar question.
    const relevant = [...verdicts.filter((v) => v.verdict === "right").map((v) => v.provision_id), ...missing];
    expect(p.learnedCases.similar("How much notice should an employer give when the employment contract is silent?")).toEqual([
      expect.objectContaining({ relevant, summary: saved.body.case_summary }),
    ]);
  });

  it("an admin can switch a learned case off (with a reason) and on again", async () => {
    const id = p.learnedCases.feedback.list()[0]!.id;
    expect((await admin.post(`/admin/learned-cases/${id}/disable`, {})).status).toBe(400);
    const off = await admin.post(`/admin/learned-cases/${id}/disable`, { reason: "Summary too specific" });
    expect(off.body).toMatchObject({ status: "disabled", disabled: { reason: "Summary too specific" } });
    expect(p.learnedCases.similar("How much notice should an employer give when the employment contract is silent?")).toEqual([]);
    const on = await admin.post(`/admin/learned-cases/${id}/enable`, {});
    expect(on.body).toMatchObject({ status: "active", disabled: null });
    expect(p.audit.list().filter((l) => l.action.startsWith("learned_case.")).map((l) => l.action)).toEqual(expect.arrayContaining(["learned_case.disabled", "learned_case.enabled"]));
  });
});
