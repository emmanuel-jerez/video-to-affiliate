import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub, RouterContextProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  layer: undefined as import("effect").Layer.Layer<import("../app/http/route.server").DomainServices> | undefined,
}));
vi.mock("../app/domain/layers.server", () => ({
  get domainLayer() {
    return state.layer;
  },
}));
vi.mock("workflow/api", () => ({ start: vi.fn(async () => ({ runId: "run" })) }));
vi.mock("@vercel/blob/client", () => ({
  handleUploadPresigned: vi.fn(async (options: import("@vercel/blob/client").HandleUploadPresignedOptions) => ({
    type: "blob.generate-presigned-url",
    authorization: await options.getSignedToken(
      options.body.type === "blob.generate-presigned-url" ? options.body.payload.pathname : "",
      null,
      false,
    ),
  })),
}));
import { MediaStoreConfigurationError, MediaStoreError } from "../app/domain/media-store";
import { start } from "workflow/api";
import { handleUploadPresigned } from "@vercel/blob/client";
import { BlobError } from "@vercel/blob";
import { accessContext } from "../app/http/access-context";
import { action as token } from "../app/routes/reference-upload";
import ReferencePage, { action as confirm, loader as reference } from "../app/routes/reference";
import JobPage, { action as retry, loader as job } from "../app/routes/job";
import { sampleAnalysis } from "../app/domain/fixtures";
import { analysisTestContext } from "./analysis-test-layer";

