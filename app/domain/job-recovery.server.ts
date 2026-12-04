import { Clock, Effect, Layer } from "effect";
import { DatabaseError } from "../db/database";
import { JobRecovery } from "./job-recovery";
import { Jobs } from "./jobs";
import { WorkflowRuns } from "./workflow-runs";

export const JOB_RECOVERY_GRACE_MS = 15 * 60 * 1000;

const runLost = {
  code: "RUN_LOST",
  message: "Processing stopped before finishing. Please try again.",
  retryable: true,
};

export function makeJobRecovery(
  jobs: Jobs["Service"],
  runs: WorkflowRuns["Service"],
  graceMs = JOB_RECOVERY_GRACE_MS,
): JobRecovery["Service"] {
  return JobRecovery.of({
    reconcile: Effect.fn("JobRecovery.reconcile")(function* (access, id) {
      const job = yield* jobs.get(access, id);
      if (job.status === "succeeded" || job.status === "failed") return job;
      if (job.status === "queued") {
        if ((yield* Clock.currentTimeMillis) - Date.parse(job.updatedAt) <= graceMs) return job;
        return yield* jobs
          .abandonQueued(access, job.id, job.attempts, runLost)
          .pipe(Effect.catchTag("InvalidContent", Effect.die));
      }
      if (job.workflowRunId === null) return yield* new DatabaseError({ message: "Running job has no workflow run" });

      // Read the external status before opening a transition's transaction.
      const status = yield* runs
        .status(job.workflowRunId)
        .pipe(Effect.catch((error) => Effect.logWarning(error._tag).pipe(Effect.as(null))));
      if (status === null || status === "pending" || status === "running") return job;
      if (status === "missing" && (yield* Clock.currentTimeMillis) - Date.parse(job.updatedAt) <= graceMs) return job;

      return yield* jobs.fail({ workspaceId: job.workspaceId, jobId: job.id, runId: job.workflowRunId }, runLost).pipe(
        Effect.catchTags({
          InvalidContent: Effect.die,
          StaleJobRun: () => jobs.get(access, id),
        }),
      );
    }),
  });
}

export const jobRecoveryLayer = Layer.effect(
  JobRecovery,
  Effect.gen(function* () {
    const jobs = yield* Jobs;
    const runs = yield* WorkflowRuns;
    return makeJobRecovery(jobs, runs);
  }),
);
