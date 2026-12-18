// Singapore research agent: the loop, its checks, the Ollama client and the answer integration.
// The model is scripted here (no Ollama needed); scripts/gld-agent-eval.ts runs the real model.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callFromText, runAgent, type AgentTool } from "../src/gld/agents/loop.js";
import { researchAgentFromEnv, sgResearchAgent, textSearch } from "../src/gld/agents/sg_research.js";
import { loadSgKnowledge } from "../src/gld/knowledge/sg_kb.js";
import { bedrockChat, toConverse } from "../src/gld/bedrock.js";
import { ollamaChat, OllamaError, type ChatFn, type ChatMessage, type ChatReply } from "../src/gld/ollama.js";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { seedDemo } from "../src/gld/seed.js";
import { createTestCustomer } from "./helpers/accounts.js";

const NOW = new Date("2026-12-17T09:00:00Z");
const call = (name: string, args: Record<string, unknown>) => ({ function: { name, arguments: args } });
const reply = (r: Partial<ChatReply>): ChatReply => ({ content: "", tool_calls: [], prompt_tokens: 10, output_tokens: 5, ...r });

/** A scripted model: each turn returns the next reply; records what it was shown. */
function scripted(turns: (ChatReply | ((m: ChatMessage[]) => ChatReply))[]): ChatFn & { seen: ChatMessage[][] } {
  const seen: ChatMessage[][] = [];
  let i = 0;
  const fn = (async (messages: ChatMessage[]) => {
    seen.push(messages.map((m) => ({ ...m })));
    const t = turns[Math.min(i++, turns.length - 1)]!;
    return typeof t === "function" ? t(messages) : t;
  }) as ChatFn;
  return Object.assign(fn, { seen });
}

const echo: AgentTool = { name: "echo", description: "Echo", parameters: { type: "object" }, run: (a) => `echo:${String(a.x)}` };
const finishNumber = { description: "Finish", parameters: { type: "object" }, accept: (a: Record<string, unknown>) => (typeof a.n === "number" ? { ok: true as const, value: a.n } : { ok: false as const, error: "n must be a number" }) };

