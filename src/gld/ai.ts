// AI provider layer. GLD's AI services ask for prose (an executive summary) through a
// provider; everything structured is computed by rules. Writers, in order of preference:
//   1. Anthropic Claude when ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN is set (production);
//   2. Google Gemini when GEMINI_API_KEY is set (UAT on the free tier: test data only);
//   3. the deterministic rules writer.
// GLD_AI=rules|claude|gemini forces a choice. GLD_CLAUDE_MODEL and GEMINI_MODEL choose the model
// (defaults: DEFAULT_CLAUDE_MODEL, DEFAULT_GEMINI_MODEL); invalid values stop start-up. A failed AI call falls back to the rules writer
// and the failure is reported, never hidden.

import { claudeAnswerGenerator, claudeJsonCompleter, DEFAULT_CLAUDE_MODEL } from "../ai_answer/index.js";
import type { AnswerGenerator } from "../ai_answer/index.js";
import { triage as legacyTriage } from "../triage/index.js";
import { DEFAULT_GEMINI_MODEL, geminiAnswerGenerator, geminiJsonCompleter } from "./gemini.js";
import type { Provenance } from "./model.js";
import { RuntimeConfigError } from "./runtime.js";

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:@\/-]{0,99}$/;
/** A model id from the environment, or the default. Rejects values that cannot be a model id. */
function modelFrom(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const v = env[name]?.trim();
  if (!v) return fallback;
  if (!MODEL_ID.test(v)) throw new RuntimeConfigError(`${name} is not a valid model id.`);
  return v;
}

export interface AiProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  active: boolean;
  detail: string;
}

export interface SummaryRequest {
  question: string;
  country: string | null;
  context: string;
  fallback: string;
  /** GLD's deterministic risk result. The model is told it and may not lower it. */
  risk?: { level: "low" | "medium" | "high" | "critical"; lawyer_review: boolean; reasons: string[] };
}
export interface SummaryResult {
  text: string;
  provenance: Provenance;
  error: string | null;
}

/** A model call that must return JSON. The caller supplies the instructions and validates the output. */
export type JsonCompleter = (req: { system: string; user: string; maxTokens?: number }) => Promise<string>;

type Writer = { id: "claude" | "gemini"; name: string; generator: AnswerGenerator; json: JsonCompleter | null };

export const GEMINI_FREE_TIER_WARNING =
  "Free tier: Google may use inputs to improve its products and human reviewers may read them. Use made-up test data only; switch to a paid provider before real clients use GLD.";

export class AiProvider {
  readonly #writer: Writer | null;
  readonly #claudeConfigured: boolean;
  readonly #geminiConfigured: boolean;
  readonly #geminiModel: string;
  readonly #claudeModel: string;

