import { and, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { z } from "zod";
import { getConnection, type Connection } from "../db/connection.server";
import * as tables from "../db/schema";
import { DatabaseError } from "../db/database";
import { NotFound } from "./errors";
import { Products } from "./products";
import {
  appendVersion,
  input,
  query,
  required,
  scope,
  stored,
  transaction,
  type QueryConnection,
  type Transaction,
} from "./persistence.server";
import {
  productSchema,
  currentProductSchema,
  productVersionSchema,
  productVersionInputSchema,
  type AccessContext,
  type ProductVersionInput,
} from "./records";
import { type ProductId, type ProductVersionId, productIdSchema, productVersionIdSchema } from "./ids";

const currentSchema = z.object({ product: currentProductSchema, version: productVersionSchema });

export const readProductVersion = Effect.fn("Products.readVersion")(function* (
  db: QueryConnection,
  workspaceId: string,
  id: ProductVersionId,
) {
  const [row] = yield* query(() =>
    db
      .select()
      .from(tables.productVersions)
      .where(and(eq(tables.productVersions.workspaceId, workspaceId), eq(tables.productVersions.id, id)))
      .limit(1),
  );
  return yield* stored(productVersionSchema, yield* required(row));
});

export function makeProducts(db: Connection): Products["Service"] {
  const append = (
    tx: Transaction,
    access: AccessContext,
    id: ProductId,
    expected: ProductVersionId | null,
    value: ProductVersionInput,
  ) =>
    appendVersion(
      tx,
      tables.products,
      productIdSchema,
      access,
      eq(tables.products.id, id),
      expected,
      (productId, metadata) =>
        Effect.gen(function* () {
          const parsed = yield* input(productVersionInputSchema, value);
          const [row] = yield* query(() =>
            tx
              .insert(tables.productVersions)
              .values({ ...parsed, ...metadata, productId })
              .returning(),
          );
          return yield* stored(productVersionSchema, row);
        }),
    );
  const currentQuery = (workspaceId: string) =>
    db
      .select({
        product: { ...getTableColumns(tables.products), currentVersionId: tables.productVersions.id },
        version: tables.productVersions,
      })
      .from(tables.products)
      .innerJoin(
        tables.productVersions,
        and(
          eq(tables.productVersions.workspaceId, workspaceId),
          eq(tables.productVersions.productId, tables.products.id),
          eq(tables.productVersions.id, tables.products.currentVersionId),
        ),
      );
  return Products.of({
    create: Effect.fn("Products.create")(function* (access, value) {
      return yield* transaction(db, (tx) =>
        Effect.gen(function* () {
          const workspaceId = yield* scope(access);
          const [row] = yield* query(() => tx.insert(tables.products).values({ workspaceId }).returning());
          const head = yield* stored(productSchema, row);
          return yield* append(tx, access, head.id, null, value).pipe(
            Effect.catchTag(["NotFound", "VersionConflict"], (cause) =>
              Effect.fail(new DatabaseError({ message: "Invalid newly created product head", cause })),
            ),
          );
        }),
      );
    }),
    append: Effect.fn("Products.append")(function* (access, id, expected, value) {
      return yield* transaction(db, (tx) => append(tx, access, id, expected, value));
    }),
    getCurrent: Effect.fn("Products.getCurrent")(function* (access, id) {
      const workspaceId = yield* scope(access);
      const [row] = yield* query(() =>
        currentQuery(workspaceId)
          .where(
            and(
              eq(tables.products.workspaceId, workspaceId),
              eq(tables.products.id, id),
              isNull(tables.products.archivedAt),
            ),
          )
          .limit(1),
      );
      return yield* stored(currentSchema, yield* required(row));
    }),
    getVersion: Effect.fn("Products.getVersion")(function* (access, id) {
      return yield* readProductVersion(db, yield* scope(access), yield* input(productVersionIdSchema, id));
    }),
    listCurrent: Effect.fn("Products.listCurrent")(function* (access, limit, before) {
      const workspaceId = yield* scope(access);
      if (before !== undefined) {
        const parsed = productIdSchema.safeParse(before);
        if (!parsed.success) return yield* new NotFound();
        const [cursor] = yield* query(() =>
          db
            .select({ id: tables.products.id })
            .from(tables.products)
            .where(and(eq(tables.products.workspaceId, workspaceId), eq(tables.products.id, parsed.data)))
            .limit(1),
        );
        yield* required(cursor);
      }
      const rows = yield* query(() =>
        currentQuery(workspaceId)
          .where(
            and(
              eq(tables.products.workspaceId, workspaceId),
              isNull(tables.products.archivedAt),
              before === undefined
                ? undefined
                : sql`(${tables.products.createdAt}, ${tables.products.id}) <
              (select created_at, id from products where workspace_id = ${workspaceId} and id = ${before})`,
            ),
          )
          .orderBy(desc(tables.products.createdAt), desc(tables.products.id))
          .limit(limit),
      );
      return yield* stored(z.array(currentSchema), rows);
    }),
  });
}
export const productsLayer = Layer.effect(Products, getConnection.pipe(Effect.map(makeProducts)));
