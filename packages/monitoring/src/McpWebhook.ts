/**
 * Standard Webhooks requests for MCP event callbacks. Port of
 * `Isagentready.Monitoring.Events.Webhook`.
 *
 * Headers: `webhook-id`, `webhook-timestamp` (Unix seconds) and
 * `webhook-signature`: one `v1,<base64 HMAC-SHA-256 of "<id>.<timestamp>.<body>">`
 * per key, separated by a space, so a receiver accepts the request during a
 * key rotation. `x-mcp-subscription-id` names the subscription.
 *
 * Every request goes through the pinned outbound transport: HTTPS only, no
 * redirect, no retry inside the request, 256 KiB out, 4 KiB in, 10 seconds.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import {
  OutboundTransport,
  type TransportOptions,
  type TransportResponse,
} from "@isagentready/outbound-transport";
import type { RequestError } from "@isagentready/outbound-transport/errors";
import { constantTimeEqualText, hmacSha256 } from "./Crypto.ts";
import { CallbackRejected } from "./Errors.ts";
import { jsonText, parseJson } from "./Json.ts";
import { strictUtf8 } from "./Ownership.ts";
import { fieldOf } from "./Values.ts";

const TIMEOUT_MS = 10_000;

/**
 * The transport options of a callback request. The outbound host object of
 * the API Worker uses the same limits for the purposes `callback_check` and
 * `mcp_event_delivery`.
 */
export const CALLBACK_REQUEST_OPTIONS: TransportOptions = {
  maxRedirects: 0,
  maxRetries: 0,
  maxRequestBodySize: 262_144,
  maxBodySize: 4096,
  connectTimeoutMillis: TIMEOUT_MS,
  receiveTimeoutMillis: TIMEOUT_MS,
  totalTimeoutMillis: TIMEOUT_MS,
};

/** The signature of one key. Port of `signature/4`. */
export const standardSignature = (
  id: string,
  timestamp: number,
  body: string,
  key: Uint8Array,
): Effect.Effect<string> =>
  Effect.map(hmacSha256(key, `${id}.${timestamp}.${body}`), (tag) => `v1,${Base64.encode(tag)}`);

/** A failure of a callback request. */
export type CallbackFailure =
  | { readonly kind: "invalid_scheme" }
  | { readonly kind: "redirect_not_allowed" }
  | { readonly kind: "transport"; readonly error: RequestError };

const isHttps = (url: string): boolean => URL.canParse(url) && new URL(url).protocol === "https:";

const request = (input: {
  readonly url: string;
  readonly subscriptionId: string;
  readonly id: string;
  readonly body: string;
  readonly keys: Arr.NonEmptyReadonlyArray<Uint8Array>;
  readonly readResponseBody: boolean | "success";
}): Effect.Effect<TransportResponse, CallbackFailure, OutboundTransport> =>
  Effect.gen(function* () {
    if (!isHttps(input.url)) {
      return yield* Effect.fail({ kind: "invalid_scheme" } as const);
    }
    const timestamp = Math.trunc((yield* Clock.currentTimeMillis) / 1000);
    const signatures = yield* Effect.forEach(input.keys, (key) =>
      standardSignature(input.id, timestamp, input.body, key),
    );
    const transport = yield* OutboundTransport;
    const response = yield* Effect.mapError(
      transport.request(input.url, "POST", {
        ...CALLBACK_REQUEST_OPTIONS,
        body: input.body,
        readResponseBody: input.readResponseBody,
        headers: [
          ["content-type", "application/json"],
          ["webhook-id", input.id],
          ["webhook-timestamp", `${timestamp}`],
          ["webhook-signature", Arr.join(signatures, " ")],
          ["x-mcp-subscription-id", input.subscriptionId],
        ],
      }),
      (error): CallbackFailure => ({ kind: "transport", error }),
    );
    if (response.status >= 300 && response.status <= 399) {
      return yield* Effect.fail({ kind: "redirect_not_allowed" } as const);
    }
    return response;
  });

