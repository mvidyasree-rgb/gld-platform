// AI-planned hiring questions, with the rules questions as fallback.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { createGldServer } from "../src/gld/server.js";
import type { JsonCompleter } from "../src/gld/ai.js";
import { HiringQuestionPlanner, MAX_HIRING_QUESTIONS, parseJson } from "../src/gld/services/hiring_ai.js";
import { hiringQuestions } from "../src/gld/services/hiring.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";
const writer = { generate: async () => "AI summary." };
const reply = (o: unknown): JsonCompleter => async () => JSON.stringify(o);
const q = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id.replace(/_/g, " "), question: `Question about ${id.replace(/_/g, " ")}?`, why: `It matters for ${id}.`, required: true, ...extra });

describe("HiringQuestionPlanner", () => {
  const input = { description: "I want to hire a contractor in the Philippines", country: "Philippines", answers: {} };
  it("uses the rules when no AI is configured", async () => {
    const p = await new HiringQuestionPlanner(null).plan(input);
    expect(p.engine).toBe("rules");
    expect(p.questions[0]!.id).toBe("worker_type");
    expect(p.questions.every((x) => x.source === "rules")).toBe(true);
  });
  it("uses the AI's questions, validated and marked as AI", async () => {
    const ai = reply({ done: false, questions: [q("worker_type", { options: ["Employee", "Independent contractor / freelancer"] }), q("payment_currency", { options: ["USD", "PHP"] }), { id: "Bad Id", question: "x", why: "y" }, q("country"), q("worker_type")] });
    const p = await new HiringQuestionPlanner({ engine: "gemini", complete: ai }).plan(input);
    expect(p.engine).toBe("gemini");
    expect(p.questions.map((x) => x.id)).toEqual(["worker_type", "payment_currency"]);
    expect(p.questions.every((x) => x.source === "ai")).toBe(true);
  });
  it("accepts a fenced JSON reply", async () => {
    const ai: JsonCompleter = async () => "```json\n" + JSON.stringify({ questions: [q("worker_type")] }) + "\n```";
    expect((await new HiringQuestionPlanner({ engine: "claude", complete: ai }).plan(input)).questions[0]!.source).toBe("ai");
  });
  it("puts the employee-or-contractor question first if the AI skipped it", async () => {
    const p = await new HiringQuestionPlanner({ engine: "gemini", complete: reply({ questions: [q("role")] }) }).plan(input);
    expect(p.questions.map((x) => x.id)).toEqual(["worker_type", "role"]);
  });
  it("falls back to the rules on an error or an unusable reply", async () => {
    const failing: JsonCompleter = async () => { throw new Error("Gemini 503 UNAVAILABLE"); };
    const a = await new HiringQuestionPlanner({ engine: "gemini", complete: failing }).plan(input);
    expect(a).toMatchObject({ engine: "rules", error: "Gemini 503 UNAVAILABLE" });
    const b = await new HiringQuestionPlanner({ engine: "gemini", complete: async () => "not json" }).plan(input);
    expect(b.engine).toBe("rules");
    const c = await new HiringQuestionPlanner({ engine: "gemini", complete: reply({ done: false, questions: [{ nonsense: true }] }) }).plan(input);
    expect(c).toMatchObject({ engine: "rules", error: "The AI returned no usable questions." });
  });
  it("stops when the AI is done, and caps the total", async () => {
    const done = await new HiringQuestionPlanner({ engine: "gemini", complete: reply({ done: true, questions: [] }) }).plan({ ...input, answers: { worker_type: "Employee" } });
    expect(done.questions).toEqual([]);
    const many = Object.fromEntries(Array.from({ length: MAX_HIRING_QUESTIONS }, (_, i) => [`a${i}`, "x"]));
    let called = false;
    const capped = await new HiringQuestionPlanner({ engine: "gemini", complete: async () => { called = true; return "{}"; } }).plan({ ...input, answers: many });
    expect(capped.questions).toEqual([]);
    expect(called).toBe(false);
  });
});

