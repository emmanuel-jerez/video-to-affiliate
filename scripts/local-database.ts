import { Cause, DateTime, Effect, Exit, Result } from "effect";
import { randomBytes, randomInt } from "node:crypto";
import { Client } from "pg";
import { migrateAndTestDatabase } from "./verify-database.ts";
import { sanitizeSnapshotEnvironment, fileOperation, runCommand, VerificationError } from "./verify-process.ts";

export const localDatabaseImage = "postgres:18.6";
export const localDatabaseLabel = "video-to-affiliate.test-database";
const createdAtLabel = `${localDatabaseLabel}.created-at`;

export function localDatabaseName(now: number, entropy: number): string {
  return `test-database-${now}-${entropy.toString(36).padStart(6, "0")}`;
}

export function localDatabaseArgs(name: string, createdAt: number): string[] {
  return [
    "run",
    "-d",
    "--pull=never",
    "--name",
    name,
    "--label",
    `${localDatabaseLabel}=true`,
    "--label",
    `${createdAtLabel}=${createdAt}`,
    "--tmpfs",
    "/var/lib/postgresql",
    "-e",
    "POSTGRES_PASSWORD",
    "-p",
    "127.0.0.1::5432",
    localDatabaseImage,
    "-c",
    "fsync=off",
    "-c",
    "synchronous_commit=off",
    "-c",
    "full_page_writes=off",
  ];
}

export function parseDockerPort(output: string): number | undefined {
  for (const line of output.split("\n")) {
    const match = /^127\.0\.0\.1:([0-9]+)$/u.exec(line.trim());
    if (match) {
      const port = Number(match[1]);
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
    }
  }
  return undefined;
}

export function isStaleContainer(labels: Readonly<Record<string, string>>, now: number): boolean {
  const createdAt = labels[createdAtLabel];
  return (
    labels[localDatabaseLabel] !== undefined &&
    createdAt !== undefined &&
    /^[0-9]{13}$(?![\s\S])/u.test(createdAt) &&
    now - Number(createdAt) > 3_600_000
  );
}

interface LocalDatabaseOptions {
  readonly directory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly testArgs?: readonly string[];
}

const dockerCommand = Effect.fn("dockerCommand")(function* (
  args: readonly string[],
  options: LocalDatabaseOptions,
  timeoutMs = 10_000,
) {
  const result = yield* runCommand("docker", args, {
    cwd: options.directory,
    env: options.environment,
    timeoutMs,
  });
  if (result.code !== 0 || result.timedOut)
    return yield* new VerificationError({
      message: `Docker ${args[0]} ${result.timedOut ? "timed out" : "failed"}: ${result.output.trim()}`,
    });
  return result.stdout;
});

const removeContainerOnce = Effect.fn("removeContainerOnce")(function* (
  name: string,
  options: LocalDatabaseOptions,
  timeoutMs = 30_000,
) {
  const result = yield* runCommand("docker", ["rm", "-f", "-v", name], {
    cwd: options.directory,
    env: options.environment,
    timeoutMs,
  });
  // Docker 29 reports a missing container on stderr even with exit status 0.
  if (!result.timedOut && /No such container/iu.test(result.output)) return false;
  if (result.code !== 0 || result.timedOut)
    return yield* new VerificationError({
      message: `Docker rm ${result.timedOut ? "timed out" : "failed"}: ${result.output.trim()}`,
    });
  return true;
});

