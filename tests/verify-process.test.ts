import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { sanitizeGitEnvironment, sanitizeSnapshotEnvironment } from "../scripts/verify-process.ts";

const environment = {
  PATH: "/bin",
  CI: "1",
  GITHUB_ACTIONS: "true",
  GIT_INDEX_FILE: "/repo/.git/index.lock",
  GIT_DIR: "/repo/.git",
  GIT_CONFIG_COUNT: "1",
  BWS_ACCESS_TOKEN: "private",
  BWS_OTHER: "private",
  DATABASE_URL: "private",
  DATABASE_URL_UNPOOLED: "private",
  DATABASE_URL_EXTRA: "private",
  PGHOST: "private",
  PGPASSWORD: "private",
  API_TOKEN: "private",
  MY_SECRET_VALUE: "private",
  PASSWORD: "private",
  CLERK_KEY: "private",
  mixedToken: "private",
  GIT_TOKEN: "private",
  GIT_SECRET: "private",
  GIT_PASSWORD: "private",
  GIT_SSH_KEY: "private",
};

it("keeps Git's hook index and configuration while removing secret-bearing settings", () => {
  expect(sanitizeGitEnvironment(environment)).toEqual({
    PATH: "/bin",
    CI: "1",
    GITHUB_ACTIONS: "true",
    GIT_INDEX_FILE: "/repo/.git/index.lock",
    GIT_DIR: "/repo/.git",
    GIT_CONFIG_COUNT: "1",
  });
});

it("keeps ordinary snapshot settings while removing Git variables and secrets", () => {
  expect(sanitizeSnapshotEnvironment(environment)).toEqual({ PATH: "/bin", CI: "1", GITHUB_ACTIONS: "true" });
});

it.each([
  "consumer failure",
  "consumer early success",
  "producer failure",
  "output closed",
  "command timeout",
  "effect timeout",
  "success",
])("completes the pipeline promptly on %s", (scenario) => {
  const result = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, "fixtures/verify-pipeline-runner.ts"), scenario],
    {
      cwd: resolve(import.meta.dirname, ".."),
      env: sanitizeSnapshotEnvironment(process.env),
      encoding: "utf8",
      timeout: 3000,
      killSignal: "SIGKILL",
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  const results: unknown = JSON.parse(result.stdout);
  if (scenario === "consumer early success") {
    expect(results).toEqual([
      { code: 0, stdout: "", output: "", timedOut: false },
      { code: 0, stdout: "", output: "", timedOut: false },
    ]);
    return;
  }
  if (scenario === "success") {
    expect(results).toEqual([
      { code: 0, stdout: "", output: "", timedOut: false },
      expect.objectContaining({ code: 0, stdout: "bytes: 8388608\n", timedOut: false }),
    ]);
    expect(results).toEqual(
      expect.arrayContaining([expect.objectContaining({ output: expect.stringContaining("consumer-note\n") })]),
    );
    return;
  }
  if (scenario === "effect timeout") {
    expect(results).toMatchObject({ _tag: "TimeoutError" });
    return;
  }
  expect(results).toEqual([expect.not.objectContaining({ code: 0 }), expect.not.objectContaining({ code: 0 })]);
  if (scenario.startsWith("consumer"))
    expect(results).toEqual([
      expect.not.objectContaining({ code: 0 }),
      expect.objectContaining({ code: 1, output: "consumer-exited\n" }),
    ]);
  if (scenario === "producer failure")
    expect(results).toEqual([
      expect.objectContaining({ code: 1, output: "producer-failed\n" }),
      expect.not.objectContaining({ code: 0 }),
    ]);
  if (scenario === "command timeout")
    expect(results).toEqual([expect.objectContaining({ timedOut: true }), expect.not.objectContaining({ code: 0 })]);
});

// Verification snapshots omit .git; run this checkout integration test directly.
it.skipIf(!existsSync(resolve(import.meta.dirname, "../.git")))("extracts HEAD successfully 20 times in a row", () => {
  const result = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, "fixtures/verify-pipeline-runner.ts"), "archive extraction"],
    {
      cwd: resolve(import.meta.dirname, ".."),
      env: sanitizeSnapshotEnvironment(process.env),
      encoding: "utf8",
      timeout: 10000,
      killSignal: "SIGKILL",
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual(
    Array.from({ length: 20 }, () => [expect.objectContaining({ code: 0 }), expect.objectContaining({ code: 0 })]),
  );
});
