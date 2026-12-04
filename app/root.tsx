import { ClerkProvider } from "@clerk/react-router";
import { rootAuthLoader } from "@clerk/react-router/server";
import type { ComponentProps, ReactNode } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  type MiddlewareFunction,
} from "react-router";
import { canonicalHost, clerkMiddleware, requireSignedIn } from "./auth/middleware.server";
import { membershipMiddleware } from "./http/membership.server";
import type { Route } from "./+types/root";
import "./app.css";

const clerkAppearance = {
  variables: {
    colorPrimary: "#216457",
    colorForeground: "#202b2c",
    colorMutedForeground: "#596b65",
    colorDanger: "#9b3020",
  },
} satisfies NonNullable<ComponentProps<typeof ClerkProvider>["appearance"]>;

export const middleware: MiddlewareFunction<Response>[] = [
  canonicalHost,
  clerkMiddleware(),
  requireSignedIn,
  membershipMiddleware(),
];

export function loader(args: Route.LoaderArgs) {
  return rootAuthLoader(args);
}

export default function Root({ loaderData }: Route.ComponentProps) {
  // Clerk permits the current origin; this pattern allows no additional redirect origins.
  return (
    <ClerkProvider
      loaderData={loaderData}
      appearance={clerkAppearance}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      allowedRedirectOrigins={[/^$/u]}
    >
      <Outlet />
    </ClerkProvider>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Affiliate brief toolchain</title>
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const isResponse = isRouteErrorResponse(error);
  const notFound = isResponse && error.status === 404;
  return (
    <main role="alert">
      <h1>{notFound ? "Page not found" : "Unable to load page"}</h1>
      <p>{notFound ? "The requested page could not be found." : "An unexpected error occurred. Please try again."}</p>
      {isResponse && <p>Status: {error.status}</p>}
      <a href="/">Return home</a>
    </main>
  );
}
