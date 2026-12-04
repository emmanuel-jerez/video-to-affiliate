import { Effect } from "effect";
import { createRequestHandler } from "react-router";

const loadBuild = () =>
  Effect.runPromise(
    Effect.promise(() => import("virtual:react-router/server-build")).pipe(
      Effect.map(({ basename, allowedActionOrigins, unstable_getCriticalCss, ...build }) => ({
        // RR exports optional fields as possibly undefined; omit absent values for exact optional types.
        ...build,
        ...(basename === undefined ? {} : { basename }),
        ...(allowedActionOrigins === undefined ? {} : { allowedActionOrigins }),
        ...(unstable_getCriticalCss === undefined ? {} : { unstable_getCriticalCss }),
      })),
    ),
  );

let handlerPromise: Promise<ReturnType<typeof createRequestHandler>> | undefined;

function productionHandler() {
  handlerPromise ??= loadBuild()
    .then((build) => createRequestHandler(build, import.meta.env.MODE))
    .catch((error: unknown) => {
      handlerPromise = undefined;
      throw error;
    });
  return handlerPromise;
}

const fetch: ReturnType<typeof createRequestHandler> = import.meta.env.DEV
  ? createRequestHandler(loadBuild, import.meta.env.MODE)
  : async (...args) => (await productionHandler())(...args);

export default { fetch };
