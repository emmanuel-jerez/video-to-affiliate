import { Context, Data, type Effect } from "effect";
import type { AnalysisContent, ProductProfile } from "./contracts";

export class AnalyzerConfigurationError extends Data.TaggedError("AnalyzerConfigurationError")<{
  variable: "GEMINI_API_KEY" | "GEMINI_MODEL";
  status?: number;
}> {}
export class AnalyzerTransientError extends Data.TaggedError("AnalyzerTransientError")<{
  status?: number;
  retryAfterSeconds?: number;
  reason: "http" | "network" | "timeout" | "deadline";
}> {}
export class AnalyzerQuotaError extends Data.TaggedError("AnalyzerQuotaError")<{}> {}
export class AnalyzerRequestError extends Data.TaggedError("AnalyzerRequestError")<{ status: number }> {}
export class AnalyzerBlockedError extends Data.TaggedError("AnalyzerBlockedError")<{
  diagnostics?: InteractionDiagnostics;
}> {}
export class AnalyzerTruncatedError extends Data.TaggedError("AnalyzerTruncatedError")<{
  diagnostics?: InteractionDiagnostics;
}> {}
export class AnalyzerFileFailedError extends Data.TaggedError("AnalyzerFileFailedError")<{}> {}
export class AnalysisOutputError extends Data.TaggedError("AnalysisOutputError")<{
  paths: string[];
  status?: number;
  diagnostics?: InteractionDiagnostics;
}> {}
export class AnalysisTooLong extends Data.TaggedError("AnalysisTooLong")<{}> {}
export type AnalyzerRequestErrors =
  | AnalyzerConfigurationError
  | AnalyzerTransientError
  | AnalyzerQuotaError
  | AnalyzerRequestError
  | AnalysisOutputError;
export type AnalyzerResultErrors =
  | AnalyzerRequestErrors
  | AnalyzerBlockedError
  | AnalyzerTruncatedError
  | AnalysisOutputError;
export type AnalyzerFile = {
  name: string;
  uri: string;
  mimeType: string;
  state: "PROCESSING" | "ACTIVE";
  durationMs: number | null;
};
export type UploadSession = { url: string; offset: number };
export type UploadPosition = { offset: number; finalized: boolean };
export type InteractionStatus =
  | "in_progress"
  | "queued"
  | "completed"
  | "failed"
  | "cancelled"
  | "incomplete"
  | "budget_exceeded"
  | "requires_action";
// Only allowlisted metadata crosses this boundary; provider messages may contain source content.
export type InteractionDiagnostics = {
  status: InteractionStatus;
  finishReason:
    | "STOP"
    | "MAX_TOKENS"
    | "SAFETY"
    | "PROHIBITED_CONTENT"
    | "BLOCKLIST"
    | "SPII"
    | "RECITATION"
    | "OTHER"
    | "NOT_REPORTED";
  incompleteReason: "MAX_TOKENS" | "TIMEOUT" | "BUDGET_EXCEEDED" | "OTHER" | "NOT_REPORTED";
  outputTokens: number | null;
  thoughtTokens: number | null;
  inputTokens: number | null;
};
export type Interaction = {
  id: string;
  status: "in_progress" | "queued" | "completed";
  text: string | null;
  diagnostics?: InteractionDiagnostics;
};
export type AnalysisSettings = {
  api: "interactions";
  model: string;
  fps: number;
  mediaResolution: "default";
  thinkingLevel: "low";
  maxOutputTokens: number;
  timestampUnit: "milliseconds";
  processing: "static";
  background: true;
  store: true;
};
export type BriefGenerationSettings = Pick<
  AnalysisSettings,
  "api" | "model" | "thinkingLevel" | "maxOutputTokens" | "timestampUnit" | "background" | "store"
>;
export const BRIEF_POLL_BUDGET_MS = 600_000;
// Sample calibration: six beats used 2,257 output tokens in 33 seconds (~376/beat).
// Budget 600/scene plus 1,024 for the overview/setup, rounded to 1,024 tokens.
// The 24,576 ceiling also bounds a degenerate response within the polling budget.
export function briefOutputTokenCap(sceneCount: number): number {
  return Math.min(24_576, Math.max(4096, Math.ceil((1024 + 600 * sceneCount) / 1024) * 1024));
}
export const MAX_ANALYSIS_DURATION_MS = 180_000;
export const ANALYSIS_POLL_BUDGET_MS = 600_000;
export const GEMINI_CHUNK_BYTES = 8 * 1024 * 1024;
export const GEMINI_REQUEST_TIMEOUT_MS = 30_000;
// The 13-scene, three-minute calibration used 6,161 output tokens (~470 per scene).
// A fast-cut three-minute ad with ~40 scenes and a full transcript needs roughly 19k tokens.
// At the observed ~85 output tokens/s, this cap ends degeneration in about five minutes,
// within the ten-minute polling budget.
export const GEMINI_MAX_OUTPUT_TOKENS = 24_576;
export class VideoAnalyzer extends Context.Service<
  VideoAnalyzer,
  {
    briefSettings(sceneCount: number): Effect.Effect<BriefGenerationSettings, AnalyzerConfigurationError>;
    startBriefInteraction(
      analysis: AnalysisContent,
      product: ProductProfile,
      settings: BriefGenerationSettings,
      options?: import("./contracts").AdaptationOptions,
    ): Effect.Effect<string, AnalyzerRequestErrors>;
    settings(durationMs: number | null): Effect.Effect<AnalysisSettings, AnalyzerConfigurationError>;
    startUpload(input: {
      sizeBytes: number;
      contentType: string;
      displayName: string;
      fileName: string;
    }): Effect.Effect<UploadSession, AnalyzerRequestErrors>;
    queryUpload(session: UploadSession): Effect.Effect<UploadPosition | null, AnalyzerRequestErrors>;
    uploadChunk(
      session: UploadSession,
      bytes: Uint8Array<ArrayBuffer>,
      final: boolean,
    ): Effect.Effect<void, AnalyzerRequestErrors>;
    getFile(
      name: string,
    ): Effect.Effect<AnalyzerFile, AnalyzerRequestErrors | AnalyzerFileFailedError | AnalysisOutputError>;
    findFile(name: string): Effect.Effect<AnalyzerFile | null, AnalyzerRequestErrors | AnalyzerFileFailedError>;
    startInteraction(
      file: AnalyzerFile,
      settings: AnalysisSettings,
    ): Effect.Effect<string, AnalyzerRequestErrors | AnalysisOutputError>;
    getInteraction(id: string): Effect.Effect<Interaction, AnalyzerResultErrors>;
    deleteFile(name: string): Effect.Effect<void, AnalyzerRequestErrors>;
  }
>()("app/domain/VideoAnalyzer") {}
