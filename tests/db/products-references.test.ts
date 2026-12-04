import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { makeProducts } from "../../app/domain/products.server";
import { makeReferences, appendAnalysisVersion } from "../../app/domain/references.server";
import { input, transaction } from "../../app/domain/persistence.server";
import { analysisVersionInputSchema } from "../../app/domain/records";
import { sampleAnalysis, sampleProduct, sampleProductV2, sampleBriefFor } from "../../app/domain/fixtures";
import * as tables from "../../app/db/schema";
import { analysisFixture, productFixture } from "../domain-fixtures";
import { analysisMetadata, outcomeTag, withWorkspaces } from "./support";
import { artifactIdSchema, productIdSchema, productVersionIdSchema, sourceVideoIdSchema } from "../../app/domain/ids";
import type { SourceVideoId } from "../../app/domain/ids";
import { randomId } from "../ids";

const analysisScene = analysisFixture.scenes[0];
if (!analysisScene) throw new Error("Expected fixture scenes");

// Only isolated tests opt in; append races retain the pool for their concurrent calls.

it.concurrent("reports malformed workflow-facing source IDs as invalid input before querying Postgres", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access }) => {
    expect(await outcomeTag(services.references.getWithCurrentAnalysis(access, "not-a-uuid" as SourceVideoId))).toBe(
      "InvalidContent",
    );
  });
});

it.concurrent("validates workflow input snapshot IDs before querying Postgres", async ({ expect }) => {
  await withWorkspaces(async ({ services, access }) => {
    expect(
      await outcomeTag(
        services.references.getAnalysisVersion(access, "bad" as import("../../app/domain/ids").AnalysisVersionId),
      ),
    ).toBe("InvalidContent");
    expect(
      await outcomeTag(services.products.getVersion(access, "bad" as import("../../app/domain/ids").ProductVersionId)),
    ).toBe("InvalidContent");
  });
});

it.concurrent("selects the hand-written brief after a JSONB round trip and the generic template after a stored product edit", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access }) => {
    const source = await Effect.runPromise(
      services.references.createSource(access, { title: "Sample: under-eye patches reference" }),
    );
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: sampleAnalysis,
      }),
    );
    const product = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: sampleProductV2 }),
    );
    const [readAnalysis, readProduct] = await Promise.all([
      Effect.runPromise(services.references.getAnalysisVersion(access, analysis.id)),
      Effect.runPromise(services.products.getVersion(access, product.id)),
    ]);
    expect(
      sampleBriefFor(readAnalysis.content, readProduct.content).beats[0]?.talkingPoints[0]?.segments[0]?.text,
    ).toBe(
      "Say your age in your own words within the first 3 seconds. Frame under-eye bags and lines as natural aging and lost elasticity.",
    );

    const edited = await Effect.runPromise(
      services.products.append(access, readProduct.productId, readProduct.id, {
        schemaVersion: 2,
        origin: "fixture",
        content: { ...readProduct.content, name: "Edited Instant Lift Eye Gel" },
      }),
    );
    const readEdited = await Effect.runPromise(services.products.getVersion(access, edited.id));
    const generic = sampleBriefFor(readAnalysis.content, readEdited.content);
    expect(generic.beats[0]?.talkingPoints[0]?.segments[0]?.text).toContain("Introduce Edited Instant Lift Eye Gel");
    expect(generic.overview.concept).toContain("Generic development template, not AI output");
    expect(generic.overview.concept).toContain("It doesn't follow the product's brief rules");
  });
});

