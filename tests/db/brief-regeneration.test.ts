import { drizzle } from "drizzle-orm/node-postgres";
import { makeJobs } from "../../app/domain/jobs.server";
import { sql } from "drizzle-orm";
import { briefOptionsDigest } from "../../app/domain/brief-generation-options";
import { jobIdSchema } from "../../app/domain/ids";
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, it } from "vitest";
import * as tables from "../../app/db/schema";
import { jobInputs, jobSubjects, outcomeTag, withWorkspaces, pool } from "./support";

it("stores the regeneration base and compares it during idempotent request replay", async () => {
  await withWorkspaces(async ({ services, access, other }) => {
    const { analysis, product, brief, briefInput } = await jobSubjects(services, access);
    const request = {
      kind: "generate_brief" as const,
      briefId: brief.briefId,
      briefVersionId: brief.id,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      idempotencyKey: "regeneration",
    };
    const first = await Effect.runPromise(services.jobs.create(access, request));
    expect(first).toMatchObject({ created: true, job: { briefId: brief.briefId, briefVersionId: brief.id } });
    expect(await Effect.runPromise(services.jobs.create(access, request))).toEqual({ ...first, created: false });
    expect(
      await Effect.runPromise(
        services.jobs.create(access, {
          ...request,
          options: { closeness: "close", adCode: "", creatorType: "", offer: "", allowOnScreenText: false },
        }),
      ),
    ).toEqual({ ...first, created: false });
    const next = await Effect.runPromise(services.briefs.append(access, brief.briefId, brief.id, briefInput));
    expect(await outcomeTag(services.jobs.create(access, { ...request, briefVersionId: next.id }))).toBe(
      "IdempotencyConflict",
    );
    expect(await Effect.runPromise(services.jobs.latestForBrief(access, brief.briefId))).toMatchObject({
      id: first.job.id,
    });
    expect(await Effect.runPromise(services.jobs.latestForBrief(other, brief.briefId))).toBeNull();
  });
});

it.concurrent("rejects a generation base without a brief and a target brief without a base in Postgres", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const { analysis, product, brief } = await jobSubjects(services, access);
    for (const target of [{ briefVersionId: brief.id }, { briefId: brief.briefId }]) {
      await expect(
        db.insert(tables.jobs).values({
          workspaceId: access.workspaceId,
          requestedBy: access.clerkUserId,
          kind: "generate_brief",
          analysisVersionId: analysis.id,
          productVersionId: product.id,
          idempotencyKey: randomUUID(),
          ...target,
        }),
      ).rejects.toMatchObject({ cause: { constraint: "jobs_subject_check" } });
    }
  });
});

it("completes regeneration by appending an AI version and replays without appending twice", async () => {
  await withWorkspaces(async ({ services, access, db }) => {
    await db.insert(tables.workspaceMemberships).values(access);
    const { analysis, product, brief, briefInput } = await jobSubjects(services, access);
    const { job } = await Effect.runPromise(
      services.jobs.create(access, {
        kind: "generate_brief",
        briefId: brief.briefId,
        briefVersionId: brief.id,
        analysisVersionId: analysis.id,
        productVersionId: product.id,
        idempotencyKey: "append",
      }),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: randomUUID() };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    const generated = {
      ...briefInput,
      origin: "ai" as const,
      modelId: "test-model",
      promptVersion: "test-prompt",
      settings: {},
    };
    const first = await Effect.runPromise(services.jobs.completeBrief(ref, brief.id, generated));
    expect(first).toMatchObject({
      job: { status: "succeeded" },
      result: { briefId: brief.briefId, version: 2, origin: "ai" },
    });
    expect(await Effect.runPromise(services.jobs.completeBrief(ref, brief.id, generated))).toEqual(first);
    expect((await Effect.runPromise(services.briefs.getCurrent(access, brief.briefId))).version.id).toBe(
      first.result.id,
    );
    expect(await Effect.runPromise(services.briefs.listVersions(access, brief.briefId, 10))).toHaveLength(2);
  });
});

