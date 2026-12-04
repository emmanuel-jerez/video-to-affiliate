import { Effect } from "effect";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub, RouterContextProvider } from "react-router";
const state = vi.hoisted(() => ({
  layer: undefined as
    | import("effect").Layer.Layer<
        import("../app/http/route.server").DomainServices | import("../app/domain/video-analyzer").VideoAnalyzer
      >
    | undefined,
}));
vi.mock("../app/domain/layers.server", () => ({
  get domainLayer() {
    return state.layer;
  },
}));
vi.mock("workflow/api", () => ({ start: vi.fn(async () => ({ runId: "started" })) }));
vi.mock("workflow", async (original) => ({
  ...(await original<typeof import("workflow")>()),
  getWorkflowMetadata: () => ({ workflowRunId: "route_run" }),
}));
import { start } from "workflow/api";
import { serializeBrief } from "../app/components/brief-copy";
import { filmingGuide } from "../app/components/filming-guide";
import { accessContext } from "../app/http/access-context";
import { action as createBrief } from "../app/routes/brief-new";
import Job, { loader as loadJob, action as retryJob } from "../app/routes/job";
import BriefPage, { loader as loadBrief, action as regenerateBrief } from "../app/routes/brief";
import { generateBrief } from "../workflows/generate-brief";
import { Products } from "../app/domain/products";
import { References } from "../app/domain/references";
import { Briefs } from "../app/domain/briefs";
import { InvalidContent, NotFound } from "../app/domain/errors";
import { AnalyzerBlockedError } from "../app/domain/video-analyzer";
import { DatabaseError } from "../app/db/database";
import { sampleAnalysis, sampleProductV2 } from "../app/domain/fixtures";
import { briefTestContext } from "./brief-test-layer";
import { briefV3Fixture as briefFixture, productFixture, analysisFixture } from "./domain-fixtures";

let test: Awaited<ReturnType<typeof briefTestContext>>;
const run = <A, E>(effect: Effect.Effect<A, E, import("effect").Layer.Success<typeof test.layer>>) =>
  Effect.runPromise(effect.pipe(Effect.provide(test.layer)));
function args(path: string, values?: Record<string, string>) {
  const context = new RouterContextProvider();
  context.set(accessContext, test.access);
  const url = new URL(path, "http://localhost");
  return {
    context,
    url,
    params: {},
    pattern: path,
    request: new Request(url, values ? { method: "POST", body: new URLSearchParams(values) } : {}),
  };
}
function location(value: unknown) {
  if (!(value instanceof Response)) throw new Error("Expected redirect");
  return value.headers.get("location") ?? "";
}
const submit = () =>
  createBrief(args("/briefs/new", { analysisVersionId: test.analysis.id, productId: test.product.productId }));
const savedBrief = () =>
  run(
    test.briefs.create(test.access, {
      schemaVersion: 3,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      analysisVersionId: test.analysis.id,
      productVersionId: test.product.id,
      options: { closeness: "close" },
      content: briefFixture,
    }),
  );
const regenerate = (brief: Awaited<ReturnType<typeof savedBrief>>, base = brief.id) =>
  regenerateBrief({
    ...args(`/briefs/${brief.briefId}`, { intent: "regenerate", expectedCurrentVersionId: base }),
    params: { briefId: brief.briefId },
  });
beforeEach(async () => {
  test = await briefTestContext();
  state.layer = test.layer;
});
afterEach(async () => {
  await test.runtime.dispose();
  vi.restoreAllMocks();
  vi.mocked(start).mockClear();
});

