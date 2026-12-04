import { uploadedSource } from "./support";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { AnalysisVersionInput, JobRef } from "../../app/domain/records";
import * as tables from "../../app/db/schema";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "../domain-fixtures";
import {
  jobInputs,
  analysisMetadata,
  metadata,
  outcomeTag,
  pool,
  unstorableTextCases,
  withWorkspaces,
} from "./support";
import type { AnalysisVersionId, BriefVersionId } from "../../app/domain/ids";
import type { Job } from "../../app/domain/records";
import {
  analysisVersionIdSchema,
  briefVersionIdSchema,
  jobIdSchema,
  productVersionIdSchema,
} from "../../app/domain/ids";
import { randomId } from "../ids";

const completionKinds = ["analysis", "brief_create", "brief_append"] as const;

// Only isolated validation tests opt in; lock, replay and fencing tests stay serial.

type CompletionProvenance = Pick<AnalysisVersionInput, "origin" | "modelId" | "promptVersion" | "settings">;

async function completionJob(
  { db, services, access }: Parameters<Parameters<typeof withWorkspaces>[0]>[0],
  kind: (typeof completionKinds)[number],
) {
  await db.insert(tables.workspaceMemberships).values(access);
  if (kind === "analysis") {
    const source = await Effect.runPromise(uploadedSource(services, access, { title: "Completion source" }));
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
    return {
      job,
      ref,
      expected: null,
      initialVersions: 0,
      complete: (value: JobRef = ref, expected: string | null = null, provenance: Partial<CompletionProvenance> = {}) =>
        services.jobs
          .completeAnalysis(
            value,
            expected === "invalid"
              ? ("invalid" as AnalysisVersionId)
              : analysisVersionIdSchema.nullable().parse(expected),
            { ...analysisMetadata, content: analysisFixture, ...provenance },
          )
          .pipe(
            Effect.map(({ job, result }): { job: Job; resultId: AnalysisVersionId | BriefVersionId } => ({
              job,
              resultId: result.id,
            })),
          ),
      countVersions: async () => {
        const [row] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(tables.analysisVersions)
          .innerJoin(tables.analyses, eq(tables.analyses.id, tables.analysisVersions.analysisId))
          .where(
            and(eq(tables.analyses.workspaceId, access.workspaceId), eq(tables.analyses.sourceVideoId, source.id)),
          );
        return row?.count;
      },
      editHead: async (expected: string | null) => {
        const edited = await Effect.runPromise(
          services.references.appendAnalysisVersion(
            access,
            source.id,
            analysisVersionIdSchema.nullable().parse(expected),
            {
              ...analysisMetadata,
              origin: "user_edit",
              content: analysisFixture,
            },
          ),
        );
        return edited.id;
      },
    };
  }
  const subject = await jobInputs(services, access);
  const original =
    kind === "brief_append" ? await Effect.runPromise(services.briefs.create(access, subject.briefInput)) : null;
  const job = await Effect.runPromise(
    services.jobs
      .create(access, {
        kind: "generate_brief",
        analysisVersionId: subject.analysis.id,
        productVersionId: subject.product.id,
        ...(original ? { briefId: original.briefId, briefVersionId: original.id } : {}),
        idempotencyKey: randomUUID(),
      })
      .pipe(Effect.map(({ job }) => job)),
  );
  const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
  return {
    job,
    ref,
    expected: original?.id ?? null,
    initialVersions: original ? 1 : 0,
    complete: (
      value: JobRef = ref,
      expected: string | null = original?.id ?? null,
      provenance: Partial<CompletionProvenance> = {},
    ) =>
      services.jobs
        .completeBrief(
          value,
          expected === "invalid" ? ("invalid" as BriefVersionId) : briefVersionIdSchema.nullable().parse(expected),
          { ...subject.briefInput, ...provenance },
        )
        .pipe(
          Effect.map(({ job, result }): { job: Job; resultId: AnalysisVersionId | BriefVersionId } => ({
            job,
            resultId: result.id,
          })),
        ),
    countVersions: async () => {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(tables.briefVersions)
        .where(
          and(
            eq(tables.briefVersions.workspaceId, access.workspaceId),
            ...(original ? [eq(tables.briefVersions.briefId, original.briefId)] : []),
          ),
        );
      return row?.count;
    },
    editHead: async (expected: string | null) => {
      if (expected === null) throw new Error("A brief edit needs an existing version");
      const version = await Effect.runPromise(services.briefs.getVersion(access, briefVersionIdSchema.parse(expected)));
      const edited = await Effect.runPromise(
        services.briefs.append(access, version.briefId, version.id, { ...subject.briefInput, origin: "user_edit" }),
      );
      return edited.id;
    },
  };
}

