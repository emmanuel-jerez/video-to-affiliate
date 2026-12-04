export function canonicalHostRedirect(
  requestUrl: URL,
  url: URL,
  config: {
    authorizedParties: readonly string[];
    canonicalOrigin: string;
  },
): string | null {
  if (config.authorizedParties.includes(requestUrl.origin)) return null;
  let origin = config.canonicalOrigin;
  const canonical = new URL(origin);
  if (canonical.protocol === "http:" && canonical.hostname === "localhost") {
    const port = requestUrl.port || (requestUrl.protocol === "http:" ? "80" : "443");
    const localOrigin = new URL(`http://localhost:${port}`).origin;
    if (config.authorizedParties.includes(localOrigin)) origin = localOrigin;
  }
  const keepIndex =
    requestUrl.searchParams.getAll("index").includes("") && !url.searchParams.getAll("index").includes("");
  const search = url.search + (keepIndex ? `${url.search ? "&" : "?"}index` : "");
  return origin + url.pathname + search;
}

export function safeReturnPath(candidate: string | null): string {
  if (!candidate) return "/";
  let decoded = candidate;
  for (let depth = 0; depth < 5; depth++) {
    if (
      !decoded.startsWith("/") ||
      decoded.startsWith("//") ||
      decoded.includes("\\") ||
      [...decoded].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    )
      return "/";
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) return candidate;
      decoded = next;
    } catch {
      return depth === 0 ? "/" : candidate;
    }
  }
  return "/";
}

export function isPublicAuthPath(path: string): boolean {
  return ["/sign-in", "/sign-up"].some((base) => path === base || path.startsWith(`${base}/`));
}

export function authRedirect(url: URL, userId: string | null): string | null {
  if (isPublicAuthPath(url.pathname)) {
    const search = new URLSearchParams(url.search);
    let changed = false;
    for (const name of [
      "redirect_url",
      "sign_in_force_redirect_url",
      "sign_up_force_redirect_url",
      "sign_in_fallback_redirect_url",
      "sign_up_fallback_redirect_url",
    ]) {
      const values = search.getAll(name);
      if (values.length === 0) continue;
      // Component props control the destination; query overrides must not supersede redirect_url.
      if (name !== "redirect_url") {
        search.delete(name);
        changed = true;
        continue;
      }
      const safe = safeReturnPath(values[0] ?? null);
      if (values.length > 1 || values[0] !== safe) {
        search.set(name, safe);
        changed = true;
      }
    }
    return changed ? `${url.pathname}?${search}` : null;
  }
  if (userId) return null;
  return `/sign-in?${new URLSearchParams({ redirect_url: safeReturnPath(url.pathname + url.search) })}`;
}