it("regenerates with the displayed base, its analysis, and the product's current facts", async () => {
  const brief = await savedBrief();
  const currentProduct = await run(
    Effect.gen(function* () {
      return yield* (yield* Products).append(test.access, test.product.productId, test.product.id, {
        schemaVersion: 2,
        origin: "user",
        content: { ...productFixture, name: "Updated facts" },
      });
    }),
  );
  const path = location(await regenerate(brief));
  const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
  expect(job).toMatchObject({
    briefId: brief.briefId,
    briefVersionId: brief.id,
    analysisVersionId: brief.analysisVersionId,
    productVersionId: currentProduct.id,
    idempotencyKey: expect.stringMatching(
      new RegExp(`^regenerate:${brief.briefId}:${brief.id}:${currentProduct.id}:[a-f0-9]{64}$`),
    ),
  });
  expect(path).toBe(`/jobs/${job?.id}`);
  expect(location(await regenerate(brief))).toBe(path);
  expect(start).toHaveBeenCalledTimes(1);
  if (!job) throw new Error("Expected regeneration job");
  await generateBrief({ workspaceId: job.workspaceId, jobId: job.id, attempt: job.attempts });
  expect(await loadJob({ ...args(path), params: { jobId: job.id } })).toMatchObject({
    status: "succeeded",
    result: `/briefs/${brief.briefId}`,
  });
  expect((await run(test.briefs.getCurrent(test.access, brief.briefId))).version).toMatchObject({
    version: 2,
    productVersionId: currentProduct.id,
  });
});

it("offers regeneration only on the current version and posts the displayed base", async () => {
  const brief = await savedBrief();
  await run(
    test.briefs.append(test.access, brief.briefId, brief.id, {
      schemaVersion: 3,
      origin: "user_edit",
      modelId: null,
      promptVersion: null,
      settings: null,
      analysisVersionId: brief.analysisVersionId,
      productVersionId: brief.productVersionId,
      options: brief.options,
      content: briefFixture,
    }),
  );
  for (const query of ["", "?version=1"]) {
    const path = `/briefs/${brief.briefId}${query}`;
    const loaded = await loadBrief({ ...args(path), params: { briefId: brief.briefId } });
    const Stub = createRoutesStub([{ id: "brief", path: "/briefs/:briefId", Component: BriefPage }]);
    const html = renderToStaticMarkup(
      createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { brief: loaded } } }),
    );
    if (loaded.isHistorical) expect(html).not.toContain("Generate again with AI");
    else {
      expect(html).toContain('name="expectedCurrentVersionId"');
      expect(html).toContain(`value="${loaded.version.id}"`);
      expect(html).toContain("Generate again with AI");
      expect(html).toContain("keeps earlier versions in history");
    }
  }
});

it("returns conflict UI without creating or starting a job when the displayed base changed", async () => {
  const brief = await savedBrief();
  await run(
    test.briefs.append(test.access, brief.briefId, brief.id, {
      schemaVersion: 3,
      origin: "user_edit",
      modelId: null,
      promptVersion: null,
      settings: null,
      analysisVersionId: brief.analysisVersionId,
      productVersionId: brief.productVersionId,
      options: brief.options,
      content: briefFixture,
    }),
  );
  const conflict = await regenerate(brief);
  expect(conflict).toMatchObject({
    init: { status: 409 },
    data: { error: expect.stringContaining("The brief changed") },
  });
  expect(test.jobs.create).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  const path = `/briefs/${brief.briefId}`;
  const loaded = await loadBrief({ ...args(path), params: { briefId: brief.briefId } });
  const Stub = createRoutesStub([{ id: "brief", path: "/briefs/:briefId", Component: BriefPage }]);
  if (conflict instanceof Response) throw new Error("Expected conflict data");
  const html = renderToStaticMarkup(
    createElement(Stub, {
      initialEntries: [path],
      hydrationData: {
        loaderData: { brief: loaded },
        actionData: { brief: conflict.data },
      },
    }),
  );
  expect(html).toContain('role="alert"');
  expect(html).toContain("Reload current brief</a>");
});