describe("the agent loop", () => {
  it("runs tools until the model finishes, and records every step", async () => {
    const chat = scripted([reply({ tool_calls: [call("echo", { x: 1 })] }), reply({ tool_calls: [call("finish", { n: 7 })] })]);
    const r = await runAgent({ chat, system: "s", user: "u", tools: [echo], finish: finishNumber, maxTurns: 5, timeoutMs: 5_000 });
    expect(r.stop).toBe("finished");
    expect(r.value).toBe(7);
    expect(r.steps.map((s) => s.tool)).toEqual(["echo", "finish"]);
    expect(r.steps[0]!.result).toBe("echo:1");
    expect(chat.seen[1]!.at(-1)).toMatchObject({ role: "tool", tool_name: "echo", content: "echo:1" });
    expect(r.tokens).toEqual({ prompt: 20, output: 10 });
  });

  it("a rejected final answer goes back to the model, which can correct it", async () => {
    const chat = scripted([reply({ tool_calls: [call("finish", { n: "seven" })] }), reply({ tool_calls: [call("finish", { n: 7 })] })]);
    const r = await runAgent({ chat, system: "s", user: "u", tools: [], finish: finishNumber, maxTurns: 5, timeoutMs: 5_000 });
    expect(r.value).toBe(7);
    expect(chat.seen[1]!.at(-1)!.content).toMatch(/Not accepted: n must be a number/);
    expect(r.steps[0]).toMatchObject({ tool: "finish", ok: false });
  });

  it("an unknown tool is reported to the model, not run", async () => {
    const chat = scripted([reply({ tool_calls: [call("delete_everything", {})] }), reply({ tool_calls: [call("finish", { n: 1 })] })]);
    const r = await runAgent({ chat, system: "s", user: "u", tools: [echo], finish: finishNumber, maxTurns: 5, timeoutMs: 5_000 });
    expect(r.steps[0]).toMatchObject({ tool: "delete_everything", ok: false });
    expect(r.steps[0]!.result).toMatch(/There is no tool "delete_everything"/);
    expect(r.value).toBe(1);
  });

  it("stops at the turn limit, asking for the final answer on the last turn", async () => {
    const chat = scripted([reply({ tool_calls: [call("echo", { x: 1 })] })]);
    const r = await runAgent({ chat, system: "s", user: "u", tools: [echo], finish: finishNumber, maxTurns: 3, timeoutMs: 5_000 });
    expect(r.stop).toBe("max_turns");
    expect(r.value).toBeNull();
    expect(chat.seen[2]!.at(-1)!.content).toMatch(/last turn\. Call finish now/);
    expect(chat.seen[1]!.some((m) => /last turn/.test(m.content))).toBe(false);
  });

  it("stops at the time limit", async () => {
    const slow: ChatFn = (_m, _t, signal) => new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new OllamaError("The model did not answer in time."))));
    const r = await runAgent({ chat: slow, system: "s", user: "u", tools: [], finish: finishNumber, maxTurns: 5, timeoutMs: 50 });
    expect(r.stop).toBe("timeout");
  });

  it("a model failure ends the run with the error", async () => {
    const broken: ChatFn = async () => { throw new OllamaError("Ollama is not reachable"); };
    const r = await runAgent({ chat: broken, system: "s", user: "u", tools: [], finish: finishNumber, maxTurns: 5, timeoutMs: 5_000 });
    expect(r).toMatchObject({ stop: "model_error", error: "Ollama is not reachable", value: null });
  });

  it("reads a tool call or final answer the model wrote as JSON text", async () => {
    expect(callFromText('{"ids": ["a"], "reason": "x"}')).toEqual([{ function: { name: "finish", arguments: { ids: ["a"], reason: "x" } } }]);
    expect(callFromText('```json\n{"name": "search", "arguments": {"query": "notice"}}\n```')).toEqual([{ function: { name: "search", arguments: { query: "notice" } } }]);
    expect(callFromText("I think the answer is notice-contractual.")).toEqual([]);
    expect(callFromText("[1, 2]")).toEqual([]);
    const chat = scripted([reply({ content: '{"n": 3}' })]);
    expect((await runAgent({ chat, system: "s", user: "u", tools: [], finish: finishNumber, maxTurns: 2, timeoutMs: 5_000 })).value).toBe(3);
  });

  it("plain text that is not a call earns a reminder", async () => {
    const chat = scripted([reply({ content: "Let me think." }), reply({ tool_calls: [call("finish", { n: 2 })] })]);
    const r = await runAgent({ chat, system: "s", user: "u", tools: [], finish: finishNumber, maxTurns: 4, timeoutMs: 5_000 });
    expect(r.value).toBe(2);
    expect(chat.seen[1]!.at(-1)!.content).toMatch(/Reply with a tool call only/);
  });
});

