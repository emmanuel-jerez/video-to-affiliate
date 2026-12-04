import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type { NotFound, VersionConflict, InvalidContent } from "./errors";
import type {
  AccessContext,
  SourceVideo,
  SourceVideoInput,
  Analysis,
  AnalysisVersion,
  AnalysisVersionInput,
  AnalysisVersionSummary,
} from "./records";
import type { MediaMetadata } from "./media-store";
import type { SourceVideoId, AnalysisVersionId } from "./ids";

export class References extends Context.Service<
  References,
  {
    createSource(
      access: AccessContext,
      input: SourceVideoInput,
    ): Effect.Effect<SourceVideo, InvalidContent | DatabaseError>;
    markUploaded(
      access: AccessContext,
      id: SourceVideoId,
      media: MediaMetadata,
    ): Effect.Effect<SourceVideo, NotFound | InvalidContent | DatabaseError>;
    getSourceForAnalysisVersion(
      access: AccessContext,
      id: AnalysisVersionId,
    ): Effect.Effect<SourceVideo, NotFound | DatabaseError>;
    getSource(access: AccessContext, id: SourceVideoId): Effect.Effect<SourceVideo, NotFound | DatabaseError>;
    getWithCurrentAnalysis(
      access: AccessContext,
      id: SourceVideoId,
    ): Effect.Effect<
      { source: SourceVideo; analysis: AnalysisVersion | null },
      InvalidContent | NotFound | DatabaseError
    >;
    listWithCurrentAnalysis(
      access: AccessContext,
      limit: number,
      before?: SourceVideoId,
    ): Effect.Effect<Array<{ source: SourceVideo; analysis: AnalysisVersionSummary | null }>, NotFound | DatabaseError>;
    listCurrentAnalyses(
      access: AccessContext,
      limit: number,
    ): Effect.Effect<Array<{ title: string; version: AnalysisVersionSummary }>, DatabaseError>;
    appendAnalysisVersion(
      access: AccessContext,
      sourceVideoId: SourceVideoId,
      expectedCurrentVersionId: AnalysisVersionId | null,
      input: AnalysisVersionInput,
    ): Effect.Effect<AnalysisVersion, NotFound | VersionConflict | InvalidContent | DatabaseError>;
    getAnalysisForSource(
      access: AccessContext,
      sourceVideoId: SourceVideoId,
    ): Effect.Effect<Analysis, NotFound | DatabaseError>;
    getAnalysisVersion(
      access: AccessContext,
      id: AnalysisVersionId,
    ): Effect.Effect<AnalysisVersion, InvalidContent | NotFound | DatabaseError>;
  }
>()("app/domain/References") {}
