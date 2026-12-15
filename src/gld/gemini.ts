// Google Gemini as an AI writer (REST, API key from Google AI Studio). Used for UAT on the
// free tier: Google's terms say free-tier content may be used to improve Google's products
// and may be read by human reviewers, so only made-up test data belongs here. Production
// should use a paid provider. No SDK dependency: one fetch call per summary.

import { SYSTEM_PROMPT } from "../ai_answer/index.js";
import type { AnswerGenerator } from "../ai_answer/index.js";
import type { JsonCompleter } from "./ai.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
  /** Attempts on 429/500/503 (the free tier is often busy). */
  attempts?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code: number; status: string; message: string };
}

/** One generateContent call with retries on a busy free tier. Returns the text of the first candidate. */
async function geminiCall(options: GeminiOptions, model: string, body: string): Promise<string> {
  const doFetch = options.fetch ?? fetch;
  const attempts = options.attempts ?? 3;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let last: GeminiError | null = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let res: Response;
    try {
      res = await doFetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        // The key goes in a header, never the URL, so it stays out of logs.
        headers: { "content-type": "application/json", "x-goog-api-key": options.apiKey },
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? 45_000),
      });
    } catch (error) {
      last = new GeminiError(`Gemini request failed: ${error instanceof Error ? error.message : String(error)}`, null);
      if (attempt < attempts) await sleep(1000 * attempt);
      continue;
    }
    const data = (await res.json().catch(() => ({}))) as GeminiResponse;
    if (!res.ok) {
      last = new GeminiError(`Gemini ${res.status}${data.error?.status ? ` ${data.error.status}` : ""}: ${(data.error?.message ?? "request failed").split("\n")[0]!.slice(0, 200)}`, res.status);
      if ([429, 500, 503].includes(res.status) && attempt < attempts) {
        await sleep(2000 * attempt);
        continue;
      }
      throw last;
    }
    if (data.promptFeedback?.blockReason) throw new GeminiError(`Gemini blocked the request (${data.promptFeedback.blockReason}).`, res.status);
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
    if (candidate?.finishReason === "MAX_TOKENS") throw new GeminiError("Gemini's answer was truncated.", res.status);
    if (!text) throw new GeminiError(`Gemini returned no text${candidate?.finishReason ? ` (${candidate.finishReason})` : ""}.`, res.status);
    return text;
  }
  throw last ?? new GeminiError("Gemini request failed.", null);
}

export function geminiAnswerGenerator(options: GeminiOptions): AnswerGenerator & { model: string } {
  const model = options.model ?? DEFAULT_GEMINI_MODEL;
  return {
    model,
    async generate(request, triage) {
      const prompt = [
        `Category: ${triage.category}`,
        `Jurisdiction: ${triage.resolved_jurisdiction ?? "not specified"}`,
        `Triage risk level: ${triage.risk_level}`,
        "",
        `<question>\n${request.question}\n</question>`,
      ].join("\n");
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 4096 },
      });
      return geminiCall(options, model, body);
    },
  };
}

/** A JSON-only completion: the caller supplies the instructions and validates the result. */
export function geminiJsonCompleter(options: GeminiOptions): JsonCompleter {
  const model = options.model ?? DEFAULT_GEMINI_MODEL;
  return async ({ system, user, maxTokens }) => {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: maxTokens ?? 4096, responseMimeType: "application/json" },
    });
    return geminiCall({ ...options, timeoutMs: options.timeoutMs ?? 20_000, attempts: options.attempts ?? 2 }, model, body);
  };
}
