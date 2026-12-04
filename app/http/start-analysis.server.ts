import { Effect, Predicate } from "effect";
import { start } from "workflow/api";
import { analyzeReference } from "../../workflows/analyze-reference";
import { Jobs } from "../domain/jobs";
import type { AccessContext, Job } from "../domain/records";

export const startAnalysis = Effect.fn("startAnalysis")(function* (access: AccessContext, job: Job) {
  const jobs = yield* Jobs;
  const started = yield* Effect.tryPromise({
    try: () => start(analyzeReference, [{ workspaceId: job.workspaceId, jobId: job.id, attempt: job.attempts }]),
    catch: (error) =>
      Predicate.hasProperty(error, "_tag") && typeof error._tag === "string"
        ? error._tag
        : error instanceof Error
          ? error.constructor.name
          : typeof error,
  }).pipe(Effect.result);
  if (started._tag === "Failure") {
    console.error(started.failure);
    yield* jobs.abandonQueued(access, job.id, job.attempts, {
      code: "RUN_LOST",
      message: "Processing could not start. Please retry.",
      retryable: true,
    });
  }
});
