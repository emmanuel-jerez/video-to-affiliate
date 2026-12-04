import { Effect } from "effect";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { sanitizeGitEnvironment, fileOperation, runCommand } from "./verify-process.ts";

const projectRoot = resolve(import.meta.dirname, "..");
const main = Effect.gen(function* () {
  if (process.env["VERCEL"] !== undefined) return;
  const options = { cwd: projectRoot, env: sanitizeGitEnvironment(process.env) };
  const result = yield* runCommand("git", ["rev-parse", "--show-toplevel"], options);
  if (result.code !== 0) return;
  const [root, topLevel] = yield* fileOperation("Could not resolve Git root", () =>
    Promise.all([realpath(projectRoot), realpath(result.stdout.trim())]),
  );
  if (root !== topLevel) return;
  const installed = yield* runCommand("git", ["config", "--local", "core.hooksPath", ".githooks"], options);
  if (installed.code !== 0) console.error(`Could not install Git hooks: ${installed.output.trim()}`);
}).pipe(Effect.ignore);

await Effect.runPromise(main);
