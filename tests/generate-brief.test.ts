import { Effect } from "effect";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  now: 0,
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
vi.mock("workflow", async (original) => ({
  ...(await original<typeof import("workflow")>()),
  getWorkflowMetadata: () => ({ workflowRunId: "run_brief" }),
  sleep: vi.fn(async (ms: number) => {
    state.now += ms;
  }),
}));
import { FatalError, RetryableError } from "workflow";
import { generateBrief } from "../workflows/generate-brief";
import { runBriefStep } from "../workflows/generate-brief-step-logic";
import {
  inspectBrief,
  startBriefGeneration,
  checkBriefInteraction,
  parseGeneratedBrief,
} from "../workflows/generate-brief-logic";
import {
  AnalyzerBlockedError,
  AnalyzerConfigurationError,
  AnalyzerQuotaError,
  AnalyzerRequestError,
  AnalyzerTransientError,
  AnalyzerTruncatedError,
  AnalysisOutputError,
} from "../app/domain/video-analyzer";
import { StaleJobRun, RequesterNotMember } from "../app/domain/errors";
import { briefV3Fixture as briefFixture } from "./domain-fixtures";
import { DatabaseError } from "../app/db/database";
import { briefTestContext } from "./brief-test-layer";

let test: Awaited<ReturnType<typeof briefTestContext>>;
let job: Awaited<ReturnType<typeof test.createJob>>;
const ref = () => ({ workspaceId: job.workspaceId, jobId: job.id, attempt: job.attempts, runId: "run_brief" });
const run = <A, E>(effect: Effect.Effect<A, E, import("effect").Layer.Success<typeof test.layer>>) =>
  Effect.runPromise(effect.pipe(Effect.provide(test.layer)));
beforeEach(async () => {
  test = await briefTestContext();
  state.layer = test.layer;
  state.now = 0;
  vi.spyOn(Date, "now").mockImplementation(() => state.now);
  vi.spyOn(console, "error").mockImplementation(() => {});
  job = await test.createJob();
});
afterEach(async () => {
  await test.runtime.dispose();
  vi.restoreAllMocks();
});

it("generates v2 AI output with fixed input snapshots, owned stages and provenance", async () => {
  await generateBrief(ref());
  const saved = await run(test.jobs.get(test.access, job.id));
  expect(saved).toMatchObject({
    status: "succeeded",
    briefId: null,
    stageOutputs: {
      inputs: {
        runId: "run_brief",
        attempt: 1,
        value: {
          analysisVersionId: test.analysis.id,
          productVersionId: test.product.id,
          expectedCurrentVersionId: null,
        },
      },
      generate: { runId: "run_brief", attempt: 1, value: { id: "brief-interaction-1" } },
    },
  });
  if (saved.kind !== "generate_brief" || !saved.resultBriefVersionId) throw new Error("Expected brief result");
  const result = await run(test.briefs.getVersion(test.access, saved.resultBriefVersionId));
  expect(result).toMatchObject({
    schemaVersion: 3,
    origin: "ai",
    modelId: "gemini-test",
    promptVersion: expect.any(String),
    settings: { background: true, maxOutputTokens: 24576 },
    analysisVersionId: test.analysis.id,
    productVersionId: test.product.id,
    content: { beats: [{ id: "beat-1" }] },
  });
  expect(test.jobs.completeBrief).toHaveBeenCalledWith(ref(), null, expect.any(Object));
  await generateBrief(ref());
  expect(test.analyzer.startBriefInteraction).toHaveBeenCalledTimes(1);
});

const regeneration = async () => {
  const input = {
    schemaVersion: 3 as const,
    origin: "fixture" as const,
    modelId: null,
    promptVersion: null,
    settings: null,
    analysisVersionId: test.analysis.id,
    productVersionId: test.product.id,
    options: { closeness: "close" as const },
    content: briefFixture,
  };
  const brief = await run(test.briefs.create(test.access, input));
  job = (
    await run(
      test.jobs.create(test.access, {
        kind: "generate_brief",
        analysisVersionId: test.analysis.id,
        productVersionId: test.product.id,
        briefId: brief.briefId,
        briefVersionId: brief.id,
        idempotencyKey: "regenerate",
      }),
    )
  ).job;
  return { brief, input };
};

