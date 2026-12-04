import { getAuth } from "@clerk/react-router/server";
import { Cache, Effect, Exit } from "effect";
import type { MiddlewareFunction } from "react-router";
import type { AccessContext } from "../domain/records";
import { accessContext } from "./access-context";
import { Workspaces } from "../domain/workspaces";
import { workspacesLayer } from "../domain/workspaces.server";

export const makeMembershipResolver = Effect.fn("makeMembershipResolver")(function* <E>(
  lookup: (clerkUserId: string) => Effect.Effect<AccessContext, E>,
) {
  const cache = yield* Cache.makeWith(lookup, {
    capacity: 1000,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "60 seconds" : "0 seconds"),
  });
  return Effect.fn("resolveMembership")(function* (clerkUserId: string) {
    return yield* Cache.get(cache, clerkUserId);
  });
});

export function membershipMiddleware(): MiddlewareFunction<Response> {
  const resolve = Effect.runSync(
    makeMembershipResolver((userId) =>
      Workspaces.use((workspaces) => workspaces.resolveMembership(userId)).pipe(Effect.provide(workspacesLayer)),
    ),
  );
  return async (args, next) => {
    const { userId } = await getAuth(args);
    if (!userId) return next();
    const access = await Effect.runPromise(
      resolve(userId).pipe(
        Effect.match({
          onFailure: (error) => {
            console.error(`${error._tag}: Could not resolve workspace membership`);
            return new Response("Internal Server Error", { status: 500 });
          },
          onSuccess: (value) => value,
        }),
      ),
    );
    if (access instanceof Response) return access;
    args.context.set(accessContext, access);
    return next();
  };
}
