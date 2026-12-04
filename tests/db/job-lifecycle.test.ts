import { pool, uploadedSource } from "./support";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { makeWorkspaces } from "../../app/domain/workspaces.server";
import * as tables from "../../app/db/schema";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "../domain-fixtures";
import {
  jobInputs,
  jobSubjects,
  analysisMetadata,
  metadata,
  outcomeTag,
  unstorableTextCases,
  withWorkspaces,
} from "./support";
import {
  analysisVersionIdSchema,
  artifactIdSchema,
  briefIdSchema,
  jobIdSchema,
  productVersionIdSchema,
} from "../../app/domain/ids";
import { randomId } from "../ids";
import type { JobRef } from "../../app/domain/records";
import type { ArtifactId, JobId } from "../../app/domain/ids";

// Only isolated reads and validation tests opt in; races and fencing stay serial.

it.concurrent("reports malformed workflow-facing job IDs as invalid input before querying Postgres", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access }) => {
    expect(await outcomeTag(services.jobs.get(access, "not-a-uuid" as JobId))).toBe("InvalidContent");
  });
});

it.concurrent("finds the latest new-brief request only for the exact version pair and workspace", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const { analysis, product, briefInput } = await jobInputs(services, access);
    const read = () => Effect.runPromise(services.jobs.latestForBriefInputs(access, analysis.id, product.id));
    expect(await read()).toBeNull();
    const request = { kind: "generate_brief", analysisVersionId: analysis.id, productVersionId: product.id } as const;
    const first = (await Effect.runPromise(services.jobs.create(access, { ...request, idempotencyKey: "first-brief" })))
      .job;
    const second = (
      await Effect.runPromise(services.jobs.create(access, { ...request, idempotencyKey: "second-brief" }))
    ).job;
    await db
      .update(tables.jobs)
      .set({ createdAt: new Date("2020-01-01") })
      .where(eq(tables.jobs.id, first.id));
    await db
      .update(tables.jobs)
      .set({ createdAt: new Date("2021-01-01") })
      .where(eq(tables.jobs.id, second.id));
    expect(await read()).toMatchObject({ id: second.id });
    const ref = { workspaceId: access.workspaceId, jobId: second.id, runId: randomUUID() };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await Effect.runPromise(services.jobs.fail(ref, { code: "BRIEF_BLOCKED", message: "Blocked", retryable: false }));
    expect(await read()).toMatchObject({ id: second.id, status: "failed", error: { retryable: false } });
    const anotherProduct = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    await Effect.runPromise(
      services.jobs.create(access, {
        ...request,
        productVersionId: anotherProduct.id,
        idempotencyKey: "different-product",
      }),
    );
    const anotherSource = await Effect.runPromise(
      services.references.createSource(access, { title: "Another reference" }),
    );
    const anotherAnalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, anotherSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    await Effect.runPromise(
      services.jobs.create(access, {
        ...request,
        analysisVersionId: anotherAnalysis.id,
        idempotencyKey: "different-analysis",
      }),
    );
    const brief = await Effect.runPromise(services.briefs.create(access, briefInput));
    await Effect.runPromise(
      services.jobs.create(access, {
        ...request,
        briefId: brief.briefId,
        briefVersionId: brief.id,
        idempotencyKey: "append-request",
      }),
    );
    expect(await read()).toMatchObject({ id: second.id });
    expect(await Effect.runPromise(services.jobs.latestForBriefInputs(other, analysis.id, product.id))).toBeNull();
    expect(
      await outcomeTag(
        services.jobs.latestForBriefInputs(
          access,
          "bad" as import("../../app/domain/ids").AnalysisVersionId,
          product.id,
        ),
      ),
    ).toBe("InvalidContent");
  });
});

async function exportJob(
  { db, services, access }: Parameters<Parameters<typeof withWorkspaces>[0]>[0],
  idempotencyKey: string,
) {
  const { brief } = await jobSubjects(services, access);
  const [pdf] = await db
    .insert(tables.artifacts)
    .values({
      workspaceId: access.workspaceId,
      briefVersionId: brief.id,
      kind: "brief_pdf",
      blobPathname: "test/export.pdf",
      contentType: "application/pdf",
      sizeBytes: 1,
    })
    .returning();
  if (!pdf) throw new Error("Expected a PDF artifact");
  const job = await Effect.runPromise(
    services.jobs
      .create(access, { kind: "export_brief", briefVersionId: brief.id, idempotencyKey })
      .pipe(Effect.map(({ job }) => job)),
  );
  return { job, pdf: { ...pdf, id: artifactIdSchema.parse(pdf.id) } };
}

it.concurrent("records the requester and retrieves queued jobs only within their workspace", async ({ expect }) => {
  await withWorkspaces(async ({ services, access, other }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "requester",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    expect(job).toMatchObject({ requestedBy: access.clerkUserId, status: "queued", workflowRunId: null });
    expect(
      await Effect.runPromise(
        services.jobs
          .create(
            { ...access, clerkUserId: "another_requester" },
            {
              kind: "analyze_reference",
              sourceVideoId: source.id,
              idempotencyKey: "requester",
            },
          )
          .pipe(Effect.map(({ job }) => job)),
      ),
    ).toEqual(job);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(job);
    for (const id of [job.id, randomId(jobIdSchema)]) {
      expect(await Effect.runPromise(services.jobs.get(other, id).pipe(Effect.flip))).toMatchObject({
        _tag: "NotFound",
      });
    }
  });
});

