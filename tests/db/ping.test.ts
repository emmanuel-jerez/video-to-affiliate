import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";
import { Database } from "../../app/db/database";
import { databaseLayer } from "../../app/db/database.server";
import { pingRecordSchema } from "../../app/db/ping-record";
import { pingRecords } from "../../app/db/schema";

// Run pnpm db:migrate with DATABASE_URL_UNPOOLED before this suite.
if (!process.env["DATABASE_URL"]?.trim()) {
  throw new Error(
    "Run pnpm test:db:local, or supply DATABASE_URL and run pnpm db:migrate first with DATABASE_URL_UNPOOLED",
  );
}

it("stores exactly one row on retry and reads the same record through the runtime service", async () => {
  const runId = `test_${randomUUID()}`;
  const client = new Client({ connectionString: process.env["DATABASE_URL"], connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    const db = drizzle(client);
    try {
      const [first, second, read] = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* Database;
          const first = yield* database.savePingRecord({ runId, name: "Database integration test" });
          const second = yield* database.savePingRecord({ runId, name: "Retry must preserve the original" });
          const read = yield* database.findPingRecordByRunId(runId);
          return [first, second, read] as const;
        }).pipe(Effect.provide(databaseLayer)),
      );
      expect(second).toEqual(first);
      expect(read).toEqual(first);
      expect(pingRecordSchema.parse(read)).toMatchObject({ runId, name: "Database integration test" });
      const rows = await db.select().from(pingRecords).where(eq(pingRecords.runId, runId));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(first.id);
    } finally {
      await db.delete(pingRecords).where(eq(pingRecords.runId, runId));
    }
  } finally {
    await client.end();
  }
});
