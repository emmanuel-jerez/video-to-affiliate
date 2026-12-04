import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Config, ConfigProvider, Data, Effect, Option, Redacted } from "effect";
import { Client } from "pg";
import { endpointId, redactDatabaseOutput } from "./database-url.ts";
import { databaseDriverError } from "../app/db/error-diagnostics.ts";

class MigrationError extends Data.TaggedError("MigrationError")<{
  message: string;
  cause?: unknown;
  url?: Redacted.Redacted<string>;
}> {}

// Session-level lock shared by every deployment migrating the same database.
const migrationLockKey = "725387194620133";

function failureMessage(error: unknown) {
  const message = error instanceof MigrationError ? error.message : "Database migration failed";
  const details = databaseDriverError(error instanceof MigrationError ? error.cause : error);
  const url = error instanceof MigrationError && error.url ? Redacted.value(error.url) : "";
  if (!details) return message;
  // Node network errors can contain hosts and IP addresses; retain only their code.
  if (details.code && /^E[A-Z_]+$/u.test(details.code)) return `${message}: code=${details.code}`;
  const fields: string[] = [];
  if (details.code && /^[0-9A-Z]{5}$/u.test(details.code)) fields.push(`code=${details.code}`);
  for (const key of ["severity", "routine", "message"] as const) {
    const value = details[key];
    const safe = value && redactDatabaseOutput(value, [url])?.replace(/\s+/gu, " ").trim();
    if (safe) fields.push(`${key}=${safe}`);
  }
  return `${message}${fields.length ? `: ${fields.join(" ")}` : ""}`;
}

const main = Effect.scoped(
  Effect.gen(function* () {
    const environment = Option.getOrUndefined(yield* Config.String("VERCEL_ENV").pipe(Config.option));
    const environmentLabel =
      environment === "production" || environment === "preview" || environment === "development"
        ? environment
        : environment === undefined
          ? "local"
          : "unknown";
    const url = yield* Config.Redacted("DATABASE_URL_UNPOOLED").pipe(
      Effect.mapError(
        (cause) => new MigrationError({ message: "DATABASE_URL_UNPOOLED is required for migrations", cause }),
      ),
    );
    if (Redacted.value(url).trim() === "") {
      return yield* new MigrationError({ message: "DATABASE_URL_UNPOOLED is required for migrations" });
    }
    const operation = <A>(message: string, run: () => Promise<A>) =>
      Effect.tryPromise({
        try: run,
        catch: (cause) => new MigrationError({ message, cause, url }),
      });
    console.log(`Migrating database endpoint ${endpointId(Redacted.value(url))} (${environmentLabel})`);
    const client = yield* Effect.acquireRelease(
      Effect.try({
        try: () => new Client({ connectionString: Redacted.value(url), connectionTimeoutMillis: 10_000 }),
        catch: (cause) => new MigrationError({ message: "Could not connect for migrations", cause, url }),
      }),
      (connection) => operation("Could not close migration connection", () => connection.end()).pipe(Effect.orDie),
    );
    yield* operation("Could not connect for migrations", () => client.connect());
    yield* Effect.acquireRelease(
      operation("Could not acquire migration lock", () =>
        client.query("SELECT pg_advisory_lock($1::bigint)", [migrationLockKey]),
      ),
      () =>
        operation("Could not release migration lock", () =>
          client.query("SELECT pg_advisory_unlock($1::bigint)", [migrationLockKey]),
        ).pipe(Effect.orDie),
    );
    yield* operation("Database migration failed", () => migrate(drizzle(client), { migrationsFolder: "drizzle" }));
    return environment ? environmentLabel : undefined;
  }),
).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ preserveEmptyStrings: true })));

const controller = new AbortController();
const onSigint = () => {
  process.exitCode = 130;
  controller.abort();
};
const onSigterm = () => {
  process.exitCode = 143;
  controller.abort();
};
process.once("SIGINT", onSigint);
process.once("SIGTERM", onSigterm);
try {
  const environmentLabel = await Effect.runPromise(main, { signal: controller.signal });
  console.log(`Database migrations complete${environmentLabel ? ` (${environmentLabel})` : ""}`);
} catch (error) {
  console.error(failureMessage(error));
  process.exitCode = process.exitCode || 1;
} finally {
  process.removeListener("SIGINT", onSigint);
  process.removeListener("SIGTERM", onSigterm);
}
