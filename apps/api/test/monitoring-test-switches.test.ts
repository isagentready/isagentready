import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { testHttpBase, testHttpClientLayer } from "../src/monitoring/testHttp.ts";
import { databaseLayer } from "../../../packages/db/test/support/layers.ts";
import { SiteClocks } from "../src/monitoringRuntime/consumer.ts";
import { monitoringTestHooks, monitoringTestRoutes } from "../src/monitoringWeb/testHooks.ts";

const withEnv = <A>(env: Record<string, string>, effect: Effect.Effect<A>): Effect.Effect<A> =>
  effect.pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
  );

describe("the monitoring test switches", () => {
  it.effect("refuses an enabled monitoring hook outside a test lane", () =>
    Effect.gen(function* () {
      const enabled = { MONITORING_TEST_HOOKS: "1" };
      const lane = { ALCHEMY_TEST_STAGE: "test_lane" };
      const startup = yield* Effect.exit(withEnv(enabled, monitoringTestHooks));
      expect(Exit.isFailure(startup)).toBe(true);
      expect(yield* withEnv({}, monitoringTestHooks)).toBe(false);
      expect(yield* withEnv({ MONITORING_TEST_HOOKS: "0" }, monitoringTestHooks)).toBe(false);
      expect(yield* withEnv(lane, monitoringTestHooks)).toBe(false);
      expect(yield* withEnv({ ...lane, ...enabled }, monitoringTestHooks)).toBe(true);
    }),
  );

  it.effect("registers the due route only in a lane with the hook enabled", () =>
    Effect.gen(function* () {
      const services = Layer.merge(
        databaseLayer,
        Layer.succeed(SiteClocks, { arm: () => Effect.void }),
      );
      for (const [env, expected] of [
        [{}, 404],
        [{ ALCHEMY_TEST_STAGE: "lane", MONITORING_TEST_HOOKS: "1" }, 202],
      ] as const) {
        const enabled = yield* withEnv(env, monitoringTestHooks);
        const app = HttpRouter.toWebHandler(monitoringTestRoutes(services, enabled), {
          disableLogger: true,
        });
        const request = new Request(
          "https://api.example/internal/test/monitoring/sites/00000000-0000-4000-8000-000000000001/due",
          { method: "POST" },
        );
        const response = yield* Effect.promise(() => app.handler(request)).pipe(
          Effect.ensuring(Effect.promise(app.dispose)),
        );
        expect(response.status).toBe(expected);
      }
    }),
  );

  it.effect("refuses the fixture HTTP server outside a test lane and selects it in a lane", () =>
    Effect.gen(function* () {
      const http = { MONITORING_TEST_HTTP_BASE: "http://127.0.0.1:9" };
      const startup = yield* Effect.exit(withEnv(http, testHttpBase));
      expect(Exit.isFailure(startup)).toBe(true);
      expect(yield* withEnv({}, testHttpBase)).toEqual(Option.none());
      expect(yield* withEnv({ ...http, ALCHEMY_TEST_STAGE: "test_lane" }, testHttpBase)).toEqual(
        Option.some(http.MONITORING_TEST_HTTP_BASE),
      );
    }),
  );

  it.effect("sends provider requests to the fixture with their host, path and query", () => {
    const transport = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(request.url))),
      ),
    );
    const clientLayer = testHttpClientLayer("http://127.0.0.1:9/").pipe(Layer.provide(transport));
    return Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const mail = yield* client.post("https://api.resend.com/emails");
      expect(yield* mail.text).toBe("http://127.0.0.1:9/api.resend.com/emails");
      const dns = yield* client.get("https://dns.google/resolve?name=a&type=TXT");
      expect(yield* dns.text).toBe("http://127.0.0.1:9/dns.google/resolve?name=a&type=TXT");
    }).pipe(Effect.provide(clientLayer));
  });
});