it("keeps a newer edit when regeneration completes from an old base", async () => {
  await withWorkspaces(async ({ services, access, db }) => {
    await db.insert(tables.workspaceMemberships).values(access);
    const { analysis, product, brief, briefInput } = await jobSubjects(services, access);
    const { job } = await Effect.runPromise(
      services.jobs.create(access, {
        kind: "generate_brief",
        briefId: brief.briefId,
        briefVersionId: brief.id,
        analysisVersionId: analysis.id,
        productVersionId: product.id,
        idempotencyKey: "conflict",
      }),
    );
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: randomUUID() };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    const edit = await Effect.runPromise(services.briefs.append(access, brief.briefId, brief.id, briefInput));
    expect(await outcomeTag(services.jobs.completeBrief(ref, brief.id, briefInput))).toBe("VersionConflict");
    // Supplying the new head cannot change the base already accepted with the request.
    expect(await outcomeTag(services.jobs.completeBrief(ref, edit.id, briefInput))).toBe("InvalidContent");
    expect((await Effect.runPromise(services.briefs.getCurrent(access, brief.briefId))).version.id).toBe(edit.id);
    expect(await Effect.runPromise(services.briefs.listVersions(access, brief.briefId, 10))).toHaveLength(2);
  });
});

it.concurrent("rejects a base version belonging to a different brief", async ({ expect }) => {
  await withWorkspaces(async ({ services, access }) => {
    const { analysis, product, briefInput } = await jobInputs(services, access);
    const first = await Effect.runPromise(services.briefs.create(access, briefInput));
    const second = await Effect.runPromise(services.briefs.create(access, briefInput));
    expect(
      await outcomeTag(
        services.jobs.create(access, {
          kind: "generate_brief",
          briefId: first.briefId,
          briefVersionId: second.id,
          analysisVersionId: analysis.id,
          productVersionId: product.id,
          idempotencyKey: "wrong-base",
        }),
      ),
    ).toBe("InvalidContent");
  });
});

it("finds regeneration requests for the exact brief, base, and product version", async () => {
  await withWorkspaces(async ({ services, access }) => {
    const { analysis, product, brief, briefInput } = await jobSubjects(services, access);
    const request = {
      kind: "generate_brief" as const,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      briefId: brief.briefId,
      briefVersionId: brief.id,
      idempotencyKey: "original-product",
    };
    const first = await Effect.runPromise(services.jobs.create(access, request));
    const changedProduct = await Effect.runPromise(
      services.products.append(access, product.productId, product.id, {
        schemaVersion: 2,
        origin: "user",
        content: product.content,
      }),
    );
    const second = await Effect.runPromise(
      services.jobs.create(access, {
        ...request,
        productVersionId: changedProduct.id,
        idempotencyKey: "changed-product",
      }),
    );
    const changedBrief = await Effect.runPromise(services.briefs.append(access, brief.briefId, brief.id, briefInput));
    const third = await Effect.runPromise(
      services.jobs.create(access, {
        ...request,
        briefVersionId: changedBrief.id,
        productVersionId: changedProduct.id,
        idempotencyKey: "changed-base",
      }),
    );
    await Effect.runPromise(
      services.jobs.create(access, {
        kind: "generate_brief",
        analysisVersionId: analysis.id,
        productVersionId: changedProduct.id,
        idempotencyKey: "new-brief",
      }),
    );
    expect((await Effect.runPromise(services.jobs.latestForBrief(access, brief.briefId)))?.id).toBe(third.job.id);
    expect(
      (
        await Effect.runPromise(
          services.jobs.latestForBrief(access, brief.briefId, {
            briefVersionId: brief.id,
            productVersionId: product.id,
          }),
        )
      )?.id,
    ).toBe(first.job.id);
    expect(
      (
        await Effect.runPromise(
          services.jobs.latestForBrief(access, brief.briefId, {
            briefVersionId: brief.id,
            productVersionId: changedProduct.id,
          }),
        )
      )?.id,
    ).toBe(second.job.id);
    expect(
      await Effect.runPromise(
        services.jobs.latestForBrief(access, brief.briefId, {
          briefVersionId: changedBrief.id,
          productVersionId: product.id,
        }),
      ),
    ).toBeNull();
  });
});

