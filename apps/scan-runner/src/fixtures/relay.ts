/**
 * The relay of the fixture mode. A request to `<name>.relay.fixture.test`
 * goes to the test server of the stack lane, at
 * `<relay base>relay/<host><path>`, with the method, the headers and the
 * body of the request. The answer of the test server is the answer of the
 * site.
 *
 * The transport still resolves the relay host to the fixture address and
 * applies its whole policy (address check, redirects, limits, timeouts).
 * Only the socket is replaced, as for the other fixture sites. Only
 * `SCAN_RUNNER_FIXTURES=1` with a start gate URL turns the relay on.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Client from "effect/http/HttpClient";
import * as Request from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import {
  HttpClient,
  HttpClientError,
  OtherReason,
  PosixReason,
  type RequestSpec,
  type ResponseEvent,
  type ResponseHeader,
} from "@isagentready/outbound-transport/http-client";
import { isRelayHost } from "./fixtureSites.ts";

const encoder = new TextEncoder();

/** The headers of a relay answer that reach the transport. The relay sets the length itself. */
const relayedHeaders = ["content-type", "location", "retry-after", "etag"] as const;

const failure = (detail: string): HttpClientError =>
  new HttpClientError({ stage: "recv", reason: new OtherReason({ detail }) });

/** Sends one request to the relay and gives the answer as client events. Redirects stay answers. */
const relayed = (
  base: string,
  spec: RequestSpec,
): Effect.Effect<ReadonlyArray<ResponseEvent>, HttpClientError> =>
  Effect.gen(function* () {
    const client = yield* Client.HttpClient;
    const request = Request.make(spec.method)(`${base}relay/${spec.hostname}${spec.path}`).pipe(
      Request.setHeaders(
        Record.fromEntries(Arr.filter(spec.headers, ([name]) => Str.toLowerCase(name) !== "host")),
      ),
      (base) =>
        spec.body === null || spec.method !== "POST"
          ? base
          : Request.bodyUint8Array(base, spec.body),
    );
    const response = yield* client.execute(request);
    const body = new Uint8Array(yield* response.arrayBuffer);
    const headers: Array<ResponseHeader> = Arr.flatMap(relayedHeaders, (name) => {
      const value = response.headers[name];
      return typeof value === "string" ? [[name, encoder.encode(value)] as const] : [];
    });
    headers.push(["content-length", encoder.encode(String(body.length))]);
    const events: ReadonlyArray<ResponseEvent> = [
      { type: "status", status: response.status },
      { type: "headers", headers },
      { type: "data", data: spec.method === "HEAD" ? new Uint8Array(0) : body },
      { type: "done" },
    ];
    return events;
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.mapError(() => failure("relay_unreachable")),
  );

/**
 * A client that sends the relay hosts to the relay and every other request
 * to `fallback`. Each connection answers one request.
 */
export const relayHttpClientLayer = (
  base: string,
  fallback: Layer.Layer<HttpClient>,
): Layer.Layer<HttpClient> =>
  Layer.effect(
    HttpClient,
    Effect.map(Effect.service(HttpClient), (inner) =>
      HttpClient.of({
        open: (spec) =>
          !isRelayHost(spec.hostname)
            ? inner.open(spec)
            : Effect.sync(() => {
                let sent = false;
                return {
                  recv: (timeoutMillis: number) =>
                    sent
                      ? Effect.fail(failure("closed"))
                      : relayed(base, spec).pipe(
                          Effect.timeoutOrElse({
                            duration: timeoutMillis,
                            orElse: () =>
                              Effect.fail(
                                new HttpClientError({
                                  stage: "recv",
                                  reason: new PosixReason({ name: "timeout" }),
                                }),
                              ),
                          }),
                          Effect.tap(() =>
                            Effect.sync(() => {
                              sent = true;
                            }),
                          ),
                        ),
                  close: Effect.void,
                };
              }),
      }),
    ),
  ).pipe(Layer.provide(fallback));
