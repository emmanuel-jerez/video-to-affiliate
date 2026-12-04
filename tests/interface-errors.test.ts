import { Effect } from "effect";
import { RouterContextProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

const failures = vi.hoisted(() => ({ configuration: false }));
vi.mock("../app/domain/layers.server", async () => {
  const { Effect, Layer, ManagedRuntime } = await import("effect");
  const { DatabaseConfigurationError } = await import("../app/db/database");
  const { domainTestLayer } = await import("./domain-test-layer");
  const runtime = ManagedRuntime.make(domainTestLayer);
  const context = await runtime.runPromise(Effect.context<import("effect").Layer.Success<typeof domainTestLayer>>());
  await runtime.dispose();
  return {
    domainLayer: Layer.effectContext(
      Effect.suspend(() =>
        failures.configuration
          ? Effect.fail(new DatabaseConfigurationError({ message: "Private config details" }))
          : Effect.succeed(context),
      ),
    ),
  };
});

import { DatabaseError } from "../app/db/database";
import { accessContext } from "../app/http/access-context";
import {
  IdempotencyConflict,
  InvalidContent,
  JobNotRetryable,
  NotFound,
  StaleJobRun,
  VersionConflict,
} from "../app/domain/errors";
import { runRoute } from "../app/http/route.server";

afterEach(() => {
  vi.restoreAllMocks();
  failures.configuration = false;
});

it.each([
  [
    new DatabaseError({ message: "Private record", cause: new Error("postgresql://private") }),
    503,
    "Service temporarily unavailable. Please try again.",
  ],
  [new NotFound(), 404, "Record not found"],
  [new InvalidContent({ message: "Private input" }), 400, "Invalid input. Check the form and try again."],
  [new VersionConflict(), 409, "Someone else saved first. Reload before saving again."],
  [new IdempotencyConflict(), 409, "This action is not available."],
  [new JobNotRetryable(), 409, "This action is not available."],
  [new StaleJobRun(), 409, "This action is not available."],
])("maps %s to a safe route response", async (error, status, message) => {
  const context = new RouterContextProvider();
  context.set(accessContext, {
    workspaceId: "40000000-0000-4000-8000-000000000001",
    clerkUserId: "user_error",
    role: "member",
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const result = await runRoute(context, () => Effect.fail(error)).catch((cause: unknown) => cause);
  expect(result).toBeInstanceOf(Response);
  if (!(result instanceof Response)) throw new Error("Expected response");
  expect(result.status).toBe(status);
  expect(await result.text()).toBe(message);
  expect(log.mock.calls).toEqual(status === 503 ? [["DatabaseError"]] : []);
});

it("maps repository configuration failure to 503 and logs only its tag", async () => {
  failures.configuration = true;
  const context = new RouterContextProvider();
  context.set(accessContext, {
    workspaceId: "40000000-0000-4000-8000-000000000001",
    clerkUserId: "user_error",
    role: "member",
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const result = await runRoute(context, () => Effect.succeed("unused")).catch((cause: unknown) => cause);
  expect(result).toBeInstanceOf(Response);
  if (!(result instanceof Response)) throw new Error("Expected response");
  expect(result.status).toBe(503);
  expect(await result.text()).toBe("Service temporarily unavailable. Please try again.");
  expect(log).toHaveBeenCalledExactlyOnceWith("DatabaseConfigurationError");
});
