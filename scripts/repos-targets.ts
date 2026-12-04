import { Data, Effect } from "effect";
import { z } from "zod";

export interface RepoTarget {
  readonly name: string;
  readonly dir: string;
  readonly url: string;
  readonly tag: string;
}

export class RepoResolutionError extends Data.TaggedError("RepoResolutionError")<{
  message: string;
}> {}

const repositories = [
  { name: "effect", dir: "effect", url: "https://github.com/Effect-TS/effect.git", prefix: "effect@" },
  { name: "@effect/tsgo", dir: "tsgo", url: "https://github.com/Effect-TS/tsgo.git", prefix: "@effect/tsgo@" },
  { name: "workflow", dir: "workflow", url: "https://github.com/vercel/workflow.git", prefix: "workflow@" },
  {
    name: "react-router",
    dir: "react-router",
    url: "https://github.com/remix-run/react-router.git",
    prefix: "react-router@",
  },
  { name: "zod", dir: "zod", url: "https://github.com/colinhacks/zod.git", prefix: "v" },
  { name: "drizzle-orm", dir: "drizzle-orm", url: "https://github.com/drizzle-team/drizzle-orm.git", prefix: "" },
] as const;

export function isTemporaryCloneName(name: string): boolean {
  return repositories.some((repo) => {
    const prefix = `.${repo.dir}-`;
    const suffix = name.slice(prefix.length);
    return name.startsWith(prefix) && suffix.length === 6 && !/[^a-zA-Z0-9]/.test(suffix);
  });
}

const manifestSchema = z.object({
  dependencies: z.record(z.string(), z.unknown()).optional(),
  devDependencies: z.record(z.string(), z.unknown()).optional(),
});

const numericIdentifier = "(?:0|[1-9][0-9]*)";
const prereleaseIdentifier = `(?:${numericIdentifier}|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)`;
const exactVersion = new RegExp(
  `^${numericIdentifier}\\.${numericIdentifier}\\.${numericIdentifier}` +
    `(?:-${prereleaseIdentifier}(?:\\.${prereleaseIdentifier})*)?` +
    "(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$(?![\\s\\S])",
);

export const resolveRepoTargets = Effect.fn("resolveRepoTargets")(function* (
  manifest: unknown,
  requested: readonly string[],
) {
  const unknown = requested.filter((name) => !repositories.some((repo) => repo.name === name || repo.dir === name));
  if (unknown.length > 0) {
    const valid = repositories.map((repo) => (repo.name === repo.dir ? repo.name : `${repo.name} (${repo.dir})`));
    return yield* new RepoResolutionError({
      message: `Unknown repository: ${unknown.join(", ")}. Valid names: ${valid.join(", ")}`,
    });
  }
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success) {
    return yield* new RepoResolutionError({ message: `Invalid package.json: ${parsed.error.message}` });
  }
  const selected = repositories.filter(
    (repo) => requested.length === 0 || requested.includes(repo.name) || requested.includes(repo.dir),
  );
  const targets: RepoTarget[] = [];
  for (const repo of selected) {
    const version = parsed.data.dependencies?.[repo.name] ?? parsed.data.devDependencies?.[repo.name];
    if (typeof version !== "string" || !exactVersion.test(version)) {
      return yield* new RepoResolutionError({
        message: `${repo.name} must have an exact semver pin in package.json; received ${JSON.stringify(version) ?? "missing"}`,
      });
    }
    targets.push({ name: repo.name, dir: repo.dir, url: repo.url, tag: `${repo.prefix}${version}` });
  }
  return targets;
});
