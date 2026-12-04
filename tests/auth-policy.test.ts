import { expect, it } from "vitest";
import { authRedirect, canonicalHostRedirect, safeReturnPath } from "../app/auth/policy";
import { buildAuthorizedParties, buildCanonicalOrigin } from "../app/auth/config";

const vercel = {
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_URL: "deploy.vercel.app",
  VERCEL_BRANCH_URL: "branch.vercel.app",
  VERCEL_PROJECT_PRODUCTION_URL: "app.example",
};

it.each([
  [vercel, "https://project-team.vercel.app", "/projects?view=recent", "https://app.example/projects?view=recent"],
  [
    { ...vercel, VERCEL_ENV: "preview" },
    "https://secondary.example",
    "/sign-in?redirect_url=%2F",
    "https://branch.vercel.app/sign-in?redirect_url=%2F",
  ],
  [vercel, "https://deploy.vercel.app", "/projects", null],
  [{}, "https://unknown.example", "/projects", "http://localhost:3000/projects"],
  [vercel, "https://unknown.example", "//evil.example/?view=recent", "https://app.example//evil.example/?view=recent"],
])("decides canonical navigation for %s at %s", (env, origin, path, target) => {
  expect(
    canonicalHostRedirect(new URL(origin + path), new URL(`https://internal.example${path}`), {
      authorizedParties: buildAuthorizedParties(env),
      canonicalOrigin: buildCanonicalOrigin(env),
    }),
  ).toBe(target);
});

it.each([
  [{}, "http://127.0.0.1:3000", null],
  [{}, "http://127.0.0.1:5173", null],
  [{}, "http://192.168.1.2:5173", "http://localhost:5173/projects?view=recent"],
  [{}, "http://[::1]:3000", "http://localhost:3000/projects?view=recent"],
  [{}, "http://192.168.1.2:8080", "http://localhost:3000/projects?view=recent"],
  [{ PORT: "4000" }, "http://192.168.1.2:4000", "http://localhost:4000/projects?view=recent"],
  [{ PORT: "4000" }, "http://192.168.1.2:3000", "http://localhost:4000/projects?view=recent"],
  [{ PORT: "80" }, "http://192.168.1.2", "http://localhost/projects?view=recent"],
  [{}, "https://localhost:5173", "http://localhost:5173/projects?view=recent"],
])("canonicalizes the local origin %s at %s using only configured ports", (env, origin, target) => {
  const config = { authorizedParties: buildAuthorizedParties(env), canonicalOrigin: buildCanonicalOrigin(env) };
  const url = new URL(origin + "/projects?view=recent");
  expect(canonicalHostRedirect(url, url, config)).toBe(target);
  if (target !== null) {
    expect(canonicalHostRedirect(new URL(target), new URL(target), config)).toBeNull();
  }
});

it.each([
  ["/?index", "/", "https://app.example/?index"],
  [
    "/future?index=details&view=recent",
    "/future?view=recent&index=details",
    "https://app.example/future?view=recent&index=details",
  ],
  [
    "/?index&index=details&view=recent",
    "/?view=recent&index=details",
    "https://app.example/?view=recent&index=details&index",
  ],
])("restores only the stripped empty index selector from %s", (raw, cleaned, target) => {
  expect(
    canonicalHostRedirect(new URL("https://alias.example" + raw), new URL("https://alias.example" + cleaned), {
      authorizedParties: buildAuthorizedParties(vercel),
      canonicalOrigin: buildCanonicalOrigin(vercel),
    }),
  ).toBe(target);
});

it.each(["/sign-in", "/sign-in/", "/sign-in/sso-callback", "/sign-up", "/sign-up/verify-email-address"])(
  "allows signed-out users to access %s",
  (path) => {
    expect(authRedirect(new URL(path, "https://app.example"), null)).toBeNull();
  },
);

it.each(["/", "/future-route", "/sign-in-other", "/sign-upgrade"])("protects %s by default", (path) => {
  expect(authRedirect(new URL(path, "https://app.example"), null)).toMatch(/^\/sign-in\?/u);
  expect(authRedirect(new URL(path, "https://app.example"), "user_123")).toBeNull();
});

it.each([
  null,
  "",
  "//evil.example",
  "https://evil.example",
  "https://app.example/",
  "javascript:alert(1)",
  "\\evil.example",
  "/\\evil.example",
  "/path\\elsewhere",
  "/%5cevil.example",
  "/%2fevil.example",
  "/%252fevil.example",
  "/\n/evil.example",
  "/%0a/evil.example",
  "/bad%",
])("falls back to home for unsafe return target %s", (target) => {
  expect(safeReturnPath(target)).toBe("/");
});

it.each(["/projects?view=recent&name=Jane%20Doe", "/projects?discount=10%25"])(
  "preserves relative return path %s",
  (path) => {
    expect(safeReturnPath(path)).toBe(path);
  },
);

it("sanitizes Clerk redirect query parameters without dropping invitation tickets", () => {
  const url = new URL(
    "https://app.example/sign-up/verify?__clerk_ticket=invite&redirect_url=https%3A%2F%2Fevil.example&sign_in_force_redirect_url=%2F%2Fevil.example",
  );
  expect(authRedirect(url, null)).toBe("/sign-up/verify?__clerk_ticket=invite&redirect_url=%2F");
  expect(
    authRedirect(new URL("https://app.example/sign-in?redirect_url=%2Fprojects%3Fview%3Drecent"), null),
  ).toBeNull();
  expect(
    authRedirect(
      new URL("https://app.example/sign-in?sign_in_force_redirect_url=%2Fother&redirect_url=%2Fprojects"),
      null,
    ),
  ).toBe("/sign-in?redirect_url=%2Fprojects");
});