it.each([false, true])(
  "completes an analysis job and replays its original result despite invalid new input (append: %s)",
  async (append) => {
    await withWorkspaces(async ({ db, services, access }) => {
      await db.insert(tables.workspaceMemberships).values(access);
      const source = await Effect.runPromise(uploadedSource(services, access, { title: "Completion source" }));
      const value = { ...analysisMetadata, content: analysisFixture };
      const original = append
        ? await Effect.runPromise(services.references.appendAnalysisVersion(access, source.id, null, value))
        : null;
      const job = await Effect.runPromise(
        services.jobs
          .create(access, {
            kind: "analyze_reference",
            sourceVideoId: source.id,
            idempotencyKey: "complete-analysis",
          })
          .pipe(Effect.map(({ job }) => job)),
      );
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      await Effect.runPromise(services.jobs.claim(ref, 1));
      const completed = await Effect.runPromise(services.jobs.completeAnalysis(ref, original?.id ?? null, value));
      expect(completed.job).toMatchObject({
        status: "succeeded",
        resultAnalysisVersionId: completed.result.id,
        completedAt: expect.any(String),
      });
      expect(completed.result).toMatchObject({
        version: append ? 2 : 1,
        workspaceId: access.workspaceId,
        createdBy: access.clerkUserId,
        origin: "fixture",
      });
      expect(
        await Effect.runPromise(
          services.jobs.completeAnalysis(ref, original?.id ?? null, { ...value, modelId: "different output" }),
        ),
      ).toEqual(completed);
      expect(
        await Effect.runPromise(services.jobs.completeAnalysis(ref, "invalid" as AnalysisVersionId, value)),
      ).toEqual(completed);
      for (const content of [
        { ...analysisFixture, reviewNotes: ["bad\u0000text"] },
        { ...analysisFixture, durationMs: 1 },
      ]) {
        expect(
          await Effect.runPromise(services.jobs.completeAnalysis(ref, original?.id ?? null, { ...value, content })),
        ).toEqual(completed);
      }
      expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(completed.job);
      const rows = await db
        .select({ id: tables.analysisVersions.id })
        .from(tables.analysisVersions)
        .where(eq(tables.analysisVersions.analysisId, completed.result.analysisId));
      expect(rows.map(({ id }) => id).sort()).toEqual([...(original ? [original.id] : []), completed.result.id].sort());
      expect(await Effect.runPromise(services.references.getAnalysisForSource(access, source.id))).toMatchObject({
        currentVersionId: completed.result.id,
      });
    });
  },
);

