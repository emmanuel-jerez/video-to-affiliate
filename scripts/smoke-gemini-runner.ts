import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { open } from "node:fs/promises";
import { Clock, Effect, Result } from "effect";
import {
  VideoAnalyzer,
  AnalysisOutputError,
  ANALYSIS_POLL_BUDGET_MS,
  type InteractionDiagnostics,
  type AnalysisSettings,
} from "../app/domain/video-analyzer";
import { videoAnalyzerLayer } from "../app/domain/video-analyzer.server";
import { MediaStoreError } from "../app/domain/media-store";
import { mediaReader } from "../app/domain/media-reader";
import { transferVideo } from "../app/domain/analysis-upload";
import { checkVideoDuration, parseAnalysisOutput } from "../app/domain/analysis-output";

export async function smokeGemini(path: string) {
  const startedAt = performance.now();
  let diagnostics: InteractionDiagnostics | undefined;
  let settings: AnalysisSettings | undefined;
  const fileName = `files/smoke-${randomUUID().replaceAll("-", "")}`;
  const main = Effect.gen(function* () {
    const analyzer = yield* VideoAnalyzer;
    const metadata = yield* Effect.tryPromise({
      try: () => stat(path),
      catch: () => new MediaStoreError({ cause: "Local video unavailable" }),
    });
    const contentType = /\.webm$/i.test(path) ? "video/webm" : /\.mov$/i.test(path) ? "video/quicktime" : "video/mp4";
    const session = yield* analyzer.startUpload({
      sizeBytes: metadata.size,
      contentType,
      displayName: "Opt-in smoke check",
      fileName,
    });
    yield* transferVideo({
      session,
      sizeBytes: metadata.size,
      open: (offset) =>
        Effect.tryPromise({
          try: async () => {
            const file = await open(path, "r");
            let position = offset;
            return mediaReader(
              new ReadableStream<Uint8Array>({
                async pull(controller) {
                  try {
                    const bytes = new Uint8Array(65536);
                    const { bytesRead } = await file.read(bytes, 0, bytes.length, position);
                    if (bytesRead === 0) {
                      await file.close();
                      controller.close();
                    } else {
                      position += bytesRead;
                      controller.enqueue(bytes.subarray(0, bytesRead));
                    }
                  } catch {
                    controller.error(new Error("Local video read failed"));
                  }
                },
                async cancel() {
                  await file.close();
                },
              }),
            );
          },
          catch: () => new MediaStoreError({ cause: "Local video unavailable" }),
        }),
      progress: () => Effect.void,
    });
    let file = yield* analyzer.getFile(fileName);
    let started = yield* Clock.currentTimeMillis;
    let delay = 2000;
    while (file.state !== "ACTIVE") {
      yield* checkVideoDuration(file.durationMs);
      if ((yield* Clock.currentTimeMillis) - started >= ANALYSIS_POLL_BUDGET_MS)
        return yield* new AnalysisOutputError({ paths: ["file.state"] });
      yield* Effect.sleep(delay);
      delay = Math.min(delay * 2, 30000);
      file = yield* analyzer.getFile(fileName);
    }
    yield* checkVideoDuration(file.durationMs);
    console.log(`PASS Gemini file ACTIVE; durationMs=${file.durationMs ?? "unavailable"}`);
    settings = yield* analyzer.settings(file.durationMs);
    const id = yield* analyzer.startInteraction(file, settings);
    let result = yield* analyzer.getInteraction(id);
    diagnostics = result.diagnostics;
    started = yield* Clock.currentTimeMillis;
    delay = 2000;
    while (result.status !== "completed") {
      if ((yield* Clock.currentTimeMillis) - started >= ANALYSIS_POLL_BUDGET_MS)
        return yield* new AnalysisOutputError({ paths: ["interaction.status"] });
      yield* Effect.sleep(delay);
      delay = Math.min(delay * 2, 30000);
      result = yield* analyzer.getInteraction(id);
      diagnostics = result.diagnostics;
    }
    return yield* parseAnalysisOutput(result.text ?? "", file.durationMs);
  }).pipe(
    Effect.ensuring(
      Effect.gen(function* () {
        yield* (yield* VideoAnalyzer).deleteFile(fileName).pipe(
          Effect.match({
            onFailure: (error) => console.error(`NOTE Gemini cleanup ${error._tag}`),
            onSuccess: () => console.log("PASS Gemini file cleanup"),
          }),
        );
      }),
    ),
    Effect.provide(videoAnalyzerLayer),
  );
  const result = await Effect.runPromise(Effect.result(main));
  if (Result.isFailure(result) && "diagnostics" in result.failure) diagnostics = result.failure.diagnostics;
  // Report only sanitized metadata. Never print provider messages or generated text.
  const metrics = `elapsedMs=${Math.round(performance.now() - startedAt)} outputTokens=${diagnostics?.outputTokens ?? "unavailable"} thoughtTokens=${diagnostics?.thoughtTokens ?? "unavailable"} status=${diagnostics?.status ?? "unavailable"} finishReason=${diagnostics?.finishReason ?? "NOT_REPORTED"} incompleteReason=${diagnostics?.incompleteReason ?? "NOT_REPORTED"} maxOutputTokens=${settings?.maxOutputTokens ?? "unavailable"} model=${settings?.model ?? "unavailable"} thinkingLevel=${settings?.thinkingLevel ?? "unavailable"}`;
  if (Result.isFailure(result)) {
    const error = result.failure;
    console.error(
      `FAIL smoke:gemini ${error._tag}${"status" in error ? ` status=${error.status}` : ""}${"paths" in error ? ` paths=${error.paths.join(",")}` : ""} ${metrics}`,
    );
    process.exitCode = 1;
  } else {
    const content = result.success;
    console.log(
      `PASS smoke:gemini scenes=${content.scenes.length} roles=${content.scenes.map((s) => s.role).join(",")} hook=${content.creative.hook.type} durationMs=${content.durationMs} validation=valid ${metrics}`,
    );
  }
}
