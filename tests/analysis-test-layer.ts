import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { domainTestLayer } from "./domain-test-layer";
import { Jobs } from "../app/domain/jobs";
import { JobRecovery } from "../app/domain/job-recovery";
import { MediaStore } from "../app/domain/media-store";
import { References } from "../app/domain/references";
import { jobSchema, type AccessContext, type Job, type JobError } from "../app/domain/records";
import { InvalidContent, JobNotRetryable, NotFound, StaleJobRun } from "../app/domain/errors";
import { jobIdSchema } from "../app/domain/ids";
import { input } from "../app/domain/persistence.server";
import { VideoAnalyzer } from "../app/domain/video-analyzer";
import { fakeVideoAnalyzer } from "./video-analyzer-fake";
import { mediaReader } from "../app/domain/media-reader";
import { storableJsonSchema } from "../app/domain/storable";

export async function analysisTestContext() {
  const runtime = ManagedRuntime.make(domainTestLayer);
  const references = await runtime.runPromise(References);
  const access: AccessContext = { workspaceId: randomUUID(), clerkUserId: "user_upload", role: "member" };
  const source = await Effect.runPromise(references.createSource(access, { title: "My upload" }));
  const parsed = jobSchema.parse({
    id: randomUUID(),
    workspaceId: access.workspaceId,
    requestedBy: access.clerkUserId,
    sourceVideoId: source.id,
    kind: "analyze_reference",
    idempotencyKey: `analyze:${source.id}:upload`,
    analysisVersionId: null,
    productVersionId: null,
    briefId: null,
    briefVersionId: null,
    workflowRunId: null,
    stage: "queued",
    status: "queued",
    attempts: 1,
    error: null,
    stageOutputs: {},
    options: { closeness: "close" },
    resultAnalysisVersionId: null,
    resultBriefVersionId: null,
    resultArtifactId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: null,
  });
  if (parsed.kind !== "analyze_reference") throw new Error("Expected an analysis job");
  let current: Extract<Job, { kind: "analyze_reference" }> = parsed;
  const records = new Map([[current.id, current]]);
  const requests = new Map<string, Job["id"]>();
  const save = (job: typeof current) => {
    current = job;
    records.set(job.id, job);
    return job;
  };
  const read = Effect.fn("Test.Jobs.read")(function* (access: AccessContext, value: Job["id"]) {
    const id = yield* input(jobIdSchema, value);
    const job = records.get(id);
    if (!job || access.workspaceId !== job.workspaceId) return yield* new NotFound();
    return job;
  });
  const unused = await runtime.runPromise(Jobs);
  const jobs = Jobs.of({
    ...unused,
    create: vi.fn((access, value) =>
      Effect.gen(function* () {
        if (value.kind !== "analyze_reference")
          return yield* new InvalidContent({ message: "Expected an analysis request" });
        const key = `${access.workspaceId}:${value.idempotencyKey}`;
        const existing = requests.get(key);
        if (existing) return { job: yield* read(access, existing), created: false };
        const job = save({
          ...parsed,
          kind: "analyze_reference",
          sourceVideoId: value.sourceVideoId,
          id: requests.size === 0 ? parsed.id : jobIdSchema.parse(randomUUID()),
          idempotencyKey: value.idempotencyKey,
          workspaceId: access.workspaceId,
          requestedBy: access.clerkUserId,
        });
        requests.set(key, job.id);
        return { job, created: true };
      }),
    ),
    get: vi.fn(read),
    latestForSource: vi.fn((access, id) =>
      Effect.sync(
        () =>
          [...requests.values()]
            .reverse()
            .map((jobId) => records.get(jobId))
            .find((job) => job !== undefined && job.workspaceId === access.workspaceId && job.sourceVideoId === id) ??
          null,
      ),
    ),
    claim: vi.fn((ref, attempt) =>
      Effect.suspend(() => {
        if (attempt !== current.attempts) return Effect.fail(new StaleJobRun());
        return Effect.succeed(save({ ...current, status: "running", workflowRunId: ref.runId }));
      }),
    ),
    requesterAccess: vi.fn(() => Effect.succeed(access)),
    recordStage: vi.fn((_ref, stage, output) =>
      Effect.gen(function* () {
        const parsed = yield* input(storableJsonSchema, output);
        return save({ ...current, stage, stageOutputs: { ...current.stageOutputs, [stage]: parsed } });
      }),
    ),
    completeAnalysis: vi.fn((_ref, expected, input) =>
      Effect.gen(function* () {
        const result = yield* references.appendAnalysisVersion(access, source.id, expected, input);
        return { job: save({ ...current, status: "succeeded", resultAnalysisVersionId: result.id }), result };
      }),
    ),
    fail: vi.fn((_ref, error: JobError) =>
      Effect.sync(() => {
        if (current.status !== "failed") save({ ...current, status: "failed", error });
        return current;
      }),
    ),
    abandonQueued: vi.fn((_access, _id, attempt, error) =>
      Effect.sync(() => {
        if (current.attempts === attempt && current.status === "queued") save({ ...current, status: "failed", error });
        return current;
      }),
    ),
    retry: vi.fn((access, id) =>
      Effect.gen(function* () {
        const job = records.get(id);
        if (!job || job.workspaceId !== access.workspaceId) return yield* new NotFound();
        if (job.status !== "failed" || job.error?.retryable === false) return yield* new JobNotRetryable();
        return save({
          ...job,
          attempts: job.attempts + 1,
          status: "queued",
          error: null,
          workflowRunId: null,
          stage: "queued",
          completedAt: null,
        });
      }),
    ),
  });
  const media = MediaStore.of({
    configuration: vi.fn(() => Effect.void),
    head: vi.fn((pathname) => Effect.succeed({ pathname, contentType: "video/webm", sizeBytes: 123 })),
    open: vi.fn((_pathname, offset) =>
      Effect.sync(() =>
        mediaReader(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(123 - offset));
              controller.close();
            },
          }),
        ),
      ),
    ),
    del: vi.fn(() => Effect.void),
    issueUploadToken: vi.fn(() =>
      Effect.succeed({ delegationToken: "delegation", clientSigningToken: "signing", validUntil: 3600000 }),
    ),
  });
  const reconcile = vi.fn((context: AccessContext, id: Job["id"]) => jobs.get(context, id));
  const analyzer = fakeVideoAnalyzer();
  const context = await runtime.runPromise(Effect.context<import("../app/http/route.server").DomainServices>());
  const testLayer = Layer.succeedContext(
    context.pipe(
      Context.add(Jobs, jobs),
      Context.add(MediaStore, media),
      Context.add(VideoAnalyzer, analyzer),
      Context.add(JobRecovery, JobRecovery.of({ reconcile })),
    ),
  );
  const upload = () =>
    Effect.runPromise(
      references.markUploaded(access, source.id, {
        pathname: `development/workspaces/${access.workspaceId}/source-videos/${source.id}/original`,
        contentType: "video/webm",
        sizeBytes: 123,
      }),
    );
  return {
    runtime,
    references,
    access,
    source,
    jobs,
    media,
    analyzer,
    reconcile,
    layer: testLayer,
    upload,
    job: () => current,
  };
}