it.each(completionKinds)("serializes concurrent completions of the same %s run", async (kind) => {
  await withWorkspaces(async (context) => {
    const subject = await completionJob(context, kind);
    await Effect.runPromise(context.services.jobs.claim(subject.ref, 1));
    const complete = (provenance: Partial<CompletionProvenance> = {}) =>
      Effect.runPromise(subject.complete(subject.ref, subject.expected, provenance));
    const pending: ReturnType<typeof complete>[] = [];
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM jobs WHERE workspace_id = $1 AND id = $2 FOR UPDATE", [
        subject.ref.workspaceId,
        subject.ref.jobId,
      ]);
      pending.push(complete(), complete({ modelId: "different output" }));
      // The second waiter can be blocked by the first, so follow the lock queue from our connection.
      await expect
        .poll(
          async () => {
            const { rows } = await blocker.query<{ count: number }>(`
          WITH RECURSIVE blocked(pid) AS (
            SELECT pid FROM pg_locks
            WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
            UNION
            SELECT locks.pid FROM pg_locks AS locks
            JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(locks.pid))
            WHERE NOT locks.granted
          )
          SELECT count(*)::int AS count FROM blocked
        `);
            return rows[0]?.count;
          },
          { timeout: 5_000, interval: 10 },
        )
        .toBe(2);
    } finally {
      try {
        await blocker.query("ROLLBACK");
      } finally {
        blocker.release();
        await Promise.allSettled(pending);
      }
    }
    const [first, second] = await Promise.all(pending);
    if (!first || !second) throw new Error("Expected both completion results");
    expect(first).toEqual(second);
    expect(first.job).toMatchObject({
      status: "succeeded",
      [kind === "analysis" ? "resultAnalysisVersionId" : "resultBriefVersionId"]: first.resultId,
    });
    expect(await subject.countVersions()).toBe(subject.initialVersions + 1);
  });
});

it.each(completionKinds)("fences stale and inactive runs from completing %s without writing versions", async (kind) => {
  await withWorkspaces(async (context) => {
    const subject = await completionJob(context, kind);
    const { services, access } = context;
    expect(await outcomeTag(subject.complete())).toBe("StaleJobRun");
    expect(await subject.countVersions()).toBe(subject.initialVersions);
    const running = await Effect.runPromise(services.jobs.claim(subject.ref, 1));
    expect(await outcomeTag(subject.complete({ ...subject.ref, runId: `run_${randomUUID()}` }))).toBe("StaleJobRun");
    expect(await subject.countVersions()).toBe(subject.initialVersions);
    expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(running);
    const failed = await Effect.runPromise(
      services.jobs.fail(subject.ref, { code: "FAILED", message: "Please retry", retryable: true }),
    );
    expect(await outcomeTag(subject.complete())).toBe("StaleJobRun");
    expect(await subject.countVersions()).toBe(subject.initialVersions);
    expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(failed);
  });
});

it.each(completionKinds)(
  "refuses %s completion after its requester leaves without changing the running job",
  async (kind) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const { db, services, access } = context;
      const running = await Effect.runPromise(services.jobs.claim(subject.ref, 1));
      await db
        .delete(tables.workspaceMemberships)
        .where(eq(tables.workspaceMemberships.workspaceId, access.workspaceId));
      expect(await outcomeTag(subject.complete())).toBe("RequesterNotMember");
      expect(await subject.countVersions()).toBe(subject.initialVersions);
      expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(running);
    });
  },
);

it.each(completionKinds)(
  "replays a succeeded %s after membership and the head change, but refuses another run",
  async (kind) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const { db, services, access } = context;
      await Effect.runPromise(services.jobs.claim(subject.ref, 1));
      const completed = await Effect.runPromise(subject.complete());
      await subject.editHead(completed.resultId);
      await db
        .delete(tables.workspaceMemberships)
        .where(eq(tables.workspaceMemberships.workspaceId, access.workspaceId));
      expect(
        await Effect.runPromise(subject.complete(subject.ref, subject.expected, { modelId: "regenerated" })),
      ).toEqual(completed);
      expect(await outcomeTag(subject.complete({ ...subject.ref, runId: `run_${randomUUID()}` }))).toBe("StaleJobRun");
      expect(await subject.countVersions()).toBe(subject.initialVersions + 2);
      expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(completed.job);
    });
  },
);

it.each(["analysis", "brief_append"] as const)(
  "preserves a user edit when the %s job read an older head",
  async (kind) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const running = await Effect.runPromise(context.services.jobs.claim(subject.ref, 1));
      await subject.editHead(subject.expected);
      expect(await outcomeTag(subject.complete())).toBe("VersionConflict");
      expect(await subject.countVersions()).toBe(subject.initialVersions + 1);
      expect(await Effect.runPromise(context.services.jobs.get(context.access, subject.job.id))).toEqual(running);
    });
  },
);

