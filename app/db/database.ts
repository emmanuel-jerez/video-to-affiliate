import { Context, Data, Effect } from "effect";
import type { PingRecord, SavePingRecordInput } from "./ping-record";

export class DatabaseError extends Data.TaggedError("DatabaseError")<{
  message: string;
  cause?: unknown;
}> {}

export class DatabaseConfigurationError extends Data.TaggedError("DatabaseConfigurationError")<{
  message: string;
}> {}

export class PingRecordNotFound extends Data.TaggedError("PingRecordNotFound")<{}> {
  override readonly message = "Ping record not found";
}

export class Database extends Context.Service<
  Database,
  {
    savePingRecord(input: SavePingRecordInput): Effect.Effect<PingRecord, DatabaseError>;
    findPingRecordByRunId(runId: string): Effect.Effect<PingRecord, DatabaseError | PingRecordNotFound>;
  }
>()("app/db/Database") {}
