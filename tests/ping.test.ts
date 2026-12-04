import { expect, it } from "vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { FatalError } from "workflow";
import { Database, DatabaseError, PingRecordNotFound } from "../app/db/database";
import { databaseLayer } from "../app/db/database.server";
import { InvalidPingInput, savePingLogic, readPingLogic } from "../workflows/ping-logic";
import { runPingStep } from "../workflows/ping-step-logic";
import { databaseTestLayer } from "./database-test-layer";

it("saves trimmed input and reads back the pong result", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* savePingLogic({ name: " Workflow " }, "run-test");
      const result = yield* readPingLogic(first.runId);
      expect(result).toEqual({
        id: "e2ce149c-c818-4f9b-bc22-f1e2744870e6",
        runId: "run-test",
        name: "Workflow",
        createdAt: "2026-10-14T12:00:00.000Z",
        message: "pong: Workflow",
      });
    }).pipe(Effect.provide(databaseTestLayer)),
  ));

it("rejects invalid input with a typed error and makes it fatal at the step boundary", async () => {
  const program = savePingLogic({ name: "" }, "run-test").pipe(Effect.provide(databaseTestLayer));
  expect(await Effect.runPromise(Effect.flip(program))).toBeInstanceOf(InvalidPingInput);
  await expect(runPingStep(program)).rejects.toBeInstanceOf(FatalError);
});

it("makes missing database configuration fatal at the step boundary", async () => {
  const program = savePingLogic({ name: "Workflow" }, "run-test").pipe(
    Effect.provide(databaseLayer),
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
  );
  await expect(runPingStep(program)).rejects.toThrow("DATABASE_URL is required");
  await expect(runPingStep(program)).rejects.toBeInstanceOf(FatalError);
});

it("rethrows a missing ping record unchanged at the step boundary", async () => {
  const error = new PingRecordNotFound();
  await expect(runPingStep(Effect.fail(error))).rejects.toBe(error);
});

it.each([
  [undefined, "Could not save ping record"],
  [
    new Error("Failed query: INSERT INTO ping_records ... params: Jane Private, wrun_private", {
      cause: Object.assign(new Error("private connection details"), { code: "42P01" }),
    }),
    "Could not save ping record (SQLSTATE 42P01)",
  ],
  [
    Object.assign(new Error("private connection details", { cause: new Error("socket closed") }), { code: "08006" }),
    "Could not save ping record (SQLSTATE 08006)",
  ],
  [
    Object.assign(new Error("getaddrinfo ep-private.neon.tech 10.1.2.3"), { code: "ENOTFOUND" }),
    "Could not save ping record (ENOTFOUND)",
  ],
  [
    Object.assign(new Error("connect ECONNREFUSED ep-private.neon.tech 10.1.2.3:5432"), { code: "ECONNREFUSED" }),
    "Could not save ping record (ECONNREFUSED)",
  ],
])("keeps query errors retryable without persisting their private cause: %j", async (cause, message) => {
  const failure = new DatabaseError({ message: "Could not save ping record", cause });
  const layer = Layer.succeed(
    Database,
    Database.of({
      savePingRecord: () => Effect.fail(failure),
      findPingRecordByRunId: () => Effect.fail(failure),
    }),
  );
  const error: unknown = await runPingStep(
    savePingLogic({ name: "Workflow" }, "run-test").pipe(Effect.provide(layer)),
  ).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(Error);
  expect(error instanceof Error && error.constructor === Error).toBe(true);
  expect(error).toHaveProperty("message", message);
  expect(error).not.toHaveProperty("cause");
  expect(error).not.toBe(cause);
  expect(JSON.stringify(error)).not.toMatch(/Failed query|params|Jane Private|wrun_private|neon\.tech|10\.1\.2\.3/u);
  expect(FatalError.is(error)).toBe(false);
});
