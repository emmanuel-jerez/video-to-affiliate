import { and, eq, isNull, type SQL } from "drizzle-orm";
import { Cause, Effect, Exit } from "effect";
import { z } from "zod";
import { DatabaseError } from "../db/database";
import type { Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { InvalidContent, NotFound, VersionConflict } from "./errors";
import { accessContextSchema, type AccessContext } from "./records";
import type { ProductId, ProductVersionId, AnalysisId, AnalysisVersionId, BriefId, BriefVersionId } from "./ids";

export type Transaction = Parameters<Parameters<Connection["transaction"]>[0]>[0];
export type QueryConnection = Connection | Transaction;

// Drizzle's node-postgres execute API does not accept an AbortSignal.
export const query = <A>(run: () => PromiseLike<A>): Effect.Effect<A, DatabaseError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new DatabaseError({ message: "Domain database operation failed", cause }),
  });

export const input = <S extends z.ZodType>(schema: S, value: unknown): Effect.Effect<z.output<S>, InvalidContent> =>
  Effect.try({
    try: () => schema.parse(value),
    catch: (cause) => new InvalidContent({ message: "Invalid input", cause }),
  });

export const stored = <S extends z.core.$ZodType>(
  schema: S,
  value: z.input<S> | undefined,
): Effect.Effect<z.output<S>, DatabaseError> =>
  Effect.try({
    try: () => z.parse(schema, value),
    catch: (cause) => new DatabaseError({ message: "Invalid stored domain record", cause }),
  });

export const required = <A>(row: A | undefined): Effect.Effect<A, NotFound> =>
  row === undefined ? Effect.fail(new NotFound()) : Effect.succeed(row);

export const scope = (access: AccessContext) =>
  stored(accessContextSchema, access).pipe(Effect.map((a) => a.workspaceId));

export const issues = (messages: string[]): Effect.Effect<void, InvalidContent> =>
  messages.length ? Effect.fail(new InvalidContent({ message: messages.join("; ") })) : Effect.void;

export const transaction = <A, E, R>(
  db: Connection,
  body: (tx: Transaction) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | DatabaseError, R> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    const carrier = {};
    let failure: Cause.Cause<E> | undefined;
    let pending: Promise<A> | undefined;
    return yield* Effect.tryPromise({
      try: (signal) => {
        pending = db.transaction(async (tx) => {
          const exit = await Effect.runPromiseExitWith(context)(
            signal.aborted ? Effect.interrupt : Effect.suspend(() => body(tx)),
            { signal },
          );
          if (Exit.isFailure(exit) || signal.aborted) {
            failure = Exit.isFailure(exit) ? exit.cause : Cause.interrupt();
            // Drizzle must see a rejection to roll back; the carrier never escapes this adapter.
            throw carrier;
          }
          return exit.value;
        });
        return pending;
      },
      catch: (cause): Cause.Cause<E | DatabaseError> =>
        cause === carrier && failure !== undefined
          ? failure
          : Cause.fail(new DatabaseError({ message: "Domain database transaction failed", cause })),
    }).pipe(
      Effect.catch((cause) => Effect.failCause(cause)),
      // Wait for rollback and connection release before reporting interruption.
      Effect.onInterrupt(() =>
        Effect.promise(
          () =>
            pending?.then(
              () => undefined,
              () => undefined,
            ) ?? Promise.resolve(),
        ),
      ),
    );
  });

type VersionedTable = typeof tables.products | typeof tables.analyses | typeof tables.briefs;

export const appendVersion = <
  H extends ProductId | AnalysisId | BriefId,
  V extends { id: ProductVersionId | AnalysisVersionId | BriefVersionId; version: number },
  E,
  R,
>(
  tx: Transaction,
  table: VersionedTable,
  headIdSchema: z.core.$ZodType<H, string>,
  access: AccessContext,
  headCondition: SQL,
  expected: NoInfer<V["id"]> | null,
  insert: (headId: H, metadata: { workspaceId: string; version: number; createdBy: string }) => Effect.Effect<V, E, R>,
) =>
  Effect.gen(function* () {
    const workspaceId = yield* scope(access);
    const [row] = yield* query(() =>
      tx
        .select({ id: table.id, currentVersionId: table.currentVersionId, versionCounter: table.versionCounter })
        .from(table)
        .where(and(eq(table.workspaceId, workspaceId), headCondition, isNull(table.archivedAt)))
        .for("update"),
    );
    const head = yield* required(row);
    if (head.currentVersionId !== expected) return yield* new VersionConflict();
    const version = yield* insert(yield* stored(headIdSchema, head.id), {
      workspaceId,
      version: head.versionCounter + 1,
      createdBy: access.clerkUserId,
    });
    yield* query(() =>
      tx
        .update(table)
        .set({ currentVersionId: version.id, versionCounter: version.version, updatedAt: new Date() })
        .where(and(eq(table.workspaceId, workspaceId), eq(table.id, head.id))),
    );
    return version;
  });