it("round-trips versioned JSONB, protects stale appends under concurrency, and hides foreign records", async () => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const first = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    expect((await Effect.runPromise(services.products.getVersion(access, first.id))).content).toEqual(productFixture);
    const outcomes = await Promise.all(
      ["First edit", "Second edit"].map((name) =>
        Effect.runPromise(
          services.products
            .append(access, first.productId, first.id, {
              schemaVersion: 2,
              origin: "user",
              content: { ...productFixture, name },
            })
            .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: (row) => row.version })),
        ),
      ),
    );
    expect(outcomes.sort()).toEqual([2, "VersionConflict"]);
    const { product: current } = await Effect.runPromise(services.products.getCurrent(access, first.productId));
    expect(current).toMatchObject({ versionCounter: 2, currentVersionId: expect.any(String) });
    expect(current.currentVersionId).not.toBe(first.id);
    expect((await Effect.runPromise(services.products.getVersion(access, first.id))).content.name).toBe("Sample cream");
    expect(
      await Effect.runPromise(services.products.getCurrent(other, first.productId).pipe(Effect.flip)),
    ).toMatchObject({
      _tag: "NotFound",
    });
    expect(
      await Effect.runPromise(services.products.getCurrent(access, randomId(productIdSchema)).pipe(Effect.flip)),
    ).toMatchObject({
      _tag: "NotFound",
    });
    expect(await Effect.runPromise(services.products.listCurrent(other, 50))).toEqual([]);
    await db
      .update(tables.productVersions)
      .set({ schemaVersion: 99 })
      .where(and(eq(tables.productVersions.workspaceId, access.workspaceId), eq(tables.productVersions.id, first.id)));
    expect(await Effect.runPromise(services.products.getVersion(access, first.id).pipe(Effect.flip))).toMatchObject({
      _tag: "DatabaseError",
    });
  });
});

it.concurrent("joins current products and analyses in creation order and excludes archived and foreign sources and products", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const productInput = { schemaVersion: 2, origin: "fixture", content: productFixture } as const;
    const older = await Effect.runPromise(services.products.create(access, productInput));
    const newer = await Effect.runPromise(services.products.create(access, productInput));
    const archived = await Effect.runPromise(services.products.create(access, productInput));
    const foreign = await Effect.runPromise(services.products.create(other, productInput));
    const edited = await Effect.runPromise(
      services.products.append(access, older.productId, older.id, {
        ...productInput,
        content: { ...productFixture, name: "Updated older product" },
      }),
    );
    await db
      .update(tables.products)
      .set({ createdAt: new Date("2026-01-01") })
      .where(eq(tables.products.id, older.productId));
    await db
      .update(tables.products)
      .set({ createdAt: new Date("2026-02-01") })
      .where(eq(tables.products.id, newer.productId));
    await db.update(tables.products).set({ archivedAt: new Date() }).where(eq(tables.products.id, archived.productId));
    const products = await Effect.runPromise(services.products.listCurrent(access, 50));
    expect(products.map(({ product }) => product.id)).toEqual([newer.productId, older.productId]);
    expect(products.map(({ version }) => version)).toEqual([newer, edited]);
    expect(await Effect.runPromise(services.products.getCurrent(access, older.productId))).toMatchObject({
      product: { id: older.productId, currentVersionId: edited.id },
      version: edited,
    });
    expect(
      (await Effect.runPromise(services.products.listCurrent(other, 50))).map(({ product }) => product.id),
    ).toEqual([foreign.productId]);
    expect(
      await Effect.runPromise(services.products.getCurrent(access, archived.productId).pipe(Effect.flip)),
    ).toMatchObject({ _tag: "NotFound" });

    const oldSource = await Effect.runPromise(services.references.createSource(access, { title: "Older reference" }));
    const newSource = await Effect.runPromise(services.references.createSource(access, { title: "Newer reference" }));
    const archivedSource = await Effect.runPromise(
      services.references.createSource(access, { title: "Archived reference" }),
    );
    const foreignSource = await Effect.runPromise(
      services.references.createSource(other, { title: "Foreign reference" }),
    );
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, oldSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const foreignAnalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(other, foreignSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    await db
      .update(tables.sourceVideos)
      .set({ createdAt: new Date("2026-01-01") })
      .where(eq(tables.sourceVideos.id, oldSource.id));
    await db
      .update(tables.sourceVideos)
      .set({ createdAt: new Date("2026-02-01") })
      .where(eq(tables.sourceVideos.id, newSource.id));
    await db
      .update(tables.sourceVideos)
      .set({ archivedAt: new Date() })
      .where(eq(tables.sourceVideos.id, archivedSource.id));
    const references = await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 50));
    expect(references.map(({ source }) => source.id)).toEqual([newSource.id, oldSource.id]);
    expect(references.map(({ analysis }) => analysis)).toEqual([
      null,
      { id: analysis.id, version: analysis.version, origin: analysis.origin },
    ]);
    expect(await Effect.runPromise(services.references.listWithCurrentAnalysis(other, 50))).toEqual([
      {
        source: foreignSource,
        analysis: { id: foreignAnalysis.id, version: foreignAnalysis.version, origin: foreignAnalysis.origin },
      },
    ]);
    for (const id of [foreignSource.id, randomId(sourceVideoIdSchema), archivedSource.id]) {
      expect(
        await Effect.runPromise(services.references.getWithCurrentAnalysis(access, id).pipe(Effect.flip)),
      ).toMatchObject({ _tag: "NotFound" });
    }
  });
});

