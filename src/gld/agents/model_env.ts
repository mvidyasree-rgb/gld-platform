// The model an agent uses, chosen by the environment. Shared by the research agent and the
// contract review agent so both use the same model settings:
//   <MODE_VAR>           "off" (default), "ollama" or "bedrock"  (e.g. GLD_RESEARCH_AGENT)
//   GLD_OLLAMA_URL       default http://127.0.0.1:11434
//   GLD_OLLAMA_MODEL     default qwen3:4b-instruct-2507-q4_K_M
//   GLD_BEDROCK_REGION   default ap-south-1 (Mumbai)
//   GLD_BEDROCK_MODEL    default qwen.qwen3-32b-v1:0
// Bedrock credentials come from the standard AWS settings (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY,
// or a profile); use an AWS user allowed only bedrock:InvokeModel.

import { RuntimeConfigError } from "../runtime.js";
import { DEFAULT_OLLAMA_MODEL, DEFAULT_OLLAMA_URL, ollamaChat, type ChatFn } from "../ollama.js";
import { bedrockChat, DEFAULT_BEDROCK_MODEL, DEFAULT_BEDROCK_REGION } from "../bedrock.js";

export interface AgentModel {
  chat: ChatFn;
  /** e.g. "bedrock:qwen.qwen3-32b-v1:0", recorded with every result. */
  engine: string;
  /** For the startup log. */
  label: string;
}

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,99}$/;

/** A whole number from the environment, within limits; the default when unset. */
export function envInt(env: NodeJS.ProcessEnv, name: string, def: number, min: number, max: number): number {
  const v = env[name]?.trim();
  if (!v) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new RuntimeConfigError(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

/** The model chosen by `modeVar`, or null when it is off. Invalid settings stop startup. */
export function agentModelFromEnv(env: NodeJS.ProcessEnv, modeVar: string, opts: { maxTokens?: number } = {}): AgentModel | null {
  const mode = env[modeVar]?.trim().toLowerCase() || "off";
  if (mode === "off") return null;
  if (mode !== "ollama" && mode !== "bedrock") throw new RuntimeConfigError(`${modeVar} must be "off", "ollama" or "bedrock" (got "${mode}").`);
  if (mode === "bedrock") {
    const region = env.GLD_BEDROCK_REGION?.trim() || DEFAULT_BEDROCK_REGION;
    if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) throw new RuntimeConfigError("GLD_BEDROCK_REGION must be an AWS region like ap-south-1.");
    const model = env.GLD_BEDROCK_MODEL?.trim() || DEFAULT_BEDROCK_MODEL;
    if (!MODEL_NAME.test(model)) throw new RuntimeConfigError("GLD_BEDROCK_MODEL is not a valid model id.");
    return { chat: bedrockChat({ region, model, ...(opts.maxTokens ? { maxTokens: opts.maxTokens } : {}) }), engine: `bedrock:${model}`, label: `Amazon Bedrock ${model} in ${region}` };
  }
  const url = env.GLD_OLLAMA_URL?.trim() || DEFAULT_OLLAMA_URL;
  if (!/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(url)) throw new RuntimeConfigError("GLD_OLLAMA_URL must be like http://127.0.0.1:11434.");
  const model = env.GLD_OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
  if (!MODEL_NAME.test(model)) throw new RuntimeConfigError("GLD_OLLAMA_MODEL is not a valid model name.");
  return { chat: ollamaChat({ url, model }), engine: `ollama:${model}`, label: `Ollama ${model} at ${url}` };
}
