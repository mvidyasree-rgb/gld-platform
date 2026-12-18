// Ollama client: runs an open-weight model (default Qwen3 4B instruct) on a machine GLD controls,
// so nothing is sent to an outside AI company. Used by the research agent (src/gld/agents/).
// Plain fetch against Ollama's /api/chat with tool calling; no extra dependency.

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
export const DEFAULT_OLLAMA_MODEL = "qwen3:4b-instruct-2507-q4_K_M";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  /** For role "tool": which tool produced this result. */
  tool_name?: string;
  /** For role "tool": the id of the call it answers, when the model gave one (Bedrock needs it). */
  tool_call_id?: string;
}
export interface ToolCall {
  /** Set by models that number their calls (Bedrock, some Ollama versions). */
  id?: string;
  function: { name: string; arguments: Record<string, unknown> | string };
}
export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface ChatReply {
  content: string;
  tool_calls: ToolCall[];
  /** Tokens read and written, when the server reports them. */
  prompt_tokens: number | null;
  output_tokens: number | null;
}
/** One model turn. The agent loop depends only on this, so tests can script the model. */
export type ChatFn = (messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal) => Promise<ChatReply>;

export class OllamaError extends Error {}

export interface OllamaOptions {
  url?: string;
  model?: string;
  /** Context window in tokens. The agent's prompts stay well under 8k. */
  numCtx?: number;
  fetch?: typeof fetch;
}

export function ollamaChat(options: OllamaOptions = {}): ChatFn & { model: string; url: string } {
  const url = (options.url ?? DEFAULT_OLLAMA_URL).replace(/\/+$/, "");
  const model = options.model ?? DEFAULT_OLLAMA_MODEL;
  const doFetch = options.fetch ?? fetch;
  const fn: ChatFn = async (messages, tools, signal) => {
    let res: Response;
    try {
      res = await doFetch(`${url}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, messages, tools, stream: false, options: { temperature: 0, num_ctx: options.numCtx ?? 8192 } }),
        ...(signal ? { signal } : {}),
      });
    } catch (e) {
      if (signal?.aborted) throw new OllamaError("The model did not answer in time.");
      throw new OllamaError(`Ollama is not reachable at ${url} (${e instanceof Error ? e.message : "network error"}). Is it running?`);
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 200);
      throw new OllamaError(res.status === 404 && /model/i.test(body) ? `Model "${model}" is not installed in Ollama (run: ollama pull ${model}).` : `Ollama returned HTTP ${res.status}: ${body}`);
    }
    const j = (await res.json()) as { message?: { content?: string; tool_calls?: ToolCall[] }; prompt_eval_count?: number; eval_count?: number };
    return { content: j.message?.content ?? "", tool_calls: j.message?.tool_calls ?? [], prompt_tokens: j.prompt_eval_count ?? null, output_tokens: j.eval_count ?? null };
  };
  return Object.assign(fn, { model, url });
}
