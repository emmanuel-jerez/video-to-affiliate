import type { Job } from "./records";

export function canRequestAnalysisAfter(job: Job): boolean {
  return (
    job.status === "failed" &&
    job.error?.retryable === false &&
    !["VIDEO_MISSING", "ANALYSIS_BLOCKED", "ANALYSIS_TOO_LONG"].includes(job.error.code)
  );
}

export function canRequestBriefAfter(job: Job): boolean {
  return (
    job.kind === "generate_brief" &&
    job.status === "failed" &&
    job.error?.retryable === false &&
    job.error.code === "REQUESTER_NOT_MEMBER"
  );
}
