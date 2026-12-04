import { BlobNotFoundError, del, get, head, issueSignedToken } from "@vercel/blob";
import { Effect, Layer } from "effect";
import { MediaStore, MediaStoreConfigurationError, MediaStoreError } from "./media-store";
import { mediaReader } from "./media-reader";

const configuration = Effect.fn("MediaStore.configuration")(function* () {
  for (const variable of ["BLOB_STORE_ID", "BLOB_WEBHOOK_PUBLIC_KEY"] as const) {
    if (!process.env[variable]?.trim()) return yield* new MediaStoreConfigurationError({ variable });
  }
});
const call = <A>(f: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: f,
    catch: (cause) => new MediaStoreError({ cause }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: "3 seconds",
      orElse: () => Effect.fail(new MediaStoreError({ cause: new Error("Blob operation timed out") })),
    }),
  );
export const mediaStoreLayer = Layer.succeed(
  MediaStore,
  MediaStore.of({
    configuration,
    issueUploadToken: Effect.fn("MediaStore.issueUploadToken")(function* (pathname) {
      yield* configuration();
      return yield* call((abortSignal) => issueSignedToken({ pathname, operations: ["put"], abortSignal }));
    }),
    head: Effect.fn("MediaStore.head")(function* (pathname) {
      yield* configuration();
      return yield* call(async (abortSignal) => {
        const metadata = await head(pathname, { abortSignal });
        return { pathname: metadata.pathname, contentType: metadata.contentType, sizeBytes: metadata.size };
      }).pipe(
        Effect.catchTag("MediaStoreError", (error) =>
          error.cause instanceof BlobNotFoundError ? Effect.succeed(null) : Effect.fail(error),
        ),
      );
    }),
    del: Effect.fn("MediaStore.del")(function* (pathname) {
      yield* configuration();
      yield* call((abortSignal) => del(pathname, { abortSignal }));
    }),
    open: Effect.fn("MediaStore.open")(function* (pathname, offset) {
      yield* configuration();
      const result = yield* call((abortSignal) =>
        get(pathname, {
          access: "private",
          abortSignal,
          ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}),
        }),
      );
      if (result === null) return null;
      if (result.stream === null) return yield* new MediaStoreError({ cause: "Missing stream" });
      const reader = mediaReader(result.stream);
      if (offset > 0 && !result.headers.get("content-range")?.startsWith(`bytes ${offset}-`)) {
        yield* reader.close();
        return yield* new MediaStoreError({ cause: "Blob did not honor the byte range" });
      }
      return reader;
    }),
  }),
);
