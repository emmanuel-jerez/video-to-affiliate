import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
try {
  const runner = await server.ssrLoadModule("/scripts/smoke-brief-runner.ts");
  await runner["smokeBrief"]();
} catch {
  console.error("FAIL smoke:brief");
  process.exitCode = 1;
} finally {
  await server.close();
}
