import { Effect, Layer, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  now: 0,
  layer: undefined as
    | import("effect").Layer.Layer<
        import("../app/http/route.server").DomainServices | import("../app/domain/video-analyzer").VideoAnalyzer,
        import("../app/db/database").DatabaseConfigurationError | import("../app/db/database").DatabaseError
      >
    | undefined,
}));
vi.mock("../app/domain/layers.server", () => ({
  get domainLayer() {
    return state.layer;
  },
}));
vi.mock("workflow", async (original) => ({
  ...(await original<typeof import("workflow")>()),
  getWorkflowMetadata: () => ({ workflowRunId: "run_analysis" }),
  sleep: vi.fn(async (milliseconds: number) => {
    state.now += milliseconds;
  }),
}));
import { FatalError, RetryableError } from "workflow";
import { analyzeReference } from "../workflows/analyze-reference";
import { inspectReference } from "../workflows/analyze-reference-logic";
import { runAnalysisStep, failAnalysisStep } from "../workflows/analyze-reference-step-logic";
import { InvalidContent, NotFound, RequesterNotMember, StaleJobRun, VersionConflict } from "../app/domain/errors";
import { DatabaseConfigurationError, DatabaseError } from "../app/db/database";
import { MediaStoreError } from "../app/domain/media-store";
import { analysisTestContext } from "./analysis-test-layer";
import {
  VideoAnalyzer,
  AnalyzerConfigurationError,
  AnalyzerBlockedError,
  AnalyzerQuotaError,
  AnalyzerTruncatedError,
  AnalyzerTransientError,
  AnalyzerRequestError,
  AnalyzerFileFailedError,
  AnalysisOutputError,
  GEMINI_CHUNK_BYTES,
} from "../app/domain/video-analyzer";
import {
  uploadReference,
  generateReference,
  checkReferenceFile,
  checkReferenceInteraction,
  parseReferenceAnalysis,
} from "../workflows/analyze-reference-gemini";
import { modelAnalysis } from "./video-analysis-fixture";

