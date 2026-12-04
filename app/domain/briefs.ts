import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type { NotFound, VersionConflict, InvalidContent } from "./errors";
import type { AccessContext, CurrentBrief, BriefVersion, BriefVersionInput, BriefVersionSummary } from "./records";
import type { BriefId, BriefVersionId } from "./ids";

export class Briefs extends Context.Service<
  Briefs,
  {
    create(
      access: AccessContext,
      input: BriefVersionInput,
    ): Effect.Effect<BriefVersion, NotFound | InvalidContent | DatabaseError>;
    append(
      access: AccessContext,
      id: BriefId,
      expectedCurrentVersionId: BriefVersionId,
      input: BriefVersionInput,
    ): Effect.Effect<BriefVersion, NotFound | VersionConflict | InvalidContent | DatabaseError>;
    getCurrent(
      access: AccessContext,
      id: BriefId,
    ): Effect.Effect<{ brief: CurrentBrief; version: BriefVersion }, NotFound | DatabaseError>;
    getVersion(access: AccessContext, id: BriefVersionId): Effect.Effect<BriefVersion, NotFound | DatabaseError>;
    getVersionByNumber(
      access: AccessContext,
      id: BriefId,
      version: number,
    ): Effect.Effect<BriefVersion, NotFound | DatabaseError>;
    listVersions(
      access: AccessContext,
      id: BriefId,
      limit: number,
      before?: BriefVersionId,
    ): Effect.Effect<BriefVersionSummary[], NotFound | DatabaseError>;
    listCurrent(
      access: AccessContext,
      limit: number,
      before?: BriefId,
    ): Effect.Effect<Array<{ brief: CurrentBrief; version: BriefVersion }>, NotFound | DatabaseError>;
  }
>()("app/domain/Briefs") {}
