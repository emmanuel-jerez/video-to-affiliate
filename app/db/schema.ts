import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import {
  artifactKinds,
  jobKinds,
  jobStatuses,
  productVersionOrigins,
  sourceVideoStatuses,
  versionOrigins,
  workspaceMembershipRoles,
} from "./values";

export const pingRecords = pgTable("ping_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: text("run_id").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

const sqlValues = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));
const sqlValue = <Values extends readonly string[]>(_values: Values, value: NoInfer<Values[number]>) =>
  sql.raw(`'${value}'`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const archivedAt = () => timestamp("archived_at", { withTimezone: true });
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "restrict" });

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const workspaceMemberships = pgTable(
  "workspace_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    clerkUserId: text("clerk_user_id").notNull(),
    role: text("role", { enum: workspaceMembershipRoles }).notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.workspaceId, t.id),
    unique().on(t.workspaceId, t.clerkUserId),
    check("workspace_memberships_role_check", sql`${t.role} in (${sqlValues(workspaceMembershipRoles)})`),
    index("workspace_memberships_user_idx").on(t.clerkUserId),
    index("workspace_memberships_list_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    currentVersionId: uuid("current_version_id"),
    versionCounter: integer("version_counter").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("products_list_idx").on(t.workspaceId, t.createdAt, t.id),
    check("products_counter_check", sql`${t.versionCounter} >= 0`),
    foreignKey({
      name: "products_current_version_fk",
      columns: [t.workspaceId, t.id, t.currentVersionId],
      foreignColumns: [productVersions.workspaceId, productVersions.productId, productVersions.id],
    }).onDelete("restrict"),
  ],
);

export const productVersions = pgTable(
  "product_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    productId: uuid("product_id").notNull(),
    version: integer("version").notNull(),
    origin: text("origin", { enum: productVersionOrigins }).notNull(),
    schemaVersion: integer("schema_version").notNull(),
    content: jsonb("content").notNull(),
    createdBy: text("created_by"),
    createdAt: createdAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("product_versions_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "product_versions_productId_fk",
      columns: [t.workspaceId, t.productId],
      foreignColumns: [products.workspaceId, products.id],
    }).onDelete("restrict"),
    unique().on(t.workspaceId, t.productId, t.id),
    unique().on(t.productId, t.version),
    check("product_versions_version_check", sql`${t.version} > 0 and ${t.schemaVersion} > 0`),
    check("product_versions_origin_check", sql`${t.origin} in (${sqlValues(productVersionOrigins)})`),
  ],
);

export const analyses = pgTable(
  "analyses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sourceVideoId: uuid("source_video_id").notNull(),
    currentVersionId: uuid("current_version_id"),
    versionCounter: integer("version_counter").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("analyses_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "analyses_sourceVideoId_fk",
      columns: [t.workspaceId, t.sourceVideoId],
      foreignColumns: [sourceVideos.workspaceId, sourceVideos.id],
    }).onDelete("restrict"),
    index("analyses_sourceVideoId_idx").on(t.workspaceId, t.sourceVideoId),
    uniqueIndex("analyses_active_source_idx").on(t.workspaceId, t.sourceVideoId).where(sql`${t.archivedAt} is null`),
    check("analyses_counter_check", sql`${t.versionCounter} >= 0`),
    foreignKey({
      name: "analyses_current_version_fk",
      columns: [t.workspaceId, t.id, t.currentVersionId],
      foreignColumns: [analysisVersions.workspaceId, analysisVersions.analysisId, analysisVersions.id],
    }).onDelete("restrict"),
  ],
);

