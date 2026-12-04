import { Context, Data, type Effect } from "effect";

export type WorkflowRunStatus = "pending" | "running" | "completed" | "failed" | "cancelled" | "missing";

export class WorkflowRunLookupError extends Data.TaggedError("WorkflowRunLookupError")<{ cause: unknown }> {}

export class WorkflowRuns extends Context.Service<
  WorkflowRuns,
  {
    status(runId: string): Effect.Effect<WorkflowRunStatus, WorkflowRunLookupError>;
  }
>()("app/domain/WorkflowRuns") {}
