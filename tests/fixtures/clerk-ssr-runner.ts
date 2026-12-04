import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createRunnableDevEnvironment, createServer, isRunnableDevEnvironment } from "vite";

let networkAttempts = 0;
globalThis.fetch = async () => {
  networkAttempts++;
  throw new Error("Network access is forbidden in this test");
};

const server = await createServer({
  configFile: resolve(import.meta.dirname, "../../vite.config.ts"),
  server: { middlewareMode: true, hmr: false, watch: null },
  logLevel: "silent",
  plugins: [
    {
      name: "clerk-ssr-test-runner",
      enforce: "post",
      // Keep Nitro's SSR resolution, but run the renderer in this process for the test.
      configEnvironment(name) {
        if (name === "ssr")
          return {
            dev: {
              createEnvironment: (envName, config) =>
                createRunnableDevEnvironment(envName, config, { hot: false, runnerOptions: { hmr: false } }),
            },
          };
        return undefined;
      },
    },
  ],
});
try {
  const ssr = server.environments["ssr"];
  if (!ssr || !isRunnableDevEnvironment(ssr)) throw new Error("Development SSR environment is missing");
  const page = await ssr.runner.import<typeof import("./clerk-ssr")>(resolve(import.meta.dirname, "clerk-ssr.tsx"));
  assert.match(page.renderSignIn(), /<p>Sign-in route rendered<\/p>/u);
  assert.equal(networkAttempts, 0);
  console.log("Clerk sign-in SSR rendered without network access");
} finally {
  await server.close();
}
