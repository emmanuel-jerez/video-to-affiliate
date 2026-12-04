import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { makeWorkspaces } from "../../app/domain/workspaces.server";
import { query, transaction } from "../../app/domain/persistence.server";
import * as tables from "../../app/db/schema";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "../domain-fixtures";
import { analysisMetadata, metadata, withWorkspaces } from "./support";

it("provisions one membership during concurrent first requests and preserves an assigned owner", async () => {
  await withWorkspaces(async ({ db, access, slug }) => {
    const workspaces = makeWorkspaces(db, slug);
    const memberships = await Promise.all(
      Array.from({ length: 8 }, () => Effect.runPromise(workspaces.resolveMembership(access.clerkUserId))),
    );
    expect(memberships.every((value) => value.workspaceId === access.workspaceId && value.role === "member")).toBe(
      true,
    );
    const rows = await db
      .select()
      .from(tables.workspaceMemberships)
      .where(eq(tables.workspaceMemberships.workspaceId, access.workspaceId));
    expect(rows).toHaveLength(1);
    await db
      .update(tables.workspaceMemberships)
      .set({ role: "owner" })
      .where(eq(tables.workspaceMemberships.workspaceId, access.workspaceId));
    expect(await Effect.runPromise(workspaces.resolveMembership(access.clerkUserId))).toMatchObject({ role: "owner" });
  });
});

it("rolls back an interrupted transaction", async () => {
  await withWorkspaces(async ({ db, access }) => {
    const reader = await db.$client.connect();
    try {
      const id = randomUUID();
      const exit = await Effect.runPromise(
        Effect.gen(function* () {
          const inserted = yield* Deferred.make<void>();
          const fiber = yield* transaction(db, (tx) =>
            Effect.gen(function* () {
              yield* query(() =>
                tx
                  .insert(tables.sourceVideos)
                  .values({ id, workspaceId: access.workspaceId, title: "Interrupted reference" }),
              );
              yield* Deferred.succeed(inserted, undefined);
              return yield* Effect.never;
            }),
          ).pipe(Effect.forkScoped);
          yield* Deferred.await(inserted);
          yield* Fiber.interrupt(fiber);
          return yield* Fiber.await(fiber);
        }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
      );
      expect(Exit.hasInterrupts(exit)).toBe(true);
      const rows = await drizzle(reader, { schema: tables }).transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
        return tx
          .insert(tables.sourceVideos)
          .values({ id, workspaceId: access.workspaceId, title: "After interruption" })
          .returning({ id: tables.sourceVideos.id });
      });
      expect(rows).toEqual([{ id }]);
    } finally {
      reader.release();
    }
  });
});

it("rejects cross-workspace and wrong-head FKs, duplicate versions, and invalid job subjects at the SQL boundary", async () => {
  await withWorkspaces(async ({ db, services, access, other }) => {
    const product = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    const second = await Effect.runPromise(
      services.products.create(access, { schemaVersion: 2, origin: "fixture", content: productFixture }),
    );
    const source = await Effect.runPromise(services.references.createSource(access, { title: "Sample reference" }));
    await expect(
      db.insert(tables.productVersions).values({
        workspaceId: other.workspaceId,
        productId: product.productId,
        version: 2,
        origin: "fixture",
        schemaVersion: 2,
        content: productFixture,
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db.insert(tables.productVersions).values({
        workspaceId: access.workspaceId,
        productId: product.productId,
        version: 1,
        origin: "fixture",
        schemaVersion: 2,
        content: productFixture,
      }),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
    await expect(
      db
        .update(tables.products)
        .set({ currentVersionId: second.id })
        .where(and(eq(tables.products.workspaceId, access.workspaceId), eq(tables.products.id, product.productId))),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db.insert(tables.analyses).values({ workspaceId: other.workspaceId, sourceVideoId: source.id }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db.insert(tables.jobs).values({
        requestedBy: access.clerkUserId,
        workspaceId: access.workspaceId,
        kind: "generate_brief",
        sourceVideoId: source.id,
        idempotencyKey: "wrong-subject",
      }),
    ).rejects.toMatchObject({ cause: { code: "23514" } });
    const analysis = await Effect.runPromise(
      services.references.appendAnalysisVersion(access, source.id, null, {
        ...analysisMetadata,
        content: analysisFixture,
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
    const anotherBrief = await Effect.runPromise(services.briefs.create(access, briefInput));
    await expect(
      db
        .update(tables.briefs)
        .set({ approvedVersionId: anotherBrief.id })
        .where(and(eq(tables.briefs.workspaceId, access.workspaceId), eq(tables.briefs.id, brief.briefId))),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db.insert(tables.jobs).values({
        requestedBy: access.clerkUserId,
        workspaceId: other.workspaceId,
        kind: "analyze_reference",
        sourceVideoId: source.id,
        idempotencyKey: "foreign-source",
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db.insert(tables.artifacts).values({
        workspaceId: other.workspaceId,
        kind: "reference_frame",
        analysisVersionId: analysis.id,
        blobPathname: "test/frame.png",
        contentType: "image/png",
        sizeBytes: 1,
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db.insert(tables.shareLinks).values({
        workspaceId: other.workspaceId,
        briefVersionId: brief.id,
        tokenHash: randomUUID(),
        createdBy: access.clerkUserId,
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    const [foreignBrief] = await db.insert(tables.briefs).values({ workspaceId: other.workspaceId }).returning();
    if (!foreignBrief) throw new Error("Expected a foreign brief");
    await expect(
      db
        .insert(tables.briefVersions)
        .values({ ...briefInput, workspaceId: other.workspaceId, briefId: foreignBrief.id, version: 1 }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db
        .delete(tables.products)
        .where(and(eq(tables.products.workspaceId, access.workspaceId), eq(tables.products.id, product.productId))),
    ).rejects.toMatchObject({ cause: { code: "23001" } });
  });
});
