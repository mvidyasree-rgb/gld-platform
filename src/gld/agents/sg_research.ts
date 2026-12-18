// Singapore research agent: finds the knowledge-base provisions relevant to a customer's question.
// The model (open-weight, run by Ollama on a machine GLD controls) only chooses: it searches the
// knowledge base in its own words, may read a provision in full, and returns the ids it judges
// relevant. It never writes legal content for the customer.
//
// Safety:
//   - tools are read-only and see only the knowledge base (no customer data beyond the question);
//   - a chosen id is accepted only if it exists and one of this run's searches or reads returned it;
//   - turn and time limits; on any failure the keyword search is used instead, and the answer says
//     which method found its sources;
//   - expired provisions are never offered, as in the keyword search.

import { RuntimeConfigError } from "../runtime.js";
import { loadSgKnowledge, searchSgKnowledge, type SgMatch, type SgProvision } from "../knowledge/sg_kb.js";
import { DEFAULT_OLLAMA_MODEL, DEFAULT_OLLAMA_URL, ollamaChat, type ChatFn } from "../ollama.js";
import { bedrockChat, DEFAULT_BEDROCK_MODEL, DEFAULT_BEDROCK_REGION } from "../bedrock.js";
import { runAgent, type AgentRun, type AgentStep, type AgentTool } from "./loop.js";

export const SG_AGENT_MAX_PICKS = 5;
const RESULTS_PER_SEARCH = 8;

/** How the Singapore sources of an answer were found. */
export interface KnowledgeRetrieval {
  matches: SgMatch[];
  method: "agent" | "keyword";
  /** The model that chose, for the agent method. */
  engine: string | null;
  /** Why the keyword search was used although the agent is on. */
  fallback_reason: string | null;
  stop: AgentRun<unknown>["stop"] | null;
  steps: AgentStep[];
  ms: number;
  /** Model tokens read and written by the agent (for cost); zero for the keyword search. */
  tokens: { prompt: number; output: number };
}
export type KnowledgeRetriever = (text: string, now: Date) => Promise<KnowledgeRetrieval>;

/** The keyword search on its own (the agent is off). */
export const keywordRetriever: KnowledgeRetriever = async (text, now) => ({ matches: searchSgKnowledge(text, now), method: "keyword", engine: null, fallback_reason: null, stop: null, steps: [], ms: 0, tokens: { prompt: 0, output: 0 } });

const STOP = new Set("the and for with that this what when where which who how can does must should would will may are was were has have had not but our your their its from into about under over than then they them you any all per its there here been being also only such very more most some other".split(" "));
/** Folds simple English word forms together: dismissed/dismissing/dismiss, policies/policy, days/day. */
export function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 6 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** The informative words of a text (lower case, no stop words, simple word-form folding). */
export const terms = (q: string): string[] => [...new Set(q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map(stem))];

/**
 * Plain-word search over titles, keywords and rule text, for questions phrased unlike the keywords.
 * Rare words count more than common ones (inverse document frequency), so "unfair" outweighs
 * "employee", which appears in most provisions.
 */
export function textSearch(query: string, provisions: SgProvision[], limit = RESULTS_PER_SEARCH): SgProvision[] {
  const ts = terms(query);
  if (!ts.length) return [];
  const docs = provisions
    .filter((p) => p.status !== "expired")
    .map((p) => ({ p, title: p.title.toLowerCase(), kw: p.keywords.join(" ").toLowerCase(), rule: p.rule.toLowerCase() }));
  const idf = new Map(ts.map((t) => [t, Math.log((docs.length + 1) / (1 + docs.filter((d) => d.title.includes(t) || d.kw.includes(t) || d.rule.includes(t)).length))]));
  const scored = docs
    .map((d) => {
      const score = ts.reduce((s, t) => s + idf.get(t)! * ((d.title.includes(t) ? 3 : 0) + (d.kw.includes(t) ? 2 : 0) + (d.rule.includes(t) ? 1 : 0)), 0);
      return { p: d.p, score };
    })
    .filter((x) => x.score > 0);
  return scored.sort((a, b) => b.score - a.score || a.p.id.localeCompare(b.p.id)).slice(0, limit).map((x) => x.p);
}

