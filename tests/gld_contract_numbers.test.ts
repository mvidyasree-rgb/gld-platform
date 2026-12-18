// Number checks: code compares the figure a clause states with the figure in GLD's Singapore
// knowledge base. Wording here differs from the contract test sets on purpose.
import { describe, expect, it } from "vitest";
import { NUMBER_CHECK_IDS, numberChecks } from "../src/gld/agents/contract_numbers.js";
import { sgContractAgent } from "../src/gld/agents/sg_contract.js";
import { loadSgKnowledge, type SgProvision } from "../src/gld/knowledge/sg_kb.js";
import type { ChatMessage } from "../src/gld/ollama.js";

const NOW = new Date("2026-12-18T09:00:00Z");
const USABLE = loadSgKnowledge(NOW).provisions.filter((p) => p.status !== "expired");
const check = (text: string, now = NOW) => numberChecks(text, USABLE, now).map((r) => [r.provision.id, r.verdict]);

describe("number checks", () => {
  it("relies only on figures the knowledge base states today", () => {
    // Every check is live: its provision exists and its rule still states the figures it uses.
    for (const id of NUMBER_CHECK_IDS) expect(USABLE.some((p) => p.id === id), id).toBe(true);
    expect(check("Wages are credited on the 25th of the next month.")).toEqual([["salary-payment-timing", "conflict"]]);
    // If the knowledge base's wording changes, the check does not run (the model decides instead).
    const changed = USABLE.map((p): SgProvision => (p.id === "salary-payment-timing" ? { ...p, rule: "Salary must be paid within 10 days." } : p));
    expect(numberChecks("Wages are credited on the 25th of the next month.", changed, NOW)).toEqual([]);
  });

  it("salary payment dates", () => {
    expect(check("Your monthly pay will be credited no later than the 5th of the following month.")).toEqual([["salary-payment-timing", "complies"]]);
    expect(check("Remuneration is payable within 14 days after the end of each month.")).toEqual([["salary-payment-timing", "conflict"]]);
    expect(check("Salary is paid at the end of every month.")).toEqual([["salary-payment-timing", "complies"]]);
    expect(check("The basic salary is S$4,000 per month.")).toEqual([]); // no pay date: nothing to compare
  });

  it("annual leave, flat and rising", () => {
    expect(check("You are entitled to eighteen days of annual leave.")).toEqual([["annual-leave", "complies"]]);
    const ten = numberChecks("Annual leave of 10 working days applies each calendar year.", USABLE, NOW)[0]!;
    expect(ten.verdict).toBe("conflict");
    expect(ten.issue).toMatch(/10 days of annual leave a year in every year, which falls below the minimum from the 5th year/);
    expect(check("Staff receive 6 days of annual leave in the first year, rising by 1 day for every completed year of service up to 12 days.")).toEqual([["annual-leave", "conflict"]]);
  });

  it("public holidays, overtime, retirement and deductions", () => {
    expect(check("Employees get 9 paid public holidays.")).toEqual([["public-holidays", "conflict"]]);
    expect(check("Overtime is paid at time and a half.")).toEqual([["overtime", "complies"]]);
    expect(check("Overtime will be paid at 1.25 times the hourly basic rate.")).toEqual([["overtime", "conflict"]]);
    expect(check("Overtime hours are paid at two times the hourly basic rate.")).toEqual([["overtime", "complies"]]);
    expect(check("The retirement age is 63.")).toEqual([["minimum-retirement-age", "conflict"]]);
    expect(check("Employees retire at the age of 64.")).toEqual([["minimum-retirement-age", "complies"]]);
    expect(check("Employees retire at the age of 64.", new Date("2029-03-01T00:00:00Z"))).toEqual([["minimum-retirement-age", "conflict"]]);
    expect(check("The Company may deduct no more than 40% of salary in any month.")).toEqual([["salary-deductions", "complies"]]);
  });

  it("hours of work", () => {
    expect(check("Office hours are 9 am to 6 pm, Monday to Friday, with a 60-minute lunch break.")).toContainEqual(["hours-of-work", "complies"]);
    expect(check("Shifts run from 8.00 am to 8.00 pm, Monday to Friday, with a one-hour break.")).toContainEqual(["hours-of-work", "conflict"]);
    expect(check("The employee works 48 hours a week.")).toContainEqual(["hours-of-work", "conflict"]);
    expect(check("Overtime is capped at 72 hours a month.")).not.toContainEqual(["hours-of-work", expect.anything()]);
  });

  it("rest days", () => {
    expect(check("Staff work 6 days a week.")).toContainEqual(["rest-days", "complies"]);
    expect(check("You may be rostered seven days a week during peak season.")).toContainEqual(["rest-days", "conflict"]);
    expect(check("The Employee will not be entitled to any rest day.")).toEqual([["rest-days", "conflict"]]);
    expect(check("Rest days are agreed with your manager.")).toEqual([]);
  });

  it("notice must be the same for both parties", () => {
    expect(check("Either party may end this agreement with 4 weeks' notice in writing.")).toEqual([["notice-contractual", "complies"]]);
    expect(check("The Employer may dismiss the Employee on two weeks' notice. The Employee shall give one month's notice of resignation.")).toEqual([["notice-contractual", "conflict"]]);
    expect(check("Notice of termination must be given in writing.")).toEqual([]);
  });
});

