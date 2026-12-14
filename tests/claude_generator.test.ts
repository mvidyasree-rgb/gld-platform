import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import {
  aiAnswer,
  AnswerUnavailableError,
  claudeAnswerGenerator,
  ClaudeAnswerError,
  DEFAULT_CLAUDE_MODEL,
  DISCLAIMER,
} from "../src/ai_answer/index.js";
import { triage } from "../src/triage/index.js";
import type { LegalRequestInput } from "../src/schemas.js";

/** Minimal stand-in for the Anthropic client: only beta.messages.create is used. */
function fakeClient(response: Record<string, unknown>) {
  const create = vi.fn(async (_params: Record<string, unknown>) => ({
    stop_reason: "end_turn",
    stop_details: null,
    content: [],
    ...response,
  }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

const selfServe: LegalRequestInput = {
  question: "What is the statutory notice period for an employee who resigns?",
  employee_country: "Germany",
};

describe("claudeAnswerGenerator", () => {
  it("answers a self-serve request through aiAnswer, keeping disclaimer and close_matter", async () => {
    const { client, create } = fakeClient({
      content: [
        { type: "thinking", thinking: "", signature: "x" },
        { type: "text", text: "Four weeks to the 15th or end of a calendar month." },
      ],
    });
    const t = triage(selfServe);
    const answer = await aiAnswer(selfServe, t, { generator: claudeAnswerGenerator({ client }) });

    expect(answer.status).toBe("answered");
    expect(answer.answer).toBe("Four weeks to the 15th or end of a calendar month.");
    expect(answer.disclaimer).toBe(DISCLAIMER);
    expect(answer.next_actions).toContain("close_matter");

    const params = create.mock.calls[0]![0];
    expect(params.model).toBe(DEFAULT_CLAUDE_MODEL);
    expect(params.fallbacks).toBe("default");
    expect(JSON.stringify(params.messages)).toContain("Jurisdiction: Germany");
    expect(JSON.stringify(params.messages)).toContain("statutory notice period");
  });

  it("is never called for needs_info or high-risk routes", async () => {
    const { client, create } = fakeClient({});
    const generator = claudeAnswerGenerator({ client });

    const missing = { question: "Can we change an employee's working hours without consent?" };
    expect((await aiAnswer(missing, triage(missing), { generator })).status).toBe("needs_info");

    const court: LegalRequestInput = {
      question: "We received a court notice about unfair dismissal.",
      employee_country: "UK",
      document_type: "court_notice",
    };
    const escalated = await aiAnswer(court, triage(court), { generator });
    expect(escalated.recommended_action).toBe("open_matter");

    expect(create).not.toHaveBeenCalled();
  });

  it("ClaudeAnswerError is an AnswerUnavailableError", () => {
    const error = new ClaudeAnswerError("declined", "refusal");
    expect(error).toBeInstanceOf(AnswerUnavailableError);
    expect(error).toBeInstanceOf(ClaudeAnswerError);
    expect(error.name).toBe("ClaudeAnswerError");
    expect(error.stopReason).toBe("refusal");
  });

  it("throws ClaudeAnswerError on refusal", async () => {
    const { client } = fakeClient({
      stop_reason: "refusal",
      stop_details: { type: "refusal", category: "cyber", explanation: null },
    });
    const gen = claudeAnswerGenerator({ client });
    await expect(gen.generate(selfServe as never, triage(selfServe))).rejects.toThrow(ClaudeAnswerError);
  });

  it.each([
    ["refusal", { stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } }, /declined/],
    ["truncation", { stop_reason: "max_tokens" }, /truncated/],
    ["empty text", { content: [] }, /no answer text/],
  ])("aiAnswer falls back to open_matter on %s", async (_label, response, reason) => {
    const { client, create } = fakeClient(response);
    const t = triage(selfServe);
    const answer = await aiAnswer(selfServe, t, { generator: claudeAnswerGenerator({ client }) });

    expect(create).toHaveBeenCalledOnce();
    expect(t.route).toBe("self_serve"); // routing unchanged; fallback happens after generation
    expect(answer.status).toBe("escalated");
    expect(answer.recommended_action).toBe("open_matter");
    expect(answer.next_actions).toEqual(["open_matter"]);
    expect(answer.next_actions).not.toContain("close_matter");
    expect(answer.answer).toMatch(/open a matter/i);
    expect(answer.disclaimer).toBe(DISCLAIMER);
    expect(answer.high_risk_flag).toBe(false);
    expect(answer.risk_level).toBe(t.risk_level);
    expect(answer.fallback_reason).toMatch(reason);
  });

  it("aiAnswer still throws on errors other than ClaudeAnswerError", async () => {
    const create = vi.fn(async () => {
      throw new Error("connection reset");
    });
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    await expect(
      aiAnswer(selfServe, triage(selfServe), { generator: claudeAnswerGenerator({ client }) }),
    ).rejects.toThrow("connection reset");
  });

  it("successful answers carry no fallback_reason", async () => {
    const { client } = fakeClient({ content: [{ type: "text", text: "Four weeks." }] });
    const answer = await aiAnswer(selfServe, triage(selfServe), { generator: claudeAnswerGenerator({ client }) });
    expect(answer.fallback_reason).toBeUndefined();
  });

  it("throws ClaudeAnswerError on truncation or empty text", async () => {
    const truncated = claudeAnswerGenerator({ client: fakeClient({ stop_reason: "max_tokens" }).client });
    await expect(truncated.generate(selfServe as never, triage(selfServe))).rejects.toThrow(/truncated/);

    const empty = claudeAnswerGenerator({ client: fakeClient({ content: [] }).client });
    await expect(empty.generate(selfServe as never, triage(selfServe))).rejects.toThrow(/no answer text/);
  });
});
