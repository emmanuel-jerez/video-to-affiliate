import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { WorkflowRunNotFoundError } from "workflow/errors";

const workflowApi = vi.hoisted(() => ({
  getRun: vi.fn<(runId: string) => { readonly status: Promise<string> }>(),
}));
vi.mock("workflow/api", () => workflowApi);

import { workflowRunsLayer } from "../app/domain/workflow-runs.server";
import { WorkflowRunLookupError, WorkflowRuns } from "../app/domain/workflow-runs";

const lookup = Effect.fn("lookup")(function* (runId: string) {
  const runs = yield* WorkflowRuns;
  return yield* runs.status(runId);
}, Effect.provide(workflowRunsLayer));

afterEach(() => {
  workflowApi.getRun.mockReset();
});

it.each(["pending", "running", "completed", "failed", "cancelled"])(
  "returns a run's %s status unchanged",
  async (status) => {
    const runId = randomUUID();
    const readStatus = vi.fn(() => Promise.resolve(status));
    workflowApi.getRun.mockReturnValue({
      get status() {
        return readStatus();
      },
    });

    expect(await Effect.runPromise(lookup(runId))).toBe(status);
    expect(workflowApi.getRun).toHaveBeenCalledExactlyOnceWith(runId);
    expect(readStatus).toHaveBeenCalledTimes(1);
  },
);

it("maps the SDK's run-not-found error to missing", async () => {
  const runId = randomUUID();
  workflowApi.getRun.mockReturnValue({ status: Promise.reject(new WorkflowRunNotFoundError(runId)) });

  expect(await Effect.runPromise(lookup(runId))).toBe("missing");
});

it("wraps other status rejections in WorkflowRunLookupError", async () => {
  const cause = new Error("Backend unavailable");
  workflowApi.getRun.mockReturnValue({ status: Promise.reject(cause) });

  const error = await Effect.runPromise(lookup(randomUUID()).pipe(Effect.flip));
  expect(error).toBeInstanceOf(WorkflowRunLookupError);
  expect(error.cause).toBe(cause);
});

it("fails a status lookup that never settles at the three-second limit", async () => {
  workflowApi.getRun.mockReturnValue({ status: new Promise<string>(() => {}) });

  await Effect.runPromise(
    Effect.gen(function* () {
      const pending = yield* lookup(randomUUID()).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(2999);
      expect(pending.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(pending)).toBeInstanceOf(WorkflowRunLookupError);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
