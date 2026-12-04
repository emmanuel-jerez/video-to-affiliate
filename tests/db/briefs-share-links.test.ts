import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { it } from "vitest";
import { InvalidContent } from "../../app/domain/errors";
import type { AccessContext, BriefVersionInput } from "../../app/domain/records";
import * as tables from "../../app/db/schema";
import { analysisFixture, briefV3Fixture as briefFixture, briefV1Fixture, productFixture } from "../domain-fixtures";
import { jobInputs, analysisMetadata, metadata, outcomeTag, withWorkspaces } from "./support";
import { briefIdSchema, briefVersionIdSchema } from "../../app/domain/ids";
import { makeBriefs } from "../../app/domain/briefs.server";
import { randomId } from "../ids";

const briefScene = briefFixture.beats[0];
if (!briefScene) throw new Error("Expected fixture scenes");

// Each test owns its workspaces and issues one database operation at a time.

it.concurrent("pages brief version summaries and reads numbered versions only within their brief and workspace", async ({
  expect,
}) => {
  await withWorkspaces(async ({ services, access, other }) => {
    const { briefInput } = await jobInputs(services, access);
    const first = await Effect.runPromise(services.briefs.create(access, briefInput));
    const second = await Effect.runPromise(
      services.briefs.append(access, first.briefId, first.id, { ...briefInput, origin: "user_edit" }),
    );
    const third = await Effect.runPromise(services.briefs.append(access, first.briefId, second.id, briefInput));
    const separate = await Effect.runPromise(services.briefs.create(access, briefInput));
    const summaries = await Effect.runPromise(services.briefs.listVersions(access, first.briefId, 2));
    expect(summaries).toEqual([
      { id: third.id, version: 3, origin: "fixture", createdAt: third.createdAt },
      { id: second.id, version: 2, origin: "user_edit", createdAt: second.createdAt },
    ]);
    expect(await Effect.runPromise(services.briefs.listVersions(access, first.briefId, 2, second.id))).toEqual([
      { id: first.id, version: 1, origin: "fixture", createdAt: first.createdAt },
    ]);
    expect(await Effect.runPromise(services.briefs.getVersionByNumber(access, first.briefId, 1))).toEqual(first);
    for (const id of [randomId(briefIdSchema), first.briefId]) {
      expect(await outcomeTag(services.briefs.listVersions(other, id, 2))).toBe("NotFound");
      expect(await outcomeTag(services.briefs.getVersionByNumber(other, id, 1))).toBe("NotFound");
    }
    expect(await outcomeTag(services.briefs.getVersionByNumber(access, first.briefId, 4))).toBe("NotFound");
    expect(await outcomeTag(services.briefs.getVersionByNumber(access, separate.briefId, 2))).toBe("NotFound");
    for (const cursor of [randomId(briefVersionIdSchema), separate.id])
      expect(await outcomeTag(services.briefs.listVersions(access, first.briefId, 2, cursor))).toBe("NotFound");
  });
});

it.concurrent("requires complete AI provenance on direct brief version inserts", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const { briefInput } = await jobInputs(services, access);
    const briefId = randomUUID();
    await db.insert(tables.briefs).values({ id: briefId, workspaceId: access.workspaceId });
    const value: typeof tables.briefVersions.$inferInsert = {
      ...briefInput,
      id: randomUUID(),
      workspaceId: access.workspaceId,
      briefId,
      version: 1,
      origin: "ai",
      modelId: "sample-model",
      promptVersion: "1",
      settings: { temperature: 0 },
    };
    for (const field of ["modelId", "promptVersion", "settings"]) {
      await expect(db.insert(tables.briefVersions).values({ ...value, [field]: null })).rejects.toMatchObject({
        cause: { code: "23514", constraint: "brief_versions_ai_provenance_check" },
      });
    }
    for (const settings of [sql`'null'::jsonb`, sql`'[]'::jsonb`]) {
      await expect(db.insert(tables.briefVersions).values({ ...value, settings })).rejects.toMatchObject({
        cause: { code: "23514", constraint: "brief_versions_ai_provenance_check" },
      });
    }
    expect(await db.insert(tables.briefVersions).values(value).returning({ id: tables.briefVersions.id })).toEqual([
      { id: value.id },
    ]);
  });
});

