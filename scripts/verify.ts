import { DateTime, Effect } from "effect";
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { redactDatabaseOutput } from "./database-url.ts";
import { checkLocalDatabase } from "./local-database.ts";
import { checkDatabase } from "./verify-database.ts";
import {
  cutAtScissors,
  isExpiredSnapshot,
  isDatabasePath,
  parseVerificationArgs,
  parsePushUpdates,
  pushDecision,
  rewriteSnapshotPaths,
  validateCommitMessage,
  shellArgument,
} from "./verify-helpers.ts";
import {
  sanitizeGitEnvironment,
  sanitizeSnapshotEnvironment,
  describeError,
  fileOperation,
  runCommand,
  VerificationError,
  type CommandResult,
} from "./verify-process.ts";

const projectRoot = resolve(import.meta.dirname, "..");
const cacheRoot = resolve(process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache"), "video-to-affiliate/verify");
const terminalEnvironment = { NO_COLOR: "1", FORCE_COLOR: "0", TERM: "dumb" };
const gitEnvironment = { ...sanitizeGitEnvironment(process.env), ...terminalEnvironment };
const snapshotEnvironment = { ...sanitizeSnapshotEnvironment(process.env), ...terminalEnvironment };
const started = performance.now();
const duration = (since: number) => `${((performance.now() - since) / 1000).toFixed(2)}s`;
const failure = (message: string) => new VerificationError({ message });
const databaseUrls = Object.entries(process.env).flatMap(([key, value]) =>
  key.startsWith("DATABASE_URL") && value ? [value] : [],
);
const print = (message: string) =>
  console.log(
    redactDatabaseOutput(stripVTControlCharacters(message), databaseUrls, "literal") ??
      "[output omitted: invalid database URL]",
  );

const gitResult = (args: readonly string[], env = gitEnvironment, input?: string) =>
  runCommand("git", ["-c", "color.ui=false", ...args], {
    cwd: projectRoot,
    env,
    ...(input === undefined ? {} : { input }),
  });

const git = Effect.fn("git")(function* (args: readonly string[], env = gitEnvironment) {
  const result = yield* gitResult(args, env);
  if (result.code !== 0) return yield* failure(result.output.trim() || `git ${args[0]} failed`);
  return result.stdout.trim();
});

const temporaryDirectory = <A, E>(use: (directory: string) => Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(
    fileOperation("Could not create snapshot directory", () => mkdtemp(join(cacheRoot, "snapshot-"))),
    use,
    (directory) =>
      fileOperation("Could not remove snapshot directory", () => rm(directory, { recursive: true, force: true })),
  );

const prepareCache = Effect.gen(function* () {
  yield* fileOperation("Could not create verification cache", () => mkdir(cacheRoot, { recursive: true }));
  const [root, cache] = yield* fileOperation("Could not resolve verification paths", () =>
    Promise.all([realpath(projectRoot), realpath(cacheRoot)]),
  );
  if (cache === root || cache.startsWith(root + sep))
    return yield* failure("Verification cache must be outside the repository");
  const entries = yield* fileOperation("Could not inspect verification cache", () =>
    readdir(cacheRoot, { withFileTypes: true }),
  );
  const now = (yield* DateTime.now).epochMilliseconds;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    yield* fileOperation("Could not remove stale snapshot", async () => {
      const path = join(cacheRoot, entry.name);
      const metadata = await lstat(path);
      if (metadata.isDirectory() && isExpiredSnapshot(entry.name, metadata.mtimeMs, now)) {
        await rm(path, { recursive: true, force: true });
      }
    }).pipe(Effect.ignore);
  }
  const store = yield* runCommand("pnpm", ["store", "path"], { cwd: projectRoot, env: snapshotEnvironment });
  if (store.code !== 0) return yield* failure(store.output);
  const [cacheStat, storeStat] = yield* fileOperation("Could not inspect pnpm store filesystem", () =>
    Promise.all([stat(cacheRoot), stat(store.stdout.trim())]),
  );
  if (cacheStat.dev !== storeStat.dev)
    return yield* failure(
      "Verification cache must be on the same filesystem as the pnpm store; set XDG_CACHE_HOME accordingly",
    );
});

const workingTree = temporaryDirectory((directory) =>
  Effect.gen(function* () {
    const index = resolve(projectRoot, yield* git(["rev-parse", "--git-path", "index"]));
    const temporaryIndex = join(directory, "index");
    const copied = yield* fileOperation("Could not copy Git index", async () => {
      try {
        await copyFile(index, temporaryIndex);
        return true;
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw cause;
      }
    });
    const env = { ...gitEnvironment, GIT_INDEX_FILE: temporaryIndex };
    if (!copied) yield* git(["read-tree", "--empty"], env);
    yield* git(["add", "-A"], env);
    return yield* git(["write-tree"], env);
  }),
);

const extractTree = Effect.fn("extractTree")(function* (tree: string, directory: string) {
  const archive = new PassThrough();
  const results = yield* Effect.all(
    [
      runCommand("git", ["archive", "--format=tar", tree], {
        cwd: projectRoot,
        env: gitEnvironment,
        output: archive,
      }),
      runCommand("tar", ["-x", "-C", directory], { cwd: projectRoot, env: snapshotEnvironment, input: archive }),
    ],
    { concurrency: 2 },
  );
  if (results.some((result) => result.code !== 0)) {
    const output = results
      .flatMap((result, index) => {
        const message = result.output.trim();
        return result.code !== 0 && message ? [`${index === 0 ? "git archive" : "tar"}: ${message}`] : [];
      })
      .join("\n");
    return yield* failure(output || "Could not extract verification tree");
  }
});

const migrationFiles = (directory: string) =>
  fileOperation("Could not read migrations", async () => {
    const files = new Map<string, string>();
    async function walk(relative: string): Promise<void> {
      let entries;
      try {
        entries = await readdir(join(directory, "drizzle", relative), { withFileTypes: true });
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
        throw cause;
      }
      for (const entry of entries) {
        const path = join(relative, entry.name);
        if (entry.isDirectory()) await walk(path);
        else files.set(path, (await readFile(join(directory, "drizzle", path))).toString("base64"));
      }
    }
    await walk("");
    return files;
  });

interface Check {
  readonly name: string;
  readonly command: string;
  readonly fixCommand?: string;
  readonly run: Effect.Effect<CommandResult, VerificationError>;
}

const reportCheck = Effect.fn("reportCheck")(function* (check: Check, directory: string) {
  const since = performance.now();
  const result = yield* check.run.pipe(
    Effect.catch((error) =>
      Effect.succeed({
        code: 1,
        stdout: "",
        output: error.message,
        timedOut: false,
      }),
    ),
  );
  const passed = result.code === 0 && !result.timedOut;
  print(`${passed ? "PASS" : "FAIL"} ${check.name} (${duration(since)})`);
  if (!passed) {
    print(rewriteSnapshotPaths(result.output.trimEnd(), directory, projectRoot));
    print(`Reproduce in the repo: ${check.command}`);
    if (check.fixCommand) print(`Fix with: ${check.fixCommand}`);
  }
  return passed;
});

interface DatabaseCheck {
  readonly command: string;
  readonly paths: readonly string[];
}

const verifyTree = Effect.fn("verifyTree")(function* (
  tree: string,
  mode: string,
  build: boolean,
  priorPassed = true,
  database?: DatabaseCheck,
) {
  const passed = yield* temporaryDirectory((directory) =>
    Effect.gen(function* () {
      yield* extractTree(tree, directory);
      const command = (args: readonly string[], timeoutMs?: number) =>
        runCommand("pnpm", args, {
          cwd: directory,
          env: snapshotEnvironment,
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        });
      const installed = yield* reportCheck(
        {
          name: "install",
          command: "pnpm install --frozen-lockfile",
          run: command(["install", "--frozen-lockfile", "--offline"]).pipe(
            Effect.map((result) => ({
              ...result,
              output:
                result.code === 0
                  ? result.output
                  : `${result.output}\nRun pnpm install --frozen-lockfile in the repo first so the store has the packages.`,
            })),
          ),
        },
        directory,
      );
      if (!installed) return false;
      const migrations = Effect.gen(function* () {
        const before = yield* migrationFiles(directory);
        const result = yield* command(["db:generate"], 60_000);
        if (result.timedOut)
          return {
            ...result,
            output: `${result.output}\ndrizzle-kit probably needs interactive input (for example a rename prompt). Run pnpm db:generate in a terminal.`,
          };
        const after = yield* migrationFiles(directory);
        const changed = new Set([...before.keys(), ...after.keys()]);
        const paths = [...changed].filter((path) => before.get(path) !== after.get(path));
        if (paths.length === 0) return result;
        return {
          ...result,
          code: 1,
          output: `${result.output}\nMigration drift: ${paths.map((path) => `drizzle/${path}`).join(", ")}\nRun pnpm db:generate and commit the files in drizzle/.`,
        };
      });
      const checks = (yield* Effect.forEach(
        [
          [{ name: "format", command: "pnpm format:check", fixCommand: "pnpm format", run: command(["format:check"]) }],
          [{ name: "lint", command: "pnpm lint", run: command(["lint"]) }],
          // Serialize typecheck and test: both rewrite .react-router/types/.
          [
            { name: "typecheck", command: "pnpm typecheck", run: command(["typecheck"]) },
            { name: "test", command: "pnpm test", run: command(["test"]) },
          ],
          [{ name: "migrations", command: "pnpm db:generate", run: migrations }],
        ],
        (group) => Effect.forEach(group, (check) => reportCheck(check, directory), { concurrency: 1 }),
        { concurrency: "unbounded" },
      )).flat();
      if (build)
        checks.push(
          ...(yield* Effect.forEach(
            [
              {
                name: "build",
                command: "NITRO_PRESET=vercel pnpm build",
                run: runCommand("pnpm", ["build"], {
                  cwd: directory,
                  env: { ...snapshotEnvironment, NITRO_PRESET: "vercel" },
                }),
              },
              {
                name: "local-database",
                command: "pnpm test:db:local",
                run: checkLocalDatabase({ directory, environment: snapshotEnvironment }),
              },
            ],
            (check) => reportCheck(check, directory),
            { concurrency: "unbounded" },
          )),
        );
      if (database) {
        const reason =
          database.paths.length > 0
            ? `This change touches database code: ${database.paths.slice(0, 10).join(", ")}`
            : "Database verification was explicitly requested (--database).";
        checks.push(
          yield* reportCheck(
            {
              name: "database",
              command: database.command,
              run: checkDatabase({
                directory,
                environment: process.env,
                registerUrls: (urls) => databaseUrls.push(...urls),
                missingInstructions: `${reason}\nDATABASE_URL and DATABASE_URL_UNPOOLED are required. Run the same command through bws-secret-run with an executable wrapper whose body is:\ncd ${shellArgument(projectRoot)} && exec ${database.command}\nRun: bws-secret-run /absolute/path/to/wrapper\nRead the private log with grep -E '^(PASS|FAIL|NOTE) ' <log-path>.`,
              }),
            },
            directory,
          ),
        );
      }
      return checks.every(Boolean) && priorPassed;
    }),
  );
  print(`${passed ? "PASS" : "FAIL"} Verified ${mode} ${tree.slice(0, 12)} (${duration(started)} total)`);
  if (!passed) process.exitCode = 1;
  return passed;
});

const commitMessage = Effect.fn("commitMessage")(function* (file: string) {
  const since = performance.now();
  const contents = yield* fileOperation("Could not read commit message", () =>
    readFile(resolve(projectRoot, file), "utf8"),
  );
  const configured = yield* gitResult(["config", "--get", "core.commentChar"]);
  const commentChar = configured.code === 0 && configured.stdout.trim() !== "auto" ? configured.stdout.trim() : "#";
  const cleaned = yield* gitResult(
    ["stripspace", "--strip-comments"],
    gitEnvironment,
    cutAtScissors(contents, commentChar),
  );
  if (cleaned.code !== 0) return yield* failure(cleaned.output);
  const errors = validateCommitMessage(cleaned.stdout.trimEnd());
  print(`${errors.length === 0 ? "PASS" : "FAIL"} commit-msg (${duration(since)})`);
  for (const error of errors) print(error);
  if (errors.length > 0) process.exitCode = 1;
});

const databaseChanges = Effect.fn("databaseChanges")(function* (base: string, tree: string) {
  const result = yield* gitResult(["diff", "--name-only", "--no-renames", "-z", base, tree, "--"]);
  if (result.code !== 0) return yield* failure(result.output);
  return result.stdout.split("\0").filter(isDatabasePath);
});

const prePush = Effect.fn("prePush")(function* (remote: string) {
  const input = yield* fileOperation("Could not read pre-push updates", async () => {
    let value = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) value += String(chunk);
    return value;
  });
  const updates = yield* Effect.try({
    try: () => parsePushUpdates(input),
    catch: (cause) => failure(describeError(cause)),
  });
  const head = yield* gitResult(["symbolic-ref", `refs/remotes/${remote}/HEAD`]);
  const prefix = `refs/remotes/${remote}/`;
  const defaultBranch =
    head.code === 0 && head.stdout.trim().startsWith(prefix) ? head.stdout.trim().slice(prefix.length) : "main";
  const selected = [];
  for (const update of updates) {
    const decision = pushDecision(update, defaultBranch, process.env["ALLOW_PUSH_TO_MAIN"] === "1");
    if (decision === "refuse")
      return yield* failure(
        `Direct update or deletion of ${update.remoteRef} refused: changes go through merge requests. ALLOW_PUSH_TO_MAIN=1 may be set only when the user explicitly asks for a direct push.`,
      );
    if (decision === "verify") selected.push(update);
  }
  const seen = new Set<string>();
  const outcomes: boolean[] = [];
  let notedDatabase = false;
  for (const update of selected) {
    const tree = yield* git(["rev-parse", "--verify", `${update.localSha}^{tree}`]);
    if (!notedDatabase) {
      const old = /^0+$/u.test(update.remoteSha)
        ? undefined
        : yield* gitResult(["rev-parse", "--verify", `${update.remoteSha}^{commit}`]);
      const base =
        old?.code === 0
          ? old
          : yield* gitResult(["merge-base", update.localSha, `refs/remotes/${remote}/${defaultBranch}`]);
      const paths =
        base.code === 0 ? yield* databaseChanges(base.stdout.trim(), tree).pipe(Effect.orElseSucceed(() => [])) : [];
      if (paths.length > 0) {
        print(
          `NOTE database code changed: run pnpm verify --merged-with origin/${defaultBranch} through bws-secret-run before merging (see AGENTS.md)`,
        );
        notedDatabase = true;
      }
    }
    if (seen.has(tree)) continue;
    if (seen.size === 0) yield* prepareCache;
    seen.add(tree);
    outcomes.push(yield* verifyTree(tree, `pre-push ${update.localSha.slice(0, 12)}`, true));
  }
  if (seen.size === 0) print("PASS Verified pre-push (no changed branch tips)");
  if (seen.size > 1)
    print(
      `${outcomes.every(Boolean) ? "PASS" : "FAIL"} Verified pre-push trees ${[...seen].map((tree) => tree.slice(0, 12)).join(", ")} (${duration(started)} total)`,
    );
});

