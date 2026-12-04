import { attachDatabasePool } from "@vercel/functions";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Config, Effect, Redacted } from "effect";
import { Pool } from "pg";
import { DatabaseConfigurationError, DatabaseError } from "./database";
import * as schema from "./schema";

export type Connection = NodePgDatabase<typeof schema>;
// Nitro bundles SSR and Workflow steps separately; Symbol.for shares one pool across both.
const connectionKey = Symbol.for("video-to-affiliate/Connection");
const processConnection = globalThis as typeof globalThis & { [connectionKey]?: Connection };

export const getConnection = Effect.gen(function* () {
  const existing = processConnection[connectionKey];
  if (existing) return existing;
  const url = yield* Config.Redacted("DATABASE_URL").pipe(
    Effect.mapError(() => new DatabaseConfigurationError({ message: "DATABASE_URL is required" })),
  );
  if (Redacted.value(url).trim() === "") {
    return yield* new DatabaseConfigurationError({ message: "DATABASE_URL is required" });
  }
  return yield* Effect.try({
    try: () => {
      const existing = processConnection[connectionKey];
      if (existing) return existing;
      const pool = new Pool({
        connectionString: Redacted.value(url),
        max: 5,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 10_000,
        allowExitOnIdle: true,
      });
      attachDatabasePool(pool);
      pool.on("error", () => console.error("Idle database connection failed"));
      const connection = drizzle(pool, { schema });
      processConnection[connectionKey] = connection;
      return connection;
    },
    catch: (cause) => new DatabaseError({ message: "Could not initialize database", cause }),
  });
});
