import { Effect, Result } from "effect";
import { FatalError, RetryableError } from "workflow";
import type { DatabaseConfigurationError, DatabaseError } from "../app/db/database";
import { Jobs } from "../app/domain/jobs";
import type { References } from "../app/domain/references";
import { MediaStore, type MediaStoreConfigurationError, type MediaStoreError } from "../app/domain/media-store";
import type { InvalidContent, NotFound, RequesterNotMember, StaleJobRun, VersionConflict } from "../app/domain/errors";
import type { JobError, JobRef } from "../app/domain/records";
import { domainLayer } from "../app/domain/layers.server";
import type { VideoMissing } from "./analyze-reference-logic";
import type {
  VideoAnalyzer,
  AnalyzerRequestErrors,
  AnalyzerBlockedError,
  AnalyzerTruncatedError,
  AnalyzerFileFailedError,
  AnalysisOutputError,
  AnalysisTooLong,
} from "../app/domain/video-analyzer";

type StepError =
  | InvalidContent
  | NotFound
  | VideoMissing
  | RequesterNotMember
  | StaleJobRun
  | VersionConflict
  | DatabaseError
  | DatabaseConfigurationError
  | MediaStoreError
  | MediaStoreConfigurationError;
type AnalysisStepError =
  | StepError
  | AnalyzerRequestErrors
  | AnalyzerBlockedError
  | AnalyzerTruncatedError
  | AnalyzerFileFailedError
  | AnalysisOutputError
  | AnalysisTooLong;
export type StepResult<A> = { active: true; value: A } | { active: false };

export async function runAnalysisStep<A>(
  ref: JobRef,
  program: Effect.Effect<A, AnalysisStepError, Jobs | References | MediaStore | VideoAnalyzer>,
  holdsJob = true,
): Promise<StepResult<A>> {
  const result = await Effect.runPromise(Effect.result(program.pipe(Effect.provide(domainLayer))));
  if (Result.isSuccess(result)) return { active: true, value: result.success };
  const error = result.failure;
  if (error._tag !== "StaleJobRun")
    console.error(error._tag, ...("status" in error ? [error.status] : []), ...("paths" in error ? [error.paths] : []));
  let jobError: JobError;
  switch (error._tag) {
    case "StaleJobRun":
      return { active: false };
    case "AnalyzerConfigurationError":
      jobError = {
        code: "ANALYZER_UNCONFIGURED",
        message: "Video analysis isn't configured in this environment. Please try again later.",
        retryable: true,
      };
      break;
    case "AnalyzerTransientError":
      if (error.retryAfterSeconds !== undefined)
        throw new RetryableError("Video analysis is temporarily unavailable.", {
          retryAfter: error.retryAfterSeconds * 1000,
        });
      throw new Error("Video analysis is temporarily unavailable.");
    case "AnalyzerQuotaError":
      jobError = {
        code: "ANALYZER_QUOTA",
        message: "Video analysis has reached its quota. Please try again later.",
        retryable: true,
      };
      break;
    case "AnalyzerBlockedError":
      jobError = {
        code: "ANALYSIS_BLOCKED",
        message:
          "The video could not be analyzed because it was blocked by the analysis provider. Add a different reference video.",
        retryable: false,
      };
      break;
    case "AnalysisTooLong":
      jobError = {
        code: "ANALYSIS_TOO_LONG",
        message: "Video analysis supports videos up to 3 minutes. Add a shorter reference video.",
        retryable: false,
      };
      break;
    case "AnalyzerRequestError":
      jobError =
        error.status === 401 || error.status === 403
          ? {
              code: "ANALYZER_UNCONFIGURED",
              message: "Video analysis isn't configured in this environment. Please try again later.",
              retryable: true,
            }
          : {
              code: "ANALYZER_REQUEST_FAILED",
              message:
                "The analysis provider rejected this request. Retry, or add the reference again with a different video.",
              retryable: true,
            };
      break;
    case "AnalyzerFileFailedError":
    case "AnalyzerTruncatedError":
    case "AnalysisOutputError":
      jobError = {
        code: "ANALYSIS_FAILED",
        message: "The video analysis could not be completed or validated. Please retry.",
        retryable: true,
      };
      break;
    case "InvalidContent":
      jobError = {
        code: "INVALID_CONTENT",
        message: "The analysis input is invalid. Start a new analysis from the reference page.",
        retryable: false,
      };
      break;
    case "NotFound":
      jobError = { code: "NOT_FOUND", message: "The reference or job could not be found.", retryable: false };
      break;
    case "VideoMissing":
      jobError = {
        code: "VIDEO_MISSING",
        message: "The uploaded video is no longer in storage. Add the reference again and upload the video.",
        retryable: false,
      };
      break;
    case "RequesterNotMember":
      jobError = {
        code: "REQUESTER_NOT_MEMBER",
        message: "The requester is no longer a workspace member.",
        retryable: false,
      };
      break;
    case "VersionConflict":
      jobError = {
        code: "VERSION_CONFLICT",
        message: "The analysis changed while this job ran. Retry to analyze again.",
        retryable: true,
      };
      break;
    case "MediaStoreConfigurationError":
      jobError = {
        code: "UPLOAD_UNCONFIGURED",
        message: "Video upload isn't configured in this environment",
        retryable: true,
      };
      break;
    case "DatabaseConfigurationError":
      jobError = {
        code: "SERVICE_UNCONFIGURED",
        message: "Processing isn't configured in this environment. Please try again later.",
        retryable: true,
      };
      break;
    case "DatabaseError":
    case "MediaStoreError":
      throw new Error("Processing is temporarily unavailable.");
    default:
      throw error satisfies never;
  }
  if (!holdsJob) throw new FatalError(jobError.message);
  const settled = await failAnalysisStep(ref, jobError);
  if (!settled.active) return settled;
  throw new FatalError(jobError.message);
}

export async function failAnalysisStep(ref: JobRef, jobError: JobError): Promise<StepResult<void>> {
  const result = await Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        const jobs = yield* Jobs;
        yield* jobs.fail(ref, jobError);
      }).pipe(Effect.provide(domainLayer)),
    ),
  );
  if (Result.isSuccess(result)) return { active: true, value: undefined };
  const error = result.failure;
  switch (error._tag) {
    case "StaleJobRun":
      return { active: false };
    case "NotFound":
    case "InvalidContent":
      throw new FatalError("The job cannot be updated.");
    case "DatabaseConfigurationError":
      throw new FatalError("Processing isn't configured in this environment. Please try again later.");
    case "DatabaseError":
      throw new Error("Processing is temporarily unavailable.");
    default:
      throw error satisfies never;
  }
}