const SYSTEM = `You help a legal service find which provisions of its Singapore knowledge base are relevant to a customer's question. You do not answer the question yourself.

How to work:
1. Call search with a few legal keywords. Searching 2 or 3 times with different wording is good (for example "notice period termination", then "resignation notice"). Customers write in everyday words: also search the legal terms for what they describe (for example "sacked" is dismissal; "pay cut" is a salary deduction; "boss reading my emails" is monitoring and personal data).
2. If a title is unclear, call read with its id to see the rule.
3. Call finish with the ids of the provisions that directly address the question, most relevant first, at most ${SG_AGENT_MAX_PICKS}. If none is relevant, call finish with an empty list.

Rules: use only ids that search or read returned, or that the lawyer-reviewed cases list. Never invent an id. A lawyer-reviewed case is guidance, not an answer: use it only if it really matches this question. Do not pick a provision only because it shares a word with the question.`;

/** A learned case shown to the agent: what lawyers found relevant for a similar question. */
export interface LearnedHint {
  summary: string;
  relevant: string[];
  not_relevant: string[];
}

export function sgResearchAgent(o: {
  chat: ChatFn;
  engine: string;
  maxTurns?: number;
  timeoutMs?: number;
  clock?: () => number;
  /** Similar cases lawyers reviewed; their provisions may be chosen like search results. */
  learned?: (question: string) => LearnedHint[];
}): KnowledgeRetriever {
  return async (question, now) => {
    const { provisions } = loadSgKnowledge(now);
    const usable = provisions.filter((p) => p.status !== "expired");
    const byId = new Map(usable.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const hints = (o.learned?.(question) ?? [])
      .map((h) => ({ ...h, relevant: h.relevant.filter((id) => byId.has(id)), not_relevant: h.not_relevant.filter((id) => byId.has(id)) }))
      .filter((h) => h.relevant.length || h.not_relevant.length);
    for (const h of hints) for (const id of [...h.relevant, ...h.not_relevant]) seen.add(id);
    const hintText = hints.length
      ? `\n\nSimilar questions reviewed by lawyers (guidance only: check each fits this question):\n${hints.map((h) => `- "${h.summary.slice(0, 300)}": relevant ${h.relevant.join(", ") || "(none)"}${h.not_relevant.length ? `; not relevant ${h.not_relevant.join(", ")}` : ""}`).join("\n")}`
      : "";
    const line = (p: SgProvision) => `${p.id} | ${p.title} | ${p.basis}`;

    const tools: AgentTool[] = [
      {
        name: "search",
        description: "Search the Singapore knowledge base. Give a few legal keywords. Returns up to 8 provisions as: id | title | legal basis.",
        parameters: { type: "object", properties: { query: { type: "string", description: "Legal keywords, e.g. 'notice period termination'" } }, required: ["query"] },
        run: (args) => {
          const q = String(args.query ?? "").slice(0, 200);
          if (!q.trim()) return "Give a query.";
          // Alternate the two searches so neither crowds the other out of the 8 results.
          const kwHits = searchSgKnowledge(q, now, RESULTS_PER_SEARCH).map((m) => m.provision);
          const textHits = textSearch(q, usable);
          const found: SgProvision[] = [];
          for (let i = 0; i < Math.max(kwHits.length, textHits.length); i++)
            for (const p of [kwHits[i], textHits[i]]) if (p && !found.some((f) => f.id === p.id)) found.push(p);
          const top = found.slice(0, RESULTS_PER_SEARCH);
          for (const p of top) seen.add(p.id);
          return top.length ? top.map(line).join("\n") : "No provision matched. Try other words.";
        },
      },
      {
        name: "read",
        description: "Read one provision in full: its rule, legal basis and status.",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        run: (args) => {
          const p = byId.get(String(args.id ?? ""));
          if (!p) return `No provision with id "${String(args.id ?? "")}". Use an id from search.`;
          seen.add(p.id);
          return `${p.id}: ${p.title}\nRule: ${p.rule}\nBasis: ${p.basis}\nStatus: ${p.status_note}`;
        },
      },
    ];

    const run = await runAgent<string[]>({
      chat: o.chat,
      system: SYSTEM,
      user: `Customer question:\n${question.slice(0, 2_000)}${hintText}`,
      tools,
      finish: {
        description: `Return the ids of the relevant provisions, most relevant first (at most ${SG_AGENT_MAX_PICKS}; an empty list if none is relevant).`,
        parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, reason: { type: "string" } }, required: ["ids"] },
        accept: (args) => {
          const raw = args.ids;
          if (!Array.isArray(raw)) return { ok: false, error: "ids must be a list of provision ids." };
          const ids = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
          if (ids.length > SG_AGENT_MAX_PICKS) return { ok: false, error: `Choose at most ${SG_AGENT_MAX_PICKS}.` };
          const unknown = ids.filter((id) => !byId.has(id));
          if (unknown.length) return { ok: false, error: `Unknown id(s): ${unknown.join(", ")}. Use only ids that search returned.` };
          const unseen = ids.filter((id) => !seen.has(id));
          if (unseen.length) return { ok: false, error: `Id(s) not returned by your searches: ${unseen.join(", ")}. Search first.` };
          return { ok: true, value: ids };
        },
      },
      maxTurns: o.maxTurns ?? 6,
      timeoutMs: o.timeoutMs ?? 120_000,
      ...(o.clock ? { clock: o.clock } : {}),
    });

    if (run.stop === "finished" && run.value) {
      // Rank as chosen; `matched` stays empty because the model, not a keyword, made the choice.
      const matches: SgMatch[] = run.value.map((id, i) => ({ provision: byId.get(id)!, score: run.value!.length - i, matched: [] }));
      return { matches, method: "agent", engine: o.engine, fallback_reason: null, stop: run.stop, steps: run.steps, ms: run.ms, tokens: run.tokens };
    }
    return { matches: searchSgKnowledge(question, now), method: "keyword", engine: o.engine, fallback_reason: `The research agent did not finish (${run.stop}${run.error ? `: ${run.error}` : ""}), so the keyword search was used.`, stop: run.stop, steps: run.steps, ms: run.ms, tokens: run.tokens };
  };
}

