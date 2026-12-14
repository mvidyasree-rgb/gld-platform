// AI provider layer. GLD's AI services ask for prose (an executive summary) through a
// provider; everything structured is computed by rules. The Claude provider reuses the
// existing Anthropic integration (claudeAnswerGenerator) and is used only when credentials
// are configured. Without them the deterministic rules writer is used, and outputs say so.
// A failed Claude call falls back to the rules writer and is reported, never hidden.

import { claudeAnswerGenerator, DEFAULT_CLAUDE_MODEL } from "../ai_answer/index.js";
import type { AnswerGenerator } from "../ai_answer/index.js";
import { triage as legacyTriage } from "../triage/index.js";
import type { Provenance } from "./model.js";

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
}
export interface SummaryResult {
  text: string;
  provenance: Provenance;
  error: string | null;
}

export class AiProvider {
  readonly #claude: AnswerGenerator | null;
  readonly #configured: boolean;
  constructor(options: { claude?: AnswerGenerator | null; env?: NodeJS.ProcessEnv } = {}) {
    const env = options.env ?? process.env;
    // Only explicit configuration counts. GLD_AI=rules forces the rules writer.
    this.#configured = options.claude !== undefined ? options.claude !== null : env.GLD_AI !== "rules" && Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.GLD_AI === "claude");
    this.#claude = options.claude !== undefined ? options.claude : this.#configured ? claudeAnswerGenerator() : null;
  }

  status(): AiProviderStatus[] {
    return [
      {
        id: "claude",
        label: `Anthropic Claude (${DEFAULT_CLAUDE_MODEL})`,
        configured: this.#configured,
        active: this.#configured,
        detail: this.#configured ? "Credentials configured; used for answer summaries." : "Not configured: set ANTHROPIC_API_KEY (or run `ant auth login` and set GLD_AI=claude) to enable.",
      },
      { id: "rules", label: "GLD rules engine", configured: true, active: !this.#configured, detail: "Deterministic, offline. Used for triage, matching and structure, and for summaries when Claude is not configured." },
    ];
  }

  async summarise(req: SummaryRequest): Promise<SummaryResult> {
    const rules: Provenance = { engine: "rules", label: "Written by the GLD rules engine (no AI model)", verified: false };
    if (!this.#claude) return { text: req.fallback, provenance: rules, error: null };
    try {
      const question = `${req.question}\n\nContext gathered by the platform (research is from a sample library; do not cite anything not listed):\n${req.context}`.slice(0, 10_000);
      const request = { question, document_type: "none" as const, ...(req.country ? { jurisdiction: req.country } : {}) };
      const text = await this.#claude.generate({ ...request, document_type: "none" }, legacyTriage(request));
      return { text: text.trim(), provenance: { engine: "claude", label: `Written by Claude (${DEFAULT_CLAUDE_MODEL}); not reviewed by a lawyer`, verified: false }, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { text: req.fallback, provenance: { ...rules, label: "Written by the GLD rules engine: the Claude call failed" }, error: message };
    }
  }
}
