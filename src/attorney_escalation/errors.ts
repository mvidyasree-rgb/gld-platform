import type { ZodError, ZodType } from "zod";

export interface EscalationIssue {
  path: string;
  message: string;
}

/** Input failed schema validation. `issues` lists each problem with a dotted field path. */
export class EscalationValidationError extends Error {
  readonly issues: EscalationIssue[];

  constructor(operation: string, issues: EscalationIssue[], cause?: ZodError) {
    super(`Invalid ${operation}: ${issues.map((i) => `${i.path || "(root)"}: ${i.message}`).join("; ")}`, { cause });
    this.name = "EscalationValidationError";
    this.issues = issues;
  }
}

export type EscalationErrorCode =
  | "not_found"
  | "invalid_transition"
  | "forbidden"
  | "not_assigned"
  | "attorney_ineligible"
  | "no_match"
  | "no_fee"
  | "quote_expired"
  | "quote_used";

/** A valid request that the current state doesn't allow (wrong status, wrong person, expired quote...). */
export class EscalationError extends Error {
  constructor(
    readonly code: EscalationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EscalationError";
  }
}

export function parseOrThrow<T>(schema: ZodType<T>, input: unknown, operation: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
    throw new EscalationValidationError(operation, issues, result.error);
  }
  return result.data;
}
