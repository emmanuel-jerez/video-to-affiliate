import { uploadedSource } from "./support";
import { Clock, Effect, Layer, Logger } from "effect";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { JobRecovery } from "../../app/domain/job-recovery";
import { jobRecoveryLayer, makeJobRecovery } from "../../app/domain/job-recovery.server";
import { Jobs } from "../../app/domain/jobs";
import type { Job } from "../../app/domain/records";
import { WorkflowRunLookupError, WorkflowRuns } from "../../app/domain/workflow-runs";
import * as tables from "../../app/db/schema";
import { analysisFixture } from "../domain-fixtures";
import { analysisMetadata, outcomeTag, pool, unstorableTextCases, withWorkspaces } from "./support";
import { jobIdSchema } from "../../app/domain/ids";
import { randomId } from "../ids";
import type { JobId } from "../../app/domain/ids";

type TestContext = Parameters<Parameters<typeof withWorkspaces>[0]>[0];

async function queuedJob({ services, access }: TestContext) {
  const source = await Effect.runPromise(uploadedSource(services, access, { title: "Recovery subject" }));
  const job = await Effect.runPromise(
    services.jobs
      .create(access, {
        kind: "analyze_reference",
        sourceVideoId: source.id,
        idempotencyKey: randomUUID(),
      })
      .pipe(Effect.map(({ job }) => job)),
  );
  return { job, source, ref: { workspaceId: access.workspaceId, jobId: job.id, runId: randomUUID() } };
}

async function ageJob({ db, access }: TestContext, id: string) {
  await db
    .update(tables.jobs)
    .set({ updatedAt: sql`now() - interval '1 hour'` })
    .where(and(eq(tables.jobs.workspaceId, access.workspaceId), eq(tables.jobs.id, id)));
}

function recovery(jobs: Jobs["Service"], status: WorkflowRuns["Service"]["status"]) {
  return Effect.runPromise(
    JobRecovery.pipe(
      Effect.provide(
        jobRecoveryLayer.pipe(
          Layer.provide(
            Layer.mergeAll(Layer.succeed(Jobs, jobs), Layer.succeed(WorkflowRuns, WorkflowRuns.of({ status }))),
          ),
        ),
      ),
    ),
  );
}

async function waitForJobLocks(blocker: PoolClient, count: number) {
  await expect
    .poll(
      async () => {
        const { rows } = await blocker.query<{ count: number }>(`
      WITH RECURSIVE blocked(pid) AS (
        SELECT pid FROM pg_locks
        WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        UNION
        SELECT locks.pid FROM pg_locks AS locks
        JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(locks.pid))
        WHERE NOT locks.granted
      )
      SELECT count(*)::int AS count FROM blocked
    `);
        return rows[0]?.count;
      },
      { timeout: 5_000, interval: 10 },
    )
    .toBe(count);
}

it.each(["failed", "cancelled", "completed", "missing"] as const)(
  "recovers a running job whose run is %s",
  async (status) => {
    await withWorkspaces(async (context) => {
      const { services, access } = context;
      const { job, ref } = await queuedJob(context);
      await Effect.runPromise(services.jobs.claim(ref, 1));
      if (status === "missing") await ageJob(context, job.id);
      const lookup = vi.fn(() => Effect.succeed(status));
      const service = await recovery(services.jobs, lookup);
      const failed = await Effect.runPromise(service.reconcile(access, job.id));
      expect(failed).toMatchObject({ status: "failed", error: { code: "RUN_LOST", retryable: true } });
      expect(failed.completedAt).not.toBeNull();
      expect(lookup).toHaveBeenCalledExactlyOnceWith(ref.runId);
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(failed);
      expect(await Effect.runPromise(service.reconcile(access, job.id))).toEqual(failed);
      expect(lookup).toHaveBeenCalledTimes(1);
      const retried = await Effect.runPromise(services.jobs.retry(access, job.id));
      expect(retried).toMatchObject({ status: "queued", attempts: 2 });
      expect(
        await Effect.runPromise(services.jobs.claim({ ...ref, runId: randomUUID() }, retried.attempts)),
      ).toMatchObject({ status: "running", attempts: 2 });
    });
  },
);