let test: Awaited<ReturnType<typeof analysisTestContext>>;
beforeEach(async () => {
  state.now = 0;
  vi.spyOn(Date, "now").mockImplementation(() => state.now);
  test = await analysisTestContext();
  state.layer = test.layer;
  await test.upload();
});
it.each([
  {
    error: new AnalyzerConfigurationError({ variable: "GEMINI_API_KEY" }),
    code: "ANALYZER_UNCONFIGURED",
    retryable: true,
  },
  ...(
    [
      { variable: "GEMINI_API_KEY", status: 400 },
      { variable: "GEMINI_MODEL", status: 404 },
    ] as const
  ).map((configuration) => ({
    error: new AnalyzerConfigurationError(configuration),
    code: "ANALYZER_UNCONFIGURED",
    retryable: true,
  })),
  { error: new AnalyzerQuotaError(), code: "ANALYZER_QUOTA", retryable: true },
  { error: new AnalyzerBlockedError({}), code: "ANALYSIS_BLOCKED", retryable: false },
  { error: new AnalyzerTruncatedError({}), code: "ANALYSIS_FAILED", retryable: true },
  { error: new AnalysisOutputError({ paths: ["status"] }), code: "ANALYSIS_FAILED", retryable: true },
  {
    error: new AnalysisOutputError({ status: 501, paths: ["response.status"] }),
    code: "ANALYSIS_FAILED",
    retryable: true,
  },
  ...[401, 403].map((status) => ({
    error: new AnalyzerRequestError({ status }),
    code: "ANALYZER_UNCONFIGURED",
    retryable: true,
  })),
  ...[400, 413, 418, 422].map((status) => ({
    error: new AnalyzerRequestError({ status }),
    code: "ANALYZER_REQUEST_FAILED",
    retryable: true,
  })),
])("persists a safe $code job failure and cleans up the uploaded file", async ({ error, code, retryable }) => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(test.analyzer.getInteraction).mockReturnValue(Effect.fail(error));
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job().error).toMatchObject({ code, retryable });
  expect(test.job().resultAnalysisVersionId).toBeNull();
  expect(test.analyzer.deleteFile).toHaveBeenCalledTimes(1);
  if (code === "ANALYZER_UNCONFIGURED")
    expect(test.job().error?.message).toBe(
      "Video analysis isn't configured in this environment. Please try again later.",
    );
  if (code === "ANALYZER_REQUEST_FAILED")
    expect(test.job().error?.message).toBe(
      "The analysis provider rejected this request. Retry, or add the reference again with a different video.",
    );
  if (error._tag === "AnalyzerRequestError" || (error._tag === "AnalyzerConfigurationError" && "status" in error))
    expect(logged).toHaveBeenCalledExactlyOnceWith(error._tag, error.status);
});
it("honors Retry-After inside the step without failing the job", async () => {
  const failure = await runAnalysisStep(
    ref(),
    Effect.fail(new AnalyzerTransientError({ reason: "http", status: 429, retryAfterSeconds: 7 })),
  ).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(RetryableError);
  expect(failure).toMatchObject({ retryAfter: new Date(7000) });
  expect(test.jobs.fail).not.toHaveBeenCalled();
});
it.each(["file", "interaction"])("fails with ANALYSIS_FAILED when the %s polling budget runs out", async (phase) => {
  if (phase === "file")
    vi.mocked(test.analyzer.getFile).mockImplementation((name) =>
      Effect.succeed({ name, uri: "file-uri", mimeType: "video/webm", state: "PROCESSING", durationMs: null }),
    );
  else
    vi.mocked(test.analyzer.getInteraction).mockReturnValue(
      Effect.succeed({ id: "interaction-1", status: "in_progress", text: null }),
    );
  await analyzeReference(input());
  expect(test.job()).toMatchObject({ status: "failed", error: { code: "ANALYSIS_FAILED", retryable: true } });
  expect(state.now).toBe(600000);
});
it("fails a rejected Gemini file as retryable ANALYSIS_FAILED", async () => {
  vi.mocked(test.analyzer.getFile).mockReturnValue(Effect.fail(new AnalyzerFileFailedError()));
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job().error).toMatchObject({ code: "ANALYSIS_FAILED", retryable: true });
});
it("rejects a video longer than 3 minutes before any paid generation", async () => {
  const getFile = vi.mocked(test.analyzer.getFile).getMockImplementation();
  if (!getFile) throw new Error("Expected fake file implementation");
  vi.mocked(test.analyzer.getFile).mockImplementation((name) =>
    getFile(name).pipe(Effect.map((file) => ({ ...file, durationMs: 180001 }))),
  );
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job().error).toMatchObject({
    code: "ANALYSIS_TOO_LONG",
    retryable: false,
    message: expect.stringContaining("3 minutes"),
  });
  expect(test.analyzer.startInteraction).not.toHaveBeenCalled();
});
it("fails an over-limit model estimate as retryable ANALYSIS_FAILED when media duration is unknown", async () => {
  vi.mocked(test.analyzer.getFile).mockImplementation((name) =>
    Effect.succeed({
      name,
      uri: "file-uri",
      mimeType: "video/webm",
      state: "ACTIVE",
      durationMs: null,
    }),
  );
  vi.mocked(test.analyzer.getInteraction).mockReturnValue(
    Effect.succeed({
      id: "interaction-1",
      status: "completed",
      text: JSON.stringify({ ...modelAnalysis, durationMs: 181000 }),
    }),
  );
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job().error).toMatchObject({ code: "ANALYSIS_FAILED", retryable: true });
  expect(test.job().resultAnalysisVersionId).toBeNull();
});
it.each([
  "not json",
  JSON.stringify({ ...modelAnalysis, creative: null }),
  JSON.stringify({ ...modelAnalysis, scenes: [{ ...modelAnalysis.scenes[0], endMs: 15000 }] }),
  JSON.stringify({
    ...modelAnalysis,
    creative: { ...modelAnalysis.creative, whyItWorks: [{ reason: "Interpretation", sceneIds: ["missing"] }] },
  }),
])("rejects unusable model output without storing an analysis", async (text) => {
  vi.mocked(test.analyzer.getInteraction).mockReturnValue(
    Effect.succeed({ id: "interaction-1", status: "completed", text }),
  );
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job().error).toMatchObject({ code: "ANALYSIS_FAILED", retryable: true });
  expect(test.job().resultAnalysisVersionId).toBeNull();
});
it("reuses stages from the same run and ignores them on a user retry", async () => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  const run = <A, E>(program: Effect.Effect<A, E, VideoAnalyzer | import("../app/http/route.server").DomainServices>) =>
    Effect.runPromise(program.pipe(Effect.provide(test.layer)));
  const uploaded = await run(uploadReference(runRef, { sizeBytes: 123, contentType: "video/webm" }));
  await run(uploadReference(runRef, { sizeBytes: 123, contentType: "video/webm" }));
  await run(checkReferenceFile(runRef, uploaded));
  const id = await run(generateReference(runRef));
  await run(generateReference(runRef));
  await run(checkReferenceInteraction(runRef, id));
  await run(parseReferenceAnalysis(runRef));
  await run(parseReferenceAnalysis(runRef));
  expect(test.analyzer.startUpload).toHaveBeenCalledTimes(1);
  expect(test.analyzer.startInteraction).toHaveBeenCalledTimes(1);
  const before = test.job().stageOutputs["analyze"];
  await Effect.runPromise(
    test.jobs.fail(runRef, { code: "ANALYSIS_FAILED", message: "Please retry", retryable: true }),
  );
  await Effect.runPromise(test.jobs.retry(test.access, test.job().id));
  const next = { ...ref(), runId: "new-run" };
  await Effect.runPromise(test.jobs.claim(next, 2));
  const newUploaded = await run(uploadReference(next, { sizeBytes: 123, contentType: "video/webm" }));
  expect(newUploaded).not.toBe(uploaded);
  const file = await run(checkReferenceFile(next, newUploaded));
  expect(file.state).toBe("ACTIVE");
  const newId = await run(generateReference(next));
  await run(checkReferenceInteraction(next, newId));
  await run(parseReferenceAnalysis(next));
  expect(test.analyzer.startUpload).toHaveBeenCalledTimes(2);
  expect(test.analyzer.startInteraction).toHaveBeenCalledTimes(2);
  expect(before).toMatchObject({ runId: "run_analysis", attempt: 1 });
  expect(test.job().stageOutputs["analyze"]).toMatchObject({ runId: "new-run", attempt: 2 });
});
it("resumes a partially acknowledged upload from the provider's queried offset", async () => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  await Effect.runPromise(
    test.jobs.recordStage(runRef, "upload-progress", {
      runId: runRef.runId,
      attempt: 1,
      value: { fileName: "files/old", session: { url: "session-url", offset: 10 } },
    }),
  );
  vi.mocked(test.analyzer.getFile).mockReturnValue(Effect.fail(new AnalyzerRequestError({ status: 403 })));
  vi.mocked(test.analyzer.queryUpload).mockReturnValue(Effect.succeed({ offset: 100, finalized: false }));
  await Effect.runPromise(
    uploadReference(runRef, { sizeBytes: 123, contentType: "video/webm" }).pipe(Effect.provide(test.layer)),
  );
  expect(test.analyzer.startUpload).not.toHaveBeenCalled();
  expect(test.analyzer.getFile).not.toHaveBeenCalled();
  expect(test.analyzer.findFile).not.toHaveBeenCalled();
  expect(test.media.open).toHaveBeenCalledWith(expect.any(String), 100);
  expect(test.analyzer.uploadChunk).toHaveBeenCalledWith({ url: "session-url", offset: 100 }, new Uint8Array(23), true);
});
it("recovers a finalized session without checking the file or reading Blob again", async () => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  await Effect.runPromise(
    test.jobs.recordStage(runRef, "upload-progress", {
      runId: runRef.runId,
      attempt: 1,
      value: { fileName: "files/old", session: { url: "session-url", offset: 100 } },
    }),
  );
  vi.mocked(test.analyzer.getFile).mockReturnValue(Effect.fail(new AnalyzerRequestError({ status: 403 })));
  vi.mocked(test.analyzer.queryUpload).mockReturnValue(Effect.succeed({ offset: 123, finalized: true }));
  await Effect.runPromise(
    uploadReference(runRef, { sizeBytes: 123, contentType: "video/webm" }).pipe(Effect.provide(test.layer)),
  );
  expect(test.analyzer.getFile).not.toHaveBeenCalled();
  expect(test.analyzer.findFile).not.toHaveBeenCalled();
  expect(test.analyzer.startUpload).not.toHaveBeenCalled();
  expect(test.media.open).not.toHaveBeenCalled();
  expect(test.job().stage).toBe("upload");
});
it.each([false, true])("recovers an unavailable session when its named file exists: %s", async (exists) => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  await Effect.runPromise(
    test.jobs.recordStage(runRef, "upload-progress", {
      runId: runRef.runId,
      attempt: 1,
      value: { fileName: "files/old", session: { url: "session-url", offset: 100 } },
    }),
  );
  vi.mocked(test.analyzer.queryUpload).mockReturnValue(Effect.succeed(null));
  if (exists)
    vi.mocked(test.analyzer.findFile).mockReturnValue(
      Effect.succeed({
        name: "files/old",
        uri: "file-uri",
        mimeType: "video/webm",
        state: "ACTIVE",
        durationMs: 12000,
      }),
    );
  await Effect.runPromise(
    uploadReference(runRef, { sizeBytes: 123, contentType: "video/webm" }).pipe(Effect.provide(test.layer)),
  );
  expect(test.analyzer.queryUpload).toHaveBeenCalledOnce();
  expect(test.analyzer.findFile).toHaveBeenCalledOnce();
  expect(test.analyzer.startUpload).toHaveBeenCalledTimes(exists ? 0 : 1);
  if (exists) expect(test.media.open).not.toHaveBeenCalled();
  else expect(test.media.open).toHaveBeenCalledWith(expect.any(String), 0);
  expect(test.job().stage).toBe("upload");
});
it("retries an expired chunk session within the same run and restarts its upload", async () => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  vi.mocked(test.analyzer.uploadChunk).mockReturnValueOnce(
    Effect.fail(new AnalyzerTransientError({ status: 404, reason: "http" })),
  );
  const upload = uploadReference(runRef, { sizeBytes: 123, contentType: "video/webm" });
  const failure = await runAnalysisStep(runRef, upload).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(FatalError);
  expect(test.jobs.fail).not.toHaveBeenCalled();
  expect(test.job()).toMatchObject({ status: "running", attempts: 1 });
  expect(test.job().stageOutputs["upload-progress"]).toMatchObject({
    runId: runRef.runId,
    attempt: 1,
    value: { session: { offset: 0 } },
  });
  vi.mocked(test.analyzer.queryUpload).mockReturnValue(Effect.succeed(null));
  expect(await runAnalysisStep(runRef, upload)).toMatchObject({ active: true });
  expect(test.analyzer.queryUpload).toHaveBeenCalledOnce();
  expect(test.analyzer.findFile).toHaveBeenCalledOnce();
  expect(test.analyzer.startUpload).toHaveBeenCalledTimes(2);
  expect(test.job()).toMatchObject({ status: "running", stage: "upload", attempts: 1 });
});
it.each([
  { runId: "another-run", attempt: 1 },
  { runId: "run_analysis", attempt: 99 },
])("ignores a generation handle owned by $runId attempt $attempt", async (owner) => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  await Effect.runPromise(checkReferenceFile(runRef, "files/test").pipe(Effect.provide(test.layer)));
  const settings = await Effect.runPromise(test.analyzer.settings(12000));
  await Effect.runPromise(
    test.jobs.recordStage(runRef, "generate", {
      ...owner,
      value: { id: "old-interaction", settings, promptVersion: "older" },
    }),
  );
  const id = await Effect.runPromise(generateReference(runRef).pipe(Effect.provide(test.layer)));
  expect(id).toBe("interaction-1");
  expect(test.analyzer.startInteraction).toHaveBeenCalledTimes(1);
});
it.each(["literal", "escaped", "both"])(
  "stores normalized %s model text and its review note through completion",
  async (encoding) => {
    const serialized = JSON.stringify({
      ...modelAnalysis,
      scenes: [{ ...modelAnalysis.scenes[0], visualDescription: "Blue\u0000\ud800 sky 🌤" }],
    });
    const text =
      encoding === "escaped"
        ? serialized
        : encoding === "literal"
          ? serialized.replaceAll("\\u0000", "\u0000").replaceAll("\\ud800", "\ud800")
          : serialized.replaceAll("\\u0000", "\u0000");
    vi.mocked(test.analyzer.getInteraction).mockReturnValue(
      Effect.succeed({
        id: "interaction-1",
        status: "completed",
        text,
      }),
    );
    await analyzeReference(input());
    const { analysis } = await Effect.runPromise(test.references.getWithCurrentAnalysis(test.access, test.source.id));
    expect(test.job().status).toBe("succeeded");
    expect(analysis?.content.scenes[0]?.visualDescription).toBe("Blue sky 🌤");
    expect(analysis?.content.reviewNotes.filter((note) => /cleaned/.test(note))).toHaveLength(1);
  },
);
it("keeps a successful job successful when provider cleanup fails", async () => {
  vi.mocked(test.analyzer.deleteFile).mockReturnValue(Effect.fail(new AnalyzerTransientError({ reason: "network" })));
  await analyzeReference(input());
  expect(test.job()).toMatchObject({ status: "succeeded", error: null });
});
it("saves progress at the upload deadline and resumes without probing the missing file", async () => {
  const runRef = ref();
  await Effect.runPromise(test.jobs.claim(runRef, 1));
  const cancelled = vi.fn();
  vi.mocked(test.media.open).mockImplementation(() =>
    Effect.succeed({
      read: () => Effect.succeed(new Uint8Array(GEMINI_CHUNK_BYTES)),
      close: () => Effect.sync(cancelled),
    }),
  );
  vi.mocked(test.analyzer.uploadChunk).mockImplementation(() => Effect.sleep(20000));
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* uploadReference(runRef, {
        sizeBytes: GEMINI_CHUNK_BYTES * 3,
        contentType: "video/webm",
      }).pipe(Effect.provide(test.layer), Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(45000);
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "AnalyzerTransientError", reason: "deadline" });
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(test.job().stageOutputs["upload-progress"]).toMatchObject({
    runId: runRef.runId,
    attempt: 1,
    value: { session: { offset: 16777216 } },
  });
  expect(cancelled).toHaveBeenCalledTimes(1);
  vi.mocked(test.analyzer.getFile).mockReturnValue(Effect.fail(new AnalyzerRequestError({ status: 403 })));
  vi.mocked(test.analyzer.queryUpload).mockReturnValue(
    Effect.succeed({ offset: GEMINI_CHUNK_BYTES * 2, finalized: false }),
  );
  vi.mocked(test.analyzer.uploadChunk).mockReturnValue(Effect.void);
  await Effect.runPromise(
    uploadReference(runRef, {
      sizeBytes: GEMINI_CHUNK_BYTES * 3,
      contentType: "video/webm",
    }).pipe(Effect.provide(test.layer)),
  );
  expect(test.analyzer.getFile).not.toHaveBeenCalled();
  expect(test.analyzer.findFile).not.toHaveBeenCalled();
  expect(test.analyzer.startUpload).toHaveBeenCalledOnce();
  expect(test.media.open).toHaveBeenLastCalledWith(expect.any(String), GEMINI_CHUNK_BYTES * 2);
  expect(test.job().stage).toBe("upload");
});
afterEach(async () => {
  await test.runtime.dispose();
  vi.restoreAllMocks();
});
const input = () => ({ workspaceId: test.access.workspaceId, jobId: test.job().id, attempt: test.job().attempts });
const ref = () => ({
  workspaceId: test.access.workspaceId,
  jobId: test.job().id,
  runId: "run_analysis",
  attempt: test.job().attempts,
});
it("handles a database configuration failure while building the step layer by failing the job", async () => {
  await Effect.runPromise(test.jobs.claim(ref(), 1));
  let builds = 0;
  state.layer = Layer.unwrap(
    Effect.suspend(() =>
      ++builds === 1
        ? Effect.fail(new DatabaseConfigurationError({ message: "private configuration details" }))
        : Effect.succeed(test.layer),
    ),
  );
  await expect(runAnalysisStep(ref(), Effect.void)).rejects.toBeInstanceOf(FatalError);
  expect(test.jobs.fail).toHaveBeenCalledExactlyOnceWith(ref(), {
    code: "SERVICE_UNCONFIGURED",
    message: "Processing isn't configured in this environment. Please try again later.",
    retryable: true,
  });
});
it.each([
  { error: new DatabaseConfigurationError({ message: "private config" }), prototype: FatalError.prototype },
  { error: new DatabaseError({ message: "private driver error" }), prototype: Error.prototype },
])("maps $error._tag from the failure step's layer without leaking it", async ({ error, prototype }) => {
  state.layer = Layer.effectContext(Effect.fail(error));
  const failure = await failAnalysisStep(ref(), {
    code: "PROCESSING_FAILED",
    message: "Please retry.",
    retryable: true,
  }).catch((cause: unknown) => cause);
  expect(failure).toBeInstanceOf(Error);
  expect(Object.getPrototypeOf(failure)).toBe(prototype);
});
it("completes an uploaded reference with AI output and model provenance", async () => {
  await analyzeReference(input());
  const { analysis } = await Effect.runPromise(test.references.getWithCurrentAnalysis(test.access, test.source.id));
  expect(analysis).toMatchObject({
    origin: "ai",
    schemaVersion: 2,
    modelId: "gemini-test",
    promptVersion: "video-analysis-v2-integer-ms-2026-10-16",
    settings: {
      api: "interactions",
      fps: 4,
      maxOutputTokens: 24576,
      timestampUnit: "milliseconds",
      thinkingLevel: "low",
    },
    content: { durationMs: 12000, scenes: [{ role: "other", referenceFrameArtifactIds: [] }] },
  });
  expect(test.job().status).toBe("succeeded");
  expect(test.analyzer.deleteFile).toHaveBeenCalledTimes(1);
  expect(test.jobs.fail).not.toHaveBeenCalled();
});
it.each(["claim", "requesterAccess", "recordStage", "completeAnalysis"] as const)(
  "stops quietly when %s reports a stale run",
  async (method) => {
    vi.mocked(test.jobs[method]).mockReturnValue(Effect.fail(new StaleJobRun()));
    await expect(analyzeReference(input())).resolves.toBeUndefined();
    expect(test.jobs.fail).not.toHaveBeenCalled();
  },
);
it.each([
  {
    error: new InvalidContent({ message: "private validation" }),
    code: "INVALID_CONTENT",
    message: "The analysis input is invalid. Start a new analysis from the reference page.",
    retryable: false,
  },
  {
    error: new NotFound(),
    code: "NOT_FOUND",
    message: "The reference or job could not be found.",
    retryable: false,
  },
  {
    error: new RequesterNotMember(),
    code: "REQUESTER_NOT_MEMBER",
    message: "The requester is no longer a workspace member.",
    retryable: false,
  },
  {
    error: new VersionConflict(),
    code: "VERSION_CONFLICT",
    message: "The analysis changed while this job ran. Retry to analyze again.",
    retryable: true,
  },
])(
  "fails permanent $code errors inside the step with safe copy and FatalError",
  async ({ error, code, message, retryable }) => {
    await expect(runAnalysisStep(ref(), Effect.fail(error))).rejects.toBeInstanceOf(FatalError);
    expect(test.jobs.fail).toHaveBeenCalledExactlyOnceWith(ref(), { code, message, retryable });
  },
);
it("reports a missing accepted video distinctly and tells the user to add the reference again", async () => {
  vi.mocked(test.media.head).mockReturnValue(Effect.succeed(null));
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job().error).toEqual({
    code: "VIDEO_MISSING",
    message: "The uploaded video is no longer in storage. Add the reference again and upload the video.",
    retryable: false,
  });
});
it.each([
  { contentType: "video/legacy", sizeBytes: 123 },
  { contentType: "video/webm", sizeBytes: 524288001 },
])("inspects an accepted video without applying current upload limits: $contentType / $sizeBytes", async (metadata) => {
  vi.mocked(test.media.head).mockImplementation((pathname) => Effect.succeed({ pathname, ...metadata }));
  await Effect.runPromise(inspectReference(ref()).pipe(Effect.provide(test.layer)));
  expect(test.job().stageOutputs["inspect"]).toEqual({ ...metadata, expectedCurrentVersionId: null });
  expect(test.jobs.fail).not.toHaveBeenCalled();
});
it.each([new DatabaseError({ message: "private driver error" }), new MediaStoreError({ cause: new Error("network") })])(
  "retries transient $_tag errors as plain Error without failing the job in the step",
  async (error) => {
    const outcome = await runAnalysisStep(ref(), Effect.fail(error)).catch((failure: unknown) => failure);
    expect(outcome).toBeInstanceOf(Error);
    expect(Object.getPrototypeOf(outcome)).toBe(Error.prototype);
    expect(test.jobs.fail).not.toHaveBeenCalled();
  },
);
it("runs final failure handling when an exception escapes a step after claim", async () => {
  vi.mocked(test.jobs.recordStage).mockImplementation(() => {
    throw new Error("exhausted step retries");
  });
  await expect(analyzeReference(input())).rejects.toThrow("exhausted step retries");
  expect(test.jobs.fail).toHaveBeenCalledExactlyOnceWith(ref(), {
    code: "PROCESSING_FAILED",
    message: "Processing stopped before finishing. Please retry.",
    retryable: true,
  });
});
it.each([new DatabaseError({ message: "claim failed" }), new InvalidContent({ message: "bad attempt" })])(
  "never fails a job when claim did not succeed: $_tag",
  async (error) => {
    vi.mocked(test.jobs.claim).mockReturnValue(Effect.fail(error));
    await expect(analyzeReference(input())).rejects.toBeInstanceOf(Error);
    expect(test.jobs.fail).not.toHaveBeenCalled();
  },
);
it("ends quietly if ownership is lost while failing a permanent error", async () => {
  vi.mocked(test.jobs.fail).mockReturnValue(Effect.fail(new StaleJobRun()));
  expect(await runAnalysisStep(ref(), Effect.fail(new NotFound()))).toEqual({ active: false });
  expect(test.jobs.fail).toHaveBeenCalledTimes(1);
});
it("re-reads the current analysis and replaces the saved expected version on a new attempt", async () => {
  const complete = vi.mocked(test.jobs.completeAnalysis).getMockImplementation();
  if (!complete) throw new Error("Expected completion implementation");
  vi.mocked(test.jobs.completeAnalysis).mockImplementationOnce((jobRef, expected, value) =>
    Effect.gen(function* () {
      yield* test.references.appendAnalysisVersion(test.access, test.source.id, null, value);
      return yield* complete(jobRef, expected, value);
    }),
  );
  await expect(analyzeReference(input())).rejects.toBeInstanceOf(FatalError);
  expect(test.job()).toMatchObject({ status: "failed", error: { code: "VERSION_CONFLICT", retryable: true } });
  expect(test.job().stageOutputs["inspect"]).toMatchObject({ expectedCurrentVersionId: null });
  const { analysis } = await Effect.runPromise(test.references.getWithCurrentAnalysis(test.access, test.source.id));
  if (!analysis) throw new Error("Expected the competing analysis version");
  const versionId = analysis.id;
  await Effect.runPromise(test.jobs.retry(test.access, test.job().id));
  await analyzeReference(input());
  expect(test.jobs.recordStage).toHaveBeenLastCalledWith(
    ref(),
    "analyze",
    expect.objectContaining({ runId: "run_analysis", attempt: 2, value: expect.objectContaining({ origin: "ai" }) }),
  );
  expect(test.jobs.completeAnalysis).toHaveBeenLastCalledWith(
    ref(),
    versionId,
    expect.objectContaining({ origin: "ai" }),
  );
  expect(test.job().stageOutputs["inspect"]).toMatchObject({ expectedCurrentVersionId: versionId });
  expect(test.job()).toMatchObject({ status: "succeeded", attempts: 2 });
});
it("refuses retries of queued and succeeded jobs", async () => {
  expect(await Effect.runPromise(test.jobs.retry(test.access, test.job().id).pipe(Effect.flip))).toMatchObject({
    _tag: "JobNotRetryable",
  });
  await analyzeReference(input());
  expect(await Effect.runPromise(test.jobs.retry(test.access, test.job().id).pipe(Effect.flip))).toMatchObject({
    _tag: "JobNotRetryable",
  });
});