export const analysisVersions = pgTable(
  "analysis_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    analysisId: uuid("analysis_id").notNull(),
    version: integer("version").notNull(),
    origin: text("origin", { enum: versionOrigins }).notNull(),
    schemaVersion: integer("schema_version").notNull(),
    content: jsonb("content").notNull(),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    modelId: text("model_id"),
    promptVersion: text("prompt_version"),
    settings: jsonb("settings"),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("analysis_versions_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "analysis_versions_analysisId_fk",
      columns: [t.workspaceId, t.analysisId],
      foreignColumns: [analyses.workspaceId, analyses.id],
    }).onDelete("restrict"),
    unique().on(t.workspaceId, t.analysisId, t.id),
    unique().on(t.analysisId, t.version),
    check("analysis_versions_version_check", sql`${t.version} > 0 and ${t.schemaVersion} > 0`),
    check("analysis_versions_origin_check", sql`${t.origin} in (${sqlValues(versionOrigins)})`),
    check(
      "analysis_versions_ai_provenance_check",
      sql`${t.origin} <> ${sqlValue(versionOrigins, "ai")} or (${t.modelId} is not null and ${t.promptVersion} is not null and ${t.settings} is not null and jsonb_typeof(${t.settings}) = 'object')`,
    ),
  ],
);

export const briefs = pgTable(
  "briefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    approvedVersionId: uuid("approved_version_id"),
    currentVersionId: uuid("current_version_id"),
    versionCounter: integer("version_counter").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("briefs_list_idx").on(t.workspaceId, t.updatedAt, t.id),
    check("briefs_counter_check", sql`${t.versionCounter} >= 0`),
    foreignKey({
      name: "briefs_current_version_fk",
      columns: [t.workspaceId, t.id, t.currentVersionId],
      foreignColumns: [briefVersions.workspaceId, briefVersions.briefId, briefVersions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "briefs_approved_version_fk",
      columns: [t.workspaceId, t.id, t.approvedVersionId],
      foreignColumns: [briefVersions.workspaceId, briefVersions.briefId, briefVersions.id],
    }).onDelete("restrict"),
  ],
);

export const briefVersions = pgTable(
  "brief_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    briefId: uuid("brief_id").notNull(),
    version: integer("version").notNull(),
    origin: text("origin", { enum: versionOrigins }).notNull(),
    schemaVersion: integer("schema_version").notNull(),
    content: jsonb("content").notNull(),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    modelId: text("model_id"),
    promptVersion: text("prompt_version"),
    settings: jsonb("settings"),
    analysisVersionId: uuid("analysis_version_id").notNull(),
    productVersionId: uuid("product_version_id").notNull(),
    options: jsonb("options").notNull(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("brief_versions_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "brief_versions_briefId_fk",
      columns: [t.workspaceId, t.briefId],
      foreignColumns: [briefs.workspaceId, briefs.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "brief_versions_analysisVersionId_fk",
      columns: [t.workspaceId, t.analysisVersionId],
      foreignColumns: [analysisVersions.workspaceId, analysisVersions.id],
    }).onDelete("restrict"),
    index("brief_versions_analysisVersionId_idx").on(t.workspaceId, t.analysisVersionId),
    foreignKey({
      name: "brief_versions_productVersionId_fk",
      columns: [t.workspaceId, t.productVersionId],
      foreignColumns: [productVersions.workspaceId, productVersions.id],
    }).onDelete("restrict"),
    index("brief_versions_productVersionId_idx").on(t.workspaceId, t.productVersionId),
    unique().on(t.workspaceId, t.briefId, t.id),
    unique().on(t.briefId, t.version),
    check("brief_versions_version_check", sql`${t.version} > 0 and ${t.schemaVersion} > 0`),
    check("brief_versions_origin_check", sql`${t.origin} in (${sqlValues(versionOrigins)})`),
    check(
      "brief_versions_ai_provenance_check",
      sql`${t.origin} <> ${sqlValue(versionOrigins, "ai")} or (${t.modelId} is not null and ${t.promptVersion} is not null and ${t.settings} is not null and jsonb_typeof(${t.settings}) = 'object')`,
    ),
  ],
);

