import {
  createRequestHandler,
  RouterContextProvider,
  UNSAFE_decodeViaTurboStream,
  UNSAFE_SingleFetchRedirectSymbol,
  type MiddlewareFunction,
  type ServerBuild,
} from "react-router";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userId: null as string | null, membershipResolutions: 0, membershipFailure: false }));
vi.mock("@clerk/react-router/server", () => ({
  clerkMiddleware: vi.fn(() => ((_args, next) => next()) satisfies MiddlewareFunction<Response>),
  getAuth: vi.fn(async () => ({ userId: state.userId })),
  rootAuthLoader: vi.fn(async () => ({ clerkState: {} })),
}));
vi.mock("../app/domain/workspaces.server", async () => {
  const { workspacesTestLayer } = await import("./workspaces-test-layer");
  const { Effect, Layer } = await import("effect");
  const { Workspaces } = await import("../app/domain/workspaces");
  const { DatabaseError } = await import("../app/db/database");
  return {
    workspacesLayer: Layer.effect(
      Workspaces,
      Effect.gen(function* () {
        const service = yield* Workspaces;
        return Workspaces.of({
          resolveMembership: (clerkUserId) => {
            state.membershipResolutions += 1;
            return state.membershipFailure
              ? Effect.fail(
                  new DatabaseError({ message: "Private driver details", cause: new Error("postgresql://private") }),
                )
              : service.resolveMembership(clerkUserId);
          },
        });
      }).pipe(Effect.provide(workspacesTestLayer)),
    ),
  };
});
vi.mock("workflow/api", () => ({ start: vi.fn(async () => ({ runId: "wrun_test" })), getRun: vi.fn() }));

import { clerkMiddleware as clerkSdkMiddleware } from "@clerk/react-router/server";
import { start } from "workflow/api";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { accessContext } from "../app/http/access-context";
import { workspaceId } from "./workspaces-test-layer";
import { middleware, loader } from "../app/root";
import { action } from "../app/routes/ping";
import { action as uploadAction } from "../app/routes/reference-upload";
import { membershipMiddleware } from "../app/http/membership.server";

const protectedAction = vi.fn(action);
const protectedUpload = vi.fn((args: ActionFunctionArgs) =>
  uploadAction({ ...args, params: { sourceVideoId: args.params["sourceVideoId"] ?? "" } }),
);
const privateLoader = vi.fn(({ context }: LoaderFunctionArgs) => ({
  private: true,
  access: context.get(accessContext),
}));
const emptyComponent = () => null;
const build: ServerBuild = {
  entry: {
    module: {
      default: (_request, status, headers, context) =>
        Response.json(
          {
            loaderData: context.staticHandlerContext.loaderData,
            actionData: context.staticHandlerContext.actionData,
          },
          { status, headers },
        ),
    },
  },
  routes: {
    root: { id: "root", path: "/", module: { default: emptyComponent, middleware, loader } },
    home: {
      id: "home",
      parentId: "root",
      index: true,
      module: { default: emptyComponent, loader: privateLoader, action: protectedAction },
    },
    future: {
      id: "future",
      parentId: "root",
      path: "future",
      module: { default: emptyComponent, loader: privateLoader, action: protectedAction },
    },
    upload: {
      id: "upload",
      parentId: "root",
      path: "references/:sourceVideoId/upload",
      module: { default: emptyComponent, action: protectedUpload },
    },
    signIn: {
      id: "signIn",
      parentId: "root",
      path: "sign-in/*",
      module: { default: emptyComponent, loader: () => ({ public: true }) },
    },
    signUp: {
      id: "signUp",
      parentId: "root",
      path: "sign-up/*",
      module: { default: emptyComponent, loader: () => ({ public: true }) },
    },
  },
  assets: { entry: { imports: [], module: "" }, routes: {}, url: "", version: "test" },
  publicPath: "/",
  assetsBuildDirectory: "build/client",
  future: {},
  ssr: true,
  isSpaMode: false,
  prerender: [],
  routeDiscovery: { mode: "initial", manifestPath: "/__manifest" },
};
let handleRequest = createRequestHandler(build, "production");