it.concurrent.for(["create", "append"] as const)(
  "requires model details for AI brief %s without writing rejected heads or versions",
  async (method, { expect }) => {
    await withWorkspaces(async ({ db, services, access }) => {
      const subject = await jobInputs(services, access);
      const original =
        method === "append" ? await Effect.runPromise(services.briefs.create(access, subject.briefInput)) : null;
      const value = {
        ...subject.briefInput,
        origin: "ai" as const,
        modelId: "sample-model",
        promptVersion: "1",
        settings: { temperature: 0 },
      };
      const save = (input: BriefVersionInput) =>
        original
          ? services.briefs.append(access, original.briefId, original.id, input)
          : services.briefs.create(access, input);
      const versions = () =>
        db
          .select({ id: tables.briefVersions.id })
          .from(tables.briefVersions)
          .where(eq(tables.briefVersions.workspaceId, access.workspaceId));
      const heads = () =>
        db
          .select({
            id: tables.briefs.id,
            currentVersionId: tables.briefs.currentVersionId,
            versionCounter: tables.briefs.versionCounter,
          })
          .from(tables.briefs)
          .where(eq(tables.briefs.workspaceId, access.workspaceId));
      for (const field of ["modelId", "promptVersion", "settings"]) {
        expect.soft(await outcomeTag(save({ ...value, [field]: null })), field).toBe("InvalidContent");
        expect.soft(await versions(), field).toEqual(original ? [{ id: original.id }] : []);
        expect
          .soft(await heads(), field)
          .toEqual(original ? [{ id: original.briefId, currentVersionId: original.id, versionCounter: 1 }] : []);
      }
      const accepted = await Effect.runPromise(save(value));
      expect(await Effect.runPromise(services.briefs.getVersion(access, accepted.id))).toMatchObject(value);
      expect(await versions()).toHaveLength(original ? 2 : 1);
      expect(await heads()).toEqual([
        { id: accepted.briefId, currentVersionId: accepted.id, versionCounter: original ? 2 : 1 },
      ]);
    });
  },
);

it.concurrent("lists only active workspace briefs ordered by their latest update", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const inputs = async (workspace: AccessContext) => {
      const source = await Effect.runPromise(
        services.references.createSource(workspace, { title: "Sample reference" }),
      );
      const analysis = await Effect.runPromise(
        services.references.appendAnalysisVersion(workspace, source.id, null, {
          ...analysisMetadata,
          content: analysisFixture,
        }),
      );
      const product = await Effect.runPromise(
        services.products.create(workspace, { schemaVersion: 2, origin: "fixture", content: productFixture }),
      );
      return {
        ...metadata,
        analysisVersionId: analysis.id,
        productVersionId: product.id,
        options: { closeness: "close" as const },
        content: briefFixture,
      };
    };
    const input = await inputs(access);
    const first = await Effect.runPromise(services.briefs.create(access, input));
    const second = await Effect.runPromise(services.briefs.create(access, input));
    const archived = await Effect.runPromise(services.briefs.create(access, input));
    expect(await Effect.runPromise(services.briefs.listCurrent(other, 50))).toEqual([]);
    const foreign = await Effect.runPromise(services.briefs.create(other, await inputs(other)));
    await db
      .update(tables.briefs)
      .set({ updatedAt: new Date("2026-01-01") })
      .where(and(eq(tables.briefs.workspaceId, access.workspaceId), eq(tables.briefs.id, second.briefId)));
    await db
      .update(tables.briefs)
      .set({ archivedAt: new Date() })
      .where(and(eq(tables.briefs.workspaceId, access.workspaceId), eq(tables.briefs.id, archived.briefId)));
    const edited = await Effect.runPromise(
      services.briefs.append(access, first.briefId, first.id, { ...input, origin: "user_edit" }),
    );
    const listed = await Effect.runPromise(services.briefs.listCurrent(access, 50));
    expect(listed.map((row) => row.brief.id)).toEqual([first.briefId, second.briefId]);
    expect(listed[0]?.brief.currentVersionId).toBe(edited.id);
    expect(listed[0]?.version).toEqual(edited);
    expect(listed[1]?.version).toEqual(second);
    expect((await Effect.runPromise(services.briefs.listCurrent(other, 50))).map((row) => row.brief.id)).toEqual([
      foreign.briefId,
    ]);
    expect(await Effect.runPromise(services.briefs.getCurrent(access, first.briefId))).toMatchObject({
      brief: { id: first.briefId, currentVersionId: edited.id },
      version: edited,
    });
    for (const id of [foreign.briefId, randomId(briefIdSchema), archived.briefId]) {
      expect(await Effect.runPromise(services.briefs.getCurrent(access, id).pipe(Effect.flip))).toMatchObject({
        _tag: "NotFound",
      });
    }
  });
});

