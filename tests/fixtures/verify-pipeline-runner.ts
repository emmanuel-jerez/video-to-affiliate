import { Effect } from "effect";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { runCommand, sanitizeSnapshotEnvironment } from "../../scripts/verify-process.ts";

const scenario = process.argv[2];
const archive = new PassThrough();
const options = { cwd: process.cwd(), env: sanitizeSnapshotEnvironment(process.env) };
if (scenario === "archive extraction") {
  const directory = mkdtempSync(join(tmpdir(), "verify-archive-"));
  const results = [];
  try {
    for (let index = 0; index < 20; index++) {
      const target = join(directory, String(index));
      mkdirSync(target);
      const stream = new PassThrough();
      results.push(
        await Effect.runPromise(
          Effect.all(
            [
              runCommand("git", ["archive", "--format=tar", "HEAD"], { ...options, output: stream }),
              runCommand("tar", ["-x", "-C", target], { ...options, input: stream }),
            ],
            { concurrency: 2 },
          ),
        ),
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  console.log(JSON.stringify(results));
  process.exit(0);
}
// Bound child lifetimes even when the pre-fix runner's cleanup hangs.
const producer =
  scenario === "producer failure"
    ? 'console.error("producer-failed"); process.exit(1);'
    : `
      setTimeout(() => process.exit(0), 1000);
      process.stdout.write(Buffer.alloc(8 * 1024 * 1024), () => process.exit(0));
    `;
const consumer =
  scenario === "consumer failure"
    ? (["sh", ["-c", "echo consumer-exited >&2; exit 1"]] as const)
    : scenario === "consumer early success"
      ? (["sh", ["-c", "head -c 1 >/dev/null"]] as const)
      : ([
          process.execPath,
          [
            "-e",
            scenario === "success"
              ? `
              setTimeout(() => process.exit(2), 1000).unref();
              let bytes = 0;
              process.stdin.on("data", (chunk) => { bytes += chunk.length; });
              process.stdin.on("end", () => {
                console.log("bytes: " + bytes);
                console.error("consumer-note");
              });
            `
              : "process.stdin.pause(); setTimeout(() => process.exit(0), 1000);",
          ],
        ] as const);

// Keep the harness alive if runCommand never settles after its child exits.
const keepAlive = setInterval(() => {}, 1000);
if (scenario === "output closed") setTimeout(() => archive.destroy(), 100);
const pipeline = Effect.all(
  [
    runCommand(process.execPath, ["-e", producer], {
      ...options,
      output: archive,
      ...(scenario === "command timeout" ? { timeoutMs: 100 } : {}),
    }),
    runCommand(consumer[0], consumer[1], { ...options, input: archive }),
  ],
  { concurrency: 2 },
);
const results =
  scenario === "effect timeout"
    ? await Effect.runPromise(pipeline.pipe(Effect.timeout(100), Effect.flip))
    : await Effect.runPromise(pipeline);
clearInterval(keepAlive);
console.log(JSON.stringify(results));
