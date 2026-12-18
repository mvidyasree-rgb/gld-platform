// The test set for the Singapore contract review agent (eval/sg_contracts.json) and its scoring.
// A planted issue counts as found when the agent flags that clause citing that provision (or one
// listed in also_ok). A finding on a clause written to comply counts as a false alarm.

import { readFileSync } from "node:fs";
import { splitClauses } from "../../draft_review/index.js";
import { loadSgKnowledge } from "../knowledge/sg_kb.js";
import { labelOf, type ContractCheck, type ContractChecker, type ContractFinding } from "./sg_contract.js";

export interface PlantedIssue {
  clause: string;
  provision: string;
  also_ok?: string[];
}

export interface ContractCase {
  id: string;
  title: string;
  contract_type: string;
  text: string;
  expect: PlantedIssue[];
  clean: string[];
}

export interface ContractScore {
  expected: number;
  found: number;
  /** Planted issues whose clause was flagged, whatever provision was cited. */
  clause_flagged: number;
  missed: PlantedIssue[];
  false_alarms: ContractFinding[];
  /** Findings on clauses that are neither planted nor clean (not scored). */
  other: ContractFinding[];
}

export interface ContractResult {
  id: string;
  title: string;
  check: ContractCheck;
  score: ContractScore;
}

export interface ContractSummary {
  contracts: number;
  expected: number;
  found: number;
  clause_flagged: number;
  false_alarms: number;
  other: number;
  dropped: number;
  failed: number;
  /** Conflicts held back as uncertain (not shown to customers). */
  uncertain: number;
  ms: number;
  tokens: { prompt: number; output: number };
}

/** Loads and checks the test set: provisions must exist and be in force, clause labels must exist. */
export function loadContractCases(now: Date, file: URL = new URL("./eval/sg_contracts.json", import.meta.url)): ContractCase[] {
  const data = JSON.parse(readFileSync(file, "utf8")) as { contracts: ContractCase[] };
  const ids = new Set(loadSgKnowledge(now).provisions.filter((p) => p.status !== "expired").map((p) => p.id));
  const seen = new Set<string>();
  for (const c of data.contracts) {
    if (seen.has(c.id)) throw new Error(`Duplicate contract id ${c.id}.`);
    seen.add(c.id);
    const labels = new Set(splitClauses(c.text).map(labelOf));
    for (const e of c.expect) {
      if (!labels.has(e.clause)) throw new Error(`${c.id}: no clause ${e.clause}.`);
      for (const p of [e.provision, ...(e.also_ok ?? [])]) if (!ids.has(p)) throw new Error(`${c.id}: provision ${p} is not in the knowledge base (or has expired).`);
    }
    for (const l of c.clean) {
      if (!labels.has(l)) throw new Error(`${c.id}: no clause ${l}.`);
      if (c.expect.some((e) => e.clause === l)) throw new Error(`${c.id}: clause ${l} is both planted and clean.`);
    }
  }
  return data.contracts;
}

export function scoreContract(c: Pick<ContractCase, "expect" | "clean">, findings: ContractFinding[]): ContractScore {
  const hit = (e: PlantedIssue) => findings.some((f) => f.clause === e.clause && [e.provision, ...(e.also_ok ?? [])].includes(f.provision_id));
  const planted = new Set(c.expect.map((e) => e.clause));
  const clean = new Set(c.clean);
  return {
    expected: c.expect.length,
    found: c.expect.filter(hit).length,
    clause_flagged: c.expect.filter((e) => findings.some((f) => f.clause === e.clause)).length,
    missed: c.expect.filter((e) => !hit(e)),
    false_alarms: findings.filter((f) => clean.has(f.clause)),
    other: findings.filter((f) => !clean.has(f.clause) && !planted.has(f.clause)),
  };
}

export async function runContractEval(checker: ContractChecker, cases: ContractCase[], now: Date, onResult?: (r: ContractResult) => void): Promise<{ results: ContractResult[]; summary: ContractSummary }> {
  const results: ContractResult[] = [];
  for (const c of cases) {
    const check = await checker({ text: c.text, contract_type: c.contract_type, title: c.title }, now);
    const r = { id: c.id, title: c.title, check, score: scoreContract(c, check.findings) };
    results.push(r);
    onResult?.(r);
  }
  const sum = (f: (r: ContractResult) => number) => results.reduce((s, r) => s + f(r), 0);
  return {
    results,
    summary: {
      contracts: results.length,
      expected: sum((r) => r.score.expected),
      found: sum((r) => r.score.found),
      clause_flagged: sum((r) => r.score.clause_flagged),
      false_alarms: sum((r) => r.score.false_alarms.length),
      other: sum((r) => r.score.other.length),
      dropped: sum((r) => r.check.dropped.length),
      failed: sum((r) => (r.check.method === "agent" ? 0 : 1)),
      uncertain: sum((r) => r.check.uncertain.length),
      ms: sum((r) => r.check.ms),
      tokens: { prompt: sum((r) => r.check.tokens.prompt), output: sum((r) => r.check.tokens.output) },
    },
  };
}