it.concurrent.for(completionKinds)(
  "requires workflow provenance before writing a %s result",
  async (kind, { expect }) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const { services, access } = context;
      const running = await Effect.runPromise(services.jobs.claim(subject.ref, 1));
      const ai = { origin: "ai", modelId: "sample-model", promptVersion: "1", settings: {} } as const;
      for (const invalid of [
        { ...ai, origin: "user_edit" as const },
        { ...ai, modelId: null },
        { ...ai, promptVersion: null },
        { ...ai, settings: null },
        { ...ai, settings: { ["bad\u0000key"]: true } },
        ...unstorableTextCases.map(({ text }) => ({ ...ai, modelId: text })),
      ]) {
        expect(await outcomeTag(subject.complete(subject.ref, subject.expected, invalid))).toBe("InvalidContent");
        expect(await subject.countVersions()).toBe(subject.initialVersions);
        expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(running);
      }
      const completed = await Effect.runPromise(subject.complete(subject.ref, subject.expected, ai));
      const result =
        kind === "analysis"
          ? await Effect.runPromise(
              services.references.getAnalysisVersion(access, analysisVersionIdSchema.parse(completed.resultId)),
            )
          : await Effect.runPromise(services.briefs.getVersion(access, briefVersionIdSchema.parse(completed.resultId)));
      expect(result).toMatchObject(ai);
      expect(await subject.countVersions()).toBe(subject.initialVersions + 1);
    });
  },
);

it.concurrent.for(completionKinds)(
  "validates %s completion refs and running-job inputs and isolates workspaces",
  async (kind, { expect }) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const missing = { ...subject.ref, jobId: randomId(jobIdSchema) };
      for (const invalid of [
        { ...missing, workspaceId: "invalid" },
        { ...missing, jobId: "invalid" },
        { ...missing, runId: "" },
        ...unstorableTextCases.map(({ text }) => ({ ...missing, runId: text })),
      ]) {
        expect(await outcomeTag(subject.complete(invalid as JobRef))).toBe("InvalidContent");
      }
      expect(await outcomeTag(subject.complete(missing, "invalid"))).toBe("NotFound");
      expect(await outcomeTag(subject.complete(missing, subject.expected, { origin: "user_edit" }))).toBe("NotFound");
      for (const ref of [missing, { ...subject.ref, workspaceId: context.other.workspaceId }]) {
        expect(await outcomeTag(subject.complete(ref))).toBe("NotFound");
      }
      const running = await Effect.runPromise(context.services.jobs.claim(subject.ref, 1));
      expect(await outcomeTag(subject.complete(subject.ref, "invalid"))).toBe("InvalidContent");
      expect(await outcomeTag(subject.complete(subject.ref, subject.expected, { origin: "user_edit" }))).toBe(
        "InvalidContent",
      );
      expect(await subject.countVersions()).toBe(subject.initialVersions);
      expect(await Effect.runPromise(context.services.jobs.get(context.access, subject.job.id))).toEqual(running);
    });
  },
);

it.concurrent.for(["analysis", "brief_create"] as const)(
  "rejects completion of a %s job through the other result method",
  async (kind, { expect }) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const { db, services, access } = context;
      const running = await Effect.runPromise(services.jobs.claim(subject.ref, 1));
      const outcome =
        kind === "analysis"
          ? await outcomeTag(
              services.jobs.completeBrief(subject.ref, null, {
                ...metadata,
                content: briefFixture,
                analysisVersionId: randomId(analysisVersionIdSchema),
                productVersionId: randomId(productVersionIdSchema),
                options: { closeness: "close" },
              }),
            )
          : await outcomeTag(
              services.jobs.completeAnalysis(subject.ref, null, { ...analysisMetadata, content: analysisFixture }),
            );
      expect(outcome).toBe("InvalidContent");
      const versionTable = kind === "analysis" ? tables.briefVersions : tables.analysisVersions;
      const headTable = kind === "analysis" ? tables.briefs : tables.analyses;
      const [versions] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(versionTable)
        .where(eq(versionTable.workspaceId, access.workspaceId));
      const [heads] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(headTable)
        .where(eq(headTable.workspaceId, access.workspaceId));
      expect(versions?.count).toBe(kind === "analysis" ? 0 : 1);
      expect(heads?.count).toBe(kind === "analysis" ? 0 : 1);
      expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(running);
    });
  },
);