it("keeps an archived product's brief visible and explains that regeneration needs restoration", async () => {
  const brief = await savedBrief();
  const products = await run(Products);
  // Archived products keep their saved versions, but getCurrent excludes their head.
  vi.spyOn(products, "getCurrent").mockReturnValue(Effect.fail(new NotFound()));
  const result = await regenerate(brief);
  expect(result).toMatchObject({
    init: { status: 409 },
    data: { error: expect.stringContaining("The product is archived.") },
  });
  expect(await run(test.jobs.latestForBrief(test.access, brief.briefId))).toBeNull();
  expect(start).not.toHaveBeenCalled();
  const path = `/briefs/${brief.briefId}`;
  const loaded = await loadBrief({ ...args(path), params: { briefId: brief.briefId } });
  expect(loaded.product.id).toBe(brief.productVersionId);
  const Stub = createRoutesStub([{ id: "brief", path: "/briefs/:briefId", Component: BriefPage }]);
  if (result instanceof Response) throw new Error("Expected archive error data");
  const html = renderToStaticMarkup(
    createElement(Stub, {
      initialEntries: [path],
      hydrationData: {
        loaderData: { brief: loaded },
        actionData: { brief: result.data },
      },
    }),
  );
  expect(html).toContain('role="alert"');
  expect(html).toContain("It must be restored before generating again.");
  expect(html).toContain("There is no restore option in the app yet.");
  expect(html).not.toContain("Reload current brief</a>");
});

it.each([
  ["getVersion", new NotFound(), 404],
  ["getCurrent", new DatabaseError({ message: "Database unavailable" }), 503],
] as const)("preserves the HTTP error for %s failure %s", async (method, error, status) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const brief = await savedBrief();
  const products = await run(Products);
  switch (method) {
    case "getVersion":
      vi.spyOn(products, method).mockReturnValue(Effect.fail(error));
      break;
    case "getCurrent":
      vi.spyOn(products, method).mockReturnValue(Effect.fail(error));
      break;
    default:
      throw method satisfies never;
  }
  await expect(regenerate(brief)).rejects.toMatchObject({ status });
  expect(await run(test.jobs.latestForBrief(test.access, brief.briefId))).toBeNull();
  expect(start).not.toHaveBeenCalled();
});

it.each([false, true])(
  "returns an active regeneration even after product facts change (running: %s)",
  async (running) => {
    const brief = await savedBrief();
    const path = location(await regenerate(brief));
    const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
    if (!job) throw new Error("Expected regeneration job");
    if (running) await run(test.jobs.claim({ workspaceId: job.workspaceId, jobId: job.id, runId: "active" }, 1));
    await run(
      Effect.gen(function* () {
        yield* (yield* Products).append(test.access, test.product.productId, test.product.id, {
          schemaVersion: 2,
          origin: "user",
          content: { ...productFixture, name: "Changed during generation" },
        });
      }),
    );
    expect(location(await regenerate(brief))).toBe(path);
    expect(start).toHaveBeenCalledTimes(1);
  },
);

it.each(["BRIEF_BLOCKED", "INVALID_CONTENT", "NOT_FOUND"])(
  "reuses a final regeneration failure for %s",
  async (code) => {
    const brief = await savedBrief();
    const path = location(await regenerate(brief));
    const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
    if (!job) throw new Error("Expected regeneration job");
    const ref = { workspaceId: job.workspaceId, jobId: job.id, runId: "failed" };
    await run(test.jobs.claim(ref, 1));
    await run(test.jobs.fail(ref, { code, message: "Choose different inputs.", retryable: false }));
    expect(location(await regenerate(brief))).toBe(path);
    expect(start).toHaveBeenCalledTimes(1);
  },
);

