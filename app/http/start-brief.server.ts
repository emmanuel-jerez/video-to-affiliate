import { Effect, Predicate } from "effect";
import { start } from "workflow/api";
import { generateBrief } from "../../workflows/generate-brief";
import { Jobs } from "../domain/jobs";
import type { AccessContext, Job } from "../domain/records";

export const startBrief = Effect.fn("startBrief")(function* (access: AccessContext, job: Job) {
  const jobs = yield* Jobs;
  const started = yield* Effect.tryPromise({
    try: () => start(generateBrief, [{ workspaceId: job.workspaceId, jobId: job.id, attempt: job.attempts }]),
    catch: (error) =>
      Predicate.hasProperty(error, "_tag") && typeof error._tag === "string"
        ? error._tag
        : error instanceof Error
          ? error.constructor.name
          : typeof error,
  }).pipe(Effect.result);
  switch (started._tag) {
    case "Success":
      return;
    case "Failure":
      console.error(started.failure);
      yield* jobs.abandonQueued(access, job.id, job.attempts, {
        code: "RUN_LOST",
        message: "Processing could not start. Please retry.",
        retryable: true,
      });
      return;
    default:
      return yield* Effect.die(started satisfies never);
  }
});
