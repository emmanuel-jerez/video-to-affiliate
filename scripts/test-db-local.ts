import { Effect } from "effect";
import { resolve } from "node:path";
import { checkLocalDatabase } from "./local-database.ts";
import { describeError } from "./verify-process.ts";

const main = Effect.gen(function* () {
  const result = yield* checkLocalDatabase({
    directory: resolve(import.meta.dirname, ".."),
    environment: process.env,
    testArgs: process.argv.slice(2),
  });
  console.log(result.output.trimEnd());
  if (result.timedOut) console.error("Local database command timed out (120 seconds per command)");
  if (result.code !== 0 || result.timedOut) process.exitCode = 1;
}).pipe(
  Effect.catch((error) =>
    Effect.sync(() => {
      console.error(error.message);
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
// Keep handling repeated signals while the container finalizer finishes.
process.on("SIGINT", onSigint);
process.on("SIGTERM", onSigterm);
process.on("SIGHUP", onSighup);
try {
  await Effect.runPromise(main, { signal: controller.signal });
} catch (cause) {
  if (!controller.signal.aborted) {
    console.error(describeError(cause));
    process.exitCode = 1;
  }
} finally {
  process.removeListener("SIGINT", onSigint);
  process.removeListener("SIGTERM", onSigterm);
  process.removeListener("SIGHUP", onSighup);
}
