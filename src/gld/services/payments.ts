// PaymentService v1 with a provider adapter. The built-in adapter is a sandbox: no money
// moves and no card details are ever collected or stored, by GLD or by the adapter. A live
// provider (e.g. Stripe) would plug in here with hosted checkout, so card data never
// touches GLD either way.

import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { AuditService, GldError, parse, type Ctx, type ServiceContract } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import type { Payment } from "../model.js";

export const PAYMENT_VERSION = "payments@1.0.0";

export interface PaymentAdapter {
  id: string;
  label: string;
  mode: "sandbox" | "live" | "disabled";
  connected(): boolean;
  /** Starts a payment and returns the provider's reference. */
  create(amountMinor: number, currency: string, description: string): Promise<{ reference: string }>;
  /** Confirms it. Sandbox scenarios let the demo exercise failures. */
  confirm(reference: string, scenario: "succeed" | "decline"): Promise<{ status: "succeeded" | "failed"; failure_reason: string | null }>;
}

/** Sandbox adapter: deterministic, offline, labelled as such everywhere. */
export class SandboxPaymentAdapter implements PaymentAdapter {
  readonly id = "sandbox";
  readonly label = "GLD sandbox payments (no real money)";
  readonly mode = "sandbox" as const;
  connected() {
    return true;
  }
  async create() {
    return { reference: `sbx_${randomBytes(8).toString("hex")}` };
  }
  async confirm(_reference: string, scenario: "succeed" | "decline") {
    return scenario === "decline" ? { status: "failed" as const, failure_reason: "Sandbox: payment declined (test scenario)." } : { status: "succeeded" as const, failure_reason: null };
  }
}

/**
 * Used when no payment provider is configured (production default). Nothing is charged and no
 * ticket can be activated by payment; the customer is told payments are unavailable.
 */
export class DisabledPaymentAdapter implements PaymentAdapter {
  readonly id = "disabled";
  readonly label = "Payments not configured";
  readonly mode = "disabled" as const;
  connected() {
    return false;
  }
  async create(): Promise<{ reference: string }> {
    throw new GldError("unavailable", PAYMENTS_UNAVAILABLE);
  }
  async confirm(): Promise<{ status: "succeeded" | "failed"; failure_reason: string | null }> {
    throw new GldError("unavailable", PAYMENTS_UNAVAILABLE);
  }
}

export const PAYMENTS_UNAVAILABLE = "Online payment is not available yet: no payment provider is configured. Please contact GLD support to arrange payment.";

/** Only a scenario is accepted. Any card field is rejected by the strict schema. */
export const ConfirmPaymentSchema = z.object({ scenario: z.enum(["succeed", "decline"]).default("succeed") }).strict();

export const PAYMENT_CONTRACT: ServiceContract = {
  name: "PaymentService",
  version: PAYMENT_VERSION,
  description: "Creates and confirms payments for attorney quotes through a provider adapter; never handles card details.",
  operations: { confirm: { input: ConfirmPaymentSchema as never, output: "Payment" } },
};

export class PaymentService {
  readonly contract = PAYMENT_CONTRACT;
  readonly payments: Repo<Payment>;
  constructor(
    db: GldDatabase,
    readonly adapter: PaymentAdapter,
    private readonly audit: AuditService,
    private readonly now: () => Date,
    /** Whether the customer may choose a sandbox outcome. False in production (see runtime.ts). */
    private readonly options: { outcomeSelectable?: boolean } = {},
  ) {
    this.payments = db.table<Payment>("payments", (p) => ({ org_id: p.org_id, ref: p.ticket_id, status: p.status, owner_id: p.created_by }));
  }

  async create(ctx: Ctx, p: { org_id: string; matter_id: string; ticket_id: string; quote_id: string; amount_minor: number; currency: string; description: string }): Promise<Payment> {
    if (!this.adapter.connected()) throw new GldError("unavailable", PAYMENTS_UNAVAILABLE);
    const { reference } = await this.adapter.create(p.amount_minor, p.currency, p.description);
    const payment: Payment = {
      id: randomUUID(),
      org_id: p.org_id,
      matter_id: p.matter_id,
      ticket_id: p.ticket_id,
      quote_id: p.quote_id,
      amount_minor: p.amount_minor,
      currency: p.currency,
      status: "requires_confirmation",
      adapter: this.adapter.id,
      reference,
      failure_reason: null,
      created_by: ctx.user?.id ?? "system",
      created_at: this.now().toISOString(),
      confirmed_at: null,
    };
    this.payments.put(payment);
    return payment;
  }

  async confirm(ctx: Ctx, paymentId: string, input: unknown): Promise<Payment> {
    const { scenario } = parse(ConfirmPaymentSchema, input ?? {}, "payment confirmation");
    // A customer can never choose the outcome of a payment outside development and tests.
    if (scenario !== "succeed" && (this.adapter.mode !== "sandbox" || this.options.outcomeSelectable === false)) {
      throw new GldError("validation", "The payment outcome cannot be chosen here.");
    }
    const p = this.payments.get(paymentId);
    if (!p) throw new GldError("not_found", "Payment not found.");
    if (p.status === "succeeded") return p;
    if (p.status !== "requires_confirmation") throw new GldError("conflict", "Start a new payment to try again.");
    const r = await this.adapter.confirm(p.reference, scenario);
    p.status = r.status;
    p.failure_reason = r.failure_reason;
    p.confirmed_at = this.now().toISOString();
    this.payments.put(p);
    const amount = `${(p.amount_minor / 100).toFixed(2)} ${p.currency}`;
    this.audit.record(ctx, r.status === "succeeded" ? "payment.succeeded" : "payment.failed", { type: "ticket", id: p.ticket_id }, r.status === "succeeded" ? `${amount} paid (${this.adapter.label}, ref ${p.reference}).` : `${amount} failed: ${r.failure_reason}`, p.org_id);
    return p;
  }

  forTicket(ticketId: string): Payment[] {
    return this.payments.list({ ref: ticketId });
  }
  list(orgId?: string): Payment[] {
    return this.payments.list(orgId ? { org_id: orgId } : {}).reverse();
  }
}
