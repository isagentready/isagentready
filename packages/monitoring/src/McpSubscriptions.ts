/**
 * MCP event subscriptions of a site owner. Port of
 * `Isagentready.Monitoring.Events` (`list/2`, `subscribe/3`,
 * `unsubscribe/3`). The caller authenticates with the management token.
 *
 * The callback check (a signed request that the receiver must echo) runs
 * before the write and outside any batch; the write checks the token, the
 * ownership and the limit of 64 again.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { QueryError } from "@isagentready/db/Errors";
import { McpEvents, type SubscriptionInput } from "@isagentready/db/McpEvents";
import { MAX_SUBSCRIPTIONS, Monitoring } from "@isagentready/db/Monitoring";
import type { McpEventSubscriptionRow, MonitoredSiteRow } from "@isagentready/db/Rows";
import type { OutboundTransport } from "@isagentready/outbound-transport";
import { constantTimeEqual, sha256, utf8 } from "./Crypto.ts";
import { CallbackRejected, NotFound, StateConflict } from "./Errors.ts";
import { decryptSigningKey, encryptSigningKey } from "./EventSecret.ts";
import { jsonString } from "./Json.ts";
import { verifyCallback } from "./McpWebhook.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import { authorizeManagementToken, hasCurrentOwnership } from "./Sites.ts";
import { presentedTokenDigest } from "./Tokens.ts";
import { fieldOf, isInteger, isObject, isoMicros, type JsonObject } from "./Values.ts";

export const EVENT_NAMES = ["monitoring.regression", "monitoring.recovery"] as const;
export type EventName = (typeof EVENT_NAMES)[number];

const DEFAULT_TTL_MS = 86_400_000;
const MAXIMUM_TTL_MS = 604_800_000;
const MINIMUM_TTL_MS = 60_000;
const ROTATION_MS = 300_000;
const MAX_URL_BYTES = 2048;
const VERIFICATION_CACHE_MS = 300_000;

/** A subscription request that the protocol refuses. Port of the error atoms of `Events`. */
export class SubscriptionRejected extends Schema.TaggedError<SubscriptionRejected>()(
  "@isagentready/monitoring/SubscriptionRejected",
  { reason: Schema.Literals(["invalid_params", "event_not_found", "unsupported_delivery"]) },
) {}

const reject = (reason: SubscriptionRejected["reason"]): SubscriptionRejected =>
  new SubscriptionRejected({ reason });

const SUBSCRIBE_KEYS = ["name", "arguments", "delivery", "cursor", "ttlMs", "_meta"];
const UNSUBSCRIBE_KEYS = ["name", "arguments", "delivery", "_meta"];
const SUBSCRIBE_DELIVERY_KEYS = ["mode", "url", "secret"];
const UNSUBSCRIBE_DELIVERY_KEYS = ["mode", "url"];

const exactKeys = (value: JsonObject, allowed: ReadonlyArray<string>): boolean =>
  Arr.every(Record.keys(value), (key) => allowed.includes(key));

/** A callback URL: HTTPS, a host, a port, no user info, no fragment, no white space. Port of `validate_url/1`. */
const isValidCallbackUrl = (url: string): boolean => {
  if (utf8(url).length > MAX_URL_BYTES || /\s/.test(url) || !URL.canParse(url)) {
    return false;
  }
  const parsed = new URL(url);
  return (
    parsed.protocol === "https:" &&
    parsed.hostname !== "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    !Str.includes("#")(url)
  );
};

interface Identity {
  readonly site: MonitoredSiteRow;
  readonly tokenDigest: Uint8Array;
  readonly name: EventName;
  readonly url: string;
  readonly id: string;
  readonly delivery: JsonObject;
}

/**
 * The subscription id: a UUID from the SHA-256 of the canonical JSON of
 * the site, the token digest, the URL, the event and the arguments. Port
 * of `subscription_id/3`.
 */
export const subscriptionId = (input: {
  readonly siteId: string;
  readonly tokenDigest: Uint8Array;
  readonly url: string;
  readonly name: string;
}): Effect.Effect<string> =>
  Effect.map(
    sha256(
      `[${jsonString(input.siteId)},${jsonString(Str.toUpperCase(Hex.encode(input.tokenDigest)))},${jsonString(input.url)},${jsonString(input.name)},{${jsonString("site_id")}:${jsonString(input.siteId)}}]`,
    ),
    (hash) => {
      const bytes = Uint8Array.from(hash.subarray(0, 16));
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
      const hex = Hex.encode(bytes);
      return `${Str.slice(hex, 0, 8)}-${Str.slice(hex, 8, 12)}-${Str.slice(hex, 12, 16)}-${Str.slice(hex, 16, 20)}-${Str.slice(hex, 20, 32)}`;
    },
  );

const isShortText = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && utf8(value).length <= 255;

