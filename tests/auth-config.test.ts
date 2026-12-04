import { Effect, Redacted } from "effect";
import { generateKeyPairSync } from "node:crypto";
import { expect, it } from "vitest";
import { buildAuthorizedParties, buildCanonicalOrigin, readClerkConfig } from "../app/auth/config";

const keys = {
  CLERK_PUBLISHABLE_KEY: `pk_test_${btoa("clerk.example.com$")}`,
  CLERK_SECRET_KEY: "sk_test_private123",
};

it("validates keys without exposing them in configuration failures", async () => {
  for (const name of ["CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY"] as const) {
    for (const value of [undefined, "", "private-value", "pk_test_invalid", "sk_live_"]) {
      const result = await Effect.runPromise(
        readClerkConfig({ ...keys, [name]: value }).pipe(
          Effect.match({ onFailure: (error) => error, onSuccess: () => null }),
        ),
      );
      expect(result).toMatchObject({ _tag: "AuthConfigurationError", message: `${name} is missing or malformed` });
      expect(JSON.stringify(result)).not.toContain("private-value");
      expect(JSON.stringify(result)).not.toContain(keys.CLERK_SECRET_KEY);
    }
  }
});

it.each(["test", "live"])("accepts valid %s keys", async (mode) => {
  const config = await Effect.runPromise(
    readClerkConfig({
      CLERK_PUBLISHABLE_KEY: `pk_${mode}_${btoa("clerk.example.com$")}`,
      CLERK_SECRET_KEY: `sk_${mode}_private123`,
    }),
  );
  expect(config.publishableKey).toBe(`pk_${mode}_${btoa("clerk.example.com$")}`);
  expect(Redacted.value(config.secretKey)).toBe(`sk_${mode}_private123`);
});

