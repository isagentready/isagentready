import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import { apiObservability } from "./config/observability.ts";

/**
 * The API Worker: the scan API, the scan workflow, the Durable Objects of
 * the scan pipeline, the cron sweep, the internal endpoints of the free
 * tools with their runner host, and the outbound host for requests to
 * destinations that a user supplies.
 *
 * Cloudflare refuses a version whose start takes more than 1 second of CPU
 * time. The start evaluates only this module and the bridge of Alchemy. The
 * init (`ApiRuntime.ts`) loads on the first event (docs/operations/cutover.md,
 * gap 11).
 */
export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  globalThis.__ALCHEMY_RUNTIME__
    ? { main: import.meta.url, observability: apiObservability }
    : Effect.map(
        Effect.promise(() => import("./config/workerCoverage.ts")),
        ({ workerCoverageBuild }) => ({
          main: import.meta.url,
          observability: apiObservability,
          ...workerCoverageBuild(process.env),
        }),
      ),
  Effect.flatMap(
    Effect.promise(() => import("./ApiRuntime.ts")),
    (runtime) => runtime.apiRuntime,
  ),
) {}
