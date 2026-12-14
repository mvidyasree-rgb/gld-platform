import type { ZodError, ZodType } from "zod";

export interface ResearchIssue {
  path: string;
  message: string;
}

/** Input failed validation. `issues` lists every problem with a dotted field path. */
export class ResearchValidationError extends Error {
  readonly issues: ResearchIssue[];

  constructor(operation: string, issues: ResearchIssue[], cause?: ZodError) {
    super(`Invalid ${operation}: ${issues.map((i) => `${i.path || "(root)"}: ${i.message}`).join("; ")}`, { cause });
    this.name = "ResearchValidationError";
    this.issues = issues;
  }
}

export function parseOrThrow<T>(schema: ZodType<T>, input: unknown, operation: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
    throw new ResearchValidationError(operation, issues, result.error);
  }
  return result.data;
}
