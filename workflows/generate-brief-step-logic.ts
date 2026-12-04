import { Effect, Result } from "effect";
import { FatalError, RetryableError } from "workflow";
import type { DatabaseConfigurationError, DatabaseError } from "../app/db/database";
import { Jobs } from "../app/domain/jobs";
import type { Products } from "../app/domain/products";
import type { Briefs } from "../app/domain/briefs";
import type { References } from "../app/domain/references";
import type { InvalidContent, NotFound, RequesterNotMember, StaleJobRun, VersionConflict } from "../app/domain/errors";
import type { JobError, JobRef } from "../app/domain/records";
import { domainLayer } from "../app/domain/layers.server";
import type { VideoAnalyzer, AnalyzerResultErrors } from "../app/domain/video-analyzer";

type BriefStepError =
  | InvalidContent
  | NotFound
  | RequesterNotMember
  | StaleJobRun
  | VersionConflict
  | DatabaseError
  | DatabaseConfigurationError
  | AnalyzerResultErrors;
export type StepResult<A> = { active: true; value: A } | { active: false };

export async function runBriefStep<A>(
  ref: JobRef,
  program: Effect.Effect<A, BriefStepError, Jobs | References | Products | Briefs | VideoAnalyzer>,
  holdsJob = true,
): Promise<StepResult<A>> {
  const result = await Effect.runPromise(Effect.result(program.pipe(Effect.provide(domainLayer))));
  if (Result.isSuccess(result)) return { active: true, value: result.success };
  const error = result.failure;
  if (error._tag === "StaleJobRun") return { active: false };
  console.error(error._tag, ...("status" in error ? [error.status] : []), ...("paths" in error ? [error.paths] : []));
  let jobError: JobError;
  switch (error._tag) {
    case "AnalyzerConfigurationError":
      jobError = {
        code: "ANALYZER_UNCONFIGURED",
        message: "Brief generation isn't configured in this environment. Please try again later.",
        retryable: true,
      };
      break;
    case "AnalyzerTransientError":
      if (error.retryAfterSeconds !== undefined)
        throw new RetryableError("Brief generation is temporarily unavailable.", {
          retryAfter: error.retryAfterSeconds * 1000,
        });
      throw new Error("Brief generation is temporarily unavailable.");
    case "AnalyzerQuotaError":
      jobError = {
        code: "ANALYZER_QUOTA",
        message: "Brief generation has reached its quota. Please try again later.",
        retryable: true,
      };
      break;
    case "AnalyzerBlockedError":
      jobError = {
        code: "BRIEF_BLOCKED",
        message: "The provider blocked this brief.",
        retryable: false,
      };
      break;
    case "AnalyzerRequestError":
      jobError =
        error.status === 401 || error.status === 403
          ? {
              code: "ANALYZER_UNCONFIGURED",
              message: "Brief generation isn't configured in this environment. Please try again later.",
              retryable: true,
            }
          : {
              code: "ANALYZER_REQUEST_FAILED",
              message: "The provider rejected this brief request. Please retry.",
              retryable: true,
            };
      break;
    case "AnalyzerTruncatedError":
    case "AnalysisOutputError":
      jobError = {
        code: "BRIEF_FAILED",
        message: "The brief could not be completed or validated. Please retry.",
        retryable: true,
      };
      break;
    case "InvalidContent":
      jobError = {
        code: "INVALID_CONTENT",
        message: "The brief input is invalid.",
        retryable: false,
      };
      break;
    case "NotFound":
      jobError = { code: "NOT_FOUND", message: "The brief inputs or job could not be found.", retryable: false };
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
        message:
          "The brief changed while this job ran. Return to the brief to generate again from its current version.",
        retryable: false,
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
      throw new Error("Processing is temporarily unavailable.");
    default:
      throw error satisfies never;
  }
  if (!holdsJob) throw new FatalError(jobError.message);
  const settled = await failBriefStep(ref, jobError);
  if (!settled.active) return settled;
  throw new FatalError(jobError.message);
}

export async function failBriefStep(ref: JobRef, error: JobError): Promise<StepResult<void>> {
  const result = await Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        yield* (yield* Jobs).fail(ref, error);
      }).pipe(Effect.provide(domainLayer)),
    ),
  );
  if (Result.isSuccess(result)) return { active: true, value: undefined };
  switch (result.failure._tag) {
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
      throw result.failure satisfies never;
  }
}