it.each([
  [new InvalidContent({ message: "Invalid inputs" }), "The brief input is invalid."],
  [new NotFound(), "The brief inputs or job could not be found."],
  [new AnalyzerBlockedError({}), "The provider blocked this brief."],
] as const)("shows regeneration failure %s with only available actions", async (error, message) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const brief = await savedBrief();
  const path = location(await regenerate(brief));
  const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
  if (!job) throw new Error("Expected regeneration job");
  switch (error._tag) {
    case "InvalidContent":
      vi.mocked(test.jobs.recordStage).mockReturnValue(Effect.fail(error));
      break;
    case "NotFound": {
      const products = await run(Products);
      vi.spyOn(products, "getVersion").mockReturnValue(Effect.fail(error));
      break;
    }
    case "AnalyzerBlockedError":
      vi.mocked(test.analyzer.getInteraction).mockReturnValue(Effect.fail(error));
      break;
    default:
      throw error satisfies never;
  }
  await expect(generateBrief({ workspaceId: job.workspaceId, jobId: job.id, attempt: 1 })).rejects.toThrow(message);
  const loaded = await loadJob({ ...args(path), params: { jobId: job.id } });
  expect(loaded).toMatchObject({
    status: "failed",
    canRetry: false,
    subject: `/briefs/${brief.briefId}`,
    error: { message },
  });
  const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: Job }]);
  const html = renderToStaticMarkup(
    createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { job: loaded } } }),
  );
  expect(html).toContain(`role="alert">${message}</p>`);
  expect(html).toContain(`href="/briefs/${brief.briefId}"`);
  expect(html).not.toContain("Choose different inputs");
  expect(html).not.toContain("new brief page");
  expect(html).not.toContain("Choose a different reference analysis or product");
  expect(html).not.toContain('value="retry"');
});

it("makes a new regeneration request after the requester left and reuses it on resubmission", async () => {
  const brief = await savedBrief();
  await regenerate(brief);
  const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
  if (!job) throw new Error("Expected regeneration job");
  const ref = { workspaceId: job.workspaceId, jobId: job.id, runId: "left" };
  await run(test.jobs.claim(ref, 1));
  await run(test.jobs.fail(ref, { code: "REQUESTER_NOT_MEMBER", message: "Requester left", retryable: false }));
  const next = location(await regenerate(brief));
  expect(next).not.toBe(`/jobs/${job.id}`);
  expect(await run(test.jobs.latestForBrief(test.access, brief.briefId))).toMatchObject({
    idempotencyKey: expect.stringMatching(
      new RegExp(`^regenerate:${brief.briefId}:${brief.id}:${brief.productVersionId}:[a-f0-9]{64}:after:${job.id}$`),
    ),
  });
  expect(location(await regenerate(brief))).toBe(next);
  expect(start).toHaveBeenCalledTimes(2);
});

it("abandons a regeneration immediately when starting its workflow fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(start).mockRejectedValueOnce(new Error("start failed"));
  const brief = await savedBrief();
  const path = location(await regenerate(brief));
  const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
  expect(job).toMatchObject({ status: "failed", error: { code: "RUN_LOST", retryable: true } });
  expect(location(await regenerate(brief))).toBe(path);
  expect(start).toHaveBeenCalledTimes(1);
});

it("links a conflicted regeneration back to the brief and offers no retry", async () => {
  const brief = await savedBrief();
  const path = location(await regenerate(brief));
  const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
  if (!job) throw new Error("Expected regeneration job");
  await run(
    test.briefs.append(test.access, brief.briefId, brief.id, {
      schemaVersion: 3,
      origin: "user_edit",
      modelId: null,
      promptVersion: null,
      settings: null,
      analysisVersionId: brief.analysisVersionId,
      productVersionId: brief.productVersionId,
      options: brief.options,
      content: briefFixture,
    }),
  );
  await expect(generateBrief({ workspaceId: job.workspaceId, jobId: job.id, attempt: 1 })).rejects.toThrow(
    "The brief changed",
  );
  const loaded = await loadJob({ ...args(path), params: { jobId: job.id } });
  expect(loaded).toMatchObject({ canRetry: false, subject: `/briefs/${brief.briefId}` });
  const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: Job }]);
  const html = renderToStaticMarkup(
    createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { job: loaded } } }),
  );
  expect(html).toContain("Return to the brief to generate again</a>");
  expect(html).not.toContain('value="retry"');
  expect(test.analyzer.startBriefInteraction).not.toHaveBeenCalled();
});