/** The event name of the request. Port of `event_name/1`. */
const eventNameOf = (name: unknown): Effect.Effect<EventName, SubscriptionRejected> => {
  if (!isShortText(name)) {
    return Effect.fail(reject("invalid_params"));
  }
  return Arr.some(EVENT_NAMES, (known) => known === name)
    ? Effect.succeed(
        name === "monitoring.recovery" ? "monitoring.recovery" : "monitoring.regression",
      )
    : Effect.fail(reject("event_not_found"));
};

/** The delivery object and its URL. Port of `delivery_mode/1` and `validate_url/1`. */
const deliveryOf = (
  delivery: unknown,
  operation: "subscribe" | "unsubscribe",
): Effect.Effect<{ readonly delivery: JsonObject; readonly url: string }, SubscriptionRejected> => {
  const allowed = operation === "subscribe" ? SUBSCRIBE_DELIVERY_KEYS : UNSUBSCRIBE_DELIVERY_KEYS;
  if (!isObject(delivery) || !exactKeys(delivery, allowed) || !isShortText(delivery["mode"])) {
    return Effect.fail(reject("invalid_params"));
  }
  if (delivery["mode"] !== "webhook") {
    return Effect.fail(reject("unsupported_delivery"));
  }
  const url = delivery["url"];
  return typeof url === "string" && isValidCallbackUrl(url)
    ? Effect.succeed({ delivery, url })
    : Effect.fail(reject("invalid_params"));
};

/** The site id of `arguments`: exactly one key. */
const siteIdOf = (
  params: unknown,
): Effect.Effect<
  { readonly params: JsonObject; readonly siteId: string },
  SubscriptionRejected
> => {
  const args = fieldOf(params, "arguments");
  return isObject(params) &&
    isObject(args) &&
    Record.keys(args).length === 1 &&
    typeof args["site_id"] === "string"
    ? Effect.succeed({ params, siteId: args["site_id"] })
    : Effect.fail(reject("invalid_params"));
};

const hasValidShape = (params: JsonObject, operation: "subscribe" | "unsubscribe"): boolean => {
  const meta = params["_meta"];
  return (
    exactKeys(params, operation === "subscribe" ? SUBSCRIBE_KEYS : UNSUBSCRIBE_KEYS) &&
    (meta === undefined || meta === null || isObject(meta))
  );
};

/** The identity of a request. Port of `identity/4`, with the same order of checks. */
const identity = (
  input: unknown,
  token: unknown,
  operation: "subscribe" | "unsubscribe",
): Effect.Effect<Identity, SubscriptionRejected | NotFound | QueryError, Monitoring> =>
  Effect.gen(function* () {
    const { params, siteId } = yield* siteIdOf(input);
    const { site, actor } = yield* authorizeManagementToken({
      siteId,
      token,
      requirement: "current",
    });
    if (actor.kind !== "management_token" || !hasValidShape(params, operation)) {
      return yield* reject("invalid_params");
    }
    const name = yield* eventNameOf(params["name"]);
    const { delivery, url } = yield* deliveryOf(params["delivery"], operation);
    return {
      site,
      tokenDigest: actor.tokenDigest,
      name,
      url,
      id: yield* subscriptionId({ siteId: site.id, tokenDigest: actor.tokenDigest, url, name }),
      delivery,
    };
  });

/** The key of a `whsec_` secret: standard base64, 24 to 64 bytes. Port of `signing_key/1`. */
const signingKey = (secret: unknown): Uint8Array | undefined => {
  if (typeof secret !== "string" || !Str.startsWith("whsec_")(secret)) {
    return undefined;
  }
  const encoded = Str.slice(secret, 6);
  if (encoded.length > 88 || encoded.length % 4 !== 0) {
    return undefined;
  }
  const decoded = Base64.decode(encoded);
  return Result.isSuccess(decoded) && decoded.success.length >= 24 && decoded.success.length <= 64
    ? decoded.success
    : undefined;
};

/** The lifetime of a subscription. Port of `ttl/1`. */
const ttlOf = (params: JsonObject): number | undefined => {
  if (!Record.has(params, "ttlMs")) {
    return DEFAULT_TTL_MS;
  }
  const value = params["ttlMs"];
  if (value === null) {
    return MAXIMUM_TTL_MS;
  }
  return isInteger(value) && value > 0
    ? Math.max(Math.min(value, MAXIMUM_TTL_MS), MINIMUM_TTL_MS)
    : undefined;
};

/**
 * The error of a failed write: the limit when the site has 64 other active
 * subscriptions, else `changed` (a concurrent request changed the row).
 */