it.concurrent("grounds immutable brief snapshots and shares exact versions with expiry and revocation", async ({
  expect,
}) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const product = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Sample reference" }));
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
      }),
    );
    const reanalysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, analysis.id, {
        ...analysisMetadata,
        origin: "user_edit",
        content: { ...analysisFixture, reviewNotes: ["Corrected observation"] },
      }),
    );
    expect(reanalysis).toMatchObject({ analysisId: analysis.analysisId, version: 2, origin: "user_edit" });
    expect(
      (await Effect.runPromise(services.references.getAnalysisVersion(access, analysis.id))).content.reviewNotes,
    ).toEqual(["Fixture, not an AI result"]);
    expect(
      await Effect.runPromise(
        services.references
          .appendAnalysisVersion(access, source.id, analysis.id, { ...analysisMetadata, content: analysisFixture })
          .pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "VersionConflict" });
    const input = {
      ...metadata,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      options: { closeness: "close" as const },
      content: briefFixture,
    };
    const failure = await Effect.runPromise(
      services.briefs
        .create(access, {
          ...input,
          content: { ...briefFixture, beats: [{ ...briefScene, supportingClaimIds: ["fabricated"] }] },
        })
        .pipe(Effect.flip),
    );
    expect(failure).toBeInstanceOf(InvalidContent);
    expect(failure).toMatchObject({ _tag: "InvalidContent", message: "Unknown supporting claim fabricated" });
    expect(await db.select().from(tables.briefs).where(eq(tables.briefs.workspaceId, access.workspaceId))).toEqual([]);
    const brief = await Effect.runPromise(services.briefs.create(access, input));
    expect((await Effect.runPromise(services.briefs.getVersion(access, brief.id))).content).toEqual({
      ...briefFixture,
      schemaVersion: 3,
    });
    const shared = await Effect.runPromise(services.shareLinks.create(access, { briefVersionId: brief.id }));
    expect(shared.link.tokenHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(shared.link.tokenHash).not.toBe(shared.token);
    const edited = await Effect.runPromise(
      services.briefs.append(access, brief.briefId, brief.id, {
        ...input,
        origin: "user_edit",
        content: { ...briefFixture, conceptName: "Edited concept" },
      }),
    );
    expect(edited.version).toBe(2);
    expect(await Effect.runPromise(services.shareLinks.getShared(shared.token))).toEqual({
      linkId: shared.link.id,
      expiresAt: null,
      briefVersion: { content: { ...briefFixture, schemaVersion: 3 }, version: 1, createdAt: brief.createdAt },
    });
    expect((await Effect.runPromise(services.briefs.getCurrent(access, brief.briefId))).brief.currentVersionId).toBe(
      edited.id,
    );
    expect(await Effect.runPromise(services.shareLinks.revoke(other, shared.link.id).pipe(Effect.flip))).toMatchObject({
      _tag: "NotFound",
    });
    await Effect.runPromise(services.shareLinks.revoke(access, shared.link.id));
    expect(await Effect.runPromise(services.shareLinks.getShared(shared.token).pipe(Effect.flip))).toMatchObject({
      _tag: "NotFound",
    });
    const expired = await Effect.runPromise(
      services.shareLinks.create(access, { briefVersionId: brief.id, expiresAt: "2020-01-01T00:00:00.000Z" }),
    );
    expect(await Effect.runPromise(services.shareLinks.getShared(expired.token).pipe(Effect.flip))).toMatchObject({
      _tag: "NotFound",
    });
    const archived = await Effect.runPromise(services.shareLinks.create(access, { briefVersionId: brief.id }));
    await db
      .update(tables.briefs)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(tables.briefs.workspaceId, access.workspaceId), eq(tables.briefs.id, brief.briefId)));
    expect(await Effect.runPromise(services.shareLinks.getShared(archived.token).pipe(Effect.flip))).toMatchObject({
      _tag: "NotFound",
    });
    expect(await Effect.runPromise(services.shareLinks.getShared("unknown-token").pipe(Effect.flip))).toMatchObject({
      _tag: "NotFound",
    });
  });
});