beforeEach(() => {
  const root = build.routes["root"];
  if (!root) throw new Error("Expected root route");
  root.module.middleware = [...middleware.slice(0, -1), membershipMiddleware()];
  handleRequest = createRequestHandler(build, "production");
  state.userId = null;
  state.membershipResolutions = 0;
  state.membershipFailure = false;
  vi.stubEnv("CLERK_PUBLISHABLE_KEY", `pk_test_${btoa("clerk.example.com$")}`);
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_private123");
  vi.stubEnv("CLERK_JWT_KEY", undefined);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("NITRO_PORT", undefined);
  vi.stubEnv("PORT", undefined);
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function request(path: string, method = "GET", origin = "http://localhost:5173") {
  return handleRequest(
    new Request(origin + path, {
      method,
      ...(method === "POST" ? { body: new URLSearchParams({ name: "Workflow" }) } : {}),
    }),
    new RouterContextProvider(),
  );
}

async function decode(response: Response, method = "GET"): Promise<unknown> {
  expect(response.status).toBe(202);
  expect(response.headers.get("Location")).toBeNull();
  if (!response.body) throw new Error("Single-fetch response is missing its body");
  const result = await UNSAFE_decodeViaTurboStream(response.body, globalThis);
  await result.done;
  if (method !== "GET") return result.value;
  if (typeof result.value !== "object" || result.value === null)
    throw new Error("Single-fetch redirect envelope is malformed");
  return Reflect.get(result.value, UNSAFE_SingleFetchRedirectSymbol) as unknown;
}

it("redirects a signed-out document GET before any private loader runs", async () => {
  const response = await request("/?runId=abc");
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe("/sign-in?redirect_url=%2F%3FrunId%3Dabc");
  expect(privateLoader).not.toHaveBeenCalled();
});

it.each([
  ["/_.data?runId=abc&_routes=home", "/sign-in?redirect_url=%2F%3FrunId%3Dabc"],
  ["/future.data?view=recent&_routes=future", "/sign-in?redirect_url=%2Ffuture%3Fview%3Drecent"],
])("normalizes the real single-fetch GET %s before constructing the sign-in return URL", async (path, target) => {
  expect(await decode(await request(path))).toMatchObject({
    redirect: target,
    status: 302,
    reload: false,
  });
  expect(privateLoader).not.toHaveBeenCalled();
});

it.each(["/", "/?index"])(
  "blocks a signed-out document POST to %s before the action or workflow starts",
  async (path) => {
    const response = await request(path, "POST");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/sign-in?redirect_url=%2F");
    expect(protectedAction).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  },
);

it("blocks a signed-out single-fetch POST before the protected action or workflow starts", async () => {
  expect(await decode(await request("/_.data?index&_routes=home", "POST"), "POST")).toMatchObject({
    redirect: "/sign-in?redirect_url=%2F",
    status: 302,
    reload: false,
  });
  expect(protectedAction).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it("lets signed-in requests reach private loaders and the protected action", async () => {
  state.userId = "user_123";
  expect(await (await request("/")).json()).toMatchObject({
    loaderData: { home: { private: true, access: { workspaceId, clerkUserId: "user_123", role: "member" } } },
  });
  expect(await (await request("/?index", "POST")).json()).toMatchObject({
    actionData: { home: { runId: "wrun_test" } },
  });
  expect(start).toHaveBeenCalledOnce();
  expect(state.membershipResolutions).toBe(1);
});

it.each(["/sign-in", "/sign-in/sso-callback", "/sign-up", "/sign-up/verify-email-address"])(
  "lets signed-out requests to %s reach their public route",
  async (path) => {
    const response = await request(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ loaderData: { root: { clerkState: {} } } });
    expect(privateLoader).not.toHaveBeenCalled();
    expect(state.membershipResolutions).toBe(0);
  },
);

it.each(["CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY"])(
  "fails closed before Clerk I/O when %s is missing or malformed",
  async (name) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const value of [undefined, "private-bad-key"]) {
      vi.stubEnv(name, value);
      const response = await request("/");
      expect(response.status).toBe(500);
      expect(await response.text()).toBe("Internal Server Error");
      expect(privateLoader).not.toHaveBeenCalled();
      expect(clerkSdkMiddleware).not.toHaveBeenCalled();
      expect(log).toHaveBeenLastCalledWith(`AuthConfigurationError: ${name} is missing or malformed`);
      expect(JSON.stringify(log.mock.calls)).not.toContain("private-bad-key");
    }
  },
);

it("sanitizes public-page return targets without dropping invitation tickets", async () => {
  const response = await request("/sign-up?__clerk_ticket=invite&redirect_url=%2F%2Fevil.example");
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe("/sign-up?__clerk_ticket=invite&redirect_url=%2F");
});

it("configures Clerk with local auth URLs and both loopback hosts on the runtime ports", async () => {
  await request("/", "GET", "http://localhost:3000");
  expect(clerkSdkMiddleware).toHaveBeenCalledWith(
    expect.objectContaining({
      authorizedParties: [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
      ],
      signInUrl: "/sign-in",
      signUpUrl: "/sign-up",
    }),
  );
});

it.each(["http://127.0.0.1:3000", "http://127.0.0.1:5173"])(
  "lets signed-out %s requests reach sign-in without a host redirect",
  async (origin) => {
    const response = await request("/", "GET", origin);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/sign-in?redirect_url=%2F");
    expect(clerkSdkMiddleware).toHaveBeenCalledOnce();
  },
);

it("redirects a LAN origin to the matching trusted local port before Clerk", async () => {
  const response = await request("/future?view=recent", "GET", "http://192.168.1.2:3000");
  expect(response.status).toBe(307);
  expect(response.headers.get("Location")).toBe("http://localhost:3000/future?view=recent");
  expect(clerkSdkMiddleware).not.toHaveBeenCalled();
});

function useVercel(env = "production") {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", env);
  vi.stubEnv("VERCEL_URL", "deploy.vercel.app");
  vi.stubEnv("VERCEL_BRANCH_URL", "branch.vercel.app");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "app.example");
}

