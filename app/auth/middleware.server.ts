import { clerkMiddleware as clerkSdkMiddleware, getAuth } from "@clerk/react-router/server";
import { Effect, Redacted } from "effect";
import { createContext, redirect, redirectDocument, type MiddlewareFunction } from "react-router";
import { readClerkConfig } from "./config";
import { authRedirect, canonicalHostRedirect } from "./policy";

const configContext = createContext<Effect.Success<ReturnType<typeof readClerkConfig>>>();

// Validate at request time so builds need no keys and Clerk cannot enter keyless mode.
export const canonicalHost: MiddlewareFunction<Response> = async (args, next) => {
  const config = await Effect.runPromise(
    readClerkConfig(process.env).pipe(
      Effect.match({
        onFailure: (error) => {
          console.error(`${error._tag}: ${error.message}`);
          return new Response("Internal Server Error", { status: 500 });
        },
        onSuccess: (value) => value,
      }),
    ),
  );
  if (config instanceof Response) return config;
  args.context.set(configContext, config);
  const destination = canonicalHostRedirect(new URL(args.request.url), args.url, config);
  if (destination)
    return redirectDocument(destination, args.request.method === "GET" || args.request.method === "HEAD" ? 307 : 308);
  return next();
};

export function clerkMiddleware(): MiddlewareFunction<Response> {
  return async (args, next) => {
    const config = args.context.get(configContext);
    return clerkSdkMiddleware({
      publishableKey: config.publishableKey,
      secretKey: Redacted.value(config.secretKey),
      ...(config.jwtKey === undefined ? {} : { jwtKey: config.jwtKey }),
      authorizedParties: config.authorizedParties,
      signInUrl: "/sign-in",
      signUpUrl: "/sign-up",
      signInFallbackRedirectUrl: "/",
      signUpFallbackRedirectUrl: "/",
    })(args, next);
  };
}

export const requireSignedIn: MiddlewareFunction<Response> = async (args, next) => {
  const { userId } = await getAuth(args);
  const destination = authRedirect(args.url, userId);
  if (destination) return redirect(destination);
  return next();
};
