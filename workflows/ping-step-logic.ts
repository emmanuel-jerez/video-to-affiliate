import { Effect, Result } from "effect";
import { FatalError } from "workflow";
import type { DatabaseConfigurationError, DatabaseError, PingRecordNotFound } from "../app/db/database";
import type { InvalidPingInput } from "./ping-logic";
import { databaseDiagnosticMessage } from "../app/db/error-diagnostics";

type PingStepError = InvalidPingInput | DatabaseConfigurationError | DatabaseError | PingRecordNotFound;

export async function runPingStep<A>(program: Effect.Effect<A, PingStepError>) {
  const result = await Effect.runPromise(Effect.result(program));
  if (Result.isSuccess(result)) return result.success;
  const error = result.failure;
  switch (error._tag) {
    case "InvalidPingInput":
    case "DatabaseConfigurationError":
      throw new FatalError(error.message);
    case "DatabaseError":
      throw new Error(databaseDiagnosticMessage(error));
    case "PingRecordNotFound":
      throw error;
    default:
      throw error satisfies never;
  }
}