it("regenerates onto the job's request-time base and preserves the earlier version", async () => {
  const { brief } = await regeneration();
  await generateBrief(ref());
  const current = await run(test.briefs.getCurrent(test.access, brief.briefId));
  expect(current.version).toMatchObject({ version: 2, origin: "ai" });
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "succeeded",
    briefVersionId: brief.id,
    stageOutputs: { inputs: { value: { expectedCurrentVersionId: brief.id } } },
  });
  expect(test.jobs.completeBrief).toHaveBeenCalledWith(ref(), brief.id, expect.any(Object));
  expect(await run(test.briefs.getVersion(test.access, brief.id))).toMatchObject({ version: 1 });
});

it.each([false, true])(
  "fails a stale regeneration before paying Gemini, including inspect replay: %s",
  async (replay) => {
    const { brief, input } = await regeneration();
    if (replay) {
      await run(test.jobs.claim(ref(), 1));
      await run(inspectBrief(ref()));
    }
    const edit = await run(test.briefs.append(test.access, brief.briefId, brief.id, input));
    await expect(generateBrief(ref())).rejects.toBeInstanceOf(FatalError);
    expect(test.analyzer.startBriefInteraction).not.toHaveBeenCalled();
    expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
      status: "failed",
      error: { code: "VERSION_CONFLICT", retryable: false },
    });
    expect((await run(test.briefs.getCurrent(test.access, brief.briefId))).version.id).toBe(edit.id);
  },
);

it("makes a conflict after the paid call final and preserves the edit", async () => {
  const { brief, input } = await regeneration();
  vi.mocked(test.analyzer.startBriefInteraction).mockImplementation(() =>
    Effect.gen(function* () {
      yield* test.briefs.append(test.access, brief.briefId, brief.id, input).pipe(Effect.orDie);
      return "brief-interaction-1";
    }),
  );
  await expect(generateBrief(ref())).rejects.toBeInstanceOf(FatalError);
  expect(test.analyzer.startBriefInteraction).toHaveBeenCalledTimes(1);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "failed",
    error: { code: "VERSION_CONFLICT", retryable: false },
  });
  expect((await run(test.briefs.getCurrent(test.access, brief.briefId))).version).toMatchObject({
    version: 2,
    origin: "fixture",
  });
});

it("reuses paid generation and parsed output only within the owning run and attempt", async () => {
  await run(test.jobs.claim(ref(), 1));
  await run(inspectBrief(ref()));
  await run(startBriefGeneration(ref()));
  await run(startBriefGeneration(ref()));
  await run(checkBriefInteraction(ref(), "brief-interaction-1"));
  await run(parseGeneratedBrief(ref()));
  expect(await run(parseGeneratedBrief(ref()))).toMatchObject({ origin: "ai" });
  expect(test.analyzer.startBriefInteraction).toHaveBeenCalledTimes(1);
  await run(test.jobs.fail(ref(), { code: "TEST", message: "Retry", retryable: true }));
  job = await run(test.jobs.retry(test.access, job.id));
  await generateBrief(ref());
  expect(test.analyzer.startBriefInteraction).toHaveBeenCalledTimes(2);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "succeeded",
    stageOutputs: { inputs: { attempt: 2 }, generate: { attempt: 2 }, parse: { attempt: 2 } },
  });
});

it("does not reuse another run's stage even when its attempt number matches", async () => {
  await run(test.jobs.claim(ref(), 1));
  await run(inspectBrief(ref()));
  const settings = await run(test.analyzer.briefSettings(1));
  await run(
    test.jobs.recordStage(ref(), "generate", {
      runId: "different-run",
      attempt: 1,
      value: { id: "expired-interaction", settings, promptVersion: "old-prompt" },
    }),
  );
  await generateBrief(ref());
  expect(test.analyzer.startBriefInteraction).toHaveBeenCalledTimes(1);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "succeeded",
    stageOutputs: { generate: { runId: "run_brief", value: { id: "brief-interaction-1" } } },
  });
});

it("saves the paid handle without another access lookup after the provider accepts it", async () => {
  await run(test.jobs.claim(ref(), 1));
  await run(inspectBrief(ref()));
  vi.mocked(test.analyzer.startBriefInteraction).mockImplementation(() =>
    Effect.sync(() => {
      vi.mocked(test.jobs.requesterAccess).mockReturnValue(Effect.fail(new RequesterNotMember()));
      return "accepted-interaction";
    }),
  );
  expect(await run(startBriefGeneration(ref()))).toBe("accepted-interaction");
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    stageOutputs: { generate: { value: { id: "accepted-interaction" } } },
  });
});