it("exposes current analysis heads and allows a new head after archival while preserving old snapshots", async () => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Reference" }));
    expect(await Effect.runPromise(services.references.getWithCurrentAnalysis(access, source.id))).toEqual({
      source,
      analysis: null,
    });
    expect(await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 50))).toEqual([
      { source, analysis: null },
    ]);
    expect(
      await Effect.runPromise(services.references.getAnalysisForSource(access, source.id).pipe(Effect.flip)),
    ).toMatchObject({ _tag: "NotFound" });
    const first = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const head = await Effect.runPromise(services.references.getAnalysisForSource(access, source.id));
    expect(head).toMatchObject({ id: first.analysisId, currentVersionId: first.id, versionCounter: 1 });
    expect(await Effect.runPromise(services.references.getWithCurrentAnalysis(access, source.id))).toEqual({
      source,
      analysis: first,
    });
    expect(
      await Effect.runPromise(services.references.getAnalysisForSource(other, source.id).pipe(Effect.flip)),
    ).toMatchObject({ _tag: "NotFound" });
    const edited = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, head.currentVersionId, {
        ...analysisMetadata,
        origin: "user_edit",
        content: analysisFixture,
      }),
    );
    expect(
      (await Effect.runPromise(services.references.getAnalysisForSource(access, source.id))).currentVersionId,
    ).toBe(edited.id);
    await db
      .update(tables.analyses)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(tables.analyses.workspaceId, access.workspaceId), eq(tables.analyses.id, head.id)));
    expect(await Effect.runPromise(services.references.getWithCurrentAnalysis(access, source.id))).toEqual({
      source,
      analysis: null,
    });
    expect(await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 50))).toEqual([
      { source, analysis: null },
    ]);
    expect(
      await Effect.runPromise(services.references.getAnalysisForSource(access, source.id).pipe(Effect.flip)),
    ).toMatchObject({ _tag: "NotFound" });
    const outcomes = await Promise.all(
      Array.from({ length: 2 }, () =>
        Effect.runPromise(
          services.references
            .appendAnalysisVersion(access, source.id, null, { ...analysisMetadata, content: analysisFixture })
            .pipe(
              Effect.match({ onFailure: (error) => ({ error: error._tag }), onSuccess: (row) => ({ version: row }) }),
            ),
        ),
      ),
    );
    expect(outcomes.filter((outcome) => "error" in outcome)).toEqual([{ error: "VersionConflict" }]);
    const active = await Effect.runPromise(services.references.getAnalysisForSource(access, source.id));
    expect(active.id).not.toBe(head.id);
    expect(active.versionCounter).toBe(1);
    expect((await Effect.runPromise(services.references.getAnalysisVersion(access, first.id))).content).toEqual(
      analysisFixture,
    );
    await expect(
      db.insert(tables.analyses).values({ workspaceId: access.workspaceId, sourceVideoId: source.id }),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
    expect(
      await db
        .select()
        .from(tables.analyses)
        .where(and(eq(tables.analyses.workspaceId, access.workspaceId), eq(tables.analyses.sourceVideoId, source.id))),
    ).toHaveLength(2);
  });
});