it("keeps the exact sample pair synchronous and labeled as a fixture, without starting Gemini", async () => {
  const { product, analysis } = await run(
    Effect.gen(function* () {
      const products = yield* Products;
      const references = yield* References;
      const product = yield* products.create(test.access, {
        schemaVersion: 2,
        origin: "fixture",
        content: sampleProductV2,
      });
      const source = yield* references.createSource(test.access, { title: "Sample reference" });
      const analysis = yield* references.appendAnalysisVersion(test.access, source.id, null, {
        schemaVersion: 2,
        origin: "fixture",
        modelId: null,
        promptVersion: null,
        settings: null,
        content: sampleAnalysis,
      });
      return { product, analysis };
    }),
  );
  const path = location(
    await createBrief(
      args("/briefs/new", {
        analysisVersionId: analysis.id,
        productId: product.productId,
        adCode: "SAMPLE-1",
        creatorType: "Retainer",
        offer: "Sample wording",
      }),
    ),
  );
  expect(path).toMatch(/^\/briefs\//);
  const saved = await run(
    Effect.gen(function* () {
      const briefs = yield* Briefs;
      return yield* briefs.listCurrent(test.access, 10);
    }),
  );
  expect(saved[0]?.version).toMatchObject({
    origin: "fixture",
    modelId: null,
    schemaVersion: 3,
    content: { beats: expect.any(Array), adCode: "SAMPLE-1", creatorType: "Retainer", offer: "Sample wording" },
  });
  expect(start).not.toHaveBeenCalled();
});

it("queues other pairs once, redirects repeats to the job, and displays its resulting brief link", async () => {
  const first = location(await submit());
  const job = await run(test.jobs.latestForBriefInputs(test.access, test.analysis.id, test.product.id));
  if (!job) throw new Error("Expected brief job");
  expect(first).toBe(`/jobs/${job.id}`);
  expect(job.idempotencyKey).toBe(`brief:${test.analysis.id}:${test.product.id}`);
  expect(location(await submit())).toBe(first);
  expect(start).toHaveBeenCalledExactlyOnceWith(generateBrief, [
    { workspaceId: test.access.workspaceId, jobId: job.id, attempt: 1 },
  ]);
  const route = { ...args(first), params: { jobId: job.id } };
  expect(await loadJob(route)).toMatchObject({
    kind: "Brief generation",
    status: "queued",
    canRetry: false,
    result: null,
  });
  await generateBrief({ workspaceId: job.workspaceId, jobId: job.id, attempt: 1 });
  const loaded = await loadJob(route);
  expect(loaded).toMatchObject({ status: "succeeded", result: expect.stringMatching(/^\/briefs\//) });
  const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: Job }]);
  const html = renderToStaticMarkup(
    createElement(Stub, { initialEntries: [first], hydrationData: { loaderData: { job: loaded } } }),
  );
  expect(html).toContain(`href="${loaded.result}"`);
  expect(html).toContain("View result");
  expect(html).not.toContain("route_run");
  const briefPath = loaded.result ?? "";
  const loadedBrief = await loadBrief({ ...args(briefPath), params: { briefId: briefPath.split("/").at(-1) ?? "" } });
  const BriefStub = createRoutesStub([{ id: "brief", path: "/briefs/:briefId", Component: BriefPage }]);
  const briefHtml = renderToStaticMarkup(
    createElement(BriefStub, { initialEntries: [briefPath], hydrationData: { loaderData: { brief: loadedBrief } } }),
  );
  expect(briefHtml).toContain(
    "AI brief — check product facts, claims, shots and suggested lines before sharing with creators.",
  );
  expect(location(await submit())).toBe(first);
  expect(start).toHaveBeenCalledTimes(1);
});

it("offers Retry for a retryable brief failure and starts the new attempt", async () => {
  const job = await test.createJob();
  const ref = { workspaceId: job.workspaceId, jobId: job.id, runId: "old" };
  await run(test.jobs.claim(ref, 1));
  await run(test.jobs.fail(ref, { code: "BRIEF_FAILED", message: "Please retry.", retryable: true }));
  const path = `/jobs/${job.id}`;
  const route = { ...args(path), params: { jobId: job.id } };
  const loaded = await loadJob(route);
  expect(loaded).toMatchObject({ canRetry: true, error: { message: "Please retry." } });
  const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: Job }]);
  const html = renderToStaticMarkup(
    createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { job: loaded } } }),
  );
  expect(html).toContain('value="retry"');
  expect(html).toContain("Retry</button>");
  expect(location(await retryJob({ ...args(path, { intent: "retry" }), params: route.params }))).toBe(path);
  expect(start).toHaveBeenCalledWith(generateBrief, [{ workspaceId: job.workspaceId, jobId: job.id, attempt: 2 }]);
});

