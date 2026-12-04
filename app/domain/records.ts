import { briefOptionsDigest } from "./brief-generation-options";
import { z } from "zod";
import {
  productIdSchema,
  productVersionIdSchema,
  sourceVideoIdSchema,
  analysisIdSchema,
  analysisVersionIdSchema,
  briefIdSchema,
  briefVersionIdSchema,
  jobIdSchema,
  shareLinkIdSchema,
  artifactIdSchema,
} from "./ids";
import {
  jobKinds,
  jobStatuses,
  productVersionOrigins,
  sourceVideoStatuses,
  versionOrigins,
  workspaceMembershipRoles,
} from "../db/values";
import {
  adaptationOptionsSchema,
  analysisContentSchema,
  briefContentSchema,
  briefGenerationOptionsSchema,
  parseVersionContent,
  productProfileSchema,
} from "./contracts";
import { storableJsonSchema, storableTextCheck, storableTextSchema } from "./storable";

export const accessContextSchema = z.object({
  workspaceId: z.uuid(),
  clerkUserId: z.string().min(1),
  role: z.enum(workspaceMembershipRoles),
});
export type AccessContext = z.infer<typeof accessContextSchema>;
const date = z
  .date()
  .transform((value) => value.toISOString())
  .pipe(z.iso.datetime());
const base = z.object({ id: z.uuid(), workspaceId: z.uuid(), createdAt: date });
const head = base.extend({
  currentVersionId: z.uuid().nullable(),
  versionCounter: z.int().nonnegative(),
  updatedAt: date,
  archivedAt: date.nullable(),
});
export const productSchema = head.extend({ id: productIdSchema, currentVersionId: productVersionIdSchema.nullable() });
export const currentProductSchema = productSchema.extend({ currentVersionId: productVersionIdSchema });
export const analysisSchema = head.extend({
  id: analysisIdSchema,
  sourceVideoId: sourceVideoIdSchema,
  currentVersionId: analysisVersionIdSchema.nullable(),
});
export const briefSchema = head.extend({
  id: briefIdSchema,
  currentVersionId: briefVersionIdSchema.nullable(),
  approvedVersionId: briefVersionIdSchema.nullable(),
});
export const currentBriefSchema = briefSchema.extend({ currentVersionId: briefVersionIdSchema });
const version = base.extend({
  version: z.int().positive(),
  schemaVersion: z.int().positive(),
  createdBy: z.string().nullable(),
  content: z.unknown(),
});
const reproducibility = {
  modelId: z.string().nullable(),
  promptVersion: z.string().nullable(),
  settings: z.unknown().pipe(z.record(z.string(), z.unknown()).nullable()),
};
const aiReproducibility = {
  origin: z.literal("ai"),
  modelId: z.string(),
  promptVersion: z.string(),
  settings: z.record(z.string(), z.unknown()),
};
export const productVersionSchema = version
  .extend({ id: productVersionIdSchema, productId: productIdSchema, origin: z.enum(productVersionOrigins) })
  .transform((row) => ({
    ...row,
    content: parseVersionContent("product", row.schemaVersion, row.content),
  }));
export const analysisVersionSummarySchema = z.object({
  id: analysisVersionIdSchema,
  version: z.int().positive(),
  origin: z.enum(versionOrigins),
});
export type AnalysisVersionSummary = z.infer<typeof analysisVersionSummarySchema>;
export const briefVersionSummarySchema = z.object({
  id: briefVersionIdSchema,
  version: z.int().positive(),
  origin: z.enum(versionOrigins),
  createdAt: date,
});
export type BriefVersionSummary = z.infer<typeof briefVersionSummarySchema>;

const analysisVersionRowSchema = version.extend({
  analysisId: z.uuid(),
  origin: z.enum(versionOrigins),
  ...reproducibility,
});
const analysisVersionRecordSchema = analysisVersionRowSchema.extend({
  id: analysisVersionIdSchema,
  analysisId: analysisIdSchema,
  createdAt: z.iso.datetime(),
  settings: z.record(z.string(), z.unknown()).nullable(),
});
export const analysisVersionSchema = analysisVersionRowSchema
  .pipe(
    z.discriminatedUnion("origin", [
      analysisVersionRecordSchema.extend(aiReproducibility),
      analysisVersionRecordSchema.extend({ origin: z.literal("user_edit") }),
      analysisVersionRecordSchema.extend({ origin: z.literal("fixture") }),
    ]),
  )
  .transform((row) => ({
    ...row,
    content: parseVersionContent("analysis", row.schemaVersion, row.content),
  }));
