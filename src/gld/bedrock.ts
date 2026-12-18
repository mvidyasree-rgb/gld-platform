// Amazon Bedrock client for the research agent: an open-weight model (default Qwen3 32B) run by
// AWS, paid per request (nothing when unused). Uses the Converse API through the official AWS SDK,
// which signs requests and finds credentials the standard way (on a server: AWS_ACCESS_KEY_ID /
// AWS_SECRET_ACCESS_KEY of a user allowed only bedrock:InvokeModel; on a laptop: `aws login`).
//
// Tool calls: native Converse tool use when the model supports it. If Bedrock refuses tool
// definitions for the model, the client switches once to "prompt" mode: the tools are described in
// the system prompt and the model answers with a JSON tool call, which the agent loop already reads.

import { BedrockRuntimeClient, ConverseCommand, type ContentBlock, type ConverseCommandInput, type Message } from "@aws-sdk/client-bedrock-runtime";
import type { ChatFn, ChatMessage, ChatReply, ToolCall, ToolSpec } from "./ollama.js";

export const DEFAULT_BEDROCK_REGION = "ap-south-1";
export const DEFAULT_BEDROCK_MODEL = "qwen.qwen3-32b-v1:0";

export class BedrockError extends Error {}

/** The subset of the SDK client the chat function needs; tests pass a fake. */
export interface ConverseClient {
  send(command: ConverseCommand, options?: { abortSignal?: AbortSignal }): Promise<{
    output?: { message?: Message };
    usage?: { inputTokens?: number; outputTokens?: number };
  }>;
}

export interface BedrockOptions {
  region?: string;
  model?: string;
  maxTokens?: number;
  client?: ConverseClient;
  /** "auto" (default): native tool use, falling back to prompt mode if the model refuses it. */
  toolMode?: "auto" | "native" | "prompt";
}

const text = (s: string): ContentBlock => ({ text: s.length ? s : " " });

/** The tools described in words, for models without native tool use. */
function toolPrompt(tools: ToolSpec[]): string {
  const lines = tools.map((t) => `- ${t.function.name}: ${t.function.description} Arguments (JSON Schema): ${JSON.stringify(t.function.parameters)}`);
  return `\n\nTools you can call:\n${lines.join("\n")}\n\nTo call a tool, reply with ONLY one JSON object and nothing else, like {"name": "search", "arguments": {"query": "notice period"}}. You will get the result in the next message.`;
}

/**
 * The agent's messages as Converse messages: system text apart, tool results as toolResult blocks
 * (or plain text when the call had no id or tools are described in the prompt), and consecutive
 * messages of the same role merged, as Converse requires alternating user and assistant turns.
 */
export function toConverse(messages: ChatMessage[], nativeTools: boolean): { system: string; messages: Message[] } {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const out: Message[] = [];
  const push = (role: "user" | "assistant", blocks: ContentBlock[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content!.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "user") push("user", [text(m.content)]);
    else if (m.role === "assistant") {
      const blocks: ContentBlock[] = [];
      if (m.content.trim()) blocks.push(text(m.content));
      if (nativeTools)
        for (const c of m.tool_calls ?? [])
          if (c.id) blocks.push({ toolUse: { toolUseId: c.id, name: c.function.name, input: (typeof c.function.arguments === "string" ? safeJson(c.function.arguments) : c.function.arguments) as never } });
      push("assistant", blocks.length ? blocks : [text(" ")]);
    } else {
      // A tool result.
      if (nativeTools && m.tool_call_id) push("user", [{ toolResult: { toolUseId: m.tool_call_id, content: [{ text: m.content || " " }] } }]);
      else push("user", [text(`Result of ${m.tool_name ?? "the tool"}:\n${m.content}`)]);
    }
  }
  if (out[0]?.role !== "user") out.unshift({ role: "user", content: [text("Begin.")] });
  return { system, messages: out };
}

function safeJson(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s || "{}");
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const toolsRefused = (e: unknown) => e instanceof Error && /tool/i.test(e.message) && /(support|not allowed|invalid|unsupported)/i.test(e.message);

export function bedrockChat(options: BedrockOptions = {}): ChatFn & { model: string; region: string; readonly toolMode: "native" | "prompt" } {
  const region = options.region ?? DEFAULT_BEDROCK_REGION;
  const model = options.model ?? DEFAULT_BEDROCK_MODEL;
  const client: ConverseClient = options.client ?? new BedrockRuntimeClient({ region });
  let mode: "native" | "prompt" = options.toolMode === "prompt" ? "prompt" : "native";

  const call = async (messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal): Promise<ChatReply> => {
    const native = mode === "native" && tools.length > 0;
    const conv = toConverse(messages, native);
    const system = native || !tools.length ? conv.system : conv.system + toolPrompt(tools);
    const input: ConverseCommandInput = {
      modelId: model,
      messages: conv.messages,
      ...(system ? { system: [{ text: system }] } : {}),
      inferenceConfig: { temperature: 0, maxTokens: options.maxTokens ?? 1024 },
      ...(native ? { toolConfig: { tools: tools.map((t) => ({ toolSpec: { name: t.function.name, description: t.function.description, inputSchema: { json: t.function.parameters as never } } })) } } : {}),
    };
    let res;
    try {
      res = await client.send(new ConverseCommand(input), signal ? { abortSignal: signal } : undefined);
    } catch (e) {
      if (native && options.toolMode !== "native" && toolsRefused(e)) {
        mode = "prompt"; // remembered for the rest of this process
        return call(messages, tools, signal);
      }
      if (signal?.aborted) throw new BedrockError("The model did not answer in time.");
      const name = e instanceof Error ? e.name : "Error";
      const msg = e instanceof Error ? e.message : String(e);
      if (/credential|expired|token|signature|UnrecognizedClient/i.test(name + msg)) throw new BedrockError(`AWS sign-in problem for Bedrock (${name}): ${msg.slice(0, 200)}`);
      if (/AccessDenied/i.test(name)) throw new BedrockError(`Bedrock refused access to ${model} in ${region} (${msg.slice(0, 200)}). The AWS user needs bedrock:InvokeModel for this model.`);
      throw new BedrockError(`Bedrock error (${name}): ${msg.slice(0, 300)}`);
    }
    const blocks = res.output?.message?.content ?? [];
    const tool_calls: ToolCall[] = [];
    let content = "";
    for (const b of blocks) {
      if (b.text) content += b.text;
      if (b.toolUse?.name) tool_calls.push({ id: b.toolUse.toolUseId, function: { name: b.toolUse.name, arguments: (b.toolUse.input ?? {}) as Record<string, unknown> } });
    }
    // Qwen3 may prefix its reply with hidden reasoning; it is not part of the answer.
    content = content.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    return { content, tool_calls, prompt_tokens: res.usage?.inputTokens ?? null, output_tokens: res.usage?.outputTokens ?? null };
  };
  // A live getter (Object.assign would copy the mode once).
  const fn = Object.assign(call as ChatFn, { model, region });
  return Object.defineProperty(fn, "toolMode", { get: () => mode, enumerable: true }) as typeof fn & { readonly toolMode: "native" | "prompt" };
}
