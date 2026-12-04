import { Context, Data, type Effect } from "effect";
import type { IssuedSignedToken } from "@vercel/blob";
export class MediaStoreConfigurationError extends Data.TaggedError("MediaStoreConfigurationError")<{
  variable: "BLOB_STORE_ID" | "BLOB_WEBHOOK_PUBLIC_KEY";
}> {}
export class MediaStoreError extends Data.TaggedError("MediaStoreError")<{ cause: unknown }> {}
export type MediaMetadata = { pathname: string; contentType: string; sizeBytes: number };
export type MediaReader = {
  read(): Effect.Effect<Uint8Array | null, MediaStoreError>;
  close(): Effect.Effect<void>;
};
export class MediaStore extends Context.Service<
  MediaStore,
  {
    configuration(): Effect.Effect<void, MediaStoreConfigurationError>;
    issueUploadToken(
      pathname: string,
    ): Effect.Effect<IssuedSignedToken, MediaStoreConfigurationError | MediaStoreError>;
    head(pathname: string): Effect.Effect<MediaMetadata | null, MediaStoreConfigurationError | MediaStoreError>;
    open(
      pathname: string,
      offset: number,
    ): Effect.Effect<MediaReader | null, MediaStoreConfigurationError | MediaStoreError>;
    del(pathname: string): Effect.Effect<void, MediaStoreConfigurationError | MediaStoreError>;
  }
>()("app/domain/MediaStore") {}