it("treats a mismatched provider interaction as a retryable protocol failure", async () => {
  vi.mocked(test.analyzer.getInteraction).mockReturnValue(
    Effect.succeed({ id: "another-interaction", status: "completed", text: "private text" }),
  );
  await expect(generateBrief(ref())).rejects.toBeInstanceOf(FatalError);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "failed",
    error: { code: "BRIEF_FAILED", retryable: true },
  });
});

it.each([
  [new AnalyzerConfigurationError({ variable: "GEMINI_API_KEY" }), "ANALYZER_UNCONFIGURED", true],
  [new AnalyzerQuotaError(), "ANALYZER_QUOTA", true],
  [new AnalyzerBlockedError({}), "BRIEF_BLOCKED", false],
  [new AnalyzerRequestError({ status: 401 }), "ANALYZER_UNCONFIGURED", true],
  [new AnalyzerRequestError({ status: 400 }), "ANALYZER_REQUEST_FAILED", true],
  [new AnalyzerTruncatedError({}), "BRIEF_FAILED", true],
  [new AnalysisOutputError({ paths: ["status"] }), "BRIEF_FAILED", true],
  [new RequesterNotMember(), "REQUESTER_NOT_MEMBER", false],
] as const)("settles %s safely before crossing a step boundary", async (error, code, retryable) => {
  switch (error._tag) {
    case "RequesterNotMember":
      vi.mocked(test.jobs.requesterAccess).mockReturnValue(Effect.fail(error));
      break;
    case "AnalyzerConfigurationError":
    case "AnalyzerQuotaError":
    case "AnalyzerBlockedError":
    case "AnalyzerRequestError":
    case "AnalyzerTruncatedError":
    case "AnalysisOutputError":
      vi.mocked(test.analyzer.getInteraction).mockReturnValue(Effect.fail(error));
      break;
    default:
      throw error satisfies never;
  }
  await expect(generateBrief(ref())).rejects.toBeInstanceOf(FatalError);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({ status: "failed", error: { code, retryable } });
});

it.each(["claim", "requesterAccess", "recordStage", "completeBrief"] as const)(
  "ends a stale run at %s without failing the job",
  async (method) => {
    vi.mocked(test.jobs[method]).mockReturnValue(Effect.fail(new StaleJobRun()));
    await generateBrief(ref());
    expect(test.jobs.fail).not.toHaveBeenCalled();
  },
);

it("honors transient retry delays inside a step without failing the job", async () => {
  await expect(
    runBriefStep(ref(), Effect.fail(new AnalyzerTransientError({ reason: "http", retryAfterSeconds: 4 }))),
  ).rejects.toBeInstanceOf(RetryableError);
  expect(test.jobs.fail).not.toHaveBeenCalled();
});

it("uses the final fail step when an error escapes after claim", async () => {
  vi.mocked(test.jobs.recordStage).mockReturnValue(Effect.fail(new DatabaseError({ message: "do not log" })));
  await expect(generateBrief(ref())).rejects.toThrow("temporarily unavailable");
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "failed",
    error: { code: "PROCESSING_FAILED", retryable: true },
  });
});

it("bounds polling and makes timeout retryable", async () => {
  vi.mocked(test.analyzer.getInteraction).mockReturnValue(
    Effect.succeed({ id: "brief-interaction-1", status: "in_progress", text: null }),
  );
  await generateBrief(ref());
  expect(state.now).toBe(600000);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    status: "failed",
    error: { code: "BRIEF_FAILED", retryable: true },
  });
});

it("cleans text before recording stages and fails malformed output as retryable", async () => {
  vi.mocked(test.analyzer.getInteraction).mockReturnValue(
    Effect.succeed({ id: "brief-interaction-1", status: "completed", text: "private\u0000\ud800 text" }),
  );
  await expect(generateBrief(ref())).rejects.toBeInstanceOf(FatalError);
  expect(await run(test.jobs.get(test.access, job.id))).toMatchObject({
    error: { code: "BRIEF_FAILED", retryable: true },
    stageOutputs: { interaction: { value: { text: "private text", textCleaned: true } } },
  });
});