it.concurrent.for(["analysis", "brief_create"] as const)(
  "reports a succeeded %s job without its result as corrupt",
  async (kind, { expect }) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const { db, services, access } = context;
      await Effect.runPromise(services.jobs.claim(subject.ref, 1));
      await db
        .update(tables.jobs)
        .set({ status: "succeeded", completedAt: new Date() })
        .where(eq(tables.jobs.id, subject.job.id));
      const before = await Effect.runPromise(services.jobs.get(access, subject.job.id));
      expect(await outcomeTag(subject.complete())).toBe("DatabaseError");
      expect(await subject.countVersions()).toBe(subject.initialVersions);
      expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(before);
    });
  },
);

it.each(["brief_create", "brief_append"] as const)(
  "rejects the wrong expected-version shape for %s, but replays completed jobs first",
  async (kind) => {
    await withWorkspaces(async (context) => {
      const subject = await completionJob(context, kind);
      const { services, access } = context;
      const running = await Effect.runPromise(services.jobs.claim(subject.ref, 1));
      const wrongExpected = kind === "brief_create" ? randomId(briefVersionIdSchema) : null;
      expect(await outcomeTag(subject.complete(subject.ref, wrongExpected))).toBe("InvalidContent");
      expect(await subject.countVersions()).toBe(subject.initialVersions);
      expect(await Effect.runPromise(services.jobs.get(access, subject.job.id))).toEqual(running);
      const completed = await Effect.runPromise(subject.complete());
      const replay = await Effect.runPromise(
        services.jobs.completeBrief(subject.ref, wrongExpected, {
          ...metadata,
          content: briefFixture,
          analysisVersionId: randomId(analysisVersionIdSchema),
          productVersionId: randomId(productVersionIdSchema),
          options: { closeness: "close" },
        }),
      );
      expect(replay.job).toEqual(completed.job);
      expect(replay.result.id).toBe(completed.resultId);
      expect(await subject.countVersions()).toBe(subject.initialVersions + 1);
    });
  },
);

it.each([false, true])(
  "rolls back a brief result whose analysis or product differs from the job (append: %s)",
  async (append) => {
    await withWorkspaces(async ({ db, services, access }) => {
      await db.insert(tables.workspaceMemberships).values(access);
      const subject = await jobInputs(services, access);
      const original = append ? await Effect.runPromise(services.briefs.create(access, subject.briefInput)) : null;
      const job = await Effect.runPromise(
        services.jobs
          .create(access, {
            kind: "generate_brief",
            analysisVersionId: subject.analysis.id,
            productVersionId: subject.product.id,
            ...(original ? { briefId: original.briefId, briefVersionId: original.id } : {}),
            idempotencyKey: "subject-mismatch",
          })
          .pipe(Effect.map(({ job }) => job)),
      );
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      const running = await Effect.runPromise(services.jobs.claim(ref, 1));
      const differentAnalysis = await Effect.runPromise(
        services.references.appendAnalysisVersion(access, subject.source.id, subject.analysis.id, {
          ...analysisMetadata,
          content: analysisFixture,
        }),
      );
      const differentProduct = await Effect.runPromise(
        services.products.append(access, subject.product.productId, subject.product.id, {
          schemaVersion: 2,
          origin: "fixture",
          content: productFixture,
        }),
      );
      for (const mismatch of [{ analysisVersionId: differentAnalysis.id }, { productVersionId: differentProduct.id }]) {
        expect(
          await outcomeTag(
            services.jobs.completeBrief(ref, original?.id ?? null, {
              ...subject.briefInput,
              ...mismatch,
            }),
          ),
        ).toBe("InvalidContent");
        // These reads happen after the failed completion has finished rolling back.
        const versions = await db
          .select({ id: tables.briefVersions.id })
          .from(tables.briefVersions)
          .where(eq(tables.briefVersions.workspaceId, access.workspaceId));
        expect(versions).toEqual(original ? [{ id: original.id }] : []);
        const heads = await db
          .select({ id: tables.briefs.id, currentVersionId: tables.briefs.currentVersionId })
          .from(tables.briefs)
          .where(eq(tables.briefs.workspaceId, access.workspaceId));
        expect(heads).toEqual(original ? [{ id: original.briefId, currentVersionId: original.id }] : []);
        expect(await Effect.runPromise(services.jobs.get(access, job.id))).toEqual(running);
      }
      // A new completion needs the job and brief locks, proving the failed transactions have ended.
      const completed = await Effect.runPromise(
        services.jobs.completeBrief(ref, original?.id ?? null, subject.briefInput),
      );
      expect(completed.job).toMatchObject({ status: "succeeded", resultBriefVersionId: completed.result.id });
      const versions = await db
        .select({ id: tables.briefVersions.id })
        .from(tables.briefVersions)
        .where(eq(tables.briefVersions.workspaceId, access.workspaceId));
      expect(versions.map(({ id }) => id).sort()).toEqual(
        [...(original ? [original.id] : []), completed.result.id].sort(),
      );
      expect(completed.result.version).toBe(append ? 2 : 1);
    });
  },
);

