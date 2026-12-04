import { Effect } from "effect";
import { vi } from "vitest";
import { VideoAnalyzer, type AnalysisSettings } from "../app/domain/video-analyzer";
import { modelAnalysis } from "./video-analysis-fixture";

export function fakeVideoAnalyzer() {
  const settings: AnalysisSettings = {
    api: "interactions",
    model: "gemini-test",
    fps: 4,
    mediaResolution: "default",
    thinkingLevel: "low",
    maxOutputTokens: 24576,
    timestampUnit: "milliseconds",
    processing: "static",
    background: true,
    store: true,
  };
  return VideoAnalyzer.of({
    briefSettings: vi.fn(() => Effect.succeed(settings)),
    startBriefInteraction: vi.fn(() => Effect.succeed("brief-interaction-1")),
    settings: vi.fn(() => Effect.succeed(settings)),
    startUpload: vi.fn(() => Effect.succeed({ url: "https://generativelanguage.googleapis.com/session", offset: 0 })),
    queryUpload: vi.fn(() => Effect.succeed({ offset: 0, finalized: false })),
    uploadChunk: vi.fn(() => Effect.void),
    findFile: vi.fn(() => Effect.succeed(null)),
    getFile: vi.fn((name) =>
      Effect.succeed({
        name,
        uri: `https://generativelanguage.googleapis.com/v1beta/${name}`,
        mimeType: "video/webm",
        state: "ACTIVE" as const,
        durationMs: 12000,
      }),
    ),
    startInteraction: vi.fn(() => Effect.succeed("interaction-1")),
    getInteraction: vi.fn(() =>
      Effect.succeed({ id: "interaction-1", status: "completed" as const, text: JSON.stringify(modelAnalysis) }),
    ),
    deleteFile: vi.fn(() => Effect.void),
  });
}
