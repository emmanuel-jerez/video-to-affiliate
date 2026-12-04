ALTER TABLE "analyses" DROP CONSTRAINT "analyses_workspace_id_source_video_id_unique";--> statement-breakpoint
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_subject_check";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "analysis_version_id" uuid;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "product_version_id" uuid;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_analysis_version_fk" FOREIGN KEY ("workspace_id","analysis_version_id") REFERENCES "public"."analysis_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_product_version_fk" FOREIGN KEY ("workspace_id","product_version_id") REFERENCES "public"."product_versions"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "analyses_active_source_idx" ON "analyses" USING btree ("workspace_id","source_video_id") WHERE "analyses"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "jobs_analysis_version_idx" ON "jobs" USING btree ("workspace_id","analysis_version_id");--> statement-breakpoint
CREATE INDEX "jobs_product_version_idx" ON "jobs" USING btree ("workspace_id","product_version_id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_subject_check" CHECK ((
    ("jobs"."kind" = 'analyze_reference' and "jobs"."source_video_id" is not null and "jobs"."brief_id" is null and "jobs"."brief_version_id" is null and "jobs"."analysis_version_id" is null and "jobs"."product_version_id" is null) or
    ("jobs"."kind" = 'generate_brief' and "jobs"."source_video_id" is null and "jobs"."brief_version_id" is null and "jobs"."analysis_version_id" is not null and "jobs"."product_version_id" is not null) or
    ("jobs"."kind" = 'export_brief' and "jobs"."source_video_id" is null and "jobs"."brief_id" is null and "jobs"."brief_version_id" is not null and "jobs"."analysis_version_id" is null and "jobs"."product_version_id" is null)
  ));