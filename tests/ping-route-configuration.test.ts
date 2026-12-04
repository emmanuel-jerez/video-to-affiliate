import { RouterContextProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("workflow/api", () => ({
  getRun: () => ({
    status: Promise.resolve("completed"),
    returnValue: Promise.resolve({
      id: "e2ce149c-c818-4f9b-bc22-f1e2744870e6",
      runId: "wrun_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      name: "Workflow",
      createdAt: "2026-10-14T12:00:00.000Z",
      message: "pong: Workflow",
    }),
  }),
  start: vi.fn(),
}));

import { loader } from "../app/routes/ping";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("logs a safe configuration diagnosis while returning a generic loader error", async () => {
  vi.stubEnv("DATABASE_URL", undefined);
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const url = new URL("http://localhost/ping?runId=wrun_01ARZ3NDEKTSV4RRFFQ69G5FAV");
  const result = await loader({
    request: new Request(url),
    url,
    pattern: "/ping",
    params: {},
    context: new RouterContextProvider(),
  });
  expect(result).toMatchObject({
    data: { error: "Could not load the stored record. Please try again." },
    init: { status: 503 },
  });
  expect(JSON.stringify(result)).not.toContain("DATABASE_URL");
  expect(log).toHaveBeenCalledExactlyOnceWith("DatabaseConfigurationError: DATABASE_URL is required");
});