it("abandons an old queued attempt and fences a late claim before and after retry", async () => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job, ref } = await queuedJob(context);
    await ageJob(context, job.id);
    const lookup = vi.fn(() => Effect.succeed("missing" as const));
    const service = await recovery(services.jobs, lookup);
    const failed = await Effect.runPromise(service.reconcile(access, job.id));
    expect(failed).toMatchObject({
      status: "failed",
      workflowRunId: null,
      attempts: 1,
      error: { code: "RUN_LOST", retryable: true },
    });
    expect(failed.completedAt).not.toBeNull();
    expect(await Effect.runPromise(service.reconcile(access, job.id))).toEqual(failed);
    expect(lookup).not.toHaveBeenCalled();
    expect(await Effect.runPromise(services.jobs.claim(ref, 1).pipe(Effect.flip))).toMatchObject({
      _tag: "StaleJobRun",
    });
    const retried = await Effect.runPromise(services.jobs.retry(access, job.id));
    expect(await Effect.runPromise(services.jobs.claim(ref, 1).pipe(Effect.flip))).toMatchObject({
      _tag: "StaleJobRun",
    });
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(retried);
    expect(
      await Effect.runPromise(services.jobs.claim({ ...ref, runId: randomUUID() }, retried.attempts)),
    ).toMatchObject({ status: "running", attempts: 2 });
  });
});

it.each(["pending", "running", "missing"] as const)("keeps a running job whose run is %s", async (status) => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job, ref } = await queuedJob(context);
    await Effect.runPromise(services.jobs.claim(ref, 1));
    // Active runs remain valid even beyond the grace period; missing runs get that grace period.
    if (status !== "missing") await ageJob(context, job.id);
    const before = await Effect.runPromise(services.jobs.get(access, job.id));
    const lookup = vi.fn(() => Effect.succeed(status));
    const service = await recovery(services.jobs, lookup);
    expect(await Effect.runPromise(service.reconcile(access, job.id))).toEqual(before);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(before);
    expect(lookup).toHaveBeenCalledExactlyOnceWith(ref.runId);
  });
});

it("keeps a young queued job without looking up a run", async () => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job } = await queuedJob(context);
    const lookup = vi.fn(() => Effect.succeed("missing" as const));
    const service = await recovery(services.jobs, lookup);
    expect(await Effect.runPromise(service.reconcile(access, job.id))).toEqual(job);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(job);
    expect(lookup).not.toHaveBeenCalled();
  });
});

it.each(["succeeded", "failed"] as const)("does not look up runs for a %s job", async (status) => {
  await withWorkspaces(async (context) => {
    const { db, services, access } = context;
    const { job, ref } = await queuedJob(context);
    await Effect.runPromise(services.jobs.claim(ref, 1));
    if (status === "succeeded") {
      await db.insert(tables.workspaceMemberships).values(access);
      await Effect.runPromise(
        services.jobs.completeAnalysis(ref, null, { ...analysisMetadata, content: analysisFixture }),
      );
    } else {
      await Effect.runPromise(
        services.jobs.fail(ref, {
          code: "MODEL_FAILED",
          message: "Analysis could not finish.",
          retryable: false,
        }),
      );
    }
    const before = await Effect.runPromise(services.jobs.get(access, job.id));
    const lookup = vi.fn(() => Effect.succeed("failed" as const));
    const service = await recovery(services.jobs, lookup);
    expect(await Effect.runPromise(service.reconcile(access, job.id))).toEqual(before);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(before);
    expect(lookup).not.toHaveBeenCalled();
  });
});

it.each(["completeAnalysis", "fail", "retry"] as const)(
  "preserves the workflow's own %s during a status lookup",
  async (action) => {
    await withWorkspaces(async (context) => {
      const { db, services, access } = context;
      const { job, ref } = await queuedJob(context);
      await Effect.runPromise(services.jobs.claim(ref, 1));
      const ownError = { code: "MODEL_FAILED", message: "Analysis could not finish.", retryable: true };
      if (action === "completeAnalysis") await db.insert(tables.workspaceMemberships).values(access);
      const lookup = vi.fn(() =>
        Effect.gen(function* () {
          if (action === "completeAnalysis")
            yield* services.jobs.completeAnalysis(ref, null, { ...analysisMetadata, content: analysisFixture });
          else {
            yield* services.jobs.fail(ref, ownError);
            if (action === "retry") yield* services.jobs.retry(access, job.id);
          }
          return "failed" as const;
        }).pipe(Effect.orDie),
      );
      const service = await recovery(services.jobs, lookup);
      const reconciled = await Effect.runPromise(service.reconcile(access, job.id));
      if (action === "completeAnalysis") expect(reconciled).toMatchObject({ status: "succeeded", error: null });
      else if (action === "retry") expect(reconciled).toMatchObject({ status: "queued", attempts: 2, error: null });
      else expect(reconciled).toMatchObject({ status: "failed", error: ownError });
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(reconciled);
      expect(lookup).toHaveBeenCalledExactlyOnceWith(ref.runId);
    });
  },
);

