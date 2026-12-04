import { Context, type Effect } from "effect";
import type { DatabaseError } from "../db/database";
import type { InvalidContent, NotFound } from "./errors";
import type { AccessContext, Job } from "./records";
import type { JobId } from "./ids";

export class JobRecovery extends Context.Service<
  JobRecovery,
  {
    reconcile(access: AccessContext, id: JobId): Effect.Effect<Job, InvalidContent | NotFound | DatabaseError>;
  }
>()("app/domain/JobRecovery") {}
