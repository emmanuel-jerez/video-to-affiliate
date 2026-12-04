import { z } from "zod";

export function isDatabasePath(path: string): boolean {
  return (
    ["app/db/", "app/domain/", "drizzle/", "tests/db/"].some((prefix) => path.startsWith(prefix)) ||
    [
      "tests/domain-fixtures.ts",
      "scripts/migrate.ts",
      "scripts/database-url.ts",
      "scripts/verify-database.ts",
      "vitest.db.config.ts",
      "drizzle.config.ts",
      "package.json",
      "pnpm-lock.yaml",
    ].includes(path)
  );
}

type VerificationArgs =
  | { readonly mode: "working-tree"; readonly database: boolean }
  | { readonly mode: "merged" | "tree"; readonly ref: string; readonly database: boolean };

export function parseVerificationArgs(args: readonly string[]): VerificationArgs {
  let database = false;
  let ref: string | undefined;
  let merged = false;
  const invalid = () => new Error("Usage: pnpm verify [--database] [<tree-ish> | --merged-with <ref>]");
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === undefined) throw invalid();
    if (arg === "--database") {
      if (database) throw invalid();
      database = true;
    } else if (arg === "--merged-with") {
      if (ref !== undefined) throw invalid();
      ref = args[++index];
      if (!ref || ref.startsWith("-")) throw invalid();
      merged = true;
    } else {
      if (
        ref !== undefined ||
        arg.startsWith("-") ||
        ["pre-commit", "pre-merge-commit", "pre-push", "commit-msg"].includes(arg)
      )
        throw invalid();
      ref = arg;
    }
  }
  return ref === undefined ? { mode: "working-tree", database } : { mode: merged ? "merged" : "tree", ref, database };
}

export function shellArgument(value: string): string {
  return /^[a-zA-Z0-9_./:@=-]+$/u.test(value) ? value : `'${value.replace(/'/gu, "'\\''")}'`;
}

export function cutAtScissors(message: string, commentChar: string): string {
  const lines = message.split("\n");
  const scissors = lines.findIndex(
    (line) => line === `${commentChar} ------------------------ >8 ------------------------`,
  );
  return scissors < 0 ? message : lines.slice(0, scissors).join("\n") + "\n";
}

// Input has already been cleaned by git stripspace --strip-comments.
export function validateCommitMessage(message: string): string[] {
  const [subject = "", secondLine] = message.split("\n");
  const errors: string[] = [];
  const reject = (reason: string) => {
    errors.push(`Invalid subject ${JSON.stringify(subject)}: ${reason}`);
  };
  if (subject.length === 0) reject("use a non-empty subject");
  if (/^(fixup!|squash!|amend!)/.test(subject)) {
    reject("autosquash subjects are unsupported; use git commit --amend or a normal commit");
  }
  if (/^WIP\b/i.test(subject)) reject("WIP subjects are not allowed");
  if (/^[a-z]+(?:\([^\n)]*\))?!?:/i.test(subject)) reject("Conventional Commit prefixes are not allowed");
  if (subject.length > 0 && !/^\p{Lu}/u.test(subject)) reject("start with an uppercase letter");
  if (subject.endsWith(".")) reject("remove the trailing period");
  if (!subject.startsWith("Merge ") && [...subject].length > 90) reject("use at most 90 characters");
  if (secondLine !== undefined && secondLine !== "") reject("the second line must be blank");
  return errors;
}
const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const pushFields = z.tuple([z.string().min(1), sha, z.string().min(1), sha]);

export interface PushUpdate {
  readonly localRef: string;
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

export function parsePushUpdates(input: string): PushUpdate[] {
  return input
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const parsed = pushFields.safeParse(line.trim().split(/\s+/));
      if (!parsed.success) throw new Error(`Invalid pre-push line: ${JSON.stringify(line)}`);
      const [localRef, localSha, remoteRef, remoteSha] = parsed.data;
      return { localRef, localSha, remoteRef, remoteSha };
    });
}

export function pushDecision(
  update: PushUpdate,
  defaultBranch: string,
  allowDefault: boolean,
): "skip" | "refuse" | "verify" {
  if (update.localSha === update.remoteSha || !update.remoteRef.startsWith("refs/heads/")) return "skip";
  if (update.remoteRef === `refs/heads/${defaultBranch}` && !allowDefault) return "refuse";
  return /^0+$/.test(update.localSha) ? "skip" : "verify";
}

export function isExpiredSnapshot(name: string, mtimeMs: number, nowMs: number): boolean {
  return /^snapshot-[a-zA-Z0-9]{6}$(?![\s\S])/.test(name) && nowMs - mtimeMs > 3_600_000;
}

export function rewriteSnapshotPaths(output: string, snapshot: string, root: string): string {
  const escaped = snapshot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return output.replace(new RegExp(`${escaped}(?=$|[/\\\\\\s:'"()\\],])`, "g"), () => root);
}