const briefVersionRowSchema = version.extend({
  briefId: z.uuid(),
  origin: z.enum(versionOrigins),
  ...reproducibility,
  analysisVersionId: z.uuid(),
  productVersionId: z.uuid(),
  options: z.unknown().pipe(adaptationOptionsSchema),
});
const briefVersionRecordSchema = briefVersionRowSchema.extend({
  id: briefVersionIdSchema,
  briefId: briefIdSchema,
  analysisVersionId: analysisVersionIdSchema,
  productVersionId: productVersionIdSchema,
  createdAt: z.iso.datetime(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  options: adaptationOptionsSchema,
});
export const briefVersionSchema = briefVersionRowSchema
  .pipe(
    z.discriminatedUnion("origin", [
      briefVersionRecordSchema.extend(aiReproducibility),
      briefVersionRecordSchema.extend({ origin: z.literal("user_edit") }),
      briefVersionRecordSchema.extend({ origin: z.literal("fixture") }),
    ]),
  )
  .transform((row) => ({ ...row, content: parseVersionContent("brief", row.schemaVersion, row.content) }));
const sourceVideoRowSchema = base.extend({
  title: z.string().min(1),
  sourceUrl: z.url().nullable(),
  blobPathname: z.string().nullable(),
  contentType: z.string().nullable(),
  sizeBytes: z.int().nonnegative().nullable(),
  durationMs: z.int().nonnegative().nullable(),
  mediaMetadata: z.unknown().pipe(z.record(z.string(), z.unknown()).nullable()),
  status: z.enum(sourceVideoStatuses),
  updatedAt: date,
  archivedAt: date.nullable(),
});
const sourceVideoRecordSchema = sourceVideoRowSchema.extend({
  id: sourceVideoIdSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
  mediaMetadata: z.record(z.string(), z.unknown()).nullable(),
});
export const sourceVideoSchema = sourceVideoRowSchema.pipe(
  z.discriminatedUnion("status", [
    sourceVideoRecordSchema.extend({
      status: z.literal("awaiting_upload"),
      blobPathname: z.null(),
      contentType: z.null(),
      sizeBytes: z.null(),
    }),
    sourceVideoRecordSchema.extend({
      status: z.literal("uploaded"),
      blobPathname: z.string(),
      contentType: z.string(),
      sizeBytes: z.int().nonnegative(),
    }),
  ]),
);
export const uploadedMediaSchema = z.object({
  pathname: storableTextSchema.min(1),
  contentType: storableTextSchema.min(1),
  sizeBytes: z.int().nonnegative(),
});
const jobText = storableTextSchema.min(1);
export const jobErrorSchema = z.object({ code: jobText, message: jobText, retryable: z.boolean() });
export type JobError = z.infer<typeof jobErrorSchema>;
export const jobRefSchema = z.object({ workspaceId: z.uuid(), jobId: jobIdSchema, runId: jobText });
export type JobRef = z.infer<typeof jobRefSchema>;
const jobRowSchema = base.extend({
  requestedBy: z.string().min(1),
  analysisVersionId: z.uuid().nullable(),
  productVersionId: z.uuid().nullable(),
  kind: z.enum(jobKinds),
  sourceVideoId: z.uuid().nullable(),
  briefId: z.uuid().nullable(),
  briefVersionId: z.uuid().nullable(),
  idempotencyKey: z.string().min(1),
  workflowRunId: z.string().nullable(),
  stage: z.string().min(1),
  status: z.enum(jobStatuses),
  attempts: z.int().positive(),
  error: z.unknown().pipe(jobErrorSchema.nullable()),
  options: z.unknown().pipe(briefGenerationOptionsSchema),
  stageOutputs: z.unknown().pipe(z.record(z.string(), z.unknown())),
  resultAnalysisVersionId: z.uuid().nullable(),
  resultBriefVersionId: z.uuid().nullable(),
  resultArtifactId: z.uuid().nullable(),
  updatedAt: date,
  completedAt: date.nullable(),
});
const jobRecordSchema = jobRowSchema.extend({
  id: jobIdSchema,
  options: briefGenerationOptionsSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  error: jobErrorSchema.nullable(),
  stageOutputs: z.record(z.string(), z.unknown()),
});
const briefJobRecordSchema = jobRecordSchema.extend({
  kind: z.literal("generate_brief"),
  resultBriefVersionId: briefVersionIdSchema.nullable(),
  sourceVideoId: z.null(),
  analysisVersionId: analysisVersionIdSchema,
  productVersionId: productVersionIdSchema,
  resultAnalysisVersionId: z.null(),
  resultArtifactId: z.null(),
});
export const jobSchema = jobRowSchema.pipe(
  z.discriminatedUnion("kind", [
    jobRecordSchema.extend({
      kind: z.literal("analyze_reference"),
      resultAnalysisVersionId: analysisVersionIdSchema.nullable(),
      sourceVideoId: sourceVideoIdSchema,
      analysisVersionId: z.null(),
      productVersionId: z.null(),
      briefId: z.null(),
      briefVersionId: z.null(),
      resultBriefVersionId: z.null(),
      resultArtifactId: z.null(),
    }),
    // Regeneration also narrows on briefId: the target and its base are paired.
    jobRecordSchema
      .extend({ id: z.uuid(), kind: z.literal("generate_brief") })
      .pipe(
        z.union([
          briefJobRecordSchema.extend({ briefId: z.null(), briefVersionId: z.null() }),
          briefJobRecordSchema.extend({ briefId: briefIdSchema, briefVersionId: briefVersionIdSchema }),
        ]),
      ),
    jobRecordSchema.extend({
      kind: z.literal("export_brief"),
      resultArtifactId: artifactIdSchema.nullable(),
      sourceVideoId: z.null(),
      analysisVersionId: z.null(),
      productVersionId: z.null(),
      briefId: z.null(),
      briefVersionId: briefVersionIdSchema,
      resultAnalysisVersionId: z.null(),
      resultBriefVersionId: z.null(),
    }),
  ]),
);
export const shareLinkSchema = base.extend({
  id: shareLinkIdSchema,
  briefVersionId: briefVersionIdSchema,
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/u),
  expiresAt: date.nullable(),
  revokedAt: date.nullable(),
  createdBy: z.string().min(1),
});
export type Product = z.infer<typeof productSchema>;
export type CurrentProduct = z.infer<typeof currentProductSchema>;
export type ProductVersion = z.infer<typeof productVersionSchema>;
export type Analysis = z.infer<typeof analysisSchema>;
export type AnalysisVersion = z.infer<typeof analysisVersionSchema>;
export type Brief = z.infer<typeof briefSchema>;
export type CurrentBrief = z.infer<typeof currentBriefSchema>;
export type BriefVersion = z.infer<typeof briefVersionSchema>;
export type SourceVideo = z.infer<typeof sourceVideoSchema>;
export type Job = z.infer<typeof jobSchema>;
export type ShareLink = z.infer<typeof shareLinkSchema>;