it.concurrent("persists regeneration choices, rejects mismatched replays, and completes using code-owned metadata", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access, db }) => {
    await db.insert(tables.workspaceMemberships).values(access);
    const { analysis, product, briefInput, brief } = await jobSubjects(services, access);
    const options = {
      closeness: "close" as const,
      adCode: "EG-051 | code\nnext",
      creatorType: "Retainer",
      offer: "67% off",
      allowOnScreenText: true,
    };
    const request = {
      kind: "generate_brief" as const,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      briefId: brief.briefId,
      briefVersionId: brief.id,
      idempotencyKey: `regenerate:${brief.briefId}:${brief.id}:${product.id}:${briefOptionsDigest(options)}`,
      options,
    };
    const { job } = await Effect.runPromise(services.jobs.create(access, request));
    expect((await Effect.runPromise(services.jobs.get(access, job.id))).options).toEqual(options);
    expect(
      await outcomeTag(services.jobs.create(access, { ...request, options: { ...options, offer: "66% off" } })),
    ).toBe("IdempotencyConflict");
    const ref = { workspaceId: access.workspaceId, jobId: job.id, runId: randomUUID() };
    await Effect.runPromise(services.jobs.claim(ref, 1));
    const { result } = await Effect.runPromise(
      services.jobs.completeBrief(ref, brief.id, {
        ...briefInput,
        content: { ...briefInput.content, adCode: "model code", creatorType: "model type", offer: "model offer" },
      }),
    );
    const read = await Effect.runPromise(services.briefs.getVersion(access, result.id));
    expect(read).toMatchObject({
      schemaVersion: 3,
      content: { adCode: options.adCode, creatorType: "Retainer", offer: "67% off" },
      options: { closeness: "close", offer: "67% off", allowOnScreenText: true },
    });
    expect(
      await Effect.runPromise(
        services.jobs.completeBrief(ref, brief.id, {
          ...briefInput,
          content: { ...briefInput.content, conceptName: "bad\u0000replay" },
        }),
      ),
    ).toMatchObject({ result: { id: result.id } });
  });
});

it.concurrent("defaults existing job choices and rejects non-object job options in Postgres", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const { analysis, product } = await jobSubjects(services, access);
    const request = {
      workspaceId: access.workspaceId,
      requestedBy: access.clerkUserId,
      kind: "generate_brief" as const,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
    };
    const [row] = await db
      .insert(tables.jobs)
      .values({ ...request, idempotencyKey: randomUUID() })
      .returning();
    if (!row) throw new Error("Expected job");
    expect((await Effect.runPromise(services.jobs.get(access, jobIdSchema.parse(row.id)))).options).toEqual({
      closeness: "close",
    });
    for (const options of [sql`'null'::jsonb`, [], "invalid", 1, true]) {
      await expect(
        db.insert(tables.jobs).values({ ...request, idempotencyKey: randomUUID(), options }),
      ).rejects.toMatchObject({ cause: { constraint: "jobs_options_check" } });
    }
  });
});

it.concurrent("finds the earlier job for matching generation options even when a newer choice exists", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access }) => {
    const { analysis, product, brief } = await jobSubjects(services, access);
    const inputs = { briefVersionId: brief.id, productVersionId: product.id };
    const options = { closeness: "close" as const, offer: "67% off", allowOnScreenText: false };
    const request = {
      kind: "generate_brief" as const,
      briefId: brief.briefId,
      ...inputs,
      analysisVersionId: analysis.id,
      options,
    };
    const first = await Effect.runPromise(services.jobs.create(access, { ...request, idempotencyKey: "first-choice" }));
    const second = await Effect.runPromise(
      services.jobs.create(access, {
        ...request,
        options: { ...options, allowOnScreenText: true },
        idempotencyKey: "second-choice",
      }),
    );
    expect((await Effect.runPromise(services.jobs.latestForBrief(access, brief.briefId)))?.id).toBe(second.job.id);
    expect(
      (await Effect.runPromise(services.jobs.latestForBrief(access, brief.briefId, { ...inputs, options })))?.id,
    ).toBe(first.job.id);
  });
});

