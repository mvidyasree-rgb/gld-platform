// Contract review: splits a contract into clauses and checks them against playbook
// and local-law rules. Deterministic and offline; an AI reviewer could be layered on
// later behind the same ContractReviewResult shape.

import { normalizeCountry, sameCountry } from "./countries.js";
import { parseOrThrow } from "./errors.js";
import { BUILTIN_LOCAL_LAW_RULES } from "./local_law.js";
import { BASELINE_RISK_RULES } from "./playbooks.js";
import {
  ContractReviewInputSchema,
  SEVERITY_ORDER,
  type Clause,
  type ContractReviewInput,
  type ContractReviewResult,
  type ContractType,
  type Finding,
  type PlaybookRule,
  type Recommendation,
  type RiskSummary,
  type RiskyClause,
  type Severity,
  type SuggestedRedline,
} from "./schemas.js";

export const REVIEW_DISCLAIMER =
  "Automated review against playbook and selected local-law rules. It flags likely issues but can miss problems " +
  "phrased differently and is not legal advice. Have the legal team review before signing.";

const SEVERITY_WEIGHT: Record<Severity, number> = { low: 5, medium: 15, high: 30, critical: 50 };

const HEADING_LINE =
  /^\s*(?:(?:section|clause|article|§)\s*(\d+(?:\.\d+)*)[.):]?|(\d+(?:\.\d+)+)[.)]?|(\d+)[.)])\s+(.+)$/i;

/**
 * Splits contract text into clauses at numbered headings ("1.", "2.3", "Section 4", "§ 5").
 * Text before the first heading becomes an unnumbered clause. Without any numbering,
 * paragraphs separated by blank lines become clauses.
 */
export function splitClauses(text: string): Clause[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Array<{ number: string | null; heading: string | null; lines: string[] }> = [];
  let current: (typeof blocks)[number] = { number: null, heading: null, lines: [] };

  for (const line of lines) {
    const m = HEADING_LINE.exec(line);
    if (m) {
      blocks.push(current);
      const rest = m[4]!.trim();
      const isHeading = rest.length <= 80 && !/[.;:]$/.test(rest);
      current = { number: m[1] ?? m[2] ?? m[3]!, heading: isHeading ? rest : null, lines: [rest] };
    } else {
      current.lines.push(line);
    }
  }
  blocks.push(current);

  let numbered = blocks.filter((b) => b.lines.join("").trim());
  if (!numbered.some((b) => b.number)) {
    numbered = text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => ({ number: null, heading: null, lines: [p] }));
  }
  return numbered.map((b, i) => ({
    id: `c${i + 1}`,
    number: b.number,
    heading: b.heading,
    text: b.lines.join("\n").trim(),
  }));
}

const compile = (src: string, flags = "i") => new RegExp(src, flags);
const firstMatch = (patterns: string[], text: string) => {
  for (const p of patterns) {
    const m = compile(p).exec(text);
    if (m) return m;
  }
  return null;
};

