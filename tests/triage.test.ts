import { describe, expect, it } from "vitest";
import { triage } from "../src/triage/index.js";

describe("triage", () => {
  it("asks for the employee's country when an employment question lacks it", () => {
    const result = triage({
      question: "How much notice do we need to give an employee who is resigning?",
    });

    expect(result.category).toBe("employment");
    expect(result.route).toBe("needs_info");
    expect(result.high_risk_flag).toBe(false);
    expect(result.resolved_jurisdiction).toBeNull();
    expect(result.missing_info_questions).toHaveLength(1);
    expect(result.missing_info_questions[0]).toMatch(/country is the employee based/i);
  });

  it("asks for governing law on a contract question without jurisdiction", () => {
    const result = triage({ question: "Can we auto-renew this supplier agreement for another year?" });
    expect(result.category).toBe("contracts");
    expect(result.missing_info_questions[0]).toMatch(/governs the contract/i);
  });

  it("routes a complete standard question to self-serve", () => {
    const result = triage({
      question: "How much notice do we need to give an employee who is resigning?",
      employee_country: "Germany",
    });
    expect(result.route).toBe("self_serve");
    expect(result.risk_level).toBe("low");
    expect(result.missing_info_questions).toEqual([]);
    expect(result.resolved_jurisdiction).toBe("Germany");
  });

  it("flags court / regulator notices as high risk and escalates", () => {
    const result = triage({
      question: "We received a notice from the data protection regulator requesting information.",
      jurisdiction: "France",
      document_type: "regulator_notice",
    });
    expect(result.high_risk_flag).toBe(true);
    expect(result.risk_level).toBe("high");
    expect(result.route).toBe("escalate_to_counsel");
  });

  it("detects high risk from the text alone (no document type)", () => {
    const result = triage({
      question: "We were served with a court summons by a former supplier.",
      jurisdiction: "UK",
      deadline: "14 days",
    });
    expect(result.high_risk_flag).toBe(true);
    expect(result.missing_info_questions).toEqual([]);
  });

  it("rejects invalid input", () => {
    expect(() => triage({ question: "help" })).toThrow(/at least 10 characters/);
    // @ts-expect-error invalid document type
    expect(() => triage({ question: "A valid length question", document_type: "fax" })).toThrow();
  });
});
