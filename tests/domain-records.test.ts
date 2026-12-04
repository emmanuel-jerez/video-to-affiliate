import type { SourceVideo } from "../app/domain/records";
import { sourceVideoStatuses } from "../app/db/values";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { expect, expectTypeOf, it } from "vitest";
import type * as tables from "../app/db/schema";
import type { jobKinds, productVersionOrigins, versionOrigins } from "../app/db/values";
import { stored } from "../app/domain/persistence.server";
import {
  analysisVersionSchema,
  briefVersionSchema,
  jobSchema,
  type Product,
  type Brief,
  type Job,
  type JobInput,
  type AnalysisVersion,
  type BriefVersion,
  type ProductVersion,
} from "../app/domain/records";
import { analysisFixture, briefFixture } from "./domain-fixtures";
import type { Products } from "../app/domain/products";
import type { Briefs } from "../app/domain/briefs";
import type { References } from "../app/domain/references";
import type {
  ProductId,
  SourceVideoId,
  AnalysisVersionId,
  ProductVersionId,
  BriefId,
  BriefVersionId,
  ArtifactId,
} from "../app/domain/ids";

const jobRow = (changes: Partial<typeof tables.jobs.$inferSelect> = {}): typeof tables.jobs.$inferSelect => ({
  id: randomUUID(),
  workspaceId: randomUUID(),
  createdAt: new Date(),
  updatedAt: new Date(),
  requestedBy: "user_test",
  kind: "analyze_reference",
  sourceVideoId: randomUUID(),
  analysisVersionId: null,
  productVersionId: null,
  briefId: null,
  briefVersionId: null,
  idempotencyKey: "test",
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
  completedAt: null,
  ...changes,
});

const jobRows = [
  jobRow(),
  jobRow({
    kind: "generate_brief",
    sourceVideoId: null,
    analysisVersionId: randomUUID(),
    productVersionId: randomUUID(),
  }),
  jobRow({ kind: "export_brief", sourceVideoId: null, briefVersionId: randomUUID() }),
];