const main = Effect.gen(function* () {
  const args = process.argv.slice(2);
  const [mode, argument] = args;
  if (mode === "commit-msg" && argument !== undefined && args.length === 2) return yield* commitMessage(argument);
  if (mode === "pre-push" && argument !== undefined && args.length === 3) return yield* prePush(argument);
  if ((mode === "pre-commit" || mode === "pre-merge-commit") && args.length === 1) {
    const diffPassed = yield* reportCheck(
      {
        name: "diff-check",
        command: "git diff --cached --check",
        run: gitResult(["diff", "--cached", "--check"]),
      },
      projectRoot,
    );
    const tree = yield* git(["write-tree"]);
    yield* prepareCache;
    return yield* verifyTree(tree, "pre-commit", false, diffPassed);
  }
  const options = yield* Effect.try({
    try: () => parseVerificationArgs(args),
    catch: (cause) => failure(describeError(cause)),
  });
  let tree: string;
  let paths: string[];
  if (options.mode === "merged") {
    const merged = yield* gitResult(["merge-tree", "--write-tree", options.ref, "HEAD"]);
    if (merged.code !== 0) return yield* failure(`Merge conflicts with ${options.ref}:\n${merged.output.trim()}`);
    const mergedTree = merged.stdout.split("\n")[0];
    if (!mergedTree) return yield* failure("git merge-tree returned no tree");
    tree = mergedTree;
    paths = yield* databaseChanges(options.ref, tree);
  } else {
    yield* prepareCache;
    tree =
      options.mode === "tree" ? yield* git(["rev-parse", "--verify", `${options.ref}^{tree}`]) : yield* workingTree;
    paths = options.database ? yield* databaseChanges("HEAD", tree) : [];
  }
  if (options.mode === "merged") yield* prepareCache;
  const database =
    options.database || (options.mode === "merged" && paths.length > 0)
      ? { paths, command: `pnpm verify ${args.map(shellArgument).join(" ")}` }
      : undefined;
  return yield* verifyTree(
    tree,
    options.mode === "merged" ? `--merged-with ${options.ref}` : options.mode === "tree" ? options.ref : "working-tree",
    true,
    true,
    database,
  );
}).pipe(
  Effect.catch((error) =>
    Effect.sync(() => {
      print(error.message);
      process.exitCode = 1;
    }),
  ),
);

const controller = new AbortController();
const interrupt = (exitCode: number) => {
  if (controller.signal.aborted) return;
  process.exitCode = exitCode;
  controller.abort();
};
const onSigint = () => interrupt(130);
const onSigterm = () => interrupt(143);
const onSighup = () => interrupt(129);
process.on("SIGINT", onSigint);
process.on("SIGTERM", onSigterm);
process.on("SIGHUP", onSighup);
try {
  await Effect.runPromise(main, { signal: controller.signal });
} catch (cause) {
  if (!controller.signal.aborted) {
    print(describeError(cause));
    process.exitCode = 1;
  }
} finally {
  process.removeListener("SIGINT", onSigint);
  process.removeListener("SIGTERM", onSigterm);
  process.removeListener("SIGHUP", onSighup);
}
