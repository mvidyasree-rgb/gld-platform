// Scoring for the Singapore source-finding test set (src/gld/agents/eval/sg_questions.json), used by
// scripts/gld-agent-eval.ts and the tests. A question is a hit when at least one expected provision
// is cited (or, for a question the knowledge base does not cover, when nothing is cited); full when
// every expected provision is cited; picks outside expect and also_ok are counted as off-topic.

import { readFileSync } from "node:fs";
import { loadSgKnowledge } from "../knowledge/sg_kb.js";
import type { KnowledgeRetriever } from "./sg_research.js";

export interface EvalQuestion {
  id: string;
  topic: string;
  q: string;
  expect: string[];
  also_ok: string[];
  /** Where the question came from: the fixed set, or a lawyer-approved learned case. */
  source?: "fixed" | "learned";
}

export interface EvalResult {
  id: string;
  topic: string;
  q: string;
  picked: string[];
  hit: boolean;
  full: boolean;
  off_topic: string[];
  method: "agent" | "keyword";
  fallback_reason: string | null;
  ms: number;
  tokens: { prompt: number; output: number };
}

export interface EvalSummary {
  questions: number;
  hits: number;
  full: number;
  off_topic_picks: number;
  /** Questions answered by the keyword search because the agent did not finish. */
  fallbacks: number;
  ms: number;
  tokens: { prompt: number; output: number };
  by_topic: Record<string, { questions: number; hits: number }>;
}

const FILE = new URL("./eval/sg_questions.json", import.meta.url);

/** The fixed test set, checked against the knowledge base: every id must exist and not be expired. */
export function loadEvalQuestions(now: Date, file: URL | string = FILE): EvalQuestion[] {
  const raw = JSON.parse(readFileSync(file, "utf8")) as { questions: EvalQuestion[] };
  const ids = new Set(loadSgKnowledge(now).provisions.filter((p) => p.status !== "expired").map((p) => p.id));
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const q of raw.questions) {
    if (seen.has(q.id)) problems.push(`duplicate question id ${q.id}`);
    seen.add(q.id);
    for (const id of [...q.expect, ...q.also_ok]) if (!ids.has(id)) problems.push(`${q.id}: unknown or expired provision ${id}`);
    for (const id of q.also_ok) if (q.expect.includes(id)) problems.push(`${q.id}: ${id} is in both expect and also_ok`);
  }
  if (problems.length) throw new Error(`The test set does not match the knowledge base:\n${problems.join("\n")}`);
  return raw.questions.map((q) => ({ ...q, source: q.source ?? "fixed" }));
}

export function scorePicks(q: Pick<EvalQuestion, "expect" | "also_ok">, picked: string[]): { hit: boolean; full: boolean; off_topic: string[] } {
  const ok = new Set([...q.expect, ...q.also_ok]);
  const off_topic = picked.filter((id) => !ok.has(id));
  if (!q.expect.length) return { hit: picked.length === 0, full: picked.length === 0, off_topic };
  return { hit: q.expect.some((id) => picked.includes(id)), full: q.expect.every((id) => picked.includes(id)), off_topic };
}

export async function runEval(retriever: KnowledgeRetriever, questions: EvalQuestion[], now: Date, onResult?: (r: EvalResult) => void): Promise<{ results: EvalResult[]; summary: EvalSummary }> {
  const results: EvalResult[] = [];
  for (const q of questions) {
    const r = await retriever(q.q, now);
    const picked = r.matches.map((m) => m.provision.id);
    const res: EvalResult = { id: q.id, topic: q.topic, q: q.q, picked, ...scorePicks(q, picked), method: r.method, fallback_reason: r.fallback_reason, ms: r.ms, tokens: r.tokens };
    results.push(res);
    onResult?.(res);
  }
  return { results, summary: summarise(results) };
}

export function summarise(results: EvalResult[]): EvalSummary {
  const by_topic: EvalSummary["by_topic"] = {};
  for (const r of results) {
    const t = (by_topic[r.topic] ??= { questions: 0, hits: 0 });
    t.questions++;
    if (r.hit) t.hits++;
  }
  return {
    questions: results.length,
    hits: results.filter((r) => r.hit).length,
    full: results.filter((r) => r.full).length,
    off_topic_picks: results.reduce((n, r) => n + r.off_topic.length, 0),
    fallbacks: results.filter((r) => r.fallback_reason).length,
    ms: results.reduce((n, r) => n + r.ms, 0),
    tokens: { prompt: results.reduce((n, r) => n + r.tokens.prompt, 0), output: results.reduce((n, r) => n + r.tokens.output, 0) },
    by_topic,
  };
}