it.each(["BRIEF_BLOCKED", "INVALID_CONTENT", "NOT_FOUND", "UNKNOWN_FINAL_ERROR"])(
  "keeps final %s failures on the failed job without starting another generation",
  async (code) => {
    const job = await test.createJob();
    const ref = { workspaceId: job.workspaceId, jobId: job.id, runId: "final" };
    await run(test.jobs.claim(ref, 1));
    await run(test.jobs.fail(ref, { code, message: "Choose different inputs.", retryable: false }));
    const path = `/jobs/${job.id}`;
    expect(location(await submit())).toBe(path);
    expect(location(await submit())).toBe(path);
    const loaded = await loadJob({ ...args(path), params: { jobId: job.id } });
    expect(loaded).toMatchObject({ canRetry: false });
    const Stub = createRoutesStub([{ id: "job", path: "/jobs/:jobId", Component: Job }]);
    const html = renderToStaticMarkup(
      createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { job: loaded } } }),
    );
    expect(html).toContain('href="/briefs/new"');
    expect(html).toContain("Choose different inputs</a>");
    expect(html).not.toContain('value="retry"');
    expect((await run(test.jobs.latestForBriefInputs(test.access, test.analysis.id, test.product.id)))?.id).toBe(
      job.id,
    );
    expect(start).not.toHaveBeenCalled();
  },
);

it("uses a new key after a requester membership failure and reuses that request on another submission", async () => {
  const job = await test.createJob();
  const ref = { workspaceId: job.workspaceId, jobId: job.id, runId: "blocked" };
  await run(test.jobs.claim(ref, 1));
  await run(test.jobs.fail(ref, { code: "REQUESTER_NOT_MEMBER", message: "Requester left.", retryable: false }));
  expect(await loadJob({ ...args(`/jobs/${job.id}`), params: { jobId: job.id } })).toMatchObject({ canRetry: false });
  const next = location(await submit());
  expect(next).not.toBe(`/jobs/${job.id}`);
  const latest = await run(test.jobs.latestForBriefInputs(test.access, test.analysis.id, test.product.id));
  expect(latest).toMatchObject({ idempotencyKey: `brief:${test.analysis.id}:${test.product.id}:after:${job.id}` });
  expect(location(await submit())).toBe(next);
  expect(start).toHaveBeenCalledTimes(1);
});

it("abandons a new queued attempt immediately when Workflow start throws, exposing Retry", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(start).mockRejectedValueOnce(new Error("private backend message"));
  await submit();
  const job = await run(test.jobs.latestForBriefInputs(test.access, test.analysis.id, test.product.id));
  if (!job) throw new Error("Expected brief job");
  expect(await loadJob({ ...args(`/jobs/${job.id}`), params: { jobId: job.id } })).toMatchObject({
    status: "failed",
    canRetry: true,
    error: { message: "Processing could not start. Please retry." },
  });
  expect(location(await submit())).toBe(`/jobs/${job.id}`);
  expect(start).toHaveBeenCalledTimes(1);
});