const removeContainer = Effect.fn("removeContainer")(function* (name: string, options: LocalDatabaseOptions) {
  let lastError: VerificationError | undefined;
  const attempt = (operation: Effect.Effect<boolean, VerificationError>) =>
    operation.pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          lastError = error;
          return false;
        }),
      ),
    );
  if (yield* attempt(removeContainerOnce(name, options))) return;
  const deadline = performance.now() + 5000;
  const remaining = () => Math.max(1, Math.min(1000, deadline - performance.now()));
  // The daemon can finish creating after the run CLI is killed and the first rm misses.
  for (let index = 0; index < 10 && performance.now() < deadline; index++) {
    yield* Effect.sleep(Math.min(500, deadline - performance.now()));
    if (performance.now() >= deadline) break;
    const removed = yield* attempt(
      Effect.gen(function* () {
        const matches = yield* dockerCommand(["ps", "-aq", "--filter", `name=^${name}$`], options, remaining());
        if (matches.trim() !== "" && (yield* removeContainerOnce(name, options, remaining()))) return true;
        // A later successful absence check resolves an earlier transient error.
        lastError = undefined;
        return false;
      }),
    );
    if (removed) return;
  }
  if (lastError)
    return yield* new VerificationError({
      message: `Could not remove local database container ${name} within 5 seconds: ${lastError.message}`,
    });
});

const sweepContainers = Effect.fn("sweepContainers")(function* (options: LocalDatabaseOptions) {
  const containers = yield* dockerCommand(
    [
      "ps",
      "-a",
      "--filter",
      `label=${localDatabaseLabel}`,
      "--format",
      `{{.Names}}\t{{.Label "${localDatabaseLabel}"}}\t{{.Label "${createdAtLabel}"}}`,
    ],
    options,
  );
  const now = (yield* DateTime.now).epochMilliseconds;
  for (const line of containers.split("\n")) {
    const [name, owner, createdAt] = line.split("\t");
    if (
      name &&
      owner !== undefined &&
      createdAt !== undefined &&
      isStaleContainer(
        {
          [localDatabaseLabel]: owner,
          [createdAtLabel]: createdAt,
        },
        now,
      )
    ) {
      // Swept containers already existed; another sweep may have removed them.
      yield* removeContainerOnce(name, options).pipe(Effect.ignore);
    }
  }
});

const waitForDatabase = Effect.fn("waitForDatabase")(function* (
  name: string,
  connectionString: string,
  options: LocalDatabaseOptions,
) {
  const deadline = performance.now() + 60_000;
  while (performance.now() < deadline) {
    const running = yield* dockerCommand(["inspect", "--format", "{{.State.Running}}", name], options, 5000);
    if (running.trim() !== "true")
      return yield* new VerificationError({ message: "Local PostgreSQL container exited before becoming ready" });
    const ready = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const client = new Client({ connectionString, connectionTimeoutMillis: 1000, query_timeout: 1000 });
        client.on("error", () => {});
        return client;
      }),
      (client) =>
        Effect.gen(function* () {
          yield* fileOperation("Could not connect to local PostgreSQL", () => client.connect());
          yield* fileOperation("Local PostgreSQL readiness query failed", () => client.query("SELECT 1"));
          return true;
        }).pipe(Effect.orElseSucceed(() => false)),
      (client) => fileOperation("Could not close readiness connection", () => client.end()).pipe(Effect.ignore),
    );
    if (ready) return;
    // The entrypoint's socket-only init server and docker-proxy resets are transient.
    yield* Effect.sleep("100 millis");
  }
  return yield* new VerificationError({ message: "Local PostgreSQL did not become ready within 60 seconds" });
});

