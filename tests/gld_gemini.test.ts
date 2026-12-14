import { describe, expect, it } from "vitest";
import { geminiAnswerGenerator, DEFAULT_GEMINI_MODEL } from "../src/gld/gemini.js";
import { AiProvider } from "../src/gld/ai.js";
import { createPlatform } from "../src/gld/platform.js";
import { triage } from "../src/triage/index.js";

const request = { question: "Can we end a fixed-term contract early in India with notice?", document_type: "none" as const, jurisdiction: "India" };
const t = triage(request);
const ok = (text: string) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] }), { status: 200 });
const err = (status: number, s: string) => new Response(JSON.stringify({ error: { code: status, status: s, message: `${s} message` } }), { status });

function fakeFetch(responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next;
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const noSleep = async () => {};

describe("Gemini writer", () => {
  it("calls generateContent with the key in a header, not the URL", async () => {
    const f = fakeFetch([ok("  A summary.  ")]);
    const g = geminiAnswerGenerator({ apiKey: "secret-key", fetch: f.fn, sleep: noSleep });
    expect(await g.generate(request, t)).toBe("A summary.");
    expect(f.calls[0]!.url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent`);
    expect(f.calls[0]!.url).not.toContain("secret-key");
    expect((f.calls[0]!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(body.systemInstruction.parts[0].text).toMatch(/Do not invent statutes/);
    expect(body.contents[0].parts[0].text).toContain("fixed-term contract");
  });

  it("retries when the free tier is busy, but not on a bad request", async () => {
    const busy = fakeFetch([err(503, "UNAVAILABLE"), err(429, "RESOURCE_EXHAUSTED"), ok("Done.")]);
    expect(await geminiAnswerGenerator({ apiKey: "k", fetch: busy.fn, sleep: noSleep }).generate(request, t)).toBe("Done.");
    expect(busy.calls).toHaveLength(3);
    const bad = fakeFetch([err(400, "INVALID_ARGUMENT")]);
    await expect(geminiAnswerGenerator({ apiKey: "k", fetch: bad.fn, sleep: noSleep }).generate(request, t)).rejects.toThrow(/Gemini 400 INVALID_ARGUMENT/);
    expect(bad.calls).toHaveLength(1);
  });

  it("rejects blocked, truncated and empty answers", async () => {
    const blocked = fakeFetch([new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }), { status: 200 })]);
    await expect(geminiAnswerGenerator({ apiKey: "k", fetch: blocked.fn }).generate(request, t)).rejects.toThrow(/blocked/);
    const cut = fakeFetch([new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Half" }] }, finishReason: "MAX_TOKENS" }] }), { status: 200 })]);
    await expect(geminiAnswerGenerator({ apiKey: "k", fetch: cut.fn }).generate(request, t)).rejects.toThrow(/truncated/);
    const empty = fakeFetch([new Response(JSON.stringify({ candidates: [{ content: { parts: [] }, finishReason: "STOP" }] }), { status: 200 })]);
    await expect(geminiAnswerGenerator({ apiKey: "k", fetch: empty.fn }).generate(request, t)).rejects.toThrow(/no text/);
  });
});

describe("AI provider selection", () => {
  it("prefers Claude, then Gemini, then rules; GLD_AI forces a choice", () => {
    expect(new AiProvider({ env: {} }).active).toBe("rules");
    expect(new AiProvider({ env: { GEMINI_API_KEY: "g" } }).active).toBe("gemini");
    expect(new AiProvider({ env: { GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" } }).active).toBe("claude");
    expect(new AiProvider({ env: { GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a", GLD_AI: "gemini" } }).active).toBe("gemini");
    expect(new AiProvider({ env: { GEMINI_API_KEY: "g", GLD_AI: "rules" } }).active).toBe("rules");
  });

  it("labels Gemini output and falls back to rules (visibly) when it fails", async () => {
    const good = new AiProvider({ gemini: { generate: async () => "Gemini summary" } });
    const r = await good.summarise({ question: "q", country: "India", context: "", fallback: "F" });
    expect(r.provenance).toMatchObject({ engine: "gemini", verified: false });
    const failing = new AiProvider({ gemini: { generate: async () => { throw new Error("Gemini 429 RESOURCE_EXHAUSTED: quota"); } } });
    const f = await failing.summarise({ question: "q", country: null, context: "", fallback: "F" });
    expect(f).toMatchObject({ text: "F", error: "Gemini 429 RESOURCE_EXHAUSTED: quota" });
    expect(f.provenance.label).toMatch(/AI model was unavailable/);
    expect(r.provenance.label).not.toMatch(/Gemini|Claude/);
  });

  it("uses Gemini for answers but keeps research on the sample library, with a free-tier warning", () => {
    const p = createPlatform({ env: { GEMINI_API_KEY: "g" } });
    expect(p.ai.active).toBe("gemini");
    expect(p.research.active().kind).toBe("sample");
    const gem = p.integrations().find((i) => i.id === "gemini")!;
    expect(gem.status).toBe("connected");
    expect(gem.detail).toMatch(/made-up test data only/);
    p.close();
  });
});