it.concurrent("rejects unsupported analysis text as InvalidContent without leaving a head or version", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Reference" }));
    const result = await outcomeTag(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: {
          ...analysisFixture,
          scenes: [{ ...analysisScene, dialogue: "Bad\u0000dialogue" }],
        },
      }),
    );
    expect.soft(result).toBe("InvalidContent");
    // The call has finished, so these reads observe its committed or rolled-back result.
    expect(
      await db
        .select({ id: tables.analyses.id })
        .from(tables.analyses)
        .where(and(eq(tables.analyses.workspaceId, access.workspaceId), eq(tables.analyses.sourceVideoId, source.id))),
    ).toEqual([]);
    expect(
      await db
        .select({ id: tables.analysisVersions.id })
        .from(tables.analysisVersions)
        .innerJoin(tables.analyses, eq(tables.analyses.id, tables.analysisVersions.analysisId))
        .where(and(eq(tables.analyses.workspaceId, access.workspaceId), eq(tables.analyses.sourceVideoId, source.id))),
    ).toEqual([]);
  });
});

it.concurrent("requires complete AI provenance on direct analysis version inserts", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "AI analysis" }));
    const analysisId = randomUUID();
    await db
      .insert(tables.analyses)
      .values({ id: analysisId, workspaceId: access.workspaceId, sourceVideoId: source.id });
    const value: typeof tables.analysisVersions.$inferInsert = {
      id: randomUUID(),
      workspaceId: access.workspaceId,
      analysisId,
      version: 1,
      schemaVersion: 2,
      origin: "ai",
      modelId: "sample-model",
      promptVersion: "1",
      settings: { temperature: 0 },
      content: analysisFixture,
    };
    for (const field of ["modelId", "promptVersion", "settings"]) {
      await expect(db.insert(tables.analysisVersions).values({ ...value, [field]: null })).rejects.toMatchObject({
        cause: { code: "23514", constraint: "analysis_versions_ai_provenance_check" },
      });
    }
    for (const settings of [sql`'null'::jsonb`, sql`'[]'::jsonb`]) {
      await expect(db.insert(tables.analysisVersions).values({ ...value, settings })).rejects.toMatchObject({
        cause: { code: "23514", constraint: "analysis_versions_ai_provenance_check" },
      });
    }
    expect(
      await db.insert(tables.analysisVersions).values(value).returning({ id: tables.analysisVersions.id }),
    ).toEqual([{ id: value.id }]);
  });
});

it.concurrent("requires model details for AI analysis appends without writing rejected versions", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "AI analysis" }));
    const value = {
      ...analysisMetadata,
      origin: "ai" as const,
      modelId: "sample-model",
      promptVersion: "1",
      settings: { temperature: 0 },
      content: analysisFixture,
    };
    const versions = () =>
      db
        .select({ id: tables.analysisVersions.id })
        .from(tables.analysisVersions)
        .where(eq(tables.analysisVersions.workspaceId, access.workspaceId));
    for (const field of ["modelId", "promptVersion", "settings"]) {
      expect
        .soft(
          await outcomeTag(
            services.references.appendAnalysisVersion(access, source.id, null, { ...value, [field]: null }),
          ),
          field,
        )
        .toBe("InvalidContent");
      expect.soft(await versions(), field).toEqual([]);
    }
    const accepted = await Effect.runPromise(services.references.appendAnalysisVersion(access, source.id, null, value));
    expect(await versions()).toEqual([{ id: accepted.id }]);
    expect(await Effect.runPromise(services.references.getAnalysisVersion(access, accepted.id))).toMatchObject(value);
  });
});

