import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { sanitizeSnapshotEnvironment } from "../scripts/verify-process.ts";

it("runs tests after a failed typecheck without overlapping type generation", () => {
  const directory = mkdtempSync(join(tmpdir(), "verify-typegen-"));
  const log = join(directory, "checks.log");
  const executable = (name: string, body: string) =>
    writeFileSync(join(directory, name), `#!${process.execPath}\n${body}`, { mode: 0o700 });
  try {
    executable(
      "git",
      `
        const args = process.argv.slice(2).join(" ");
        if (args === "-c color.ui=false write-tree") console.log("a".repeat(40));
        else if (args !== "-c color.ui=false diff --cached --check" &&
          args !== "archive --format=tar " + "a".repeat(40)) process.exit(2);
      `,
    );
    executable(
      "tar",
      `
        if (process.argv[2] !== "-x" || process.argv[3] !== "-C") process.exit(2);
        process.stdin.resume();
      `,
    );
    executable(
      "pnpm",
      `
        import { appendFileSync } from "node:fs";
        const args = process.argv.slice(2).join(" ");
        if (args === "store path") console.log(${JSON.stringify(directory)});
        else if (args === "typecheck" || args === "test") {
          appendFileSync(${JSON.stringify(log)}, args + ":start\\n");
          setTimeout(() => {
            appendFileSync(${JSON.stringify(log)}, args + ":end\\n");
            process.exit(args === "typecheck" ? 1 : 0);
          }, 150);
        } else if (!["install --frozen-lockfile --offline", "format:check", "lint", "db:generate"].includes(args))
          process.exit(2);
      `,
    );
    const result = spawnSync(process.execPath, ["scripts/verify.ts", "pre-commit"], {
      cwd: resolve(import.meta.dirname, ".."),
      env: { PATH: directory, XDG_CACHE_HOME: directory },
      encoding: "utf8",
      timeout: 5000,
      killSignal: "SIGKILL",
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "typecheck:start",
      "typecheck:end",
      "test:start",
      "test:end",
    ]);
    expect(result.stdout).toMatch(/FAIL typecheck \([\d.]+s\)/);
    expect(result.stdout).toContain("Reproduce in the repo: pnpm typecheck");
    expect(result.stdout).toMatch(/PASS test \([\d.]+s\)/);
    for (const name of ["diff-check", "install", "format", "lint", "migrations"])
      expect(result.stdout).toContain(`PASS ${name} (`);
    expect(result.stdout).toContain("FAIL Verified pre-commit aaaaaaaaaaaa (");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  ["Keep verification output", 0, "PASS commit-msg"],
  ["Reject /run/secrets/db.", 1, "FAIL commit-msg"],
])("preserves verdicts with an invalid database URL for %s", (message, status, verdict) => {
  const directory = mkdtempSync(join(tmpdir(), "verify-invalid-url-"));
  try {
    const file = join(directory, "message");
    writeFileSync(file, message + "\n");
    const result = spawnSync(process.execPath, ["scripts/verify.ts", "commit-msg", file], {
      cwd: resolve(import.meta.dirname, ".."),
      env: { ...process.env, DATABASE_URL: "/run/secrets/db" },
      encoding: "utf8",
    });
    expect(result.status).toBe(status);
    expect(result.stdout).toContain(verdict);
    expect(result.stdout).not.toContain("output omitted");
    expect(result.stdout).not.toContain("/run/secrets/db");
    if (status === 1) expect(result.stdout).toContain("Reject [redacted].");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  ["", "  extraction denied\n", "tar: extraction denied\n"],
  ["  archive failed\n", "  extraction denied\n", "git archive: archive failed\ntar: extraction denied\n"],
  ["", "", "Could not extract verification tree\n"],
])("reports extraction failures from both commands (%j, %j)", (archiveOutput, tarOutput, expected) => {
  const directory = mkdtempSync(join(tmpdir(), "verify-extraction-"));
  const env = sanitizeSnapshotEnvironment(process.env);
  const ready = join(directory, "archive-ready");
  const executable = (name: string, body: string) =>
    writeFileSync(join(directory, name), `#!${process.execPath}\n${body}`, { mode: 0o700 });
  try {
    executable(
      "git",
      `
        import { writeFileSync } from "node:fs";
        if (process.argv[2] === "archive") {
          setTimeout(() => process.exit(2), 1000);
          process.stderr.write(${JSON.stringify(archiveOutput)}, () => {
            writeFileSync(${JSON.stringify(ready)}, "");
            process.stdout.write(Buffer.alloc(8 * 1024 * 1024));
          });
        } else if (process.argv.includes("rev-parse")) console.log("a".repeat(40));
        else process.exit(2);
      `,
    );
    executable(
      "tar",
      `
        import { existsSync } from "node:fs";
        setTimeout(() => process.exit(2), 1000);
        const poll = setInterval(() => {
          if (!existsSync(${JSON.stringify(ready)})) return;
          clearInterval(poll);
          process.stderr.write(${JSON.stringify(tarOutput)}, () => process.exit(1));
        }, 5);
      `,
    );
    // Cache preparation only needs a store path on the cache's filesystem.
    // Extraction fails before any install or verification check can run.
    executable("pnpm", `console.log(${JSON.stringify(directory)});`);
    const result = spawnSync(process.execPath, ["scripts/verify.ts", "HEAD"], {
      cwd: resolve(import.meta.dirname, ".."),
      env: { ...env, PATH: `${directory}:${env["PATH"] ?? ""}`, XDG_CACHE_HOME: directory },
      encoding: "utf8",
      timeout: 5000,
      killSignal: "SIGKILL",
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(expected);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
