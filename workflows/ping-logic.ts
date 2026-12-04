import { Data, Effect } from "effect";
import { z } from "zod";
import { Database } from "../app/db/database";
import { pingRecordSchema } from "../app/db/ping-record";

import { pingNameLength } from "../app/domain/ping";
export const pingInputSchema = z.object({
  name: z.string().trim().min(pingNameLength.min).max(pingNameLength.max),
});
export const pingOutputSchema = pingRecordSchema.extend({ message: z.string() });
export type PingResult = z.infer<typeof pingOutputSchema>;

export class InvalidPingInput extends Data.TaggedError("InvalidPingInput")<{
  message: string;
}> {}

export const validatePingInput = Effect.fn("validatePingInput")(function* (input: unknown) {
  const parsed = pingInputSchema.safeParse(input);
  if (!parsed.success) {
    return yield* new InvalidPingInput({ message: parsed.error.message });
  }
  return parsed.data;
});

export const savePingLogic = Effect.fn("savePingLogic")(function* (input: unknown, runId: string) {
  const { name } = yield* validatePingInput(input);
  const database = yield* Database;
  return yield* database.savePingRecord({ runId, name });
});

export const readPingLogic = Effect.fn("readPingLogic")(function* (runId: string) {
  const database = yield* Database;
  const record = yield* database.findPingRecordByRunId(runId);
  return { ...record, message: `pong: ${record.name}` } satisfies PingResult;
});
