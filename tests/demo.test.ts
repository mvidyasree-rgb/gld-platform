import { describe, expect, it } from "vitest";
import { DEMO_SCENARIOS, formatSummary, runDemo } from "../src/cli/demo.js";

describe("demo runner", () => {
  it("runs the three scenarios offline with the expected outcomes", async () => {
    const results = await runDemo();
    expect(results).toHaveLength(DEMO_SCENARIOS.length);

    const [missing, selfServe, highRisk] = results.map((r) => r.answer);

    expect(missing!.status).toBe("needs_info");
    expect(missing!.missing_info_questions.length).toBeGreaterThan(0);

    expect(selfServe!.status).toBe("answered");
    expect(selfServe!.recommended_action).toBe("close_matter");
    expect(selfServe!.disclaimer).toMatch(/not legal advice/i);

    expect(highRisk!.high_risk_flag).toBe(true);
    expect(highRisk!.recommended_action).toBe("open_matter");
  });

  it("formats a readable summary", async () => {
    const [first] = await runDemo();
    const text = formatSummary(first!, 0);
    expect(text).toMatch(/^1\. Missing jurisdiction/);
    expect(text).toContain("Route:          needs_info");
    expect(text).toContain("In which country is the employee based");
  });
});