const persistConflict = (
  found: Identity,
  existing: McpEventSubscriptionRow | null,
): Effect.Effect<never, StateConflict | QueryError, McpEvents> =>
  Effect.gen(function* () {
    const active = yield* (yield* McpEvents).activeSubscriptions(found.site.id, found.tokenDigest);
    const others = Arr.filter(active, (row) => row.id !== existing?.id);
    return yield* new StateConflict({
      reason: others.length >= MAX_SUBSCRIPTIONS ? "subscription_limit" : "changed",
    });
  });

/** The events of a current owner. Port of `list/2`. */
export const listEvents = (input: {
  readonly token: unknown;
  readonly cursor?: unknown;
}): Effect.Effect<
  JsonObject,
  NotFound | SubscriptionRejected | QueryError,
  Monitoring | McpEvents
> =>
  Effect.gen(function* () {
    // Port of `authenticate_current/2`: the token finds the site.
    const digestSite = yield* siteOfToken(input.token);
    if (digestSite === null) {
      return yield* new NotFound();
    }
    if (input.cursor !== undefined && input.cursor !== null) {
      return yield* reject("invalid_params");
    }
    return { events: Arr.map(EVENT_NAMES, definition) };
  });

const siteOfToken = (
  token: unknown,
): Effect.Effect<MonitoredSiteRow | null, QueryError, Monitoring> =>
  Effect.gen(function* () {
    const digest = yield* presentedTokenDigest("management", token);
    if (Option.isNone(digest)) {
      return null;
    }
    const site = Option.getOrNull(yield* (yield* Monitoring).getSiteByTokenDigest(digest.value));
    const now = yield* Clock.currentTimeMillis;
    return site !== null && hasCurrentOwnership(site, now) ? site : null;
  });

const definition = (name: EventName): JsonObject => ({
  name,
  description:
    name === "monitoring.regression"
      ? "Selected monitoring checks got worse for an owned site."
      : "Selected monitoring checks recovered for an owned site.",
  delivery: ["webhook"],
  inputSchema: {
    type: "object",
    properties: { site_id: { type: "string", format: "uuid" } },
    required: ["site_id"],
    additionalProperties: false,
  },
  payloadSchema: {
    type: "object",
    properties: Record.fromEntries(
      Arr.map(["site_id", "run_id", "conclusion", "severity", "report_url"], (key) => [
        key,
        { type: "string" },
      ]),
    ),
    required: ["site_id", "run_id", "conclusion", "severity", "report_url"],
    additionalProperties: false,
  },
});

/** True when the stored key of a subscription is `key`. Port of `same_signing_key?/3`. */
const sameSigningKey = (
  subscription: McpEventSubscriptionRow,
  key: Uint8Array,
): Effect.Effect<boolean, never, MonitoringSecrets> =>
  Effect.gen(function* () {
    const secrets = yield* MonitoringSecrets;
    const stored = yield* Effect.option(
      decryptSigningKey(secrets.eventSecretKeys, subscription.secret_ciphertext),
    );
    return Option.isSome(stored) && constantTimeEqual(stored.value, key);
  });

const isActive = (subscription: McpEventSubscriptionRow, now: number): boolean =>
  subscription.status === "active" && subscription.expires_at > now;

type Rotation = Pick<SubscriptionInput, "previousSecretCiphertext" | "previousSecretExpiresAt">;

const NO_ROTATION: Rotation = { previousSecretCiphertext: null, previousSecretExpiresAt: null };

/**
 * The previous key of a refresh: a new key keeps the old key valid for 5
 * minutes; the same key keeps an unexpired previous key. Port of
 * `rotation_attrs/4`.
 */
const rotationOf = (
  existing: McpEventSubscriptionRow | null,
  key: Uint8Array,
  now: number,
): Effect.Effect<Rotation, never, MonitoringSecrets> =>
  Effect.gen(function* () {
    if (existing === null) {
      return NO_ROTATION;
    }
    if (yield* sameSigningKey(existing, key)) {
      return existing.previous_secret_expires_at !== null &&
        existing.previous_secret_expires_at > now
        ? {
            previousSecretCiphertext: existing.previous_secret_ciphertext,
            previousSecretExpiresAt: existing.previous_secret_expires_at,
          }
        : NO_ROTATION;
    }
    const ring = (yield* MonitoringSecrets).eventSecretKeys;
    const old = yield* Effect.option(decryptSigningKey(ring, existing.secret_ciphertext));
    return Option.isSome(old)
      ? {
          previousSecretCiphertext: existing.secret_ciphertext,
          previousSecretExpiresAt: now + ROTATION_MS,
        }
      : NO_ROTATION;
  });

/**
 * The time of a verification of the callback with this key: a recent
 * verification of the same URL and key (5 minutes), or a new signed check.
 * Port of `verify_callback!/4` and `cached_verification/3`.
 */
