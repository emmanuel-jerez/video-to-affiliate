import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type { NotFound, InvalidContent } from "./errors";
import type { AccessContext } from "./records";

export class Workspaces extends Context.Service<
  Workspaces,
  {
    resolveMembership(clerkUserId: string): Effect.Effect<AccessContext, NotFound | InvalidContent | DatabaseError>;
  }
>()("app/domain/Workspaces") {}