describe("the Singapore research agent", () => {
  const Q = "What notice must an employer in Singapore give to end employment?";

  it("plain-word search finds provisions whose keywords don't match the question's wording", () => {
    const ids = textSearch("notice period termination employer", loadSgKnowledge(NOW).provisions).map((p) => p.id);
    expect(ids).toContain("notice-contractual");
  });

  it("plain-word search weighs rare words above common ones", () => {
    // "employee" is in most provisions; "unfair" only in a few, and should decide the ranking.
    const ids = textSearch("employee termination unfair dispute", loadSgKnowledge(NOW).provisions).map((p) => p.id);
    expect(ids.slice(0, 4)).toContain("wrongful-dismissal-claim");
  });

  it("returns the provisions the model chose, in its order, after searching", async () => {
    const chat = scripted([
      reply({ tool_calls: [call("search", { query: "notice period termination" })] }),
      reply({ tool_calls: [call("finish", { ids: ["notice-statutory-minimum", "notice-contractual"] })] }),
    ]);
    const r = await sgResearchAgent({ chat, engine: "test-model" })(Q, NOW);
    expect(r.method).toBe("agent");
    expect(r.engine).toBe("test-model");
    expect(r.matches.map((m) => m.provision.id)).toEqual(["notice-statutory-minimum", "notice-contractual"]);
    expect(chat.seen[1]!.at(-1)!.content).toMatch(/notice-contractual \| Termination with contractual notice/);
  });

  it("refuses ids the searches never returned, and ids that don't exist", async () => {
    const chat = scripted([
      reply({ tool_calls: [call("finish", { ids: ["notice-contractual"] })] }), // not searched yet
      reply({ tool_calls: [call("finish", { ids: ["made-up-provision"] })] }), // invented
      reply({ tool_calls: [call("search", { query: "notice period termination" })] }),
      reply({ tool_calls: [call("finish", { ids: ["notice-contractual"] })] }),
    ]);
    const r = await sgResearchAgent({ chat, engine: "m" })(Q, NOW);
    expect(r.steps.filter((s) => s.tool === "finish").map((s) => s.result)).toEqual([
      "rejected: Id(s) not returned by your searches: notice-contractual. Search first.",
      "rejected: Unknown id(s): made-up-provision. Use only ids that search returned.",
      "accepted",
    ]);
    expect(r.matches.map((m) => m.provision.id)).toEqual(["notice-contractual"]);
  });

  it("an empty choice is a valid answer: nothing relevant", async () => {
    const chat = scripted([reply({ tool_calls: [call("search", { query: "trademark" })] }), reply({ tool_calls: [call("finish", { ids: [] })] })]);
    const r = await sgResearchAgent({ chat, engine: "m" })("How do I register a trademark in Singapore?", NOW);
    expect(r.method).toBe("agent");
    expect(r.matches).toEqual([]);
  });

  it("limits the number of picks", async () => {
    const all = loadSgKnowledge(NOW).provisions.slice(0, 6).map((p) => p.id);
    const chat = scripted([reply({ tool_calls: all.map((id) => call("read", { id })) }), reply({ tool_calls: [call("finish", { ids: all })] }), reply({ tool_calls: [call("finish", { ids: all.slice(0, 2) })] })]);
    const r = await sgResearchAgent({ chat, engine: "m" })(Q, NOW);
    expect(r.steps.find((s) => s.tool === "finish")!.result).toMatch(/at most 5/);
    expect(r.matches).toHaveLength(2);
  });

  it("falls back to the keyword search, saying why, when the agent doesn't finish", async () => {
    const r = await sgResearchAgent({ chat: async () => { throw new OllamaError("Ollama is not reachable at http://127.0.0.1:11434"); }, engine: "m" })("Can we dismiss an employee in Singapore without notice?", NOW);
    expect(r.method).toBe("keyword");
    expect(r.fallback_reason).toMatch(/did not finish \(model_error: Ollama is not reachable/);
    expect(r.matches.length).toBeGreaterThan(0);
  });

  it("is off unless switched on, and rejects bad settings", () => {
    expect(researchAgentFromEnv({})).toBeNull();
    expect(researchAgentFromEnv({ GLD_RESEARCH_AGENT: "off" })).toBeNull();
    expect(researchAgentFromEnv({ GLD_RESEARCH_AGENT: "ollama" })!.label).toBe("Ollama qwen3:4b-instruct-2507-q4_K_M at http://127.0.0.1:11434");
    expect(() => researchAgentFromEnv({ GLD_RESEARCH_AGENT: "gpt" })).toThrow(/"off", "ollama" or "bedrock"/);
    expect(() => researchAgentFromEnv({ GLD_RESEARCH_AGENT: "ollama", GLD_OLLAMA_URL: "ftp://x" })).toThrow(/GLD_OLLAMA_URL/);
    expect(() => researchAgentFromEnv({ GLD_RESEARCH_AGENT: "ollama", GLD_AGENT_MAX_TURNS: "50" })).toThrow(/1 to 12/);
  });
});

describe("the Ollama client", () => {
  it("sends the model, messages and tools, and reads tool calls back", async () => {
    let sent: any;
    const fake = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ message: { content: "", tool_calls: [call("search", { query: "x" })] }, prompt_eval_count: 12, eval_count: 3 }));
    }) as unknown as typeof fetch;
    const chat = ollamaChat({ url: "http://ollama.test:11434/", model: "qwen3:8b", fetch: fake });
    const r = await chat([{ role: "user", content: "hi" }], []);
    expect(sent).toMatchObject({ model: "qwen3:8b", stream: false, options: { temperature: 0 } });
    expect(r).toEqual({ content: "", tool_calls: [call("search", { query: "x" })], prompt_tokens: 12, output_tokens: 3 });
  });
  it("explains a missing model and an unreachable server", async () => {
    const missing = ollamaChat({ model: "nope", fetch: (async () => new Response('{"error":"model \\"nope\\" not found"}', { status: 404 })) as unknown as typeof fetch });
    await expect(missing([], [])).rejects.toThrow(/not installed in Ollama \(run: ollama pull nope\)/);
    const down = ollamaChat({ fetch: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch });
    await expect(down([], [])).rejects.toThrow(/not reachable .* Is it running\?/);
  });
});