export const sharedBriefVersionSchema = z
  .object({
    linkId: shareLinkIdSchema,
    expiresAt: date.nullable(),
    content: z.unknown(),
    schemaVersion: z.int().positive(),
    version: z.int().positive(),
    createdAt: date,
  })
  .transform((row) => ({
    linkId: row.linkId,
    expiresAt: row.expiresAt,
    briefVersion: {
      content: parseVersionContent("brief", row.schemaVersion, row.content),
      version: row.version,
      createdAt: row.createdAt,
    },
  }));
export type SharedBriefVersion = z.infer<typeof sharedBriefVersionSchema>;

export const productVersionInputSchema = z.object({
  content: productProfileSchema,
  schemaVersion: z.literal(2),
  origin: z.enum(productVersionOrigins),
});
const analysisVersionInputBaseSchema = z.object({
  content: analysisContentSchema,
  schemaVersion: z.literal(2),
  origin: z.enum(versionOrigins),
  modelId: storableTextSchema.min(1).nullable(),
  promptVersion: storableTextSchema.min(1).nullable(),
  settings: z.record(storableTextSchema, storableJsonSchema).nullable(),
});
const briefVersionInputBaseSchema = analysisVersionInputBaseSchema.extend({
  content: briefContentSchema,
  schemaVersion: z.literal(3),
  analysisVersionId: analysisVersionIdSchema,
  productVersionId: productVersionIdSchema,
  options: adaptationOptionsSchema,
});
const aiProvenance = (
  value: Pick<z.infer<typeof analysisVersionInputBaseSchema>, "origin" | "modelId" | "promptVersion" | "settings">,
) => value.origin !== "ai" || (value.modelId !== null && value.promptVersion !== null && value.settings !== null);
export const analysisVersionInputSchema = analysisVersionInputBaseSchema.refine(aiProvenance, {
  error: "AI versions require modelId, promptVersion, and settings",
});
export const briefVersionInputSchema = briefVersionInputBaseSchema.refine(aiProvenance, {
  error: "AI versions require modelId, promptVersion, and settings",
});
const workflowProvenance = (value: Pick<AnalysisVersionInput, "origin" | "modelId" | "promptVersion" | "settings">) =>
  value.origin === "fixture" ||
  (value.origin === "ai" && value.modelId !== null && value.promptVersion !== null && value.settings !== null);
