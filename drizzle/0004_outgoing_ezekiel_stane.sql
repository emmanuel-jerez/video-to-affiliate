ALTER TABLE "source_videos" DROP CONSTRAINT "source_videos_status_check";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "requested_by" text NOT NULL;--> statement-breakpoint
ALTER TABLE "source_videos" ADD CONSTRAINT "source_videos_status_check" CHECK ("source_videos"."status" in ('awaiting_upload', 'uploaded'));