/**
 * The retriever chosen by the environment:
 *   GLD_RESEARCH_AGENT   "off" (default), "ollama" or "bedrock"
 *   GLD_OLLAMA_URL       default http://127.0.0.1:11434
 *   GLD_OLLAMA_MODEL     default qwen3:4b-instruct-2507-q4_K_M
 *   GLD_BEDROCK_REGION   default ap-south-1 (Mumbai)
 *   GLD_BEDROCK_MODEL    default qwen.qwen3-32b-v1:0
 *   GLD_AGENT_MAX_TURNS  1-12, default 6
 *   GLD_AGENT_TIMEOUT_S  10-600, default 120
 * Bedrock credentials come from the standard AWS settings (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY,
 * or a profile); use an AWS user allowed only bedrock:InvokeModel.
 */
export function researchAgentFromEnv(env: NodeJS.ProcessEnv, extra: { learned?: (question: string) => LearnedHint[] } = {}): { retriever: KnowledgeRetriever; label: string } | null {
  const mode = env.GLD_RESEARCH_AGENT?.trim().toLowerCase() || "off";
  if (mode === "off") return null;
  if (mode !== "ollama" && mode !== "bedrock") throw new RuntimeConfigError(`GLD_RESEARCH_AGENT must be "off", "ollama" or "bedrock" (got "${mode}").`);
  const modelName = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,99}$/;
  const num = (name: string, def: number, min: number, max: number) => {
    const v = env[name]?.trim();
    if (!v) return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new RuntimeConfigError(`${name} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  const maxTurns = num("GLD_AGENT_MAX_TURNS", 6, 1, 12);
  const timeoutMs = num("GLD_AGENT_TIMEOUT_S", 120, 10, 600) * 1000;
  if (mode === "bedrock") {
    const region = env.GLD_BEDROCK_REGION?.trim() || DEFAULT_BEDROCK_REGION;
    if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) throw new RuntimeConfigError("GLD_BEDROCK_REGION must be an AWS region like ap-south-1.");
    const model = env.GLD_BEDROCK_MODEL?.trim() || DEFAULT_BEDROCK_MODEL;
    if (!modelName.test(model)) throw new RuntimeConfigError("GLD_BEDROCK_MODEL is not a valid model id.");
    const chat = bedrockChat({ region, model });
    return { retriever: sgResearchAgent({ chat, engine: `bedrock:${model}`, maxTurns, timeoutMs, ...extra }), label: `Amazon Bedrock ${model} in ${region}` };
  }
  const url = env.GLD_OLLAMA_URL?.trim() || DEFAULT_OLLAMA_URL;
  if (!/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(url)) throw new RuntimeConfigError("GLD_OLLAMA_URL must be like http://127.0.0.1:11434.");
  const model = env.GLD_OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
  if (!modelName.test(model)) throw new RuntimeConfigError("GLD_OLLAMA_MODEL is not a valid model name.");
  const chat = ollamaChat({ url, model });
  return { retriever: sgResearchAgent({ chat, engine: `ollama:${model}`, maxTurns, timeoutMs, ...extra }), label: `Ollama ${model} at ${url}` };
}
