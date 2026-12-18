// The Singapore contract review agent, its test sets, and how its findings join the rule-based
// contract review. The model is scripted (no Ollama or Bedrock needed): it answers each clause
// check by reading the rules it was shown (R1, R2, ...) and the clause.
import { describe, expect, it } from "vitest";
import { loadContractCases, runContractEval, scoreContract } from "../src/gld/agents/contract_eval.js";
import { contractAgentFromEnv, plainLabels, sgContractAgent, type ContractCheck, type ContractChecker, type ContractFinding } from "../src/gld/agents/sg_contract.js";
import { loadSgKnowledge } from "../src/gld/knowledge/sg_kb.js";
import type { ChatMessage, ChatReply } from "../src/gld/ollama.js";
import { DraftReviewService } from "../src/gld/services/draft_review.js";

const NOW = new Date("2026-12-18T09:00:00Z");
const PROVISIONS = loadSgKnowledge(NOW).provisions;

/** What a clause check was shown: the clause label and text, and the rules by label with their ids. */
function shown(m: ChatMessage[]) {
  const u = m[1]!.content;
  const clause = /Clause to check:\n\[([^\]]+)\] ([\s\S]*?)\n\nRules from the knowledge base/.exec(u)!;
  const rules = [...u.matchAll(/^R(\d+)\. (.+?): /gm)].map((r) => ({ ref: `R${r[1]}`, id: PROVISIONS.find((p) => p.title === r[2])!.id }));
  return { label: clause[1]!, text: clause[2]!, rules };
}
type Verdict = { verdict: string; quote?: string; severity?: string; issue?: string; rule?: string };
/** A model that answers each clause check with fn(clause) -> verdicts by provision id (others: not_relevant). */
const model = (fn: (label: string, text: string, ids: string[]) => Record<string, Verdict> | Verdict[] | "fail", sent: ChatMessage[][] = []) => async (m: ChatMessage[]): Promise<ChatReply> => {
  sent.push(structuredClone(m));
  const s = shown(m);
  const out = fn(s.label, s.text, s.rules.map((r) => r.id));
  if (out === "fail") throw new Error("model down");
  const verdicts = Array.isArray(out) ? out : s.rules.map((r) => ({ rule: r.ref, clause_says: "x", rule_requires: "y", ...(out[r.id] ?? { verdict: "not_relevant" }) }));
  return { content: "", tool_calls: [{ function: { name: "finish", arguments: { verdicts } } }], prompt_tokens: 100, output_tokens: 10 };
};

const CONTRACT = "1. Salary\nThe basic salary is S$2,200 per month, paid by the 20th day of the following month.\n\n2. Overtime\nOvertime is paid at the hourly basic rate of pay.\n\n3. Restraint\nThe Employee shall not work for a competitor anywhere in the world for five years after leaving.";

describe("the contract test sets", () => {
  it("has 6 contracts with 16 planted issues for tuning, and 3 held-out contracts with 7", () => {
    const main = loadContractCases(NOW);
    expect(main).toHaveLength(6);
    expect(main.reduce((s, c) => s + c.expect.length, 0)).toBe(16);
    expect(main.find((c) => c.id === "emp-compliant")).toMatchObject({ expect: [] });
    const held = loadContractCases(NOW, new URL("../src/gld/agents/eval/sg_contracts_holdout.json", import.meta.url));
    expect(held.map((c) => c.id)).toEqual(["ho-retail", "ho-engineer", "ho-agency"]);
    expect(held.reduce((s, c) => s + c.expect.length, 0)).toBe(7);
  });

  it("scores found issues, flagged clauses and false alarms", () => {
    const f = (clause: string, provision_id: string) => ({ clause, provision_id }) as ContractFinding;
    const s = scoreContract({ expect: [{ clause: "2", provision: "a" }, { clause: "3", provision: "b", also_ok: ["c"] }, { clause: "4", provision: "d" }], clean: ["1"] }, [f("2", "a"), f("3", "c"), f("4", "x"), f("1", "y"), f("9", "z")]);
    expect(s).toMatchObject({ expected: 3, found: 2, clause_flagged: 3, missed: [{ clause: "4", provision: "d" }] });
    expect(s.false_alarms.map((x) => x.clause)).toEqual(["1"]);
    expect(s.other.map((x) => x.clause)).toEqual(["9"]);
  });
});

