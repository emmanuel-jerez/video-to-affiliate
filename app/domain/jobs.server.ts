import { briefGenerationOptionsSchema, type BriefGenerationOptions } from "./contracts";
import { canonicalBriefOptions } from "./brief-generation-options";
import { desc, and, eq, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { z } from "zod";
import { getConnection, type Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { DatabaseError } from "../db/database";
import { IdempotencyConflict, InvalidContent, JobNotRetryable, StaleJobRun, RequesterNotMember } from "./errors";
import { Jobs } from "./jobs";
import { appendAnalysisVersion, readAnalysisVersion } from "./references.server";
import { readProductVersion } from "./products.server";
import { appendBriefVersion, createBrief, readBriefVersion } from "./briefs.server";
import {
  input,
  query,
  required,
  scope,
  stored,
  transaction,
  type Transaction,
  type QueryConnection,
} from "./persistence.server";
import {
  jobInputSchema,
  jobMatchesRequest,
  jobSchema,
  jobRefSchema,
  jobErrorSchema,
  accessContextSchema,
  analysisCompletionInputSchema,
  briefCompletionInputSchema,
  type Job,
  type JobRef,
  type BriefVersionInput,
} from "./records";
import { storableJsonSchema, storableTextSchema } from "./storable";
import {
  jobIdSchema,
  briefIdSchema,
  analysisVersionIdSchema,
  productVersionIdSchema,
  briefVersionIdSchema,
  artifactIdSchema,
  type JobId,
  type AnalysisVersionId,
  type BriefVersionId,
  type ArtifactId,
} from "./ids";

// Apply the digest's defaults to older rows too, without rewriting saved jobs.
function matchingBriefOptions(options: BriefGenerationOptions) {
  const fields = Object.entries(canonicalBriefOptions({ closeness: "close" })).map(
    ([key, fallback]) =>
      sql`${key}::text, coalesce(${tables.jobs.options}->${key}::text, ${JSON.stringify(fallback)}::jsonb)`,
  );
  return sql`jsonb_build_object(${sql.join(fields, sql`, `)}) = ${JSON.stringify(canonicalBriefOptions(options))}::jsonb`;
}

const lockedJob = Effect.fn("Jobs.lockedJob")(function* (tx: Transaction, workspaceId: string, id: JobId) {
  const [row] = yield* query(() =>
    tx
      .select()
      .from(tables.jobs)
      .where(and(eq(tables.jobs.workspaceId, workspaceId), eq(tables.jobs.id, id)))
      .for("update"),
  );
  return yield* stored(jobSchema, yield* required(row));
});

const saveJob = Effect.fn("Jobs.saveJob")(function* (
  tx: Transaction,
  job: Job,
  changes: Partial<typeof tables.jobs.$inferInsert>,
) {
  const [row] = yield* query(() =>
    tx
      .update(tables.jobs)
      .set({ ...changes, updatedAt: new Date() })
      .where(and(eq(tables.jobs.workspaceId, job.workspaceId), eq(tables.jobs.id, job.id)))
      .returning(),
  );
  return yield* stored(jobSchema, row);
});

const resultForJob = Effect.fn("Jobs.resultForJob")(function* (
  tx: Transaction,
  ...[job, resultId]:
    | [job: Extract<Job, { kind: "analyze_reference" }>, resultId: AnalysisVersionId]
    | [job: Extract<Job, { kind: "generate_brief" }>, resultId: BriefVersionId]
    | [job: Extract<Job, { kind: "export_brief" }>, resultId: ArtifactId]
) {
  switch (job.kind) {
    case "analyze_reference": {
      const [result] = yield* query(() =>
        tx
          .select({ sourceVideoId: tables.analyses.sourceVideoId })
          .from(tables.analysisVersions)
          .innerJoin(
            tables.analyses,
            and(
              eq(tables.analyses.workspaceId, tables.analysisVersions.workspaceId),
              eq(tables.analyses.id, tables.analysisVersions.analysisId),
            ),
          )
          .where(
            and(eq(tables.analysisVersions.workspaceId, job.workspaceId), eq(tables.analysisVersions.id, resultId)),
          )
          .limit(1),
      );
      if (!result || result.sourceVideoId !== job.sourceVideoId)
        return yield* new InvalidContent({ message: "Invalid job result" });
      return { resultAnalysisVersionId: resultId };
    }
    case "generate_brief": {
      const [result] = yield* query(() =>
        tx
          .select({
            briefId: tables.briefVersions.briefId,
            analysisVersionId: tables.briefVersions.analysisVersionId,
            productVersionId: tables.briefVersions.productVersionId,
          })
          .from(tables.briefVersions)
          .where(and(eq(tables.briefVersions.workspaceId, job.workspaceId), eq(tables.briefVersions.id, resultId)))
          .limit(1),
      );
      if (
        !result ||
        result.analysisVersionId !== job.analysisVersionId ||
        result.productVersionId !== job.productVersionId ||
        (job.briefId !== null && result.briefId !== job.briefId)
      )
        return yield* new InvalidContent({ message: "Invalid job result" });
      return { resultBriefVersionId: resultId };
    }
    case "export_brief": {
      const [result] = yield* query(() =>
        tx
          .select({ kind: tables.artifacts.kind, briefVersionId: tables.artifacts.briefVersionId })
          .from(tables.artifacts)
          .where(and(eq(tables.artifacts.workspaceId, job.workspaceId), eq(tables.artifacts.id, resultId)))
          .limit(1),
      );
      if (!result || result.kind !== "brief_pdf" || result.briefVersionId !== job.briefVersionId)
        return yield* new InvalidContent({ message: "Invalid job result" });
      return { resultArtifactId: resultId };
    }
    default:
      return yield* Effect.die(job satisfies never);
  }
});

const requesterAccessForRun = Effect.fn("Jobs.requesterAccessForRun")(function* (db: QueryConnection, ref: JobRef) {
  const [row] = yield* query(() =>
    db
      .select({
        workspaceId: tables.jobs.workspaceId,
        clerkUserId: tables.jobs.requestedBy,
        role: tables.workspaceMemberships.role,
        status: tables.jobs.status,
        workflowRunId: tables.jobs.workflowRunId,
      })
      .from(tables.jobs)
      .leftJoin(
        tables.workspaceMemberships,
        and(
          eq(tables.workspaceMemberships.workspaceId, tables.jobs.workspaceId),
          eq(tables.workspaceMemberships.clerkUserId, tables.jobs.requestedBy),
        ),
      )
      .where(and(eq(tables.jobs.workspaceId, ref.workspaceId), eq(tables.jobs.id, ref.jobId)))
      .limit(1),
  );
  const job = yield* required(row);
  if (job.status !== "running" || job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
  if (job.role === null) return yield* new RequesterNotMember();
  return yield* stored(accessContextSchema, {
    workspaceId: job.workspaceId,
    clerkUserId: job.clerkUserId,
    role: job.role,
  });
});

export function makeJobs(db: Connection): Jobs["Service"] {
  return Jobs.of({
    create: Effect.fn("Jobs.create")(function* (access, value) {
      const workspaceId = yield* scope(access);
      const parsed = yield* input(jobInputSchema, value);
      const checked = (row: typeof tables.jobs.$inferSelect) =>
        Effect.gen(function* () {
          const job = yield* stored(jobSchema, row);
          if (!jobMatchesRequest(job, parsed)) return yield* new IdempotencyConflict();
          return job;
        });
      const lookup = () =>
        query(() =>
          db
            .select()
            .from(tables.jobs)
            .where(and(eq(tables.jobs.workspaceId, workspaceId), eq(tables.jobs.idempotencyKey, parsed.idempotencyKey)))
            .limit(1),
        );
      const [existing] = yield* lookup();
      if (existing) return { job: yield* checked(existing), created: false };
      switch (parsed.kind) {
        case "analyze_reference": {
          const [source] = yield* query(() =>
            db
              .select({ id: tables.sourceVideos.id, status: tables.sourceVideos.status })
              .from(tables.sourceVideos)
              .where(
                and(
                  eq(tables.sourceVideos.workspaceId, workspaceId),
                  eq(tables.sourceVideos.id, parsed.sourceVideoId),
                  isNull(tables.sourceVideos.archivedAt),
                ),
              )
              .limit(1),
          );
          if ((yield* required(source)).status !== "uploaded")
            return yield* new InvalidContent({ message: "Upload the video before starting analysis" });
          break;
        }
        case "generate_brief": {
          yield* readAnalysisVersion(db, workspaceId, parsed.analysisVersionId);
          yield* readProductVersion(db, workspaceId, parsed.productVersionId);
          if (parsed.briefId) {
            const briefId = parsed.briefId;
            const [brief] = yield* query(() =>
              db
                .select({ id: tables.briefs.id })
                .from(tables.briefs)
                .where(
                  and(
                    eq(tables.briefs.workspaceId, workspaceId),
                    eq(tables.briefs.id, briefId),
                    isNull(tables.briefs.archivedAt),
                  ),
                )
                .limit(1),
            );
            yield* required(brief);
            const base = yield* readBriefVersion(
              db,
              workspaceId,
              yield* input(briefVersionIdSchema, parsed.briefVersionId),
            );
            if (base.briefId !== briefId)
              return yield* new InvalidContent({ message: "The base version belongs to a different brief" });
          }
          break;
        }
        case "export_brief":
          yield* readBriefVersion(db, workspaceId, parsed.briefVersionId);
          break;
        default:
          return yield* Effect.die(parsed satisfies never);
      }
      const inserted = yield* query(() =>
        db
          .insert(tables.jobs)
          .values({ ...parsed, workspaceId, requestedBy: access.clerkUserId })
          .onConflictDoNothing({ target: [tables.jobs.workspaceId, tables.jobs.idempotencyKey] })
          .returning({ id: tables.jobs.id }),
      );
      const [row] = yield* lookup();
      return { job: yield* checked(yield* required(row)), created: inserted.length === 1 };
    }),
    get: Effect.fn("Jobs.get")(function* (access, value) {
      const id = yield* input(jobIdSchema, value);
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .select()
          .from(tables.jobs)
          .where(and(eq(tables.jobs.workspaceId, workspaceId), eq(tables.jobs.id, id)))
          .limit(1),
      );
      return yield* stored(jobSchema, yield* required(row));
    }),
    latestForSource: Effect.fn("Jobs.latestForSource")(function* (access, id) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .select()
          .from(tables.jobs)
          .where(and(eq(tables.jobs.workspaceId, workspaceId), eq(tables.jobs.sourceVideoId, id)))
          .orderBy(desc(tables.jobs.createdAt), desc(tables.jobs.id))
          .limit(1),
      );
      return row ? yield* stored(jobSchema, row) : null;
    }),
    latestForBrief: Effect.fn("Jobs.latestForBrief")(function* (access, value, inputs) {
      const workspaceId = yield* scope(access);
      const id = yield* input(briefIdSchema, value);
      const selection =
        inputs === undefined
          ? undefined
          : yield* input(
              z.object({
                options: briefGenerationOptionsSchema.optional(),
                briefVersionId: briefVersionIdSchema,
                productVersionId: productVersionIdSchema,
              }),
              inputs,
            );
      const [row] = yield* query(() =>
        db
          .select()
          .from(tables.jobs)
          .where(
            and(
              eq(tables.jobs.workspaceId, workspaceId),
              eq(tables.jobs.kind, "generate_brief"),
              eq(tables.jobs.briefId, id),
              selection && eq(tables.jobs.briefVersionId, selection.briefVersionId),
              selection && eq(tables.jobs.productVersionId, selection.productVersionId),
              selection?.options && matchingBriefOptions(selection.options),
            ),
          )
          .orderBy(desc(tables.jobs.createdAt), desc(tables.jobs.id))
          .limit(1),
      );
      return row ? yield* stored(jobSchema, row) : null;
    }),
    latestForBriefInputs: Effect.fn("Jobs.latestForBriefInputs")(function* (access, analysisId, productId) {
      const workspaceId = yield* scope(access);
      const analysisVersionId = yield* input(analysisVersionIdSchema, analysisId);
      const productVersionId = yield* input(productVersionIdSchema, productId);
      const [row] = yield* query(() =>
        db
          .select()
          .from(tables.jobs)
          .where(
            and(
              eq(tables.jobs.workspaceId, workspaceId),
              eq(tables.jobs.kind, "generate_brief"),
              eq(tables.jobs.analysisVersionId, analysisVersionId),
              eq(tables.jobs.productVersionId, productVersionId),
              isNull(tables.jobs.briefId),
            ),
          )
          .orderBy(desc(tables.jobs.createdAt), desc(tables.jobs.id))
          .limit(1),
      );
      return row ? yield* stored(jobSchema, row) : null;
    }),
    requesterAccess: Effect.fn("Jobs.requesterAccess")(function* (value) {
      const ref = yield* input(jobRefSchema, value);
      return yield* requesterAccessForRun(db, ref);
    }),
    claim: Effect.fn("Jobs.claim")(function* (value, attempt) {
      const ref = yield* input(jobRefSchema, value);
      const parsedAttempt = yield* input(z.int().positive(), attempt);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, ref.workspaceId, ref.jobId);
          if (job.attempts !== parsedAttempt) return yield* new StaleJobRun();
          if (job.status === "running" && job.workflowRunId === ref.runId) return job;
          if (job.status !== "queued") return yield* new StaleJobRun();
          return yield* saveJob(tx, job, { status: "running", workflowRunId: ref.runId });
        }),
      );
    }),
    recordStage: Effect.fn("Jobs.recordStage")(function* (value, stage, output) {
      const ref = yield* input(jobRefSchema, value);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, ref.workspaceId, ref.jobId);
          if (job.status !== "running" || job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
          const parsedStage = yield* input(storableTextSchema.min(1), stage);
          const parsedOutput = yield* input(storableJsonSchema, output);
          return yield* saveJob(tx, job, {
            stage: parsedStage,
            stageOutputs: { ...job.stageOutputs, [parsedStage]: parsedOutput },
          });
        }),
      );
    }),
    completeAnalysis: Effect.fn("Jobs.completeAnalysis")(function* (value, expectedCurrentVersionId, versionInput) {
      const ref = yield* input(jobRefSchema, value);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, ref.workspaceId, ref.jobId);
          if (job.kind !== "analyze_reference")
            return yield* new InvalidContent({ message: "Expected an analysis job" });
          if (job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
          if (job.status === "succeeded") {
            // Replays use the saved result even when generation or the requester's membership has changed.
            if (job.resultAnalysisVersionId === null)
              return yield* new DatabaseError({ message: "Succeeded analysis job has no result" });
            const result = yield* readAnalysisVersion(tx, job.workspaceId, job.resultAnalysisVersionId);
            return { job, result };
          }
          if (job.status !== "running") return yield* new StaleJobRun();
          const expected = yield* input(analysisVersionIdSchema.nullable(), expectedCurrentVersionId);
          const parsed = yield* input(analysisCompletionInputSchema, versionInput);
          const access = yield* requesterAccessForRun(tx, ref);
          const result = yield* appendAnalysisVersion(tx, access, job.sourceVideoId, expected, parsed);
          const resultLink = yield* resultForJob(tx, job, result.id);
          const completed = yield* saveJob(tx, job, { ...resultLink, status: "succeeded", completedAt: new Date() });
          return { job: completed, result };
        }),
      );
    }),
    completeBrief: Effect.fn("Jobs.completeBrief")(function* (value, expectedCurrentVersionId, versionInput) {
      const ref = yield* input(jobRefSchema, value);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, ref.workspaceId, ref.jobId);
          if (job.kind !== "generate_brief")
            return yield* new InvalidContent({ message: "Expected a brief generation job" });
          if (job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
          if (job.status === "succeeded") {
            if (job.resultBriefVersionId === null)
              return yield* new DatabaseError({ message: "Succeeded brief job has no result" });
            const result = yield* readBriefVersion(tx, job.workspaceId, job.resultBriefVersionId);
            return { job, result };
          }
          if (job.status !== "running") return yield* new StaleJobRun();
          const expected = yield* input(briefVersionIdSchema.nullable(), expectedCurrentVersionId);
          const parsed = yield* input(briefCompletionInputSchema, versionInput);
          const completedInput: BriefVersionInput = {
            ...parsed,
            options: job.options,
            content: {
              ...parsed.content,
              adCode: job.options.adCode ?? "",
              creatorType: job.options.creatorType ?? "",
              offer: job.options.offer ?? "",
            },
          };
          if (job.briefVersionId !== expected)
            return yield* new InvalidContent({ message: "Expected the base version stored on the brief job" });
          const access = yield* requesterAccessForRun(tx, ref);
          const result =
            job.briefId === null
              ? yield* createBrief(tx, access, completedInput)
              : yield* appendBriefVersion(tx, access, job.briefId, expected, completedInput);
          const resultLink = yield* resultForJob(tx, job, result.id);
          // Keep briefId as the request's subject: changing it would break create-request idempotency.
          const completed = yield* saveJob(tx, job, { ...resultLink, status: "succeeded", completedAt: new Date() });
          return { job: completed, result };
        }),
      );
    }),
    succeed: Effect.fn("Jobs.succeed")(function* (value, resultId) {
      const ref = yield* input(jobRefSchema, value);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, ref.workspaceId, ref.jobId);
          if (job.kind !== "export_brief") return yield* new InvalidContent({ message: "Expected a PDF export job" });
          if (job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
          if (job.status === "succeeded" && job.resultArtifactId === resultId) return job;
          if (job.status !== "running") return yield* new StaleJobRun();
          const parsedResultId = yield* input(artifactIdSchema, resultId);
          const result = yield* resultForJob(tx, job, parsedResultId);
          return yield* saveJob(tx, job, { ...result, status: "succeeded", completedAt: new Date() });
        }),
      );
    }),
    fail: Effect.fn("Jobs.fail")(function* (value, error) {
      const ref = yield* input(jobRefSchema, value);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, ref.workspaceId, ref.jobId);
          if (job.workflowRunId !== ref.runId) return yield* new StaleJobRun();
          if (job.status === "failed") return job;
          if (job.status !== "running") return yield* new StaleJobRun();
          const parsedError = yield* input(jobErrorSchema, error);
          return yield* saveJob(tx, job, { status: "failed", error: parsedError, completedAt: new Date() });
        }),
      );
    }),
    abandonQueued: Effect.fn("Jobs.abandonQueued")(function* (access, id, attempt, error) {
      const workspaceId = yield* scope(access);
      const jobId = yield* input(jobIdSchema, id);
      const parsedAttempt = yield* input(z.int().positive(), attempt);
      const parsedError = yield* input(jobErrorSchema, error);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const job = yield* lockedJob(tx, workspaceId, jobId);
          if (job.status !== "queued" || job.attempts !== parsedAttempt) return job;
          return yield* saveJob(tx, job, { status: "failed", error: parsedError, completedAt: new Date() });
        }),
      );
    }),
    retry: Effect.fn("Jobs.retry")(function* (access, id) {
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const workspaceId = yield* scope(access);
          const job = yield* lockedJob(tx, workspaceId, id);
          if (job.status !== "failed" || job.error?.retryable === false) return yield* new JobNotRetryable();
          return yield* saveJob(tx, job, {
            status: "queued",
            attempts: job.attempts + 1,
            error: null,
            workflowRunId: null,
            stage: "queued",
            completedAt: null,
          });
        }),
      );
    }),
  });
}
export const jobsLayer = Layer.effect(Jobs, getConnection.pipe(Effect.map(makeJobs)));