it.concurrent("validates analysis frame artifacts by workspace and kind and rolls back invalid appends", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Reference" }));
    const [frame, foreign, wrongKind] = await db
      .insert(tables.artifacts)
      .values([
        {
          workspaceId: access.workspaceId,
          kind: "reference_frame",
          blobPathname: "test/frame.png",
          contentType: "image/png",
          sizeBytes: 1,
        },
        {
          workspaceId: other.workspaceId,
          kind: "reference_frame",
          blobPathname: "test/foreign.png",
          contentType: "image/png",
          sizeBytes: 1,
        },
        {
          workspaceId: access.workspaceId,
          kind: "source_video",
          blobPathname: "test/source.mp4",
          contentType: "video/mp4",
          sizeBytes: 1,
        },
      ])
      .returning();
    if (!frame || !foreign || !wrongKind) throw new Error("Expected artifact fixtures");
    for (const ids of [
      [randomId(artifactIdSchema)],
      [foreign.id],
      [wrongKind.id],
      [frame.id, randomId(artifactIdSchema)],
    ]) {
      const content = {
        ...analysisFixture,
        scenes: [{ ...analysisScene, referenceFrameArtifactIds: ids.map((id) => artifactIdSchema.parse(id)) }],
      };
      expect(
        await Effect.runPromise(
          services.references
            .appendAnalysisVersion(access, source.id, null, { ...analysisMetadata, content })
            .pipe(Effect.flip),
        ),
      ).toMatchObject({ _tag: "InvalidContent", message: "Invalid reference frame artifacts" });
      expect(
        await Effect.runPromise(services.references.getAnalysisForSource(access, source.id).pipe(Effect.flip)),
      ).toMatchObject({ _tag: "NotFound" });
      expect(await Effect.runPromise(services.references.getWithCurrentAnalysis(access, source.id))).toEqual({
        source,
        analysis: null,
      });
    }
    const content = {
      ...analysisFixture,
      scenes: [
        {
          ...analysisScene,
          referenceFrameArtifactIds: [artifactIdSchema.parse(frame.id), artifactIdSchema.parse(frame.id)],
        },
      ],
    };
    const version = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, { ...analysisMetadata, content }),
    );
    expect(
      (await Effect.runPromise(services.references.getAnalysisVersion(access, version.id))).content.scenes[0]
        ?.referenceFrameArtifactIds,
    ).toEqual([frame.id, frame.id]);
    expect(
      await Effect.runPromise(
        services.references
          .appendAnalysisVersion(access, source.id, version.id, {
            ...analysisMetadata,
            content: {
              ...analysisFixture,
              scenes: [{ ...analysisScene, referenceFrameArtifactIds: [artifactIdSchema.parse(wrongKind.id)] }],
            },
          })
          .pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "InvalidContent" });
    expect(
      (await Effect.runPromise(services.references.getAnalysisForSource(access, source.id))).currentVersionId,
    ).toBe(version.id);
  });
});

it.concurrent("rejects bad timing in the shared analysis append helper without relying on its caller", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Timing source" }));
    const value = { ...analysisMetadata, content: { ...analysisFixture, durationMs: 1 } };
    const parsed = await Effect.runPromise(input(analysisVersionInputSchema, value));
    expect(await outcomeTag(transaction(db, (tx) => appendAnalysisVersion(tx, access, source.id, null, parsed)))).toBe(
      "InvalidContent",
    );
    expect(await outcomeTag(services.references.appendAnalysisVersion(access, source.id, null, value))).toBe(
      "InvalidContent",
    );
    expect(await Effect.runPromise(services.references.getWithCurrentAnalysis(access, source.id))).toMatchObject({
      analysis: null,
    });
    const valid = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    expect(valid.version).toBe(1);
  });
});

it.concurrent("pages products across equal transaction timestamps using descending IDs", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const versions = await db.transaction(async (tx) => {
      const products = makeProducts(tx);
      const rows = [];
      for (let i = 0; i < 3; i += 1) {
        rows.push(
          await Effect.runPromise(
            products.create(access, {
              schemaVersion: 2,
              origin: "fixture",
              content: productFixture,
            }),
          ),
        );
      }
      return rows;
    });
    const ids = versions
      .map((row) => row.productId)
      .sort()
      .reverse();
    const first = await Effect.runPromise(services.products.listCurrent(access, 2));
    expect(first.map(({ product }) => product.id)).toEqual(ids.slice(0, 2));
    const cursor = first[1]?.product.id;
    if (!cursor) throw new Error("Expected page cursor");
    expect(
      (await Effect.runPromise(services.products.listCurrent(access, 2, cursor))).map(({ product }) => product.id),
    ).toEqual(ids.slice(2));
  });
});

