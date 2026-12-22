/**
 * The HTTP API of the Worker with its frame, in memory. A test sends a web
 * `Request` and reads the web `Response`, as a client of the Worker does.
 * The request services are the doubles of `harness.ts`.
 */
import * as Effect from "effect/Effect";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import { frame } from "../../src/http/frame/frame.ts";
import { RequestQuota } from "../../src/http/frame/rateLimit.ts";
import { workerRouterConfig, workerRoutes } from "../../src/http/routes.ts";
import {
  FaviconFetcher,
  FaviconStore,
  type FetchedIcon,
  type StoredFavicon,
} from "../../src/favicon/faviconCache.ts";
import { ApiRateLimit } from "../../src/http/handlers/scanHandlers.ts";
import { hit } from "../../src/scans/quota.ts";
import { defaultScanLimits } from "../../src/scans/quota.ts";
import { noTestRoutes, type TestRoutes } from "../../src/config/testLane.ts";
import { memoryStore, type TestServices } from "./harness.ts";

const appLayerOf = (testRoutes: TestRoutes, mcpApp = false, pageScans = false) =>
  workerRoutes(
    { limits: defaultScanLimits, startGraceMs: 60_000, mcpApp, pageScans },
    testRoutes,
  ).pipe(
    Layer.provide([HttpPlatform.layer, Etag.layer]),
    // The Worker has no file system. `HttpPlatform` asks for one only to serve files.
    Layer.provide([FileSystem.layerNoop({}), Path.layer]),
  );

/** The request buckets in memory: one counter store per bucket key. */
export const memoryRequestQuota = (
  stores: Map<string, Map<string, unknown>>,
): Layer.Layer<RequestQuota> =>
  Layer.succeed(RequestQuota, {
    hit: (key, limit) =>
      Effect.flatMap(
        Effect.clockWith((clock) => clock.currentTimeMillis),
        (now) => {
          const entries = stores.get(key) ?? new Map<string, unknown>();
          stores.set(key, entries);
          return hit(memoryStore(entries), { limit, now });
        },
      ),
  });

/** The burst limit of the scan endpoints: allows each call unless the test closes it. */
export const burstLimit = (open: Ref.Ref<boolean>): Layer.Layer<ApiRateLimit> =>
  Layer.succeed(ApiRateLimit, { allow: () => Ref.get(open) });

/** The favicon storage in memory, and a fetcher that answers from a map of URLs. */
export const faviconDoubles = (
  responses: ReadonlyMap<string, FetchedIcon> = new Map(),
  fetched: Array<string> = [],
): Layer.Layer<FaviconStore | FaviconFetcher> => {
  const objects = new Map<string, StoredFavicon>();
  const misses = new Map<string, number>();
  return Layer.mergeAll(
    Layer.succeed(FaviconStore, {
      get: (domain) => Effect.succeed(Option.fromNullishOr(objects.get(domain))),
      put: (domain, icon) =>
        Effect.flatMap(
          Effect.clockWith((clock) => clock.currentTimeMillis),
          (storedAt) => Effect.sync(() => void objects.set(domain, { body: icon.body, storedAt })),
        ),
      missUntil: (domain) => Effect.succeed(Option.fromNullishOr(misses.get(domain))),
      putMiss: (domain, until) => Effect.sync(() => void misses.set(domain, until)),
    }),
    Layer.succeed(FaviconFetcher, {
      fetch: (url) =>
        Effect.sync(() => {
          fetched.push(url);
          return Option.fromNullishOr(responses.get(url));
        }),
    }),
  );
};

/** The services of one request: the doubles of the harness and the two limits. */
type AppServices = TestServices | RequestQuota | ApiRateLimit | FaviconStore | FaviconFetcher;

/** Sends one request through the frame and the API. */
export const serve = (
  request: Request,
  testRoutes: TestRoutes = noTestRoutes,
  mcpApp = false,
  pageScans = false,
): Effect.Effect<Response, HttpServerError.HttpServerError, AppServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* HttpRouter.toHttpEffect(appLayerOf(testRoutes, mcpApp, pageScans)).pipe(
        Effect.provideService(HttpRouter.RouterConfig, workerRouterConfig),
      );
      const response = yield* frame(app).pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(request),
        ),
      );
      return HttpServerResponse.toWeb(response);
    }),
  );
