import { GEMINI_FREE_TIER_WARNING } from "./ai.js";
// Integration adapters and their real status. "not_connected" means there is an adapter
// slot but no credentials or implementation behind it; the UI shows it that way.

export type IntegrationStatus = "connected" | "sandbox" | "sample" | "built_in" | "not_connected";
export interface Integration {
  id: string;
  category: "AI" | "Research" | "Payments" | "Email" | "Messaging" | "Voice" | "Storage" | "Notifications";
  label: string;
  status: IntegrationStatus;
  detail: string;
}

export function integrationCatalogue(state: { payments?: "sandbox" | "disabled"; claudeConfigured: boolean; geminiConfigured?: boolean; activeAi?: string; dbFile: string; keySource: string; researchLive: boolean }): Integration[] {
  return [
    { id: "claude", category: "AI", label: "Anthropic Claude", status: state.claudeConfigured ? "connected" : "not_connected", detail: state.claudeConfigured ? "Writes AI answer summaries and runs live research." : "Set ANTHROPIC_API_KEY for Claude answers and live research (production)." },
    { id: "gemini", category: "AI", label: "Google Gemini (free tier, UAT)", status: state.geminiConfigured ? "connected" : "not_connected", detail: state.geminiConfigured ? `${state.activeAi === "gemini" ? "Writes AI answer summaries. " : "Configured but not in use (Claude takes priority). "}${GEMINI_FREE_TIER_WARNING}` : "Set GEMINI_API_KEY for UAT summaries. The free tier has no search grounding, so research stays on the sample library." },
    { id: "rules", category: "AI", label: "GLD rules engine", status: "built_in", detail: "Triage, extraction, matching, risk and confidence. Deterministic and offline." },
    { id: "research-sample", category: "Research", label: "GLD sample source library", status: "sample", detail: "Summaries of real provisions for UK, EU, Germany, France, Ireland and India. Not a verified legal database." },
    { id: "research-live", category: "Research", label: "Live legal research (Claude web search of official sources)", status: state.researchLive ? "connected" : "not_connected", detail: state.researchLive ? "Searches official legislation, court and government sites per jurisdiction; only sources returned by the search are cited." : "Needs ANTHROPIC_API_KEY. Without it, research uses the sample library." },
    state.payments === "disabled"
      ? { id: "payments-sandbox", category: "Payments", label: "Sandbox payments", status: "not_connected", detail: "Disabled (production default). Customers cannot pay online until a live provider is connected." }
      : { id: "payments-sandbox", category: "Payments", label: "Sandbox payments", status: "sandbox", detail: "No real money moves. GLD never collects or stores card details." },
    { id: "payments-live", category: "Payments", label: "Card payments (hosted checkout)", status: "not_connected", detail: "Adapter slot (PaymentAdapter) for a provider such as Stripe Checkout." },
    { id: "email", category: "Email", label: "Email intake and notifications", status: "not_connected", detail: "No mail provider configured; notifications are in-app only." },
    { id: "slack", category: "Messaging", label: "Slack", status: "not_connected", detail: "Intake and notification adapter slot." },
    { id: "teams", category: "Messaging", label: "Microsoft Teams", status: "not_connected", detail: "Intake and notification adapter slot." },
    { id: "voice", category: "Voice", label: "Browser speech recognition", status: "built_in", detail: "Uses the browser's Web Speech API where available (Chrome, Edge). Audio is not uploaded to GLD." },
    { id: "storage", category: "Storage", label: "Encrypted local storage", status: "connected", detail: `SQLite at ${state.dbFile}; document content AES-256-GCM encrypted (keys from ${state.keySource}).` },
    { id: "storage-cloud", category: "Storage", label: "Cloud object storage", status: "not_connected", detail: "Adapter slot for S3 / Azure Blob." },
    { id: "in-app", category: "Notifications", label: "In-app notifications", status: "built_in", detail: "Delivered in the notification centre." },
  ];
}
