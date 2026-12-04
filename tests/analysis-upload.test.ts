import { Effect, Layer } from "effect";
import { expect, it, vi } from "vitest";
import { VideoAnalyzer, GEMINI_CHUNK_BYTES } from "../app/domain/video-analyzer";
import { videoAnalyzerLayer } from "../app/domain/video-analyzer.server";
import { transferVideo } from "../app/domain/analysis-upload";
import { mediaReader } from "../app/domain/media-reader";

it("streams bounded chunks and persists each acknowledged offset, starting from the confirmed resume position", async () => {
  const service = await Effect.runPromise(VideoAnalyzer.pipe(Effect.provide(videoAnalyzerLayer)));
  const sent: { offset: number; size: number; final: boolean }[] = [];
  const layer = Layer.succeed(
    VideoAnalyzer,
    VideoAnalyzer.of({
      ...service,
      uploadChunk: (session, bytes, final) =>
        Effect.sync(() => {
          sent.push({ offset: session.offset, size: bytes.length, final });
        }),
    }),
  );
  const progress = vi.fn((offset: number) => Effect.succeed(offset).pipe(Effect.asVoid));
  const open = vi.fn((offset: number) =>
    Effect.sync(() => {
      expect(offset).toBe(10);
      return mediaReader(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(GEMINI_CHUNK_BYTES - 3));
            controller.enqueue(new Uint8Array(8));
            controller.close();
          },
        }),
      );
    }),
  );
  await Effect.runPromise(
    transferVideo({ session: { url: "session", offset: 10 }, sizeBytes: GEMINI_CHUNK_BYTES + 15, open, progress }).pipe(
      Effect.provide(layer),
    ),
  );
  expect(sent).toEqual([
    { offset: 10, size: 8388608, final: false },
    { offset: 8388618, size: 5, final: true },
  ]);
  expect(progress.mock.calls.map((c) => c[0])).toEqual([8388618, 8388623]);
});
it("finalizes an upload whose bytes all arrived without trying to read beyond the Blob", async () => {
  const service = await Effect.runPromise(VideoAnalyzer.pipe(Effect.provide(videoAnalyzerLayer)));
  const uploadChunk = vi.fn(() => Effect.void);
  const open = vi.fn(() => Effect.die(new Error("Should not open an out-of-bounds range")));
  const progress = vi.fn(() => Effect.void);
  await Effect.runPromise(
    transferVideo({ session: { url: "session", offset: 123 }, sizeBytes: 123, open, progress }).pipe(
      Effect.provide(Layer.succeed(VideoAnalyzer, VideoAnalyzer.of({ ...service, uploadChunk }))),
    ),
  );
  expect(open).not.toHaveBeenCalled();
  expect(uploadChunk).toHaveBeenCalledWith({ url: "session", offset: 123 }, new Uint8Array(0), true);
  expect(progress).toHaveBeenCalledWith(123);
});
