import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { Products } from "../app/domain/products";
import { Workspaces } from "../app/domain/workspaces";
import { Database } from "../app/db/database";

const state = vi.hoisted(() => ({ pools: 0 }));

vi.mock("pg", async (importOriginal) => {
  const original = await importOriginal<typeof import("pg")>();
  return {
    ...original,
    Pool: class {
      constructor() {
        state.pools += 1;
      }
      options = { idleTimeoutMillis: 10_000 };
      on() {
        return this;
      }
    },
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it("shares one pool across repeated Effect runs and separately bundled copies of the database module", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://test.invalid/test");
  const first = await import("../app/db/database.server");
  const domain = await import("../app/domain/layers.server");
  await Effect.runPromise(Products.pipe(Effect.provide(domain.domainLayer)));
  await Effect.runPromise(Workspaces.pipe(Effect.provide(domain.domainLayer)));
  await Effect.runPromise(Database.pipe(Effect.provide(first.databaseLayer)));
  await Effect.runPromise(Database.pipe(Effect.provide(first.databaseLayer)));
  // Nitro's SSR and Workflow bundles each evaluate their own copy of this module.
  vi.resetModules();
  const second = await import("../app/db/database.server");
  await Effect.runPromise(Database.pipe(Effect.provide(second.databaseLayer)));
  expect(state.pools).toBe(1);
});