it.each(["GET", "HEAD", "POST"])(
  "redirects a production alias %s to the canonical domain before Clerk or the route runs",
  async (method) => {
    useVercel();
    const response = await request("/future?view=recent", method, "https://project-team.vercel.app");
    expect(response.status).toBe(method === "POST" ? 308 : 307);
    expect(response.headers.get("Location")).toBe("https://app.example/future?view=recent");
    expect(response.headers.has("X-Remix-Reload-Document")).toBe(true);
    expect(clerkSdkMiddleware).not.toHaveBeenCalled();
    expect(privateLoader).not.toHaveBeenCalled();
    expect(protectedAction).not.toHaveBeenCalled();
  },
);

it.each(["GET", "POST"])(
  "encodes canonical single-fetch %s as a document reload with its cleaned path and search",
  async (method) => {
    useVercel();
    const decoded = await decode(
      await request("/future.data?view=recent&_routes=future", method, "https://secondary.example"),
      method,
    );
    const redirect = {
      redirect: "https://app.example/future?view=recent",
      status: method === "POST" ? 308 : 307,
      reload: true,
    };
    expect(decoded).toMatchObject(redirect);
    expect(clerkSdkMiddleware).not.toHaveBeenCalled();
    expect(protectedAction).not.toHaveBeenCalled();
  },
);

