import { createServer } from "vite";

if (!process.argv[2]) {
  console.error("FAIL Usage: pnpm smoke:gemini <path-to-video>");
  process.exitCode = 1;
} else {
  // Reuse the project's existing TypeScript module loader for domain imports.
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  });
  try {
    const runner = await server.ssrLoadModule("/scripts/smoke-gemini-runner.ts");
    await runner["smokeGemini"](process.argv[2]);
  } catch {
    console.error("FAIL smoke:gemini");
    process.exitCode = 1;
  } finally {
    await server.close();
  }
}
