import { Data, Effect } from "effect";
import { Jobs } from "../app/domain/jobs";
import { References } from "../app/domain/references";
import { MediaStore } from "../app/domain/media-store";
import { InvalidContent } from "../app/domain/errors";
import type { JobRef } from "../app/domain/records";

export class VideoMissing extends Data.TaggedError("VideoMissing")<{}> {}

export const inspectReference = Effect.fn("inspectReference")(function* (ref: JobRef) {
  const jobs = yield* Jobs;
  const access = yield* jobs.requesterAccess(ref);
  const job = yield* jobs.get(access, ref.jobId);
  if (job.kind !== "analyze_reference") return yield* new InvalidContent({ message: "Expected an analysis job" });
  const references = yield* References;
  const { source, analysis } = yield* references.getWithCurrentAnalysis(access, job.sourceVideoId);
  if (source.status !== "uploaded") return yield* new InvalidContent({ message: "Video has not been uploaded" });
  const media = yield* (yield* MediaStore).head(source.blobPathname);
  if (media === null) return yield* new VideoMissing();
  // Every attempt, including a user retry, inspects again and re-reads the expected version.
  const output = {
    sizeBytes: media.sizeBytes,
    contentType: media.contentType,
    expectedCurrentVersionId: analysis?.id ?? null,
  };
  yield* jobs.recordStage(ref, "inspect", output);
  return output;
});
