import { and, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { z } from "zod";
import { getConnection, type Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { DatabaseError } from "../db/database";
import { NotFound } from "./errors";
import { Briefs } from "./briefs";
import { checkBriefReferences } from "./contracts";
import { readAnalysisVersion } from "./references.server";
import { readProductVersion } from "./products.server";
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
  briefSchema,
  currentBriefSchema,
  briefVersionSchema,
  briefVersionInputSchema,
  type AccessContext,
  type BriefVersionInput,
} from "./records";
import { type BriefId, type BriefVersionId, briefIdSchema, briefVersionIdSchema } from "./ids";
import { briefVersionSummarySchema } from "./records";

const currentSchema = z.object({ brief: currentBriefSchema, version: briefVersionSchema });
export const readBriefVersion = Effect.fn("Briefs.readVersion")(function* (
  db: QueryConnection,
  workspaceId: string,
  id: BriefVersionId,
) {
  const [row] = yield* query(() =>
    db
      .select()
      .from(tables.briefVersions)
      .where(and(eq(tables.briefVersions.workspaceId, workspaceId), eq(tables.briefVersions.id, id)))
      .limit(1),
  );
  return yield* stored(briefVersionSchema, yield* required(row));
});

export const appendBriefVersion = Effect.fn("Briefs.appendVersionInTransaction")(function* (
  tx: Transaction,
  access: AccessContext,
  id: BriefId,
  expected: BriefVersionId | null,
  value: BriefVersionInput,
) {
  return yield* appendVersion(
    tx,
    tables.briefs,
    briefIdSchema,
    access,
    eq(tables.briefs.id, id),
    expected,
    (briefId, metadata) =>
      Effect.gen(function* () {
        const parsed = yield* input(briefVersionInputSchema, value);
        const analysis = yield* readAnalysisVersion(tx, metadata.workspaceId, parsed.analysisVersionId);
        const product = yield* readProductVersion(tx, metadata.workspaceId, parsed.productVersionId);
        yield* issues(checkBriefReferences(parsed.content, analysis.content, product.content));
        const [row] = yield* query(() =>
          tx
            .insert(tables.briefVersions)
            .values({ ...parsed, ...metadata, briefId })
            .returning(),
        );
        return yield* stored(briefVersionSchema, row);
      }),
  );
});

export const createBrief = Effect.fn("Briefs.createInTransaction")(function* (
  tx: Transaction,
  access: AccessContext,
  value: BriefVersionInput,
) {
  const workspaceId = yield* scope(access);
  const [row] = yield* query(() => tx.insert(tables.briefs).values({ workspaceId }).returning());
  const head = yield* stored(briefSchema, row);
  return yield* appendBriefVersion(tx, access, head.id, null, value).pipe(
    Effect.catchTag("VersionConflict", (cause) =>
      Effect.fail(new DatabaseError({ message: "Invalid newly created brief head", cause })),
    ),
  );
});

export function makeBriefs(db: Connection): Briefs["Service"] {
  const currentQuery = (workspaceId: string) =>
    db
      .select({
        brief: { ...getTableColumns(tables.briefs), currentVersionId: tables.briefVersions.id },
        version: tables.briefVersions,
      })
      .from(tables.briefs)
      .innerJoin(
        tables.briefVersions,
        and(
          eq(tables.briefVersions.workspaceId, workspaceId),
          eq(tables.briefVersions.briefId, tables.briefs.id),
          eq(tables.briefVersions.id, tables.briefs.currentVersionId),
        ),
      );
  return Briefs.of({
    create: Effect.fn("Briefs.create")(function* (access, value) {
      return yield* transaction(db, (tx) => createBrief(tx, access, value));
    }),
    append: Effect.fn("Briefs.append")(function* (access, id, expected, value) {
      return yield* transaction(db, (tx) => appendBriefVersion(tx, access, id, expected, value));
    }),
    getCurrent: Effect.fn("Briefs.getCurrent")(function* (access, id) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        currentQuery(workspaceId)
          .where(
            and(eq(tables.briefs.workspaceId, workspaceId), eq(tables.briefs.id, id), isNull(tables.briefs.archivedAt)),
          )
          .limit(1),
      );
      return yield* stored(currentSchema, yield* required(row));
    }),
    getVersion: Effect.fn("Briefs.getVersion")(function* (access, id) {
      return yield* readBriefVersion(db, yield* scope(access), id);
    }),
    getVersionByNumber: Effect.fn("Briefs.getVersionByNumber")(function* (access, id, version) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        db
          .select({ version: tables.briefVersions })
          .from(tables.briefVersions)
          .innerJoin(tables.briefs, eq(tables.briefs.id, tables.briefVersions.briefId))
          .where(
            and(
              eq(tables.briefs.workspaceId, workspaceId),
              isNull(tables.briefs.archivedAt),
              eq(tables.briefVersions.workspaceId, workspaceId),
              eq(tables.briefVersions.briefId, id),
              eq(tables.briefVersions.version, version),
            ),
          )
          .limit(1),
      );
      return yield* stored(briefVersionSchema, (yield* required(row)).version);
    }),
    listVersions: Effect.fn("Briefs.listVersions")(function* (access, id, limit, before) {
      const workspaceId = yield* scope(access);
      const [head] = yield* query(() =>
        db
          .select({ id: tables.briefs.id })
          .from(tables.briefs)
          .where(
            and(eq(tables.briefs.workspaceId, workspaceId), eq(tables.briefs.id, id), isNull(tables.briefs.archivedAt)),
          )
          .limit(1),
      );
      yield* required(head);
      if (before !== undefined) {
        const parsed = briefVersionIdSchema.safeParse(before);
        if (!parsed.success) return yield* new NotFound();
        const [cursor] = yield* query(() =>
          db
            .select({ id: tables.briefVersions.id })
            .from(tables.briefVersions)
            .where(
              and(
                eq(tables.briefVersions.workspaceId, workspaceId),
                eq(tables.briefVersions.briefId, id),
                eq(tables.briefVersions.id, parsed.data),
              ),
            )
            .limit(1),
        );
        yield* required(cursor);
      }
      const rows = yield* query(() =>
        db
          .select({
            id: tables.briefVersions.id,
            version: tables.briefVersions.version,
            origin: tables.briefVersions.origin,
            createdAt: tables.briefVersions.createdAt,
          })
          .from(tables.briefVersions)
          .where(
            and(
              eq(tables.briefVersions.workspaceId, workspaceId),
              eq(tables.briefVersions.briefId, id),
              before === undefined
                ? undefined
                : sql`(${tables.briefVersions.version}, ${tables.briefVersions.id}) <
          (select version, id from brief_versions where workspace_id = ${workspaceId} and brief_id = ${id} and id = ${before})`,
            ),
          )
          .orderBy(desc(tables.briefVersions.version), desc(tables.briefVersions.id))
          .limit(limit),
      );
      return yield* stored(z.array(briefVersionSummarySchema), rows);
    }),
    listCurrent: Effect.fn("Briefs.listCurrent")(function* (access, limit, before) {
      const workspaceId = yield* scope(access);
      if (before !== undefined) {
        const parsed = briefIdSchema.safeParse(before);
        if (!parsed.success) return yield* new NotFound();
        const [cursor] = yield* query(() =>
          db
            .select({ id: tables.briefs.id })
            .from(tables.briefs)
            .where(and(eq(tables.briefs.workspaceId, workspaceId), eq(tables.briefs.id, parsed.data)))
            .limit(1),
        );
        yield* required(cursor);
      }
      const rows = yield* query(() =>
        currentQuery(workspaceId)
          .where(
            and(
              eq(tables.briefs.workspaceId, workspaceId),
              isNull(tables.briefs.archivedAt),
              before === undefined
                ? undefined
                : sql`(${tables.briefs.updatedAt}, ${tables.briefs.id}) <
              (select updated_at, id from briefs where workspace_id = ${workspaceId} and id = ${before})`,
            ),
          )
          .orderBy(desc(tables.briefs.updatedAt), desc(tables.briefs.id))
          .limit(limit),
      );
      return yield* stored(z.array(currentSchema), rows);
    }),
  });
}
export const briefsLayer = Layer.effect(Briefs, getConnection.pipe(Effect.map(makeBriefs)));