it("creates jobs once per key and resets failed jobs while preserving reusable stage outputs", async () => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(
      uploadedSource(services, access, {
        title: "Sample reference",
        sourceUrl: "https://example.com/reference",
      }),
    );
    const input = { kind: "analyze_reference", sourceVideoId: source.id, idempotencyKey: "analysis" } as const;
    const jobs = await Promise.all(
      Array.from({ length: 6 }, () =>
        Effect.runPromise(services.jobs.create(access, input).pipe(Effect.map(({ job }) => job))),
      ),
    );
    expect(new Set(jobs.map((job) => job.id)).size).toBe(1);
    const job = jobs[0];
    if (!job) throw new Error("Expected a created job");
    await db
      .update(tables.jobs)
      .set({
        status: "failed",
        attempts: 2,
        workflowRunId: `run_${randomUUID()}`,
        stage: "analyze",
        stageOutputs: { prepare: { pathname: "test/frame.png" } },
        error: { code: "TRANSIENT", message: "Please retry", retryable: true },
        completedAt: new Date(),
      })
      .where(and(eq(tables.jobs.workspaceId, access.workspaceId), eq(tables.jobs.id, job.id)));
    const concurrentRetries = [0, 1];
    const attempts = await Promise.all(
      concurrentRetries.map(() =>
        Effect.runPromise(
          services.jobs
            .retry(access, job.id)
            .pipe(Effect.match({ onFailure: (error) => ({ error: error._tag }), onSuccess: (row) => ({ job: row }) })),
        ),
      ),
    );
    expect(attempts.filter((outcome) => "error" in outcome)).toEqual([{ error: "JobNotRetryable" }]);
    const retry = attempts.find((outcome) => "job" in outcome);
    if (!retry || !("job" in retry)) throw new Error("One retry should succeed");
    const replacement = retry.job;
    expect(replacement).toMatchObject({
      id: job.id,
      status: "queued",
      attempts: 3,
      workflowRunId: null,
      stage: "queued",
      error: null,
      completedAt: null,
      stageOutputs: { prepare: { pathname: "test/frame.png" } },
    });
    expect(await Effect.runPromise(services.jobs.create(access, input).pipe(Effect.map(({ job }) => job)))).toEqual(
      replacement,
    );
    for (const status of ["queued", "running", "succeeded"] as const) {
      await db
        .update(tables.jobs)
        .set({ status, updatedAt: new Date() })
        .where(and(eq(tables.jobs.workspaceId, access.workspaceId), eq(tables.jobs.id, job.id)));
      expect(await Effect.runPromise(services.jobs.retry(access, job.id).pipe(Effect.flip))).toMatchObject({
        _tag: "JobNotRetryable",
      });
    }
  });
});

