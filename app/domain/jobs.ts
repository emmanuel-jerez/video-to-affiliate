import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type {
  NotFound,
  InvalidContent,
  IdempotencyConflict,
  JobNotRetryable,
  StaleJobRun,
  RequesterNotMember,
  VersionConflict,
} from "./errors";
import type {
  AccessContext,
  AnalysisVersion,
  AnalysisVersionInput,
  BriefVersion,
  BriefVersionInput,
  Job,
  JobInput,
  JobRef,
  JobError,
} from "./records";
import type {
  SourceVideoId,
  JobId,
  AnalysisVersionId,
  ProductVersionId,
  BriefId,
  BriefVersionId,
  ArtifactId,
} from "./ids";

export class Jobs extends Context.Service<
  Jobs,
  {
    create(
      access: AccessContext,
      input: JobInput,
    ): Effect.Effect<{ job: Job; created: boolean }, NotFound | InvalidContent | IdempotencyConflict | DatabaseError>;
    get(access: AccessContext, id: JobId): Effect.Effect<Job, InvalidContent | NotFound | DatabaseError>;
    latestForSource(access: AccessContext, id: SourceVideoId): Effect.Effect<Job | null, DatabaseError>;
    latestForBrief(
      access: AccessContext,
      id: BriefId,
      inputs?: {
        briefVersionId: BriefVersionId;
        productVersionId: ProductVersionId;
        options?: import("./contracts").BriefGenerationOptions;
      },
    ): Effect.Effect<Job | null, InvalidContent | DatabaseError>;
    latestForBriefInputs(
      access: AccessContext,
      analysisVersionId: AnalysisVersionId,
      productVersionId: ProductVersionId,
    ): Effect.Effect<Job | null, InvalidContent | DatabaseError>;
    requesterAccess(
      ref: JobRef,
    ): Effect.Effect<AccessContext, NotFound | InvalidContent | StaleJobRun | RequesterNotMember | DatabaseError>;
    claim(ref: JobRef, attempt: number): Effect.Effect<Job, NotFound | InvalidContent | StaleJobRun | DatabaseError>;
    recordStage(
      ref: JobRef,
      stage: string,
      output: unknown,
    ): Effect.Effect<Job, NotFound | InvalidContent | StaleJobRun | DatabaseError>;
    completeAnalysis(
      ref: JobRef,
      expectedCurrentVersionId: AnalysisVersionId | null,
      input: AnalysisVersionInput,
    ): Effect.Effect<
      { job: Job; result: AnalysisVersion },
      NotFound | InvalidContent | StaleJobRun | RequesterNotMember | VersionConflict | DatabaseError
    >;
    completeBrief(
      ref: JobRef,
      expectedCurrentVersionId: BriefVersionId | null,
      input: BriefVersionInput,
    ): Effect.Effect<
      { job: Job; result: BriefVersion },
      NotFound | InvalidContent | StaleJobRun | RequesterNotMember | VersionConflict | DatabaseError
    >;
    succeed(
      ref: JobRef,
      resultId: ArtifactId,
    ): Effect.Effect<Job, NotFound | InvalidContent | StaleJobRun | DatabaseError>;
    fail(ref: JobRef, error: JobError): Effect.Effect<Job, NotFound | InvalidContent | StaleJobRun | DatabaseError>;
    abandonQueued(
      access: AccessContext,
      id: JobId,
      attempt: number,
      error: JobError,
    ): Effect.Effect<Job, NotFound | InvalidContent | DatabaseError>;
    retry(access: AccessContext, id: JobId): Effect.Effect<Job, NotFound | JobNotRetryable | DatabaseError>;
  }
>()("app/domain/Jobs") {}
