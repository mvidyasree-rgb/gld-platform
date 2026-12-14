// Fixed-step workflow runner. A workflow is a validated input schema plus an
// ordered list of steps; the runner loads optional context once, runs each step in
// order, records outcomes and timestamps, and isolates step errors.

import type { ZodType } from "zod";
import type { ContextQuery, ReviewContextSource } from "./context.js";
import { parseOrThrow } from "./errors.js";
import { ReviewContextSchema, type ReviewContext } from "./schemas.js";

export type StepStatus = "passed" | "needs_attention" | "failed" | "skipped";
export type WorkflowStatus = "completed" | "needs_attention" | "failed";

export interface StepOutcome {
  status: Exclude<StepStatus, "failed"> | "failed";
  summary: string;
  data?: unknown;
}

export interface StepResult {
  id: string;
  title: string;
  status: StepStatus;
  summary: string;
  data: unknown;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface StepContext<I> {
  input: I;
  /** Context from the context source, or null if none was configured or loading failed. */
  context: ReviewContext | null;
  /** Results of the steps that have already run, by step id. */
  results: Readonly<Record<string, StepResult>>;
  now(): Date;
}

export interface WorkflowStep<I> {
  id: string;
  title: string;
  run(ctx: StepContext<I>): StepOutcome | Promise<StepOutcome>;
}

export interface WorkflowDefinition<I> {
  id: string;
  name: string;
  description: string;
  input_schema: ZodType<I>;
  steps: readonly WorkflowStep<I>[];
  /** How to ask the context source for context; omit if the workflow takes none. */
  contextQuery?(input: I): ContextQuery;
  /** One-line summary of a finished run. */
  summarize?(run: Omit<WorkflowRun, "summary">): string;
}

export interface WorkflowHooks {
  onStepStart?(step: { id: string; title: string }): void | Promise<void>;
  onStepComplete?(result: StepResult): void | Promise<void>;
}

export interface WorkflowRunOptions {
  /** Plug-in point for doc_vault (see docVaultContextSource). */
  contextSource?: ReviewContextSource;
  hooks?: WorkflowHooks;
  /** Stop after a step fails; later steps are marked skipped (default true). */
  stopOnFailure?: boolean;
  now?: () => Date;
}

export interface WorkflowRun {
  workflow_id: string;
  name: string;
  status: WorkflowStatus;
  started_at: string;
  finished_at: string;
  context: ReviewContext | null;
  context_error: string | null;
  steps: StepResult[];
  summary: string;
}

/** Keeps a workflow's input type linked to its steps. */
export function defineWorkflow<I>(definition: WorkflowDefinition<I>): WorkflowDefinition<I> {
  const ids = new Set<string>();
  for (const step of definition.steps) {
    if (ids.has(step.id)) throw new Error(`Workflow "${definition.id}" has duplicate step id "${step.id}".`);
    ids.add(step.id);
  }
  return definition;
}

export async function runWorkflow<I>(
  definition: WorkflowDefinition<I>,
  rawInput: unknown,
  options: WorkflowRunOptions = {},
): Promise<WorkflowRun> {
  const input = parseOrThrow(definition.input_schema, rawInput, `${definition.id} input`);
  const now = options.now ?? (() => new Date());
  const stopOnFailure = options.stopOnFailure ?? true;
  const started_at = now().toISOString();

  let context: ReviewContext | null = null;
  let context_error: string | null = null;
  if (options.contextSource && definition.contextQuery) {
    try {
      context = ReviewContextSchema.parse(await options.contextSource.getReviewContext(definition.contextQuery(input)));
    } catch (error) {
      // Context is optional: record the problem and carry on without it.
      context_error = error instanceof Error ? error.message : String(error);
    }
  }

  const results: Record<string, StepResult> = {};
  const steps: StepResult[] = [];
  let halted = false;

  for (const step of definition.steps) {
    let result: StepResult;
    if (halted) {
      result = { id: step.id, title: step.title, status: "skipped", summary: "Skipped because an earlier step failed.", data: null, error: null, started_at: null, finished_at: null };
    } else {
      await options.hooks?.onStepStart?.({ id: step.id, title: step.title });
      const stepStart = now().toISOString();
      try {
        const outcome = await step.run({ input, context, results, now });
        result = { id: step.id, title: step.title, status: outcome.status, summary: outcome.summary, data: outcome.data ?? null, error: null, started_at: stepStart, finished_at: now().toISOString() };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result = { id: step.id, title: step.title, status: "failed", summary: `Step failed: ${message}`, data: null, error: message, started_at: stepStart, finished_at: now().toISOString() };
      }
      if (result.status === "failed" && stopOnFailure) halted = true;
      await options.hooks?.onStepComplete?.(result);
    }
    results[step.id] = result;
    steps.push(result);
  }

  const status: WorkflowStatus = steps.some((s) => s.status === "failed")
    ? "failed"
    : steps.some((s) => s.status === "needs_attention")
      ? "needs_attention"
      : "completed";
  const run = { workflow_id: definition.id, name: definition.name, status, started_at, finished_at: now().toISOString(), context, context_error, steps };
  const summary =
    definition.summarize?.(run) ??
    `${definition.name}: ${status.replace("_", " ")} (${steps.filter((s) => s.status === "passed").length}/${steps.length} steps passed).`;
  return { ...run, summary };
}
