import type { ZodError } from "zod";

export interface VaultIssue {
  path: string;
  message: string;
}

/** Input failed schema validation. `issues` lists every problem, with dotted field paths. */
export class VaultValidationError extends Error {
  readonly issues: VaultIssue[];

  constructor(operation: string, zodError: ZodError) {
    const issues = zodError.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    super(`Invalid ${operation}: ${issues.map((i) => `${i.path || "(root)"}: ${i.message}`).join("; ")}`, {
      cause: zodError,
    });
    this.name = "VaultValidationError";
    this.issues = issues;
  }
}

export class VaultNotFoundError extends Error {
  constructor(readonly id: string) {
    super(`No vault record with id "${id}".`);
    this.name = "VaultNotFoundError";
  }
}