export const sourceVideos = pgTable(
  "source_videos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    title: text("title").notNull(),
    sourceUrl: text("source_url"),
    blobPathname: text("blob_pathname"),
    contentType: text("content_type"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    durationMs: integer("duration_ms"),
    mediaMetadata: jsonb("media_metadata"),
    status: text("status", { enum: sourceVideoStatuses }).notNull().default("awaiting_upload"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    unique().on(t.workspaceId, t.id),
    index("source_videos_list_idx").on(t.workspaceId, t.createdAt, t.id),
    check("source_videos_status_check", sql`${t.status} in (${sqlValues(sourceVideoStatuses)})`),
    check(
      "source_videos_upload_check",
      sql`(${t.status} = ${sqlValue(sourceVideoStatuses, "awaiting_upload")} and ${t.blobPathname} is null and ${t.contentType} is null and ${t.sizeBytes} is null) or (${t.status} = ${sqlValue(sourceVideoStatuses, "uploaded")} and ${t.blobPathname} is not null and ${t.contentType} is not null and ${t.sizeBytes} is not null)`,
    ),
    check("source_videos_media_check", sql`${t.sizeBytes} >= 0 and ${t.durationMs} >= 0`),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    requestedBy: text("requested_by").notNull(),
    analysisVersionId: uuid("analysis_version_id"),
    productVersionId: uuid("product_version_id"),
    kind: text("kind", { enum: jobKinds }).notNull(),
    sourceVideoId: uuid("source_video_id"),
    briefId: uuid("brief_id"),
    briefVersionId: uuid("brief_version_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    workflowRunId: text("workflow_run_id").unique(),
    stage: text("stage").notNull().default("queued"),
    status: text("status", { enum: jobStatuses }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(1),
    error: jsonb("error"),
    options: jsonb("options").notNull().default({ closeness: "close" }),
    stageOutputs: jsonb("stage_outputs").notNull().default({}),
    resultAnalysisVersionId: uuid("result_analysis_version_id"),
    resultBriefVersionId: uuid("result_brief_version_id"),
    resultArtifactId: uuid("result_artifact_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("jobs_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "jobs_sourceVideoId_fk",
      columns: [t.workspaceId, t.sourceVideoId],
      foreignColumns: [sourceVideos.workspaceId, sourceVideos.id],
    }).onDelete("restrict"),
    index("jobs_sourceVideoId_idx").on(t.workspaceId, t.sourceVideoId),
    foreignKey({
      name: "jobs_briefId_fk",
      columns: [t.workspaceId, t.briefId],
      foreignColumns: [briefs.workspaceId, briefs.id],
    }).onDelete("restrict"),
    index("jobs_briefId_idx").on(t.workspaceId, t.briefId),
    foreignKey({
      name: "jobs_briefVersionId_fk",
      columns: [t.workspaceId, t.briefVersionId],
      foreignColumns: [briefVersions.workspaceId, briefVersions.id],
    }).onDelete("restrict"),
    index("jobs_briefVersionId_idx").on(t.workspaceId, t.briefVersionId),
    foreignKey({
      name: "jobs_resultAnalysisVersionId_fk",
      columns: [t.workspaceId, t.resultAnalysisVersionId],
      foreignColumns: [analysisVersions.workspaceId, analysisVersions.id],
    }).onDelete("restrict"),
    index("jobs_resultAnalysisVersionId_idx").on(t.workspaceId, t.resultAnalysisVersionId),
    foreignKey({
      name: "jobs_resultBriefVersionId_fk",
      columns: [t.workspaceId, t.resultBriefVersionId],
      foreignColumns: [briefVersions.workspaceId, briefVersions.id],
    }).onDelete("restrict"),
    index("jobs_resultBriefVersionId_idx").on(t.workspaceId, t.resultBriefVersionId),
    foreignKey({
      name: "jobs_resultArtifactId_fk",
      columns: [t.workspaceId, t.resultArtifactId],
      foreignColumns: [artifacts.workspaceId, artifacts.id],
    }).onDelete("restrict"),
    index("jobs_resultArtifactId_idx").on(t.workspaceId, t.resultArtifactId),
    foreignKey({
      name: "jobs_analysis_version_fk",
      columns: [t.workspaceId, t.analysisVersionId],
      foreignColumns: [analysisVersions.workspaceId, analysisVersions.id],
    }).onDelete("restrict"),
    index("jobs_analysis_version_idx").on(t.workspaceId, t.analysisVersionId),
    foreignKey({
      name: "jobs_product_version_fk",
      columns: [t.workspaceId, t.productVersionId],
      foreignColumns: [productVersions.workspaceId, productVersions.id],
    }).onDelete("restrict"),
    index("jobs_product_version_idx").on(t.workspaceId, t.productVersionId),
    unique().on(t.workspaceId, t.idempotencyKey),
    check(
      "jobs_subject_check",
      sql`(
    (${t.kind} = ${sqlValue(jobKinds, "analyze_reference")} and ${t.sourceVideoId} is not null and ${t.briefId} is null and ${t.briefVersionId} is null and ${t.analysisVersionId} is null and ${t.productVersionId} is null) or
    (${t.kind} = ${sqlValue(jobKinds, "generate_brief")} and ${t.sourceVideoId} is null and (${t.briefId} is null) = (${t.briefVersionId} is null) and ${t.analysisVersionId} is not null and ${t.productVersionId} is not null) or
    (${t.kind} = ${sqlValue(jobKinds, "export_brief")} and ${t.sourceVideoId} is null and ${t.briefId} is null and ${t.briefVersionId} is not null and ${t.analysisVersionId} is null and ${t.productVersionId} is null)
  )`,
    ),
    check(
      "jobs_result_check",
      sql`(
    (${t.resultAnalysisVersionId} is null or ${t.kind} = ${sqlValue(jobKinds, "analyze_reference")}) and
    (${t.resultBriefVersionId} is null or ${t.kind} = ${sqlValue(jobKinds, "generate_brief")}) and
    (${t.resultArtifactId} is null or ${t.kind} = ${sqlValue(jobKinds, "export_brief")})
  )`,
    ),
    check("jobs_options_check", sql`jsonb_typeof(${t.options}) = 'object'`),
    check("jobs_status_check", sql`${t.status} in (${sqlValues(jobStatuses)})`),
    check("jobs_attempts_check", sql`${t.attempts} > 0`),
  ],
);

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    blobPathname: text("blob_pathname").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    kind: text("kind", { enum: artifactKinds }).notNull(),
    sourceVideoId: uuid("source_video_id"),
    analysisVersionId: uuid("analysis_version_id"),
    briefVersionId: uuid("brief_version_id"),
    jobId: uuid("job_id"),
    createdAt: createdAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique().on(t.workspaceId, t.id),
    index("artifacts_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "artifacts_sourceVideoId_fk",
      columns: [t.workspaceId, t.sourceVideoId],
      foreignColumns: [sourceVideos.workspaceId, sourceVideos.id],
    }).onDelete("restrict"),
    index("artifacts_sourceVideoId_idx").on(t.workspaceId, t.sourceVideoId),
    foreignKey({
      name: "artifacts_analysisVersionId_fk",
      columns: [t.workspaceId, t.analysisVersionId],
      foreignColumns: [analysisVersions.workspaceId, analysisVersions.id],
    }).onDelete("restrict"),
    index("artifacts_analysisVersionId_idx").on(t.workspaceId, t.analysisVersionId),
    foreignKey({
      name: "artifacts_briefVersionId_fk",
      columns: [t.workspaceId, t.briefVersionId],
      foreignColumns: [briefVersions.workspaceId, briefVersions.id],
    }).onDelete("restrict"),
    index("artifacts_briefVersionId_idx").on(t.workspaceId, t.briefVersionId),
    foreignKey({
      name: "artifacts_jobId_fk",
      columns: [t.workspaceId, t.jobId],
      foreignColumns: [jobs.workspaceId, jobs.id],
    }).onDelete("restrict"),
    index("artifacts_jobId_idx").on(t.workspaceId, t.jobId),
    check("artifacts_kind_check", sql`${t.kind} in (${sqlValues(artifactKinds)})`),
    check("artifacts_size_check", sql`${t.sizeBytes} >= 0`),
  ],
);

export const shareLinks = pgTable(
  "share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    briefVersionId: uuid("brief_version_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.workspaceId, t.id),
    index("share_links_list_idx").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "share_links_briefVersionId_fk",
      columns: [t.workspaceId, t.briefVersionId],
      foreignColumns: [briefVersions.workspaceId, briefVersions.id],
    }).onDelete("restrict"),
    index("share_links_briefVersionId_idx").on(t.workspaceId, t.briefVersionId),
  ],
);