  constructor(options: { claude?: AnswerGenerator | null; gemini?: AnswerGenerator | null; json?: JsonCompleter | null; env?: NodeJS.ProcessEnv } = {}) {
    const env = options.env ?? process.env;
    const forced = env.GLD_AI?.trim() || undefined;
    if (forced && !["rules", "claude", "gemini"].includes(forced)) throw new RuntimeConfigError(`GLD_AI must be "rules", "claude" or "gemini" (got "${forced}").`);
    this.#geminiModel = modelFrom(env, "GEMINI_MODEL", DEFAULT_GEMINI_MODEL);
    this.#claudeModel = modelFrom(env, "GLD_CLAUDE_MODEL", DEFAULT_CLAUDE_MODEL);
    // Injected writers (tests) take precedence over the environment.
    const injected = options.claude !== undefined || options.gemini !== undefined;
    this.#claudeConfigured = options.claude !== undefined ? options.claude !== null : !injected && forced !== "rules" && Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || forced === "claude");
    this.#geminiConfigured = options.gemini !== undefined ? options.gemini !== null : !injected && forced !== "rules" && Boolean(env.GEMINI_API_KEY);

    // Injected writers (tests) get a JSON completer only when one is injected too.
    const json = (real: () => JsonCompleter, injectedWriter: boolean): JsonCompleter | null => (options.json !== undefined ? options.json : injectedWriter ? null : real());
    const claude = (): Writer => ({ id: "claude", name: `Claude (${this.#claudeModel})`, generator: options.claude ?? claudeAnswerGenerator({ model: this.#claudeModel }), json: json(() => claudeJsonCompleter({ model: this.#claudeModel }), !!options.claude) });
    const gemini = (): Writer => ({ id: "gemini", name: `Gemini (${this.#geminiModel}, free tier)`, generator: options.gemini ?? geminiAnswerGenerator({ apiKey: env.GEMINI_API_KEY!, model: this.#geminiModel }), json: json(() => geminiJsonCompleter({ apiKey: env.GEMINI_API_KEY!, model: this.#geminiModel }), !!options.gemini) });
    if (forced === "gemini" && this.#geminiConfigured) this.#writer = gemini();
    else if (this.#claudeConfigured) this.#writer = claude();
    else if (this.#geminiConfigured) this.#writer = gemini();
    else this.#writer = null;
  }

  /** The JSON completer of the active writer, or null when only the rules engine is available. */
  get json(): { engine: "claude" | "gemini"; complete: JsonCompleter } | null {
    const w = this.#writer;
    return w?.json ? { engine: w.id, complete: w.json } : null;
  }

  /** Whether Anthropic credentials are configured (live research needs them). */
  get claudeConfigured(): boolean {
    return this.#claudeConfigured;
  }
  /** The Claude model used for answers, intake questions and live research. */
  get claudeModel(): string {
    return this.#claudeModel;
  }
  get geminiConfigured(): boolean {
    return this.#geminiConfigured;
  }
  /** The writer in use: "claude", "gemini" or "rules". */
  get active(): "claude" | "gemini" | "rules" {
    return this.#writer?.id ?? "rules";
  }

  status(): AiProviderStatus[] {
    const active = this.active;
    return [
      {
        id: "claude",
        label: `Anthropic Claude (${this.#claudeModel})`,
        configured: this.#claudeConfigured,
        active: active === "claude",
        detail: this.#claudeConfigured ? "Credentials configured; writes answer summaries and runs live research." : "Not configured: set ANTHROPIC_API_KEY to enable Claude answers and live research.",
      },
      {
        id: "gemini",
        label: `Google Gemini (${this.#geminiModel})`,
        configured: this.#geminiConfigured,
        active: active === "gemini",
        detail: this.#geminiConfigured ? `Writes answer summaries. ${GEMINI_FREE_TIER_WARNING}` : "Not configured: set GEMINI_API_KEY (UAT only).",
      },
      { id: "rules", label: "GLD rules engine", configured: true, active: active === "rules", detail: "Deterministic, offline. Used for triage, matching and structure, and for summaries when no AI model is configured." },
    ];
  }

  async summarise(req: SummaryRequest): Promise<SummaryResult> {
    const rules: Provenance = { engine: "rules", label: "Rules-based analysis (demo: no AI model connected)", verified: false };
    const writer = this.#writer;
    if (!writer) return { text: req.fallback, provenance: rules, error: null };
    try {
      const question = `${req.question}\n\nContext gathered by the platform, including extracts of the customer's documents (cite only the provisions listed here; note whether the research is labelled as sample data; never invent statutes or cases):\n${req.context}`.slice(0, 16_000);
      const riskHeader = req.risk
        ? `Risk assessed by GLD's rules (authoritative; do not describe it as lower): ${req.risk.level}. Lawyer review required: ${req.risk.lawyer_review ? "yes" : "no"}.${req.risk.reasons.length ? ` Reasons: ${req.risk.reasons.join(" ")}` : ""}\n\n`
        : "";
      const request = { question: riskHeader + question, document_type: "none" as const, ...(req.country ? { jurisdiction: req.country } : {}) };
      const triaged = legacyTriage(request);
      // The model sees GLD's risk level, never a lower one from the generic re-triage.
      const order = ["low", "medium", "high"] as const;
      const gld = req.risk ? (req.risk.level === "critical" ? "high" : req.risk.level) : "low";
      const level = order.indexOf(gld) > order.indexOf(triaged.risk_level) ? gld : triaged.risk_level;
      const text = await writer.generator.generate({ ...request, document_type: "none" }, { ...triaged, risk_level: level });
      return { text: text.trim(), provenance: { engine: writer.id, label: "AI Analysis · not reviewed by a lawyer", verified: false }, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { text: req.fallback, provenance: { ...rules, label: "Rules-based analysis (the AI model was unavailable)" }, error: message };
    }
  }
}
