// Singapore contract review agent: checks the clauses of a contract against GLD's Singapore
// knowledge base (employment, CPF and payroll, personal data, work passes). It adds to the
// rule-based contract review (playbooks); it never replaces it.
//
// How it works (a fixed workflow rather than a free-roaming agent, because a model asked to
// review a whole contract at once checked a few clauses and stopped):
//   1. code splits the contract into clauses and searches the knowledge base for each clause;
//   2. for every clause with likely provisions, one small model call compares the clause with
//      those provisions' rules (the calls run a few at a time);
//   3. code checks every finding before it is used:
//      - the quote must be the clause's own words (case, spacing and quote marks ignored), so a
//        finding always points at text that is really in the contract;
//      - the provision must be one of the candidates shown for that clause, and in force;
//      - severity is high, medium or low; one finding per clause and provision.
// Findings that fail are dropped and counted. The legal rule shown with a finding is the
// knowledge base's own text, not the model's. The model sees only the contract and the
// knowledge base. If every call fails, the review is the rule-based one alone and says so.

import { splitClauses, type Clause } from "../../draft_review/index.js";
import { loadSgKnowledge, searchSgKnowledge, type SgProvision } from "../knowledge/sg_kb.js";
import type { ChatFn } from "../ollama.js";
import { numberChecks, type NumberCheck } from "./contract_numbers.js";
import { runAgent, type AgentRun, type AgentStep } from "./loop.js";
import { agentModelFromEnv, envInt } from "./model_env.js";
import { textSearch } from "./sg_research.js";

export const CONTRACT_AGENT_MAX_FINDINGS = 12;
const CLAUSE_LIMIT = 3_000;
const MAX_CLAUSES = 60;
const CANDIDATES_PER_CLAUSE = 4;
const RULE_CHARS = 450;
/**
 * Provisions whose rule asks for a lawyer's judgement rather than setting a number or a ban: a
 * "must_check" verdict is reported only for these (elsewhere the model over-used it in testing).
 */
/** The model refers to rules as R1, R2, ...: customers see the rule's title instead. */
export function plainLabels(text: string, byRef: Map<string, { title: string }>): string {
  return text.replace(/\b(?:rule\s+)?(R\d{1,2})\b/gi, (m, r: string) => {
    const p = byRef.get(r.toUpperCase());
    return p ? `the rule "${p.title}"` : m;
  });
}

export const MUST_CHECK_PROVISIONS = new Set(["restrictive-covenants-status"]);

export type ContractSeverity = "high" | "medium" | "low";

export interface ContractFinding {
  /** The clause as labelled in the contract ("5", "5.2"), or its position ("c3") if unnumbered. */
  clause: string;
  heading: string | null;
  /** The clause's own words the finding is about. */
  quote: string;
  provision_id: string;
  provision_title: string;
  basis: string;
  url: string;
  /** The provision's rule as written in the knowledge base. */
  rule: string;
  severity: ContractSeverity;
  /** The model's one-line explanation of the conflict. */
  issue: string;
  /** "code": a figure in the clause compared with the knowledge base's figure; "model": the model's judgement. */
  checked_by?: "code" | "model";
}

export interface ContractCheck {
  findings: ContractFinding[];
  method: "agent" | "none";
  engine: string | null;
  /** Why some or all clause checks did not run to the end. */
  fallback_reason: string | null;
  /** Findings the model proposed that failed the checks, with the reason. */
  dropped: string[];
  /** Conflicts the model was not sure of (medium or low): kept for review and testing, not shown to customers. */
  uncertain: ContractFinding[];
  clauses: number;
  /** Clauses sent to the model (those with likely provisions). */
  checked: number;
  steps: AgentStep[];
  ms: number;
  tokens: { prompt: number; output: number };
}

export type ContractChecker = (input: { text: string; contract_type: string; title?: string | null }, now: Date) => Promise<ContractCheck>;

