import { reactRouter } from "@react-router/dev/vite";
import { Data, Effect } from "effect";
import { nitro } from "nitro/vite";
import { cp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { workflow } from "workflow/vite";
import reactRouterConfig from "./react-router.config.ts";

class ManifestMoveError extends Data.TaggedError("ManifestMoveError")<{
  message: string;
  cause?: unknown;
}> {}

let projectRoot: string | undefined;

export default defineConfig({
  server: { port: 5173, strictPort: true, watch: { ignored: ["**/repos/**"] } },
  // Keep Clerk's router hooks on Vite's development React Router instance during SSR.
  ssr: { noExternal: ["@clerk/react-router"] },
  plugins: [
    reactRouter(),
    {
      name: "server-only-client-guard",
      applyToEnvironment: (environment) => environment.name === "client",
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          for (const id of Object.keys(chunk.modules)) {
            const packageName = id
              .replaceAll("\\", "/")
              .match(/(?:^|\/)node_modules\/(zod|effect|drizzle-orm|pg)(?:\/|$)/u)?.[1];
            if (packageName)
              this.error(`Server-only package "${packageName}" found in client chunk "${chunk.fileName}"`);
          }
        }
      },
    },
    nitro({ serverDir: "./server", vercel: { functions: { runtime: "nodejs24.x" } } }),
    workflow({ dirs: ["workflows"] }),
    {
      // Workflow #2930: preserve Nitro preset paths; keep RR's manifest out of public assets.
      name: "react-router-nitro-manifest",
      applyToEnvironment: (environment) => environment.name === "client",
      configResolved(config) {
        projectRoot = config.root;
      },
      writeBundle(options) {
        return Effect.runPromise(
          Effect.gen(function* () {
            const root = projectRoot;
            const outputDir = options.dir;
            if (root === undefined || outputDir === undefined) {
              return yield* new ManifestMoveError({
                message: "Vite root and client output directory must be resolved before moving the manifest",
              });
            }
            const sourceDir = resolve(root, outputDir, ".vite");
            yield* Effect.tryPromise({
              try: () =>
                cp(sourceDir, resolve(root, reactRouterConfig.buildDirectory, "client/.vite"), { recursive: true }),
              catch: (cause) => new ManifestMoveError({ message: "Could not copy the React Router manifest", cause }),
            });
            yield* Effect.tryPromise({
              try: () => rm(sourceDir, { recursive: true }),
              catch: (cause) =>
                new ManifestMoveError({ message: "Could not remove the public client manifest", cause }),
            });
          }),
        );
      },
    },
  ],
  environments: { ssr: { build: { rollupOptions: { input: "./server/ssr.ts" } } } },
});