describe("robustness", () => {
  it("reads the first JSON object even with braces in strings or a second object after it", () => {
    expect(parseJson('{"a": "x } y", "b": {"c": 1}}\n{"again": true}')).toEqual({ a: "x } y", b: { c: 1 } });
    expect(parseJson('Here you go:\n{"q": "say \\"hi\\" {"}')).toEqual({ q: 'say "hi" {' });
    expect(() => parseJson('{"a": 1')).toThrow(/incomplete/);
  });
  it("keeps the AI's remaining questions when a later call fails", async () => {
    const previous = [{ id: "worker_type", field: "fact", question: "W?", why: "w", required: true, source: "ai" as const }, { id: "payment_currency", field: "fact", question: "Which currency?", why: "c", required: true, source: "ai" as const }];
    const failing: JsonCompleter = async () => { throw new Error("Gemini 429 RESOURCE_EXHAUSTED"); };
    const p = await new HiringQuestionPlanner({ engine: "gemini", complete: failing }).plan({ description: "hire a contractor in the Philippines", country: "Philippines", answers: { worker_type: "Employee" }, previous });
    expect(p).toMatchObject({ engine: "gemini", error: "Gemini 429 RESOURCE_EXHAUSTED" });
    expect(p.questions.map((x) => x.id)).toEqual(["payment_currency"]);
  });
  it("does not ask about BIR registration twice under different ids", () => {
    const ids = hiringQuestions("Philippines", { worker_type: "Independent contractor / freelancer", control: "They decide; we only agree the deliverables", exclusivity: "Yes, other clients too", engagement_term: "A defined project with an end date", tax_registration: "Yes" }).map((x) => x.id);
    expect(ids).not.toContain("bir_registered");
  });
});

describe("AI-planned intake over HTTP", () => {
  let p: Platform;
  let server: Server;
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });
  async function start(json: JsonCompleter) {
    p = createPlatform({ now: () => new Date("2026-12-15T09:00:00Z"), claude: writer, json, research: null });
    seedNetwork(p);
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let cookie = "";
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${base}/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(cookie ? { cookie } : {}) }, ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}) });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0]!;
      return { status: res.status, body: (await res.json()) as any };
    };
    createTestCustomer(p, { organisation: "AI Hire Org", country: "Singapore", name: "AI Hire", email: "aihire@org.example", password: PW });
    await call("POST", "/auth/login", { email: "aihire@org.example", password: PW });
    return call;
  }

  it("asks the AI's questions one at a time, re-plans after each answer, then analyses", async () => {
    const calls: string[] = [];
    const json: JsonCompleter = async ({ user }) => {
      calls.push(user);
      if (!user.includes("worker_type")) return JSON.stringify({ questions: [q("worker_type", { options: ["Employee", "Independent contractor / freelancer", "Not sure"] })] });
      if (!user.includes("payment_currency")) return JSON.stringify({ questions: [q("payment_currency", { label: "Payment currency", options: ["USD", "PHP"] }), q("pay")] });
      if (!user.includes("- pay (")) return JSON.stringify({ questions: [q("pay")] });
      return JSON.stringify({ done: true, questions: [] });
    };
    const call = await start(json);
    let m = (await call("POST", "/matters", { description: "I want to hire a contractor in the Philippines" })).body;
    expect(m.triage.missing_info[0]).toMatchObject({ id: "worker_type", source: "ai" });
    expect(m.question_plan.engine).toBe("claude");
    const before = calls.length;
    // Re-reading the matter does not call the AI again.
    await call("GET", `/matters/${m.id}`);
    expect(calls.length).toBe(before);
    for (const [id, v] of [["worker_type", "Independent contractor / freelancer"], ["payment_currency", "USD"], ["pay", "2,500 per month"]] as const) {
      expect(m.triage.missing_info[0].id).toBe(id);
      m = (await call("POST", `/matters/${m.id}/answers`, { answers: { [id]: v } })).body;
    }
    expect(m.triage.missing_info).toEqual([]);
    expect(m.triage.facts.find((f: any) => f.key === "payment_currency")).toMatchObject({ label: "Payment currency", value: "USD" });
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.sample_contract.kind).toBe("contractor");
    expect(a.sample_contract.text).toMatch(/2,500 per month/);
  });

  it("uses the rules questions when the AI fails", async () => {
    const call = await start(async () => { throw new Error("Gemini 429 RESOURCE_EXHAUSTED"); });
    const m = (await call("POST", "/matters", { description: "I want to hire a contractor in the Philippines" })).body;
    expect(m.triage.missing_info[0]).toMatchObject({ id: "worker_type", source: "rules" });
    expect(m.question_plan).toMatchObject({ engine: "rules", error: "Gemini 429 RESOURCE_EXHAUSTED" });
  });
});
