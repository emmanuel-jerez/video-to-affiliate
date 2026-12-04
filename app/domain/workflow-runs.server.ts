import { Effect, Layer } from "effect";
import { getRun } from "workflow/api";
import { WorkflowRunNotFoundError } from "workflow/errors";
import { WorkflowRunLookupError, WorkflowRuns } from "./workflow-runs";

export const workflowRunsLayer = Layer.succeed(
  WorkflowRuns,
  WorkflowRuns.of({
    status: Effect.fn("WorkflowRuns.status")(function* (runId) {
      return yield* Effect.tryPromise({
        try: () => getRun(runId).status,
        catch: (cause) => new WorkflowRunLookupError({ cause }),
      }).pipe(
        Effect.catchTag("WorkflowRunLookupError", (error) =>
          WorkflowRunNotFoundError.is(error.cause) ? Effect.succeed("missing" as const) : Effect.fail(error),
        ),
        Effect.timeoutOrElse({
          duration: "3 seconds",
          orElse: () => Effect.fail(new WorkflowRunLookupError({ cause: new Error("Run status lookup timed out") })),
        }),
      );
    }),
  }),
);
