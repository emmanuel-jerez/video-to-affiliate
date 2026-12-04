import { briefOptionsDigest } from "../app/domain/brief-generation-options";
import { randomUUID } from "node:crypto";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { vi } from "vitest";
import { Jobs } from "../app/domain/jobs";
import { Briefs } from "../app/domain/briefs";
import { Products } from "../app/domain/products";
import { References } from "../app/domain/references";
import { JobRecovery } from "../app/domain/job-recovery";
import { VideoAnalyzer } from "../app/domain/video-analyzer";
import {
  jobSchema,
  jobInputSchema,
  jobMatchesRequest,
  type Job,
  type AccessContext,
  type BriefVersion,
} from "../app/domain/records";
import { IdempotencyConflict, InvalidContent, JobNotRetryable, NotFound, StaleJobRun } from "../app/domain/errors";
import { storableJsonSchema } from "../app/domain/storable";
import { input } from "../app/domain/persistence.server";
import { domainTestLayer } from "./domain-test-layer";
import { fakeVideoAnalyzer } from "./video-analyzer-fake";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "./domain-fixtures";

export async function briefTestContext() {
  const runtime = ManagedRuntime.make(domainTestLayer);
  const base = await runtime.runPromise(Effect.context<import("../app/http/route.server").DomainServices>());
  const products = Context.get(base, Products);
  const references = Context.get(base, References);
  const briefs = Context.get(base, Briefs);
  const access: AccessContext = { workspaceId: randomUUID(), clerkUserId: "user_brief", role: "member" };
  const product = await Effect.runPromise(
    products.create(access, { schemaVersion: 2, origin: "user", content: productFixture }),
  );
  const source = await Effect.runPromise(references.createSource(access, { title: "Reference" }));
  const analysis = await Effect.runPromise(
    references.appendAnalysisVersion(access, source.id, null, {
      schemaVersion: 2,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      content: analysisFixture,
    }),
  );
  const records = new Map<Job["id"], Job>();
  const results = new Map<BriefVersion["id"], BriefVersion>();
  const persist = (job: Job) => {
    records.set(job.id, job);
    return job;
  };
  const get = Effect.fn("Test.BriefJobs.get")(function* (caller: AccessContext, id: Job["id"]) {
    const job = records.get(id);
    if (!job || caller.workspaceId !== job.workspaceId) return yield* new NotFound();
    return job;
  });
  const held = Effect.fn("Test.BriefJobs.held")(function* (ref: import("../app/domain/records").JobRef) {
    const job = yield* get({ ...access, workspaceId: ref.workspaceId }, ref.jobId);
    if (job.workflowRunId !== ref.runId || job.status !== "running") return yield* new StaleJobRun();
    return job;
  });
  const jobs = Jobs.of({
    ...Context.get(base, Jobs),
    create: vi.fn((caller, value) =>
      Effect.gen(function* () {
        yield* input(jobInputSchema, value);
        if (value.kind !== "generate_brief") return yield* new InvalidContent({ message: "Expected brief job" });
        const existing = [...records.values()].find(
          (j) => j.workspaceId === caller.workspaceId && j.idempotencyKey === value.idempotencyKey,
        );
        if (existing) {
          if (!jobMatchesRequest(existing, value)) return yield* new IdempotencyConflict();
          return { job: existing, created: false };
        }
        const job = jobSchema.parse({
          ...value,
          id: randomUUID(),
          workspaceId: caller.workspaceId,
          requestedBy: caller.clerkUserId,
          briefId: value.briefId ?? null,
          sourceVideoId: null,
          briefVersionId: value.briefVersionId ?? null,
          resultAnalysisVersionId: null,
          resultBriefVersionId: null,
          resultArtifactId: null,
          workflowRunId: null,
          stage: "queued",
          status: "queued",
          attempts: 1,
          error: null,
          stageOutputs: {},
          options: value.options ?? { closeness: "close" },
          createdAt: new Date(),
          updatedAt: new Date(),
          completedAt: null,
        });
        return { job: persist(job), created: true };
      }),
    ),
    get: vi.fn(get),
    latestForBrief: vi.fn((caller, id, inputs) =>
      Effect.sync(
        () =>
          [...records.values()]
            .reverse()
            .find(
              (j) =>
                j.workspaceId === caller.workspaceId &&
                j.kind === "generate_brief" &&
                j.briefId === id &&
                (!inputs ||
                  (j.briefVersionId === inputs.briefVersionId &&
                    j.productVersionId === inputs.productVersionId &&
                    (!inputs.options || briefOptionsDigest(j.options) === briefOptionsDigest(inputs.options)))),
            ) ?? null,
      ),
    ),
    latestForBriefInputs: vi.fn((caller, a, p) =>
      Effect.sync(
        () =>
          [...records.values()]
            .reverse()
            .find(
              (j) =>
                j.workspaceId === caller.workspaceId &&
                j.kind === "generate_brief" &&
                j.analysisVersionId === a &&
                j.productVersionId === p &&
                j.briefId === null,
            ) ?? null,
      ),
    ),
    claim: vi.fn((ref, attempt) =>
      Effect.gen(function* () {
        const job = yield* get({ ...access, workspaceId: ref.workspaceId }, ref.jobId);
        if (attempt !== job.attempts) return yield* new StaleJobRun();
        if (job.status === "running" && job.workflowRunId === ref.runId) return job;
        if (job.status !== "queued") return yield* new StaleJobRun();
        return persist({ ...job, status: "running", workflowRunId: ref.runId });
      }),
    ),
    requesterAccess: vi.fn((ref) => held(ref).pipe(Effect.as(access))),
    recordStage: vi.fn((ref, stage, value) =>
      Effect.gen(function* () {
        const job = yield* held(ref);
        const output = yield* input(storableJsonSchema, value);
        return persist({ ...job, stage, stageOutputs: { ...job.stageOutputs, [stage]: output } });
      }),
    ),
    completeBrief: vi.fn((ref, expected, value) =>
      Effect.gen(function* () {
        const job = yield* get(access, ref.jobId);
        if (job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
        if (job.kind !== "generate_brief") return yield* new InvalidContent({ message: "Expected brief job" });
        const previous = job.resultBriefVersionId && results.get(job.resultBriefVersionId);
        if (job.status === "succeeded" && previous) return { job, result: previous };
        yield* held(ref);
        if (job.briefVersionId !== expected) return yield* new InvalidContent({ message: "Unexpected base" });
        const result =
          job.briefId === null
            ? yield* briefs.create(access, value)
            : yield* briefs.append(access, job.briefId, expected, value);
        results.set(result.id, result);
        return { job: persist({ ...job, status: "succeeded", resultBriefVersionId: result.id }), result };
      }),
    ),
    fail: vi.fn((ref, error) =>
      Effect.gen(function* () {
        const job = yield* get(access, ref.jobId);
        if (job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
        if (job.status === "failed") return job;
        yield* held(ref);
        return persist({ ...job, status: "failed", error });
      }),
    ),
    retry: vi.fn((caller, id) =>
      Effect.gen(function* () {
        const job = yield* get(caller, id);
        if (job.status !== "failed" || !job.error?.retryable) return yield* new JobNotRetryable();
        return persist({
          ...job,
          status: "queued",
          stage: "queued",
          error: null,
          workflowRunId: null,
          attempts: job.attempts + 1,
        });
      }),
    ),
    abandonQueued: vi.fn((caller, id, attempt, error) =>
      Effect.gen(function* () {
        const job = yield* get(caller, id);
        if (job.status !== "queued" || job.attempts !== attempt) return job;
        return persist({ ...job, status: "failed", error });
      }),
    ),
  });
  const analyzer = fakeVideoAnalyzer();
  vi.mocked(analyzer.getInteraction).mockReturnValue(
    Effect.succeed({ id: "brief-interaction-1", status: "completed", text: JSON.stringify(briefFixture) }),
  );
  const briefService = Briefs.of({
    ...briefs,
    getVersion: (caller, id) =>
      Effect.suspend(() => {
        const value = results.get(id);
        return value && value.workspaceId === caller.workspaceId
          ? Effect.succeed(value)
          : briefs.getVersion(caller, id);
      }),
  });
  const layer = Layer.succeedContext(
    base.pipe(
      Context.add(Jobs, jobs),
      Context.add(VideoAnalyzer, analyzer),
      Context.add(Briefs, briefService),
      Context.add(JobRecovery, JobRecovery.of({ reconcile: (caller, id) => jobs.get(caller, id) })),
    ),
  );
  const createJob = async () =>
    (
      await Effect.runPromise(
        jobs.create(access, {
          kind: "generate_brief",
          analysisVersionId: analysis.id,
          productVersionId: product.id,
          idempotencyKey: `brief:${analysis.id}:${product.id}`,
        }),
      )
    ).job;
  return { runtime, layer, access, analysis, product, source, jobs, analyzer, createJob, briefs: briefService };
}