it.concurrent("creates generation jobs from required input snapshots before a brief exists and scopes every input", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const product = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const request = {
      kind: "generate_brief",
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      idempotencyKey: "generation",
    } as const;
    const job = await Effect.runPromise(services.jobs.create(access, request).pipe(Effect.map(({ job }) => job)));
    expect(job).toMatchObject({
      kind: "generate_brief",
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      briefId: null,
      resultBriefVersionId: null,
    });
    expect(await db.select().from(tables.briefs).where(eq(tables.briefs.workspaceId, access.workspaceId))).toHaveLength(
      0,
    );
    const brief = await Effect.runPromise(
      services.briefs.create(access, {
        ...metadata,
        analysisVersionId: analysis.id,
        productVersionId: product.id,
        options: { closeness: "close" },
        content: briefFixture,
      }),
    );
    expect(
      await Effect.runPromise(
        services.jobs
          .create(access, {
            ...request,
            briefId: brief.briefId,
            briefVersionId: brief.id,
            idempotencyKey: "regeneration",
          })
          .pipe(Effect.map(({ job }) => job)),
      ),
    ).toMatchObject({ briefId: brief.briefId });
    for (const invalid of [
      { ...request, analysisVersionId: randomId(analysisVersionIdSchema) },
      { ...request, productVersionId: randomId(productVersionIdSchema) },
      { ...request, briefId: randomId(briefIdSchema), briefVersionId: brief.id },
    ]) {
      expect(
        await Effect.runPromise(
          services.jobs.create(access, { ...invalid, idempotencyKey: randomUUID() }).pipe(
            Effect.map(({ job }) => job),
            Effect.flip,
          ),
        ),
      ).toMatchObject({ _tag: "NotFound" });
    }
    expect(
      await Effect.runPromise(
        services.jobs.create(other, request).pipe(
          Effect.map(({ job }) => job),
          Effect.flip,
        ),
      ),
    ).toMatchObject({
      _tag: "NotFound",
    });
    const foreignProduct = await Effect.runPromise(
      services.products.create(other, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    const foreignSource = await Effect.runPromise(uploadedSource(services, other, { title: "Foreign reference" }));
    const foreignAnalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(other, foreignSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const foreignBrief = await Effect.runPromise(
      services.briefs.create(other, {
        ...metadata,
        analysisVersionId: foreignAnalysis.id,
        productVersionId: foreignProduct.id,
        options: { closeness: "close" },
        content: briefFixture,
      }),
    );
    for (const invalid of [
      { ...request, analysisVersionId: foreignAnalysis.id },
      { ...request, productVersionId: foreignProduct.id },
      { ...request, briefId: foreignBrief.briefId, briefVersionId: foreignBrief.id },
    ]) {
      expect(
        await Effect.runPromise(
          services.jobs.create(access, { ...invalid, idempotencyKey: randomUUID() }).pipe(
            Effect.map(({ job }) => job),
            Effect.flip,
          ),
        ),
      ).toMatchObject({ _tag: "NotFound" });
      await expect(
        db.insert(tables.jobs).values({
          ...invalid,
          requestedBy: access.clerkUserId,
          workspaceId: access.workspaceId,
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ cause: { code: "23503" } });
    }
    for (const invalid of [
      { kind: "generate_brief", analysisVersionId: analysis.id },
      { kind: "generate_brief", productVersionId: product.id },
      { kind: "analyze_reference", sourceVideoId: source.id, analysisVersionId: analysis.id },
    ] as const) {
      await expect(
        db.insert(tables.jobs).values({
          ...invalid,
          requestedBy: access.clerkUserId,
          workspaceId: access.workspaceId,
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
    }
  });
});

it("rejects reused idempotency keys for different subjects or kinds, including concurrent requests", async () => {
  await withWorkspaces(async ({ services, access }) => {
    const firstSource = await Effect.runPromise(uploadedSource(services, access, { title: "First reference" }));
    const secondSource = await Effect.runPromise(uploadedSource(services, access, { title: "Second reference" }));
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, firstSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const secondAnalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, secondSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const product = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    const secondProduct = await Effect.runPromise(
      services.products.append(access, product.productId, product.id, {
        schemaVersion: 2,
        origin: "user",
        content: productFixture,
      }),
    );
    const briefInput = {
      ...metadata,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      options: { closeness: "close" as const },
      content: briefFixture,
    };
    const brief = await Effect.runPromise(services.briefs.create(access, briefInput));
    const secondBrief = await Effect.runPromise(services.briefs.create(access, briefInput));
    const edited = await Effect.runPromise(
      services.briefs.append(access, brief.briefId, brief.id, { ...briefInput, origin: "user_edit" }),
    );
    const request = {
      kind: "generate_brief",
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      idempotencyKey: "generation",
    } as const;
    const original = await Effect.runPromise(services.jobs.create(access, request).pipe(Effect.map(({ job }) => job)));
    expect(await Effect.runPromise(services.jobs.create(access, request).pipe(Effect.map(({ job }) => job)))).toEqual(
      original,
    );
    for (const different of [
      { ...request, analysisVersionId: secondAnalysis.id },
      { ...request, productVersionId: secondProduct.id },
      { ...request, briefId: brief.briefId, briefVersionId: brief.id },
      { kind: "export_brief" as const, briefVersionId: brief.id, idempotencyKey: request.idempotencyKey },
    ]) {
      expect(
        await Effect.runPromise(
          services.jobs.create(access, different).pipe(
            Effect.map(({ job }) => job),
            Effect.flip,
          ),
        ),
      ).toMatchObject({
        _tag: "IdempotencyConflict",
      });
    }
    await Effect.runPromise(
      services.jobs
        .create(access, {
          ...request,
          briefId: brief.briefId,
          briefVersionId: brief.id,
          idempotencyKey: "regeneration",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    expect(
      await Effect.runPromise(
        services.jobs
          .create(access, {
            ...request,
            briefId: secondBrief.briefId,
            briefVersionId: secondBrief.id,
            idempotencyKey: "regeneration",
          })
          .pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "IdempotencyConflict" });
    await Effect.runPromise(
      services.jobs
        .create(access, { kind: "export_brief", briefVersionId: brief.id, idempotencyKey: "export" })
        .pipe(Effect.map(({ job }) => job)),
    );
    expect(
      await Effect.runPromise(
        services.jobs
          .create(access, { kind: "export_brief", briefVersionId: edited.id, idempotencyKey: "export" })
          .pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "IdempotencyConflict" });
    const outcomes = await Promise.all(
      [firstSource, secondSource].map((source) =>
        Effect.runPromise(
          services.jobs
            .create(access, { kind: "analyze_reference", sourceVideoId: source.id, idempotencyKey: "race" })
            .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "created" })),
        ),
      ),
    );
    expect(outcomes.sort()).toEqual(["IdempotencyConflict", "created"]);
    expect(
      await Effect.runPromise(
        services.jobs
          .create(access, { kind: "analyze_reference", sourceVideoId: firstSource.id, idempotencyKey: "generation" })
          .pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "IdempotencyConflict" });
  });
});

it("claims a queued job and reclaims it unchanged for the same run", async () => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "claim",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    const running = await Effect.runPromise(services.jobs.claim(ref, 1));
    expect(running).toMatchObject({ status: "running", workflowRunId: ref.runId });
    expect(await Effect.runPromise(services.jobs.claim(ref, 2).pipe(Effect.flip))).toMatchObject({
      _tag: "StaleJobRun",
    });
    expect(await Effect.runPromise(services.jobs.claim(ref, 1))).toEqual(running);
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
  });
});

it("allows exactly one of two concurrent runs to claim a job", async () => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "claim-race",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const runIds = [`run_${randomUUID()}`, `run_${randomUUID()}`];
    const outcomes = await Promise.all(
      runIds.map((runId) =>
        Effect.runPromise(
          services.jobs
            .claim({ workspaceId: access.workspaceId, jobId: job.id, runId }, 1)
            .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "claimed" })),
        ),
      ),
    );
    expect(outcomes.sort()).toEqual(["StaleJobRun", "claimed"]);
    expect(runIds).toContain((await Effect.runPromise(services.jobs.get(access, job.id))).workflowRunId);
  });
});

