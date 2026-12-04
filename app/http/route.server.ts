import { MediaStore, type MediaStoreConfigurationError, type MediaStoreError } from "../domain/media-store";
import { Effect } from "effect";
import type { RouterContextProvider } from "react-router";
import { z } from "zod";
import { accessContext } from "./access-context";
import type { AccessContext } from "../domain/records";
import {
  InvalidContent,
  NotFound,
  type VersionConflict,
  type IdempotencyConflict,
  type JobNotRetryable,
  type StaleJobRun,
} from "../domain/errors";
import type { DatabaseError } from "../db/database";
import type { Products } from "../domain/products";
import type { References } from "../domain/references";
import type { Briefs } from "../domain/briefs";
import type { Jobs } from "../domain/jobs";
import type { JobRecovery } from "../domain/job-recovery";
import type { ShareLinks } from "../domain/share-links";
import type { Workspaces } from "../domain/workspaces";
import { domainLayer } from "../domain/layers.server";
import type { DatabaseConfigurationError } from "../db/database";

type DomainError =
  | MediaStoreConfigurationError
  | MediaStoreError
  | DatabaseError
  | NotFound
  | VersionConflict
  | InvalidContent
  | IdempotencyConflict
  | JobNotRetryable
  | StaleJobRun;
export type DomainServices = MediaStore | Products | References | Briefs | Jobs | JobRecovery | ShareLinks | Workspaces;

export async function runRoute<A>(
  context: Readonly<RouterContextProvider>,
  effect: (access: AccessContext) => Effect.Effect<A, DomainError, DomainServices>,
) {
  const access = context.get(accessContext);
  const result = await Effect.runPromise(
    effect(access).pipe(
      Effect.provide(domainLayer),
      Effect.match({
        onSuccess: (value) => ({ value }),
        onFailure: (error: DomainError | DatabaseConfigurationError) => ({ error }),
      }),
    ),
  );
  if ("value" in result) return result.value;
  const error = result.error;
  switch (error._tag) {
    case "NotFound":
      throw new Response("Record not found", { status: 404 });
    case "InvalidContent":
      throw new Response("Invalid input. Check the form and try again.", { status: 400 });
    case "VersionConflict":
      throw new Response("Someone else saved first. Reload before saving again.", { status: 409 });
    case "IdempotencyConflict":
    case "JobNotRetryable":
    case "StaleJobRun":
      throw new Response("This action is not available.", { status: 409 });
    case "MediaStoreConfigurationError":
      console.error(error.variable);
      throw new Response("Video upload isn't configured in this environment", { status: 503 });
    case "MediaStoreError":
    case "DatabaseError":
    case "DatabaseConfigurationError":
      console.error(error._tag);
      throw new Response("Service temporarily unavailable. Please try again.", { status: 503 });
    default:
      throw error satisfies never;
  }
}

export function routeId<S extends z.ZodType<string, string>>(schema: S, value: string) {
  const parsed = schema.safeParse(value);
  return parsed.success ? Effect.succeed(parsed.data) : Effect.fail(new NotFound());
}

export const readForm = Effect.fn("readForm")(function* (request: Request) {
  const form = yield* Effect.tryPromise({
    try: () => request.formData(),
    catch: () => new InvalidContent({ message: "Invalid form" }),
  });
  for (const value of form.values()) {
    if (typeof value !== "string") return yield* new InvalidContent({ message: "File fields are not supported" });
  }
  return form;
});