it("normalizes the single-fetch root path when redirecting an unknown preview host", async () => {
  useVercel("preview");
  expect(
    await decode(await request("/_.data?runId=abc&_routes=home", "GET", "https://secondary.example")),
  ).toMatchObject({
    redirect: "https://branch.vercel.app/?runId=abc",
    status: 307,
    reload: true,
  });
});

it("allows an authorized Vercel host through without a canonical redirect", async () => {
  useVercel();
  const response = await request("/sign-in", "GET", "https://deploy.vercel.app");
  expect(response.status).toBe(200);
  expect(clerkSdkMiddleware).toHaveBeenCalledOnce();
});

it("lets a signed-in user reach the resource after one canonical redirect", async () => {
  useVercel();
  state.userId = "user_123";
  const first = await request("/future?view=recent", "GET", "https://project-team.vercel.app");
  expect(first.status).toBe(307);
  expect(clerkSdkMiddleware).not.toHaveBeenCalled();
  const next = await handleRequest(new Request(first.headers.get("Location") ?? ""), new RouterContextProvider());
  expect(next.status).toBe(200);
  expect(next.headers.get("Location")).toBeNull();
  expect(await next.json()).toMatchObject({ loaderData: { future: { private: true } } });
});

it("preserves the index action selector through a document POST's canonical redirect", async () => {
  useVercel();
  state.userId = "user_123";
  const first = await request("/?index", "POST", "https://project-team.vercel.app");
  expect(first.status).toBe(308);
  expect(first.headers.get("Location")).toBe("https://app.example/?index");
  expect(protectedAction).not.toHaveBeenCalled();
  const next = await handleRequest(
    new Request(first.headers.get("Location") ?? "", {
      method: "POST",
      body: new URLSearchParams({ name: "Workflow" }),
    }),
    new RouterContextProvider(),
  );
  expect(next.status).toBe(200);
  expect(await next.json()).toMatchObject({ actionData: { home: { runId: "wrun_test" } } });
  expect(start).toHaveBeenCalledOnce();
});

it("keeps index routing on a single-fetch POST's document reload without transport parameters", async () => {
  useVercel();
  expect(
    await decode(await request("/_.data?index&_routes=home", "POST", "https://project-team.vercel.app"), "POST"),
  ).toMatchObject({ redirect: "https://app.example/?index", status: 308, reload: true });
  expect(protectedAction).not.toHaveBeenCalled();
});

it("fails closed without exposing database details when membership resolution fails", async () => {
  state.userId = "user_123";
  state.membershipFailure = true;
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const response = await request("/");
  expect(response.status).toBe(500);
  expect(await response.text()).toBe("Internal Server Error");
  expect(privateLoader).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith("DatabaseError: Could not resolve workspace membership");
  expect(JSON.stringify(log.mock.calls)).not.toContain("postgresql://private");
});

it("passes the optional JWT public key explicitly to Clerk", async () => {
  const jwtKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .publicKey.export({ type: "spki", format: "pem" })
    .toString();
  vi.stubEnv("CLERK_JWT_KEY", jwtKey);
  await request("/sign-in");
  expect(clerkSdkMiddleware).toHaveBeenCalledWith(expect.objectContaining({ jwtKey }));
});

it("keeps Clerk's options unchanged when the optional JWT key is absent", async () => {
  await request("/sign-in");
  expect(vi.mocked(clerkSdkMiddleware).mock.calls[0]?.[0]).not.toHaveProperty("jwtKey");
});

it("redirects a signed-out Blob token JSON request through the existing guard", async () => {
  const path = "/references/30000000-0000-4000-8000-000000000001/upload";
  const response = await handleRequest(
    new Request(`http://localhost:5173${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "blob.generate-presigned-url", payload: { pathname: "untrusted" } }),
    }),
    new RouterContextProvider(),
  );
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe(`/sign-in?redirect_url=${encodeURIComponent(path)}`);
  expect(protectedUpload).not.toHaveBeenCalled();
});
