import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it, vi } from "vitest";
import { VideoAnalyzer, GEMINI_REQUEST_TIMEOUT_MS } from "../app/domain/video-analyzer";
import { videoAnalyzerLayer } from "../app/domain/video-analyzer.server";
const fetchMock = vi.fn<typeof fetch>();
const run = <A, E>(f: (service: VideoAnalyzer["Service"]) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    return yield* f(yield* VideoAnalyzer);
  }).pipe(Effect.provide(videoAnalyzerLayer));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
function configured() {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
}
it.each([null, "https://other.invalid/upload"])(
  "classifies an unusable upload URL (%s) as a protocol failure",
  async (url) => {
    configured();
    fetchMock.mockResolvedValue(new Response(null, { headers: url === null ? {} : { "x-goog-upload-url": url } }));
    const error = await Effect.runPromise(
      run((s) =>
        s.startUpload({
          sizeBytes: 123,
          contentType: "video/mp4",
          displayName: "test",
          fileName: "files/test",
        }),
      ).pipe(Effect.flip),
    );
    expect(error).toMatchObject({ _tag: "AnalysisOutputError", status: 200, paths: ["upload.url"] });
  },
);
it("rejects an off-origin saved session as a protocol failure without sending a key", async () => {
  configured();
  const error = await Effect.runPromise(
    run((s) => s.uploadChunk({ url: "https://other.invalid/upload", offset: 0 }, new Uint8Array(1), true)).pipe(
      Effect.flip,
    ),
  );
  expect(error).toMatchObject({ _tag: "AnalysisOutputError", paths: ["upload.url"] });
  expect(fetchMock).not.toHaveBeenCalled();
});
it.each([403, 404])("treats DELETE HTTP %s for a missing file as already deleted", async (status) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { status }));
  await expect(Effect.runPromise(run((s) => s.deleteFile("files/missing")))).resolves.toBeUndefined();
  expect(fetchMock).toHaveBeenCalledWith(
    "https://generativelanguage.googleapis.com/v1beta/files/missing",
    expect.objectContaining({ method: "DELETE" }),
  );
});
it("starts a scoped resumable upload, queries its confirmed offset, and finalizes at that offset", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  const url = "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=test";
  fetchMock
    .mockResolvedValueOnce(new Response(null, { headers: { "x-goog-upload-url": url } }))
    .mockResolvedValueOnce(
      new Response(null, { headers: { "x-goog-upload-size-received": "8388608", "x-goog-upload-status": "active" } }),
    )
    .mockResolvedValueOnce(Response.json({ file: { name: "files/test" } }));
  await Effect.runPromise(
    run((s) =>
      Effect.gen(function* () {
        const session = yield* s.startUpload({
          sizeBytes: 8388611,
          contentType: "video/mp4",
          displayName: "video",
          fileName: "files/test",
        });
        const position = yield* s.queryUpload(session);
        expect(position).toEqual({ offset: 8388608, finalized: false });
        if (position === null) throw new Error("Expected a resumable session");
        yield* s.uploadChunk({ ...session, offset: position.offset }, new Uint8Array([1, 2, 3]), true);
      }),
    ),
  );
  const last = fetchMock.mock.calls[2]?.[1];
  expect(new Headers(last?.headers).get("x-goog-upload-offset")).toBe("8388608");
  expect(new Headers(last?.headers).get("x-goog-upload-command")).toBe("upload, finalize");
  expect(last?.body).toEqual(new Uint8Array([1, 2, 3]));
});
it.each([
  {
    status: 429,
    error: { status: "RESOURCE_EXHAUSTED", message: "Rate limit" },
    tag: "AnalyzerTransientError",
    retryAfterSeconds: 7,
  },
  {
    status: 429,
    error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded: requests_per_day" },
    tag: "AnalyzerQuotaError",
  },
  ...[408, 500, 502, 503, 504].map((status) => ({ status, error: {}, tag: "AnalyzerTransientError" })),
  ...[400, 401, 403, 413, 422].map((status) => ({ status, error: {}, tag: "AnalyzerRequestError" })),
  { status: 501, error: {}, tag: "AnalysisOutputError" },
])("classifies HTTP $status as $tag without exposing the response body", async ({ status, error, tag, ...options }) => {
  configured();
  fetchMock.mockResolvedValue(Response.json({ error }, { status, headers: { "retry-after": "7" } }));
  const result = await Effect.runPromise(run((s) => s.getFile("files/test")).pipe(Effect.flip));
  expect(result).toMatchObject({
    _tag: tag,
    ...("retryAfterSeconds" in options ? { retryAfterSeconds: options.retryAfterSeconds } : {}),
  });
  expect(JSON.stringify(result)).not.toContain("Quota exceeded");
});
it("classifies a status-zero response as a protocol failure", async () => {
  configured();
  fetchMock.mockResolvedValue(Response.error());
  expect(await Effect.runPromise(run((s) => s.getInteraction("one")).pipe(Effect.flip))).toMatchObject({
    _tag: "AnalysisOutputError",
    status: 0,
    paths: ["response.status"],
  });
});
it.each(["file", "lookup", "upload"] as const)(
  "classifies an invalid-key 400 on %s as configuration without retaining the body",
  async (kind) => {
    configured();
    fetchMock.mockResolvedValue(
      Response.json(
        {
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "private provider details",
            details: [
              { "@type": "type.googleapis.com/google.rpc.LocalizedMessage", message: "private provider details" },
              { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" },
            ],
          },
        },
        { status: 400 },
      ),
    );
    const error = await Effect.runPromise(
      run((s) =>
        Effect.gen(function* () {
          if (kind === "file") yield* s.getFile("files/test");
          else if (kind === "lookup") yield* s.findFile("files/test");
          else
            yield* s.startUpload({
              sizeBytes: 123,
              contentType: "video/mp4",
              displayName: "test",
              fileName: "files/test",
            });
        }),
      ).pipe(Effect.flip),
    );
    expect(error).toMatchObject({ _tag: "AnalyzerConfigurationError", variable: "GEMINI_API_KEY", status: 400 });
    expect(JSON.stringify(error)).not.toMatch(/private provider details|INVALID_ARGUMENT|API_KEY_INVALID|test-key/);
  },
);
it.each([
  { error: { message: "API_KEY_INVALID", details: [{ reason: "OTHER_REASON" }] } },
  { error: { details: "API_KEY_INVALID" } },
  "invalid JSON",
])("does not infer an invalid key from unstructured error text", async (body) => {
  configured();
  fetchMock.mockResolvedValue(
    typeof body === "string" ? new Response(body, { status: 400 }) : Response.json(body, { status: 400 }),
  );
  expect(await Effect.runPromise(run((s) => s.getFile("files/test")).pipe(Effect.flip))).toMatchObject({
    _tag: "AnalyzerRequestError",
    status: 400,
  });
});
it("classifies an unknown model's interaction-start 404 as configuration", async () => {
  configured();
  vi.stubEnv("GEMINI_MODEL", "retired-model");
  fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
  const error = await Effect.runPromise(
    run((s) =>
      Effect.gen(function* () {
        const settings = yield* s.settings(12000);
        return yield* s.startInteraction(
          { name: "files/test", uri: "file-uri", mimeType: "video/mp4", state: "ACTIVE", durationMs: 12000 },
          settings,
        );
      }),
    ).pipe(Effect.flip),
  );
  expect(error).toMatchObject({ _tag: "AnalyzerConfigurationError", variable: "GEMINI_MODEL", status: 404 });
});
it.each(["file", "interaction"] as const)("treats a missing created %s as a consistency failure", async (kind) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
  const error = await Effect.runPromise(
    run((s) =>
      Effect.gen(function* () {
        if (kind === "file") yield* s.getFile("files/test");
        else yield* s.getInteraction("one");
      }),
    ).pipe(Effect.flip),
  );
  expect(error).toMatchObject({ _tag: "AnalysisOutputError", status: 404, paths: [kind] });
});
it.each([403, 404])("returns no file for recovery lookup HTTP %s", async (status) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { status }));
  expect(await Effect.runPromise(run((s) => s.findFile("files/missing")))).toBeNull();
});
it.each([
  { headers: { "x-goog-upload-status": "active" }, path: "upload.offset" },
  { headers: { "x-goog-upload-status": "active", "x-goog-upload-size-received": "invalid" }, path: "upload.offset" },
  { headers: { "x-goog-upload-size-received": "0" }, path: "upload.status" },
])("classifies malformed session headers as a protocol failure at $path", async ({ headers, path }) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { headers }));
  expect(
    await Effect.runPromise(
      run((s) => s.queryUpload({ url: "https://generativelanguage.googleapis.com/session", offset: 0 })).pipe(
        Effect.flip,
      ),
    ),
  ).toMatchObject({
    _tag: "AnalysisOutputError",
    status: 200,
    paths: [path],
  });
});
it.each(["cancelled", "expired", "unknown"])("reports an unusable %s session as unavailable", async (status) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { headers: { "x-goog-upload-status": status } }));
  expect(
    await Effect.runPromise(
      run((s) => s.queryUpload({ url: "https://generativelanguage.googleapis.com/session", offset: 0 })),
    ),
  ).toBeNull();
});
it.each([404, 410])("reports an expired HTTP %s upload session as unavailable", async (status) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { status }));
  expect(
    await Effect.runPromise(
      run((s) => s.queryUpload({ url: "https://generativelanguage.googleapis.com/session", offset: 0 })),
    ),
  ).toBeNull();
});
it.each([404, 410])("treats HTTP %s during a chunk upload as transient session expiry", async (status) => {
  configured();
  fetchMock.mockResolvedValue(new Response(null, { status }));
  const error = await Effect.runPromise(
    run((s) =>
      s.uploadChunk(
        { url: "https://generativelanguage.googleapis.com/session", offset: 100 },
        new Uint8Array(23),
        true,
      ),
    ).pipe(Effect.flip),
  );
  expect(error).toMatchObject({ _tag: "AnalyzerTransientError", status, reason: "http" });
});
it.each([undefined, "", "   "])("fails closed with a missing or blank key (%s)", async (key) => {
  configured();
  vi.stubEnv("GEMINI_API_KEY", key);
  expect(await Effect.runPromise(run((s) => s.settings(null)).pipe(Effect.flip))).toMatchObject({
    _tag: "AnalyzerConfigurationError",
    variable: "GEMINI_API_KEY",
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
it("reports file processing states and duration metadata", async () => {
  configured();
  for (const state of ["PROCESSING", "ACTIVE", "FAILED"])
    fetchMock.mockResolvedValueOnce(
      Response.json({
        name: "files/test",
        uri: "file-uri",
        mimeType: "video/webm",
        state,
        videoMetadata: { videoDuration: "12.345s" },
      }),
    );
  expect(await Effect.runPromise(run((s) => s.getFile("files/test")))).toMatchObject({
    state: "PROCESSING",
    durationMs: 12345,
  });
  expect(await Effect.runPromise(run((s) => s.getFile("files/test")))).toMatchObject({
    state: "ACTIVE",
    durationMs: 12345,
  });
  expect(await Effect.runPromise(run((s) => s.getFile("files/test")).pipe(Effect.flip))).toMatchObject({
    _tag: "AnalyzerFileFailedError",
  });
});
it("starts background structured video generation and reads only model output when it completes", async () => {
  configured();
  fetchMock
    .mockResolvedValueOnce(Response.json({ id: "one", status: "in_progress" }))
    .mockResolvedValueOnce(Response.json({ id: "one", status: "queued" }))
    .mockResolvedValueOnce(
      Response.json({
        id: "one",
        status: "completed",
        finish_reason: "STOP",
        usage: { total_output_tokens: 1080, total_thought_tokens: 0, total_input_tokens: 3000 },
        steps: [
          { type: "user_input", content: [{ type: "text", text: "private prompt" }] },
          { type: "thought", content: [{ type: "text", text: "private thought" }] },
          { type: "model_output", content: [{ type: "text", text: '{"ok":true}' }] },
        ],
      }),
    );
  await Effect.runPromise(
    run((s) =>
      Effect.gen(function* () {
        const settings = yield* s.settings(121000);
        const id = yield* s.startInteraction(
          { name: "files/test", uri: "file-uri", mimeType: "video/quicktime", state: "ACTIVE", durationMs: 121000 },
          settings,
        );
        expect(yield* s.getInteraction(id)).toMatchObject({ id: "one", status: "queued", text: null });
        expect(yield* s.getInteraction(id)).toMatchObject({
          id: "one",
          status: "completed",
          text: '{"ok":true}',
          diagnostics: {
            status: "completed",
            finishReason: "STOP",
            incompleteReason: "NOT_REPORTED",
            outputTokens: 1080,
            thoughtTokens: 0,
            inputTokens: 3000,
          },
        });
      }),
    ),
  );
  const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
  expect(body).toMatchObject({
    model: "gemini-3.8-flash",
    background: true,
    store: true,
    input: [
      { type: "video", uri: "file-uri", mime_type: "video/mov", processing: { type: "static", fps: 1 } },
      { type: "text" },
    ],
    generation_config: { thinking_level: "low", max_output_tokens: 24576 },
    response_format: { type: "text", mime_type: "application/json" },
  });
  expect(body.generation_config).not.toHaveProperty("temperature");
  expect(body.response_format.schema.properties.durationMs).toMatchObject({
    type: "integer",
    minimum: 0,
    maximum: 121000,
  });
  expect(body.input[1].text.includes("Media duration: 121000 milliseconds.")).toBe(true);
  expect(body.input[1].text.includes("Every timing field is an integer number of milliseconds.")).toBe(true);
});
it.each([
  { result: { status: "incomplete" }, tag: "AnalyzerTruncatedError" },
  { result: { status: "completed", finishReason: "MAX_TOKENS" }, tag: "AnalyzerTruncatedError" },
  { result: { status: "failed", promptFeedback: { blockReason: "SAFETY" } }, tag: "AnalyzerBlockedError" },
  ...["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].map((reason) => ({
    result: { status: "failed", errors: [{ code: `https://errors/${reason}` }] },
    tag: "AnalyzerBlockedError",
  })),
  ...["code", "status", "reason"].flatMap((field) => [
    { result: { status: "failed", errors: [{ [field]: "CONTENT_FILTER" }] }, tag: "AnalyzerBlockedError" },
    {
      result: { status: "failed", steps: [{ type: "model_output", error: { [field]: "CONTENT_BLOCKED" } }] },
      tag: "AnalyzerBlockedError",
    },
  ]),
  ...["finishReason", "finish_reason"].flatMap((field) => [
    { result: { status: "failed", [field]: "SAFETY" }, tag: "AnalyzerBlockedError" },
    {
      result: { status: "failed", steps: [{ type: "model_output", [field]: "SAFETY" }] },
      tag: "AnalyzerBlockedError",
    },
  ]),
])("classifies interaction failures as $tag", async ({ result, tag }) => {
  configured();
  fetchMock.mockResolvedValue(Response.json({ id: "one", ...result }));
  expect(await Effect.runPromise(run((s) => s.getInteraction("one")).pipe(Effect.flip))).toMatchObject({ _tag: tag });
});
it.each(["incomplete", "failed", "cancelled", "requires_action"])(
  "retains safe diagnostics for terminal %s results",
  async (status) => {
    configured();
    fetchMock.mockResolvedValue(
      Response.json({
        id: "one",
        status,
        usage: { total_output_tokens: 8192, total_thought_tokens: 91, total_input_tokens: 200 },
        errors: [{ code: "https://errors/MAX_TOKENS", message: "private video and prompt" }],
      }),
    );
    const result = await Effect.runPromise(run((s) => s.getInteraction("one")).pipe(Effect.flip));
    expect(result).toMatchObject({
      _tag: "AnalyzerTruncatedError",
      diagnostics: {
        status,
        incompleteReason: "MAX_TOKENS",
        finishReason: "NOT_REPORTED",
        outputTokens: 8192,
        thoughtTokens: 91,
        inputTokens: 200,
      },
    });
    expect(JSON.stringify(result)).not.toContain("private video");
    expect(JSON.stringify(result)).not.toContain("https://errors");
  },
);
it.each(["interaction", "step"] as const)(
  "keeps an unrelated %s failure retryable despite block words in its message",
  async (source) => {
    configured();
    const error = {
      code: "INTERNAL",
      status: "INTERNAL",
      reason: "EXECUTION_FAILED",
      message: "private content: safety and content_filter services were unavailable",
    };
    fetchMock.mockResolvedValue(
      Response.json({
        id: "one",
        status: "failed",
        ...(source === "interaction" ? { errors: [error] } : { steps: [{ type: "model_output", error }] }),
        usage: { total_output_tokens: 42 },
      }),
    );
    const result = await Effect.runPromise(run((s) => s.getInteraction("one")).pipe(Effect.flip));
    expect(result).toMatchObject({
      _tag: "AnalysisOutputError",
      paths: ["status"],
      diagnostics: { status: "failed", outputTokens: 42, incompleteReason: "OTHER", finishReason: "NOT_REPORTED" },
    });
    expect(JSON.stringify(result)).not.toContain("private content");
  },
);
it("maps a network failure to a transient error without retaining sensitive causes", async () => {
  configured();
  fetchMock.mockRejectedValue(new Error("private-url-with-key"));
  const result = await Effect.runPromise(run((s) => s.getFile("files/test")).pipe(Effect.flip));
  expect(result).toMatchObject({ _tag: "AnalyzerTransientError", reason: "network" });
  expect(JSON.stringify(result)).not.toContain("private-url");
});
it.each(["opening", "response body"])("times out a stalled request while %s", async (phase) => {
  configured();
  fetchMock.mockImplementation(() =>
    phase === "opening" ? new Promise(() => {}) : Promise.resolve(new Response(new ReadableStream())),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* run((s) => s.getFile("files/test")).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(GEMINI_REQUEST_TIMEOUT_MS - 1);
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "AnalyzerTransientError", reason: "timeout" });
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
