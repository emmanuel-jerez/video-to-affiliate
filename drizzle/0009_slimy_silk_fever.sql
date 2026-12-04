ALTER TABLE "jobs" DROP CONSTRAINT "jobs_subject_check";--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_subject_check" CHECK ((
    ("jobs"."kind" = 'analyze_reference' and "jobs"."source_video_id" is not null and "jobs"."brief_id" is null and "jobs"."brief_version_id" is null and "jobs"."analysis_version_id" is null and "jobs"."product_version_id" is null) or
    ("jobs"."kind" = 'generate_brief' and "jobs"."source_video_id" is null and ("jobs"."brief_id" is null) = ("jobs"."brief_version_id" is null) and "jobs"."analysis_version_id" is not null and "jobs"."product_version_id" is not null) or
    ("jobs"."kind" = 'export_brief' and "jobs"."source_video_id" is null and "jobs"."brief_id" is null and "jobs"."brief_version_id" is not null and "jobs"."analysis_version_id" is null and "jobs"."product_version_id" is null)
  ));