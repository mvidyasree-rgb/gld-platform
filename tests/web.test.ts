import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { aiAnswer, AnswerUnavailableError, type AnswerGenerator } from "../src/ai_answer/index.js";
import { LegalRequestSchema, type LegalRequestInput } from "../src/schemas.js";
import { triage } from "../src/triage/index.js";
import { createWebServer } from "../src/web/server.js";
import { buildPhase1View } from "../src/web/view_model.js";

const MISSING: LegalRequestInput = { question: "Can we change an employee's working hours without their consent?" };
const STANDARD: LegalRequestInput = {
  question: "What is the statutory notice period for an employee who resigns?",
  employee_country: "Germany",
  jurisdiction: "Germany",
};
const COURT: LegalRequestInput = {
  question: "We received a court notice from a former employee's lawyer claiming unfair dismissal.",
  employee_country: "United Kingdom",
  jurisdiction: "United Kingdom",
  document_type: "court_notice",
};

async function view(input: LegalRequestInput) {
  const request = LegalRequestSchema.parse(input);
  const t = triage(request);
  return buildPhase1View(request, t, await aiAnswer(request, t), "template");
}

describe("buildPhase1View", () => {
  it("missing jurisdiction -> awaiting_info, no country, lower confidence", async () => {
    const v = await view(MISSING);
    expect(v.resolution).toBe("awaiting_info");
    expect(v.country).toBeNull();
    expect(v.legal_area).toBe("employment");
    expect(v.missing_info_questions[0]).toMatch(/country is the employee based/);
    expect(v.key_facts).toContain("Country: not provided");
    expect(v.confidence).toBeLessThan(0.85);
    expect(v.next_actions).toEqual(["provide_more_info", "open_paid_ticket"]);
  });

  it("standard question -> close_matter, low urgency and risk, disclaimer", async () => {
    const v = await view(STANDARD);
    expect(v.resolution).toBe("close_matter");
    expect(v.recommended_action).toBe("close_matter");
    expect(v.country).toBe("Germany");
    expect(v.urgency).toBe("low");
    expect(v.risk_level).toBe("low");
    expect(v.confidence).toBe(0.85);
    expect(v.disclaimer).toMatch(/not legal advice/i);
    expect(v.next_actions).not.toContain("open_matter");
  });

  it("court notice -> open_paid_ticket, high urgency, key facts include the document", async () => {
    const v = await view(COURT);
    expect(v.resolution).toBe("open_paid_ticket");
    expect(v.recommended_action).toBe("open_paid_ticket");
    expect(v.high_risk_flag).toBe(true);
    expect(v.urgency).toBe("high");
    expect(v.legal_area).toBe("litigation_regulatory");
    expect(v.key_facts).toContain("Document received: court notice");
    expect(v.missing_info_questions.join(" ")).toMatch(/deadline/i);
  });

  it("a stated deadline raises urgency to medium on a non-high-risk question", async () => {
    const v = await view({ ...STANDARD, deadline: "Friday" });
    expect(v.urgency).toBe("medium");
    expect(v.key_facts).toContain("Stated deadline: Friday");
  });
});

describe("web server", () => {
  let server: Server;
  let base: string;
  const claudeGenerate = vi.fn(async () => "Claude says: four weeks.");

  beforeAll(async () => {
    server = createWebServer({ claudeGenerator: { generate: claudeGenerate } });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const post = (body: unknown) =>
    fetch(`${base}/api/triage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("serves the UI with presets", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain('data-preset="missing"');
    expect(html).toContain('data-preset="standard"');
    expect(html).toContain('data-preset="court"');
    expect(html).toContain('id="useClaude"');
  });

  it("runs the three presets end to end with the template generator", async () => {
    const results = await Promise.all([MISSING, STANDARD, COURT].map(async (request) => (await post({ request })).json()));
    expect(results.map((r) => r.view.resolution)).toEqual(["awaiting_info", "close_matter", "open_paid_ticket"]);
    expect(results.every((r) => r.view.generator === "template")).toBe(true);
    expect(claudeGenerate).not.toHaveBeenCalled();
  });

  it("uses the Claude generator only when the toggle is on and the request is self-serve", async () => {
    const answered = await (await post({ request: STANDARD, useClaude: true })).json();
    expect(answered.view.generator).toBe("claude");
    expect(answered.view.answer).toBe("Claude says: four weeks.");
    expect(claudeGenerate).toHaveBeenCalledOnce();

    const escalated = await (await post({ request: COURT, useClaude: true })).json();
    expect(escalated.view.resolution).toBe("open_paid_ticket");
    expect(claudeGenerate).toHaveBeenCalledOnce();
  });

  it("rejects invalid input with 400 and field issues", async () => {
    const res = await post({ request: { question: "hi" } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.issues[0].path).toBe("question");
  });

  it("returns 404 for unknown routes and 405 for GET on the API", async () => {
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/api/triage`)).status).toBe(405);
  });
});

describe("web server generator failures", () => {
  async function withServer(claudeGenerator: AnswerGenerator, fn: (base: string) => Promise<void>) {
    const server = createWebServer({ claudeGenerator });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  const body = JSON.stringify({ request: STANDARD, useClaude: true });
  const init = { method: "POST", headers: { "content-type": "application/json" }, body };

  it("AnswerUnavailableError -> 200 with open_paid_ticket and fallback_reason", async () => {
    await withServer({ generate: async () => { throw new AnswerUnavailableError("declined"); } }, async (base) => {
      const res = await fetch(`${base}/api/triage`, init);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.view.resolution).toBe("open_paid_ticket");
      expect(data.view.fallback_reason).toBe("declined");
    });
  });

  it("other generator errors (e.g. missing credentials) -> 502 with a message", async () => {
    await withServer({ generate: async () => { throw new Error("Could not resolve authentication method"); } }, async (base) => {
      const res = await fetch(`${base}/api/triage`, init);
      expect(res.status).toBe(502);
      expect((await res.json()).error).toMatch(/Claude request failed: Could not resolve authentication/);
    });
  });
});