it.concurrent("records completed stages without losing other outputs and replaces a repeated stage", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "stages",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await Effect.runPromise(services.jobs.recordStage(ref, "prepare", { pathname: "frame.png" }));
    await Effect.runPromise(services.jobs.recordStage(ref, "analyze", ["scene one", null, 2]));
    const recorded = await Effect.runPromise(services.jobs.recordStage(ref, "prepare", { pathname: "new.png" }));
    expect(recorded).toMatchObject({
      status: "running",
      stage: "prepare",
      stageOutputs: {
        prepare: { pathname: "new.png" },
        analyze: ["scene one", null, 2],
      },
    });
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(recorded);
  });
});

it.concurrent.for([undefined, { value: undefined }, { value: BigInt(1) }, Number.POSITIVE_INFINITY])(
  "rejects stage output that cannot be stored as JSON: %s",
  async (output, { expect }) => {
    await withWorkspaces(async ({ services, access }) => {
      const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
      const job = await Effect.runPromise(
        services.jobs
          .create(access, {
            kind: "analyze_reference",
            sourceVideoId: source.id,
            idempotencyKey: "invalid-stage",
          })
          .pipe(Effect.map(({ job }) => job)),
      );
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      const running = await Effect.runPromise(services.jobs.claim(ref, 1));
      expect(
        await Effect.runPromise(services.jobs.recordStage(ref, "prepare", output).pipe(Effect.flip)),
      ).toMatchObject({ _tag: "InvalidContent" });
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
    });
  },
);

it.each(["analyze_reference", "generate_brief"] as const)(
  "refuses succeed for a %s job with a matching result before and after completion",
  async (kind) => {
    await withWorkspaces(async ({ db, services, access }) => {
      await db.insert(tables.workspaceMemberships).values(access);
      const subject = await jobSubjects(services, access);
      const job = await Effect.runPromise(
        services.jobs
          .create(access, {
            ...(kind === "analyze_reference"
              ? { kind, sourceVideoId: subject.source.id }
              : { kind, analysisVersionId: subject.analysis.id, productVersionId: subject.product.id }),
            idempotencyKey: randomUUID(),
          })
          .pipe(Effect.map(({ job }) => job)),
      );
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      const running = await Effect.runPromise(services.jobs.claim(ref, 1));
      const resultId = kind === "analyze_reference" ? subject.analysis.id : subject.brief.id;
      const refuse = async (id: string) => {
        for (const run of [ref, { ...ref, runId: `run_${randomUUID()}` }]) {
          expect(
            await Effect.runPromise(services.jobs.succeed(run, artifactIdSchema.parse(id)).pipe(Effect.flip)),
          ).toMatchObject({
            _tag: "InvalidContent",
            message: "Expected a PDF export job",
          });
        }
      };
      await refuse(resultId);
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
      const completed =
        kind === "analyze_reference"
          ? await Effect.runPromise(
              services.jobs.completeAnalysis(ref, subject.analysis.id, {
                ...analysisMetadata,
                content: analysisFixture,
              }),
            )
          : await Effect.runPromise(services.jobs.completeBrief(ref, null, subject.briefInput));
      await refuse(completed.result.id);
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(completed.job);
    });
  },
);

it("finishes an export only with a PDF of the requested brief version", async () => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const subject = await jobSubjects(services, access);
    const another = await jobSubjects(services, access);
    const nextVersion = await Effect.runPromise(
      services.briefs.append(access, subject.brief.briefId, subject.brief.id, subject.briefInput),
    );
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "export_brief",
          briefVersionId: subject.brief.id,
          idempotencyKey: "export-result",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    const running = await Effect.runPromise(services.jobs.claim(ref, 1));
    const [pdf, wrongKind, wrongBrief, wrongVersion, foreign] = await db
      .insert(tables.artifacts)
      .values([
        {
          workspaceId: access.workspaceId,
          briefVersionId: subject.brief.id,
          kind: "brief_pdf",
          blobPathname: "test/good.pdf",
          contentType: "application/pdf",
          sizeBytes: 1,
        },
        {
          workspaceId: access.workspaceId,
          briefVersionId: subject.brief.id,
          kind: "reference_frame",
          blobPathname: "test/frame.png",
          contentType: "image/png",
          sizeBytes: 1,
        },
        {
          workspaceId: access.workspaceId,
          briefVersionId: another.brief.id,
          kind: "brief_pdf",
          blobPathname: "test/wrong.pdf",
          contentType: "application/pdf",
          sizeBytes: 1,
        },
        {
          workspaceId: access.workspaceId,
          briefVersionId: nextVersion.id,
          kind: "brief_pdf",
          blobPathname: "test/wrong-version.pdf",
          contentType: "application/pdf",
          sizeBytes: 1,
        },
        {
          workspaceId: other.workspaceId,
          kind: "brief_pdf",
          blobPathname: "test/foreign.pdf",
          contentType: "application/pdf",
          sizeBytes: 1,
        },
      ])
      .returning();
    if (!pdf || !wrongKind || !wrongBrief || !wrongVersion || !foreign) throw new Error("Expected export artifacts");
    for (const id of [wrongKind.id, wrongBrief.id, wrongVersion.id, foreign.id, randomId(artifactIdSchema)]) {
      expect(
        await Effect.runPromise(services.jobs.succeed(ref, artifactIdSchema.parse(id)).pipe(Effect.flip)),
      ).toMatchObject({
        _tag: "InvalidContent",
      });
    }
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
    await Effect.runPromise(services.jobs.recordStage(ref, "export", { pathname: pdf.blobPathname }));
    const succeeded = await Effect.runPromise(services.jobs.succeed(ref, artifactIdSchema.parse(pdf.id)));
    expect(succeeded).toMatchObject({
      status: "succeeded",
      resultArtifactId: pdf.id,
      resultBriefVersionId: null,
      resultAnalysisVersionId: null,
      completedAt: expect.any(String),
      stageOutputs: { export: { pathname: pdf.blobPathname } },
    });
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(succeeded);
    expect(await Effect.runPromise(services.jobs.succeed(ref, artifactIdSchema.parse(pdf.id)))).toEqual(succeeded);
    const [anotherPdf] = await db
      .insert(tables.artifacts)
      .values({
        workspaceId: access.workspaceId,
        briefVersionId: subject.brief.id,
        kind: "brief_pdf",
        blobPathname: "test/another.pdf",
        contentType: "application/pdf",
        sizeBytes: 1,
      })
      .returning();
    if (!anotherPdf) throw new Error("Expected another PDF artifact");
    expect(
      await Effect.runPromise(services.jobs.succeed(ref, artifactIdSchema.parse(anotherPdf.id)).pipe(Effect.flip)),
    ).toMatchObject({
      _tag: "StaleJobRun",
    });
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(succeeded);
  });
});

