import { DateTime, Effect } from "effect";
import { randomInt } from "node:crypto";
import { Client, escapeIdentifier } from "pg";
import { endpointId } from "./database-url.ts";
import { sanitizeSnapshotEnvironment, fileOperation, runCommand, VerificationError } from "./verify-process.ts";

const devEndpoint = "ep-example-aaaa1111";

export function databaseEndpointAllowed(pooled: string | undefined, unpooled: string | undefined): boolean {
  return [pooled, unpooled].every((value) => {
    if (!value || endpointId(value) !== devEndpoint) return false;
    const url = new URL(value);
    // pg accepts query parameters that override the URL authority or database.
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      [...url.searchParams.keys()].every(
        (key) =>
          !/^(host|hostaddr|port|user|password|database|dbname|db|options|connectionString|service)$/iu.test(key),
      )
    );
  });
}

export function databaseName(now: number, entropy: number): string {
  return `verify_${now}_${entropy.toString(36).padStart(6, "0")}`;
}

export function isStaleDatabase(name: string, now: number): boolean {
  const match = /^verify_([0-9]{13})_[a-z0-9]{6}$(?![\s\S])/u.exec(name);
  return match !== null && now - Number(match[1]) > 3_600_000;
}

export function rewriteDatabaseUrl(connectionString: string, name: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.href;
}

interface DatabaseCheckOptions {
  readonly directory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly registerUrls: (urls: readonly string[]) => void;
  readonly missingInstructions: string;
}

export const migrateAndTestDatabase = Effect.fn("migrateAndTestDatabase")(function* (options: {
  readonly directory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly testArgs?: readonly string[];
}) {
  const commandOptions = { cwd: options.directory, env: options.environment, timeoutMs: options.timeoutMs };
  const migrate = yield* runCommand("pnpm", ["db:migrate"], commandOptions);
  if (migrate.code !== 0 || migrate.timedOut) return migrate;
  const tests = yield* runCommand("pnpm", ["test:db", ...(options.testArgs ?? [])], commandOptions);
  return { ...tests, output: `${migrate.output}\n${tests.output}` };
});

export const checkDatabase = Effect.fn("checkDatabase")(function* (options: DatabaseCheckOptions) {
  const pooled = options.environment["DATABASE_URL"];
  const unpooled = options.environment["DATABASE_URL_UNPOOLED"];
  if (!pooled?.trim() || !unpooled?.trim())
    return yield* new VerificationError({ message: options.missingInstructions });
  if (!databaseEndpointAllowed(pooled, unpooled))
    return yield* new VerificationError({
      message: `Database verification refused: both URLs must target dev endpoint ${devEndpoint}, without routing overrides. No connection attempted.`,
    });

  return yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      const client = new Client({ connectionString: unpooled, connectionTimeoutMillis: 10_000, query_timeout: 30_000 });
      // Idle connection errors are surfaced by the next query, including cleanup.
      client.on("error", () => {});
      return client;
    }),
    (client) =>
      Effect.gen(function* () {
        yield* fileOperation("Could not connect for database verification", () => client.connect());
        const query = (sql: string) => fileOperation("Database verification query failed", () => client.query(sql));
        const now = (yield* DateTime.now).epochMilliseconds;
        yield* Effect.gen(function* () {
          const owned = yield* fileOperation("Could not list stale verification databases", () =>
            client.query<{ datname: string }>(
              "SELECT datname FROM pg_database WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = current_user)",
            ),
          );
          for (const { datname } of owned.rows) {
            if (isStaleDatabase(datname, now))
              yield* query(`DROP DATABASE ${escapeIdentifier(datname)} WITH (FORCE)`).pipe(Effect.ignore);
          }
        }).pipe(Effect.ignore);

        const entropy = yield* Effect.sync(() => randomInt(36 ** 6));
        const name = databaseName((yield* DateTime.now).epochMilliseconds, entropy);
        const urls = [rewriteDatabaseUrl(pooled, name), rewriteDatabaseUrl(unpooled, name)];
        options.registerUrls(urls);
        const env = {
          ...sanitizeSnapshotEnvironment(options.environment),
          DATABASE_URL: urls[0],
          DATABASE_URL_UNPOOLED: urls[1],
        };
        // Acquisition and release are uninterruptible: a signal during CREATE must
        // still install the DROP finalizer before interruption is observed.
        return yield* Effect.acquireUseRelease(
          query(`CREATE DATABASE ${escapeIdentifier(name)}`),
          () => migrateAndTestDatabase({ directory: options.directory, environment: env, timeoutMs: 300_000 }),
          () => query(`DROP DATABASE ${escapeIdentifier(name)} WITH (FORCE)`),
        );
      }),
    (client) => fileOperation("Could not close verification connection", () => client.end()),
  );
});
