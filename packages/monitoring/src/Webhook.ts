/**
 * Webhook channels: the derived signing secret, the signed request and the
 * response classes. Port of `Isagentready.Monitoring.Webhook`.
 *
 * Request format (unchanged from Elixir):
 *
 * - Body: the JSON payload with `event` and `event_id`.
 * - `x-isagentready-event-id`, `x-isagentready-timestamp` (Unix seconds).
 * - `x-isagentready-signature: v1=<hex HMAC-SHA-256 of "<timestamp>.<body>">`
 *   under the channel secret.
 *
 * The channel secret is HMAC-SHA-256 of `monitoring-webhook:<id>:<version>`
 * under `WEBHOOK_SECRET_KEY`. A rotation increments the version.
 */
import * as Clock from "effect/Clock";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import type { MonitoringChannelRow } from "@isagentready/db/Rows";
import {
  OutboundTransport,
  type TransportResponse,
  type TransportOptions,
} from "@isagentready/outbound-transport";
import { hmacSha256 } from "./Crypto.ts";
import { jsonText } from "./Json.ts";
import type { SecretKey } from "./Secrets.ts";
import { isObject, type JsonObject } from "./Values.ts";

/** The longest `retry-after` that a receiver can ask for. Port of `@maximum_retry_after`. */
export const MAX_RETRY_AFTER_SECONDS = 3600;

/** The payload fields that a webhook never sends. */
const PRIVATE_FIELDS = ["target", "email", "management_token", "internal_error"];

/**
 * The transport options of a webhook request: no redirect, no retry inside
 * the request, 64 KiB each way, and a 10-second deadline. Port of
 * `webhook_request_options/3`.
 */
export const WEBHOOK_REQUEST_OPTIONS: TransportOptions = {
  maxRedirects: 0,
  maxBodySize: 65_536,
  maxRequestBodySize: 65_536,
  maxRetries: 0,
  connectTimeoutMillis: 5000,
  receiveTimeoutMillis: 10_000,
  totalTimeoutMillis: 10_000,
  readResponseBody: false,
};

const byKey = (left: readonly [string, unknown], right: readonly [string, unknown]): -1 | 0 | 1 =>
  left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;

/** The channel fields that the secret depends on. */
export type SecretChannel = Pick<MonitoringChannelRow, "id" | "secret_version">;

/** The raw signing secret of a channel version. Port of `derive_secret/2`. */
export const channelSecret = (key: SecretKey, channel: SecretChannel): Effect.Effect<Uint8Array> =>
  hmacSha256(key.secret, `monitoring-webhook:${channel.id}:${channel.secret_version}`);

/** The base64url form of the secret that the owner sees once. Port of `encoded_secret/2`. */
export const encodedChannelSecret = (
  key: SecretKey,
  channel: SecretChannel,
): Effect.Effect<string> => Effect.map(channelSecret(key, channel), Base64Url.encode);

/** A signed request. */
export interface SignedRequest {
  readonly body: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
}

/**
 * The exact body and the signed headers of one event. Port of
 * `signed_event/6`.
 */
export const signedEvent = (input: {
  readonly eventId: string;
  readonly kind: string;
  readonly payload: unknown;
  readonly channel: SecretChannel;
  readonly key: SecretKey;
  readonly unixSeconds: number;
}): Effect.Effect<SignedRequest> =>
  Effect.gen(function* () {
    const base = isObject(input.payload) ? input.payload : {};
    const fields: JsonObject = {
      ...Rec.filter(base, (_, field) => !PRIVATE_FIELDS.includes(field)),
      event: input.kind,
      event_id: input.eventId,
    };
    // Jason writes the keys of a small map in sorted order; the top level
    // keeps that order so the body bytes match the Elixir body.
    const payload = Rec.fromEntries(Arr.sort(Rec.toEntries(fields), byKey));
    const body = yield* jsonText(payload);
    const secret = yield* channelSecret(input.key, input.channel);
    const signature = Hex.encode(yield* hmacSha256(secret, `${input.unixSeconds}.${body}`));
    return {
      body,
      headers: [
        ["content-type", "application/json"],
        ["x-isagentready-event-id", input.eventId],
        ["x-isagentready-timestamp", `${input.unixSeconds}`],
        ["x-isagentready-signature", `v1=${signature}`],
      ],
    };
  });

/** Signs the event and sends it to the channel through the pinned transport. */
export const sendSignedWebhook = (
  key: SecretKey,
  channel: MonitoringChannelRow,
  event: { readonly eventId: string; readonly kind: string; readonly payload: unknown },
): Effect.Effect<Option.Option<TransportResponse>, never, OutboundTransport> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const request = yield* signedEvent({
      ...event,
      channel,
      key,
      unixSeconds: Math.trunc(now / 1000),
    });
    const transport = yield* OutboundTransport;
    return yield* Effect.option(
      transport.request(channel.target, "POST", {
        ...WEBHOOK_REQUEST_OPTIONS,
        body: request.body,
        headers: request.headers,
      }),
    );
  });

/** The class of a webhook response. Port of `classify_response/1`. */
export type WebhookResponseClass =
  | { readonly kind: "delivered" }
  | { readonly kind: "disable" }
  | { readonly kind: "failed" }
  | { readonly kind: "retry"; readonly retryAfterSeconds: number | null };

const RETRY_AFTER = /^[+-]?\d+$/;

const retryAfter = (headers: Readonly<Record<string, string>>): number | null => {
  const value = Option.getOrElse(Rec.get(headers, "retry-after"), () => "");
  if (!RETRY_AFTER.test(value)) {
    return null;
  }
  const seconds = Number(value);
  return seconds > 0 ? Math.min(seconds, MAX_RETRY_AFTER_SECONDS) : null;
};

/**
 * Classifies a response: 2xx delivered, 410 disables the channel, 408, 425,
 * 429 and 5xx retry (with a bounded `retry-after`), another 4xx fails, any
 * other status retries.
 */
export const classifyWebhookResponse = (response: {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
}): WebhookResponseClass => {
  const { status } = response;
  if (status >= 200 && status <= 299) {
    return { kind: "delivered" };
  }
  if (status === 410) {
    return { kind: "disable" };
  }
  if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)) {
    return { kind: "retry", retryAfterSeconds: retryAfter(response.headers) };
  }
  if (status >= 400 && status <= 499) {
    return { kind: "failed" };
  }
  return { kind: "retry", retryAfterSeconds: null };
};

/** The most attempts of one delivery. Port of `max_attempts: 8` of `WebhookDeliveryJob`. */
export const WEBHOOK_MAX_ATTEMPTS = 8;

/** The most attempts of one alert e-mail. Port of `max_attempts: 5` of `EmailDeliveryJob`. */
export const EMAIL_MAX_ATTEMPTS = 5;

/**
 * The delay before the next attempt: the `retry-after` of the receiver, or
 * 30 seconds doubled for each earlier attempt, at most 1 hour. Port of
 * `EventsDeliveryJob.backoff/1`, used for every delivery queue.
 */
export const retryDelaySeconds = (attempt: number, retryAfterSeconds: number | null): number =>
  retryAfterSeconds ??
  Math.min(30 * 2 ** Math.min(Math.max(attempt - 1, 0), 7), MAX_RETRY_AFTER_SECONDS);
