import { Effect } from "effect";
import { data, redirect } from "react-router";
import { References } from "../domain/references";
import { Jobs } from "../domain/jobs";
import { canRequestAnalysisAfter } from "../domain/analysis-request";
import { MediaStore } from "../domain/media-store";
import { sourceLink } from "./source-link.server";
import { sourceVideoIdSchema } from "../domain/ids";
import { InvalidContent } from "../domain/errors";
import { formText } from "../domain/form";
import { sourceVideoPathname, videoContentTypes, videoMaximumSizeBytes } from "../domain/upload";
import { readForm, routeId, runRoute } from "./route.server";
import { startAnalysis } from "./start-analysis.server";
import type { Route } from "../routes/+types/reference";

export function loader({ context, params }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const references = yield* References;
      const jobs = yield* Jobs;
      const media = yield* MediaStore;
      const id = yield* routeId(sourceVideoIdSchema, params.sourceVideoId);
      const [{ source, analysis }, job] = yield* Effect.all(
        [references.getWithCurrentAnalysis(access, id), jobs.latestForSource(access, id)],
        { concurrency: 2 },
      );
      const pathname = sourceVideoPathname(process.env["VERCEL_ENV"], access.workspaceId, id);
      const configured = yield* media.configuration().pipe(
        Effect.as(true),
        Effect.catchTag("MediaStoreConfigurationError", (error) =>
          Effect.sync(() => {
            console.error(error.variable);
            return false;
          }),
        ),
      );
      const uploadedBlob =
        source.status === "awaiting_upload" && analysis === null && configured
          ? yield* media.head(pathname).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  console.error(error._tag === "MediaStoreConfigurationError" ? error.variable : error._tag);
                  return null;
                }),
              ),
            )
          : null;
      return {
        source: {
          id: source.id,
          title: source.title,
          createdAt: source.createdAt,
          sourceUrl: source.sourceUrl,
          status: source.status,
        },
        analysis,
        sourceLink: sourceLink(source.sourceUrl),
        pathname,
        uploadConfigured: configured,
        canStart:
          analysis === null &&
          (uploadedBlob !== null || source.status === "uploaded") &&
          (job === null || canRequestAnalysisAfter(job)),
        job: job ? { id: job.id, status: job.status } : null,
      };
    }),
  );
}
export function action({ request, context, params }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const form = yield* readForm(request);
      if (formText(form, "intent") !== "confirm-upload")
        return yield* new InvalidContent({ message: "Unknown action" });
      const id = yield* routeId(sourceVideoIdSchema, params.sourceVideoId);
      const references = yield* References;
      const jobs = yield* Jobs;
      const [{ source, analysis }, latest] = yield* Effect.all(
        [references.getWithCurrentAnalysis(access, id), jobs.latestForSource(access, id)],
        { concurrency: 2 },
      );
      if (latest !== null && !canRequestAnalysisAfter(latest)) return redirect(`/jobs/${latest.id}`);
      if (analysis !== null) return data({ error: "This reference already has an analysis." }, { status: 409 });
      if (source.status === "awaiting_upload") {
        const media = yield* MediaStore;
        const pathname = sourceVideoPathname(process.env["VERCEL_ENV"], access.workspaceId, id);
        const blob = yield* media.head(pathname);
        if (blob === null)
          return data({ error: "The uploaded video is missing. Please upload it again." }, { status: 400 });
        if (!videoContentTypes.includes(blob.contentType) || blob.sizeBytes > videoMaximumSizeBytes) {
          yield* media.del(pathname);
          return data(
            { error: "The video must be MP4, MOV, or WebM and no larger than 500 MB. Please upload it again." },
            { status: 400 },
          );
        }
        yield* references.markUploaded(access, id, {
          pathname,
          contentType: blob.contentType,
          sizeBytes: blob.sizeBytes,
        });
      }
      const { job, created } = yield* jobs.create(access, {
        kind: "analyze_reference",
        sourceVideoId: id,
        idempotencyKey: latest === null ? `analyze:${id}:upload` : `analyze:${id}:after:${latest.id}`,
      });
      if (created) yield* startAnalysis(access, job);
      return redirect(`/jobs/${job.id}`);
    }),
  );
}
