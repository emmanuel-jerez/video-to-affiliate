import { Effect } from "effect";
import { expect, it } from "vitest";
import { isTemporaryCloneName, RepoResolutionError, resolveRepoTargets } from "../scripts/repos-targets.ts";
import { agentConfigurationAction } from "../scripts/repos-agent-config.ts";

const manifest = {
  dependencies: { effect: "4.0.4", zod: "4.6.7", "drizzle-orm": "0.45.4" },
  devDependencies: { "@effect/tsgo": "0.52.0" },
};

it.each([
  [".tsgo-A1B2C3", true],
  [".react-router-abc123", true],
  [".zod-abc123", true],
  [".unknown-abc123", false],
  [".zod-abc12", false],
  [".zod-abc1234", false],
  [".zod-abc12_", false],
  ["repos/.zod-abc123", false],
  [".zod-abc123/nested", false],
  [".zod-abc123\n", false],
  [".zod-abc12\n", false],
  ["zod", false],
])("recognizes temporary clone name %s: %s", (name, expected) => {
  expect(isTemporaryCloneName(name)).toBe(expected);
});

it("resolves exact pins from both dependency sections to upstream clone targets", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* resolveRepoTargets(manifest, ["effect", "tsgo", "zod", "drizzle-orm"])).toEqual([
        { name: "effect", dir: "effect", url: "https://github.com/Effect-TS/effect.git", tag: "effect@4.0.4" },
        { name: "@effect/tsgo", dir: "tsgo", url: "https://github.com/Effect-TS/tsgo.git", tag: "@effect/tsgo@0.52.0" },
        { name: "zod", dir: "zod", url: "https://github.com/colinhacks/zod.git", tag: "v4.6.7" },
        {
          name: "drizzle-orm",
          dir: "drizzle-orm",
          url: "https://github.com/drizzle-team/drizzle-orm.git",
          tag: "0.45.4",
        },
      ]);
    }),
  ));

it.each([
  ["packages/example/CLAUDE.md", "file", "remove"],
  ["nested/.claude", "directory", "remove"],
  ["LLMS.md", "file", "keep"],
  ["docs/README.md", "file", "keep"],
  [".git/CLAUDE.md", "file", "keep"],
  ["nested/.git/.agents", "directory", "keep"],
  [".git/hooks/nested/AGENTS.md", "file", "keep"],
  ["nested/.claude", "file", "keep"],
  ["nested/CLAUDE.md", "directory", "traverse"],
  ["nested/.cursor", "symlink", "remove"],
  ["nested/CLAUDE.md", "symlink", "remove"],
  ["LLMS.md", "symlink", "keep"],
  ["docs", "symlink", "keep"],
  [".git/.cursor", "symlink", "keep"],
  ["nested/.git", "directory", "keep"],
  ["nested/.clinerules", "directory", "remove"],
  ["nested/.clinerules", "file", "remove"],
  ["nested/.mcp.json", "symlink", "remove"],
  ["nested/.opencode", "symlink", "remove"],
  ["nested/.clinerules", "symlink", "remove"],
  [".git/.mcp.json", "file", "keep"],
  [".git/.opencode", "directory", "keep"],
] as const)("classifies %s (%s) for cleanup: %s", (path, type, expected) => {
  expect(agentConfigurationAction(path, type)).toBe(expected);
});

it.each(["^4.0.0", "~4.0.0", "latest", "4.0", "01.0.0", "4.0.0-01", "4.0.0\n", undefined, 4])(
  "rejects the non-exact effect pin %j with the package name",
  (version) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const error = yield* Effect.flip(resolveRepoTargets({ dependencies: { effect: version } }, ["effect"]));
        expect(error).toBeInstanceOf(RepoResolutionError);
        expect(error.message).toContain("effect");
        expect(error.message).toContain("exact semver pin");
      }),
    ),
);

it("rejects unknown names before resolving versions and lists every valid name", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(resolveRepoTargets({}, ["effect", "nope"]));
      expect(error).toBeInstanceOf(RepoResolutionError);
      expect(error.message).toContain("Unknown repository: nope");
      expect(error.message).toContain(
        "Valid names: effect, @effect/tsgo (tsgo), workflow, react-router, zod, drizzle-orm",
      );
    }),
  ));
