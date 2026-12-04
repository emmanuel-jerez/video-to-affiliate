export function endpointId(connectionString: string): string {
  const url = URL.parse(connectionString);
  const hostname = url?.hostname.toLowerCase();
  return hostname?.endsWith(".neon.tech") ? hostname.split(".")[0]?.replace(/-pooler$/u, "") || "unknown" : "unknown";
}

// Migrations omit unparseable diagnostics; verification preserves verdicts and
// redacts invalid environment values literally instead.
export function redactDatabaseOutput(
  message: string,
  connectionStrings: readonly string[],
  invalidValues: "omit" | "literal" = "omit",
): string | undefined {
  const secrets: string[] = [];
  for (const connectionString of connectionStrings) {
    const url = URL.parse(connectionString);
    if (!url && invalidValues === "omit") return undefined;
    secrets.push(connectionString);
    if (url) secrets.push(url.href, url.host, url.hostname, url.username, url.password, url.pathname.slice(1));
  }
  const decoded: string[] = [];
  for (const value of secrets) {
    try {
      decoded.push(decodeURIComponent(value));
    } catch {
      if (invalidValues === "omit") return undefined;
    }
  }
  secrets.push(...decoded);
  const alternatives = [...new Set(secrets)]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  return alternatives.length === 0 ? message : message.replace(new RegExp(alternatives.join("|"), "giu"), "[redacted]");
}
