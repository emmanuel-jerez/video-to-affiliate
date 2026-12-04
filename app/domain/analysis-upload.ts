import { Effect } from "effect";
import { MediaStoreError, type MediaReader } from "./media-store";
import { VideoAnalyzer, GEMINI_CHUNK_BYTES, type UploadSession } from "./video-analyzer";

// Used by both the workflow and the opt-in smoke check. A source opens at the server-confirmed offset.
export const transferVideo = Effect.fn("transferVideo")(function* <E, R, E2, R2>(input: {
  session: UploadSession;
  sizeBytes: number;
  open(offset: number): Effect.Effect<MediaReader, E, R>;
  progress(offset: number): Effect.Effect<void, E2, R2>;
}) {
  const analyzer = yield* VideoAnalyzer;
  if (input.session.offset < 0 || input.session.offset > input.sizeBytes)
    return yield* new MediaStoreError({ cause: "Invalid upload offset" });
  // A complete but unfinalized session needs no source read (bytes=size- is an invalid range).
  if (input.session.offset === input.sizeBytes) {
    yield* analyzer.uploadChunk(input.session, new Uint8Array(0), true);
    yield* input.progress(input.sizeBytes);
    return;
  }
  yield* Effect.acquireUseRelease(
    input.open(input.session.offset),
    (reader) =>
      Effect.gen(function* () {
        let offset = input.session.offset;
        let pending: Uint8Array = new Uint8Array(0);
        let pendingOffset = 0;
        while (offset < input.sizeBytes) {
          const bytes = new Uint8Array(Math.min(GEMINI_CHUNK_BYTES, input.sizeBytes - offset));
          let filled = 0;
          while (filled < bytes.length) {
            if (pendingOffset >= pending.length) {
              const next = yield* reader.read();
              if (next === null) return yield* new MediaStoreError({ cause: "Video stream ended early" });
              pending = next;
              pendingOffset = 0;
            }
            const count = Math.min(bytes.length - filled, pending.length - pendingOffset);
            bytes.set(pending.subarray(pendingOffset, pendingOffset + count), filled);
            filled += count;
            pendingOffset += count;
          }
          yield* analyzer.uploadChunk({ ...input.session, offset }, bytes, offset + bytes.length === input.sizeBytes);
          offset += bytes.length;
          yield* input.progress(offset);
        }
      }),
    (reader) => reader.close(),
  );
});