it.each([false, true])(
  "completes brief generation and replays its result despite invalid new input (append: %s)",
  async (append) => {
    await withWorkspaces(async ({ db, services, access }) => {
      await db.insert(tables.workspaceMemberships).values(access);
      const subject = await jobInputs(services, access);
      const original = append ? await Effect.runPromise(services.briefs.create(access, subject.briefInput)) : null;
      const request = {
        kind: "generate_brief" as const,
        analysisVersionId: subject.analysis.id,
        productVersionId: subject.product.id,
        ...(original ? { briefId: original.briefId, briefVersionId: original.id } : {}),
        idempotencyKey: "complete-brief",
      };
      const job = await Effect.runPromise(services.jobs.create(access, request).pipe(Effect.map(({ job }) => job)));
      const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: `run_${randomUUID()}` };
      await Effect.runPromise(services.jobs.claim(ref, 1));
      const completed = await Effect.runPromise(
        services.jobs.completeBrief(ref, original?.id ?? null, subject.briefInput),
      );
      expect(completed.job).toMatchObject({
        status: "succeeded",
        resultBriefVersionId: completed.result.id,
        briefId: original?.briefId ?? null,
        completedAt: expect.any(String),
      });
      expect(completed.result).toMatchObject({
        version: append ? 2 : 1,
        workspaceId: access.workspaceId,
        createdBy: access.clerkUserId,
        analysisVersionId: subject.analysis.id,
        productVersionId: subject.product.id,
      });
      if (original) expect(completed.result.briefId).toBe(original.briefId);
      expect(
        await Effect.runPromise(
          services.jobs.completeBrief(ref, original?.id ?? null, {
            ...subject.briefInput,
            modelId: "different output",
          }),
        ),
      ).toEqual(completed);
      expect(
        await Effect.runPromise(services.jobs.completeBrief(ref, "invalid" as BriefVersionId, subject.briefInput)),
      ).toEqual(completed);
      expect(
        await Effect.runPromise(
          services.jobs.completeBrief(ref, original?.id ?? null, {
            ...subject.briefInput,
            content: { ...briefFixture, conceptName: "bad\u0000text" },
          }),
        ),
      ).toEqual(completed);
      expect(await Effect.runPromise(services.jobs.create(access, request).pipe(Effect.map(({ job }) => job)))).toEqual(
        completed.job,
      );
      const rows = await db
        .select({ id: tables.briefVersions.id })
        .from(tables.briefVersions)
        .where(eq(tables.briefVersions.briefId, completed.result.briefId));
      expect(rows).toHaveLength(append ? 2 : 1);
      expect(await Effect.runPromise(services.briefs.getCurrent(access, completed.result.briefId))).toMatchObject({
        version: completed.result,
      });
    });
  },
);
