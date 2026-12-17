// Runtime mode and the safeguards that depend on it, decided in one place from the environment.
//
//   GLD_MODE=production   production mode (set by the Dockerfile). Demo data, the /demo endpoint and the
//                         shared demo password are refused (UAT attorney logins keep working:
//                         they use the same emails with their own generated password); sandbox payments are off unless opted into.
//   GLD_PAYMENTS          "sandbox" or "disabled". Default: "sandbox" outside production,
//                         "disabled" in production. No live payment provider is implemented, so
//                         any other value stops the server rather than pretending payments work.
//
// Invalid settings throw at start-up with a message naming the variable; they are never guessed.

export const DEMO_PASSWORD = "gld-demo-2026";

export type PaymentsMode = "sandbox" | "disabled";

export interface RuntimeConfig {
  production: boolean;
  payments: PaymentsMode;
  /** Whether a customer may choose a sandbox outcome ("decline"). Never in production. */
  paymentOutcomeSelectable: boolean;
  /** Demo logins, sample data and the /demo endpoint. Never in production. */
  demo: boolean;
  /** Start-up warnings for the operator (no secrets in them). */
  warnings: string[];
}

export class RuntimeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeConfigError";
  }
}

export function resolveRuntime(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const mode = env.GLD_MODE?.trim();
  if (mode && !["production", "development", "test"].includes(mode)) throw new RuntimeConfigError(`GLD_MODE must be "production", "development" or "test" (got "${mode}").`);
  const production = mode === "production";

  const requested = env.GLD_PAYMENTS?.trim().toLowerCase();
  if (requested && requested !== "sandbox" && requested !== "disabled") {
    throw new RuntimeConfigError(
      `GLD_PAYMENTS="${requested}" is not supported. GLD has no live payment provider yet; use "disabled" (or "sandbox" for UAT with test data only). A live provider needs an adapter, credentials and webhook verification first.`,
    );
  }
  const payments: PaymentsMode = requested === "sandbox" || requested === "disabled" ? requested : production ? "disabled" : "sandbox";

  const warnings: string[] = [];
  if (production && payments === "sandbox") warnings.push("GLD_PAYMENTS=sandbox in production mode: tickets activate without real payment. Use for UAT with test data only.");
  if (production && payments === "disabled") warnings.push("Payments are disabled (no live provider configured): customers cannot pay for attorney consultations.");

  return { production, payments, paymentOutcomeSelectable: !production && payments === "sandbox", demo: !production, warnings };
}