describe("the contract review agent with number checks", () => {
  it("decides by code where it can, and asks the model only about the other rules", async () => {
    const sent: ChatMessage[][] = [];
    const agent = sgContractAgent({
      engine: "test",
      chat: async (m) => {
        sent.push(structuredClone(m));
        const refs = [...m[1]!.content.matchAll(/^R(\d+)\. /gm)].map((r) => `R${r[1]}`);
        return { content: "", tool_calls: [{ function: { name: "finish", arguments: { verdicts: refs.map((rule) => ({ rule, clause_says: "x", rule_requires: "y", verdict: "not_relevant" })) } } }], prompt_tokens: 50, output_tokens: 5 };
      },
    });
    const text = "1. Leave\nThe Employee is entitled to 14 days of paid annual leave per year.\n\n2. Salary\nSalary is paid by the 20th day of the following month.";
    const r = await agent({ text, contract_type: "employment" }, NOW);
    expect(r.findings.map((f) => [f.clause, f.provision_id, f.checked_by, f.severity])).toEqual([["2", "salary-payment-timing", "code", "high"]]);
    expect(r.findings[0]!.quote).toBe("Salary is paid by the 20th day of the following month.");
    // The model never sees a rule code decided.
    for (const m of sent) expect(m[1]!.content).not.toMatch(/Annual leave entitlement:|Salary payment timing:/i);
    expect(r.steps.filter((s) => s.tool.startsWith("number_check")).map((s) => s.tool)).toEqual(["number_check [clause 1]", "number_check [clause 2]"]);
    // Where code finds a conflict, the model's findings on that clause are held back.
    const both = sgContractAgent({
      engine: "test",
      chat: async (m) => {
        const refs = [...m[1]!.content.matchAll(/^R(\d+)\. /gm)].map((x) => `R${x[1]}`);
        const verdicts = refs.map((rule, i) => (i === 0 ? { rule, clause_says: "x", rule_requires: "y", verdict: "conflict", quote: /Clause to check:\n\[[^\]]+\] [^\n]*\n([^\n]+)/.exec(m[1]!.content)![1], severity: "high", issue: "A wrongly reasoned second finding." } : { rule, clause_says: "x", rule_requires: "y", verdict: "not_relevant" }));
        return { content: "", tool_calls: [{ function: { name: "finish", arguments: { verdicts } } }], prompt_tokens: 50, output_tokens: 5 };
      },
    });
    const ret = await both({ text: "1. Retirement\nThe normal retirement age is 62.\n\n2. Duties\nThe Employee will maintain the company's payroll records and prepare monthly CPF submissions.", contract_type: "employment" }, NOW);
    expect(ret.findings.filter((f) => f.clause === "1").map((f) => [f.provision_id, f.checked_by])).toEqual([["minimum-retirement-age", "code"]]);
    expect(ret.uncertain.some((f) => f.clause === "1" && f.checked_by === "model")).toBe(true);
    // A model finding on another sentence of a clause with a code conflict is shown.
    const other = await both({ text: "1. Leave\nUnused leave lapses at the end of each year and cannot be carried forward.\nThe Employee is entitled to 5 days of paid annual leave per year.", contract_type: "employment" }, NOW);
    expect(other.findings.map((f) => [f.checked_by, f.quote.slice(0, 20)])).toEqual(expect.arrayContaining([["code", "The Employee is enti"], ["model", "Unused leave lapses "]]));
    // A clause with no code conflict keeps the model's findings.
    expect(ret.findings.some((f) => f.clause === "2" && f.checked_by === "model")).toBe(true);

    // Not an employment contract: no number checks.
    const vendor = await agent({ text, contract_type: "vendor" }, NOW);
    expect(vendor.findings.some((f) => f.checked_by === "code")).toBe(false);
  });
});