it.each([
  [{}, ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173", "http://127.0.0.1:3000"]],
  [
    { PORT: "4000" },
    ["http://localhost:5173", "http://localhost:4000", "http://127.0.0.1:5173", "http://127.0.0.1:4000"],
  ],
  [
    { NITRO_PORT: "5000", PORT: "4000" },
    ["http://localhost:5173", "http://localhost:5000", "http://127.0.0.1:5173", "http://127.0.0.1:5000"],
  ],
  [
    { NITRO_PORT: "", PORT: "4000" },
    ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173", "http://127.0.0.1:3000"],
  ],
  [
    { NITRO_PORT: "invalid", PORT: "4000" },
    ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173", "http://127.0.0.1:3000"],
  ],
  [{ PORT: "5173" }, ["http://localhost:5173", "http://127.0.0.1:5173"]],
  [{ PORT: "80" }, ["http://localhost:5173", "http://localhost", "http://127.0.0.1:5173", "http://127.0.0.1"]],
  [
    { PORT: "4000suffix" },
    ["http://localhost:5173", "http://localhost:4000", "http://127.0.0.1:5173", "http://127.0.0.1:4000"],
  ],
])("allows the dev origin and Nitro's actual local port for %j", (env, origins) => {
  expect(buildAuthorizedParties({ ...env, VERCEL_URL: "attacker.example" })).toEqual(origins);
});

it.each([
  [{ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "app.example" }, "https://app.example"],
  [
    {
      VERCEL: "1",
      VERCEL_ENV: "preview",
      VERCEL_BRANCH_URL: "app-branch.vercel.app",
      VERCEL_URL: "app-deploy.vercel.app",
    },
    "https://app-branch.vercel.app",
  ],
  [{ VERCEL: "1", VERCEL_URL: "app-deploy.vercel.app" }, "https://app-deploy.vercel.app"],
  [{ VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "app.example" }, "http://localhost:3000"],
  [{ NITRO_PORT: "4000", PORT: "5000" }, "http://localhost:4000"],
])("selects a trusted canonical origin for %j", (env, origin) => {
  expect(buildCanonicalOrigin(env)).toBe(origin);
});

it("rejects a missing production canonical host even when another Vercel host is set", () => {
  expect(() =>
    buildCanonicalOrigin({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_URL: "deploy.vercel.app" }),
  ).toThrow("VERCEL_PROJECT_PRODUCTION_URL is required");
});

it("builds unique HTTPS origins from all supplied Vercel system hosts", () => {
  expect(
    buildAuthorizedParties({
      VERCEL: "1",
      VERCEL_URL: "app-deploy.vercel.app",
      VERCEL_BRANCH_URL: "app-branch.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "app.vercel.app",
    }),
  ).toEqual(["https://app-deploy.vercel.app", "https://app-branch.vercel.app", "https://app.vercel.app"]);
  expect(
    buildAuthorizedParties({ VERCEL: "1", VERCEL_BRANCH_URL: "app.vercel.app", VERCEL_URL: "app.vercel.app" }),
  ).toEqual(["https://app.vercel.app"]);
});

it.each([undefined, "https://evil.example", "evil.example/path", "user@evil.example", "evil.example\\path"])(
  "fails closed for missing or malformed Vercel host %s",
  (host) => {
    expect(() => buildAuthorizedParties({ VERCEL: "1", VERCEL_URL: host })).toThrow();
  },
);

it("memoizes valid configuration by environment values and invalidates on changes", async () => {
  const env = {
    ...keys,
    VERCEL_URL: "deploy.vercel.app",
    VERCEL_BRANCH_URL: "branch.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "app.example",
  };
  const first = await Effect.runPromise(readClerkConfig(env));
  expect(await Effect.runPromise(readClerkConfig({ ...env, UNRELATED: "changed" }))).toBe(first);
  const next = await Effect.runPromise(readClerkConfig({ ...env, PORT: "4000" }));
  expect(next).not.toBe(first);
  expect(next.authorizedParties).toContain("http://localhost:4000");
});

const jwtKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" });

it("accepts Clerk's RSA public-key PEM and leaves jwtKey absent when unset", async () => {
  expect(await Effect.runPromise(readClerkConfig({ ...keys, CLERK_JWT_KEY: jwtKey.toString() }))).toMatchObject({
    jwtKey: jwtKey.toString(),
  });
  expect(await Effect.runPromise(readClerkConfig(keys))).not.toHaveProperty("jwtKey");
});

it.each(["\n", "\r\n"])(
  "accepts CLERK_JWT_KEY with %j line endings and an optional final line break",
  async (lineBreak) => {
    const value = jwtKey.toString().replaceAll("\n", lineBreak);
    for (const pem of [value, value.slice(0, -lineBreak.length)]) {
      const config = await Effect.runPromise(readClerkConfig({ ...keys, CLERK_JWT_KEY: pem }));
      expect(config.jwtKey).toBe(pem);
    }
  },
);

it.each([
  ["trailing spaces", `${jwtKey.toString().trimEnd()}  `],
  ["a trailing tab", `${jwtKey.toString().trimEnd()}\t`],
  ["a space inside a base64 line", jwtKey.toString().replace("MIIB", "MI IB")],
  ["a second trailing line break", `${jwtKey.toString()}\n`],
])("rejects CLERK_JWT_KEY with %s", async (_label, value) => {
  const result = await Effect.runPromise(
    readClerkConfig({ ...keys, CLERK_JWT_KEY: value }).pipe(
      Effect.match({ onFailure: (error) => error, onSuccess: () => null }),
    ),
  );
  expect(result).toMatchObject({
    _tag: "AuthConfigurationError",
    message: "CLERK_JWT_KEY is missing or malformed",
  });
});

it.each(["", "invalid-public-key", "-----BEGIN PUBLIC KEY-----\ninvalid\n-----END PUBLIC KEY-----"])(
  "rejects malformed CLERK_JWT_KEY without exposing its value: %s",
  async (value) => {
    const error = await Effect.runPromise(readClerkConfig({ ...keys, CLERK_JWT_KEY: value }).pipe(Effect.flip));
    expect(error).toMatchObject({ _tag: "AuthConfigurationError", message: "CLERK_JWT_KEY is missing or malformed" });
    expect(JSON.stringify(error)).not.toContain("invalid-public-key");
  },
);

it.each([
  ["CLERK_PUBLISHABLE_KEY", `pk_test_${btoa("another.clerk.example$")}`],
  ["CLERK_SECRET_KEY", "sk_test_changed123"],
  ["CLERK_JWT_KEY", jwtKey.toString()],
  ["VERCEL", "1"],
  ["VERCEL_ENV", "production"],
  ["VERCEL_URL", "second.vercel.app"],
  ["VERCEL_BRANCH_URL", "second-branch.vercel.app"],
  ["VERCEL_PROJECT_PRODUCTION_URL", "second.example"],
  ["NITRO_PORT", "5000"],
  ["PORT", "4000"],
])("invalidates the memoized configuration when %s changes", async (name, value) => {
  const env: Record<string, string | undefined> = {
    ...keys,
    VERCEL_URL: "deploy.vercel.app",
    VERCEL_BRANCH_URL: "branch.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "app.example",
  };
  const first = await Effect.runPromise(readClerkConfig(env));
  env[name] = value;
  const changed = await Effect.runPromise(readClerkConfig(env));
  expect(changed).not.toBe(first);
  expect(await Effect.runPromise(readClerkConfig({ ...env }))).toBe(changed);
});

it("rejects private keys and public-key encodings Clerk does not read", async () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  for (const value of [
    rsa.privateKey.export({ type: "pkcs8", format: "pem" }),
    rsa.publicKey.export({ type: "pkcs1", format: "pem" }),
    ec.publicKey.export({ type: "spki", format: "pem" }),
  ]) {
    expect(
      await Effect.runPromise(readClerkConfig({ ...keys, CLERK_JWT_KEY: value.toString() }).pipe(Effect.flip)),
    ).toMatchObject({ _tag: "AuthConfigurationError", message: "CLERK_JWT_KEY is missing or malformed" });
  }
});