function excerptAround(text: string, index: number, length: number, radius = 90): string {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

const clauseLabel = (c: Clause) => (c.number ? `Clause ${c.number}` : c.heading ? `"${c.heading}"` : "The preamble");

export function ruleApplies(rule: PlaybookRule, contractType: ContractType, country: string): boolean {
  if (rule.applies_to && !rule.applies_to.includes(contractType)) return false;
  if (rule.countries && !rule.countries.some((c) => sameCountry(c, country))) return false;
  return true;
}

type Hit = { clause: Clause | null; excerpt: string | null; issue: string };

/** Evaluates one rule against all clauses; returns zero or more hits. */
export function evaluateRule(rule: PlaybookRule, clauses: Clause[]): Hit[] {
  const check = rule.check;
  switch (check.kind) {
    case "prohibited": {
      const hits: Hit[] = [];
      for (const clause of clauses) {
        const m = firstMatch(check.patterns, clause.text);
        if (!m || firstMatch(check.unless, clause.text)) continue;
        hits.push({
          clause,
          excerpt: excerptAround(clause.text, m.index, m[0].length),
          issue: `${clauseLabel(clause)} contains "${m[0].trim()}".`,
        });
      }
      return hits;
    }
    case "all_of": {
      const hits: Hit[] = [];
      for (const clause of clauses) {
        // All groups must match in the same sentence, so unrelated sentences of a long clause (or of a
        // contract with no numbered headings, which is one clause) don't combine; `unless` is read there too.
        let offset = 0;
        for (const sentence of clause.text.split(/(?<=[.!?;])\s+(?=[A-Z0-9("“])/)) {
          const at = clause.text.indexOf(sentence, offset);
          offset = at + sentence.length;
          const ms = check.groups.map((g) => firstMatch(g, sentence));
          if (ms.some((m) => !m) || firstMatch(check.unless, sentence)) continue;
          const first = ms.reduce((a, b) => (b!.index < a!.index ? b : a))!;
          const last = ms.reduce((a, b) => (b!.index + b![0].length > a!.index + a![0].length ? b : a))!;
          hits.push({
            clause,
            excerpt: excerptAround(clause.text, at + first.index, last.index + last[0].length - first.index, 60),
            issue: `${clauseLabel(clause)} contains ${ms.map((m) => `"${m![0].trim()}"`).join(" and ")}.`,
          });
          break; // one finding per clause
        }
      }
      return hits;
    }
    case "required": {
      if (clauses.some((c) => firstMatch(check.patterns, c.text))) return [];
      return [{ clause: null, excerpt: null, issue: "No clause in the contract meets this requirement." }];
    }
    case "required_if": {
      const trigger = clauses.find((c) => firstMatch(check.when, c.text));
      if (!trigger || clauses.some((c) => firstMatch(check.patterns, c.text))) return [];
      const m = firstMatch(check.when, trigger.text)!;
      return [
        {
          clause: null,
          excerpt: excerptAround(trigger.text, m.index, m[0].length),
          issue: `${clauseLabel(trigger)} refers to "${m[0].trim()}", but no clause provides the required terms.`,
        },
      ];
    }
    case "numeric_limit": {
      const hits: Hit[] = [];
      const unit = check.unit ? ` ${check.unit}` : "";
      for (const clause of clauses) {
        if (!firstMatch(check.clause_patterns, clause.text)) continue;
        for (const m of clause.text.matchAll(compile(check.value_pattern, "gi"))) {
          const value = Number(m[1]?.replace(/[,\s]/g, ""));
          if (!Number.isFinite(value)) continue;
          const tooLow = check.min !== undefined && value < check.min;
          const tooHigh = check.max !== undefined && value > check.max;
          if (!tooLow && !tooHigh) continue;
          hits.push({
            clause,
            excerpt: excerptAround(clause.text, m.index!, m[0].length),
            issue: `${clauseLabel(clause)} sets ${value}${unit}; the playbook requires ${
              tooLow ? `at least ${check.min}` : `at most ${check.max}`
            }${unit}.`,
          });
          break; // one finding per clause
        }
      }
      return hits;
    }
  }
}

export function summarizeRisk(findings: Finding[]): RiskSummary {
  const counts: Record<Severity, number> = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const f of findings) counts[f.severity]++;
  const score = Math.min(100, findings.reduce((s, f) => s + SEVERITY_WEIGHT[f.severity], 0));
  const overall = findings.reduce<Severity | "none">(
    (worst, f) => (worst === "none" || SEVERITY_ORDER[f.severity] > SEVERITY_ORDER[worst] ? f.severity : worst),
    "none",
  );

  // Never "sign": an empty result means the rules recognised nothing, not that the contract is safe.
  // Any finding, even a low one, is something to raise before signing.
  const recommendation: Recommendation =
    counts.critical > 0 || counts.high >= 3 ? "escalate_to_counsel" : findings.length > 0 ? "negotiate" : "no_issues_detected";

  const top_issues = [...findings]
    .sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity])
    .slice(0, 5)
    .map((f) => `${f.severity.toUpperCase()}: ${f.title}${f.clause_number ? ` (clause ${f.clause_number})` : f.clause_id ? "" : " (missing)"}`);

  const breakdown = (["critical", "high", "medium", "low"] as const)
    .filter((s) => counts[s])
    .map((s) => `${counts[s]} ${s}`)
    .join(", ");
  const advice: Record<Recommendation, string> = {
    no_issues_detected: "This is not a full review: have an attorney read the contract before signing.",
    negotiate: "Negotiate the flagged clauses using the suggested redlines before signing.",
    escalate_to_counsel: "Escalate to legal counsel before negotiating or signing.",
  };
  const text =
    findings.length === 0
      ? `The automatic checks found no issues they recognise. ${advice.no_issues_detected}`
      : `${findings.length} issue${findings.length === 1 ? "" : "s"} found (${breakdown}). ${advice[recommendation]}`;

  return { overall, score, counts, recommendation, top_issues, text };
}

/** Reviews a contract against the playbook and (by default) built-in local-law rules for its country. */
export function reviewContract(input: ContractReviewInput): ContractReviewResult {
  const data = parseOrThrow(ContractReviewInputSchema, input, "contract review input");
  const country = normalizeCountry(data.country);
  const clauses = splitClauses(data.text);

  const rules: Array<{ rule: PlaybookRule; source: Finding["source"] }> = [
    ...data.playbook.rules.map((rule) => ({ rule, source: "playbook" as const })),
    ...(data.use_baseline_checks ? BASELINE_RISK_RULES : []).map((rule) => ({ rule, source: "baseline" as const })),
    ...(data.use_local_law ? BUILTIN_LOCAL_LAW_RULES : []).map((rule) => ({ rule, source: "local_law" as const })),
    ...data.local_law_rules.map((rule) => ({ rule, source: "local_law" as const })),
  ].filter(({ rule }) => ruleApplies(rule, data.contract_type, country));

  const findings: Finding[] = [];
  const redlines: SuggestedRedline[] = [];
  for (const { rule, source } of rules) {
    for (const hit of evaluateRule(rule, clauses)) {
      const finding: Finding = {
        id: `F${findings.length + 1}`,
        rule_id: rule.id,
        source,
        title: rule.title,
        category: rule.category,
        severity: rule.severity,
        clause_id: hit.clause?.id ?? null,
        clause_number: hit.clause?.number ?? null,
        excerpt: hit.excerpt,
        issue: hit.issue,
        guidance: rule.guidance,
      };
      findings.push(finding);

      if (rule.redline) {
        // A "replace" with nothing to replace (missing clause) becomes an insert.
        const action = !hit.clause && rule.redline.action !== "insert" ? "insert" : rule.redline.action;
        redlines.push({
          finding_id: finding.id,
          clause_id: finding.clause_id,
          clause_number: finding.clause_number,
          action,
          original_text: action === "insert" ? null : (hit.clause?.text ?? null),
          proposed_text: action === "delete" ? "" : (rule.redline.text ?? ""),
          rationale: rule.redline.rationale,
        });
      }
    }
  }

  const byClause = new Map<string, RiskyClause>();
  for (const f of findings) {
    if (!f.clause_id) continue;
    const clause = clauses.find((c) => c.id === f.clause_id)!;
    const entry = byClause.get(f.clause_id) ?? {
      clause_id: clause.id,
      number: clause.number,
      heading: clause.heading,
      excerpt: clause.text.length > 240 ? `${clause.text.slice(0, 240).trim()}…` : clause.text,
      severity: f.severity,
      finding_ids: [],
    };
    entry.finding_ids.push(f.id);
    if (SEVERITY_ORDER[f.severity] > SEVERITY_ORDER[entry.severity]) entry.severity = f.severity;
    byClause.set(f.clause_id, entry);
  }
  const risky_clauses = [...byClause.values()].sort(
    (a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] || a.clause_id.localeCompare(b.clause_id, undefined, { numeric: true }),
  );

  return {
    title: data.title ?? null,
    country,
    contract_type: data.contract_type,
    counterparty: data.counterparty ?? null,
    clauses_reviewed: clauses.length,
    rules_applied: rules.map(({ rule }) => rule.id),
    findings,
    risky_clauses,
    suggested_redlines: redlines,
    risk_summary: summarizeRisk(findings),
    context: data.context ?? null,
    disclaimer: REVIEW_DISCLAIMER,
  };
}