it.each(jobRows)("reads the subjects and nullable result allowed for $kind jobs", async (row) => {
  const job = await Effect.runPromise(stored(jobSchema, { ...row, status: "succeeded" }));
  expect(job).toMatchObject({
    ...row,
    status: "succeeded",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
  switch (job.kind) {
    case "analyze_reference":
      expectTypeOf(job.sourceVideoId).toEqualTypeOf<SourceVideoId>();
      expectTypeOf(job.resultAnalysisVersionId).toEqualTypeOf<AnalysisVersionId | null>();
      break;
    case "generate_brief":
      expectTypeOf(job.analysisVersionId).toEqualTypeOf<AnalysisVersionId>();
      expectTypeOf(job.productVersionId).toEqualTypeOf<ProductVersionId>();
      expectTypeOf(job.briefId).toEqualTypeOf<BriefId | null>();
      expectTypeOf(job.resultBriefVersionId).toEqualTypeOf<BriefVersionId | null>();
      if (job.briefId === null) expectTypeOf(job.briefVersionId).toEqualTypeOf<null>();
      else expectTypeOf(job.briefVersionId).toEqualTypeOf<BriefVersionId>();
      break;
    case "export_brief":
      expectTypeOf(job.briefVersionId).toEqualTypeOf<BriefVersionId>();
      expectTypeOf(job.resultArtifactId).toEqualTypeOf<ArtifactId | null>();
      break;
    default:
      throw job satisfies never;
  }
  const resultId = randomUUID();
  const result = (() => {
    switch (row.kind) {
      case "analyze_reference":
        return { resultAnalysisVersionId: resultId };
      case "generate_brief":
        return { briefId: randomUUID(), briefVersionId: randomUUID(), resultBriefVersionId: resultId };
      case "export_brief":
        return { resultArtifactId: resultId };
      default:
        throw row.kind satisfies never;
    }
  })();
  expect(await Effect.runPromise(stored(jobSchema, { ...row, ...result }))).toMatchObject(result);
});

it.each(jobRows)("reports invalid $kind subjects and results as DatabaseError", async (row) => {
  const invalidRows =
    row.kind === "analyze_reference"
      ? [
          { ...row, sourceVideoId: null },
          ...[
            "analysisVersionId",
            "productVersionId",
            "briefId",
            "briefVersionId",
            "resultBriefVersionId",
            "resultArtifactId",
          ].map((field) => ({ ...row, [field]: randomUUID() })),
        ]
      : row.kind === "generate_brief"
        ? [
            { ...row, analysisVersionId: null },
            { ...row, productVersionId: null },
            ...["sourceVideoId", "briefVersionId", "resultAnalysisVersionId", "resultArtifactId"].map((field) => ({
              ...row,
              [field]: randomUUID(),
            })),
          ]
        : [
            { ...row, briefVersionId: null },
            ...[
              "sourceVideoId",
              "analysisVersionId",
              "productVersionId",
              "briefId",
              "resultAnalysisVersionId",
              "resultBriefVersionId",
            ].map((field) => ({ ...row, [field]: randomUUID() })),
          ];
  for (const invalid of invalidRows) {
    expect(await Effect.runPromise(stored(jobSchema, invalid).pipe(Effect.flip))).toMatchObject({
      _tag: "DatabaseError",
    });
  }
});

const versionMetadata = {
  id: randomUUID(),
  workspaceId: randomUUID(),
  createdAt: new Date(),
  createdBy: null,
  version: 1,
  schemaVersion: 2,
  origin: "ai",
  modelId: "sample-model",
  promptVersion: "1",
  settings: { temperature: 0 },
} satisfies Omit<typeof tables.analysisVersions.$inferSelect, "analysisId" | "content">;
const versionRows = [
  {
    kind: "analysis",
    schema: analysisVersionSchema,
    row: { ...versionMetadata, schemaVersion: 2, analysisId: randomUUID(), content: analysisFixture },
  },
  {
    kind: "brief",
    schema: briefVersionSchema,
    row: {
      ...versionMetadata,
      briefId: randomUUID(),
      analysisVersionId: randomUUID(),
      productVersionId: randomUUID(),
      options: { closeness: "close" },
      content: briefFixture,
    },
  },
];

it("reads legacy analysis rows with no creative breakdown or scene roles", async () => {
  const version = await Effect.runPromise(
    stored(analysisVersionSchema, {
      ...versionMetadata,
      schemaVersion: 1,
      analysisId: randomUUID(),
      content: {
        durationMs: 5000,
        transcript: [],
        scenes: [
          {
            id: "legacy",
            startMs: 0,
            endMs: 5000,
            dialogue: "",
            onScreenText: [],
            visualDescription: "",
            framing: "",
            action: "",
            editingNotes: "",
            referenceFrameArtifactIds: [],
            uncertain: false,
          },
        ],
        reviewNotes: [],
      },
    }),
  );
  expect(version.content.creative).toBeNull();
  expect(version.content.scenes[0]?.role).toBeNull();
});

it.each(versionRows)("reads AI $kind provenance and parsed content", async ({ schema, row }) => {
  const version = await Effect.runPromise(
    stored(schema, { ...row, content: { ...row.content, legacyField: "ignored" } }),
  );
  expect(version).toEqual({
    ...row,
    content: { ...row.content, ...(row.schemaVersion === 2 && "briefId" in row ? { schemaVersion: 2 } : {}) },
    createdAt: row.createdAt.toISOString(),
  });
  if (version.origin === "ai") {
    expectTypeOf(version.modelId).toEqualTypeOf<string>();
    expectTypeOf(version.promptVersion).toEqualTypeOf<string>();
    expectTypeOf(version.settings).toEqualTypeOf<Record<string, unknown>>();
  }
  expect(await Effect.runPromise(stored(schema, { ...row, modelId: "", promptVersion: "" }))).toMatchObject({
    origin: "ai",
    modelId: "",
    promptVersion: "",
  });
});

it.each(versionRows)("reports invalid AI $kind provenance as DatabaseError", async ({ schema, row }) => {
  for (const changes of [{ modelId: null }, { promptVersion: null }, { settings: null }, { settings: [] }]) {
    expect(await Effect.runPromise(stored(schema, { ...row, ...changes }).pipe(Effect.flip))).toMatchObject({
      _tag: "DatabaseError",
    });
  }
});

it.each(versionRows)("keeps nullable provenance for non-AI $kind versions", async ({ schema, row }) => {
  for (const origin of ["user_edit", "fixture"] satisfies Array<typeof tables.analysisVersions.$inferSelect.origin>) {
    for (const details of [
      { modelId: null, promptVersion: null, settings: null },
      { modelId: "", promptVersion: "", settings: {} },
    ]) {
      expect(await Effect.runPromise(stored(schema, { ...row, origin, ...details }))).toMatchObject({
        origin,
        ...details,
      });
    }
  }
});

it("covers every database job kind and version origin", () => {
  expectTypeOf<SourceVideo["status"]>().toEqualTypeOf<(typeof sourceVideoStatuses)[number]>();
  expectTypeOf<Job["kind"]>().toEqualTypeOf<(typeof jobKinds)[number]>();
  expectTypeOf<JobInput["kind"]>().toEqualTypeOf<(typeof jobKinds)[number]>();
  expectTypeOf<AnalysisVersion["origin"]>().toEqualTypeOf<(typeof versionOrigins)[number]>();
  expectTypeOf<BriefVersion["origin"]>().toEqualTypeOf<(typeof versionOrigins)[number]>();
  expectTypeOf<ProductVersion["origin"]>().toEqualTypeOf<(typeof productVersionOrigins)[number]>();
});

it("keeps entity and version IDs distinct at append boundaries", () => {
  expectTypeOf<Parameters<Products["Service"]["append"]>[1]>().toEqualTypeOf<ProductId>();
  expectTypeOf<Parameters<Products["Service"]["append"]>[2]>().toEqualTypeOf<ProductVersionId>();
  expectTypeOf<Parameters<Briefs["Service"]["append"]>[1]>().toEqualTypeOf<BriefId>();
  expectTypeOf<Parameters<Briefs["Service"]["append"]>[2]>().toEqualTypeOf<BriefVersionId>();
  expectTypeOf<Parameters<References["Service"]["appendAnalysisVersion"]>[1]>().toEqualTypeOf<SourceVideoId>();
  expectTypeOf<
    Parameters<References["Service"]["appendAnalysisVersion"]>[2]
  >().toEqualTypeOf<AnalysisVersionId | null>();
});

it("narrows current-read version IDs while keeping other heads nullable", () => {
  type CurrentProduct = Effect.Success<ReturnType<Products["Service"]["getCurrent"]>>;
  type ListedProduct = Effect.Success<ReturnType<Products["Service"]["listCurrent"]>>[number];
  type CurrentBrief = Effect.Success<ReturnType<Briefs["Service"]["getCurrent"]>>;
  type ListedBrief = Effect.Success<ReturnType<Briefs["Service"]["listCurrent"]>>[number];
  expectTypeOf<CurrentProduct["product"]["currentVersionId"]>().toEqualTypeOf<ProductVersionId>();
  expectTypeOf<ListedProduct["product"]["currentVersionId"]>().toEqualTypeOf<ProductVersionId>();
  expectTypeOf<CurrentBrief["brief"]["currentVersionId"]>().toEqualTypeOf<BriefVersionId>();
  expectTypeOf<ListedBrief["brief"]["currentVersionId"]>().toEqualTypeOf<BriefVersionId>();
  expectTypeOf<Product["currentVersionId"]>().toEqualTypeOf<ProductVersionId | null>();
  expectTypeOf<Brief["currentVersionId"]>().toEqualTypeOf<BriefVersionId | null>();
});