it("keeps the job and logs only the lookup error tag when the backend fails", async () => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job, ref } = await queuedJob(context);
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await ageJob(context, job.id);
    const before = await Effect.runPromise(services.jobs.get(access, job.id));
    const lookup = vi.fn(() =>
      Effect.fail(
        new WorkflowRunLookupError({
          cause: new Error(`Backend unavailable: https://private.invalid/${ref.runId}`),
        }),
      ),
    );
    const service = await recovery(services.jobs, lookup);
    const logs: { message: unknown; level: string }[] = [];
    const logger = Logger.make(({ message, logLevel }) => {
      logs.push({ message, level: logLevel });
    });
    expect(
      await Effect.runPromise(service.reconcile(access, job.id).pipe(Effect.provide(Logger.layer([logger])))),
    ).toEqual(before);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(before);
    expect(lookup).toHaveBeenCalledExactlyOnceWith(ref.runId);
    expect(logs).toEqual([{ message: ["WorkflowRunLookupError"], level: "Warn" }]);
  });
});

it.each(["queued", "running"] as const)(
  "uses the injected grace period and Effect clock for %s jobs",
  async (status) => {
    await withWorkspaces(async (context) => {
      const { services, access } = context;
      const { job, ref } = await queuedJob(context);
      if (status === "running") await Effect.runPromise(services.jobs.claim(ref, 1));
      await ageJob(context, job.id);
      const before = await Effect.runPromise(services.jobs.get(access, job.id));
      const lookup = vi.fn(() => Effect.succeed("missing" as const));
      const service = makeJobRecovery(services.jobs, WorkflowRuns.of({ status: lookup }), 2 * 60 * 60 * 1000);
      expect(await Effect.runPromise(service.reconcile(access, job.id))).toEqual(before);
      const clock = await Effect.runPromise(Clock.Clock);
      const now = Date.parse(before.updatedAt) + 3 * 60 * 60 * 1000;
      const advancedClock: Clock.Clock = {
        currentTimeMillis: Effect.succeed(now),
        currentTimeMillisUnsafe: () => now,
        currentTimeNanos: clock.currentTimeNanos,
        currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
        monotonicTimeNanos: clock.monotonicTimeNanos,
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
        sleep: (duration) => clock.sleep(duration),
      };
      expect(
        await Effect.runPromise(
          service.reconcile(access, job.id).pipe(Effect.provideService(Clock.Clock, advancedClock)),
        ),
      ).toMatchObject({ status: "failed", error: { code: "RUN_LOST", retryable: true } });
    });
  },
);

it("scopes recovery and queued abandonment to the caller's workspace", async () => {
  await withWorkspaces(async (context) => {
    const { services, access, other } = context;
    const { job } = await queuedJob(context);
    await ageJob(context, job.id);
    const before = await Effect.runPromise(services.jobs.get(access, job.id));
    const lookup = vi.fn(() => Effect.succeed("failed" as const));
    const service = await recovery(services.jobs, lookup);
    for (const id of [job.id, randomId(jobIdSchema)]) {
      expect(await outcomeTag(service.reconcile(other, id))).toBe("NotFound");
      expect(
        await outcomeTag(
          services.jobs.abandonQueued(other, id, 1, {
            code: "RUN_LOST",
            message: "Please retry.",
            retryable: true,
          }),
        ),
      ).toBe("NotFound");
    }
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(before);
    expect(lookup).not.toHaveBeenCalled();
  });
});

it("validates queued abandonment IDs, attempts and storable errors before writing", async () => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job } = await queuedJob(context);
    const error = { code: "START_FAILED", message: "Please retry.", retryable: true };
    expect(await outcomeTag(services.jobs.abandonQueued(access, "invalid" as JobId, 1, error))).toBe("InvalidContent");
    for (const attempt of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await outcomeTag(services.jobs.abandonQueued(access, job.id, attempt, error))).toBe("InvalidContent");
    }
    for (const text of ["", ...unstorableTextCases.map(({ text }) => text)]) {
      for (const field of ["code", "message"]) {
        expect(await outcomeTag(services.jobs.abandonQueued(access, job.id, 1, { ...error, [field]: text }))).toBe(
          "InvalidContent",
        );
      }
    }
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(job);
  });
});