export const analysisCompletionInputSchema = analysisVersionInputBaseSchema.refine(workflowProvenance, {
  error: "Workflow results require AI provenance or a fixture origin",
});
export const briefCompletionInputSchema = briefVersionInputBaseSchema.refine(workflowProvenance, {
  error: "Workflow results require AI provenance or a fixture origin",
});
export const sourceVideoInputSchema = z.object({
  title: storableTextSchema.min(1),
  sourceUrl: z
    .url({ protocol: /^https?$/u })
    .check(storableTextCheck)
    .optional(),
});
export const jobInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("analyze_reference"),
    sourceVideoId: sourceVideoIdSchema,
    idempotencyKey: storableTextSchema.min(1),
  }),
  z
    .object({
      kind: z.literal("generate_brief"),
      analysisVersionId: analysisVersionIdSchema,
      productVersionId: productVersionIdSchema,
      options: briefGenerationOptionsSchema.optional(),
      briefId: briefIdSchema.optional(),
      briefVersionId: briefVersionIdSchema.optional(),
      idempotencyKey: storableTextSchema.min(1),
    })
    .refine((value) => (value.briefId === undefined) === (value.briefVersionId === undefined), {
      error: "A regeneration requires both a brief and its base version",
    }),
  z.object({
    kind: z.literal("export_brief"),
    briefVersionId: briefVersionIdSchema,
    idempotencyKey: storableTextSchema.min(1),
  }),
]);
export const shareLinkInputSchema = z.object({
  briefVersionId: briefVersionIdSchema,
  expiresAt: z.iso.datetime().optional(),
});
export type ProductVersionInput = z.infer<typeof productVersionInputSchema>;
export type AnalysisVersionInput = z.infer<typeof analysisVersionInputSchema>;
export type BriefVersionInput = z.infer<typeof briefVersionInputSchema>;
export type SourceVideoInput = z.infer<typeof sourceVideoInputSchema>;
export type JobInput = z.infer<typeof jobInputSchema>;
export type ShareLinkInput = z.infer<typeof shareLinkInputSchema>;

export function jobMatchesRequest(job: Job, request: JobInput): boolean {
  switch (job.kind) {
    case "analyze_reference":
      return request.kind === job.kind && job.sourceVideoId === request.sourceVideoId;
    case "generate_brief":
      return (
        request.kind === job.kind &&
        job.analysisVersionId === request.analysisVersionId &&
        job.productVersionId === request.productVersionId &&
        job.briefId === (request.briefId ?? null) &&
        job.briefVersionId === (request.briefVersionId ?? null) &&
        (job.briefId === null ||
          briefOptionsDigest(job.options) === briefOptionsDigest(request.options ?? { closeness: "close" }))
      );
    case "export_brief":
      return request.kind === job.kind && job.briefVersionId === request.briefVersionId;
    default:
      throw job satisfies never;
  }
}
