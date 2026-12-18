// Shared plumbing for GLD services: errors, versioned service contracts with validation and
// run logging, the audit log, and the request context (who is acting, for which organisation).

import { randomUUID } from "node:crypto";
import { z, type ZodType } from "zod";
import type { GldDatabase, Repo } from "./db.js";
import type { AiRun, AuditLog, PublicUser, Role } from "./model.js";

export type GldErrorCode = "validation" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "payment_failed" | "unavailable" | "rate_limited";
const STATUS: Record<GldErrorCode, number> = { validation: 400, unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409, payment_failed: 402, unavailable: 503, rate_limited: 429 };

export class GldError extends Error {
  constructor(
    readonly code: GldErrorCode,
    message: string,
    readonly issues?: { path: string; message: string }[],
  ) {
    super(message);
    this.name = "GldError";
  }
  get status(): number {
    return STATUS[this.code];
  }
}

/** Who is acting. Services check permissions against this, never against request bodies. */
export interface Ctx {
  user: PublicUser | null;
  /** System jobs (seeding, payment webhooks) act without a user. */
  system?: boolean;
}
export const systemCtx: Ctx = { user: null, system: true };

export function requireUser(ctx: Ctx): PublicUser {
  if (!ctx.user) throw new GldError("unauthenticated", "Sign in to continue.");
  return ctx.user;
}
export function requireRole(ctx: Ctx, ...roles: Role[]): PublicUser {
  const u = requireUser(ctx);
  if (!roles.includes(u.role)) throw new GldError("forbidden", "Your role can't do this.");
  return u;
}
/** Customers may only touch their own organisation's records; admins see all. */
export function assertOrgAccess(ctx: Ctx, orgId: string | null): void {
  if (ctx.system) return;
  const u = requireUser(ctx);
  if (u.role === "admin") return;
  if (u.role === "customer" && u.org_id && u.org_id === orgId) return;
  throw new GldError("not_found", "Not found.");
}

export function parse<T>(schema: ZodType<T>, input: unknown, what: string): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new GldError("validation", `Invalid ${what}.`, r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
  }
  return r.data;
}

/** A versioned service interface: name, version, and one schema per operation's input. */
export interface ServiceContract {
  name: string;
  version: string;
  description: string;
  /** Output is a schema for the AI modules (see contracts.ts); a type name for the others. */
  operations: Record<string, { input: ZodType<unknown>; output: ZodType<unknown> | string }>;
}

/**
 * Runs one service operation: validates the input, times it, and records an AI run (for
 * the AI modules) so admins can see which modules processed which matter.
 */
export class RunLogger {
  readonly runs: Repo<AiRun>;
  constructor(db: GldDatabase, private readonly now: () => Date) {
    this.runs = db.table<AiRun>("ai_runs", (r) => ({ org_id: r.org_id, ref: r.matter_id, status: r.status, owner_id: r.service }));
  }
  /**
   * Calls one operation of an AI module through its contract: the input is validated against
   * the operation's input schema, the output against its output schema, and the run is logged
   * under the contract's name and version. The engine comes from the output's provenance, so
   * the log says what actually produced it (for example, sample data after a live fallback).
   */
  async call<O>(
    contract: ServiceContract,
    operation: string,
    scope: { org_id: string | null; matter_id: string | null; engine: AiRun["engine"] },
    input: unknown,
    fn: (input: never) => O | Promise<O>,
    summarize: (out: O) => string,
  ): Promise<O> {
    const op = contract.operations[operation];
    if (!op || typeof op.output === "string") throw new Error(`${contract.name} has no schema-checked operation "${operation}".`);
    const outputSchema = op.output;
    const meta = { service: contract.name, version: contract.version, operation, org_id: scope.org_id, matter_id: scope.matter_id, engine: scope.engine };
    let engine = scope.engine;
    const out = await this.run(
      meta,
      async () => {
        const parsed = parse(op.input, input, `${contract.name}.${operation} input`);
        const result = await fn(parsed as never);
        const checked = outputSchema.safeParse(result);
        if (!checked.success) {
          const issues = checked.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
          throw new GldError("unavailable", `${contract.name}.${operation} returned output that breaks its contract (${issues}).`);
        }
        const produced = (result as { provenance?: { engine?: AiRun["engine"] } }).provenance?.engine;
        if (produced) engine = produced;
        return result;
      },
      summarize,
      () => engine,
    );
    return out;
  }

  async run<T>(
    meta: { service: string; version: string; operation: string; org_id: string | null; matter_id: string | null; engine: AiRun["engine"] },
    fn: () => Promise<T>,
    summarize: (out: T) => string,
    /** The engine to log, read after the call (it can depend on the output). */
    engine: () => AiRun["engine"] = () => meta.engine,
  ): Promise<T> {
    const start = Date.now();
    try {
      const out = await fn();
      this.runs.put({ id: randomUUID(), ...meta, engine: engine(), status: "ok", duration_ms: Date.now() - start, summary: summarize(out).slice(0, 500), error: null, created_at: this.now().toISOString() });
      return out;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.runs.put({ id: randomUUID(), ...meta, status: "error", duration_ms: Date.now() - start, summary: "", error: message.slice(0, 500), created_at: this.now().toISOString() });
      throw error;
    }
  }
}

export class AuditService {
  readonly logs: Repo<AuditLog>;
  constructor(db: GldDatabase, private readonly now: () => Date) {
    this.logs = db.table<AuditLog>("audit_logs", (l) => ({ org_id: l.org_id, ref: l.target.id, status: l.action }));
  }
  record(ctx: Ctx, action: string, target: AuditLog["target"], detail: string, orgId: string | null): AuditLog {
    const u = ctx.user;
    return this.logs.put({
      id: randomUUID(),
      org_id: orgId,
      actor: u ? { user_id: u.id, role: u.role, name: u.name } : { user_id: null, role: "system", name: "GLD platform" },
      action,
      target,
      detail,
      created_at: this.now().toISOString(),
    });
  }
  /** Most recent first. */
  list(query: { org_id?: string; target_id?: string; limit?: number } = {}): AuditLog[] {
    const rows = this.logs.list({ ...(query.org_id ? { org_id: query.org_id } : {}), ...(query.target_id ? { ref: query.target_id } : {}) });
    return rows.reverse().slice(0, query.limit ?? 500);
  }
}

export const idSchema = z.string().trim().min(1).max(100);
export const text = (max: number) => z.string().trim().min(1).max(max);