it.concurrent("lists analysis summaries without content and offers only active current analyses", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    await Effect.runPromise(services.references.createSource(access, { title: "No analysis" }));
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Analyzed" }));
    const version = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const summary = { id: version.id, version: 1, origin: "fixture" };
    await db
      .update(tables.analysisVersions)
      .set({ schemaVersion: 99 })
      .where(eq(tables.analysisVersions.id, version.id));
    expect(await outcomeTag(services.references.getAnalysisVersion(access, version.id))).toBe("DatabaseError");
    const listed = await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 50));
    expect(listed.find((row) => row.source.id === source.id)?.analysis).toEqual(summary);
    expect(await Effect.runPromise(services.references.listCurrentAnalyses(access, 1))).toEqual([
      { title: "Analyzed", version: summary },
    ]);
  });
});

it.concurrent("pages references across equal transaction timestamps using descending IDs", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const sources = await db.transaction(async (tx) => {
      const references = makeReferences(tx);
      const rows = [];
      for (let i = 0; i < 3; i += 1)
        rows.push(await Effect.runPromise(references.createSource(access, { title: "Tied reference" })));
      return rows;
    });
    const ids = sources
      .map((row) => row.id)
      .sort()
      .reverse();
    const first = await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 2));
    expect(first.map(({ source }) => source.id)).toEqual(ids.slice(0, 2));
    const cursor = first[1]?.source.id;
    if (!cursor) throw new Error("Expected page cursor");
    expect(
      (await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 2, cursor))).map(
        ({ source }) => source.id,
      ),
    ).toEqual(ids.slice(2));
  });
});

it.concurrent("rejects unknown and foreign product cursors but allows an archived cursor", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const value = { schemaVersion: 2, origin: "fixture", content: productFixture } as const;
    const older = await Effect.runPromise(services.products.create(access, value));
    const cursor = await Effect.runPromise(services.products.create(access, value));
    const foreign = await Effect.runPromise(services.products.create(other, value));
    for (const id of [randomId(productIdSchema), foreign.productId])
      expect(await outcomeTag(services.products.listCurrent(access, 1, id))).toBe("NotFound");
    await db.update(tables.products).set({ archivedAt: new Date() }).where(eq(tables.products.id, cursor.productId));
    expect(
      (await Effect.runPromise(services.products.listCurrent(access, 1, cursor.productId))).map(
        ({ product }) => product.id,
      ),
    ).toEqual([older.productId]);
  });
});

it.concurrent("rejects unknown and foreign reference cursors but allows an archived cursor", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const older = await Effect.runPromise(services.references.createSource(access, { title: "Older" }));
    const cursor = await Effect.runPromise(services.references.createSource(access, { title: "Cursor" }));
    const foreign = await Effect.runPromise(services.references.createSource(other, { title: "Foreign" }));
    for (const id of [randomId(sourceVideoIdSchema), foreign.id])
      expect(await outcomeTag(services.references.listWithCurrentAnalysis(access, 1, id))).toBe("NotFound");
    await db.update(tables.sourceVideos).set({ archivedAt: new Date() }).where(eq(tables.sourceVideos.id, cursor.id));
    expect(
      (await Effect.runPromise(services.references.listWithCurrentAnalysis(access, 1, cursor.id))).map(
        ({ source }) => source.id,
      ),
    ).toEqual([older.id]);
  });
});

