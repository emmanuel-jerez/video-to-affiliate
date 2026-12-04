import { Data } from "effect";

export class NotFound extends Data.TaggedError("NotFound")<{}> {
  override readonly message = "Record not found";
}
export class VersionConflict extends Data.TaggedError("VersionConflict")<{}> {
  override readonly message = "The current version changed";
}
export class IdempotencyConflict extends Data.TaggedError("IdempotencyConflict")<{}> {
  override readonly message = "The idempotency key belongs to a different request";
}
export class JobNotRetryable extends Data.TaggedError("JobNotRetryable")<{}> {
  override readonly message = "This job cannot be retried";
}
export class StaleJobRun extends Data.TaggedError("StaleJobRun")<{}> {
  override readonly message = "This workflow run cannot perform the requested job action";
}
export class RequesterNotMember extends Data.TaggedError("RequesterNotMember")<{}> {
  override readonly message = "The job requester is no longer a workspace member";
}
export class InvalidContent extends Data.TaggedError("InvalidContent")<{ message: string; cause?: unknown }> {}