it.concurrent("pages briefs by updated time and descending IDs across equal timestamps", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const { briefInput } = await jobInputs(services, access);
    const versions = await db.transaction(async (tx) => {
      const briefs = makeBriefs(tx);
      const rows = [];
      for (let i = 0; i < 3; i += 1) rows.push(await Effect.runPromise(briefs.create(access, briefInput)));
      await tx
        .update(tables.briefs)
        .set({ updatedAt: sql`now()` })
        .where(eq(tables.briefs.workspaceId, access.workspaceId));
      return rows;
    });
    expect(
      await db
        .select({ count: sql<number>`count(distinct ${tables.briefs.updatedAt})::int` })
        .from(tables.briefs)
        .where(eq(tables.briefs.workspaceId, access.workspaceId)),
    ).toEqual([{ count: 1 }]);
    const ids = versions
      .map((row) => row.briefId)
      .sort()
      .reverse();
    const first = await Effect.runPromise(services.briefs.listCurrent(access, 2));
    expect(first.map(({ brief }) => brief.id)).toEqual(ids.slice(0, 2));
    const cursor = first[1]?.brief.id;
    if (!cursor) throw new Error("Expected page cursor");
    expect(
      (await Effect.runPromise(services.briefs.listCurrent(access, 2, cursor))).map(({ brief }) => brief.id),
    ).toEqual(ids.slice(2));
  });
});

it.concurrent("rejects unknown and foreign brief cursors but allows an archived cursor", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const { briefInput } = await jobInputs(services, access);
    const older = await Effect.runPromise(services.briefs.create(access, briefInput));
    const cursor = await Effect.runPromise(services.briefs.create(access, briefInput));
    const foreignInputs = await jobInputs(services, other);
    const foreign = await Effect.runPromise(services.briefs.create(other, foreignInputs.briefInput));
    for (const id of [randomId(briefIdSchema), foreign.briefId])
      expect(await outcomeTag(services.briefs.listCurrent(access, 1, id))).toBe("NotFound");
    await db.update(tables.briefs).set({ archivedAt: new Date() }).where(eq(tables.briefs.id, cursor.briefId));
    expect(
      (await Effect.runPromise(services.briefs.listCurrent(access, 1, cursor.briefId))).map(({ brief }) => brief.id),
    ).toEqual([older.briefId]);
  });
});

it.concurrent("reads and shares a legacy brief without inventing new-layout content", async ({ expect }) => {
  await withWorkspaces(async ({ db, services, access }) => {
    const { briefInput } = await jobInputs(services, access);
    const [head] = await db.insert(tables.briefs).values({ workspaceId: access.workspaceId }).returning();
    if (!head) throw new Error("Expected brief head");
    const [row] = await db
      .insert(tables.briefVersions)
      .values({
        ...briefInput,
        briefId: head.id,
        workspaceId: access.workspaceId,
        version: 1,
        schemaVersion: 1,
        content: briefV1Fixture,
      })
      .returning();
    if (!row) throw new Error("Expected legacy brief version");
    const read = await Effect.runPromise(services.briefs.getVersion(access, briefVersionIdSchema.parse(row.id)));
    expect(read.content).toMatchObject({
      schemaVersion: 1,
      conceptName: null,
      hookOptions: null,
      preFilming: null,
      nonNegotiables: null,
      reviewNotes: null,
    });
    expect(read.content.beats[0]).toMatchObject({
      startMs: null,
      endMs: null,
      sourceSceneIds: ["opening"],
      talkingPoints: [{ point: "Hold jar", suggestedLine: "A light texture for your routine." }],
    });
    const shared = await Effect.runPromise(services.shareLinks.create(access, { briefVersionId: read.id }));
    expect((await Effect.runPromise(services.shareLinks.getShared(shared.token))).briefVersion.content).toEqual(
      read.content,
    );
  });
});
