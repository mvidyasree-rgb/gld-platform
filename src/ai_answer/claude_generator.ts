import Anthropic from "@anthropic-ai/sdk";
import type { LegalRequest, TriageResult } from "../schemas.js";
import type { AnswerGenerator } from "./ai_answer.js";
import { AnswerUnavailableError } from "./errors.js";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

/** Raised when Claude returns no usable answer (refusal, truncation, empty text). */
export class ClaudeAnswerError extends AnswerUnavailableError {
  constructor(
    message: string,
    readonly stopReason: string | null,
  ) {
    super(message);
    this.name = "ClaudeAnswerError";
  }
}

export interface ClaudeGeneratorOptions {
  /** Inject a configured client (tests, custom base URL, workspace headers). Defaults to `new Anthropic()`. */
  client?: Anthropic;
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
}

// Kept byte-stable (no dates/IDs) so it can be prompt-cached if it grows.
export const SYSTEM_PROMPT = `You are an in-house legal information assistant answering routine questions from business colleagues.

Each request states its triage risk level. Never describe the risk as lower than the level given.
- If the risk level is high or critical, or the request says a lawyer must review it: do not give self-service advice. Say in your first sentence that a qualified lawyer must review the matter before anyone acts on it, then explain the key issues and risks plainly.
Your job:
- Give clear, practical general legal information for the stated jurisdiction only. If the law there is unsettled or varies by region, say so.
- Lead with the direct answer, then the key rules or steps, then any point where the colleague should contact the legal team.
- Keep it under 300 words. Plain prose or short bullet lists; no headings.
- Do not invent statutes, case names, figures or deadlines. If you are not confident of a specific number, describe the rule without it and say it should be checked.
- Do not add a legal disclaimer; the application appends one.
- If the question turns out to involve litigation, a regulator, a government authority, criminal exposure or an imminent deadline, say briefly that it should be escalated to the legal team instead of answering it in substance.`;

function buildUserMessage(request: LegalRequest, triage: TriageResult): string {
  const lines = [
    `Category: ${triage.category}`,
    `Jurisdiction: ${triage.resolved_jurisdiction ?? "not specified"}`,
    `Triage risk level: ${triage.risk_level}`,
  ];
  if (request.document_type !== "none") lines.push(`Attached document type: ${request.document_type}`);
  if (request.deadline) lines.push(`Stated deadline: ${request.deadline}`);
  return `${lines.join("\n")}\n\n<question>\n${request.question}\n</question>`;
}

/**
 * AnswerGenerator backed by Claude. Plug into aiAnswer via `{ generator: claudeAnswerGenerator() }`.
 * Only invoked for self-serve requests; triage and routing are unaffected.
 */
export function claudeAnswerGenerator(options: ClaudeGeneratorOptions = {}): AnswerGenerator {
  const model = options.model ?? DEFAULT_CLAUDE_MODEL;
  const effort = options.effort ?? "high";
  const maxTokens = options.maxTokens ?? 16000;
  let client = options.client;

  return {
    async generate(request, triage) {
      client ??= new Anthropic();

      const response = await client.beta.messages.create({
        model,
        max_tokens: maxTokens,
        output_config: { effort },
        // Server-side refusal fallback: on a safety decline the API retries on a fallback model in the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildUserMessage(request, triage) }],
      });

      if (response.stop_reason === "refusal") {
        const category = response.stop_details?.category ?? "unspecified";
        throw new ClaudeAnswerError(`Claude declined to answer (category: ${category}).`, response.stop_reason);
      }
      if (response.stop_reason === "max_tokens") {
        throw new ClaudeAnswerError("Claude's answer was truncated at max_tokens.", response.stop_reason);
      }

      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
      if (!text) throw new ClaudeAnswerError("Claude returned no answer text.", response.stop_reason);
      return text;
    },
  };
}

/** A JSON-only completion with a caller-supplied system prompt. The caller validates the result. */
export function claudeJsonCompleter(options: ClaudeGeneratorOptions = {}): (req: { system: string; user: string; maxTokens?: number }) => Promise<string> {
  const model = options.model ?? DEFAULT_CLAUDE_MODEL;
  let client = options.client;
  return async ({ system, user, maxTokens }) => {
    client ??= new Anthropic();
    const response = await client.beta.messages.create({
      model,
      max_tokens: maxTokens ?? 4096,
      // Short, structured output: low effort keeps the questions quick.
      output_config: { effort: options.effort ?? "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content: user }],
    });
    if (response.stop_reason === "refusal") throw new ClaudeAnswerError(`Claude declined (category: ${response.stop_details?.category ?? "unspecified"}).`, response.stop_reason);
    if (response.stop_reason === "max_tokens") throw new ClaudeAnswerError("Claude's output was truncated.", response.stop_reason);
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    if (!text) throw new ClaudeAnswerError("Claude returned no text.", response.stop_reason ?? null);
    return text;
  };
}