const SYSTEM = `You check one clause of a contract governed by Singapore law against rules from a Singapore legal knowledge base. The rules are labelled R1, R2 and so on. You do not advise anyone; you point out problems for a lawyer to check.

Give one verdict for EVERY rule (R1, R2, ...). For each, first write clause_says (what the clause says on the rule's topic, at most 15 words, with the numbers) and rule_requires (what the rule requires, at most 15 words, with the numbers). Then the verdict:
- "conflict": the clause sets a term worse for the protected person than the rule allows: fewer days than the minimum, later payment than the latest allowed, a lower rate, a larger deduction, a lower age, notice that differs between the two sides, or a practice the rule forbids.
- "must_check": the rule says this kind of clause must be checked by a lawyer (for example a restraint of trade or non-compete must be reasonable).
- "complies": the clause meets the rule or gives more than the minimum (more leave, earlier payment, higher pay, equal notice). Use this even if whether the rule applies depends on facts.
- "not_relevant": the clause does not set a term on the rule's topic. A clause that does not mention the topic is not_relevant, never a conflict.

For each conflict or must_check, also give: quote (copy the clause's exact words that cause the problem), severity (high: breaks a mandatory rule if the rule applies; medium: may break it depending on facts, or must be checked; low: minor), issue (one sentence). Judge only the words of this clause. Do not assume facts the clause does not state (for example a salary, a work pass or a sector mentioned elsewhere): if the clause does not itself set a term on the rule's topic, the verdict is not_relevant. If the clause sets such a term but whether the rule applies depends on facts it does not state, use medium and say what it depends on.`;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

export const labelOf = (c: Clause) => c.number ?? c.id;

/** The provisions most likely to apply to a clause: keyword and plain-text search, interleaved. */
export function clauseCandidates(c: Clause, usable: SgProvision[], now: Date): SgProvision[] {
  const q = c.text.slice(0, 1_500);
  const kw = searchSgKnowledge(q, now, CANDIDATES_PER_CLAUSE).map((m) => m.provision);
  const tx = textSearch(q, usable, CANDIDATES_PER_CLAUSE);
  const found: SgProvision[] = [];
  for (let i = 0; i < CANDIDATES_PER_CLAUSE; i++) for (const p of [kw[i], tx[i]]) if (p && !found.some((x) => x.id === p.id)) found.push(p);
  return found.slice(0, CANDIDATES_PER_CLAUSE);
}

/** Runs fn over items, at most `limit` at a time, keeping order. */
async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/** A clause whose likely rules were all decided by code needs no model call. */
const NO_MODEL: AgentRun<ContractFinding[]> = { value: [], stop: "finished", error: null, steps: [], turns: 0, ms: 0, tokens: { prompt: 0, output: 0 } };

function codeFinding(clause: string, heading: string | null, n: NumberCheck): ContractFinding {
  const p = n.provision;
  return { clause, heading, quote: n.quote, provision_id: p.id, provision_title: p.title, basis: p.basis, url: p.url, rule: p.rule, severity: "high", issue: n.issue, checked_by: "code" };
}