let test: Awaited<ReturnType<typeof analysisTestContext>>;
beforeEach(async () => {
  test = await analysisTestContext();
  state.layer = test.layer;
  vi.stubEnv("VERCEL_ENV", "preview");
});
afterEach(async () => {
  await test.runtime.dispose();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
function args(values?: Record<string, string>) {
  const context = new RouterContextProvider();
  context.set(accessContext, test.access);
  return {
    context,
    params: { sourceVideoId: test.source.id, jobId: test.job().id },
    url: new URL("http://localhost/references/test"),
    pattern: "",
    request: new Request(
      "http://localhost/references/test",
      values ? { method: "POST", body: new URLSearchParams(values) } : {},
    ),
  };
}
function tokenArgs(
  pathname = `preview/workspaces/${test.access.workspaceId}/source-videos/${test.source.id}/original`,
) {
  return {
    ...args(),
    request: new Request("http://localhost/references/test/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "blob.generate-presigned-url",
        payload: { pathname, multipart: true, clientPayload: null },
      }),
    }),
  };
}
async function addSampleAnalysis() {
  return Effect.runPromise(
    test.references.appendAnalysisVersion(test.access, test.source.id, null, {
      schemaVersion: 2,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      content: sampleAnalysis,
    }),
  );
}
it.each(["NOT_FOUND", "INVALID_CONTENT", "REQUESTER_NOT_MEMBER", "ANALYZER_REQUEST_FAILED"])(
  "allows one new analysis request after %s, including from a different member",
  async (code) => {
    await confirm(args({ intent: "confirm-upload" }));
    const oldId = test.job().id;
    const ref = { workspaceId: test.access.workspaceId, jobId: oldId, runId: "first-run" };
    await Effect.runPromise(test.jobs.claim(ref, 1));
    await Effect.runPromise(
      test.jobs.fail(ref, { code, message: "Start a new analysis from the reference page.", retryable: false }),
    );
    const failed = await job(args());
    expect(failed).toMatchObject({ canRetry: false, canStartNewAnalysis: true });
    const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: JobPage }]);
    const html = renderToStaticMarkup(
      createElement(Stub, { initialEntries: [`/jobs/${oldId}`], hydrationData: { loaderData: { job: failed } } }),
    );
    expect(html).toMatch(new RegExp(`href="/references/${test.source.id}"[^>]*>Start a new analysis`));
    expect((await reference(args())).canStart).toBe(true);
    vi.mocked(start).mockClear();
    vi.mocked(test.jobs.create).mockClear();
    const request = args({ intent: "confirm-upload" });
    const member = code === "REQUESTER_NOT_MEMBER" ? { ...test.access, clerkUserId: "another_member" } : test.access;
    request.context.set(accessContext, member);
    const response = await confirm(request);
    expect(response).toMatchObject({ status: 302 });
    expect(test.job()).toMatchObject({
      requestedBy: member.clerkUserId,
      status: "queued",
      attempts: 1,
      idempotencyKey: `analyze:${test.source.id}:after:${oldId}`,
    });
    expect(test.job().id).not.toBe(oldId);
    expect(test.jobs.create).toHaveBeenCalledExactlyOnceWith(member, {
      kind: "analyze_reference",
      sourceVideoId: test.source.id,
      idempotencyKey: `analyze:${test.source.id}:after:${oldId}`,
    });
    expect(start).toHaveBeenCalledExactlyOnceWith(expect.any(Function), [
      { workspaceId: test.access.workspaceId, jobId: test.job().id, attempt: 1 },
    ]);
    const repeated = args({ intent: "confirm-upload" });
    repeated.context.set(accessContext, member);
    expect(await confirm(repeated)).toMatchObject({ status: 302 });
    expect(test.jobs.create).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(await Effect.runPromise(test.jobs.get(test.access, oldId))).toMatchObject({
      status: "failed",
      error: { code },
    });
    expect((await reference(args())).canStart).toBe(false);
  },
);
it.each(["a newer job exists", "the reference has an analysis"])(
  "shows only a plain reference link on a failed job when %s",
  async (change) => {
    await confirm(args({ intent: "confirm-upload" }));
    const id = test.job().id;
    const ref = { workspaceId: test.access.workspaceId, jobId: id, runId: "old-failure-run" };
    await Effect.runPromise(test.jobs.claim(ref, 1));
    await Effect.runPromise(
      test.jobs.fail(ref, { code: "INVALID_CONTENT", message: "Invalid analysis input.", retryable: false }),
    );
    if (change === "a newer job exists") await confirm(args({ intent: "confirm-upload" }));
    else await addSampleAnalysis();
    const request = args();
    request.params.jobId = id;
    const status = await job(request);
    expect(status).toMatchObject({ status: "failed", canRetry: false, canStartNewAnalysis: false });
    const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: JobPage }]);
    const html = renderToStaticMarkup(
      createElement(Stub, { initialEntries: [`/jobs/${id}`], hydrationData: { loaderData: { job: status } } }),
    );
    expect(html).not.toContain("Start a new analysis");
    expect(html).toMatch(new RegExp(`href="/references/${test.source.id}"[^>]*>View subject`));
  },
);
it.each(["VIDEO_MISSING", "ANALYSIS_BLOCKED", "ANALYSIS_TOO_LONG"])(
  "does not offer or create another analysis after %s",
  async (code) => {
    await confirm(args({ intent: "confirm-upload" }));
    const id = test.job().id;
    const ref = { workspaceId: test.access.workspaceId, jobId: id, runId: "missing-video-run" };
    await Effect.runPromise(test.jobs.claim(ref, 1));
    await Effect.runPromise(
      test.jobs.fail(ref, {
        code,
        message: "The uploaded video is no longer in storage. Add the reference again and upload the video.",
        retryable: false,
      }),
    );
    vi.mocked(test.jobs.create).mockClear();
    vi.mocked(start).mockClear();
    vi.mocked(test.media.head).mockClear();
    const detail = await reference(args());
    const status = await job(args());
    const response = await confirm(args({ intent: "confirm-upload" }));
    expect(response).toBeInstanceOf(Response);
    if (!(response instanceof Response)) throw new Error("Expected a redirect");
    expect(response.headers.get("Location")).toBe(`/jobs/${id}`);
    expect(test.jobs.create).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(test.media.head).not.toHaveBeenCalled();
    expect(detail.canStart).toBe(false);
    expect(status).toMatchObject({ canRetry: false, canStartNewAnalysis: false });
    const Stub = createRoutesStub([
      { id: "reference", path: "/references/:sourceVideoId", Component: ReferencePage },
      { id: "job", path: "/jobs/:jobId", Component: JobPage },
    ]);
    const referenceHtml = renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [`/references/${test.source.id}`],
        hydrationData: { loaderData: { reference: detail } },
      }),
    );
    expect(referenceHtml).not.toContain("Start analysis");
    const jobHtml = renderToStaticMarkup(
      createElement(Stub, { initialEntries: [`/jobs/${id}`], hydrationData: { loaderData: { job: status } } }),
    );
    expect(jobHtml).not.toContain("Start a new analysis");
    expect(jobHtml).toMatch(new RegExp(`href="/references/${test.source.id}"[^>]*>View subject`));
  },
);
it.each(["queued", "running", "succeeded", "retryable failure", "retryable provider rejection"])(
  "redirects confirmation to the %s job without creating anything",
  async (status) => {
    await confirm(args({ intent: "confirm-upload" }));
    const id = test.job().id;
    const ref = { workspaceId: test.access.workspaceId, jobId: id, runId: "existing-run" };
    if (status !== "queued") await Effect.runPromise(test.jobs.claim(ref, 1));
    if (status === "succeeded")
      await Effect.runPromise(
        test.jobs.completeAnalysis(ref, null, {
          schemaVersion: 2,
          origin: "fixture",
          modelId: null,
          promptVersion: null,
          settings: null,
          content: sampleAnalysis,
        }),
      );
    if (status === "retryable failure" || status === "retryable provider rejection")
      await Effect.runPromise(
        test.jobs.fail(ref, {
          code: status === "retryable provider rejection" ? "ANALYZER_REQUEST_FAILED" : "RUN_LOST",
          message: "Please retry.",
          retryable: true,
        }),
      );
    vi.mocked(start).mockClear();
    vi.mocked(test.jobs.create).mockClear();
    const response = await confirm(args({ intent: "confirm-upload" }));
    expect(response).toBeInstanceOf(Response);
    if (!(response instanceof Response)) throw new Error("Expected a redirect");
    expect(response.headers.get("Location")).toBe(`/jobs/${id}`);
    expect(test.jobs.create).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect((await reference(args())).canStart).toBe(false);
    if (status === "retryable provider rejection") {
      const detail = await job(args());
      expect(detail).toMatchObject({ canRetry: true, canStartNewAnalysis: false });
      const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: JobPage }]);
      const html = renderToStaticMarkup(
        createElement(Stub, { initialEntries: [`/jobs/${id}`], hydrationData: { loaderData: { job: detail } } }),
      );
      expect(html).toContain('value="retry"');
      expect(html).not.toContain("Start a new analysis");
      await retry(args({ intent: "retry" }));
      expect(test.job()).toMatchObject({ id, attempts: 2, status: "queued" });
      expect(test.jobs.create).not.toHaveBeenCalled();
      expect(start).toHaveBeenCalledExactlyOnceWith(expect.any(Function), [
        { workspaceId: test.access.workspaceId, jobId: id, attempt: 2 },
      ]);
    }
  },
);
it("starts one new run when two tabs confirm the same permanently failed job", async () => {
  await confirm(args({ intent: "confirm-upload" }));
  const ref = { workspaceId: test.access.workspaceId, jobId: test.job().id, runId: "failed-run" };
  await Effect.runPromise(test.jobs.claim(ref, 1));
  const failed = await Effect.runPromise(
    test.jobs.fail(ref, { code: "NOT_FOUND", message: "Missing video.", retryable: false }),
  );
  vi.mocked(test.jobs.latestForSource)
    .mockReturnValueOnce(Effect.succeed(failed))
    .mockReturnValueOnce(Effect.succeed(failed));
  vi.mocked(test.jobs.create).mockClear();
  vi.mocked(start).mockClear();
  await Promise.all([confirm(args({ intent: "confirm-upload" })), confirm(args({ intent: "confirm-upload" }))]);
  expect(test.jobs.create).toHaveBeenCalledTimes(2);
  for (const [, value] of vi.mocked(test.jobs.create).mock.calls)
    expect(value.idempotencyKey).toBe(`analyze:${test.source.id}:after:${failed.id}`);
  expect(start).toHaveBeenCalledTimes(1);
  expect(test.job()).toMatchObject({
    status: "queued",
    idempotencyKey: `analyze:${test.source.id}:after:${failed.id}`,
  });
});
it.each(["awaiting_upload", "running", "failed"])(
  "shows upload instructions only before upload, with state %s",
  async (status) => {
    if (status !== "awaiting_upload") {
      await confirm(args({ intent: "confirm-upload" }));
      const ref = { workspaceId: test.access.workspaceId, jobId: test.job().id, runId: "copy-check" };
      await Effect.runPromise(test.jobs.claim(ref, 1));
      if (status === "failed")
        await Effect.runPromise(test.jobs.fail(ref, { code: "RUN_LOST", message: "Please retry.", retryable: true }));
    }
    const detail = await reference(args());
    const Stub = createRoutesStub([{ id: "reference", path: "/references/:sourceVideoId", Component: ReferencePage }]);
    const html = renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [`/references/${test.source.id}`],
        hydrationData: { loaderData: { reference: detail } },
      }),
    );
    expect(html.includes("Upload a video to start analysis.")).toBe(status === "awaiting_upload");
  },
);
it("refuses upload authorization and confirmation for an analyzed source before calling Blob", async () => {
  await addSampleAnalysis();
  await expect(token(tokenArgs())).rejects.toMatchObject({ status: 409 });
  expect(await confirm(args({ intent: "confirm-upload" }))).toMatchObject({ init: { status: 409 } });
  expect(handleUploadPresigned).not.toHaveBeenCalled();
  expect(test.media.issueUploadToken).not.toHaveBeenCalled();
  expect(test.media.head).not.toHaveBeenCalled();
  expect(test.media.del).not.toHaveBeenCalled();
  expect(test.jobs.create).not.toHaveBeenCalled();
});
it("shows an existing analysis without checking Blob or offering upload and analysis controls", async () => {
  await addSampleAnalysis();
  const detail = await reference(args());
  expect(detail.canStart).toBe(false);
  expect(test.media.head).not.toHaveBeenCalled();
  const Stub = createRoutesStub([{ id: "reference", path: "/references/:sourceVideoId", Component: ReferencePage }]);
  const html = renderToStaticMarkup(
    createElement(Stub, {
      initialEntries: [`/references/${test.source.id}`],
      hydrationData: { loaderData: { reference: detail } },
    }),
  );
  expect(html).not.toContain('type="file"');
  expect(html).not.toContain("Start analysis");
  expect(html).toContain("Adapt for a product");
});
it.each(["ai", "fixture"] as const)("shows the review notice only for AI analysis, with origin %s", async (origin) => {
  await Effect.runPromise(
    test.references.appendAnalysisVersion(test.access, test.source.id, null, {
      schemaVersion: 2,
      origin,
      modelId: origin === "ai" ? "gemini-test" : null,
      promptVersion: origin === "ai" ? "test-prompt" : null,
      settings: origin === "ai" ? { fps: 4 } : null,
      content: { ...sampleAnalysis, reviewNotes: [] },
    }),
  );
  const detail = await reference(args());
  const Stub = createRoutesStub([{ id: "reference", path: "/references/:sourceVideoId", Component: ReferencePage }]);
  const html = renderToStaticMarkup(
    createElement(Stub, {
      initialEntries: [`/references/${test.source.id}`],
      hydrationData: { loaderData: { reference: detail } },
    }),
  );
  expect(html.includes("AI analysis — check it against the video before using it in a brief.")).toBe(origin === "ai");
  expect(html.includes("Sample data — hand-written for development, not AI output")).toBe(origin === "fixture");
  if (origin === "ai") expect(html).toContain("<span>AI output</span>");
});
it("refuses a source in another workspace before issuing an upload token", async () => {
  const request = tokenArgs();
  request.context.set(accessContext, { ...test.access, workspaceId: randomUUID() });
  await expect(token(request)).rejects.toMatchObject({ status: 404 });
  expect(test.media.issueUploadToken).not.toHaveBeenCalled();
});
it("refuses an uploaded source and a mismatched pathname", async () => {
  await expect(token(tokenArgs("wrong"))).rejects.toMatchObject({ status: 400 });
  await test.upload();
  await expect(token(tokenArgs())).rejects.toMatchObject({ status: 409 });
  expect(test.media.issueUploadToken).not.toHaveBeenCalled();
});
it("returns write-once upload constraints for the authorized pathname without a callback", async () => {
  const before = Date.now();
  const response = await token(tokenArgs());
  expect(await response.json()).toMatchObject({
    authorization: {
      urlOptions: {
        allowedContentTypes: ["video/mp4", "video/quicktime", "video/webm"],
        maximumSizeInBytes: 524288000,
        addRandomSuffix: false,
        allowOverwrite: false,
      },
    },
  });
  const options = vi.mocked(handleUploadPresigned).mock.calls[0]?.[0];
  expect(options).not.toHaveProperty("onUploadCompleted");
  if (!options) throw new Error("Missing SDK call");
  const authorized = await options.getSignedToken(
    `preview/workspaces/${test.access.workspaceId}/source-videos/${test.source.id}/original`,
    null,
    true,
  );
  expect(authorized.urlOptions?.validUntil).toBeGreaterThanOrEqual(before + 3600000);
  expect(authorized.urlOptions?.validUntil).toBeLessThanOrEqual(Date.now() + 3600000);
});
it.each([
  { error: new BlobError("private SDK details"), type: "BlobError" },
  {
    error: Object.assign(new Error("private details"), { _tag: "PresignedUploadError" }),
    type: "PresignedUploadError",
  },
])("logs the actual $type without its message when upload authorization fails", async ({ error, type }) => {
  vi.mocked(handleUploadPresigned).mockRejectedValueOnce(error);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(token(tokenArgs())).rejects.toMatchObject({ status: 503 });
    expect(log).toHaveBeenCalledExactlyOnceWith(type);
  } finally {
    log.mockRestore();
  }
});
it("confirms Blob's metadata and starts only the newly inserted job", async () => {
  const response = await confirm(
    args({ intent: "confirm-upload", contentType: "text/plain", sizeBytes: "999", pathname: "untrusted" }),
  );
  expect(response).toMatchObject({ status: 302 });
  expect(await Effect.runPromise(test.references.getSource(test.access, test.source.id))).toMatchObject({
    status: "uploaded",
    contentType: "video/webm",
    sizeBytes: 123,
    blobPathname: `preview/workspaces/${test.access.workspaceId}/source-videos/${test.source.id}/original`,
  });
  await confirm(args({ intent: "confirm-upload" }));
  expect(start).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledWith(expect.any(Function), [
    { workspaceId: test.access.workspaceId, jobId: test.job().id, attempt: 1 },
  ]);
});
it("preserves an accepted upload on repeated confirmation even when Blob reports metadata outside current limits", async () => {
  await confirm(args({ intent: "confirm-upload" }));
  const accepted = await Effect.runPromise(test.references.getSource(test.access, test.source.id));
  vi.mocked(test.media.head)
    .mockClear()
    .mockImplementation((pathname) => Effect.succeed({ pathname, contentType: "text/plain", sizeBytes: 524288001 }));
  const markUploaded = vi.spyOn(test.references, "markUploaded");

  const response = await confirm(args({ intent: "confirm-upload" }));

  expect(response).toBeInstanceOf(Response);
  if (!(response instanceof Response)) throw new Error("Expected a redirect");
  expect(response.headers.get("Location")).toBe(`/jobs/${test.job().id}`);
  expect(await Effect.runPromise(test.references.getSource(test.access, test.source.id))).toEqual(accepted);
  expect(test.media.head).not.toHaveBeenCalled();
  expect(test.media.del).not.toHaveBeenCalled();
  expect(markUploaded).not.toHaveBeenCalled();
  expect(test.jobs.create).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledTimes(1);
  markUploaded.mockRestore();
});
it.each([
  { contentType: "text/plain", sizeBytes: 1 },
  { contentType: "video/mp4", sizeBytes: 524288001 },
])("deletes an invalid upload reported by Blob: $contentType / $sizeBytes", async (metadata) => {
  vi.mocked(test.media.head).mockImplementation((pathname) => Effect.succeed({ pathname, ...metadata }));
  const response = await confirm(args({ intent: "confirm-upload" }));
  expect(response).toMatchObject({
    init: { status: 400 },
    data: { error: expect.stringContaining("upload it again") },
  });
  expect(test.media.del).toHaveBeenCalledExactlyOnceWith(
    `preview/workspaces/${test.access.workspaceId}/source-videos/${test.source.id}/original`,
  );
  expect(test.jobs.create).not.toHaveBeenCalled();
  expect((await Effect.runPromise(test.references.getSource(test.access, test.source.id))).status).toBe(
    "awaiting_upload",
  );
});
it("reports a missing upload without creating a job", async () => {
  vi.mocked(test.media.head).mockReturnValue(Effect.succeed(null));
  expect(await confirm(args({ intent: "confirm-upload" }))).toMatchObject({
    data: { error: expect.stringContaining("missing") },
  });
  expect(test.jobs.create).not.toHaveBeenCalled();
});
it("recovers a completed upload on read without writing and hides the start button if absent", async () => {
  expect(await reference(args())).toMatchObject({ canStart: true, source: { status: "awaiting_upload" } });
  expect(test.media.head).toHaveBeenCalledTimes(1);
  expect(test.jobs.create).not.toHaveBeenCalled();
  expect((await Effect.runPromise(test.references.getSource(test.access, test.source.id))).status).toBe(
    "awaiting_upload",
  );
  vi.mocked(test.media.head).mockReturnValue(Effect.succeed(null));
  expect((await reference(args())).canStart).toBe(false);
});
it.each([
  { error: new Error("private details"), type: "Error" },
  { error: Object.assign(new Error("private details"), { _tag: "WorkflowStartError" }), type: "WorkflowStartError" },
])(
  "logs only $type on start failure, abandons the attempt, and retries with the next attempt",
  async ({ error, type }) => {
    vi.mocked(start).mockRejectedValueOnce(error);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await confirm(args({ intent: "confirm-upload" }));
      expect(log).toHaveBeenCalledExactlyOnceWith(type);
      expect(test.jobs.abandonQueued).toHaveBeenCalledWith(
        test.access,
        test.job().id,
        1,
        expect.objectContaining({ code: "RUN_LOST", retryable: true }),
      );
      await retry(args({ intent: "retry" }));
      expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
        { workspaceId: test.access.workspaceId, jobId: test.job().id, attempt: 2 },
      ]);
    } finally {
      log.mockRestore();
    }
  },
);
it("reconciles only when loading the job page and returns display fields", async () => {
  const response = await job(args());
  expect(test.reconcile).toHaveBeenCalledExactlyOnceWith(test.access, test.job().id);
  expect(response).toMatchObject({
    status: "queued",
    stage: "queued",
    attempts: 1,
    subject: `/references/${test.source.id}`,
  });
  expect(response).not.toHaveProperty("workflowRunId");
  expect(response).not.toHaveProperty("stageOutputs");
});

