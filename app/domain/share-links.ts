import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type { NotFound, InvalidContent } from "./errors";
import type { AccessContext, ShareLink, ShareLinkInput, SharedBriefVersion } from "./records";
import type { ShareLinkId } from "./ids";

export class ShareLinks extends Context.Service<
  ShareLinks,
  {
    create(
      access: AccessContext,
      input: ShareLinkInput,
    ): Effect.Effect<{ link: ShareLink; token: string }, NotFound | InvalidContent | DatabaseError>;
    revoke(access: AccessContext, id: ShareLinkId): Effect.Effect<ShareLink, NotFound | DatabaseError>;
    getShared(token: string): Effect.Effect<SharedBriefVersion, NotFound | DatabaseError>;
  }
>()("app/domain/ShareLinks") {}
