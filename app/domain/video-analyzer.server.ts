import { Clock, Effect, Layer } from "effect";
import { z } from "zod";
import { storableTextSchema } from "./storable";
import { analysisPromptFor, analysisResponseSchemaFor } from "./analysis-prompt";
import { briefPromptFor, briefResponseSchemaFor } from "./brief-prompt";
import {
  VideoAnalyzer,
  AnalyzerConfigurationError,
  AnalyzerTransientError,
  AnalyzerQuotaError,
  AnalyzerRequestError,
  AnalyzerBlockedError,
  AnalyzerTruncatedError,
  AnalyzerFileFailedError,
  AnalysisOutputError,
  GEMINI_REQUEST_TIMEOUT_MS,
  GEMINI_MAX_OUTPUT_TOKENS,
  briefOutputTokenCap,
  type AnalyzerRequestErrors,
  type Interaction,
  type InteractionDiagnostics,
} from "./video-analyzer";

const origin = "https://generativelanguage.googleapis.com";
const configuration = Effect.fn("VideoAnalyzer.configuration")(function* () {
  const key = process.env["GEMINI_API_KEY"]?.trim();
  if (!key) return yield* new AnalyzerConfigurationError({ variable: "GEMINI_API_KEY" });
  return { key, model: process.env["GEMINI_MODEL"]?.trim() || "gemini-3.8-flash" };
});
const errorDetailsSchema = z.object({ error: z.object({ details: z.array(z.unknown()) }) });
const invalidKeyReasonSchema = z.object({ reason: z.literal("API_KEY_INVALID") });
const request = Effect.fn("VideoAnalyzer.request")(function* (url: string, init: RequestInit = {}) {
  const { key } = yield* configuration();
  // Session URLs are persisted capabilities. Never send a key to another host or follow redirects.
  if (!url.startsWith(`${origin}/`)) return yield* new AnalysisOutputError({ paths: ["upload.url"] });
  const response = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(url, {
        ...init,
        redirect: "error",
        signal,
        headers: { ...init.headers, "x-goog-api-key": key },
      });
      return { status: response.status, ok: response.ok, headers: response.headers, text: await response.text() };
    },
    catch: () => new AnalyzerTransientError({ reason: "network" }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: GEMINI_REQUEST_TIMEOUT_MS,
      orElse: () => Effect.fail(new AnalyzerTransientError({ reason: "timeout" })),
    }),
  );
  if (!response.ok) {
    if (response.status === 400) {
      const body = yield* json(response.text).pipe(Effect.catchTag("AnalysisOutputError", () => Effect.succeed(null)));
      const details = errorDetailsSchema.safeParse(body);
      if (
        details.success &&
        details.data.error.details.some((detail) => invalidKeyReasonSchema.safeParse(detail).success)
      )
        return yield* new AnalyzerConfigurationError({ variable: "GEMINI_API_KEY", status: response.status });
    }
    if (
      response.status === 429 &&
      /per[_ -]?day|daily|quota[_ -]exhausted|quota has been exhausted/i.test(response.text)
    )
      return yield* new AnalyzerQuotaError();
    if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
      const retry = response.headers.get("retry-after");
      const now = yield* Clock.currentTimeMillis;
      const seconds =
        retry === null ? NaN : /^\d+(\.\d+)?$/.test(retry) ? Number(retry) : (Date.parse(retry) - now) / 1000;
      return yield* new AnalyzerTransientError({
        status: response.status,
        reason: "http",
        ...(Number.isFinite(seconds) ? { retryAfterSeconds: Math.max(0, seconds) } : {}),
      });
    }
    if (response.status >= 400 && response.status < 500)
      return yield* new AnalyzerRequestError({ status: response.status });
    return yield* new AnalysisOutputError({ status: response.status, paths: ["response.status"] });
  }
  return response;
});
const json = Effect.fn("VideoAnalyzer.json")(function* (text: string) {
  return yield* Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: () => new AnalysisOutputError({ paths: [] }),
  });
});
const fileSchema = z.object({
  name: z.string().regex(/^files\/[a-z0-9-]+$/),
  uri: z.string(),
  mimeType: z.string(),
  state: z.enum(["PROCESSING", "ACTIVE", "FAILED"]),
  videoMetadata: z.object({ videoDuration: z.string().regex(/^\d+(?:\.\d+)?s$/) }).optional(),
});
const interactionErrorSchema = z.object({
  code: z.union([z.string(), z.number()]).optional(),
  status: z.string().optional(),
  reason: z.string().optional(),
});
const interactionSchema = z.object({
  id: z.string().min(1),
  status: z.enum([
    "in_progress",
    "queued",
    "completed",
    "failed",
    "cancelled",
    "incomplete",
    "budget_exceeded",
    "requires_action",
  ]),
  errors: z.array(interactionErrorSchema).optional(),
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
        error: interactionErrorSchema.optional(),
        finishReason: z.string().optional(),
        finish_reason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  finishReason: z.string().optional(),
  finish_reason: z.string().optional(),
  usage: z
    .object({
      total_output_tokens: z.int().nonnegative().optional(),
      total_thought_tokens: z.int().nonnegative().optional(),
      total_input_tokens: z.int().nonnegative().optional(),
    })
    .optional(),
});
const blocked =
  /(?:^|[^a-z])(?:safety|prohibited_content|blocklist|spii|recitation|content_blocked|content_filter)(?:$|[^a-z])/i;
