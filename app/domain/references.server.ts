import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { z } from "zod";
import { getConnection, type Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { checkAnalysisReferences, checkAnalysisTiming } from "./contracts";
import { InvalidContent, NotFound } from "./errors";
import { References } from "./references";
import {
  appendVersion,
  input,
  issues,
  query,
  required,
  scope,
  stored,
  transaction,
  type QueryConnection,
  type Transaction,
} from "./persistence.server";
import {
  analysisSchema,
  analysisVersionSchema,
  analysisVersionSummarySchema,
  analysisVersionInputSchema,
  sourceVideoSchema,
  uploadedMediaSchema,
  sourceVideoInputSchema,
  type AccessContext,
  type AnalysisVersionInput,
} from "./records";
import {
  type SourceVideoId,
  type AnalysisVersionId,
  analysisIdSchema,
  sourceVideoIdSchema,
  analysisVersionIdSchema,
} from "./ids";

const currentSchema = z.object({ source: sourceVideoSchema, analysis: analysisVersionSchema.nullable() });

export const readAnalysisVersion = Effect.fn("References.readAnalysisVersion")(function* (
  db: QueryConnection,
  workspaceId: string,
  id: AnalysisVersionId,
) {
  const [row] = yield* query(() =>
    db
      .select()
      .from(tables.analysisVersions)
      .where(and(eq(tables.analysisVersions.workspaceId, workspaceId), eq(tables.analysisVersions.id, id)))
      .limit(1),
  );
  return yield* stored(analysisVersionSchema, yield* required(row));
});

export const appendAnalysisVersion = Effect.fn("References.appendAnalysisVersionInTransaction")(function* (
  tx: Transaction,
  access: AccessContext,
  sourceVideoId: SourceVideoId,
  expected: AnalysisVersionId | null,
  parsed: AnalysisVersionInput,
) {
  yield* issues(checkAnalysisTiming(parsed.content));
  yield* issues(checkAnalysisReferences(parsed.content));
  const workspaceId = yield* scope(access);
  // Serializing on the source also protects concurrent creation of the first active head.
  const [source] = yield* query(() =>
    tx
      .select({ id: tables.sourceVideos.id })
      .from(tables.sourceVideos)
      .where(
        and(
          eq(tables.sourceVideos.workspaceId, workspaceId),
          eq(tables.sourceVideos.id, sourceVideoId),
          isNull(tables.sourceVideos.archivedAt),
        ),
      )
      .for("update"),
  );
  yield* required(source);
  yield* query(() =>
    tx
      .insert(tables.analyses)
      .values({ workspaceId, sourceVideoId })
      .onConflictDoNothing({
        target: [tables.analyses.workspaceId, tables.analyses.sourceVideoId],
        where: isNull(tables.analyses.archivedAt),
      }),
  );
  return yield* appendVersion(
    tx,
    tables.analyses,
    analysisIdSchema,
    access,
    eq(tables.analyses.sourceVideoId, sourceVideoId),
    expected,
    (analysisId, metadata) =>
      Effect.gen(function* () {
        const frameIds = [...new Set(parsed.content.scenes.flatMap((scene) => scene.referenceFrameArtifactIds))];
        if (frameIds.length) {
          const frames = yield* query(() =>
            tx
              .select({ id: tables.artifacts.id })
              .from(tables.artifacts)
              .where(
                and(
                  eq(tables.artifacts.workspaceId, workspaceId),
                  eq(tables.artifacts.kind, "reference_frame"),
                  inArray(tables.artifacts.id, frameIds),
                ),
              )
              .for("share"),
          );
          if (frames.length !== frameIds.length)
            return yield* new InvalidContent({ message: "Invalid reference frame artifacts" });
        }
        const [row] = yield* query(() =>
          tx
            .insert(tables.analysisVersions)
            .values({ ...parsed, ...metadata, analysisId })
            .returning(),
        );
        return yield* stored(analysisVersionSchema, row);
      }),
  );
});

const analysisSummaryColumns = {
  id: tables.analysisVersions.id,
  version: tables.analysisVersions.version,
  origin: tables.analysisVersions.origin,
};
const summarySchema = z.object({ source: sourceVideoSchema, analysis: analysisVersionSummarySchema.nullable() });
const analysisOptionSchema = z.object({ title: z.string(), version: analysisVersionSummarySchema });

export function makeReferences(db: Connection): References["Service"] {
  const currentQuery = (workspaceId: string) =>
    db
      .select({ source: tables.sourceVideos, analysis: tables.analysisVersions })
      .from(tables.sourceVideos)
      .leftJoin(
        tables.analyses,
        and(
          eq(tables.analyses.workspaceId, workspaceId),
          eq(tables.analyses.sourceVideoId, tables.sourceVideos.id),
          isNull(tables.analyses.archivedAt),
        ),
      )
      .leftJoin(
        tables.analysisVersions,
        and(
          eq(tables.analysisVersions.workspaceId, workspaceId),
          eq(tables.analysisVersions.analysisId, tables.analyses.id),
          eq(tables.analysisVersions.id, tables.analyses.currentVersionId),
        ),
      );
  return References.of({
    createSource: Effect.fn("References.createSource")(function* (access, value) {
      const workspaceId = yield* scope(access);
      const parsed = yield* input(sourceVideoInputSchema, value);
      const [row] = yield* query(() =>
        db
          .insert(tables.sourceVideos)
          .values({ ...parsed, workspaceId })
          .returning(),
      );
      return yield* stored(sourceVideoSchema, row);
    }),
    markUploaded: Effect.fn("References.markUploaded")(function* (access, value, media) {
      const workspaceId = yield* scope(access);
      const id = yield* input(sourceVideoIdSchema, value);
      const parsed = yield* input(uploadedMediaSchema, media);
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const [row] = yield* query(() =>
            tx
              .select()
              .from(tables.sourceVideos)
              .where(
                and(
                  eq(tables.sourceVideos.workspaceId, workspaceId),
                  eq(tables.sourceVideos.id, id),
                  isNull(tables.sourceVideos.archivedAt),
                ),
              )
              .for("update"),
          );
          const source = yield* stored(sourceVideoSchema, yield* required(row));
          const [analysis] = yield* query(() =>
            tx
              .select({ id: tables.analyses.id })
              .from(tables.analyses)
              .where(
                and(
                  eq(tables.analyses.workspaceId, workspaceId),
                  eq(tables.analyses.sourceVideoId, id),
                  isNull(tables.analyses.archivedAt),
                ),
              )
              .limit(1),
          );
          if (analysis)
            return yield* new InvalidContent({ message: "A reference with an analysis cannot accept an upload" });
          if (source.status === "uploaded") {
            if (
              source.blobPathname !== parsed.pathname ||
              source.contentType !== parsed.contentType ||
              source.sizeBytes !== parsed.sizeBytes
            )
              return yield* new InvalidContent({ message: "The reference already has a different upload" });
            return source;
          }
          const [uploaded] = yield* query(() =>
            tx
              .update(tables.sourceVideos)
              .set({
                status: "uploaded",
                blobPathname: parsed.pathname,
                contentType: parsed.contentType,
                sizeBytes: parsed.sizeBytes,
                updatedAt: new Date(),
              })
              .where(and(eq(tables.sourceVideos.workspaceId, workspaceId), eq(tables.sourceVideos.id, id)))
              .returning(),
          );
          return yield* stored(sourceVideoSchema, uploaded);
        }),
      );
    }),
    getSourceForAnalysisVersion: Effect.fn("References.getSourceForAnalysisVersion")(function* (access, id) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .select({ source: tables.sourceVideos })
          .from(tables.analysisVersions)
          .innerJoin(
            tables.analyses,
            and(
              eq(tables.analyses.workspaceId, tables.analysisVersions.workspaceId),
              eq(tables.analyses.id, tables.analysisVersions.analysisId),
            ),
          )
          .innerJoin(
            tables.sourceVideos,
            and(
              eq(tables.sourceVideos.workspaceId, tables.analyses.workspaceId),
              eq(tables.sourceVideos.id, tables.analyses.sourceVideoId),
            ),
          )
          .where(and(eq(tables.analysisVersions.workspaceId, workspaceId), eq(tables.analysisVersions.id, id)))
          .limit(1),
      );
      return yield* stored(sourceVideoSchema, (yield* required(row)).source);
    }),
    getSource: Effect.fn("References.getSource")(function* (access, id) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .select()
          .from(tables.sourceVideos)
          .where(
            and(
              eq(tables.sourceVideos.workspaceId, workspaceId),
              eq(tables.sourceVideos.id, id),
              isNull(tables.sourceVideos.archivedAt),
            ),
          )
          .limit(1),
      );
      return yield* stored(sourceVideoSchema, yield* required(row));
    }),
    getWithCurrentAnalysis: Effect.fn("References.getWithCurrentAnalysis")(function* (access, value) {
      const id = yield* input(sourceVideoIdSchema, value);
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        currentQuery(workspaceId)
          .where(
            and(
              eq(tables.sourceVideos.workspaceId, workspaceId),
              eq(tables.sourceVideos.id, id),
              isNull(tables.sourceVideos.archivedAt),
            ),
          )
          .limit(1),
      );
      return yield* stored(currentSchema, yield* required(row));
    }),
    listWithCurrentAnalysis: Effect.fn("References.listWithCurrentAnalysis")(function* (access, limit, before) {
      const workspaceId = yield* scope(access);
      if (before !== undefined) {
        const parsed = sourceVideoIdSchema.safeParse(before);
        if (!parsed.success) return yield* new NotFound();
        const [cursor] = yield* query(() =>
          db
            .select({ id: tables.sourceVideos.id })
            .from(tables.sourceVideos)
            .where(and(eq(tables.sourceVideos.workspaceId, workspaceId), eq(tables.sourceVideos.id, parsed.data)))
            .limit(1),
        );
        yield* required(cursor);
      }
      const rows = yield* query(() =>
        db
          .select({ source: tables.sourceVideos, analysis: analysisSummaryColumns })
          .from(tables.sourceVideos)
          .leftJoin(
            tables.analyses,
            and(
              eq(tables.analyses.workspaceId, workspaceId),
              eq(tables.analyses.sourceVideoId, tables.sourceVideos.id),
              isNull(tables.analyses.archivedAt),
            ),
          )
          .leftJoin(
            tables.analysisVersions,
            and(
              eq(tables.analysisVersions.workspaceId, workspaceId),
              eq(tables.analysisVersions.analysisId, tables.analyses.id),
              eq(tables.analysisVersions.id, tables.analyses.currentVersionId),
            ),
          )
          .where(
            and(
              eq(tables.sourceVideos.workspaceId, workspaceId),
              isNull(tables.sourceVideos.archivedAt),
              before === undefined
                ? undefined
                : sql`(${tables.sourceVideos.createdAt}, ${tables.sourceVideos.id}) <
              (select created_at, id from source_videos where workspace_id = ${workspaceId} and id = ${before})`,
            ),
          )
          .orderBy(desc(tables.sourceVideos.createdAt), desc(tables.sourceVideos.id))
          .limit(limit),
      );
      return yield* stored(z.array(summarySchema), rows);
    }),
    listCurrentAnalyses: Effect.fn("References.listCurrentAnalyses")(function* (access, limit) {
      const workspaceId = yield* scope(access);
      const rows = yield* query(() =>
        db
          .select({ title: tables.sourceVideos.title, version: analysisSummaryColumns })
          .from(tables.sourceVideos)
          .innerJoin(
            tables.analyses,
            and(
              eq(tables.analyses.workspaceId, workspaceId),
              eq(tables.analyses.sourceVideoId, tables.sourceVideos.id),
              isNull(tables.analyses.archivedAt),
            ),
          )
          .innerJoin(
            tables.analysisVersions,
            and(
              eq(tables.analysisVersions.workspaceId, workspaceId),
              eq(tables.analysisVersions.analysisId, tables.analyses.id),
              eq(tables.analysisVersions.id, tables.analyses.currentVersionId),
            ),
          )
          .where(and(eq(tables.sourceVideos.workspaceId, workspaceId), isNull(tables.sourceVideos.archivedAt)))
          .orderBy(desc(tables.analysisVersions.createdAt), desc(tables.analysisVersions.id))
          .limit(limit),
      );
      return yield* stored(z.array(analysisOptionSchema), rows);
    }),
    appendAnalysisVersion: Effect.fn("References.appendAnalysisVersion")(
      function* (access, sourceVideoId, expected, value) {
        const sourceId = yield* input(sourceVideoIdSchema, sourceVideoId);
        const expectedId = yield* input(analysisVersionIdSchema.nullable(), expected);
        const parsed = yield* input(analysisVersionInputSchema, value);
        return yield* transaction(db, (tx) => appendAnalysisVersion(tx, access, sourceId, expectedId, parsed));
      },
    ),
    getAnalysisForSource: Effect.fn("References.getAnalysisForSource")(function* (access, sourceVideoId) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .select()
          .from(tables.analyses)
          .where(
            and(
              eq(tables.analyses.workspaceId, workspaceId),
              eq(tables.analyses.sourceVideoId, sourceVideoId),
              isNull(tables.analyses.archivedAt),
            ),
          )
          .limit(1),
      );
      return yield* stored(analysisSchema, yield* required(row));
    }),
    getAnalysisVersion: Effect.fn("References.getAnalysisVersion")(function* (access, id) {
      return yield* readAnalysisVersion(db, yield* scope(access), yield* input(analysisVersionIdSchema, id));
    }),
  });
}
export const referencesLayer = Layer.effect(References, getConnection.pipe(Effect.map(makeReferences)));
