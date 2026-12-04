const agentConfigurationNames = {
  files: [
    "AGENTS.md",
    "AGENTS.override.md",
    "CLAUDE.md",
    "CLAUDE.local.md",
    "GEMINI.md",
    ".cursorrules",
    ".windsurfrules",
    "copilot-instructions.md",
    ".mcp.json",
    ".clinerules",
  ],
  directories: [
    ".claude",
    ".agents",
    ".cursor",
    ".codex",
    ".windsurf",
    ".opencode",
    ".gemini",
    ".clinerules",
    ".roo",
    ".kiro",
  ],
} as const;

export function agentConfigurationAction(
  relativePath: string,
  type: "file" | "directory" | "symlink",
): "keep" | "remove" | "traverse" {
  const parts = relativePath.split(/[\\/]/);
  if (parts.includes(".git")) return "keep";
  const name = parts.at(-1);
  const names =
    type === "symlink"
      ? [...agentConfigurationNames.files, ...agentConfigurationNames.directories]
      : type === "directory"
        ? agentConfigurationNames.directories
        : agentConfigurationNames.files;
  if (names.some((candidate) => candidate === name)) return "remove";
  return type === "directory" ? "traverse" : "keep";
}
