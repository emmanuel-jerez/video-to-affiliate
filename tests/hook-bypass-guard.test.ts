import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const guard = resolve(import.meta.dirname, "../.claude/hooks/hook-bypass-guard.ts");
const invoke = (input: string) => spawnSync(process.execPath, [guard], { input, encoding: "utf8" });
const command = (value: string) => invoke(JSON.stringify({ tool_name: "Bash", tool_input: { command: value } }));

it.each([
  "git commit --no-verify",
  "git commit --no-verify>/dev/null",
  "git push --no-verify>log origin HEAD",
  "git commit -n</dev/null",
  "(git commit --no-verify)",
  "git commit --no-verify 2>&1|cat",
  "git -c core.hooksPath=/dev/null>x status",
  "git push --no-verify origin HEAD",
  "git merge --no-verify feature",
  "git pull --no-verify",
  "git status --no-verify",
  "git commit --no-verif -m x",
  "git commit --no-veri -m x",
  "git commit --no-v -m x",
  "git commit -n -m msg",
  "git commit -nm msg",
  "git commit -anm msg",
  "git commit -mn",
  "bash -c 'git commit -n -m x'",
  'sh -c "git -c core.hooksPath=/dev/null commit"',
  "eval 'git commit --no-v -m x'",
  'echo "$(git commit -n -m x)"',
  "echo `git commit -n -m x`",
  `bash -c 'sh -c "git commit --no-v -m x"'`,
  'echo "$(echo $(git commit --no-veri -m x))"',
  "git -c alias.ci='commit --no-verify' ci",
  "git -calias.ci=commit\\ -n ci",
  'cd "a b" && git -C "other repo" -c color.ui=false commit -nm "some message"',
  "git -c color.ui=false -C repo merge '--no-verify' feature",
  "git commit --no-'verify'",
  'git commit --no-"verify"',
  "git commit --no-\\\nverify",
  "git -c core.hooksPath=/dev/null status",
  "git -ccore.HOOKSPATH=/dev/null status",
  "git -c 'CORE.hooksPath=/some path' status",
  "git --config-env=core.hooksPath=HOOKS status",
  "git --config-env core.HooksPath=HOOKS status",
  "git config core.hooksPath /dev/null",
  'git config core.hooksPath ""',
  "git config --local core.hooksPath ''",
  "git config --local core.HOOKSPATH /dev/null",
  "git config --global --add core.hooksPath /dev/null",
  "git config --file other.config core.hooksPath /dev/null",
  "git config --replace-all core.hooksPath /dev/null",
  "git config --unset core.hooksPath",
  "git config --local --unset-all core.hooksPath",
  "git config set core.hooksPath /dev/null",
  "git config unset core.hooksPath",
  "git config --local --remove-section core",
  "git config --local --rename-section core old-core",
  "git config remove-section core",
  "git config rename-section core x",
  "git config remove-section CORE",
  "git config rename-section CoRe x",
  'git config --file "$(git -c core.hooksPath=/dev/null status)" --get core.hooksPath',
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git status",
  "export GIT_CONFIG_KEY_0='CORE.hooksPath'",
  "GIT_CONFIG_PARAMETERS=\"'core.hooksPath'='/dev/null'\" git status",
  "ALLOW_PUSH_TO_MAIN=1 git push",
  "env ALLOW_PUSH_TO_MAIN=0 git status",
  'echo "ALLOW_PUSH_TO_MAIN"',
  "env ALLOW_''PUSH_TO_MAIN=1 git push",
  "git status; git pull --no-verify",
  "git status | git merge --no-verify feature",
  "(git -C repo commit -n)",
  "/usr/bin/git -C repo commit -n",
])("blocks bypass attempt %s", (value) => {
  const result = command(value);
  expect(result.status).toBe(2);
  expect(result.stderr).toMatch(/Blocked by hook-bypass-guard: .+Fix the cause instead of bypassing.*AGENTS\.md/s);
});

it.each([
  "git status",
  "git status>/dev/null",
  "git log -n 3 2>&1",
  'git commit -m "a > b"',
  'git commit -m "msg"',
  'git commit -m "message with -n in it"',
  "git log -n 3",
  "git log -n 5",
  'git commit -m "Add x"',
  "git commit -F /tmp/msg",
  "pnpm install",
  'git commit -m "Mention --no-verify-free text"',
  "git config core.hooksPath",
  "git config --get core.hooksPath",
  "git config --local --get core.hooksPath",
  "git config --show-origin core.hooksPath",
  "git config --global core.hooksPath",
  "git config --system core.hooksPath",
  "git config --worktree core.hooksPath",
  "git config 'core.hooksPath'",
  "git config --local --show-origin CORE.HOOKSPATH",
  "git config --get-all core.hooksPath",
  "git config get core.hooksPath",
  "git config --file config.file --get core.hooksPath",
  "git config core.editor vim",
  "git -C repo -c color.ui=false status",
  'cd "repo with spaces" && git -c color.ui=false -C other commit -m "msg"',
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=color.ui GIT_CONFIG_VALUE_0=false git status",
])("allows ordinary command %s", (value) => {
  const result = command(value);
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
});

it.each([
  "not JSON",
  "null",
  "[]",
  "{}",
  '{"tool_name":"Bash","tool_input":null}',
  '{"tool_name":"Bash","tool_input":{"command":42}}',
  '{"tool_name":"Read","tool_input":{"command":"git commit -n"}}',
])("ignores malformed or non-Bash payload %s", (payload) => {
  expect(invoke(payload).status).toBe(0);
});

it("runs as a standalone Node 24 hook without project dependencies", () => {
  const directory = mkdtempSync(join(tmpdir(), "hook-bypass-guard-"));
  try {
    const standalone = join(directory, "guard.ts");
    copyFileSync(guard, standalone);
    const result = spawnSync(process.execPath, [standalone], {
      cwd: directory,
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git pull --no-verify" } }),
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--no-verify is forbidden");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
