/**
 * The rules of a signed callback request and of a webhook request.
 * They cover the exact request and the reason that the owner sees for a refused callback.
 * They also cover the destinations that end a delivery, and the fields that stay private.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import {
  OutboundTransport,
  type TransportOptions,
  type TransportResponse,
} from "@isagentready/outbound-transport";
import * as Errors from "@isagentready/outbound-transport/errors";
import { utf8 } from "../src/Crypto.ts";
import {
  isUnsafeCallback,
  sendEvent,
  standardSignature,
  verifyCallback,
} from "../src/McpWebhook.ts";
import { testSecrets } from "../src/Secrets.ts";
import { classifyWebhookResponse, signedEvent, WEBHOOK_REQUEST_OPTIONS } from "../src/Webhook.ts";

const URL_TEXT = "https://agent.example/events";
const KEY = new Uint8Array(32).fill(5);
const OLD_KEY = new Uint8Array(32).fill(6);

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly options: TransportOptions | undefined;
}

type Answer = (
  options: TransportOptions | undefined,
) => Effect.Effect<TransportResponse, Errors.RequestError>;

/** A transport that records each request and gives one answer. */
const transport = (
  answer: Answer,
  sent?: Ref.Ref<ReadonlyArray<Sent>>,
): Layer.Layer<OutboundTransport> =>
  Layer.succeed(
    OutboundTransport,
    OutboundTransport.of({
      request: (url, method, options) =>
        Effect.andThen(
          sent === undefined
            ? Effect.void
            : Ref.update(sent, (list) => [...list, { url, method, options }]),
          answer(options),
        ),
      validateUrl: () => Effect.void,
      resolvePublicDestination: () => Effect.die("not used"),
      tcpReachable: () => Effect.succeed(true),
    }),
  );

const response = (status: number, body: Uint8Array = utf8("")): TransportResponse => ({
  status,
  headers: {},
  body,
  finalUrl: URL_TEXT,
});

const challengeOf = (options: TransportOptions | undefined): string =>
  /"challenge":"([^"]+)"/.exec(typeof options?.body === "string" ? options.body : "")?.[1] ?? "";

const verify = (answer: Answer, url = URL_TEXT) =>
  verifyCallback({ url, subscriptionId: "sub-1", key: KEY }).pipe(
    Effect.provide(Layer.merge(transport(answer), SecureRandom.layerWebCrypto)),
  );

const rejection = (answer: Answer, url = URL_TEXT) =>
  Effect.map(Effect.flip(verify(answer, url)), (error) => error.reason);

const echoStatus =
  (status: number): Answer =>
  (options) =>
    Effect.succeed(response(status, utf8(`{"challenge":"${challengeOf(options)}"}`)));

describe("Callback check", () => {
  it.effect("sends a signed verification request that has no application data", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_700_000_000_999);
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      yield* verifyCallback({ url: URL_TEXT, subscriptionId: "sub-1", key: KEY }).pipe(
        Effect.provide(Layer.merge(transport(echoStatus(200), sent), SecureRandom.layerWebCrypto)),
      );
      const [request] = yield* Ref.get(sent);
      const body = typeof request?.options?.body === "string" ? request.options.body : "";
      expect(body).toMatch(/^\{"type":"verification","challenge":"[\w-]{43}"\}$/);
      const headers = new Map(request?.options?.headers ?? []);
      const id = headers.get("webhook-id") ?? "";
      expect(id).toMatch(/^verification_[0-9a-f-]{36}$/);
      expect(request).toMatchObject({
        url: URL_TEXT,
        method: "POST",
        options: { readResponseBody: "success", maxRedirects: 0, maxRetries: 0 },
      });
      expect(request?.options?.headers).toEqual([
        ["content-type", "application/json"],
        ["webhook-id", id],
        ["webhook-timestamp", "1700000000"],
        ["webhook-signature", yield* standardSignature(id, 1_700_000_000, body, KEY)],
        ["x-mcp-subscription-id", "sub-1"],
      ]);
    }),
  );

  it.effect("accepts the challenge on 200 to 299 only and names the class of another status", () =>
    Effect.gen(function* () {
      yield* verify(echoStatus(200));
      yield* verify(echoStatus(299));
      const reasons = yield* Effect.forEach([199, 300, 399, 400, 499, 500, 599, 600], (status) =>
        rejection(echoStatus(status)),
      );
      expect(reasons).toEqual([
        "challenge_failed",
        "challenge_failed",
        "challenge_failed",
        "http_4xx",
        "http_4xx",
        "http_5xx",
        "http_5xx",
        "challenge_failed",
      ]);
    }),
  );

  it.effect("refuses an answer that does not hold the challenge as text", () =>
    Effect.gen(function* () {
      const answers: ReadonlyArray<Answer> = [
        () => Effect.succeed(response(200, utf8('{"challenge":7}'))),
        () => Effect.succeed(response(200, utf8('{"challenge":"another"}'))),
        () => Effect.succeed(response(200, utf8("not json"))),
        // The challenge is right, but the body is not valid UTF-8.
        (options) =>
          Effect.succeed(
            response(
              200,
              Uint8Array.from([
                ...utf8(`{"challenge":"${challengeOf(options)}","x":"`),
                0xff,
                ...utf8('"}'),
              ]),
            ),
          ),
      ];
      expect(yield* Effect.forEach(answers, (answer) => rejection(answer))).toEqual(
        Arr.makeBy(4, () => "challenge_failed"),
      );
    }),
  );

  it.effect("names the reason of a request that failed", () =>
    Effect.gen(function* () {
      const failures: ReadonlyArray<readonly [Errors.RequestError, string]> = [
        [new Errors.TransportError({ reason: "timeout" }), "timeout"],
        [new Errors.TransportError({ reason: "tls_error" }), "tls_error"],
        [new Errors.TransportError({ reason: "econnrefused" }), "connection_refused"],
        [new Errors.PrivateAddress(), "connection_refused"],
        // The text of another failure is not a transport reason.
        [new Errors.RedirectRefused({ reason: "timeout" }), "challenge_failed"],
        [new Errors.TooManyRedirects(), "challenge_failed"],
        [new Errors.PostRedirectNotAllowed(), "challenge_failed"],
        [new Errors.BodyTooLarge({ limit: 4096 }), "challenge_failed"],
      ];
      expect(
        yield* Effect.forEach(failures, ([error]) => rejection(() => Effect.fail(error))),
      ).toEqual(Arr.map(failures, ([, reason]) => reason));
    }),
  );

  it.effect("sends no request to a URL that is not HTTPS", () =>
    Effect.gen(function* () {
      const never: Answer = () => Effect.die("a request was sent");
      expect(yield* rejection(never, "http://agent.example/events")).toBe("invalid_scheme");
      expect(yield* rejection(never, "not a url")).toBe("invalid_scheme");
    }),
  );
});