it("fails a run once, preserves its safe error, and retries with a new unclaimed attempt", async () => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job } = await exportJob(context, "fail-retry");
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await Effect.runPromise(services.jobs.recordStage(ref, "prepare", { pathname: "frame.png" }));
    const error = { code: "TRANSIENT", message: "Please retry", retryable: true };
    const failed = await Effect.runPromise(services.jobs.fail(ref, error));
    expect(failed).toMatchObject({
      status: "failed",
      error,
      completedAt: expect.any(String),
      workflowRunId: ref.runId,
    });
    expect(await Effect.runPromise(services.jobs.fail(ref, { ...error, message: "Different error" }))).toEqual(failed);
    const queued = await Effect.runPromise(services.jobs.retry(access, job.id));
    expect(queued).toMatchObject({
      status: "queued",
      attempts: 2,
      workflowRunId: null,
      stage: "queued",
      error: null,
      completedAt: null,
      stageOutputs: { prepare: { pathname: "frame.png" } },
      requestedBy: access.clerkUserId,
    });
    const nextRef = { ...ref, runId: `run_${randomUUID()}` };
    expect(await Effect.runPromise(services.jobs.claim(nextRef, queued.attempts))).toMatchObject({
      status: "running",
      workflowRunId: nextRef.runId,
      attempts: 2,
    });
    const staleTransitions = [
      services.jobs.claim(ref, 1),
      services.jobs.recordStage(ref, "analyze", {}),
      services.jobs.succeed(ref, randomId(artifactIdSchema)),
      services.jobs.fail(ref, error),
    ];
    for (const transition of staleTransitions) {
      expect(await Effect.runPromise(transition.pipe(Effect.flip))).toMatchObject({ _tag: "StaleJobRun" });
    }
    expect(await Effect.runPromise(services.jobs.requesterAccess(ref).pipe(Effect.flip))).toMatchObject({
      _tag: "StaleJobRun",
    });
    const current = await Effect.runPromise(services.jobs.get(access, job.id));
    if (current.workflowRunId === null) throw new Error("Expected the current run ID");
    // A watchdog uses the stored run ID without a membership or access context.
    expect(await Effect.runPromise(services.jobs.fail({ ...ref, runId: current.workflowRunId }, error))).toMatchObject({
      status: "failed",
      workflowRunId: nextRef.runId,
    });
  });
});

it.each(["running", "succeeded", "failed"] as const)(
  "fences every transition from a foreign run while %s",
  async (status) => {
    await withWorkspaces(async (context) => {
      const { services, access } = context;
      const { job, pdf } = await exportJob(context, "fencing");
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      await Effect.runPromise(services.jobs.claim(ref, 1));
      const error = { code: "FAILED", message: "Please retry", retryable: true };
      if (status === "succeeded") await Effect.runPromise(services.jobs.succeed(ref, artifactIdSchema.parse(pdf.id)));
      if (status === "failed") await Effect.runPromise(services.jobs.fail(ref, error));
      const before = await Effect.runPromise(services.jobs.get(access, job.id));
      const foreign = { ...ref, runId: `run_${randomUUID()}` };
      for (const transition of [
        services.jobs.claim(foreign, 1),
        services.jobs.recordStage(foreign, "prepare", {}),
        services.jobs.succeed(foreign, pdf.id),
        services.jobs.fail(foreign, error),
      ]) {
        expect(await Effect.runPromise(transition.pipe(Effect.flip))).toMatchObject({ _tag: "StaleJobRun" });
      }
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(before);
    });
  },
);

