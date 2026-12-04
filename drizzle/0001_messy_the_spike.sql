CREATE TABLE "analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"source_video_id" uuid NOT NULL,
	"current_version_id" uuid,
	"version_counter" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "analyses_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "analyses_workspace_id_source_video_id_unique" UNIQUE("workspace_id","source_video_id"),
	CONSTRAINT "analyses_counter_check" CHECK ("analyses"."version_counter" >= 0)
);
--> statement-breakpoint
CREATE TABLE "analysis_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"analysis_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"origin" text NOT NULL,
	"schema_version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"model_id" text,
	"prompt_version" text,
	"settings" jsonb,
	CONSTRAINT "analysis_versions_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "analysis_versions_workspace_id_analysis_id_id_unique" UNIQUE("workspace_id","analysis_id","id"),
	CONSTRAINT "analysis_versions_analysis_id_version_unique" UNIQUE("analysis_id","version"),
	CONSTRAINT "analysis_versions_version_check" CHECK ("analysis_versions"."version" > 0 and "analysis_versions"."schema_version" > 0),
	CONSTRAINT "analysis_versions_origin_check" CHECK ("analysis_versions"."origin" in ('ai', 'user_edit', 'fixture'))
);
--> statement-breakpoint
CREATE TABLE "artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"blob_pathname" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"kind" text NOT NULL,
	"source_video_id" uuid,
	"analysis_version_id" uuid,
	"brief_version_id" uuid,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifacts_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "artifacts_kind_check" CHECK ("artifacts"."kind" in ('source_video', 'reference_frame', 'brief_pdf')),
	CONSTRAINT "artifacts_size_check" CHECK ("artifacts"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "brief_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"brief_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"origin" text NOT NULL,
	"schema_version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"model_id" text,
	"prompt_version" text,
	"settings" jsonb,
	"analysis_version_id" uuid NOT NULL,
	"product_version_id" uuid NOT NULL,
	"options" jsonb NOT NULL,
	CONSTRAINT "brief_versions_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "brief_versions_workspace_id_brief_id_id_unique" UNIQUE("workspace_id","brief_id","id"),
	CONSTRAINT "brief_versions_brief_id_version_unique" UNIQUE("brief_id","version"),
	CONSTRAINT "brief_versions_version_check" CHECK ("brief_versions"."version" > 0 and "brief_versions"."schema_version" > 0),
	CONSTRAINT "brief_versions_origin_check" CHECK ("brief_versions"."origin" in ('ai', 'user_edit', 'fixture'))
);
--> statement-breakpoint
CREATE TABLE "briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"approved_version_id" uuid,
	"current_version_id" uuid,
	"version_counter" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "briefs_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "briefs_counter_check" CHECK ("briefs"."version_counter" >= 0)
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source_video_id" uuid,
	"brief_id" uuid,
	"brief_version_id" uuid,
	"idempotency_key" text NOT NULL,
	"workflow_run_id" text,
	"stage" text DEFAULT 'queued' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"error" jsonb,
	"stage_outputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result_analysis_version_id" uuid,
	"result_brief_version_id" uuid,
	"result_artifact_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "jobs_workflow_run_id_unique" UNIQUE("workflow_run_id"),
	CONSTRAINT "jobs_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "jobs_workspace_id_idempotency_key_unique" UNIQUE("workspace_id","idempotency_key"),
	CONSTRAINT "jobs_subject_check" CHECK ((
    ("jobs"."kind" = 'analyze_reference' and "jobs"."source_video_id" is not null and "jobs"."brief_id" is null and "jobs"."brief_version_id" is null) or
    ("jobs"."kind" = 'generate_brief' and "jobs"."source_video_id" is null and "jobs"."brief_id" is not null and "jobs"."brief_version_id" is null) or
    ("jobs"."kind" = 'export_brief' and "jobs"."source_video_id" is null and "jobs"."brief_id" is null and "jobs"."brief_version_id" is not null)
  )),
	CONSTRAINT "jobs_result_check" CHECK ((
    ("jobs"."result_analysis_version_id" is null or "jobs"."kind" = 'analyze_reference') and
    ("jobs"."result_brief_version_id" is null or "jobs"."kind" = 'generate_brief') and
    ("jobs"."result_artifact_id" is null or "jobs"."kind" = 'export_brief')
  )),
	CONSTRAINT "jobs_status_check" CHECK ("jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "jobs_attempts_check" CHECK ("jobs"."attempts" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"origin" text NOT NULL,
	"schema_version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_versions_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "product_versions_workspace_id_product_id_id_unique" UNIQUE("workspace_id","product_id","id"),
	CONSTRAINT "product_versions_product_id_version_unique" UNIQUE("product_id","version"),
	CONSTRAINT "product_versions_version_check" CHECK ("product_versions"."version" > 0 and "product_versions"."schema_version" > 0),
	CONSTRAINT "product_versions_origin_check" CHECK ("product_versions"."origin" in ('user', 'fixture'))
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"current_version_id" uuid,
	"version_counter" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "products_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "products_counter_check" CHECK ("products"."version_counter" >= 0)
);
--> statement-breakpoint
CREATE TABLE "share_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"brief_version_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_links_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "share_links_workspace_id_id_unique" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "source_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"source_url" text,
	"blob_pathname" text,
	"content_type" text,
	"size_bytes" bigint,
	"duration_ms" integer,
	"media_metadata" jsonb,
	"status" text DEFAULT 'awaiting_upload' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "source_videos_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "source_videos_status_check" CHECK ("source_videos"."status" in ('awaiting_upload', 'uploaded', 'analyzing', 'analyzed', 'failed')),
	CONSTRAINT "source_videos_media_check" CHECK ("source_videos"."size_bytes" >= 0 and "source_videos"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workspace_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"clerk_user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_memberships_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "workspace_memberships_workspace_id_clerk_user_id_unique" UNIQUE("workspace_id","clerk_user_id"),
	CONSTRAINT "workspace_memberships_role_check" CHECK ("workspace_memberships"."role" in ('owner', 'member'))
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_sourceVideoId_fk" FOREIGN KEY ("workspace_id","source_video_id") REFERENCES "public"."source_videos"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_current_version_fk" FOREIGN KEY ("workspace_id","id","current_version_id") REFERENCES "public"."analysis_versions"("workspace_id","analysis_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_versions" ADD CONSTRAINT "analysis_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_versions" ADD CONSTRAINT "analysis_versions_analysisId_fk" FOREIGN KEY ("workspace_id","analysis_id") REFERENCES "public"."analyses"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_sourceVideoId_fk" FOREIGN KEY ("workspace_id","source_video_id") REFERENCES "public"."source_videos"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_analysisVersionId_fk" FOREIGN KEY ("workspace_id","analysis_version_id") REFERENCES "public"."analysis_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_briefVersionId_fk" FOREIGN KEY ("workspace_id","brief_version_id") REFERENCES "public"."brief_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_jobId_fk" FOREIGN KEY ("workspace_id","job_id") REFERENCES "public"."jobs"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_briefId_fk" FOREIGN KEY ("workspace_id","brief_id") REFERENCES "public"."briefs"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_analysisVersionId_fk" FOREIGN KEY ("workspace_id","analysis_version_id") REFERENCES "public"."analysis_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_productVersionId_fk" FOREIGN KEY ("workspace_id","product_version_id") REFERENCES "public"."product_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_current_version_fk" FOREIGN KEY ("workspace_id","id","current_version_id") REFERENCES "public"."brief_versions"("workspace_id","brief_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_approved_version_fk" FOREIGN KEY ("workspace_id","id","approved_version_id") REFERENCES "public"."brief_versions"("workspace_id","brief_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_sourceVideoId_fk" FOREIGN KEY ("workspace_id","source_video_id") REFERENCES "public"."source_videos"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_briefId_fk" FOREIGN KEY ("workspace_id","brief_id") REFERENCES "public"."briefs"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_briefVersionId_fk" FOREIGN KEY ("workspace_id","brief_version_id") REFERENCES "public"."brief_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_resultAnalysisVersionId_fk" FOREIGN KEY ("workspace_id","result_analysis_version_id") REFERENCES "public"."analysis_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_resultBriefVersionId_fk" FOREIGN KEY ("workspace_id","result_brief_version_id") REFERENCES "public"."brief_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_resultArtifactId_fk" FOREIGN KEY ("workspace_id","result_artifact_id") REFERENCES "public"."artifacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_versions" ADD CONSTRAINT "product_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_versions" ADD CONSTRAINT "product_versions_productId_fk" FOREIGN KEY ("workspace_id","product_id") REFERENCES "public"."products"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_current_version_fk" FOREIGN KEY ("workspace_id","id","current_version_id") REFERENCES "public"."product_versions"("workspace_id","product_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_briefVersionId_fk" FOREIGN KEY ("workspace_id","brief_version_id") REFERENCES "public"."brief_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_videos" ADD CONSTRAINT "source_videos_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analyses_list_idx" ON "analyses" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "analyses_sourceVideoId_idx" ON "analyses" USING btree ("workspace_id","source_video_id");--> statement-breakpoint
CREATE INDEX "analyses_current_version_idx" ON "analyses" USING btree ("workspace_id","id","current_version_id");--> statement-breakpoint
CREATE INDEX "analysis_versions_list_idx" ON "analysis_versions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "analysis_versions_analysisId_idx" ON "analysis_versions" USING btree ("workspace_id","analysis_id");--> statement-breakpoint
CREATE INDEX "artifacts_list_idx" ON "artifacts" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "artifacts_sourceVideoId_idx" ON "artifacts" USING btree ("workspace_id","source_video_id");--> statement-breakpoint
CREATE INDEX "artifacts_analysisVersionId_idx" ON "artifacts" USING btree ("workspace_id","analysis_version_id");--> statement-breakpoint
CREATE INDEX "artifacts_briefVersionId_idx" ON "artifacts" USING btree ("workspace_id","brief_version_id");--> statement-breakpoint
CREATE INDEX "artifacts_jobId_idx" ON "artifacts" USING btree ("workspace_id","job_id");--> statement-breakpoint
CREATE INDEX "brief_versions_list_idx" ON "brief_versions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "brief_versions_briefId_idx" ON "brief_versions" USING btree ("workspace_id","brief_id");--> statement-breakpoint
CREATE INDEX "brief_versions_analysisVersionId_idx" ON "brief_versions" USING btree ("workspace_id","analysis_version_id");--> statement-breakpoint
CREATE INDEX "brief_versions_productVersionId_idx" ON "brief_versions" USING btree ("workspace_id","product_version_id");--> statement-breakpoint
CREATE INDEX "briefs_list_idx" ON "briefs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "briefs_current_version_idx" ON "briefs" USING btree ("workspace_id","id","current_version_id");--> statement-breakpoint
CREATE INDEX "briefs_approved_version_idx" ON "briefs" USING btree ("workspace_id","id","approved_version_id");--> statement-breakpoint
CREATE INDEX "jobs_list_idx" ON "jobs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "jobs_sourceVideoId_idx" ON "jobs" USING btree ("workspace_id","source_video_id");--> statement-breakpoint
CREATE INDEX "jobs_briefId_idx" ON "jobs" USING btree ("workspace_id","brief_id");--> statement-breakpoint
CREATE INDEX "jobs_briefVersionId_idx" ON "jobs" USING btree ("workspace_id","brief_version_id");--> statement-breakpoint
CREATE INDEX "jobs_resultAnalysisVersionId_idx" ON "jobs" USING btree ("workspace_id","result_analysis_version_id");--> statement-breakpoint
CREATE INDEX "jobs_resultBriefVersionId_idx" ON "jobs" USING btree ("workspace_id","result_brief_version_id");--> statement-breakpoint
CREATE INDEX "jobs_resultArtifactId_idx" ON "jobs" USING btree ("workspace_id","result_artifact_id");--> statement-breakpoint
CREATE INDEX "product_versions_list_idx" ON "product_versions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "product_versions_productId_idx" ON "product_versions" USING btree ("workspace_id","product_id");--> statement-breakpoint
CREATE INDEX "products_list_idx" ON "products" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "products_current_version_idx" ON "products" USING btree ("workspace_id","id","current_version_id");--> statement-breakpoint
CREATE INDEX "share_links_list_idx" ON "share_links" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "share_links_briefVersionId_idx" ON "share_links" USING btree ("workspace_id","brief_version_id");--> statement-breakpoint
CREATE INDEX "source_videos_list_idx" ON "source_videos" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_memberships_user_idx" ON "workspace_memberships" USING btree ("clerk_user_id");--> statement-breakpoint
CREATE INDEX "workspace_memberships_list_idx" ON "workspace_memberships" USING btree ("workspace_id","created_at");