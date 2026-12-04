import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it, vi } from "vitest";

const blob = vi.hoisted(() => ({ issueSignedToken: vi.fn(), head: vi.fn(), del: vi.fn(), get: vi.fn() }));
vi.mock("@vercel/blob", async (original) => ({ ...(await original<typeof import("@vercel/blob")>()), ...blob }));
import { BlobNotFoundError } from "@vercel/blob";
import { MediaStore } from "../app/domain/media-store";
import { mediaStoreLayer } from "../app/domain/media-store.server";

const run = <A, E>(f: (media: MediaStore["Service"]) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    return yield* f(yield* MediaStore);
  }).pipe(Effect.provide(mediaStoreLayer));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
function configured() {
  vi.stubEnv("BLOB_STORE_ID", "store");
  vi.stubEnv("BLOB_WEBHOOK_PUBLIC_KEY", "public-key");
  vi.stubEnv("VERCEL_OIDC_TOKEN", undefined);
}
it("opens a private byte range and rejects a server that ignores the range", async () => {
  configured();
  const response = (range: string | null) => ({
    statusCode: 200,
    stream: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([7, 8]));
        controller.close();
      },
    }),
    headers: new Headers(range ? { "content-range": range } : {}),
  });
  blob.get.mockResolvedValueOnce(response("bytes 10-11/12")).mockResolvedValueOnce(response(null));
  const reader = await Effect.runPromise(run((m) => m.open("path", 10)));
  expect(reader && (await Effect.runPromise(reader.read()))).toEqual(new Uint8Array([7, 8]));
  if (reader) await Effect.runPromise(reader.close());
  expect(blob.get).toHaveBeenCalledWith(
    "path",
    expect.objectContaining({ access: "private", headers: { Range: "bytes=10-" } }),
  );
  expect(await Effect.runPromise(run((m) => m.open("path", 10)).pipe(Effect.flip))).toMatchObject({
    _tag: "MediaStoreError",
  });
});
it("allows a long stream while bounding inactivity between reads", async () => {
  configured();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  blob.get.mockResolvedValue({
    statusCode: 200,
    headers: new Headers(),
    stream: new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    }),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const reader = yield* run((m) => m.open("path", 0));
      if (!reader || !controller) throw new Error("Expected a reader");
      yield* TestClock.adjust(4000);
      controller.enqueue(new Uint8Array([1]));
      expect(yield* reader.read()).toEqual(new Uint8Array([1]));
      const fiber = yield* reader.read().pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(14999);
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "MediaStoreError" });
      yield* reader.close();
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
it("bounds opening a private stream to three seconds", async () => {
  configured();
  blob.get.mockReturnValue(new Promise(() => {}));
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* run((m) => m.open("path", 0)).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(3000);
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "MediaStoreError" });
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
it("scopes upload delegation to the exact pathname and put only without requiring an OIDC env token", async () => {
  configured();
  blob.issueSignedToken.mockResolvedValue({
    delegationToken: "delegation",
    clientSigningToken: "signing",
    validUntil: 3600000,
  });
  await Effect.runPromise(run((m) => m.issueUploadToken("preview/workspaces/a/source-videos/b/original")));
  expect(blob.issueSignedToken).toHaveBeenCalledWith(
    expect.objectContaining({ pathname: "preview/workspaces/a/source-videos/b/original", operations: ["put"] }),
  );
});
it("returns only Blob-reported metadata and maps missing blobs to null", async () => {
  configured();
  blob.head.mockResolvedValue({ pathname: "path", contentType: "video/webm", size: 73 });
  expect(await Effect.runPromise(run((m) => m.head("path")))).toEqual({
    pathname: "path",
    contentType: "video/webm",
    sizeBytes: 73,
  });
  blob.head.mockRejectedValue(new BlobNotFoundError());
  expect(await Effect.runPromise(run((m) => m.head("path")))).toBeNull();
});
it.each(["BLOB_STORE_ID", "BLOB_WEBHOOK_PUBLIC_KEY"])("fails closed without %s", async (name) => {
  configured();
  vi.stubEnv(name, "");
  expect(await Effect.runPromise(run((m) => m.issueUploadToken("path")).pipe(Effect.flip))).toMatchObject({
    _tag: "MediaStoreConfigurationError",
    variable: name,
  });
  expect(blob.issueSignedToken).not.toHaveBeenCalled();
});
it("bounds a head lookup to three seconds", async () => {
  configured();
  blob.head.mockReturnValue(new Promise(() => {}));
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* run((m) => m.head("path")).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(2999);
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "MediaStoreError" });
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

it.each(["issueUploadToken", "del"] as const)("bounds %s to three seconds", async (operation) => {
  configured();
  blob.issueSignedToken.mockReturnValue(new Promise(() => {}));
  blob.del.mockReturnValue(new Promise(() => {}));
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* run((m) => m[operation]("path").pipe(Effect.asVoid)).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(2999);
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "MediaStoreError" });
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
it("wraps Blob network failures as transient media errors and delegates deletion to the SDK", async () => {
  configured();
  blob.head.mockRejectedValue(new Error("network"));
  expect(await Effect.runPromise(run((m) => m.head("path")).pipe(Effect.flip))).toMatchObject({
    _tag: "MediaStoreError",
  });
  blob.del.mockResolvedValue(undefined);
  await Effect.runPromise(run((m) => m.del("path")));
  expect(blob.del).toHaveBeenCalledWith("path", expect.objectContaining({ abortSignal: expect.any(AbortSignal) }));
});
