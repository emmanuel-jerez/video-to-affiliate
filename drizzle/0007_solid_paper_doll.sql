DROP INDEX "analyses_current_version_idx";--> statement-breakpoint
DROP INDEX "analysis_versions_analysisId_idx";--> statement-breakpoint
DROP INDEX "brief_versions_briefId_idx";--> statement-breakpoint
DROP INDEX "briefs_current_version_idx";--> statement-breakpoint
DROP INDEX "briefs_approved_version_idx";--> statement-breakpoint
DROP INDEX "product_versions_productId_idx";--> statement-breakpoint
DROP INDEX "products_current_version_idx";--> statement-breakpoint
DROP INDEX "briefs_list_idx";--> statement-breakpoint
DROP INDEX "products_list_idx";--> statement-breakpoint
DROP INDEX "source_videos_list_idx";--> statement-breakpoint
CREATE INDEX "briefs_list_idx" ON "briefs" USING btree ("workspace_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "products_list_idx" ON "products" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "source_videos_list_idx" ON "source_videos" USING btree ("workspace_id","created_at","id");