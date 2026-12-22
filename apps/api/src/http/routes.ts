/**
 * The routes of the Worker apart from the progress socket: the HTTP API with
 * its contract, and the routes outside the contract (the badge, the
 * discovery documents). The Worker and the tests serve the same layer.
 */
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as FileSystem from "effect/FileSystem";
import type * as Etag from "effect/http/Etag";
import type * as FindMyWay from "effect/http/FindMyWay";
import type * as HttpPlatform from "effect/http/HttpPlatform";
import type * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import { badgeRoute } from "../badge/badgeRoute.ts";
import { discoveryRoutes } from "../discovery/routes.ts";
import { faviconRoute } from "../favicon/faviconRoute.ts";
import { a2aRoutes } from "../a2a/a2aRoutes.ts";
import { benchmarkPageRoutes } from "../pages/benchmarkRoute.ts";
import { comparePageRoute } from "../pages/compareRoute.ts";
import { rankingsPageRoutes } from "../pages/rankingsRoute.ts";
import { seedRoute } from "../scanPage/testSeed.ts";
import type { TestRoutes } from "../config/testLane.ts";
import { IsAgentReadyApi, PageScansApi } from "./Api.ts";
import { ApiNegotiation } from "./frame/negotiation.ts";
import { apiHandlers } from "./handlers/apiHandlers.ts";
import { pageScanHandlers } from "./handlers/pageScanHandlers.ts";
import { pageScanPageHandlers } from "./handlers/pageScanPageHandlers.ts";
import type { RouteRequirements, RouteSettings } from "./services.ts";

/**
 * Router options shared by the Worker and its HTTP tests.
 * Raises `maxParamLength` above the 100-character default so valid hostnames
 * up to 253 characters (and suffixes such as `.svg`) reach route validators.
 */
export const workerRouterConfig: Partial<FindMyWay.RouterConfig> = {
  maxParamLength: 512,
};

/** The routes of the Worker. `testRoutes` adds the routes of a test lane. */
export const workerRoutes = (
  settings: RouteSettings,
  testRoutes: TestRoutes,
): Layer.Layer<
  never,
  never,
  | RouteRequirements
  | HttpRouter.HttpRouter
  | HttpPlatform.HttpPlatform
  | Etag.Generator
  | FileSystem.FileSystem
  | Path.Path
> =>
  Layer.mergeAll(
    HttpApiBuilder.layer(IsAgentReadyApi).pipe(Layer.provide(apiHandlers(settings))),
    settings.pageScans
      ? HttpApiBuilder.layer(PageScansApi).pipe(
          Layer.provide([pageScanHandlers(settings), pageScanPageHandlers(settings)]),
        )
      : Layer.empty,
    badgeRoute,
    discoveryRoutes(settings),
    faviconRoute,
    a2aRoutes(settings),
    rankingsPageRoutes,
    comparePageRoute,
    benchmarkPageRoutes,
    testRoutes.seedScans ? seedRoute : Layer.empty,
  ).pipe(Layer.provide(ApiNegotiation.layer));
