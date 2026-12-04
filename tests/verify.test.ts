import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import {
  cutAtScissors,
  isExpiredSnapshot,
  parsePushUpdates,
  pushDecision,
  rewriteSnapshotPaths,
  validateCommitMessage,
  isDatabasePath,
  parseVerificationArgs,
} from "../scripts/verify-helpers.ts";

it("selects database inputs without matching neighboring files or directories", () => {
  for (const path of [
    "app/db/schema.ts",
    "app/domain/product.ts",
    "drizzle/0001.sql",
    "tests/db/ping.test.ts",
    "tests/domain-fixtures.ts",
    "scripts/migrate.ts",
    "scripts/database-url.ts",
    "scripts/verify-database.ts",
    "vitest.db.config.ts",
    "drizzle.config.ts",
    "package.json",
    "pnpm-lock.yaml",
  ])
    expect(isDatabasePath(path)).toBe(true);
  for (const path of [
    "app/db-other/schema.ts",
    "app/routes/home.tsx",
    "tests/db.test.ts",
    "tests/domain-fixtures.ts.bak",
    "scripts/verify.ts",
    "scripts/verify-database.ts.bak",
    "scripts/database-url.ts.bak",
    "README.md",
    "nested/package.json",
  ])
    expect(isDatabasePath(path)).toBe(false);
});

it.each([
  [[], { mode: "working-tree", database: false }],
  [["--database"], { mode: "working-tree", database: true }],
  [["HEAD", "--database"], { mode: "tree", ref: "HEAD", database: true }],
  [["--database", "HEAD"], { mode: "tree", ref: "HEAD", database: true }],
  [["--merged-with", "origin/main"], { mode: "merged", ref: "origin/main", database: false }],
  [["--database", "--merged-with", "origin/main"], { mode: "merged", ref: "origin/main", database: true }],
  [["--merged-with", "origin/main", "--database"], { mode: "merged", ref: "origin/main", database: true }],
])("parses snapshot arguments %j", (args, expected) => {
  expect(parseVerificationArgs(args)).toEqual(expected);
});

it.each([
  ["--merged-with"],
  ["--merged-with", "--database"],
  ["HEAD", "--merged-with", "main"],
  ["--database", "--database"],
  ["--unknown"],
  ["pre-commit", "--database"],
  ["HEAD", "main"],
])("rejects invalid snapshot arguments %j", (...args) => {
  expect(() => parseVerificationArgs(args)).toThrow("Usage:");
});

it.each([
  "Add snapshot verification",
  "Wipe stale rows",
  "Add hooks\n\nExplain the change\n\nCo-Authored-By: Agent <agent@example.com>",
  'Merge branch "feature"',
  `Merge ${"a".repeat(100)}`,
  'Revert "Add hooks"',
  'Reapply "Add hooks"',
])("accepts commit message %s", (message) => {
  expect(validateCommitMessage(message)).toEqual([]);
});

it("expires only verifier-named snapshots whose mtime is more than one hour old", () => {
  const now = 10_000_000;
  expect(isExpiredSnapshot("snapshot-xxxxxx", now - 7_200_000, now)).toBe(true);
  expect(isExpiredSnapshot("snapshot-abcXYZ", now - 3_600_001, now)).toBe(true);
  expect(isExpiredSnapshot("snapshot-abcXYZ", now - 3_600_000, now)).toBe(false);
  expect(isExpiredSnapshot("snapshot-abcXYZ", now, now)).toBe(false);
  expect(isExpiredSnapshot("snapshot-abcXYZ", now + 1000, now)).toBe(false);
  for (const name of [
    "123-abcdef",
    "../snapshot-abcdef",
    "snapshot-short",
    "snapshot-abcdef/nested",
    "snapshot-abcdef\n",
    "unrelated",
  ]) {
    expect(isExpiredSnapshot(name, now - 7_200_000, now)).toBe(false);
  }
});

it("rewrites snapshot file references without changing similarly named directories", () => {
  expect(
    rewriteSnapshotPaths(
      "/cache/123-abcdef/app/a.ts:2\n'/cache/123-abcdef'\n/cache/123-abcdef-other/a.ts",
      "/cache/123-abcdef",
      "/repo",
    ),
  ).toBe("/repo/app/a.ts:2\n'/repo'\n/cache/123-abcdef-other/a.ts");
});

const tip = "a".repeat(40);
const old = "b".repeat(40);
const zero = "0".repeat(40);

