/**
 * The HTTP and WebSocket calls of the stack tests. The progress subscription
 * uses the browser client of `@isagentready/scan-progress`, on the global
 * `WebSocket` of Node.
 */
import {
  type ScanProgressState,
  scanProgressUrl,
  subscribeToScanProgress,
} from "../../../packages/scan-progress/src/client.ts";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as UrlParams from "effect/http/UrlParams";
import { connect } from "node:net";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Str from "effect/String";
import * as Schema from "effect/Schema";

class ScanNotFinished extends Schema.TaggedError<ScanNotFinished>()(
  "@isagentready/test/ScanNotFinished",
  { status: Schema.Int },
) {}

interface JsonResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Readonly<Record<string, unknown>>;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

const send = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(request);
    const text = yield* response.text;
    const parsed: unknown = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
      text,
    ).pipe(Effect.orElseSucceed(() => ({ text })));
    return {
      status: response.status,
      headers: response.headers,
      body: isRecord(parsed) ? parsed : { value: parsed },
    } satisfies JsonResponse;
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

/** A POST with a JSON body and extra headers. */
export const postJson = (
  url: string,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<JsonResponse> =>
  send(
    HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.setBody(HttpBody.jsonUnsafe(body)),
    ),
  );

/** A form post, as a browser without JavaScript sends it. The HTML is in `body.text`. */
export const postForm = (
  url: string,
  fields: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<JsonResponse> =>
  send(
    HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeaders({ accept: "text/html", ...headers }),
      HttpClientRequest.setBody(HttpBody.urlParams(UrlParams.fromInput(fields))),
    ),
  );

export const postScan = (apiUrl: string, url: string): Effect.Effect<JsonResponse> =>
  send(
    HttpClientRequest.post(`${apiUrl}/api/v1/scan`).pipe(
      HttpClientRequest.setBody(HttpBody.jsonUnsafe({ url })),
    ),
  );

export const getScan = (apiUrl: string, domain: string): Effect.Effect<JsonResponse> =>
  send(HttpClientRequest.get(`${apiUrl}/api/v1/scan/${domain}`));

export const cancelScan = (
  apiUrl: string,
  scanId: string,
  token: string,
): Effect.Effect<JsonResponse> =>
  send(
    HttpClientRequest.post(`${apiUrl}/api/v1/scans/${scanId}/cancel`).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${token}`),
    ),
  );

export const request = (
  method: "GET" | "POST",
  url: string,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<JsonResponse> =>
  send(HttpClientRequest.make(method)(url).pipe(HttpClientRequest.setHeaders(headers)));

/** Polls the scan of a domain until it is finished (any status other than 202). */
export const waitForResult = (apiUrl: string, domain: string): Effect.Effect<JsonResponse> =>
  getScan(apiUrl, domain).pipe(
    Effect.filterOrFail(
      (response) => response.status !== 202,
      (response) => new ScanNotFinished({ status: response.status }),
    ),
    Effect.retry({ schedule: Schedule.spaced("1 second"), times: 200 }),
    Effect.orDie,
  );

interface ProgressRecorder {
  /** Every state, in the order of arrival. */
  readonly states: ReadonlyArray<ScanProgressState>;
  /** Completes with the terminal state. */
  readonly finished: Effect.Effect<ScanProgressState>;
  /** Completes when a state matches. */
  readonly seen: (match: (state: ScanProgressState) => boolean) => Effect.Effect<ScanProgressState>;
  readonly close: Effect.Effect<void>;
}

/** Subscribes to the progress of a scan and records each state. */
export const recordProgress = (apiUrl: string, scanId: string): Effect.Effect<ProgressRecorder> =>
  Effect.gen(function* () {
    const states: Array<ScanProgressState> = [];
    const finished = yield* Deferred.make<ScanProgressState>();
    const waiters: Array<{
      readonly match: (state: ScanProgressState) => boolean;
      readonly deferred: Deferred.Deferred<ScanProgressState>;
    }> = [];
    const subscription = subscribeToScanProgress({
      url: scanProgressUrl(apiUrl, scanId),
      onState: (state) => {
        states.push(state);
        for (const waiter of waiters) {
          if (waiter.match(state)) {
            Deferred.doneUnsafe(waiter.deferred, Effect.succeed(state));
          }
        }
        if (state.phase === "completed" || state.phase === "failed" || state.phase === "canceled") {
          Deferred.doneUnsafe(finished, Effect.succeed(state));
        }
      },
      initialDelayMs: 200,
      maxDelayMs: 2_000,
    });
    return {
      states,
      finished: Deferred.await(finished),
      seen: (match) =>
        Effect.gen(function* () {
          const earlier = Arr.findFirst(states, match);
          if (earlier._tag === "Some") {
            return earlier.value;
          }
          const deferred = yield* Deferred.make<ScanProgressState>();
          waiters.push({ match, deferred });
          return yield* Deferred.await(deferred);
        }),
      close: Effect.sync(() => subscription.close()),
    };
  });

/**
 * A form post with its own `host` header that does not follow a redirect,
 * written as raw HTTP/1.1 on a socket. The fetch client may replace the
 * `host` header, and it follows a redirect, which would leave the machine.
 */
export const postFormToHost = (
  url: string,
  host: string,
  fields: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<{ readonly status: number; readonly location: string | undefined }> =>
  Effect.callback((resume) => {
    const target = new URL(url);
    const body = UrlParams.toString(UrlParams.fromInput(fields));
    const lines = [
      `POST ${target.pathname} HTTP/1.1`,
      `host: ${host}`,
      "accept: text/html",
      "content-type: application/x-www-form-urlencoded",
      `content-length: ${new TextEncoder().encode(body).length}`,
      "connection: close",
      ...Arr.map(Record.toEntries(headers), ([name, value]) => `${name}: ${value}`),
      "",
      body,
    ];
    let received = "";
    const socket = connect(Number(target.port), target.hostname, () =>
      socket.write(Arr.join(lines, "\r\n")),
    );
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      received += chunk;
    });
    socket.on("error", (error) => resume(Effect.die(error)));
    socket.on("close", () => {
      const head = Str.split(received, "\r\n\r\n")[0] ?? "";
      const status = Number(Str.split(head, " ")[1] ?? "0");
      const match = /^location: (.*)$/im.exec(head)?.[1];
      const location = match === undefined ? undefined : Str.trim(match);
      resume(Effect.succeed({ status, location }));
    });
  });