export const checkLocalDatabase = Effect.fn("checkLocalDatabase")(function* (options: LocalDatabaseOptions) {
  const dockerOptions = { directory: options.directory, environment: sanitizeSnapshotEnvironment(options.environment) };
  yield* dockerCommand(["--version"], dockerOptions).pipe(
    Effect.mapError(
      (error) =>
        new VerificationError({
          message: /ENOENT/u.test(error.message)
            ? "Local database tests require Docker. Install Docker and put docker on PATH, then run pnpm test:db:local."
            : `Could not run Docker. Check the Docker installation and PATH. ${error.message}`,
        }),
    ),
  );
  yield* dockerCommand(["info", "--format", "{{.ServerVersion}}"], dockerOptions).pipe(
    Effect.mapError(
      (error) =>
        new VerificationError({
          message: /permission denied/iu.test(error.message)
            ? "Docker socket permission denied. Join the docker group (sudo usermod -aG docker $USER), then log in again or rerun the same command through sg docker -c '<command>' (for example git push, pnpm verify, or pnpm test:db:local). Sessions started before the group change keep failing until then."
            : `Docker daemon/socket is unreachable. Start Docker (sudo systemctl start docker) and check docker info. ${error.message}`,
        }),
    ),
  );
  yield* sweepContainers(dockerOptions).pipe(Effect.ignore);
  const imageExists = yield* dockerCommand(["image", "inspect", localDatabaseImage], dockerOptions).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  if (!imageExists) {
    console.log(
      `Pulling ${localDatabaseImage} for local database tests; the first download may take several minutes...`,
    );
    // Pull before acquiring any container, so downloads stay interruptible.
    yield* dockerCommand(["pull", localDatabaseImage], dockerOptions, 600_000);
  }

  const createdAt = (yield* DateTime.now).epochMilliseconds;
  const name = localDatabaseName(createdAt, yield* Effect.sync(() => randomInt(36 ** 6)));
  const password = yield* Effect.sync(() => randomBytes(24).toString("hex"));
  let cleanupFailure: string | undefined;
  // Acquire only the name: even an interrupted/failed docker run must remove it.
  return yield* Effect.acquireUseRelease(
    Effect.succeed(name),
    () =>
      Effect.gen(function* () {
        yield* dockerCommand(
          localDatabaseArgs(name, createdAt),
          {
            ...dockerOptions,
            environment: { ...dockerOptions.environment, POSTGRES_PASSWORD: password },
          },
          60_000,
        );
        const url = yield* Effect.gen(function* () {
          const binding = yield* dockerCommand(["port", name, "5432/tcp"], dockerOptions);
          const port = parseDockerPort(binding);
          if (port === undefined)
            return yield* new VerificationError({
              message: `Docker did not publish a loopback IPv4 port: ${binding.trim()}`,
            });
          const connectionString = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
          yield* waitForDatabase(name, connectionString, dockerOptions);
          return connectionString;
        }).pipe(
          Effect.catch((error) =>
            Effect.gen(function* () {
              const logs = yield* runCommand("docker", ["logs", "--tail", "80", name], {
                cwd: options.directory,
                env: dockerOptions.environment,
                timeoutMs: 10_000,
              }).pipe(
                Effect.map((result) => result.output),
                Effect.orElseSucceed((logError) => logError.message),
              );
              return yield* new VerificationError({ message: `${error.message}\nLocal PostgreSQL logs:\n${logs}` });
            }),
          ),
        );
        // Do not register local URLs: global redaction would hide postgres/127.0.0.1
        // in concurrent build output. This random password lives only on loopback for this run.
        return yield* migrateAndTestDatabase({
          directory: options.directory,
          environment: { ...dockerOptions.environment, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url },
          timeoutMs: 120_000,
          ...(options.testArgs === undefined ? {} : { testArgs: options.testArgs }),
        });
      }).pipe(Effect.result),
    (_, exit) =>
      removeContainer(name, dockerOptions).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const cleanup = `Local database cleanup failed for ${name}: ${error.message}\nThe next run sweeps this container once it is more than one hour old.`;
            const output = Exit.isSuccess(exit)
              ? Result.isSuccess(exit.value)
                ? exit.value.success.output
                : exit.value.failure.message
              : Cause.pretty(exit.cause);
            const message = `${output.trimEnd()}\n${cleanup}`;
            cleanupFailure = message.replaceAll(password, "[redacted]");
            return yield* new VerificationError({ message });
          }),
        ),
      ),
  ).pipe(
    Effect.flatMap(Effect.fromResult),
    Effect.map((result) => ({
      ...result,
      stdout: result.stdout.replaceAll(password, "[redacted]"),
      output: result.output.replaceAll(password, "[redacted]"),
    })),
    Effect.mapError((error) => new VerificationError({ message: error.message.replaceAll(password, "[redacted]") })),
    // Also report if a signal arrived during cleanup after the tests finished.
    Effect.onInterrupt(() =>
      Effect.sync(() => {
        if (cleanupFailure) console.error(cleanupFailure);
      }),
    ),
  );
});