it("offers analysis for accepted uploads without probing Blob even when upload configuration is missing", async () => {
  await test.upload();
  expect(await reference(args())).toMatchObject({ canStart: true, source: { status: "uploaded" } });
  expect(test.media.head).not.toHaveBeenCalled();
  vi.mocked(test.media.configuration).mockReturnValue(
    Effect.fail(new MediaStoreConfigurationError({ variable: "BLOB_STORE_ID" })),
  );
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await reference(args())).toMatchObject({ uploadConfigured: false, canStart: true });
  expect(log).toHaveBeenCalledExactlyOnceWith("BLOB_STORE_ID");
  log.mockRestore();
});
it("keeps the reference readable when recovery head fails and logs only its tag", async () => {
  vi.mocked(test.media.head).mockReturnValue(
    Effect.fail(new MediaStoreError({ cause: new Error("private backend details") })),
  );
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await reference(args())).toMatchObject({ canStart: false, source: { status: "awaiting_upload" } });
  expect(log).toHaveBeenCalledExactlyOnceWith("MediaStoreError");
  log.mockRestore();
});

it.each(["awaiting_upload", "uploaded"] as const)(
  "shows upload and stand-in notices only when relevant for an %s fixture reference",
  async (status) => {
    if (status === "uploaded") await test.upload();
    await Effect.runPromise(
      test.references.appendAnalysisVersion(test.access, test.source.id, null, {
        schemaVersion: 2,
        origin: "fixture",
        modelId: null,
        promptVersion: null,
        settings: null,
        content: sampleAnalysis,
      }),
    );
    vi.mocked(test.media.configuration).mockReturnValue(
      Effect.fail(new MediaStoreConfigurationError({ variable: "BLOB_STORE_ID" })),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const detail = await reference(args());
      const Stub = createRoutesStub([
        { id: "reference", path: "/references/:sourceVideoId", Component: ReferencePage },
      ]);
      const html = renderToStaticMarkup(
        createElement(Stub, {
          initialEntries: [`/references/${test.source.id}`],
          hydrationData: { loaderData: { reference: detail } },
        }),
      );
      expect(html.includes("This analysis was made before real video analysis was available")).toBe(
        status === "uploaded",
      );
      expect(html).not.toContain("Video upload isn&#x27;t configured in this environment");
    } finally {
      log.mockRestore();
    }
  },
);
