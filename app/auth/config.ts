import { Data, Effect, Redacted } from "effect";
import { createPublicKey } from "node:crypto";
import { z } from "zod";

export class AuthConfigurationError extends Data.TaggedError("AuthConfigurationError")<{
  message: string;
}> {}

const hostSchema = z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/iu);
const publishableKeySchema = z
  .string()
  .regex(/^pk_(?:test|live)_[A-Za-z0-9+/]+={0,2}$/u)
  .refine((key) => {
    try {
      const decoded = atob(key.slice(8));
      return decoded.endsWith("$") && decoded.includes(".") && hostSchema.safeParse(decoded.slice(0, -1)).success;
    } catch {
      return false;
    }
  });
const jwtKeySchema = z.string().refine((value) => {
  if (
    !/^-----BEGIN PUBLIC KEY-----\r?\n(?:[A-Za-z0-9+/]+\r?\n)+-----END PUBLIC KEY-----(?:\r?\n)?(?![\s\S])/u.test(value)
  )
    return false;
  try {
    const key = createPublicKey(value);
    return (
      key.asymmetricKeyType === "rsa" &&
      key.asymmetricKeyDetails?.modulusLength === 2048 &&
      key.asymmetricKeyDetails.publicExponent === 65537n
    );
  } catch {
    return false;
  }
});
const keysSchema = z.object({
  CLERK_PUBLISHABLE_KEY: publishableKeySchema,
  CLERK_SECRET_KEY: z.string().regex(/^sk_(?:test|live)_[A-Za-z0-9]+$/u),
  CLERK_JWT_KEY: jwtKeySchema.optional(),
});

function nodePort(env: Readonly<Record<string, string | undefined>>): number {
  const port = Number.parseInt(env["NITRO_PORT"] ?? env["PORT"] ?? "");
  return Number.isNaN(port) ? 3000 : port;
}

export function buildAuthorizedParties(env: Readonly<Record<string, string | undefined>>): string[] {
  if (env["VERCEL"] === undefined) {
    const ports = [5173, nodePort(env)];
    return [
      ...new Set(
        ["localhost", "127.0.0.1"].flatMap((host) => ports.map((port) => new URL(`http://${host}:${port}`).origin)),
      ),
    ];
  }
  const origins = new Set<string>();
  for (const name of ["VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"]) {
    if (env[name] !== undefined) origins.add(vercelOrigin(env, name));
  }
  // Clerk treats an empty authorizedParties list as no restriction.
  if (origins.size === 0)
    throw new AuthConfigurationError({
      message: "VERCEL_URL, VERCEL_BRANCH_URL or VERCEL_PROJECT_PRODUCTION_URL is required",
    });
  return [...origins];
}

function vercelOrigin(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const host = env[name];
  if (host === undefined) throw new AuthConfigurationError({ message: `${name} is required` });
  if (!hostSchema.safeParse(host).success) throw new AuthConfigurationError({ message: `${name} is malformed` });
  return new URL(`https://${host}`).origin;
}

export function buildCanonicalOrigin(env: Readonly<Record<string, string | undefined>>): string {
  if (env["VERCEL"] === undefined) return new URL(`http://localhost:${nodePort(env)}`).origin;
  const name =
    env["VERCEL_ENV"] === "production"
      ? "VERCEL_PROJECT_PRODUCTION_URL"
      : env["VERCEL_BRANCH_URL"] !== undefined
        ? "VERCEL_BRANCH_URL"
        : "VERCEL_URL";
  return vercelOrigin(env, name);
}

const configEnvironmentNames = [
  "CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
  "CLERK_JWT_KEY",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "NITRO_PORT",
  "PORT",
] as const;

type ClerkConfig = {
  jwtKey?: string;
  publishableKey: string;
  secretKey: Redacted.Redacted<string>;
  authorizedParties: string[];
  canonicalOrigin: string;
};
let cached: { values: Array<string | undefined>; config: ClerkConfig } | undefined;

export const readClerkConfig = Effect.fn("readClerkConfig")(function* (
  env: Readonly<Record<string, string | undefined>>,
) {
  const values = configEnvironmentNames.map((name) => env[name]);
  const previous = cached;
  if (previous && values.every((value, index) => value === previous.values[index])) return previous.config;
  const parsed = keysSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path[0]))].join(", ");
    return yield* new AuthConfigurationError({ message: `${names} is missing or malformed` });
  }
  const origins = yield* Effect.try({
    try: () => ({ authorizedParties: buildAuthorizedParties(env), canonicalOrigin: buildCanonicalOrigin(env) }),
    catch: (error) =>
      error instanceof AuthConfigurationError
        ? error
        : new AuthConfigurationError({ message: "Authentication origin configuration is malformed" }),
  });
  const config = {
    publishableKey: parsed.data.CLERK_PUBLISHABLE_KEY,
    secretKey: Redacted.make(parsed.data.CLERK_SECRET_KEY),
    ...(parsed.data.CLERK_JWT_KEY === undefined ? {} : { jwtKey: parsed.data.CLERK_JWT_KEY }),
    ...origins,
  };
  cached = { values, config };
  return config;
});