it.each(["succeeded", "failed"] as const)(
  "rejects transitions unavailable in %s even for the same run",
  async (status) => {
    await withWorkspaces(async (context) => {
      const { services, access } = context;
      const { job, pdf } = await exportJob(context, "state-fencing");
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      const error = { code: "FAILED", message: "Please retry", retryable: true };
      await Effect.runPromise(services.jobs.claim(ref, 1));
      if (status === "succeeded") await Effect.runPromise(services.jobs.succeed(ref, artifactIdSchema.parse(pdf.id)));
      if (status === "failed") await Effect.runPromise(services.jobs.fail(ref, error));
      const before = await Effect.runPromise(services.jobs.get(access, job.id));
      const transitions = [services.jobs.recordStage(ref, "prepare", {}), services.jobs.claim(ref, 1)];
      if (status !== "succeeded") transitions.push(services.jobs.succeed(ref, artifactIdSchema.parse(pdf.id)));
      if (status !== "failed") transitions.push(services.jobs.fail(ref, error));
      for (const transition of transitions) {
        expect(await Effect.runPromise(transition.pipe(Effect.flip))).toMatchObject({ _tag: "StaleJobRun" });
      }
      expect(await Effect.runPromise(services.jobs.requesterAccess(ref).pipe(Effect.flip))).toMatchObject({
        _tag: "StaleJobRun",
      });
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(before);
    });
  },
);

it.concurrent("returns NotFound for missing jobs and jobs in another workspace on every transition", async ({
  expect,
}) => {
  await withWorkspaces(async (context) => {
    const { services, access, other } = context;
    const { job } = await exportJob(context, "missing");
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    const running = await Effect.runPromise(services.jobs.claim(ref, 1));
    for (const missing of [
      { ...ref, workspaceId: other.workspaceId },
      { ...ref, jobId: randomId(jobIdSchema) },
    ]) {
      for (const transition of [
        services.jobs.claim(missing, 1),
        services.jobs.recordStage(missing, "prepare", {}),
        services.jobs.succeed(missing, randomId(artifactIdSchema)),
        services.jobs.fail(missing, { code: "FAILED", message: "Retry", retryable: true }),
      ]) {
        expect(await Effect.runPromise(transition.pipe(Effect.flip))).toMatchObject({ _tag: "NotFound" });
      }
    }
    expect(await Effect.runPromise(services.jobs.retry(other, job.id).pipe(Effect.flip))).toMatchObject({
      _tag: "NotFound",
    });
    expect(await Effect.runPromise(services.jobs.retry(access, randomId(jobIdSchema)).pipe(Effect.flip))).toMatchObject(
      {
        _tag: "NotFound",
      },
    );
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
  });
});

it.concurrent.for([{ workspaceId: "invalid" }, { jobId: "invalid" }, { runId: "" }])(
  "validates job references before transitions: %s",
  async (invalid, { expect }) => {
    await withWorkspaces(async ({ services, access }) => {
      const ref = {
        workspaceId: access.workspaceId,
        jobId: randomId(jobIdSchema),
        runId: `run_${randomUUID()}`,
        ...invalid,
      } as JobRef;
      for (const transition of [
        services.jobs.claim(ref, 1),
        services.jobs.recordStage(ref, "prepare", {}),
        services.jobs.succeed(ref, randomId(artifactIdSchema)),
        services.jobs.fail(ref, { code: "FAILED", message: "Retry", retryable: true }),
      ]) {
        expect(await Effect.runPromise(transition.pipe(Effect.flip))).toMatchObject({ _tag: "InvalidContent" });
      }
      expect(await Effect.runPromise(services.jobs.requesterAccess(ref).pipe(Effect.flip))).toMatchObject({
        _tag: "InvalidContent",
      });
    });
  },
);

it.concurrent("rejects invalid stage names, result IDs and safe errors without changing the running job", async ({
  expect,
}) => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job } = await exportJob(context, "invalid-transition");
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    const running = await Effect.runPromise(services.jobs.claim(ref, 1));
    for (const transition of [
      services.jobs.recordStage(ref, "", {}),
      services.jobs.succeed(ref, "invalid" as ArtifactId),
      services.jobs.fail(ref, { code: "", message: "Retry", retryable: true }),
      services.jobs.fail(ref, { code: "FAILED", message: "", retryable: true }),
    ]) {
      expect(await Effect.runPromise(transition.pipe(Effect.flip))).toMatchObject({ _tag: "InvalidContent" });
    }
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
  });
});

it("returns the requester's current membership only to the running job's holder", async () => {
  await withWorkspaces(async ({ db, services, access, slug }) => {
    const workspaces = makeWorkspaces(db, slug);
    await Effect.runPromise(workspaces.resolveMembership(access.clerkUserId));
    await Effect.runPromise(workspaces.resolveMembership("another_user"));
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "membership",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await db
      .update(tables.workspaceMemberships)
      .set({ role: "owner" })
      .where(
        and(
          eq(tables.workspaceMemberships.workspaceId, access.workspaceId),
          eq(tables.workspaceMemberships.clerkUserId, access.clerkUserId),
        ),
      );
    expect(await Effect.runPromise(services.jobs.requesterAccess(ref))).toEqual({
      ...access,
      role: "owner",
    });
    expect(
      await Effect.runPromise(
        services.jobs
          .requesterAccess({ ...ref, runId: `run_${randomUUID()}` })
          .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "granted" })),
      ),
    ).toBe("StaleJobRun");
  });
});

it("refuses to act for a job requester after they leave the workspace", async () => {
  await withWorkspaces(async ({ db, services, access, slug }) => {
    const workspaces = makeWorkspaces(db, slug);
    await Effect.runPromise(workspaces.resolveMembership(access.clerkUserId));
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "departed",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await db
      .delete(tables.workspaceMemberships)
      .where(
        and(
          eq(tables.workspaceMemberships.workspaceId, access.workspaceId),
          eq(tables.workspaceMemberships.clerkUserId, access.clerkUserId),
        ),
      );
    expect(await Effect.runPromise(services.jobs.requesterAccess(ref).pipe(Effect.flip))).toMatchObject({
      _tag: "RequesterNotMember",
    });
    const error = { code: "REQUESTER_LEFT", message: "The requester has left this workspace.", retryable: false };
    expect(await Effect.runPromise(services.jobs.fail(ref, error))).toMatchObject({ status: "failed", error });
    expect(await Effect.runPromise(services.jobs.requesterAccess(ref).pipe(Effect.flip))).toMatchObject({
      _tag: "StaleJobRun",
    });
  });
});

