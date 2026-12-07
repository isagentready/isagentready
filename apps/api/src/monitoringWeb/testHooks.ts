/**
 * The test route makes a site due and arms its alarm. The stack test uses
 * the real alarm, queue and consumer. Startup rejects the hook outside a test lane.
 */
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { requireTestLane } from "../config/testLane.ts";
import { SiteClocks } from "../monitoringRuntime/consumer.ts";

/** True only in a test lane with the monitoring hooks. */
export const monitoringTestHooks: Effect.Effect<boolean> = Effect.gen(function* () {
  const hooks = yield* Config.String("MONITORING_TEST_HOOKS").pipe(Config.withDefault(""));
  if (hooks !== "1") return false;
  yield* requireTestLane("MONITORING_TEST_HOOKS");
  return true;
}).pipe(Effect.orDie);

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const due = Effect.gen(function* () {
  const siteId = (yield* HttpRouter.params)["id"] ?? "";
  if (!uuid.test(siteId)) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }
  const now = yield* Clock.currentTimeMillis;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE monitored_sites SET next_run_at = ${now}, deferred_scheduled_for = NULL
    WHERE id = ${siteId} AND schedule IS NOT NULL`;
  yield* (yield* SiteClocks).arm(siteId, now + 1_000);
  return HttpServerResponse.text("due", { status: 202 });
}).pipe(Effect.orDie);

/** The route of the hook, with its services. */
export const monitoringTestRoutes = <R>(
  services: Layer.Layer<SiteClocks | SqlClient.SqlClient, never, R>,
  enabled: boolean,
): Layer.Layer<
  never,
  never,
  HttpRouter.HttpRouter | HttpRouter.Request.From<"Requires", Exclude<R, HttpRouter.Provided>>
> =>
  enabled
    ? HttpRouter.add(
        "POST",
        "/internal/test/monitoring/sites/:id/due",
        due.pipe(Effect.provide(services)),
      )
    : Layer.empty;
