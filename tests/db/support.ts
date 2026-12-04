import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll } from "vitest";
import { makeProducts } from "../../app/domain/products.server";
import { makeReferences } from "../../app/domain/references.server";
import { makeBriefs } from "../../app/domain/briefs.server";
import { makeJobs } from "../../app/domain/jobs.server";
import { makeShareLinks } from "../../app/domain/share-links.server";
import type { AccessContext } from "../../app/domain/records";
import * as tables from "../../app/db/schema";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "../domain-fixtures";

if (!process.env["DATABASE_URL"]?.trim()) {
  throw new Error(
    "Run pnpm test:db:local, or supply DATABASE_URL and run pnpm db:migrate first with DATABASE_URL_UNPOOLED",
  );
}
export const metadata = {
  schemaVersion: 3,
  origin: "fixture",
  modelId: null,
  promptVersion: null,
  settings: null,
} as const;

export const analysisMetadata = { ...metadata, schemaVersion: 2 } as const;

// Vitest isolates this module per test file, including its pool and afterAll hook.
// Reuse connections; each test still owns and removes its isolated workspace rows.
export const pool = new Pool({
  connectionString: process.env["DATABASE_URL"],
  max: 5,
  connectionTimeoutMillis: 10_000,
});
const db = drizzle(pool, { schema: tables });
afterAll(() => pool.end());

export async function withWorkspaces(
  run: (context: {
    db: ReturnType<typeof drizzle<typeof tables>>;
    services: {
      products: ReturnType<typeof makeProducts>;
      references: ReturnType<typeof makeReferences>;
      briefs: ReturnType<typeof makeBriefs>;
      jobs: ReturnType<typeof makeJobs>;
      shareLinks: ReturnType<typeof makeShareLinks>;
    };
    access: AccessContext;
    other: AccessContext;
    slug: string;
  }) => Promise<void>,
) {
  const workspaceIds = [randomUUID(), randomUUID()] as const;
  const slug = `test_${randomUUID()}`;
  try {
    await db
      .insert(tables.workspaces)
      .values(workspaceIds.map((id, index) => ({ id, slug: `${slug}_${index}`, name: "Step 4 integration test" })));
    const access: AccessContext = {
      workspaceId: workspaceIds[0],
      clerkUserId: `user_${randomUUID()}`,
      role: "member",
    };
    const other: AccessContext = { ...access, workspaceId: workspaceIds[1] };
    await run({
      db,
      services: {
        products: makeProducts(db),
        references: makeReferences(db),
        briefs: makeBriefs(db),
        jobs: makeJobs(db),
        shareLinks: makeShareLinks(db),
      },
      access,
      other,
      slug: `${slug}_0`,
    });
  } finally {
    // Restrict deletes and cyclic version/result pointers require explicit teardown.
    // Only the random workspace IDs allocated above are ever modified.
    await db.transaction(async (tx) => {
      await tx
        .update(tables.products)
        .set({ currentVersionId: null })
        .where(inArray(tables.products.workspaceId, workspaceIds));
      await tx
        .update(tables.analyses)
        .set({ currentVersionId: null })
        .where(inArray(tables.analyses.workspaceId, workspaceIds));
      await tx
        .update(tables.briefs)
        .set({ currentVersionId: null, approvedVersionId: null })
        .where(inArray(tables.briefs.workspaceId, workspaceIds));
      await tx
        .update(tables.jobs)
        .set({ resultArtifactId: null })
        .where(inArray(tables.jobs.workspaceId, workspaceIds));
      await tx.delete(tables.shareLinks).where(inArray(tables.shareLinks.workspaceId, workspaceIds));
      await tx.delete(tables.artifacts).where(inArray(tables.artifacts.workspaceId, workspaceIds));
      await tx.delete(tables.jobs).where(inArray(tables.jobs.workspaceId, workspaceIds));
      await tx.delete(tables.briefVersions).where(inArray(tables.briefVersions.workspaceId, workspaceIds));
      await tx.delete(tables.briefs).where(inArray(tables.briefs.workspaceId, workspaceIds));
      await tx.delete(tables.analysisVersions).where(inArray(tables.analysisVersions.workspaceId, workspaceIds));
      await tx.delete(tables.analyses).where(inArray(tables.analyses.workspaceId, workspaceIds));
      await tx.delete(tables.productVersions).where(inArray(tables.productVersions.workspaceId, workspaceIds));
      await tx.delete(tables.products).where(inArray(tables.products.workspaceId, workspaceIds));
      await tx.delete(tables.sourceVideos).where(inArray(tables.sourceVideos.workspaceId, workspaceIds));
      await tx
        .delete(tables.workspaceMemberships)
        .where(inArray(tables.workspaceMemberships.workspaceId, workspaceIds));
      await tx
        .delete(tables.workspaces)
        .where(and(inArray(tables.workspaces.id, workspaceIds), eq(tables.workspaces.name, "Step 4 integration test")));
    });
  }
}

export async function jobInputs(
  services: Parameters<Parameters<typeof withWorkspaces>[0]>[0]["services"],
  access: AccessContext,
) {
  const source = await Effect.runPromise(uploadedSource(services, access, { title: "Job subject" }));
  const analysis = await Effect.runPromise(
    services.references.appendAnalysisVersion(access, source.id, null, {
      ...analysisMetadata,
      content: analysisFixture,
    }),
  );
  const product = await Effect.runPromise(
    services.products.create(access, {
      schemaVersion: 2,
      origin: "fixture",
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
  return { source, analysis, product, briefInput };
}

export async function jobSubjects(
  services: Parameters<Parameters<typeof withWorkspaces>[0]>[0]["services"],
  access: AccessContext,
) {
  const subject = await jobInputs(services, access);
  const brief = await Effect.runPromise(services.briefs.create(access, subject.briefInput));
  return { ...subject, brief };
}

export const unstorableTextCases = [
  { label: "NUL", text: "bad\u0000text" },
  { label: "lone high surrogate", text: "bad\ud800text" },
  { label: "lone low surrogate", text: "bad\udc00text" },
];

export const outcomeTag = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(effect.pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "accepted" })));

export const uploadedSource = Effect.fn("Test.uploadedSource")(function* (
  services: Parameters<Parameters<typeof withWorkspaces>[0]>[0]["services"],
  access: AccessContext,
  value: Parameters<typeof services.references.createSource>[1],
) {
  const source = yield* services.references.createSource(access, value);
  return yield* services.references.markUploaded(access, source.id, {
    pathname: `test/${source.id}/original`,
    contentType: "video/mp4",
    sizeBytes: 1,
  });
});
