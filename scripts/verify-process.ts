import { Data, Effect } from "effect";
import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export class VerificationError extends Data.TaggedError("VerificationError")<{
  message: string;
  cause?: unknown;
}> {}

export const describeError = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export const fileOperation = <A>(message: string, operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new VerificationError({ message: `${message}: ${describeError(cause)}`, cause }),
  });

export function sanitizeGitEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(environment).filter(([key]) => !/^(BWS_|DATABASE_URL|PG)|TOKEN|SECRET|PASSWORD|KEY$/i.test(key)),
  );
}

export function sanitizeSnapshotEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(sanitizeGitEnvironment(environment)).filter(([key]) => !/^GIT_/i.test(key)));
}

interface CommandOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly input?: string | Readable;
  readonly output?: Writable;
  readonly timeoutMs?: number;
}

export interface CommandResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly output: string;
  readonly timedOut: boolean;
}

// Each command owns a process group so aborting pnpm also stops its descendants.
export const runCommand = (command: string, args: readonly string[], options: CommandOptions) =>
  Effect.callback<CommandResult, VerificationError>((resume) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let output = "";
    let timedOut = false;
    let pipelineFailed = false;
    let stopping = false;
    const input = typeof options.input === "string" ? undefined : options.input;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let finishCleanup = () => {};
    const closed = new Promise<void>((resolveClosed) => {
      finishCleanup = resolveClosed;
    });
    const killGroup = (termination: NodeJS.Signals) => {
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, termination);
        } catch {
          /* Already exited. */
        }
      }
    };
    const stop = () => {
      if (stopping) return;
      stopping = true;
      killGroup("SIGTERM");
      killTimer ??= setTimeout(() => killGroup("SIGKILL"), 2000);
      input?.unpipe(child.stdin ?? undefined);
      input?.destroy();
      child.stdin?.destroy();
      options.output?.destroy();
      // A closed consumer unpipes stdout and leaves it paused. Drain it so
      // child "close" can fire, even if the producer has already exited.
      child.stdout?.unpipe();
      child.stdout?.resume();
    };
    const failPipeline = () => {
      pipelineFailed = true;
      stop();
    };
    const inputClosed = () => {
      if (input !== undefined && !input.readableEnded) failPipeline();
    };
    const drainInput = () => {
      // Consumers such as tar can finish before reading record padding. Keep
      // the producer flowing until EOF instead of destroying its destination.
      input?.unpipe(child.stdin ?? undefined);
      input?.resume();
    };
    const outputClosed = () => {
      if (!child.stdout?.readableEnded) failPipeline();
    };
    const checkExit = (code: number | null) => {
      if (code !== 0 && (input !== undefined || options.output !== undefined)) failPipeline();
      else if (code === 0) drainInput();
    };
    const timeout =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            stop();
          }, options.timeoutMs);
    if (options.output === undefined) {
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
        output += chunk;
      });
    } else {
      options.output.once("close", outputClosed);
      // EOF is successful only once the producer has exited successfully.
      child.stdout?.pipe(options.output, { end: false });
      if (options.output.destroyed) failPipeline();
    }
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.once("error", (error) => {
      output += `${error.message}\n`;
    });
    // stripspace and the archive pipeline are the only commands with input.
    child.stdin?.on("error", () => {
      /* A child may close its input early. */
    });
    child.stdin?.once("close", drainInput);
    if (typeof options.input === "string") child.stdin?.end(options.input);
    else if (input !== undefined && child.stdin !== null) {
      input.once("close", inputClosed);
      input.pipe(child.stdin);
      if (input.destroyed && !input.readableEnded) failPipeline();
    }
    child.once("exit", checkExit);
    child.once("close", (code) => {
      checkExit(code);
      if (!pipelineFailed) options.output?.end();
      clearTimeout(timeout);
      clearTimeout(killTimer);
      input?.off("close", inputClosed);
      options.output?.off("close", outputClosed);
      finishCleanup();
      resume(Effect.succeed({ code: pipelineFailed && code === 0 ? 1 : code, stdout, output, timedOut }));
    });
    // Interruption waits for the entire process group before snapshot removal.
    return Effect.promise(async () => {
      stop();
      await closed;
    });
  });