export function sgContractAgent(o: { chat: ChatFn; engine: string; concurrency?: number; maxTurns?: number; timeoutMs?: number; clock?: () => number }): ContractChecker {
  const clock = o.clock ?? Date.now;
  return async (input, now) => {
    const start = clock();
    const usable = loadSgKnowledge(now).provisions.filter((p) => p.status !== "expired");
    const all = splitClauses(input.text);
    const clauses = all.slice(0, MAX_CLAUSES);
    // Only the clause itself is shown (not the rest of the contract): with an outline, the model
    // borrowed facts from other clauses and flagged clauses that set no such term.
    const head = `Contract${input.title ? ` "${input.title.slice(0, 200)}"` : ""} (type: ${input.contract_type}).`;
    // In employment contracts, code decides the rules whose figures it can compare (contract_numbers.ts);
    // the model is asked only about the other likely rules.
    const employment = input.contract_type === "employment";
    const work = clauses
      .map((c) => {
        const nums = employment ? numberChecks(c.text, usable, now) : [];
        const decided = new Set(nums.map((n) => n.provision.id));
        return { c, nums, cands: clauseCandidates(c, usable, now).filter((p) => !decided.has(p.id)) };
      })
      .filter((w) => (w.cands.length || w.nums.length) && w.c.text.trim().length >= 15);

    const results = await pool(work, o.concurrency ?? 4, async ({ c, cands, nums }) => {
      const label = labelOf(c);
      const conflicts = nums.filter((n) => n.verdict === "conflict");
      const code = conflicts.map((n) => codeFinding(label, c.heading, n));
      const covered = conflicts.flatMap((n) => n.covers ?? [n.quote]);
      const steps = nums.map((n): AgentStep => ({ turn: 0, tool: "number_check", args: { provision_id: n.provision.id }, result: `${n.verdict}: ${n.issue}`, ok: true, ms: 0 }));
      if (!cands.length) return { label, code, covered, steps, run: NO_MODEL, dropped: [] as string[], uncertain: [] as ContractFinding[] };
      // Rules are shown as R1, R2, ... (models confused long ids with clause numbers); code maps them back.
      const byRef = new Map(cands.map((p, i) => [`R${i + 1}`, p]));
      const resolve = (v: unknown) => {
        const k = String(v ?? "").trim().toUpperCase().replace(/^RULE\s*/, "R");
        return byRef.get(k) ?? cands.find((p) => p.id === String(v ?? "").trim()) ?? null;
      };
      const text = c.text.length > CLAUSE_LIMIT ? `${c.text.slice(0, CLAUSE_LIMIT)}…` : c.text;
      const rules = cands.map((p, i) => `R${i + 1}. ${p.title}: ${p.rule.length > RULE_CHARS ? `${p.rule.slice(0, RULE_CHARS)}…` : p.rule}`).join("\n");
      let dropped: string[] = [];
      let uncertain: ContractFinding[] = [];
      const run = await runAgent<ContractFinding[]>({
        chat: o.chat,
        system: SYSTEM,
        user: `${head}\n\nClause to check:\n[${label}] ${text}\n\nRules from the knowledge base that may apply:\n${rules}`,
        tools: [],
        finish: {
          description: "Give a verdict for every rule shown.",
          parameters: {
            type: "object",
            properties: {
              verdicts: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    rule: { type: "string", description: "R1, R2, ..." },
                    clause_says: { type: "string" },
                    rule_requires: { type: "string" },
                    verdict: { type: "string", enum: ["conflict", "must_check", "complies", "not_relevant"] },
                    quote: { type: "string" },
                    severity: { type: "string", enum: ["high", "medium", "low"] },
                    issue: { type: "string" },
                  },
                  required: ["rule", "clause_says", "rule_requires", "verdict"],
                },
              },
            },
            required: ["verdicts"],
          },
          accept: (args) => {
            const all = args.verdicts ?? args.findings;
            if (!Array.isArray(all)) return { ok: false, error: "verdicts must be a list with one verdict for each rule shown." };
            const given = new Set(all.map((v) => resolve((v as Record<string, unknown>)?.rule ?? (v as Record<string, unknown>)?.provision_id)?.id));
            const missing = [...byRef].filter(([, p]) => !given.has(p.id)).map(([r]) => r);
            if (missing.length) return { ok: false, error: `Give a verdict for every rule shown; missing: ${missing.join(", ")}.` };
            // Only conflicts and must-checks become findings (an entry without a verdict counts as one).
            const raw = all.filter((v) => {
              const verdict = String((v as Record<string, unknown>)?.verdict ?? "conflict").trim().toLowerCase();
              return verdict === "conflict" || verdict === "must_check";
            });
            const ok: ContractFinding[] = [];
            const unsure: ContractFinding[] = [];
            const errors: string[] = [];
            for (const [i, item] of raw.slice(0, 6).entries()) {
              const f = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
              const quote = String(f.quote ?? "").trim().replace(/^["“']|["”']$/g, "");
              const p = resolve(f.rule ?? f.provision_id);
              const pid = p?.id ?? String(f.rule ?? f.provision_id ?? "").trim();
              const severity = String(f.severity ?? "").trim().toLowerCase();
              const issue = String(f.issue ?? "").replace(/\s+/g, " ").trim();
              const why =
                quote.length < 8 || quote.length > 400
                  ? "quote must be 8 to 400 characters"
                  : !norm(c.text).includes(norm(quote))
                    ? `quote is not the exact words of clause ${label}`
                    : !p
                      ? `rule "${pid}" is not one of the rules shown`
                      : !["high", "medium", "low"].includes(severity)
                        ? "severity must be high, medium or low"
                        : issue.length < 10
                          ? "issue must be a sentence"
                          : ok.some((x) => x.provision_id === pid)
                            ? "duplicate"
                            : null;
              if (why) {
                errors.push(`clause ${label}, finding ${i + 1}: ${why}`);
                continue;
              }
              const verdict = String(f.verdict ?? "conflict").trim().toLowerCase();
              const finding: ContractFinding = { clause: label, heading: c.heading, quote, provision_id: p!.id, provision_title: p!.title, basis: p!.basis, url: p!.url, rule: p!.rule, severity: verdict === "must_check" ? "medium" : (severity as ContractSeverity), issue: plainLabels(issue, byRef).slice(0, 400), checked_by: "model" };
              // Reported: clear conflicts (high) and clauses the rule says a lawyer must check.
              // Conflicts the model marks medium or low were mostly false alarms in testing: held back.
              if (verdict === "must_check" ? MUST_CHECK_PROVISIONS.has(p!.id) : severity === "high") ok.push(finding);
              else unsure.push(finding);
            }
            // Everything proposed was invalid: ask again. Otherwise keep the valid ones.
            if (raw.length && !ok.length && !unsure.length) return { ok: false, error: `No finding passed the checks: ${errors.join("; ")}. Fix them or call finish with an empty list.` };
            dropped = errors;
            uncertain = unsure;
            return { ok: true, value: ok };
          },
        },
        maxTurns: o.maxTurns ?? 2,
        timeoutMs: o.timeoutMs ?? 60_000,
        ...(o.clock ? { clock: o.clock } : {}),
      });
      return { label, code, covered, steps, run, dropped, uncertain };
    });

    const findings: ContractFinding[] = [];
    const dropped: string[] = [];
    const uncertain: ContractFinding[] = [];
    const steps: AgentStep[] = [];
    const tokens = { prompt: 0, output: 0 };
    const failed: string[] = [];
    for (const r of results) {
      findings.push(...r.code);
      steps.push(...r.steps.map((s) => ({ ...s, tool: `${s.tool} [clause ${r.label}]` })));
      tokens.prompt += r.run.tokens.prompt;
      tokens.output += r.run.tokens.output;
      for (const s of r.run.steps) steps.push({ ...s, tool: `${s.tool} [clause ${r.label}]` });
      if (r.run.stop === "finished" && r.run.value) {
        // A model finding that quotes a sentence on which code already found a figure breaking a rule
        // is held back: on UAT the model added a second, wrongly reasoned finding to such a sentence
        // (a CPF rule for senior workers cited against a retirement age). Findings on other sentences stay.
        for (const f of r.run.value) (r.covered.some((s) => norm(s).includes(norm(f.quote)) || norm(f.quote).includes(norm(s))) ? uncertain : findings).push(f);
        dropped.push(...r.dropped);
        uncertain.push(...r.uncertain);
      } else failed.push(`${r.label} (${r.run.stop}${r.run.error ? `: ${r.run.error}` : ""})`);
    }
    const rank: Record<ContractSeverity, number> = { high: 3, medium: 2, low: 1 };
    const kept = findings.sort((a, b) => rank[b.severity] - rank[a.severity]).slice(0, CONTRACT_AGENT_MAX_FINDINGS);
    const base = { engine: o.engine, clauses: all.length, checked: work.length, steps, ms: clock() - start, tokens, dropped, uncertain };
    const notes = [
      ...(all.length > MAX_CLAUSES ? [`only the first ${MAX_CLAUSES} of ${all.length} clauses were checked`] : []),
      ...(failed.length ? [`the check of clause${failed.length === 1 ? "" : "s"} ${failed.join(", ")} did not finish`] : []),
    ];
    if (work.length && failed.length === work.length && !findings.length)
      return { ...base, findings: [], dropped: [], uncertain: [], method: "none", fallback_reason: `The contract review agent did not finish any clause check (${failed.join(", ")}), so only the rule-based review was used.` };
    return { ...base, findings: kept, method: "agent", fallback_reason: notes.length ? `Partial check: ${notes.join("; ")}.` : null };
  };
}

/**
 * The contract agent chosen by the environment (model settings: see model_env.ts):
 *   GLD_CONTRACT_AGENT            "off" (default), "ollama" or "bedrock"
 *   GLD_CONTRACT_AGENT_PARALLEL   clause checks at a time, 1-8, default 4
 *   GLD_CONTRACT_AGENT_TIMEOUT_S  per clause, 10-300, default 60
 */
export function contractAgentFromEnv(env: NodeJS.ProcessEnv): { checker: ContractChecker; label: string } | null {
  const model = agentModelFromEnv(env, "GLD_CONTRACT_AGENT", { maxTokens: 2048 });
  if (!model) return null;
  const concurrency = envInt(env, "GLD_CONTRACT_AGENT_PARALLEL", 4, 1, 8);
  const timeoutMs = envInt(env, "GLD_CONTRACT_AGENT_TIMEOUT_S", 60, 10, 300) * 1000;
  return { checker: sgContractAgent({ chat: model.chat, engine: model.engine, concurrency, timeoutMs }), label: model.label };
}
