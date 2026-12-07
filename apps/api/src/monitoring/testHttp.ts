/** In a test lane, send mail and DNS requests to the configured test server. */
import { requireTestLane } from "../config/testLane.ts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** Stop startup if a deploy sets the test server outside a test lane. */
export const testHttpBase: Effect.Effect<Option.Option<string>> = Effect.gen(function* () {
  const name = "MONITORING_TEST_HTTP_BASE";
  const base = Option.filter(yield* Config.option(Config.String(name)), (value) => value !== "");
  if (Option.isSome(base)) {
    yield* requireTestLane(name);
  }
  return base;
}).pipe(Effect.orDie);

/** The request to the fake server: the host and the path of the request after the base. */
const toTestServer = (base: string, url: string): string => {
  const parsed = new URL(url);
  return `${Str.replace(/\/+$/u, "")(base)}/${parsed.host}${parsed.pathname}${parsed.search}`;
};

/** The client that sends each request to the fake server. */
export const testHttpClientLayer = (
  base: string,
): Layer.Layer<HttpClient.HttpClient, never, HttpClient.HttpClient> =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.map(Effect.service(HttpClient.HttpClient), (client) =>
      HttpClient.mapRequest(client, (request) =>
        HttpClientRequest.setUrl(request, toTestServer(base, request.url)),
      ),
    ),
  );
