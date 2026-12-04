import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/db/**/*.test.ts"],
    // Each isolated domain test file owns a pool of at most five connections.
    maxWorkers: 3,
    // Independent tests share that pool; lock, timing and fencing tests stay serial.
    maxConcurrency: 5,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
