import { and, eq, gt, isNull, or } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { createHash, randomBytes } from "node:crypto";
import { getConnection, type Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { ShareLinks } from "./share-links";
import { readBriefVersion } from "./briefs.server";
import { input, query, required, scope, stored } from "./persistence.server";
import { shareLinkInputSchema, shareLinkSchema, sharedBriefVersionSchema } from "./records";

export function makeShareLinks(db: Connection): ShareLinks["Service"] {
  return ShareLinks.of({
    create: Effect.fn("ShareLinks.create")(function* (access, value) {
      const workspaceId = yield* scope(access);
      const parsed = yield* input(shareLinkInputSchema, value);
      yield* readBriefVersion(db, workspaceId, parsed.briefVersionId);
      const token = randomBytes(32).toString("base64url");
      const [row] = yield* query(() =>
        db
          .insert(tables.shareLinks)
          .values({
            workspaceId,
            briefVersionId: parsed.briefVersionId,
            tokenHash: createHash("sha256").update(token).digest("hex"),
            expiresAt: parsed.expiresAt ? new Date(parsed.expiresAt) : null,
            createdBy: access.clerkUserId,
          })
          .returning(),
      );
      return { link: yield* stored(shareLinkSchema, row), token };
    }),
    revoke: Effect.fn("ShareLinks.revoke")(function* (access, id) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .update(tables.shareLinks)
          .set({ revokedAt: new Date() })
          .where(and(eq(tables.shareLinks.workspaceId, workspaceId), eq(tables.shareLinks.id, id)))
          .returning(),
      );
      return yield* stored(shareLinkSchema, yield* required(row));
    }),
    // Public token lookup is intentionally unscoped; only the page's safe payload is returned.
    getShared: Effect.fn("ShareLinks.getShared")(function* (token) {
      const [row] = yield* query(() =>
        db
          .select({
            linkId: tables.shareLinks.id,
            expiresAt: tables.shareLinks.expiresAt,
            content: tables.briefVersions.content,
            schemaVersion: tables.briefVersions.schemaVersion,
            version: tables.briefVersions.version,
            createdAt: tables.briefVersions.createdAt,
          })
          .from(tables.shareLinks)
          .innerJoin(
            tables.briefVersions,
            and(
              eq(tables.briefVersions.workspaceId, tables.shareLinks.workspaceId),
              eq(tables.briefVersions.id, tables.shareLinks.briefVersionId),
            ),
          )
          .innerJoin(
            tables.briefs,
            and(
              eq(tables.briefs.workspaceId, tables.briefVersions.workspaceId),
              eq(tables.briefs.id, tables.briefVersions.briefId),
            ),
          )
          .where(
            and(
              eq(tables.shareLinks.tokenHash, createHash("sha256").update(token).digest("hex")),
              isNull(tables.shareLinks.revokedAt),
              isNull(tables.briefs.archivedAt),
              or(isNull(tables.shareLinks.expiresAt), gt(tables.shareLinks.expiresAt, new Date())),
            ),
          )
          .limit(1),
      );
      return yield* stored(sharedBriefVersionSchema, yield* required(row));
    }),
  });
}
export const shareLinksLayer = Layer.effect(ShareLinks, getConnection.pipe(Effect.map(makeShareLinks)));