it("rejects cross-workspace selections and job reads", async () => {
  const context = new RouterContextProvider();
  context.set(accessContext, { ...test.access, workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  await expect(
    createBrief({
      ...args("/briefs/new", { analysisVersionId: test.analysis.id, productId: test.product.productId }),
      context,
    }),
  ).rejects.toMatchObject({ status: 404 });
  const job = await test.createJob();
  await expect(loadJob({ ...args(`/jobs/${job.id}`), context, params: { jobId: job.id } })).rejects.toMatchObject({
    status: 404,
  });
  expect(start).not.toHaveBeenCalled();
});

it("carries per-brief options through the job, provider and stored v3 result", async () => {
  const values = {
    analysisVersionId: test.analysis.id,
    productId: test.product.productId,
    adCode: "EG-051",
    creatorType: "Retainer",
    offer: "67% off | special\nwording",
    allowOnScreenText: "on",
  };
  const path = location(await createBrief(args("/briefs/new", values)));
  const job = await run(test.jobs.latestForBriefInputs(test.access, test.analysis.id, test.product.id));
  if (!job) throw new Error("Expected brief job");
  const options = {
    closeness: "close",
    adCode: values.adCode,
    creatorType: values.creatorType,
    offer: values.offer,
    allowOnScreenText: true,
  };
  expect(job.options).toEqual(options);
  // First-generation repeats keep the pair's existing job, even with different choices.
  expect(location(await createBrief(args("/briefs/new", { ...values, offer: "Different offer" })))).toBe(path);
  await generateBrief({ workspaceId: job.workspaceId, jobId: job.id, attempt: 1 });
  expect(test.analyzer.startBriefInteraction).toHaveBeenCalledWith(
    test.analysis.content,
    test.product.content,
    expect.any(Object),
    options,
  );
  const done = await run(test.jobs.get(test.access, job.id));
  if (!done.resultBriefVersionId) throw new Error("Expected saved brief");
  const result = await run(test.briefs.getVersion(test.access, done.resultBriefVersionId));
  expect(result).toMatchObject({
    schemaVersion: 3,
    options: { closeness: "close", offer: values.offer, allowOnScreenText: true },
    content: { adCode: "EG-051", creatorType: "Retainer", offer: values.offer },
  });
  const loaded = await loadBrief({ ...args(`/briefs/${result.briefId}`), params: { briefId: result.briefId } });
  expect(loaded.exampleUrl).toBeNull();
  expect(loaded).not.toHaveProperty("source");
});

it("deduplicates settled regeneration choices and starts new jobs for changed options", async () => {
  const brief = await savedBrief();
  const post = (offer: string, allowOnScreenText: boolean) =>
    regenerateBrief({
      ...args(`/briefs/${brief.briefId}`, {
        intent: "regenerate",
        expectedCurrentVersionId: brief.id,
        offer,
        ...(allowOnScreenText ? { allowOnScreenText: "on" } : {}),
      }),
      params: { briefId: brief.briefId },
    });
  const failLatest = async () => {
    const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
    if (!job) throw new Error("Expected regeneration job");
    const ref = { workspaceId: job.workspaceId, jobId: job.id, runId: crypto.randomUUID() };
    await run(test.jobs.claim(ref, 1));
    await run(test.jobs.fail(ref, { code: "BRIEF_BLOCKED", message: "Blocked", retryable: false }));
  };
  const first = location(await post("67% off", false));
  expect(location(await post("67% off", false))).toBe(first);
  await failLatest();
  const second = location(await post("66% off", false));
  expect(second).not.toBe(first);
  await failLatest();
  const third = location(await post("66% off", true));
  expect(third).not.toBe(second);
  expect(location(await post("66% off", true))).toBe(third);
  await failLatest();
  // Returning to an earlier choice reuses its settled job.
  expect(location(await post("67% off", false))).toBe(first);
  expect(start).toHaveBeenCalledTimes(3);
});

it("loads the recorded reference URL and pre-fills regeneration from content and saved options", async () => {
  const { source, analysis } = await run(
    Effect.gen(function* () {
      const references = yield* References;
      const source = yield* references.createSource(test.access, {
        title: "Linked reference",
        sourceUrl: "https://example.com/video?x=1&y=2",
      });
      const analysis = yield* references.appendAnalysisVersion(test.access, source.id, null, {
        schemaVersion: 2,
        origin: "fixture",
        modelId: null,
        promptVersion: null,
        settings: null,
        content: analysisFixture,
      });
      return { source, analysis };
    }),
  );
  const version = await run(
    test.briefs.create(test.access, {
      schemaVersion: 3,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      analysisVersionId: analysis.id,
      productVersionId: test.product.id,
      options: { closeness: "close", offer: "Older option", allowOnScreenText: true },
      content: { ...briefFixture, offer: "67% off", adCode: "EG-051", creatorType: "Retainer" },
    }),
  );
  const path = `/briefs/${version.briefId}`;
  const loaded = await loadBrief({ ...args(path), params: { briefId: version.briefId } });
  expect(loaded.exampleUrl).toBe(source.sourceUrl);
  expect(loaded).not.toHaveProperty("source");
  expect(loaded.version.content).not.toHaveProperty("sourceUrl");
  const Stub = createRoutesStub([{ id: "brief", path: "/briefs/:briefId", Component: BriefPage }]);
  const html = renderToStaticMarkup(
    createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { brief: loaded } } }),
  );
  expect(html).toContain("EXAMPLE LINK:");
  expect(html).toMatch(/<textarea[^>]*name="offer"[^>]*>67% off<\/textarea>/u);
  expect(html).toMatch(/<input[^>]*name="allowOnScreenText"[^>]*checked=""/u);
});