describe("answers with the research agent on", () => {
  let p: Platform;
  let server: Server;
  let base = "";
  let cookie = "";
  let picks: string[] | "fail" = [];
  const retriever = sgResearchAgent({
    engine: "ollama:test",
    chat: async (messages) => {
      if (picks === "fail") throw new OllamaError("Ollama is not reachable");
      const searched = messages.some((m) => m.role === "tool");
      return reply({ tool_calls: [searched ? call("finish", { ids: picks }) : call("search", { query: "notice period termination" })] });
    },
  });
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { "content-type": "application/json", cookie, ...(method !== "GET" ? { "x-gld-request": "1" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return (await res.json()) as any;
  };
  const ask = async (description: string, country: string) => {
    let m = await api("POST", "/matters", { description });
    for (let i = 0; i < 8 && m.triage.missing_info.length; i++) m = await api("POST", `/matters/${m.id}/answers`, { answers: Object.fromEntries(m.triage.missing_info.map((q: any) => [q.id, q.id === "country" ? country : q.options?.[0] ?? "Not sure"])) });
    return (await api("POST", `/matters/${m.id}/analyse`)).answer;
  };
  beforeAll(async () => {
    p = createPlatform({ now: () => NOW, claude: null, research: null, knowledgeRetriever: retriever });
    await seedDemo(p);
    createTestCustomer(p, { organisation: "Agent Test Pte Ltd", country: "Singapore", name: "Agent Owner", email: "owner@agent.example", password: "a long test password for the agent" });
    server = createGldServer({ platform: p, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await api("POST", "/auth/login", { email: "owner@agent.example", password: "a long test password for the agent" });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("cites the provisions the agent chose and records how they were found", async () => {
    picks = ["notice-contractual", "notice-statutory-minimum"];
    const a = await ask("What notice must an employer in Singapore give to end employment?", "Singapore");
    expect(a.knowledge_sources.map((k: any) => [k.ref, k.provision_id])).toEqual([["SG-1", "notice-contractual"], ["SG-2", "notice-statutory-minimum"]]);
    expect(a.knowledge_retrieval).toMatchObject({ method: "agent", engine: "ollama:test", fallback_reason: null });
    expect(a.knowledge_retrieval.steps.map((s: any) => s.tool)).toEqual(["search", "finish"]);
    expect(a.knowledge_note).toMatch(/not been reviewed by a qualified Singapore lawyer/);
  });

  it("when the agent finds nothing relevant, the answer says it could not be verified", async () => {
    picks = [];
    const a = await ask("How do I register a trademark for my brand in Singapore?", "Singapore");
    expect(a.knowledge_sources).toEqual([]);
    expect(a.knowledge_note).toMatch(/could not be verified/);
  });

  it("when the agent fails, the keyword search is used and the answer says so", async () => {
    picks = "fail";
    const a = await ask("Can we dismiss an employee in Singapore without notice? Do we pay salary in lieu?", "Singapore");
    expect(a.knowledge_retrieval.method).toBe("keyword");
    expect(a.knowledge_retrieval.fallback_reason).toMatch(/Ollama is not reachable/);
    expect(a.knowledge_sources.length).toBeGreaterThan(0);
  });

  it("other countries are unaffected", async () => {
    picks = ["notice-contractual"];
    const a = await ask("Do we need to register for provident fund contributions for new employees in Bengaluru, India?", "India");
    expect(a.knowledge_retrieval).toBeUndefined();
    expect(a.knowledge_sources).toBeUndefined();
  });
});

describe("the Bedrock client", () => {
  type Sent = { input: any };
  function fakeClient(replies: (any | Error)[]) {
    const sent: Sent[] = [];
    let i = 0;
    return {
      sent,
      send: async (command: any) => {
        sent.push({ input: command.input });
        const r = replies[Math.min(i++, replies.length - 1)];
        if (r instanceof Error) throw r;
        return r;
      },
    };
  }
  const tools = [{ type: "function" as const, function: { name: "search", description: "Search.", parameters: { type: "object", properties: { query: { type: "string" } } } } }];

  it("converts the conversation to Converse turns, matching tool results to their calls", () => {
    const { system, messages } = toConverse(
      [
        { role: "system", content: "S" },
        { role: "user", content: "Q" },
        { role: "assistant", content: "", tool_calls: [{ id: "t1", function: { name: "search", arguments: { query: "notice" } } }] },
        { role: "tool", tool_name: "search", tool_call_id: "t1", content: "notice-contractual | Termination" },
        { role: "user", content: "This is your last turn." },
      ],
      true,
    );
    expect(system).toBe("S");
    expect(messages).toEqual([
      { role: "user", content: [{ text: "Q" }] },
      { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "search", input: { query: "notice" } } }] },
      { role: "user", content: [{ toolResult: { toolUseId: "t1", content: [{ text: "notice-contractual | Termination" }] } }, { text: "This is your last turn." }] },
    ]);
  });

  it("without native tools, tool results travel as plain text", () => {
    const { messages } = toConverse([{ role: "user", content: "Q" }, { role: "assistant", content: '{"name":"search","arguments":{"query":"x"}}' }, { role: "tool", tool_name: "search", content: "r" }], false);
    expect(messages[2]).toEqual({ role: "user", content: [{ text: "Result of search:\nr" }] });
  });

  it("sends the tools and reads tool calls and token counts back", async () => {
    const client = fakeClient([{ output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "abc", name: "search", input: { query: "notice" } } }] } }, usage: { inputTokens: 300, outputTokens: 20 } }]);
    const chat = bedrockChat({ client, model: "qwen.qwen3-32b-v1:0" });
    const r = await chat([{ role: "system", content: "S" }, { role: "user", content: "Q" }], tools);
    expect(client.sent[0]!.input).toMatchObject({ modelId: "qwen.qwen3-32b-v1:0", system: [{ text: "S" }], inferenceConfig: { temperature: 0 }, toolConfig: { tools: [{ toolSpec: { name: "search" } }] } });
    expect(r).toEqual({ content: "", tool_calls: [{ id: "abc", function: { name: "search", arguments: { query: "notice" } } }], prompt_tokens: 300, output_tokens: 20 });
  });

  it("drops hidden reasoning from the reply text", async () => {
    const client = fakeClient([{ output: { message: { role: "assistant", content: [{ text: '<think>let me see</think>\n{"ids": []}' }] } } }]);
    expect((await bedrockChat({ client })([{ role: "user", content: "Q" }], [])).content).toBe('{"ids": []}');
  });

  it("switches to tools-in-the-prompt when the model refuses tool definitions", async () => {
    const refused = Object.assign(new Error("This model doesn't support tool use."), { name: "ValidationException" });
    const client = fakeClient([refused, { output: { message: { role: "assistant", content: [{ text: '{"name": "search", "arguments": {"query": "notice"}}' }] } } }]);
    const chat = bedrockChat({ client });
    const r = await chat([{ role: "system", content: "S" }, { role: "user", content: "Q" }], tools);
    expect(client.sent[1]!.input.toolConfig).toBeUndefined();
    expect(client.sent[1]!.input.system[0].text).toMatch(/Tools you can call:\n- search: Search\./);
    expect(r.content).toMatch(/"name": "search"/);
    expect(chat.toolMode).toBe("prompt");
  });

  it("explains sign-in and access problems", async () => {
    const expired = Object.assign(new Error("The security token included in the request is expired"), { name: "ExpiredTokenException" });
    await expect(bedrockChat({ client: fakeClient([expired]) })([{ role: "user", content: "Q" }], [])).rejects.toThrow(/AWS sign-in problem for Bedrock/);
    const denied = Object.assign(new Error("not authorized to perform: bedrock:InvokeModel"), { name: "AccessDeniedException" });
    await expect(bedrockChat({ client: fakeClient([denied]) })([{ role: "user", content: "Q" }], [])).rejects.toThrow(/needs bedrock:InvokeModel/);
  });

  it("is chosen with GLD_RESEARCH_AGENT=bedrock, Mumbai and Qwen3 32B by default", () => {
    expect(researchAgentFromEnv({ GLD_RESEARCH_AGENT: "bedrock" })!.label).toBe("Amazon Bedrock qwen.qwen3-32b-v1:0 in ap-south-1");
    expect(researchAgentFromEnv({ GLD_RESEARCH_AGENT: "bedrock", GLD_BEDROCK_REGION: "us-east-1", GLD_BEDROCK_MODEL: "openai.gpt-oss-20b-1:0" })!.label).toBe("Amazon Bedrock openai.gpt-oss-20b-1:0 in us-east-1");
    expect(() => researchAgentFromEnv({ GLD_RESEARCH_AGENT: "bedrock", GLD_BEDROCK_REGION: "mumbai" })).toThrow(/GLD_BEDROCK_REGION/);
  });
});
