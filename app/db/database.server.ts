import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { z } from "zod";
import { Database, DatabaseError, PingRecordNotFound } from "./database";
import { pingRecordSchema, type SavePingRecordInput } from "./ping-record";
import * as schema from "./schema";
import { getConnection } from "./connection.server";

const databaseRowSchema = pingRecordSchema.extend({
  createdAt: z
    .date()
    .transform((date) => date.toISOString())
    .pipe(z.iso.datetime()),
});

const getDatabase = Effect.gen(function* () {
  const db = yield* getConnection;
  const findPingRecordByRunId = Effect.fn("Database.findPingRecordByRunId")(function* (runId: string) {
    const rows = yield* Effect.tryPromise({
      try: () => db.select().from(schema.pingRecords).where(eq(schema.pingRecords.runId, runId)).limit(1),
      catch: (cause) => new DatabaseError({ message: "Could not read ping record", cause }),
    });
    const row = rows[0];
    if (!row) return yield* new PingRecordNotFound();
    return yield* Effect.try({
      try: () => databaseRowSchema.parse(row),
      catch: (cause) => new DatabaseError({ message: "Invalid stored ping record", cause }),
    });
  });

  const savePingRecord = Effect.fn("Database.savePingRecord")(function* (input: SavePingRecordInput) {
    yield* Effect.tryPromise({
      try: () => db.insert(schema.pingRecords).values(input).onConflictDoNothing({ target: schema.pingRecords.runId }),
      catch: (cause) => new DatabaseError({ message: "Could not save ping record", cause }),
    });
    // A separate SELECT sees the winner of a concurrent INSERT after it commits.
    return yield* findPingRecordByRunId(input.runId).pipe(
      Effect.catchTag("PingRecordNotFound", (cause) =>
        Effect.fail(new DatabaseError({ message: "Saved ping record is unavailable", cause })),
      ),
    );
  });

  return Database.of({ savePingRecord, findPingRecordByRunId });
});

export const databaseLayer = Layer.effect(Database, getDatabase);
