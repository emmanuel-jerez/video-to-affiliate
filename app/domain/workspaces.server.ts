import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { z } from "zod";
import { getConnection, type Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { Workspaces } from "./workspaces";
import { input, query, required, stored } from "./persistence.server";
import { accessContextSchema } from "./records";

export function makeWorkspaces(db: Connection, workspaceSlug = "default"): Workspaces["Service"] {
  return Workspaces.of({
    resolveMembership: Effect.fn("Workspaces.resolveMembership")(function* (clerkUserId) {
      yield* input(z.string().min(1), clerkUserId);
      const lookup = () =>
        query(() =>
          db
            .select({
              workspaceId: tables.workspaceMemberships.workspaceId,
              clerkUserId: tables.workspaceMemberships.clerkUserId,
              role: tables.workspaceMemberships.role,
            })
            .from(tables.workspaceMemberships)
            .innerJoin(tables.workspaces, eq(tables.workspaces.id, tables.workspaceMemberships.workspaceId))
            .where(
              and(eq(tables.workspaces.slug, workspaceSlug), eq(tables.workspaceMemberships.clerkUserId, clerkUserId)),
            )
            .limit(1),
        );
      const [existing] = yield* lookup();
      if (existing) return yield* stored(accessContextSchema, existing);
      const [row] = yield* query(() =>
        db.select().from(tables.workspaces).where(eq(tables.workspaces.slug, workspaceSlug)).limit(1),
      );
      const workspace = yield* required(row);
      yield* query(() =>
        db
          .insert(tables.workspaceMemberships)
          .values({ workspaceId: workspace.id, clerkUserId })
          .onConflictDoNothing({
            target: [tables.workspaceMemberships.workspaceId, tables.workspaceMemberships.clerkUserId],
          }),
      );
      const [membership] = yield* lookup();
      return yield* stored(accessContextSchema, yield* required(membership));
    }),
  });
}
export const workspacesLayer = Layer.effect(Workspaces, getConnection.pipe(Effect.map((db) => makeWorkspaces(db))));