it.concurrent("does not expose missing or foreign jobs through requester membership lookup", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access, other, slug }) => {
    const workspaces = makeWorkspaces(db, slug);
    await Effect.runPromise(workspaces.resolveMembership(access.clerkUserId));
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "foreign-membership",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    for (const { workspaceId, jobId } of [
      { workspaceId: other.workspaceId, jobId: job.id },
      { workspaceId: access.workspaceId, jobId: randomId(jobIdSchema) },
    ]) {
      expect(
        await Effect.runPromise(
          services.jobs.requesterAccess({ workspaceId, jobId, runId: `run_${randomUUID()}` }).pipe(Effect.flip),
        ),
      ).toMatchObject({
        _tag: "NotFound",
      });
    }
  });
});

it("refuses a failed run's old attempt before a replacement run claims and succeeds", async () => {
  await withWorkspaces(async ({ db, services, access }) => {
    await db.insert(tables.workspaceMemberships).values(access);
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "attempt-fencing",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const first = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    expect(await Effect.runPromise(services.jobs.claim(first, 2).pipe(Effect.flip))).toMatchObject({
      _tag: "StaleJobRun",
    });
    await Effect.runPromise(services.jobs.claim(first, 1));
    await Effect.runPromise(services.jobs.fail(first, { code: "FAILED", message: "Please retry", retryable: true }));
    const queued = await Effect.runPromise(services.jobs.retry(access, job.id));
    expect(
      await Effect.runPromise(
        services.jobs
          .claim(first, 1)
          .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "claimed" })),
      ),
    ).toBe("StaleJobRun");
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(queued);
    const second = { ...first, runId: `run_${randomUUID()}` };
    expect(await Effect.runPromise(services.jobs.claim(second, queued.attempts))).toMatchObject({
      status: "running",
      attempts: 2,
      workflowRunId: second.runId,
    });
    const completed = await Effect.runPromise(
      services.jobs.completeAnalysis(second, null, { ...analysisMetadata, content: analysisFixture }),
    );
    expect(completed.job).toMatchObject({
      status: "succeeded",
      resultAnalysisVersionId: completed.result.id,
    });
  });
});

it.concurrent("rejects invalid claim attempts without changing the queued job", async ({ expect }) => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: "invalid-attempt",
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    for (const attempt of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await Effect.runPromise(services.jobs.claim(ref, attempt).pipe(Effect.flip))).toMatchObject({
        _tag: "InvalidContent",
      });
    }
    expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(job);
  });
});

it.concurrent("honors the stored retry policy of a failed job", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    for (const retryable of [false, true, null]) {
      const job = await Effect.runPromise(
        services.jobs
          .create(access, {
            kind: "analyze_reference",
            sourceVideoId: source.id,
            idempotencyKey: randomUUID(),
          })
          .pipe(Effect.map(({ job }) => job)),
      );
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      await Effect.runPromise(services.jobs.claim(ref, 1));
      const failed = await Effect.runPromise(
        services.jobs.fail(ref, {
          code: "FAILED",
          message: "The job failed.",
          retryable: retryable ?? true,
        }),
      );
      if (retryable === null) {
        // Legacy failed jobs may have no stored error.
        await db
          .update(tables.jobs)
          .set({ error: null })
          .where(and(eq(tables.jobs.workspaceId, access.workspaceId), eq(tables.jobs.id, job.id)));
        expect((await Effect.runPromise(services.jobs.get(access, job.id))).error).toBeNull();
      }
      const outcome = await Effect.runPromise(
        services.jobs
          .retry(access, job.id)
          .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: (retried) => retried.status })),
      );
      const saved = await Effect.runPromise(services.jobs.get(access, job.id));
      if (retryable === false) {
        expect(outcome).toBe("JobNotRetryable");
        expect(saved).toEqual(failed);
      } else {
        expect(outcome).toBe("queued");
        expect(saved).toMatchObject({
          status: "queued",
          attempts: 2,
          workflowRunId: null,
          error: null,
          completedAt: null,
        });
      }
    }
  });
});

it.concurrent("rejects unstorable stage text without changing the job", async ({ expect }) => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: randomUUID(),
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    await Effect.runPromise(services.jobs.recordStage(ref, "prepare", { literal: "\\u0000", emoji: "\ud83d\ude00" }));
    for (const { label, text } of unstorableTextCases) {
      for (const { field, stage, output } of [
        { field: "stage", stage: text, output: {} },
        { field: "root JSON string", stage: "analyze", output: text },
        { field: "nested JSON string", stage: "analyze", output: { nested: [text] } },
        { field: "JSON key", stage: "analyze", output: { nested: [{ [text]: true }] } },
      ]) {
        const before = await Effect.runPromise(services.jobs.get(access, job.id));
        expect
          .soft(await outcomeTag(services.jobs.recordStage(ref, stage, output)), `${label}: ${field}`)
          .toBe("InvalidContent");
        expect
          .soft(await Effect.runPromise(services.jobs.get(access, job.id)), `${label}: ${field} unchanged`)
          .toEqual(before);
      }
    }
  });
});