it("parses multiple push updates and rejects malformed input", () => {
  expect(
    parsePushUpdates(
      `refs/heads/topic ${tip} refs/heads/topic ${old}\nrefs/heads/other ${old} refs/heads/new ${zero}\n`,
    ),
  ).toEqual([
    { localRef: "refs/heads/topic", localSha: tip, remoteRef: "refs/heads/topic", remoteSha: old },
    { localRef: "refs/heads/other", localSha: old, remoteRef: "refs/heads/new", remoteSha: zero },
  ]);
  expect(() => parsePushUpdates("refs/heads/topic invalid")).toThrow("Invalid pre-push line");
});

it.each([
  ["refs/heads/topic", tip, "refs/heads/topic", old, "main", false, "verify"],
  ["(delete)", zero, "refs/heads/main", old, "main", false, "refuse"],
  ["(delete)", zero, "refs/heads/main", old, "main", true, "skip"],
  ["(delete)", zero, "refs/heads/trunk", old, "trunk", false, "refuse"],
  ["(delete)", zero, "refs/heads/topic", old, "main", false, "skip"],
  ["refs/tags/v1", tip, "refs/tags/v1", old, "main", false, "skip"],
  ["refs/heads/topic", tip, "refs/tags/v1", old, "main", false, "skip"],
  ["refs/heads/topic", tip, "refs/heads/topic", tip, "main", false, "skip"],
  ["refs/heads/topic", tip, "refs/heads/main", old, "main", false, "refuse"],
  ["HEAD", tip, "refs/heads/main", old, "main", false, "refuse"],
  ["HEAD", tip, "refs/heads/topic", old, "main", false, "verify"],
  ["refs/tags/v1", tip, "refs/heads/topic", old, "main", false, "verify"],
  ["refs/heads/topic", tip, "refs/heads/trunk", old, "trunk", false, "refuse"],
  ["refs/heads/main", tip, "refs/heads/main", old, "main", true, "verify"],
])("decides push %s to %s", (localRef, localSha, remoteRef, remoteSha, defaultBranch, allow, expected) => {
  expect(pushDecision({ localRef, localSha, remoteRef, remoteSha }, defaultBranch, allow)).toBe(expected);
});

it.each([
  ["", "non-empty"],
  ["fixup! Add hooks", "git commit --amend"],
  ["squash! Add hooks", "git commit --amend"],
  ["amend! Add hooks", "git commit --amend"],
  ["wIp Add hooks", "WIP"],
  ["WIP: thing", "WIP"],
  ["wip thing", "WIP"],
  ["add hooks", "uppercase"],
  ["fix: thing.", "Conventional Commit"],
  ["Fix(ui)!: Change hooks", "Conventional Commit"],
  ["Add hooks.", "trailing period"],
  ["A".repeat(91), "90 characters"],
  ["Add hooks\nBody", "second line"],
])("rejects invalid commit message %s", (message, reason) => {
  const errors = validateCommitMessage(message);
  expect(errors.join("\n")).toContain(reason);
  expect(errors.every((error) => error.includes(JSON.stringify(message.split("\n")[0])))).toBe(true);
});

it("cuts scissors using the configured comment character, leaving comments for Git stripspace", () => {
  expect(
    cutAtScissors("Add hooks\n\n; comment\n; ------------------------ >8 ------------------------\nignored", ";"),
  ).toBe("Add hooks\n\n; comment\n");
  expect(cutAtScissors("Add hooks\n# ------------------------ >8 ------------------------\nignored", "#")).toBe(
    "Add hooks\n",
  );
  expect(cutAtScissors("Add hooks\n; ------------------------ >8 ------------------------", "#")).toContain(
    "; ------------------------",
  );
});

it.each(["#", ";"])("validates messages after Git cleans %s comments and scissors", (commentChar) => {
  const input = `${commentChar} editor help\n\nAdd hooks  \n\n${commentChar} status\n${commentChar} ------------------------ >8 ------------------------\ninvalid body`;
  const cleaned = execFileSync("git", ["-c", `core.commentChar=${commentChar}`, "stripspace", "--strip-comments"], {
    input: cutAtScissors(input, commentChar),
    encoding: "utf8",
  });
  expect(cleaned).toBe("Add hooks\n");
  expect(validateCommitMessage(cleaned.trimEnd())).toEqual([]);
  const empty = execFileSync("git", ["-c", `core.commentChar=${commentChar}`, "stripspace", "--strip-comments"], {
    input: `${commentChar} only a comment\n`,
    encoding: "utf8",
  });
  expect(validateCommitMessage(empty).join("\n")).toContain("non-empty");
});