it.each(["javascript:alert(1)", "data:text/html,example", "ftp://example.com/video"])(
  "omits an unsupported stored reference URL from the page and both copies: %s",
  async (sourceUrl) => {
    const version = await savedBrief();
    const references = await run(References);
    vi.spyOn(references, "getSourceForAnalysisVersion").mockReturnValue(Effect.succeed({ ...test.source, sourceUrl }));
    const path = `/briefs/${version.briefId}`;
    const loaded = await loadBrief({ ...args(path), params: { briefId: version.briefId } });
    expect(loaded.exampleUrl).toBeNull();
    const Stub = createRoutesStub([{ id: "brief", path: "/briefs/:briefId", Component: BriefPage }]);
    const html = renderToStaticMarkup(
      createElement(Stub, { initialEntries: [path], hydrationData: { loaderData: { brief: loaded } } }),
    );
    const copy = serializeBrief(loaded.version.content, filmingGuide, null, null, loaded.exampleUrl);
    for (const document of [html, copy.html, copy.text]) {
      expect(document).not.toContain("EXAMPLE LINK:");
      expect(document).not.toContain(sourceUrl);
    }
  },
);

it.each(["queued", "running"] as const)(
  "returns a %s regeneration when another submission changes its options",
  async (status) => {
    const brief = await savedBrief();
    const path = location(await regenerate(brief));
    const job = await run(test.jobs.latestForBrief(test.access, brief.briefId));
    if (!job) throw new Error("Expected regeneration job");
    switch (status) {
      case "queued":
        break;
      case "running":
        await run(test.jobs.claim({ workspaceId: job.workspaceId, jobId: job.id, runId: crypto.randomUUID() }, 1));
        break;
      default:
        throw status satisfies never;
    }
    const next = await regenerateBrief({
      ...args(`/briefs/${brief.briefId}`, {
        intent: "regenerate",
        expectedCurrentVersionId: brief.id,
        offer: "Different offer",
        allowOnScreenText: "on",
      }),
      params: { briefId: brief.briefId },
    });
    expect(location(next)).toBe(path);
    const invalidOptions = await regenerateBrief({
      ...args(`/briefs/${brief.briefId}`, {
        intent: "regenerate",
        expectedCurrentVersionId: brief.id,
        offer: "bad\u0000offer",
      }),
      params: { briefId: brief.briefId },
    });
    expect(location(invalidOptions)).toBe(path);
    expect(test.jobs.create).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  },
);