describe("the contract review agent", () => {
  it("checks each clause against its likely provisions, and reports clear conflicts and must-checks", async () => {
    const sent: ChatMessage[][] = [];
    const agent = sgContractAgent({
      engine: "test",
      chat: model((label, _text, ids): Record<string, Verdict> => {
        if (label === "1") return { "salary-payment-timing": { verdict: "conflict", quote: "paid by the 20th day of the following month", severity: "high", issue: "Salary must be paid within 7 days after the salary period." } };
        if (label === "2") {
          expect(ids).toContain("overtime");
          const other = ids.find((id) => id !== "overtime")!;
          return {
            overtime: { verdict: "conflict", quote: "Overtime is paid at the HOURLY basic rate", severity: "high", issue: "Overtime must be at least 1.5 times the hourly basic rate." },
            [other]: { verdict: "conflict", quote: "Overtime is paid", severity: "medium", issue: "Not sure this applies." },
          };
        }
        return { "restrictive-covenants-status": { verdict: "must_check", quote: "anywhere in the world for five years", severity: "high", issue: "A restraint must be reasonable in scope, area and duration." } };
      }, sent),
    });
    const r = await agent({ text: CONTRACT, contract_type: "other", title: "Test" }, NOW);
    // Contract type "other": no number checks, so the model judges every rule. Each check sees only its own clause (not the rest of the contract) and rules as R1, R2, ...
    expect(sent).toHaveLength(3);
    expect(sent[0]![1]!.content).toMatch(/^Contract "Test" \(type: other\)\.\n\nClause to check:\n\[1\] Salary\nThe basic salary is S\$2,200[\s\S]*\nR1\. /);
    expect(sent[0]![1]!.content).not.toMatch(/Overtime|Restraint/);
    expect(r.method).toBe("agent");
    expect(r.findings.map((f) => [f.clause, f.provision_id, f.severity])).toEqual([
      ["1", "salary-payment-timing", "high"],
      ["2", "overtime", "high"],
      ["3", "restrictive-covenants-status", "medium"], // must_check is reported as medium
    ]);
    // The rule shown is the knowledge base's own text; the quote matched despite different case.
    expect(r.findings[0]!.rule).toMatch(/within 7 days after the end of the salary period/);
    // An unsure (medium) conflict is held back, not reported.
    expect(r.uncertain.map((f) => [f.clause, f.severity])).toEqual([["2", "medium"]]);
  });

  it("reports must_check only for provisions that call for a lawyer's judgement", async () => {
    const agent = sgContractAgent({ engine: "test", chat: model((label): Record<string, Verdict> => (label === "2" ? { overtime: { verdict: "must_check", quote: "Overtime is paid", severity: "medium", issue: "Should be checked." } } : {})) });
    const r = await agent({ text: CONTRACT, contract_type: "other" }, NOW);
    expect(r.findings).toEqual([]);
    expect(r.uncertain.map((f) => f.provision_id)).toEqual(["overtime"]);
  });

  it("asks again when the answer fails the checks", async () => {
    const sent: ChatMessage[][] = [];
    let tries = 0;
    const agent = sgContractAgent({
      engine: "test",
      chat: model((label): Record<string, Verdict> | Verdict[] => {
        if (label !== "2") return {};
        tries++;
        if (tries === 1) return [{ rule: "R1", verdict: "conflict" }]; // verdicts missing for the other rules
        if (tries === 2) return { overtime: { verdict: "conflict", quote: "Overtime is paid at double rate", severity: "high", issue: "Words not in the clause." } };
        return { overtime: { verdict: "conflict", quote: "Overtime is paid at the hourly basic rate", severity: "high", issue: "Overtime must be at least 1.5 times the hourly rate." } };
      }, sent),
      maxTurns: 3,
    });
    const r = await agent({ text: CONTRACT, contract_type: "other" }, NOW);
    // The rejection is the last tool message the model saw before each retry.
    const retries = sent.filter((m) => shown(m).label === "2").map((m) => m.filter((x) => x.role === "tool").at(-1)?.content ?? "");
    expect(retries[1]).toMatch(/Give a verdict for every rule shown; missing: R\d/);
    expect(retries[2]).toMatch(/No finding passed the checks: clause 2, finding 1: quote is not the exact words of clause 2/);
    expect(r.findings.map((f) => f.provision_id)).toEqual(["overtime"]);
  });

  it("drops a rule that was not shown, and fails over to the rules when the model is down", async () => {
    const agent = sgContractAgent({ engine: "test", chat: model((label) => (label === "1" ? [{ rule: "R9", verdict: "conflict", quote: "paid by the 20th day", severity: "high", issue: "A rule that was not shown." }] : {})), maxTurns: 1 });
    const r = await agent({ text: CONTRACT, contract_type: "other" }, NOW);
    expect(r.findings).toEqual([]);
    expect(r.fallback_reason).toMatch(/Partial check: the check of clause 1 \(max_turns/);
    const down = await sgContractAgent({ engine: "test", chat: model(() => "fail") })({ text: CONTRACT, contract_type: "other" }, NOW);
    expect(down).toMatchObject({ method: "none", findings: [] });
    expect(down.fallback_reason).toMatch(/did not finish any clause check .*model_error: model down/);
  });

  it("replaces the model's rule labels (R1, R2) with rule titles in the text customers see", () => {
    const byRef = new Map([["R1", { title: "Hours of work" }]]);
    expect(plainLabels("Exceeds the hours allowed under R1 (see rule r1); R7 is unknown.", byRef)).toBe('Exceeds the hours allowed under the rule "Hours of work" (see the rule "Hours of work"); R7 is unknown.');
  });

  it("is off unless GLD_CONTRACT_AGENT is set, and rejects unknown settings", () => {
    expect(contractAgentFromEnv({})).toBeNull();
    expect(contractAgentFromEnv({ GLD_CONTRACT_AGENT: "off" })).toBeNull();
    expect(() => contractAgentFromEnv({ GLD_CONTRACT_AGENT: "openai" })).toThrow(/must be "off", "ollama" or "bedrock"/);
    expect(contractAgentFromEnv({ GLD_CONTRACT_AGENT: "bedrock" })?.label).toMatch(/Amazon Bedrock qwen\.qwen3-32b-v1:0 in ap-south-1/);
    expect(() => contractAgentFromEnv({ GLD_CONTRACT_AGENT: "bedrock", GLD_CONTRACT_AGENT_PARALLEL: "50" })).toThrow(/1 to 8/);
  });

  it("runs over the test set with a scripted model", async () => {
    const none: ContractChecker = async () => ({ findings: [], uncertain: [], method: "agent", engine: "t", fallback_reason: null, dropped: [], clauses: 0, checked: 0, steps: [], ms: 1, tokens: { prompt: 1, output: 1 } });
    const { summary } = await runContractEval(none, loadContractCases(NOW), NOW);
    expect(summary).toMatchObject({ contracts: 6, expected: 16, found: 0, false_alarms: 0, failed: 0, uncertain: 0 });
  });
});

describe("contract review with the agent", () => {
  const finding: ContractFinding = { clause: "2", heading: "Overtime", quote: "Overtime is paid at the hourly basic rate", provision_id: "overtime", provision_title: "Overtime rate, cap and entitlement", basis: "Employment Act", url: "https://example.org", rule: "Overtime must be paid at least 1.5 times the hourly basic rate of pay.", severity: "high", issue: "Below the statutory overtime rate." };
  const result = (over: Partial<ContractCheck> = {}): ContractCheck => ({ findings: [finding], uncertain: [], method: "agent", engine: "bedrock:test", fallback_reason: null, dropped: ["clause 2, finding 2: duplicate"], clauses: 3, checked: 3, steps: [], ms: 900, tokens: { prompt: 5000, output: 200 }, ...over });
  const checker = (calls: string[]): ContractChecker => async (input) => {
    calls.push(input.contract_type);
    return result();
  };

  it("adds the agent's findings to a Singapore review and recomputes the risk", async () => {
    const calls: string[] = [];
    const out = await new DraftReviewService({ agent: checker(calls), now: () => NOW }).review({ country: "Singapore", contract_type: "employment", text: CONTRACT });
    expect(calls).toEqual(["employment"]);
    const a = out.findings.filter((f) => f.source === "agent");
    expect(a).toEqual([
      expect.objectContaining({ title: "Overtime rate, cap and entitlement (Singapore law check)", severity: "high", clause: "2", issue: '"Overtime is paid at the hourly basic rate": Below the statutory overtime rate.' }),
    ]);
    expect(a[0]!.guidance).toMatch(/^GLD's Singapore knowledge base, Overtime rate, cap and entitlement \(Employment Act\): Overtime must be paid at least 1\.5 times.*not by a lawyer/);
    expect(out.top_issues).toContain("HIGH: Overtime rate, cap and entitlement (Singapore law check) (clause 2)");
    expect(out.recommendation).not.toBe("sign");
    expect(out.agent).toEqual({ method: "agent", engine: "bedrock:test", fallback_reason: null, findings: 1, dropped: 1, ms: 900, tokens: { prompt: 5000, output: 200 } });
    expect(out.provenance.label).toMatch(/contract review agent \(bedrock:test\)/);
  });

  it("does not run the agent for other countries", async () => {
    const calls: string[] = [];
    const out = await new DraftReviewService({ agent: checker(calls) }).review({ country: "India", contract_type: "employment", text: CONTRACT });
    expect(calls).toEqual([]);
    expect(out.agent).toBeNull();
    expect(out.findings.some((f) => f.source === "agent")).toBe(false);
  });

  it("keeps the rule-based review when the agent throws", async () => {
    const rulesOnly = await new DraftReviewService().review({ country: "Singapore", contract_type: "employment", text: CONTRACT });
    const out = await new DraftReviewService({ agent: async () => { throw new Error("boom"); } }).review({ country: "Singapore", contract_type: "employment", text: CONTRACT });
    expect(out.findings).toEqual(rulesOnly.findings);
    expect(out.recommendation).toBe(rulesOnly.recommendation);
    expect(out.agent).toMatchObject({ method: "none", findings: 0 });
    expect(out.agent?.fallback_reason).toMatch(/failed \(boom\)/);
  });
});

describe("the default vendor playbook", () => {
  const svc = new DraftReviewService();
  const EMPLOYMENT = "EMPLOYMENT CONTRACT\n1. Salary: S$3,000 per month.\n2. Hours: 8 hours a day, 5 days a week.\n3. Governing law: Singapore.";
  const VENDOR = "SERVICES AGREEMENT\n1. Services: the Vendor shall provide cleaning services.\n2. Fees: invoices are payable within 30 days.";

  it("is not applied to employment contracts or NDAs", async () => {
    for (const contract_type of ["employment", "nda"] as const) {
      const out = await svc.review({ country: "Singapore", contract_type, text: EMPLOYMENT });
      expect(out.findings.filter((f) => f.source === "playbook"), contract_type).toEqual([]);
      expect(out.provenance.label).toBe("GLD contract rules (baseline and local-law checks)");
    }
  });

  it("still applies to vendor contracts", async () => {
    const out = await svc.review({ country: "Singapore", contract_type: "vendor", text: VENDOR });
    expect(out.findings.filter((f) => f.source === "playbook").map((f) => f.title)).toContain("Limitation of liability missing");
    expect(out.provenance.label).toBe("GLD contract rules (default vendor playbook + baseline and local-law checks)");
  });
});
