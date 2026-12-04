import { Data, Effect } from "effect";
import { spawn } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { agentConfigurationAction } from "./repos-agent-config.ts";
import { isTemporaryCloneName, resolveRepoTargets, type RepoTarget } from "./repos-targets.ts";

class RepoSyncError extends Data.TaggedError("RepoSyncError")<{
  message: string;
  cause?: unknown;
}> {}

const projectRoot = resolve(import.meta.dirname, "..");
const reposRoot = join(projectRoot, "repos");
const describeError = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const oneLine = (message: string) => message.replace(/\s+/g, " ").trim();

const fileOperation = <A>(message: string, operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new RepoSyncError({ message: `${message}: ${describeError(cause)}`, cause }),
  });

const validateReposRoot = Effect.gen(function* () {
  const directory = yield* fileOperation("Could not inspect repos directory", () => lstat(reposRoot));
  if (!directory.isDirectory()) {
    return yield* new RepoSyncError({
      message: "repos must be a real directory directly under the real project root; symlinks are not allowed",
    });
  }
  const [realProjectRoot, realReposRoot] = yield* fileOperation("Could not resolve repos directory", () =>
    Promise.all([realpath(projectRoot), realpath(reposRoot)]),
  );
  if (realReposRoot !== join(realProjectRoot, "repos")) {
    return yield* new RepoSyncError({ message: "repos must resolve directly under the real project root" });
  }
});

const removeStaleTemporaryClones = fileOperation("Could not remove stale temporary clones", async () => {
  const entries = await readdir(reposRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (isTemporaryCloneName(entry.name) && (entry.isDirectory() || entry.isSymbolicLink())) {
      await rm(join(reposRoot, entry.name), { recursive: entry.isDirectory() });
    }
  }
});

const git = (args: readonly string[]) =>
  Effect.tryPromise({
    try: (signal) =>
      new Promise<string>((resolveOutput, reject) => {
        const child = spawn("git", ["-c", "advice.detachedHead=false", ...args], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        let spawnError: Error | undefined;
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
          stdout += chunk;
        });
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
          stderr += chunk;
        });
        child.once("error", (error) => {
          spawnError = error;
        });
        const stop = () => {
          child.kill("SIGTERM");
        };
        signal.addEventListener("abort", stop, { once: true });
        child.once("close", (code) => {
          signal.removeEventListener("abort", stop);
          if (spawnError !== undefined || code !== 0) {
            reject(new Error(stderr.trim() || spawnError?.message || `git exited with code ${code}`));
          } else {
            resolveOutput(stdout.trim());
          }
        });
        if (signal.aborted) stop();
      }),
    catch: (cause) => new RepoSyncError({ message: describeError(cause), cause }),
  });

const isUpToDate = Effect.fn("isUpToDate")(function* (target: RepoTarget, destination: string) {
  const directory = yield* fileOperation("Could not inspect clone root", () => lstat(destination));
  if (!directory.isDirectory()) return false;
  const metadata = yield* fileOperation("Could not inspect clone", () => lstat(join(destination, ".git")));
  if (!metadata.isDirectory()) return false;
  const root = yield* git(["-C", destination, "rev-parse", "--show-toplevel"]);
  const realDestination = yield* fileOperation("Could not resolve clone path", () => realpath(destination));
  if (root !== realDestination) return false;
  const revisions = yield* git(["-C", destination, "rev-parse", "HEAD", `refs/tags/${target.tag}^{commit}`]);
  const [head, tag] = revisions.split("\n");
  return head !== undefined && head === tag;
});

const cleanAgentConfiguration = (cloneRoot: string) =>
  fileOperation("Could not remove agent configuration", async () => {
    const directory = await lstat(cloneRoot);
    if (!directory.isDirectory()) throw new Error("Clone root must be a real directory, not a symlink");
    async function walk(relativeDirectory: string): Promise<void> {
      const entries = await readdir(join(cloneRoot, relativeDirectory), { withFileTypes: true });
      for (const entry of entries) {
        const relativePath = join(relativeDirectory, entry.name);
        const action = agentConfigurationAction(
          relativePath,
          entry.isSymbolicLink() ? "symlink" : entry.isDirectory() ? "directory" : "file",
        );
        if (action === "remove") {
          await rm(join(cloneRoot, relativePath), { recursive: entry.isDirectory() });
        } else if (action === "traverse") {
          await walk(relativePath);
        }
      }
    }
    await walk("");
  });

const syncRepo = Effect.fn("syncRepo")(function* (target: RepoTarget) {
  const destination = join(reposRoot, target.dir);
  const current = yield* isUpToDate(target, destination).pipe(Effect.orElseSucceed(() => false));
  if (current) {
    yield* cleanAgentConfiguration(destination);
    return "up to date";
  }

  yield* Effect.acquireUseRelease(
    fileOperation("Could not create temporary clone directory", () => mkdtemp(join(reposRoot, `.${target.dir}-`))),
    (temporary) =>
      Effect.gen(function* () {
        yield* git([
          "clone",
          "--quiet",
          "--depth",
          "1",
          "--single-branch",
          "--no-tags",
          "--branch",
          target.tag,
          target.url,
          temporary,
        ]);
        yield* cleanAgentConfiguration(temporary);
        yield* fileOperation("Could not remove previous clone", () =>
          rm(destination, { recursive: true, force: true }),
        );
        yield* fileOperation("Could not install clone", () => rename(temporary, destination));
      }),
    (temporary) =>
      fileOperation("Could not clean temporary clone", () => rm(temporary, { recursive: true, force: true })),
  );
  return "cloned";
});

const main = Effect.gen(function* () {
  const contents = yield* fileOperation("Could not read package.json", () =>
    readFile(join(projectRoot, "package.json"), "utf8"),
  );
  const manifest: unknown = yield* Effect.try({
    try: () => JSON.parse(contents) as unknown,
    catch: (cause) => new RepoSyncError({ message: `Invalid package.json: ${describeError(cause)}`, cause }),
  });
  const targets = yield* resolveRepoTargets(manifest, process.argv.slice(2));
  yield* fileOperation("Could not create repos directory", () => mkdir(reposRoot, { recursive: true }));
  yield* validateReposRoot;
  yield* removeStaleTemporaryClones;
  const results = yield* Effect.forEach(
    targets,
    (target) =>
      syncRepo(target).pipe(
        Effect.match({
          onSuccess: (status) => {
            console.log(`${target.name}: ${status} (${target.tag})`);
            return true;
          },
          onFailure: (error) => {
            console.error(`${target.name}: failed (${oneLine(error.message)})`);
            return false;
          },
        }),
      ),
    { concurrency: 3 },
  );
  if (results.some((success) => !success)) process.exitCode = 1;
}).pipe(
  Effect.catch((error) =>
    Effect.sync(() => {
      console.error(oneLine(error.message));
      process.exitCode = 1;
    }),
  ),
);

const controller = new AbortController();
const interrupt = (exitCode: number) => {
  process.exitCode = exitCode;
  controller.abort();
};
const onSigint = () => interrupt(130);
const onSigterm = () => interrupt(143);
process.once("SIGINT", onSigint);
process.once("SIGTERM", onSigterm);
try {
  await Effect.runPromise(main, { signal: controller.signal });
} catch (cause) {
  if (!controller.signal.aborted) {
    console.error(oneLine(describeError(cause)));
    process.exitCode = 1;
  }
} finally {
  process.removeListener("SIGINT", onSigint);
  process.removeListener("SIGTERM", onSigterm);
}
