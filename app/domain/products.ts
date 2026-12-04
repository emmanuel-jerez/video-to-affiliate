import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type { NotFound, VersionConflict, InvalidContent } from "./errors";
import type { AccessContext, CurrentProduct, ProductVersion, ProductVersionInput } from "./records";
import type { ProductId, ProductVersionId } from "./ids";

export class Products extends Context.Service<
  Products,
  {
    create(
      access: AccessContext,
      input: ProductVersionInput,
    ): Effect.Effect<ProductVersion, InvalidContent | DatabaseError>;
    append(
      access: AccessContext,
      id: ProductId,
      expectedCurrentVersionId: ProductVersionId,
      input: ProductVersionInput,
    ): Effect.Effect<ProductVersion, NotFound | VersionConflict | InvalidContent | DatabaseError>;
    getCurrent(
      access: AccessContext,
      id: ProductId,
    ): Effect.Effect<{ product: CurrentProduct; version: ProductVersion }, NotFound | DatabaseError>;
    getVersion(
      access: AccessContext,
      id: ProductVersionId,
    ): Effect.Effect<ProductVersion, InvalidContent | NotFound | DatabaseError>;
    listCurrent(
      access: AccessContext,
      limit: number,
      before?: ProductId,
    ): Effect.Effect<Array<{ product: CurrentProduct; version: ProductVersion }>, NotFound | DatabaseError>;
  }
>()("app/domain/Products") {}
