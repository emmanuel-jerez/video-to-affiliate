import { Effect, Layer } from "effect";
import { Database, PingRecordNotFound } from "../app/db/database";
import type { PingRecord } from "../app/db/ping-record";

export const databaseTestLayer = Layer.sync(Database, () => {
  const records = new Map<string, PingRecord>();
  return Database.of({
    savePingRecord: ({ runId, name }) =>
      Effect.sync(() => {
        const record = {
          id: "e2ce149c-c818-4f9b-bc22-f1e2744870e6",
          runId,
          name,
          createdAt: "2026-10-14T12:00:00.000Z",
        };
        records.set(runId, record);
        return record;
      }),
    findPingRecordByRunId: (runId) =>
      Effect.suspend(() => {
        const record = records.get(runId);
        return record ? Effect.succeed(record) : Effect.fail(new PingRecordNotFound());
      }),
  });
});