it("leaves claimed, failed, succeeded and replaced queued attempts unchanged on abandonment", async () => {
  await withWorkspaces(async (context) => {
    const { db, services, access } = context;
    const { job, ref } = await queuedJob(context);
    const error = { code: "START_FAILED", message: "Please retry.", retryable: true };
    expect(await Effect.runPromise(services.jobs.abandonQueued(access, job.id, 2, error))).toEqual(job);
    const running = await Effect.runPromise(services.jobs.claim(ref, 1));
    expect(await Effect.runPromise(services.jobs.abandonQueued(access, job.id, 1, error))).toEqual(running);
    const failed = await Effect.runPromise(services.jobs.fail(ref, error));
    expect(await Effect.runPromise(services.jobs.abandonQueued(access, job.id, 1, error))).toEqual(failed);
    const retried = await Effect.runPromise(services.jobs.retry(access, job.id));
    expect(await Effect.runPromise(services.jobs.abandonQueued(access, job.id, 1, error))).toEqual(retried);
    const next = { ...ref, runId: randomUUID() };
    await Effect.runPromise(services.jobs.claim(next, 2));
    await db.insert(tables.workspaceMemberships).values(access);
    const { job: succeeded } = await Effect.runPromise(
      services.jobs.completeAnalysis(next, null, { ...analysisMetadata, content: analysisFixture }),
    );
    expect(await Effect.runPromise(services.jobs.abandonQueued(access, job.id, 2, error))).toEqual(succeeded);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(succeeded);
  });
});

it("does not abandon an attempt that changes while reconciliation waits for the job lock", async () => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job } = await queuedJob(context);
    await ageJob(context, job.id);
    const lookup = vi.fn(() => Effect.succeed("missing" as const));
    const service = await recovery(services.jobs, lookup);
    const blocker = await pool.connect();
    const pending: Promise<Job>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM jobs WHERE workspace_id = $1 AND id = $2 FOR UPDATE", [
        access.workspaceId,
        job.id,
      ]);
      pending.push(Effect.runPromise(service.reconcile(access, job.id)));
      await waitForJobLocks(blocker, 1);
      // Simulate the newer queued attempt committed by another request before recovery acquires the lock.
      await blocker.query(
        "UPDATE jobs SET attempts = attempts + 1, updated_at = now() WHERE workspace_id = $1 AND id = $2",
        [access.workspaceId, job.id],
      );
      await blocker.query("COMMIT");
    } finally {
      try {
        await blocker.query("ROLLBACK");
      } finally {
        blocker.release();
        await Promise.allSettled(pending);
      }
    }
    const [reconciled] = await Promise.all(pending);
    expect(reconciled).toMatchObject({ status: "queued", attempts: 2, error: null, completedAt: null });
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(reconciled);
    expect(lookup).not.toHaveBeenCalled();
  });
});

it.each(["queued", "running"] as const)("serializes overlapping recovery transitions for a %s job", async (status) => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job, ref } = await queuedJob(context);
    if (status === "running") await Effect.runPromise(services.jobs.claim(ref, 1));
    await ageJob(context, job.id);
    const lookup = vi.fn(() => Effect.succeed("failed" as const));
    const service = await recovery(services.jobs, lookup);
    const blocker = await pool.connect();
    const pending: Promise<Job>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM jobs WHERE workspace_id = $1 AND id = $2 FOR UPDATE", [
        access.workspaceId,
        job.id,
      ]);
      pending.push(
        Effect.runPromise(service.reconcile(access, job.id)),
        Effect.runPromise(service.reconcile(access, job.id)),
      );
      await waitForJobLocks(blocker, 2);
    } finally {
      try {
        await blocker.query("ROLLBACK");
      } finally {
        blocker.release();
        await Promise.allSettled(pending);
      }
    }
    const [first, second] = await Promise.all(pending);
    expect(first).toMatchObject({ status: "failed", error: { code: "RUN_LOST", retryable: true } });
    expect(second).toEqual(first);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(first);
    expect(lookup).toHaveBeenCalledTimes(status === "running" ? 2 : 0);
  });
});
