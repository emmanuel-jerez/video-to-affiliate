import { Effect } from "effect";
import { MediaStoreError, type MediaReader } from "./media-store";

// Only pending reads time out. Backpressure while a chunk uploads is not inactivity.
export function mediaReader(stream: ReadableStream<Uint8Array>): MediaReader {
  const reader = stream.getReader();
  return {
    read: Effect.fn("MediaReader.read")(function* () {
      const result = yield* Effect.tryPromise({
        try: () => reader.read(),
        catch: () => new MediaStoreError({ cause: "Stream read failed" }),
      }).pipe(
        Effect.timeoutOrElse({
          duration: "15 seconds",
          orElse: () => Effect.fail(new MediaStoreError({ cause: "Stream inactive" })),
        }),
      );
      return result.done ? null : result.value;
    }),
    close: Effect.fn("MediaReader.close")(function* () {
      yield* Effect.tryPromise({ try: () => reader.cancel(), catch: () => undefined }).pipe(Effect.ignore);
      reader.releaseLock();
    }),
  };
}
