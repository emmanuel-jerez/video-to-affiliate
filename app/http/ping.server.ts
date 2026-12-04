import { Data, Effect } from "effect";
import { data } from "react-router";
import { WorkflowRunNotFoundError } from "workflow/errors";
import { getRun, start } from "workflow/api";
import { z } from "zod";
import { Database, type DatabaseConfigurationError, type DatabaseError } from "../db/database";
import { databaseLayer } from "../db/database.server";
import { databaseDiagnosticMessage } from "../db/error-diagnostics";
import { formText } from "../domain/form";
import { readForm } from "../http/route.server";
import { pingOutputSchema, validatePingInput } from "../../workflows/ping-logic";
import { pingNameLength } from "../domain/ping";
import { ping } from "../../workflows/ping";
import type { Route } from "../routes/+types/ping";

class WorkflowRequestError extends Data.TaggedError("WorkflowRequestError")<{
  cause: unknown;
}> {}

class InvalidPingResult extends Data.TaggedError("InvalidPingResult")<{
  cause: unknown;
}> {}

const runIdSchema = z.templateLiteral(["wrun_", z.ulid()]);

const databaseUnavailable = (error: DatabaseError | DatabaseConfigurationError) =>
  Effect.sync(() => {
    console.error(`${error._tag}: ${databaseDiagnosticMessage(error)}`);
    return data({ error: "Could not load the stored record. Please try again." }, { status: 503 });
  });

export function loadPing({ request }: Route.LoaderArgs) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const candidate = new URL(request.url).searchParams.get("runId");
      if (candidate === null) return { runId: null, status: null, result: null, record: null };
      const parsed = runIdSchema.safeParse(candidate);
      if (!parsed.success) return data({ error: "Invalid run ID" }, { status: 400 });
      const run = getRun<unknown>(parsed.data);
      const status = yield* Effect.tryPromise({
        try: () => run.status,
        catch: (cause) => new WorkflowRequestError({ cause }),
      }).pipe(
        Effect.catchIf(
          (error) => WorkflowRunNotFoundError.is(error.cause),
          () => Effect.succeed(null),
        ),
      );
      if (status === null) return data({ error: "Run not found" }, { status: 404 });
      const result =
        status === "completed"
          ? yield* Effect.tryPromise({
              try: () => run.returnValue,
              catch: (cause) => new WorkflowRequestError({ cause }),
            }).pipe(
              Effect.flatMap((value) =>
                Effect.try({
                  try: () => pingOutputSchema.parse(value),
                  catch: (cause) => new InvalidPingResult({ cause }),
                }),
              ),
            )
          : null;
      const record =
        status === "completed"
          ? yield* Effect.gen(function* () {
              const database = yield* Database;
              return yield* database.findPingRecordByRunId(parsed.data);
            }).pipe(Effect.provide(databaseLayer))
          : null;
      return { runId: parsed.data, status, result, record };
    }).pipe(
      Effect.catchTags({
        DatabaseError: databaseUnavailable,
        DatabaseConfigurationError: databaseUnavailable,
        PingRecordNotFound: () =>
          Effect.succeed(data({ error: "Could not load the stored record. Please try again." }, { status: 503 })),
      }),
    ),
  );
}

export function submitPing({ request }: Route.ActionArgs) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const form = yield* readForm(request);
      const input = yield* validatePingInput({ name: formText(form, "name") });
      const run = yield* Effect.tryPromise({
        try: () => start(ping, [input]),
        catch: (cause) => new WorkflowRequestError({ cause }),
      });
      return { runId: run.runId };
    }).pipe(
      Effect.catchTags({
        InvalidContent: () =>
          Effect.succeed(data({ error: "Could not read the form. Please submit it again." }, { status: 400 })),
        InvalidPingInput: () =>
          Effect.succeed(
            data({ error: `Enter a name (${pingNameLength.min}–${pingNameLength.max} characters)` }, { status: 400 }),
          ),
      }),
    ),
  );
}
