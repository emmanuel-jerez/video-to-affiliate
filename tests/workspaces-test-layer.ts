import { Effect, Layer } from "effect";
import { Workspaces } from "../app/domain/workspaces";
import type { AccessContext } from "../app/domain/records";

export const workspaceId = "62bd599a-a793-434b-bd24-43dcff65a427";
export const workspacesTestLayer = Layer.sync(Workspaces, () => {
  const memberships = new Map<string, AccessContext>();
  return Workspaces.of({
    resolveMembership: (clerkUserId) =>
      Effect.sync(() => {
        const existing = memberships.get(clerkUserId);
        if (existing) return existing;
        const membership = { workspaceId, clerkUserId, role: "member" as const };
        memberships.set(clerkUserId, membership);
        return membership;
      }),
  });
});