const parseInteraction = Effect.fn("VideoAnalyzer.parseInteraction")(function* (
  text: string,
): Effect.fn.Return<Interaction, AnalysisOutputError | AnalyzerBlockedError | AnalyzerTruncatedError> {
  const value = interactionSchema.safeParse(yield* json(text));
  if (!value.success) return yield* new AnalysisOutputError({ paths: value.error.issues.map((i) => i.path.join(".")) });
  const data = value.data;
  // A final content block must be supported by structured signals, never message text.
  const faults = JSON.stringify([
    data.errors?.map((error) => [error.code, error.status, error.reason]),
    data.steps?.map((s) => [s.error?.code, s.error?.status, s.error?.reason, s.finishReason, s.finish_reason]),
    data.finishReason,
    data.finish_reason,
  ]);
  const lastFinishedStep = data.steps?.findLast((s) => s.finishReason || s.finish_reason);
  const finish =
    data.finishReason ?? data.finish_reason ?? lastFinishedStep?.finishReason ?? lastFinishedStep?.finish_reason;
  const finishReason = z
    .enum(["STOP", "MAX_TOKENS", "SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"])
    .safeParse(finish);
  const maxTokens = /max[_ -](?:output[_ -])?tokens/i.test(faults);
  const diagnostics: InteractionDiagnostics = {
    status: data.status,
    finishReason: finishReason.success ? finishReason.data : finish ? "OTHER" : "NOT_REPORTED",
    incompleteReason: maxTokens
      ? "MAX_TOKENS"
      : /deadline[_ -]exceeded|timed?[_ -]?out|timeout/i.test(faults)
        ? "TIMEOUT"
        : data.status === "budget_exceeded"
          ? "BUDGET_EXCEEDED"
          : data.errors?.length || data.steps?.some((s) => s.error)
            ? "OTHER"
            : "NOT_REPORTED",
    outputTokens: data.usage?.total_output_tokens ?? null,
    thoughtTokens: data.usage?.total_thought_tokens ?? null,
    inputTokens: data.usage?.total_input_tokens ?? null,
  };
  if (data.promptFeedback?.blockReason || blocked.test(faults)) return yield* new AnalyzerBlockedError({ diagnostics });
  if (["incomplete", "budget_exceeded"].includes(data.status) || maxTokens)
    return yield* new AnalyzerTruncatedError({ diagnostics });
  switch (data.status) {
    case "in_progress":
    case "queued":
      return { id: data.id, status: data.status, text: null, diagnostics };
    case "completed": {
      const output =
        data.steps
          ?.filter((s) => s.type === "model_output")
          .flatMap((s) => s.content ?? [])
          .filter((c) => c.type === "text")
          .map((c) => c.text ?? "")
          .join("") ?? "";
      if (!output) return yield* new AnalysisOutputError({ paths: ["steps"], diagnostics });
      return { id: data.id, status: "completed", text: output, diagnostics };
    }
    case "failed":
    case "cancelled":
    case "requires_action":
      return yield* new AnalysisOutputError({ paths: ["status"], diagnostics });
    case "incomplete":
    case "budget_exceeded":
      return yield* new AnalyzerTruncatedError({ diagnostics });
    default:
      return yield* Effect.die(data.status satisfies never);
  }
});
const readFile = Effect.fn("VideoAnalyzer.readFile")(function* (name: string) {
  const response = yield* request(`${origin}/v1beta/${name}`);
  const file = fileSchema.safeParse(yield* json(response.text));
  if (!file.success) return yield* new AnalysisOutputError({ paths: file.error.issues.map((i) => i.path.join(".")) });
  if (file.data.state === "FAILED") return yield* new AnalyzerFileFailedError();
  return {
    name: file.data.name,
    uri: file.data.uri,
    mimeType: file.data.mimeType,
    state: file.data.state,
    durationMs: file.data.videoMetadata
      ? Math.round(Number.parseFloat(file.data.videoMetadata.videoDuration) * 1000)
      : null,
  };
});
export const videoAnalyzerLayer = Layer.succeed(
  VideoAnalyzer,
  VideoAnalyzer.of({
    briefSettings: Effect.fn("VideoAnalyzer.briefSettings")(function* (sceneCount) {
      const { model } = yield* configuration();
      return {
        api: "interactions" as const,
        model,
        thinkingLevel: "low" as const,
        maxOutputTokens: briefOutputTokenCap(sceneCount),
        timestampUnit: "milliseconds" as const,
        background: true as const,
        store: true as const,
      };
    }),
    startBriefInteraction: Effect.fn("VideoAnalyzer.startBriefInteraction")(
      function* (analysis, product, settings, options) {
        const response = yield* request(`${origin}/v1beta/interactions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: settings.model,
            background: true,
            store: true,
            input: [{ type: "text", text: briefPromptFor(analysis, product, options) }],
            generation_config: { thinking_level: settings.thinkingLevel, max_output_tokens: settings.maxOutputTokens },
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: briefResponseSchemaFor(analysis.durationMs, product, options),
            },
          }),
        }).pipe(
          Effect.catchTag("AnalyzerRequestError", (error) =>
            Effect.fail(
              error.status === 404
                ? new AnalyzerConfigurationError({ variable: "GEMINI_MODEL", status: error.status })
                : error,
            ),
          ),
        );
        // Persist the paid call's handle before checking anything about its output.
        const result = z.object({ id: storableTextSchema.min(1) }).safeParse(yield* json(response.text));
        if (!result.success) return yield* new AnalysisOutputError({ paths: ["id"] });
        return result.data.id;
      },
    ),
    settings: Effect.fn("VideoAnalyzer.settings")(function* (durationMs) {
      const { model } = yield* configuration();
      return {
        api: "interactions" as const,
        model,
        fps: durationMs !== null && durationMs > 120_000 ? 1 : 4,
        mediaResolution: "default" as const,
        thinkingLevel: "low" as const,
        maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
        timestampUnit: "milliseconds" as const,
        processing: "static" as const,
        background: true as const,
        store: true as const,
      };
    }),
    startUpload: Effect.fn("VideoAnalyzer.startUpload")(function* (input) {
      const response = yield* request(`${origin}/upload/v1beta/files`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Upload-Protocol": "resumable",
          "X-Goog-Upload-Command": "start",
          "X-Goog-Upload-Header-Content-Length": String(input.sizeBytes),
          "X-Goog-Upload-Header-Content-Type": input.contentType,
        },
        body: JSON.stringify({ file: { name: input.fileName, display_name: input.displayName } }),
      });
      const url = response.headers.get("x-goog-upload-url");
      if (!url?.startsWith(`${origin}/`))
        return yield* new AnalysisOutputError({ status: response.status, paths: ["upload.url"] });
      return { url, offset: 0 };
    }),
    queryUpload: Effect.fn("VideoAnalyzer.queryUpload")(function* (session) {
      const response = yield* request(session.url, {
        method: "POST",
        headers: { "X-Goog-Upload-Command": "query" },
      }).pipe(
        Effect.catchTag("AnalyzerRequestError", (error) =>
          error.status === 404 || error.status === 410 ? Effect.succeed(null) : Effect.fail(error),
        ),
      );
      if (response === null) return null;
      const offset = response.headers.get("x-goog-upload-size-received");
      const status = response.headers.get("x-goog-upload-status");
      if (!status) return yield* new AnalysisOutputError({ status: response.status, paths: ["upload.status"] });
      if (status !== "active" && status !== "final") return null;
      if (offset === null || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)))
        return yield* new AnalysisOutputError({ status: response.status, paths: ["upload.offset"] });
      return { offset: Number(offset), finalized: status === "final" };
    }),
    uploadChunk: Effect.fn("VideoAnalyzer.uploadChunk")(function* (session, bytes, final) {
      yield* request(session.url, {
        method: "POST",
        headers: {
          "X-Goog-Upload-Offset": String(session.offset),
          "X-Goog-Upload-Command": final ? "upload, finalize" : "upload",
        },
        body: bytes,
      }).pipe(
        Effect.catchTag("AnalyzerRequestError", (error) =>
          Effect.fail(
            error.status === 404 || error.status === 410
              ? new AnalyzerTransientError({ status: error.status, reason: "http" })
              : error,
          ),
        ),
      );
    }),
    getFile: Effect.fn("VideoAnalyzer.getFile")(function* (name) {
      return yield* readFile(name).pipe(
        Effect.catchTag("AnalyzerRequestError", (error) =>
          Effect.fail(
            error.status === 404 ? new AnalysisOutputError({ status: error.status, paths: ["file"] }) : error,
          ),
        ),
      );
    }),
    findFile: Effect.fn("VideoAnalyzer.findFile")(function* (name) {
      return yield* readFile(name).pipe(
        Effect.catchTag("AnalyzerRequestError", (error) =>
          error.status === 403 || error.status === 404 ? Effect.succeed(null) : Effect.fail(error),
        ),
      );
    }),
    startInteraction: Effect.fn("VideoAnalyzer.startInteraction")(function* (file, settings): Effect.fn.Return<
      string,
      AnalyzerRequestErrors | AnalysisOutputError
    > {
      const response = yield* request(`${origin}/v1beta/interactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: settings.model,
          background: true,
          store: true,
          input: [
            {
              type: "video",
              uri: file.uri,
              mime_type: file.mimeType === "video/quicktime" ? "video/mov" : file.mimeType,
              processing: { type: "static", fps: settings.fps },
            },
            { type: "text", text: analysisPromptFor(file.durationMs) },
          ],
          generation_config: { thinking_level: settings.thinkingLevel, max_output_tokens: settings.maxOutputTokens },
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: analysisResponseSchemaFor(file.durationMs),
          },
        }),
      }).pipe(
        Effect.catchTag("AnalyzerRequestError", (error) =>
          Effect.fail(
            error.status === 404
              ? new AnalyzerConfigurationError({ variable: "GEMINI_MODEL", status: error.status })
              : error,
          ),
        ),
      );
      // Parse only the ID here: the caller persists it before inspecting status/output.
      const result = z.object({ id: z.string().min(1) }).safeParse(yield* json(response.text));
      if (!result.success) return yield* new AnalysisOutputError({ paths: ["id"] });
      return result.data.id;
    }),
    getInteraction: Effect.fn("VideoAnalyzer.getInteraction")(function* (id) {
      const response = yield* request(`${origin}/v1beta/interactions/${encodeURIComponent(id)}`).pipe(
        Effect.catchTag("AnalyzerRequestError", (error) =>
          Effect.fail(
            error.status === 404 ? new AnalysisOutputError({ status: error.status, paths: ["interaction"] }) : error,
          ),
        ),
      );
      return yield* parseInteraction(response.text);
    }),
    deleteFile: Effect.fn("VideoAnalyzer.deleteFile")(function* (name) {
      yield* request(`${origin}/v1beta/${name}`, { method: "DELETE" }).pipe(
        Effect.catchTag("AnalyzerRequestError", (e) =>
          e.status === 403 || e.status === 404 ? Effect.void : Effect.fail(e),
        ),
      );
    }),
  }),
);