const verifiedAtOf = (
  found: Identity,
  existing: McpEventSubscriptionRow | null,
  active: ReadonlyArray<McpEventSubscriptionRow>,
  key: Uint8Array,
  now: number,
): Effect.Effect<
  number,
  CallbackRejected,
  MonitoringSecrets | OutboundTransport | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const sameKey = existing === null || (yield* sameSigningKey(existing, key));
    const recent = Arr.filter(
      active,
      (candidate) =>
        candidate.callback_url === found.url && candidate.verified_at > now - VERIFICATION_CACHE_MS,
    );
    const cached = sameKey
      ? yield* Effect.findFirst(recent, (candidate) => sameSigningKey(candidate, key))
      : Option.none();
    if (Option.isSome(cached)) {
      return cached.value.verified_at;
    }
    yield* verifyCallback({ url: found.url, subscriptionId: found.id, key });
    return now;
  });

/** The request fields of a subscription: the key, the lifetime and no cursor. */
const subscribeFields = (
  params: unknown,
  delivery: JsonObject,
): Effect.Effect<{ readonly key: Uint8Array; readonly ttl: number }, SubscriptionRejected> => {
  const fields = isObject(params) ? params : {};
  const key = signingKey(delivery["secret"]);
  const ttl = ttlOf(fields);
  const cursor = fields["cursor"];
  return key === undefined || ttl === undefined || (cursor !== undefined && cursor !== null)
    ? Effect.fail(reject("invalid_params"))
    : Effect.succeed({ key, ttl });
};

/**
 * Verifies the callback and creates or refreshes the subscription. A
 * recent verification of the same URL and key (5 minutes) is reused. A new
 * key keeps the previous key valid for 5 more minutes. Port of
 * `subscribe/3` and `persist_subscription/6`.
 */
export const subscribe = (input: {
  readonly params: unknown;
  readonly token: unknown;
}): Effect.Effect<
  JsonObject,
  SubscriptionRejected | NotFound | CallbackRejected | StateConflict | QueryError,
  Monitoring | McpEvents | MonitoringSecrets | OutboundTransport | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const found = yield* identity(input.params, input.token, "subscribe");
    const { key, ttl } = yield* subscribeFields(input.params, found.delivery);
    const secrets = yield* MonitoringSecrets;
    const ciphertext = yield* encryptSigningKey(secrets.eventSecretKeys, key).pipe(
      Effect.mapError(() => reject("invalid_params")),
    );
    const events = yield* McpEvents;
    const now = yield* Clock.currentTimeMillis;
    const existing = Option.getOrNull(yield* events.getSubscription(found.id));
    const active = yield* events.activeSubscriptions(found.site.id, found.tokenDigest);
    const refresh = existing !== null && isActive(existing, now);
    // The limit first, so a request over the limit sends no callback request.
    if (!refresh && active.length >= MAX_SUBSCRIPTIONS) {
      return yield* new StateConflict({ reason: "subscription_limit" });
    }
    const verifiedAt = yield* verifiedAtOf(found, existing, active, key, now);
    const persisted = yield* events
      .persistSubscription({
        id: found.id,
        siteId: found.site.id,
        principalDigest: found.tokenDigest,
        eventName: found.name,
        callbackUrl: found.url,
        secretCiphertext: ciphertext,
        ...(yield* rotationOf(existing, key, now)),
        expiresAt: now + ttl,
        activatedAt: refresh ? existing.activated_at : now,
        verifiedAt,
        expectedUpdatedAt: existing?.updated_at ?? null,
      })
      .pipe(
        Effect.catchTag("@isagentready/db/BatchConflict", () => persistConflict(found, existing)),
      );
    return {
      id: persisted.id,
      refreshBefore: isoMicros(persisted.expires_at),
      cursor: null,
      truncated: false,
    };
  });

/**
 * The checks of `subscribe` that need no secret and no outbound request:
 * the parameters, the token and the delivery fields, in the order of
 * `subscribe/3`. A caller that cannot verify a callback yet answers its own
 * error only for a request that passes these checks.
 */
export const checkSubscribe = (input: {
  readonly params: unknown;
  readonly token: unknown;
}): Effect.Effect<void, SubscriptionRejected | NotFound | QueryError, Monitoring> =>
  Effect.gen(function* () {
    const found = yield* identity(input.params, input.token, "subscribe");
    yield* subscribeFields(input.params, found.delivery);
  });

/** Revokes a matching subscription; the answer is `{}` either way. Port of `unsubscribe/3`. */
export const unsubscribe = (input: {
  readonly params: unknown;
  readonly token: unknown;
}): Effect.Effect<
  JsonObject,
  SubscriptionRejected | NotFound | QueryError,
  Monitoring | McpEvents
> =>
  Effect.gen(function* () {
    const found = yield* identity(input.params, input.token, "unsubscribe");
    yield* (yield* McpEvents).revokeSubscription(found.site.id, found.tokenDigest, found.id);
    return {};
  });
