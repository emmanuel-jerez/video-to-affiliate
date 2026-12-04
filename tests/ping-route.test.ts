import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkflowRunNotFoundError } from "workflow/errors";
import { RouterContextProvider } from "react-router";

const state = vi.hoisted(() => ({
  runMissing: false,
  status: "completed",
  databaseFailure: false,
  recordMissing: false,
  databaseErrorCode: "42P01",
  runId: "wrun_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  id: "e2ce149c-c818-4f9b-bc22-f1e2744870e6",
  createdAt: "2026-10-14T12:00:00.000Z",
}));

vi.mock("workflow/api", () => ({
  getRun: () => ({
    get status() {
      return state.runMissing
        ? Promise.reject(new WorkflowRunNotFoundError(state.runId))
        : Promise.resolve(state.status);
    },
    returnValue: Promise.resolve({
      id: state.id,
      runId: state.runId,
      name: "Workflow name",
      createdAt: state.createdAt,
      message: "pong: Workflow name",
    }),
  }),
  start: async () => ({ runId: state.runId }),
}));

vi.mock("pg", async (importOriginal) => {
  const original = await importOriginal<typeof import("pg")>();
  return {
    ...original,
    Pool: class {
      options = { idleTimeoutMillis: 10_000 };
      on() {
        return this;
      }
      async query() {
        if (state.databaseFailure)
          throw new Error("Failed query: SELECT ... params: Jane Private, wrun_private", {
            cause: Object.assign(new Error("Private connection failure ep-private.neon.tech 10.1.2.3"), {
              code: state.databaseErrorCode,
            }),
          });
        if (state.recordMissing) return { rows: [] };
        return { rows: [[state.id, state.runId, "Stored name", state.createdAt]] };
      }
    },
  };
});

import { action, loader } from "../app/routes/ping";

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgresql://test.invalid/test");
  state.runMissing = false;
  state.status = "completed";
  state.databaseFailure = false;
  state.recordMissing = false;
  state.databaseErrorCode = "42P01";
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function load(query = "") {
  const url = new URL(`http://localhost/ping${query}`);
  return loader({ request: new Request(url), url, pattern: "/ping", params: {}, context: new RouterContextProvider() });
}

it("returns a validated workflow result and a separate database read", async () => {
  const result = await load(`?runId=${state.runId}`);
  expect(result).toMatchObject({
    runId: state.runId,
    status: "completed",
    result: { name: "Workflow name", message: "pong: Workflow name", createdAt: state.createdAt },
    record: { id: state.id, runId: state.runId, name: "Stored name", createdAt: state.createdAt },
  });
});

it("returns a generic 503 when a completed run's stored record is missing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.recordMissing = true;
  expect(await load(`?runId=${state.runId}`)).toMatchObject({
    data: { error: "Could not load the stored record. Please try again." },
    init: { status: 503 },
  });
  expect(log).not.toHaveBeenCalled();
});

it.each([
  ["42P01", "DatabaseError: Could not read ping record (SQLSTATE 42P01)"],
  ["ENOTFOUND", "DatabaseError: Could not read ping record (ENOTFOUND)"],
])("returns a generic error and logs only tag, safe message, and code for %s", async (code, message) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.databaseFailure = true;
  state.databaseErrorCode = code;
  const result = await load(`?runId=${state.runId}`);
  expect(result).toMatchObject({
    data: { error: "Could not load the stored record. Please try again." },
    init: { status: 503 },
  });
  expect(JSON.stringify([result, log.mock.calls])).not.toMatch(
    /Failed query|params|Private|wrun_private|neon\.tech|10\.1\.2\.3/u,
  );
  expect(log).toHaveBeenCalledExactlyOnceWith(message);
});

it("does not access the database for an idle page or a running workflow", async () => {
  state.databaseFailure = true;
  expect(await load()).toEqual({ runId: null, status: null, result: null, record: null });
  state.status = "running";
  expect(await load(`?runId=${state.runId}`)).toEqual({
    runId: state.runId,
    status: "running",
    result: null,
    record: null,
  });
});

it("preserves 400 for invalid run IDs and 404 for unknown runs", async () => {
  expect(await load("?runId=invalid")).toMatchObject({ data: { error: "Invalid run ID" }, init: { status: 400 } });
  state.runMissing = true;
  expect(await load(`?runId=${state.runId}`)).toMatchObject({
    data: { error: "Run not found" },
    init: { status: 404 },
  });
});

it("starts a workflow from valid form input and rejects invalid text or file input", async () => {
  const submit = (name: string | File) => {
    const form = new FormData();
    form.set("name", name);
    return action({
      request: new Request("http://localhost/ping", { method: "POST", body: form }),
      url: new URL("http://localhost/ping"),
      pattern: "/ping",
      params: {},
      context: new RouterContextProvider(),
    });
  };
  expect(await submit("Workflow")).toEqual({ runId: state.runId });
  expect(await submit(" ")).toMatchObject({
    data: { error: expect.stringContaining("Enter a name") },
    init: { status: 400 },
  });
  expect(await submit(new File(["Workflow"], "name.txt", { type: "text/plain" }))).toMatchObject({
    data: { error: "Could not read the form. Please submit it again." },
    init: { status: 400 },
  });
});

it("preserves the form error response when the request body cannot be parsed", async () => {
  const result = await action({
    request: new Request("http://localhost/ping", {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data" },
      body: "invalid form",
    }),
    url: new URL("http://localhost/ping"),
    pattern: "/ping",
    params: {},
    context: new RouterContextProvider(),
  });
  expect(result).toMatchObject({
    data: { error: "Could not read the form. Please submit it again." },
    init: { status: 400 },
  });
});