it.concurrent("compares product cursors at PostgreSQL microsecond precision", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const value = { schemaVersion: 2, origin: "fixture", content: productFixture } as const;
    const a = await Effect.runPromise(services.products.create(access, value));
    const b = await Effect.runPromise(services.products.create(access, value));
    const [older, newer] = [a.productId, b.productId].sort().reverse();
    if (!older || !newer) throw new Error("Expected product IDs");
    // A millisecond-rounded cursor would put the higher ID on the wrong side of the boundary.
    await db
      .update(tables.products)
      .set({ createdAt: sql`'2026-01-01 00:00:00.000001+00'::timestamptz` })
      .where(eq(tables.products.id, older));
    await db
      .update(tables.products)
      .set({ createdAt: sql`'2026-01-01 00:00:00.000002+00'::timestamptz` })
      .where(eq(tables.products.id, newer));
    expect(
      (await Effect.runPromise(services.products.listCurrent(access, 1))).map(({ product }) => product.id),
    ).toEqual([newer]);
    expect(
      (await Effect.runPromise(services.products.listCurrent(access, 1, newer))).map(({ product }) => product.id),
    ).toEqual([older]);
  });
});

it.concurrent("limits analysis options by the newest current analysis rather than source creation", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const oldSource = await Effect.runPromise(
      services.references.createSource(access, { title: "Old source, new analysis" }),
    );
    const newSource = await Effect.runPromise(
      services.references.createSource(access, { title: "New source, old analysis" }),
    );
    await db
      .update(tables.sourceVideos)
      .set({ createdAt: new Date("2020-01-01") })
      .where(eq(tables.sourceVideos.id, oldSource.id));
    const oldAnalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, newSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const newAnalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, oldSource.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    expect(await Effect.runPromise(services.references.listCurrentAnalyses(access, 1))).toEqual([
      { title: oldSource.title, version: { id: newAnalysis.id, version: 1, origin: "fixture" } },
    ]);
    expect(await Effect.runPromise(services.references.listCurrentAnalyses(other, 100))).toEqual([]);
    await db
      .update(tables.analyses)
      .set({ archivedAt: new Date() })
      .where(eq(tables.analyses.id, newAnalysis.analysisId));
    expect(await Effect.runPromise(services.references.listCurrentAnalyses(access, 100))).toEqual([
      { title: newSource.title, version: { id: oldAnalysis.id, version: 1, origin: "fixture" } },
    ]);
    await db
      .update(tables.sourceVideos)
      .set({ archivedAt: new Date() })
      .where(eq(tables.sourceVideos.id, newSource.id));
    expect(await Effect.runPromise(services.references.listCurrentAnalyses(access, 100))).toEqual([]);
  });
});

it.concurrent("rejects creative reasons pointing at absent scenes through the shared analysis write path", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Creative reference" }));
    const value = {
      ...analysisMetadata,
      content: {
        ...analysisFixture,
        creative: {
          ...analysisFixture.creative,
          whyItWorks: [{ reason: "A specific problem may catch attention.", sceneIds: ["missing"] }],
        },
      },
    };
    const parsed = await Effect.runPromise(input(analysisVersionInputSchema, value));
    expect(await outcomeTag(transaction(db, (tx) => appendAnalysisVersion(tx, access, source.id, null, parsed)))).toBe(
      "InvalidContent",
    );
    const result = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, value).pipe(Effect.flip),
    );
    expect(result).toMatchObject({ _tag: "InvalidContent", message: "Unknown creative scene missing" });
    expect(
      (await Effect.runPromise(services.references.getWithCurrentAnalysis(access, source.id))).analysis,
    ).toBeNull();
  });
});