it.concurrent("rejects unstorable job error text without changing the job", async ({ expect }) => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Reference" }));
    const job = await Effect.runPromise(
      services.jobs
        .create(access, {
          kind: "analyze_reference",
          sourceVideoId: source.id,
          idempotencyKey: randomUUID(),
        })
        .pipe(Effect.map(({ job }) => job)),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
    const before = await Effect.runPromise(services.jobs.claim(ref, 1));
    for (const { label, text } of unstorableTextCases) {
      for (const field of ["code", "message"]) {
        const error = { code: "FAILED", message: "Please retry", retryable: true, [field]: text };
        expect
          .soft(await outcomeTag(services.jobs.fail(ref, error)), `${label}: error.${field}`)
          .toBe("InvalidContent");
        expect
          .soft(await Effect.runPromise(services.jobs.get(access, job.id)), `${label}: error.${field} unchanged`)
          .toEqual(before);
      }
    }
  });
});

it.concurrent("rejects unstorable run IDs on every workflow method without changing the job", async ({ expect }) => {
  await withWorkspaces(async (context) => {
    const { services, access } = context;
    const { job } = await exportJob(context, randomUUID());
    for (const { label, text } of unstorableTextCases) {
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}${text}` };
      for (const { method, run } of [
        { method: "claim", run: () => outcomeTag(services.jobs.claim(ref, 1)) },
        { method: "recordStage", run: () => outcomeTag(services.jobs.recordStage(ref, "prepare", {})) },
        { method: "succeed", run: () => outcomeTag(services.jobs.succeed(ref, randomId(artifactIdSchema))) },
        {
          method: "fail",
          run: () => outcomeTag(services.jobs.fail(ref, { code: "FAILED", message: "Retry", retryable: true })),
        },
        { method: "requesterAccess", run: () => outcomeTag(services.jobs.requesterAccess(ref)) },
      ]) {
        const before = await Effect.runPromise(services.jobs.get(access, job.id));
        expect.soft(await run(), `${label}: ${method}.runId`).toBe("InvalidContent");
        expect
          .soft(await Effect.runPromise(services.jobs.get(access, job.id)), `${label}: ${method}.runId unchanged`)
          .toEqual(before);
      }
    }
  });
});

it("requires an uploaded source and identifies the single creator of an idempotent job", async () => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Awaiting upload" }));
    const request = { kind: "analyze_reference", sourceVideoId: source.id, idempotencyKey: "upload" } as const;
    expect(await Effect.runPromise(services.jobs.create(access, request).pipe(Effect.flip))).toMatchObject({
      _tag: "InvalidContent",
    });
    await Effect.runPromise(
      services.references.markUploaded(access, source.id, {
        pathname: "test/original",
        contentType: "video/mp4",
        sizeBytes: 1,
      }),
    );
    const inserted = await Effect.runPromise(services.jobs.create(access, request));
    expect(inserted.created).toBe(true);
    expect(await Effect.runPromise(services.jobs.create(access, request))).toEqual({
      job: inserted.job,
      created: false,
    });
    const blocker = await pool.connect();
    const pending: ReturnType<
      typeof Effect.runPromise<{ job: import("../../app/domain/records").Job; created: boolean }, unknown>
    >[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "INSERT INTO jobs (workspace_id, requested_by, source_video_id, kind, idempotency_key) VALUES ($1, $2, $3, 'analyze_reference', 'concurrent-ownership')",
        [access.workspaceId, access.clerkUserId, source.id],
      );
      pending.push(
        ...Array.from({ length: 2 }, () =>
          Effect.runPromise(services.jobs.create(access, { ...request, idempotencyKey: "concurrent-ownership" })),
        ),
      );
      await expect
        .poll(
          async () => {
            const { rows } = await blocker.query<{ count: number }>(`
          WITH RECURSIVE blocked(pid) AS (
            SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
            UNION
            SELECT locks.pid FROM pg_locks AS locks JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(locks.pid)) WHERE NOT locks.granted
          ) SELECT count(*)::int AS count FROM blocked
        `);
            return rows[0]?.count;
          },
          { timeout: 5_000, interval: 10 },
        )
        .toBe(2);
      await blocker.query("ROLLBACK");
      const results = await Promise.all(pending);
      expect(results.filter((result) => result.created)).toHaveLength(1);
      expect(new Set(results.map((result) => result.job.id)).size).toBe(1);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled(pending);
    }
  });
});

it.concurrent("reads the latest source job only within the caller's workspace", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Latest job" }));
    expect(await Effect.runPromise(services.jobs.latestForSource(access, source.id))).toBeNull();
    const request = { kind: "analyze_reference", sourceVideoId: source.id } as const;
    const first = await Effect.runPromise(services.jobs.create(access, { ...request, idempotencyKey: "older" }));
    const second = await Effect.runPromise(services.jobs.create(access, { ...request, idempotencyKey: "newer" }));
    await db
      .update(tables.jobs)
      .set({ createdAt: new Date("2020-01-01") })
      .where(eq(tables.jobs.id, first.job.id));
    await db
      .update(tables.jobs)
      .set({ createdAt: new Date("2021-01-01") })
      .where(eq(tables.jobs.id, second.job.id));
    expect(await Effect.runPromise(services.jobs.latestForSource(access, source.id))).toMatchObject({
      id: second.job.id,
    });
    expect(await Effect.runPromise(services.jobs.latestForSource(other, source.id))).toBeNull();
  });
});