it("returns one initial brief job when different generation choices race past the first lookup", async () => {
  await withWorkspaces(async ({ services, access }) => {
    const { analysis, product } = await jobInputs(services, access);
    const request = {
      kind: "generate_brief" as const,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      idempotencyKey: `brief:${analysis.id}:${product.id}`,
      options: { closeness: "close" as const, offer: "67% off" },
    };
    const create = (options: typeof request.options) =>
      Effect.runPromise(services.jobs.create(access, { ...request, options }));
    const pending: ReturnType<typeof create>[] = [];
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      // An uncommitted domain write fences both inserts without making the job visible to their lookups.
      await Effect.runPromise(makeJobs(drizzle(blocker, { schema: tables })).create(access, request));
      pending.push(create(request.options), create({ ...request.options, offer: "66% off" }));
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
          { timeout: 5000, interval: 10 },
        )
        .toBe(2);
      await blocker.query("ROLLBACK");
      const results = await Promise.all(pending);
      expect(results.filter((result) => result.created)).toHaveLength(1);
      expect(new Set(results.map((result) => result.job.id)).size).toBe(1);
      expect(results[0]?.job).toEqual(results[1]?.job);
      const first = results[0];
      if (!first) throw new Error("Expected the existing job");
      expect(await Effect.runPromise(services.jobs.get(access, first.job.id))).toEqual(first.job);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled(pending);
    }
  });
});

it.concurrent.each([{}, { tone: "Warm", targetDurationMs: 5000 }])(
  "agrees on omitted and explicit option defaults in lookup, key and replay: %j",
  async (extra) => {
    await withWorkspaces(async ({ services, access }) => {
      const { analysis, product, brief } = await jobSubjects(services, access);
      const omitted = { closeness: "close" as const, ...extra };
      const explicit = { ...omitted, adCode: "", creatorType: "", offer: "", allowOnScreenText: false };
      const inputs = { briefVersionId: brief.id, productVersionId: product.id };
      const request = {
        kind: "generate_brief" as const,
        briefId: brief.briefId,
        analysisVersionId: analysis.id,
        ...inputs,
      };
      const key = `regenerate:${brief.briefId}:${brief.id}:${product.id}:${briefOptionsDigest(omitted)}`;
      const explicitKey = `regenerate:${brief.briefId}:${brief.id}:${product.id}:${briefOptionsDigest(explicit)}`;
      expect(explicitKey).toBe(key);
      const first = await Effect.runPromise(
        services.jobs.create(access, { ...request, options: omitted, idempotencyKey: key }),
      );
      await Effect.runPromise(
        services.jobs.create(access, {
          ...request,
          options: { ...explicit, offer: "67% off" },
          idempotencyKey: "newer-choice",
        }),
      );
      expect(
        (await Effect.runPromise(services.jobs.latestForBrief(access, brief.briefId, { ...inputs, options: explicit })))
          ?.id,
      ).toBe(first.job.id);
      expect(
        await Effect.runPromise(
          services.jobs.create(access, { ...request, options: explicit, idempotencyKey: explicitKey }),
        ),
      ).toEqual({ ...first, created: false });
      const newer = await Effect.runPromise(
        services.jobs.create(access, { ...request, options: explicit, idempotencyKey: "explicit-defaults" }),
      );
      expect(
        (await Effect.runPromise(services.jobs.latestForBrief(access, brief.briefId, { ...inputs, options: omitted })))
          ?.id,
      ).toBe(newer.job.id);
    });
  },
);
