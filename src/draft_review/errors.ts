import type { ZodError, ZodType } from "zod";

export interface DraftReviewIssue {
  path: string;
  message: string;
}

/** Input failed validation. `issues` lists every problem with a dotted field path. */
export class DraftReviewValidationError extends Error {
  readonly issues: DraftReviewIssue[];

  constructor(operation: string, issues: DraftReviewIssue[], cause?: ZodError) {
    super(`Invalid ${operation}: ${issues.map((i) => `${i.path || "(root)"}: ${i.message}`).join("; ")}`, { cause });
    this.name = "DraftReviewValidationError";
    this.issues = issues;
  }

  static fromZod(operation: string, error: ZodError, pathPrefix = ""): DraftReviewValidationError {
    const issues = error.issues.map((i) => ({
      path: [pathPrefix, ...i.path.map(String)].filter(Boolean).join("."),
      message: i.message,
    }));
    return new DraftReviewValidationError(operation, issues, error);
  }
}

/** Parses with a zod schema, throwing DraftReviewValidationError on failure. */
export function parseOrThrow<T>(schema: ZodType<T>, input: unknown, operation: string, pathPrefix = ""): T {
  const result = schema.safeParse(input);
  if (!result.success) throw DraftReviewValidationError.fromZod(operation, result.error, pathPrefix);
  return result.data;
}
