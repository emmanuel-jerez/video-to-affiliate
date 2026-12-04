import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it("renders Clerk sign-in with the app's router context through the development SSR module graph", async () => {
  // A plain Node process preserves the native package conditions used by pnpm dev.
  const result = await promisify(execFile)(
    process.execPath,
    [resolve(import.meta.dirname, "fixtures/clerk-ssr-runner.ts")],
    {
      env: { ...process.env, NODE_ENV: "development", NODE_OPTIONS: "" },
      timeout: 12_000,
    },
  );
  expect(result.stdout).toContain("Clerk sign-in SSR rendered without network access");
  expect(result.stderr).not.toContain("useNavigate()");
}, 15_000);
