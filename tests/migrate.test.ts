import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  events: [] as string[],
  failure: "",
  cause: new Error("Migration failed"),
  onConnect: undefined as (() => void) | undefined,
}));

vi.mock("pg", () => ({
  Client: class {
    async connect() {
      state.events.push("connect");
      state.onConnect?.();
      if (state.failure === "connect") throw state.cause;
    }
    async query(sql: string) {
      const event = sql.includes("pg_advisory_unlock") ? "unlock" : "lock";
      state.events.push(event);
      if (state.failure === event) throw state.cause;
      return { rows: [] };
    }
    async end() {
      state.events.push("close");
      if (state.failure === "close") throw state.cause;
    }
  },
}));

vi.mock("drizzle-orm/node-postgres", () => ({ drizzle: () => ({}) }));
vi.mock("drizzle-orm/node-postgres/migrator", () => ({
  migrate: async () => {
    state.events.push("migrate");
    if (state.failure === "migrate") throw state.cause;
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL_UNPOOLED", "postgresql://test.invalid/test");
  vi.stubEnv("VERCEL_ENV", "preview");
  state.events = [];
  state.failure = "";
  state.cause = new Error("Migration failed");
  state.onConnect = undefined;
  process.exitCode = undefined;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

it("holds a session lock around migrations and logs success only after unlocking and closing", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await import("../scripts/migrate.ts");
  expect(state.events).toEqual(["connect", "lock", "migrate", "unlock", "close"]);
  expect(log.mock.calls).toEqual([
    ["Migrating database endpoint unknown (preview)"],
    ["Database migrations complete (preview)"],
  ]);
  expect(process.exitCode).toBeUndefined();
});

it.each([
  [undefined, "local", "Database migrations complete"],
  ["unrecognized", "unknown", "Database migrations complete (unknown)"],
  ["", "unknown", "Database migrations complete"],
])("preserves environment labels for optional VERCEL_ENV %j", async (environment, label, success) => {
  vi.stubEnv("VERCEL_ENV", environment);
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await import("../scripts/migrate.ts");
  expect(log.mock.calls).toEqual([[`Migrating database endpoint unknown (${label})`], [success]]);
});

it.each([
  ["connect", ["connect", "close"]],
  ["lock", ["connect", "lock", "close"]],
  ["migrate", ["connect", "lock", "migrate", "unlock", "close"]],
  ["unlock", ["connect", "lock", "migrate", "unlock", "close"]],
  ["close", ["connect", "lock", "migrate", "unlock", "close"]],
])("cleans up after %s failure and exits without leaking driver errors", async (failure, events) => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.failure = String(failure);
  await import("../scripts/migrate.ts");
  expect(state.events).toEqual(events);
  expect(process.exitCode).toBe(1);
  expect(log).toHaveBeenCalledExactlyOnceWith("Migrating database endpoint unknown (preview)");
  expect(error).toHaveBeenCalledOnce();
  expect(JSON.stringify(error.mock.calls)).not.toMatch(/Private|postgresql|test\.invalid/u);
});

it.each([
  ["postgresql://migrator:secret@ep-demo-123.us-east-1.aws.neon.tech/appdb", "ep-demo-123"],
  ["postgresql://migrator:secret@ep-demo-123-pooler.us-east-1.aws.neon.tech/appdb", "ep-demo-123"],
  ["postgresql://migrator:secret@ep-demo-123.neon.tech.example.com/appdb", "unknown"],
  ["not a URL", "unknown"],
])("identifies the migration endpoint safely for %s", async (url, endpoint) => {
  vi.stubEnv("DATABASE_URL_UNPOOLED", url);
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await import("../scripts/migrate.ts");
  expect(log.mock.calls[0]).toEqual([`Migrating database endpoint ${endpoint} (preview)`]);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/migrator|secret|appdb|us-east-1|postgresql/u);
});

it.each(["connect", "migrate", "unlock", "close"])(
  "redacts the resolved connection details from the %s failure even if the environment changes",
  async (failure) => {
    const url = "postgresql://db%2Duser:p%40ss%2Dword@ep-log-test.us-east-1.aws.neon.tech/affiliate%2Ddb";
    const secrets = [
      url,
      "ep-log-test.us-east-1.aws.neon.tech",
      "db-user",
      "db%2Duser",
      "p@ss-word",
      "p%40ss%2Dword",
      "affiliate-db",
      "affiliate%2Ddb",
    ];
    vi.stubEnv("DATABASE_URL_UNPOOLED", url);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.failure = failure;
    state.onConnect = () => {
      vi.stubEnv("DATABASE_URL_UNPOOLED", "postgresql://other-user:other-password@other-host.invalid/other-database");
    };
    state.cause = new Error("Failed query with private parameters", {
      cause: Object.assign(new Error(`permission denied\n${secrets.join(" ")}`), {
        code: "42501",
        severity: "ERROR",
        routine: "aclcheck_error",
      }),
    });
    await import("../scripts/migrate.ts");
    const output = JSON.stringify(error.mock.calls);
    expect(process.exitCode).toBe(1);
    expect(output).toContain("code=42501 severity=ERROR routine=aclcheck_error");
    expect(output).toContain("permission denied");
    expect(output).toContain("[redacted]");
    for (const secret of secrets) expect(output).not.toContain(secret);
    expect(output).not.toContain("private parameters");
    expect(error).toHaveBeenCalledOnce();
  },
);

it.each(["ENOTFOUND", "ECONNREFUSED", "ETIMEDOUT"])("logs only the code for %s network errors", async (code) => {
  vi.stubEnv("DATABASE_URL_UNPOOLED", "postgresql://migrator:secret@ep-demo.neon.tech/appdb");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.failure = "connect";
  state.cause = Object.assign(new Error("connect ep-demo.neon.tech 10.1.2.3:5432 migrator secret appdb"), { code });
  await import("../scripts/migrate.ts");
  expect(error).toHaveBeenCalledExactlyOnceWith(`Could not connect for migrations: code=${code}`);
});
