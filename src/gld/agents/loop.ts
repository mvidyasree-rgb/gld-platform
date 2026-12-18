// A small agent loop: the model chooses which tool to call next, the loop runs it and returns the
// result, until the model calls `finish`, or a turn or time limit stops it. Written here rather
// than taken from a framework so that every step is visible and auditable:
//   - tools are plain functions given by the caller (the research agent's are read-only);
//   - the finish tool's answer is checked by code (`accept`); a rejected answer goes back to the
//     model as an error, and the model can try again within the limits;
//   - every tool call is recorded (tool, arguments, result, time), whatever the outcome.

import type { ChatFn, ChatMessage, ToolCall, ToolSpec } from "../ollama.js";

export interface AgentTool {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
  run(args: Record<string, unknown>): string | Promise<string>;
}

export interface AgentFinish<T> {
  description: string;
  parameters: Record<string, unknown>;
  /** Checks the model's final answer. Errors are shown to the model so it can correct them. */
  accept(args: Record<string, unknown>): { ok: true; value: T } | { ok: false; error: string };
}

export interface AgentStep {
  turn: number;
  tool: string;
  args: unknown;
  /** What the tool returned to the model (shortened). */
  result: string;
  ok: boolean;
  ms: number;
}

export type AgentStop = "finished" | "max_turns" | "timeout" | "model_error";

export interface AgentRun<T> {
  value: T | null;
  stop: AgentStop;
  error: string | null;
  steps: AgentStep[];
  turns: number;
  ms: number;
  tokens: { prompt: number; output: number };
}

/**
 * A tool call written as text: {"name": "...", "arguments": {...}} is that call; any other JSON
 * object is taken as the arguments of finish. Anything that isn't a JSON object is no call.
 */
export function callFromText(content: string): ToolCall[] {
  const text = content.replace(/```(?:json)?/gi, "").trim();
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(a, b + 1));
  } catch {
    return [];
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const o = obj as Record<string, unknown>;
  if (typeof o.name === "string" && o.arguments && typeof o.arguments === "object") return [{ function: { name: o.name, arguments: o.arguments as Record<string, unknown> } }];
  return [{ function: { name: "finish", arguments: o } }];
}

const SHORT = 400;
const short = (s: string) => (s.length > SHORT ? `${s.slice(0, SHORT)}…` : s);

export async function runAgent<T>(o: {
  chat: ChatFn;
  system: string;
  user: string;
  tools: AgentTool[];
  finish: AgentFinish<T>;
  maxTurns: number;
  timeoutMs: number;
  clock?: () => number;
}): Promise<AgentRun<T>> {
  const clock = o.clock ?? Date.now;
  const start = clock();
  const specs: ToolSpec[] = [
    ...o.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
    { type: "function", function: { name: "finish", description: o.finish.description, parameters: o.finish.parameters } },
  ];
  const byName = new Map(o.tools.map((t) => [t.name, t]));
  const messages: ChatMessage[] = [
    { role: "system", content: o.system },
    { role: "user", content: o.user },
  ];
  const steps: AgentStep[] = [];
  const tokens = { prompt: 0, output: 0 };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeoutMs);
  const done = (stop: AgentStop, value: T | null, error: string | null, turns: number): AgentRun<T> => {
    clearTimeout(timer);
    return { value, stop, error, steps, turns, ms: clock() - start, tokens };
  };

  try {
    for (let turn = 1; turn <= o.maxTurns; turn++) {
      if (controller.signal.aborted) return done("timeout", null, `Stopped after ${Math.round(o.timeoutMs / 1000)} s.`, turn - 1);
      // Small models tend to keep searching: on the last turn, ask for the final answer outright.
      if (turn === o.maxTurns && o.maxTurns > 1) messages.push({ role: "user", content: "This is your last turn. Call finish now with what you have found." });
      let reply;
      try {
        reply = await o.chat(messages, specs, controller.signal);
      } catch (e) {
        if (controller.signal.aborted) return done("timeout", null, `Stopped after ${Math.round(o.timeoutMs / 1000)} s.`, turn);
        return done("model_error", null, e instanceof Error ? e.message : String(e), turn);
      }
      tokens.prompt += reply.prompt_tokens ?? 0;
      tokens.output += reply.output_tokens ?? 0;
      messages.push({ role: "assistant", content: reply.content, ...(reply.tool_calls.length ? { tool_calls: reply.tool_calls } : {}) });
      // Small models sometimes write a tool call, or the final answer, as JSON text instead of
      // calling the tool. Such text is read as that call; the final answer is still checked by accept().
      const calls = reply.tool_calls.length ? reply.tool_calls : callFromText(reply.content);
      if (!calls.length) {
        // Plain text instead of a tool call: remind the model of the protocol (uses up a turn).
        messages.push({ role: "user", content: "Reply with a tool call only: search or read, then call finish." });
        continue;
      }
      for (const call of calls) {
        const t0 = clock();
        const name = call.function.name;
        let args: Record<string, unknown>;
        try {
          args = typeof call.function.arguments === "string" ? (JSON.parse(call.function.arguments || "{}") as Record<string, unknown>) : (call.function.arguments ?? {});
        } catch {
          args = {};
        }
        if (name === "finish") {
          const verdict = o.finish.accept(args);
          steps.push({ turn, tool: "finish", args, result: verdict.ok ? "accepted" : `rejected: ${verdict.error}`, ok: verdict.ok, ms: clock() - t0 });
          if (verdict.ok) return done("finished", verdict.value, null, turn);
          messages.push({ role: "tool", tool_name: "finish", ...(call.id ? { tool_call_id: call.id } : {}), content: `Not accepted: ${verdict.error}` });
          continue;
        }
        const tool = byName.get(name);
        let result: string, ok = true;
        if (!tool) {
          result = `There is no tool "${name}". Use: ${[...byName.keys(), "finish"].join(", ")}.`;
          ok = false;
        } else {
          try {
            result = await tool.run(args);
          } catch (e) {
            result = `Error: ${e instanceof Error ? e.message : String(e)}`;
            ok = false;
          }
        }
        steps.push({ turn, tool: name, args, result: short(result), ok, ms: clock() - t0 });
        messages.push({ role: "tool", tool_name: name, ...(call.id ? { tool_call_id: call.id } : {}), content: result });
      }
    }
    return done("max_turns", null, `No final answer within ${o.maxTurns} turns.`, o.maxTurns);
  } finally {
    clearTimeout(timer);
  }
}
