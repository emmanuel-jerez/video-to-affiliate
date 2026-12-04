import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect, it, vi } from "vitest";
import { makeMembershipResolver } from "../app/http/membership.server";
import { DatabaseError } from "../app/db/database";
import type { AccessContext } from "../app/domain/records";

const access: AccessContext = { workspaceId: crypto.randomUUID(), clerkUserId: "user_cache", role: "member" };

it("reuses a successful membership within 60 seconds", async () => {
  const lookup = vi.fn(() => Effect.succeed(access));
  await Effect.runPromise(
    Effect.gen(function* () {
      const resolve = yield* makeMembershipResolver(lookup);
      expect(yield* resolve("user_cache")).toEqual(access);
      yield* TestClock.adjust("59 seconds");
      expect(yield* resolve("user_cache")).toEqual(access);
      expect(lookup).toHaveBeenCalledOnce();
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

it("refreshes membership at the 60-second expiry", async () => {
  const lookup = vi.fn(() => Effect.succeed(access));
  await Effect.runPromise(
    Effect.gen(function* () {
      const resolve = yield* makeMembershipResolver(lookup);
      yield* resolve("user_cache");
      yield* TestClock.adjust("60 seconds");
      yield* resolve("user_cache");
      expect(lookup).toHaveBeenCalledTimes(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

it("retries a failed membership lookup on the next request", async () => {
  const lookup = vi
    .fn<(clerkUserId: string) => Effect.Effect<AccessContext, DatabaseError>>()
    .mockReturnValueOnce(Effect.fail(new DatabaseError({ message: "Unavailable" })))
    .mockReturnValue(Effect.succeed(access));
  await Effect.runPromise(
    Effect.gen(function* () {
      const resolve = yield* makeMembershipResolver(lookup);
      expect(yield* resolve("user_cache").pipe(Effect.flip)).toMatchObject({ _tag: "DatabaseError" });
      expect(yield* resolve("user_cache")).toEqual(access);
      expect(lookup).toHaveBeenCalledTimes(2);
    }),
  );
});

it("shares an in-progress membership lookup for concurrent requests", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const lookup = vi.fn(() =>
        Effect.gen(function* () {
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          return access;
        }),
      );
      const resolve = yield* makeMembershipResolver(lookup);
      const first = yield* resolve("user_cache").pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const second = yield* resolve("user_cache").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(lookup).toHaveBeenCalledOnce();
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(first)).toEqual(access);
      expect(yield* Fiber.join(second)).toEqual(access);
      expect(lookup).toHaveBeenCalledOnce();
    }),
  );
});