it.concurrent("confirms an upload once, keeps identical confirmations unchanged, and refuses a different path", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access, other }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Upload" }));
    const media = { pathname: "preview/upload/original", contentType: "video/mp4", sizeBytes: 19 };
    const uploaded = await Effect.runPromise(services.references.markUploaded(access, source.id, media));
    expect(uploaded).toMatchObject({
      status: "uploaded",
      blobPathname: media.pathname,
      contentType: "video/mp4",
      sizeBytes: 19,
    });
    expect(await Effect.runPromise(services.references.markUploaded(access, source.id, media))).toEqual(uploaded);
    expect(
      await Effect.runPromise(
        services.references.markUploaded(access, source.id, { ...media, pathname: "different" }).pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "InvalidContent" });
    expect(
      await Effect.runPromise(services.references.markUploaded(other, source.id, media).pipe(Effect.flip)),
    ).toMatchObject({ _tag: "NotFound" });
  });
});
it.concurrent("refuses an upload once a source has an active analysis, but allows an archived analysis", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Analyzed sample" }));
    const version = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const media = { pathname: "preview/original", contentType: "video/mp4", sizeBytes: 19 };
    expect(await outcomeTag(services.references.markUploaded(access, source.id, media))).toBe("InvalidContent");
    expect(await Effect.runPromise(services.references.getSource(access, source.id))).toEqual(source);
    await db.update(tables.analyses).set({ archivedAt: new Date() }).where(eq(tables.analyses.id, version.analysisId));
    expect(await Effect.runPromise(services.references.markUploaded(access, source.id, media))).toMatchObject({
      status: "uploaded",
    });
  });
});
it.concurrent("rejects inconsistent source upload status and metadata in Postgres", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Upload constraint" }));
    for (const changes of [
      { status: "uploaded" as const },
      { blobPathname: "orphan" },
      { contentType: "video/mp4" },
      { sizeBytes: 1 },
      { status: "uploaded" as const, blobPathname: "p", contentType: "video/mp4" },
    ]) {
      await expect(
        db.update(tables.sourceVideos).set(changes).where(eq(tables.sourceVideos.id, source.id)),
      ).rejects.toMatchObject({ cause: { constraint: "source_videos_upload_check" } });
    }
  });
});

it.concurrent("recognizes a stored v1 sample product through the domain read mapping", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Legacy sample pair" }));
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: sampleAnalysis,
      }),
    );
    // Seed an old snapshot: current domain writes deliberately refuse schema version 1.
    const [head] = await db.insert(tables.products).values({ workspaceId: access.workspaceId }).returning();
    if (!head) throw new Error("Expected product head");
    const [row] = await db
      .insert(tables.productVersions)
      .values({
        workspaceId: access.workspaceId,
        productId: head.id,
        version: 1,
        schemaVersion: 1,
        origin: "fixture",
        content: sampleProduct,
      })
      .returning();
    if (!row) throw new Error("Expected legacy product version");
    await db
      .update(tables.products)
      .set({ currentVersionId: row.id, versionCounter: 1 })
      .where(eq(tables.products.id, head.id));
    const read = await Effect.runPromise(services.products.getVersion(access, productVersionIdSchema.parse(row.id)));
    expect(read.schemaVersion).toBe(1);
    expect(read.content.briefAngles).toEqual([]);
    const brief = sampleBriefFor(analysis.content, read.content);
    expect(brief.overview.angle.name).toBe("Concealer and canvas prep");
    expect(brief.beats[0]?.talkingPoints[0]?.segments.find((segment) => segment.kind === "line")?.text).toBe(
      "I'm 52. Look at my under-eyes.",
    );
    const edited = await Effect.runPromise(
      services.products.append(access, read.productId, read.id, {
        schemaVersion: 2,
        origin: "fixture",
        content: { ...read.content, briefAngles: [{ name: "Routine", description: "A daily routine" }] },
      }),
    );
    expect(edited.schemaVersion).toBe(2);
    expect(edited.content.briefAngles).toEqual([{ name: "Routine", description: "A daily routine" }]);
  });
});

it.concurrent("reads a brief's recorded reference link from its pinned analysis, scoped to the workspace", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access, other }) => {
    const source = await Effect.runPromise(
      services.references.createSource(access, { title: "Reference", sourceUrl: "https://example.com/original" }),
    );
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    expect(
      (await Effect.runPromise(services.references.getSourceForAnalysisVersion(access, analysis.id))).sourceUrl,
    ).toBe("https://example.com/original");
    expect(await outcomeTag(services.references.getSourceForAnalysisVersion(other, analysis.id))).toBe("NotFound");
  });
});