/** Sends one event with the same body bytes under every key. Port of `send/5`. */
export const sendEvent = (input: {
  readonly url: string;
  readonly subscriptionId: string;
  readonly event: { readonly eventId: string } & Readonly<Record<string, unknown>>;
  readonly keys: Arr.NonEmptyReadonlyArray<Uint8Array>;
}): Effect.Effect<TransportResponse, CallbackFailure, OutboundTransport> =>
  Effect.flatMap(jsonText(input.event), (body) =>
    request({
      url: input.url,
      subscriptionId: input.subscriptionId,
      id: input.event.eventId,
      body,
      keys: input.keys,
      readResponseBody: false,
    }),
  );

const transportReason = (error: RequestError): CallbackRejected["reason"] => {
  const name = Str.slice(error._tag, "@isagentready/outbound-transport/".length);
  if (name === "TransportError" && "reason" in error) {
    if (error.reason === "timeout") {
      return "timeout";
    }
    if (Str.includes("tls")(error.reason)) {
      return "tls_error";
    }
  }
  return ["TooManyRedirects", "PostRedirectNotAllowed", "RedirectRefused", "BodyTooLarge"].includes(
    name,
  )
    ? "challenge_failed"
    : "connection_refused";
};

/** The rejection of a status that is not 2xx. */
const statusClass = (status: number): CallbackRejected["reason"] | null => {
  if (status >= 200 && status <= 299) {
    return null;
  }
  if (status >= 400 && status <= 499) {
    return "http_4xx";
  }
  return status >= 500 && status <= 599 ? "http_5xx" : "challenge_failed";
};

/** The rejection of a verification answer, or `null` when it echoes the challenge. */
const echoRejection = (
  response: TransportResponse,
  challenge: string,
): Effect.Effect<CallbackRejected["reason"] | null> =>
  Effect.gen(function* () {
    const statusRejection = statusClass(response.status);
    if (statusRejection !== null) {
      return statusRejection;
    }
    const text = strictUtf8(response.body);
    const echoed = text === undefined ? undefined : fieldOf(yield* parseJson(text), "challenge");
    return typeof echoed === "string" && constantTimeEqualText(challenge, echoed)
      ? null
      : "challenge_failed";
  });

/** The rejection reason of a failed verification request. */
const failureReason = (failure: CallbackFailure): CallbackRejected["reason"] => {
  switch (failure.kind) {
    case "transport":
      return transportReason(failure.error);
    case "invalid_scheme":
      return "invalid_scheme";
    case "redirect_not_allowed":
      return "challenge_failed";
  }
};

/**
 * Proves control of a callback URL: a signed verification request with a
 * fresh 256-bit challenge and no application data; the receiver must echo
 * the challenge. Port of `verify/4`.
 */
export const verifyCallback = (input: {
  readonly url: string;
  readonly subscriptionId: string;
  readonly key: Uint8Array;
}): Effect.Effect<void, CallbackRejected, OutboundTransport | SecureRandom.SecureRandom> =>
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const challenge = Base64Url.encode(yield* random.randomBytes(32));
    const id = `verification_${yield* random.uuidV4()}`;
    const body = yield* jsonText({ type: "verification", challenge });
    const response = yield* Effect.mapError(
      request({
        url: input.url,
        subscriptionId: input.subscriptionId,
        id,
        body,
        keys: [input.key],
        readResponseBody: "success",
      }),
      (failure) => new CallbackRejected({ reason: failureReason(failure) }),
    );
    const rejection = yield* echoRejection(response, challenge);
    if (rejection !== null) {
      return yield* new CallbackRejected({ reason: rejection });
    }
  });

/** True for an unsafe destination: a refused address or URL. Port of `@unsafe_callback_errors`. */
export const isUnsafeCallback = (failure: CallbackFailure): boolean =>
  failure.kind !== "transport" ||
  Option.isSome(
    Arr.findFirst(
      [
        "InvalidScheme",
        "InvalidUrl",
        "PrivateAddress",
        "UrlHasCredentials",
        "InvalidPort",
        "MissingHost",
        "TooManyRedirects",
        "PostRedirectNotAllowed",
        "InvalidRedirect",
        "RequestBodyTooLarge",
      ],
      (name) => failure.error._tag === `@isagentready/outbound-transport/${name}`,
    ),
  );
