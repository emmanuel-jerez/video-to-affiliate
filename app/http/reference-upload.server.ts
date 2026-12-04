import { handleUploadPresigned } from "@vercel/blob/client";
import { Clock, Effect, Predicate } from "effect";
import { z } from "zod";
import { MediaStore } from "../domain/media-store";
import { References } from "../domain/references";
import { InvalidContent } from "../domain/errors";
import { sourceVideoIdSchema } from "../domain/ids";
import { sourceVideoPathname, videoContentTypes, videoMaximumSizeBytes, videoUploadLifetimeMs } from "../domain/upload";
import { routeId, runRoute } from "./route.server";
import type { Route } from "../routes/+types/reference-upload";

const uploadBodySchema = z.object({
  type: z.literal("blob.generate-presigned-url"),
  payload: z.object({
    pathname: z.string(),
    clientPayload: z.string().nullable().default(null),
    multipart: z.boolean().default(false),
  }),
});
export async function action({ context, params, request }: Route.ActionArgs) {
  const authorized = await runRoute(context, (access) =>
    Effect.gen(function* () {
      const value = yield* Effect.tryPromise({
        try: () => request.json(),
        catch: () => new InvalidContent({ message: "Invalid JSON" }),
      });
      const parsed = uploadBodySchema.safeParse(value);
      if (!parsed.success) return yield* new InvalidContent({ message: "Invalid upload request" });
      const id = yield* routeId(sourceVideoIdSchema, params.sourceVideoId);
      const { source, analysis } = yield* (yield* References).getWithCurrentAnalysis(access, id);
      return {
        body: parsed.data,
        source,
        analysis,
        pathname: sourceVideoPathname(process.env["VERCEL_ENV"], access.workspaceId, id),
      };
    }),
  );
  if (authorized.analysis !== null) throw new Response("This reference already has an analysis.", { status: 409 });
  if (authorized.source.status !== "awaiting_upload")
    throw new Response("This reference already has an upload.", { status: 409 });
  await runRoute(context, () =>
    Effect.gen(function* () {
      yield* (yield* MediaStore).configuration();
    }),
  );
  try {
    const response = await handleUploadPresigned({
      body: authorized.body,
      request,
      getSignedToken: async (requestedPathname) => {
        if (requestedPathname !== authorized.pathname)
          throw new Response("The upload pathname does not match this reference.", { status: 400 });
        return runRoute(context, () =>
          Effect.gen(function* () {
            const token = yield* (yield* MediaStore).issueUploadToken(authorized.pathname);
            return {
              token,
              urlOptions: {
                allowedContentTypes: videoContentTypes,
                maximumSizeInBytes: videoMaximumSizeBytes,
                validUntil: (yield* Clock.currentTimeMillis) + videoUploadLifetimeMs,
                addRandomSuffix: false,
                allowOverwrite: false,
              },
            };
          }),
        );
      },
    });
    return Response.json(response);
  } catch (error) {
    if (error instanceof Response) throw error;
    console.error(
      Predicate.hasProperty(error, "_tag") && typeof error._tag === "string"
        ? error._tag
        : error instanceof Error
          ? error.constructor.name
          : typeof error,
    );
    throw new Response("Video upload is temporarily unavailable. Please try again.", { status: 503 });
  }
}
