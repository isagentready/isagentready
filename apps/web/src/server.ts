/**
 * The Worker entry of the web app. Every request passes the pipeline of `shell/pipeline.ts`,
 * which sets the response headers in one place and then calls TanStack Start.
 */
import { createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server";
import { paraglideMiddleware } from "@isagentready/i18n/server";
import { waitUntil } from "cloudflare:workers";
import { matchingRouter } from "./router.tsx";
import { makeBenchmarkFlag } from "./server/benchmark-flag.ts";
import { workerEnv } from "./server/env.ts";
import { internalApi } from "./server/internal-api.ts";
import { handleStageRequest } from "./shell/pipeline.ts";
import { matchRoute } from "./shell/route-match.ts";

const benchmarkFlag = makeBenchmarkFlag();

const startHandler = createStartHandler(defaultStreamHandler);

const router = matchingRouter();

const route = (pathname: string) => matchRoute(router, pathname);

export default {
  fetch: (request: Request): Promise<Response> => {
    const env = workerEnv();
    const internal = internalApi(env);
    // The messages of the whole request use the locale of the path, also outside the router.
    return paraglideMiddleware(request, ({ request: localized }) =>
      handleStageRequest(localized, {
        env,
        start: async (startRequest, context) => startHandler(startRequest, { context }),
        api: (apiRequest) => env.API.fetch(apiRequest),
        internal,
        route,
        publishedBenchmark: () => benchmarkFlag({ internal, waitUntil, now: Date.now() }),
      }),
    );
  },
};
