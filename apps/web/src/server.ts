/**
 * The Worker entry of the web app. Every request passes the pipeline of `shell/pipeline.ts`,
 * which sets the response headers in one place and then calls TanStack Start.
 */
import { createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server";
import { paraglideMiddleware } from "@isagentready/i18n/server";
import { matchingRouter } from "./router.tsx";
import { workerEnv } from "./server/env.ts";
import { internalApi, type ApiFetcher } from "./server/internal-api.ts";
import { handleStageRequest, type RouteInfo } from "./shell/pipeline.ts";

const BENCHMARK_CACHE_TTL_MS = 30_000;
let benchmarkCache: { readonly published: boolean; readonly expiresAt: number } | null = null;

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const isPublishedBenchmarkPayload = (body: unknown): boolean =>
  field(body, "state") !== "empty" && typeof field(body, "version") === "string";

const fetchPublishedBenchmark = async (internal: ApiFetcher): Promise<boolean | null> => {
  const response = await internal
    .fetch(new Request("https://api.internal/pages/en/benchmarks/state-of-agent-ready-web"))
    .catch(() => null);
  if (response === null) {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  return isPublishedBenchmarkPayload(await response.json().catch(() => null));
};

const cachedBenchmark = (now: number): boolean | null =>
  benchmarkCache !== null && now < benchmarkCache.expiresAt ? benchmarkCache.published : null;

const storeBenchmark = (published: boolean | null, now: number): boolean => {
  if (published === null) {
    return benchmarkCache === null ? false : benchmarkCache.published;
  }
  benchmarkCache = { published, expiresAt: now + BENCHMARK_CACHE_TTL_MS };
  return published;
};

const hasPublishedBenchmark = async (internal: ApiFetcher): Promise<boolean> => {
  const now = Date.now();
  const cached = cachedBenchmark(now);
  return cached !== null ? cached : storeBenchmark(await fetchPublishedBenchmark(internal), now);
};

const startHandler = createStartHandler(defaultStreamHandler);

const router = matchingRouter();

const noRoute: RouteInfo = { kind: "none", methods: new Set() };

/** The methods of the server handlers of a route. */
const handlerMethods = (options: object): ReadonlyArray<string> => {
  const handlers = field(field(options, "server"), "handlers");
  return typeof handlers === "object" && handlers !== null ? Object.keys(handlers) : [];
};

/** The methods of a route: a page answers GET and HEAD, a server route its handlers. */
const routeMethods = (options: object): ReadonlySet<string> => {
  const methods = [
    ...(field(options, "component") === undefined ? [] : ["GET"]),
    ...handlerMethods(options),
  ];
  return new Set(methods.includes("GET") ? [...methods, "HEAD"] : methods);
};

const route = (pathname: string): RouteInfo => {
  const [, , foundRoute] = router.getMatchedRoutes(pathname);
  // The layout route alone is not a page: an unknown path below `/:locale` matches only it.
  if (foundRoute === undefined || foundRoute.id === "/$locale") {
    return noRoute;
  }
  return {
    kind: foundRoute.id.startsWith("/$locale") ? "locale" : "plain",
    methods: routeMethods(foundRoute.options),
  };
};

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
        publishedBenchmark: () => hasPublishedBenchmark(internal),
      }),
    );
  },
};