describe("Event callback", () => {
  const send = (answer: Answer, sent?: Ref.Ref<ReadonlyArray<Sent>>) =>
    sendEvent({
      url: URL_TEXT,
      subscriptionId: "sub-1",
      event: { eventId: "event-1", cursor: null },
      keys: [KEY, OLD_KEY],
    }).pipe(Effect.provide(transport(answer, sent)));

  it.effect("signs one body with each key and does not read the answer", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(5000);
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      yield* send(() => Effect.succeed(response(200)), sent);
      const [request] = yield* Ref.get(sent);
      const body = '{"eventId":"event-1","cursor":null}';
      expect(request?.options).toMatchObject({ body, readResponseBody: false });
      const headers = new Map(request?.options?.headers ?? []);
      expect(headers.get("webhook-signature")).toBe(
        `${yield* standardSignature("event-1", 5, body, KEY)} ${yield* standardSignature("event-1", 5, body, OLD_KEY)}`,
      );
    }),
  );

  it.effect("refuses 300 to 399 as a redirect and gives another status to the caller", () =>
    Effect.gen(function* () {
      for (const status of [300, 302, 399]) {
        expect(yield* Effect.flip(send(() => Effect.succeed(response(status))))).toEqual({
          kind: "redirect_not_allowed",
        });
      }
      for (const status of [299, 400]) {
        expect((yield* send(() => Effect.succeed(response(status)))).status).toBe(status);
      }
    }),
  );

  it("ends the delivery for an unsafe destination and retries another failure", () => {
    const unsafe = (error: Errors.RequestError): boolean =>
      isUnsafeCallback({ kind: "transport", error });
    expect(isUnsafeCallback({ kind: "invalid_scheme" })).toBe(true);
    expect(isUnsafeCallback({ kind: "redirect_not_allowed" })).toBe(true);
    const final = [
      new Errors.InvalidScheme(),
      new Errors.InvalidUrl(),
      new Errors.PrivateAddress(),
      new Errors.UrlHasCredentials(),
      new Errors.InvalidPort(),
      new Errors.MissingHost(),
      new Errors.TooManyRedirects(),
      new Errors.PostRedirectNotAllowed(),
      new Errors.InvalidRedirect(),
      new Errors.RequestBodyTooLarge({ limit: 262_144 }),
    ];
    expect(
      Arr.map(
        Arr.filter(final, (error) => !unsafe(error)),
        (error) => error._tag,
      ),
    ).toEqual([]);
    expect(unsafe(new Errors.TransportError({ reason: "timeout" }))).toBe(false);
    expect(unsafe(new Errors.BodyTooLarge({ limit: 4096 }))).toBe(false);
  });
});

describe("Webhook request", () => {
  const sign = (payload: unknown) =>
    signedEvent({
      eventId: "event-1",
      kind: "regression",
      payload,
      channel: { id: "channel-1", secret_version: 1 },
      key: testSecrets.webhookKey,
      unixSeconds: 5,
    });

  it.effect("leaves the private fields out and sorts the keys of the body", () =>
    Effect.gen(function* () {
      const { body, headers } = yield* sign({
        zone: "z",
        target: "https://receiver.example/hook",
        email: "owner@example.com",
        management_token: "iar_mgmt_x",
        internal_error: "stack",
        event: "other",
        alpha: 1,
      });
      expect(body).toBe('{"alpha":1,"event":"regression","event_id":"event-1","zone":"z"}');
      expect(headers[0]).toEqual(["content-type", "application/json"]);
    }),
  );

  it.effect("sends only the event for a payload that is not an object", () =>
    Effect.gen(function* () {
      for (const payload of ["text", null, ["a"]]) {
        expect((yield* sign(payload)).body).toBe('{"event":"regression","event_id":"event-1"}');
      }
    }),
  );

  it("reads no answer body", () => {
    expect(WEBHOOK_REQUEST_OPTIONS.readResponseBody).toBe(false);
  });

  it("reads `retry-after` on each status that may retry, and only as a whole number", () => {
    const classify = (status: number, value: string) =>
      classifyWebhookResponse({ status, headers: { "retry-after": value } });
    const after = (retryAfterSeconds: number | null) => ({ kind: "retry", retryAfterSeconds });
    for (const status of [408, 425, 429, 500, 599]) {
      expect([status, classify(status, "60")]).toEqual([status, after(60)]);
    }
    expect(classify(600, "60")).toEqual(after(null));
    for (const value of ["60s", "x60", "1.5", "0x10", " 60"]) {
      expect(classify(503, value)).toEqual(after(null));
    }
  });
});
