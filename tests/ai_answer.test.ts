import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  aiAnswer,
  AnswerUnavailableError,
  DISCLAIMER,
  type AnswerGenerator,
} from "../src/ai_answer/index.js";
import { triage } from "../src/triage/index.js";
import { AiAnswerSchema, type LegalRequestInput } from "../src/schemas.js";

async function run(request: LegalRequestInput, generator?: AnswerGenerator) {
  const t = triage(request);
  const answer = await aiAnswer(request, t, generator ? { generator } : {});
  return { t, answer };
}

describe("ai_answer", () => {
  it("1. missing employee country -> returns missing_info_questions, no answer", async () => {
    const generate = vi.fn();
    const { answer } = await run(
      { question: "Can we change an employee's working hours without their consent?" },
      { generate },
    );

    expect(answer.status).toBe("needs_info");
    expect(answer.answer).toBeNull();
    expect(answer.missing_info_questions).toEqual([
      "In which country is the employee based (where do they normally work)?",
    ]);
    expect(answer.recommended_action).toBe("provide_more_info");
    expect(answer.next_actions).not.toContain("close_matter");
    expect(generate).not.toHaveBeenCalled();
  });

  it("2. standard question -> self-serve low-risk answer with disclaimer and close_matter", async () => {
    const generate = vi.fn(async () => "In Germany, the statutory notice period is four weeks.");
    const { answer } = await run(
      {
        question: "What is the statutory notice period for an employee who resigns?",
        employee_country: "Germany",
      },
      { generate },
    );

    expect(() => AiAnswerSchema.parse(answer)).not.toThrow();
    expect(answer.status).toBe("answered");
    expect(["low", "medium"]).toContain(answer.risk_level);
    expect(answer.risk_level).toBe("low");
    expect(answer.high_risk_flag).toBe(false);
    expect(answer.answer).toContain("four weeks");
    expect(answer.disclaimer).toBe(DISCLAIMER);
    expect(answer.disclaimer).toMatch(/not legal advice/i);
    expect(answer.next_actions).toContain("close_matter");
    expect(answer.recommended_action).toBe("close_matter");
    expect(generate).toHaveBeenCalledOnce();
  });

  it("2b. medium-risk standard question is still self-serve with close_matter available", async () => {
    const { answer } = await run({
      question: "What process should we follow to terminate an employee during probation?",
      employee_country: "Ireland",
    });
    expect(answer.status).toBe("answered");
    expect(answer.risk_level).toBe("medium");
    expect(answer.answer).toMatch(/Ireland/);
    expect(answer.disclaimer).toMatch(/not legal advice/i);
    expect(answer.next_actions).toContain("close_matter");
  });

  it("3. court/regulator notice -> high_risk_flag true and recommends open_matter", async () => {
    const generate = vi.fn();
    const { answer } = await run(
      {
        question: "We received a court notice from a former employee's lawyer about unfair dismissal.",
        employee_country: "United Kingdom",
        document_type: "court_notice",
      },
      { generate },
    );

    expect(answer.status).toBe("escalated");
    expect(answer.high_risk_flag).toBe(true);
    expect(answer.risk_level).toBe("high");
    expect(answer.recommended_action).toBe("open_matter");
    expect(answer.next_actions).toEqual(["open_matter"]);
    expect(answer.next_actions).not.toContain("close_matter");
    expect(answer.disclaimer).toMatch(/not legal advice/i);
    // Deadline was not supplied, so it is asked for alongside the escalation.
    expect(answer.missing_info_questions.join(" ")).toMatch(/deadline/i);
    expect(generate).not.toHaveBeenCalled();
  });

  it("3b. regulator notice detected from text alone is escalated", async () => {
    const { answer } = await run({
      question: "The tax regulator sent us a letter opening an investigation into our payroll.",
      jurisdiction: "Netherlands",
      deadline: "30 days",
    });
    expect(answer.high_risk_flag).toBe(true);
    expect(answer.recommended_action).toBe("open_matter");
  });

  describe("generator fallback (provider-neutral)", () => {
    const selfServe: LegalRequestInput = {
      question: "What is the statutory notice period for an employee who resigns?",
      employee_country: "Germany",
    };

    it("AnswerUnavailableError from any generator -> escalated, recommends open_matter", async () => {
      const generator: AnswerGenerator = {
        generate: vi.fn(async () => {
          throw new AnswerUnavailableError("provider declined");
        }),
      };
      const { t, answer } = await run(selfServe, generator);

      expect(t.route).toBe("self_serve");
      expect(answer.status).toBe("escalated");
      expect(answer.recommended_action).toBe("open_matter");
      expect(answer.next_actions).toEqual(["open_matter"]);
      expect(answer.fallback_reason).toBe("provider declined");
      expect(answer.disclaimer).toBe(DISCLAIMER);
      expect(answer.high_risk_flag).toBe(false);
    });

    it("other errors from a generator still propagate", async () => {
      const generator: AnswerGenerator = {
        generate: async () => {
          throw new TypeError("bug in generator");
        },
      };
      await expect(run(selfServe, generator)).rejects.toThrow(TypeError);
    });

    it("ai_answer.ts does not import the Claude module", () => {
      const source = readFileSync(new URL("../src/ai_answer/ai_answer.ts", import.meta.url), "utf8");
      expect(source).not.toMatch(/claude_generator|@anthropic-ai\/sdk/);
    });
  });
});
