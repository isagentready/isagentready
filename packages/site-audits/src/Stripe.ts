/**
 * Port of `Isagentready.SiteAudits.Checkout`: the Stripe Checkout session
 * and the signed event boundary.
 *
 * The webhook signature is an HMAC-SHA256 over `<timestamp>.<raw body>`.
 * The check runs on the raw bytes, compares in constant time and refuses a
 * timestamp more than 300 seconds from the clock.
 */
import type { SiteAuditOrderRow } from "@isagentready/db/Rows";
import type { PaymentEvent } from "@isagentready/db/SiteAudits";
import { decodeJson, type JsonValue } from "@isagentready/scanner/json";
import { parseUri } from "@isagentready/scanner/uri";
import { decodeUtf8 } from "@isagentready/scanner/utf8";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { concat, constantTimeEqual, hex, hmacSha256, utf8 } from "./Crypto.ts";
import { CheckoutUnavailable, InvalidSignature } from "./Errors.ts";
import { SiteAuditSettings } from "./Settings.ts";

/** `@signature_tolerance`: the most seconds between the signed timestamp and the clock. */
export const signatureToleranceSeconds = 300;

/** `@max_body_bytes`: the most bytes of a webhook body. */
export const maxWebhookBodyBytes = 262_144;

/** The most bytes of the `Stripe-Signature` header. */
export const maxSignatureHeaderBytes = 4096;

const brand = "isagentready";
const statementDescriptor = "ISAGENTREADY";

/** A verified Stripe event: its id, its type and its data object, if any. */
export interface StripeEvent {
  readonly id: string;
  readonly type: string;
  readonly object: Readonly<Record<string, JsonValue>> | null;
}

const isRecord = (value: JsonValue | undefined): value is Readonly<Record<string, JsonValue>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

const byteLength = (text: string): number => utf8(text).length;

/** `parse_signature/1`: exactly one `t` with an integer, and at least one `v1`. */
const parseSignatureHeader = (
  header: string,
): { readonly timestamp: number; readonly signatures: ReadonlyArray<string> } | undefined => {
  const parts = Arr.map(Str.split(header, ","), (part) => {
    const index = Str.indexOf("=")(part);
    return Option.isNone(index)
      ? [part]
      : [Str.slice(part, 0, index.value), Str.slice(part, index.value + 1)];
  });
  const timestamps = Arr.flatMap(parts, (part) =>
    part.length === 2 && part[0] === "t" ? [part[1] ?? ""] : [],
  );
  const signatures = Arr.flatMap(parts, (part) =>
    part.length === 2 && part[0] === "v1" ? [part[1] ?? ""] : [],
  );
  const [timestamp] = timestamps;
  if (timestamps.length !== 1 || timestamp === undefined || signatures.length === 0) {
    return undefined;
  }
  // `Integer.parse/1` with nothing after the digits.
  return /^[+-]?\d+$/.test(timestamp)
    ? { timestamp: Number.parseInt(timestamp, 10), signatures }
    : undefined;
};

/** The event shape: an `id` of 1 to 255 bytes and a string `type`. */
/** The JSON object of a UTF-8 body, or `undefined`. */
const objectOf = (body: Uint8Array): Readonly<Record<string, JsonValue>> | undefined => {
  const text = decodeUtf8(body);
  const decoded = text === undefined ? undefined : decodeJson(text);
  return decoded !== undefined && Result.isSuccess(decoded) && isRecord(decoded.success)
    ? decoded.success
    : undefined;
};

/** An event id of 1 to 255 bytes. */
const validEventId = (id: JsonValue | undefined): id is string =>
  typeof id === "string" && byteLength(id) >= 1 && byteLength(id) <= 255;

const eventOf = (body: Uint8Array): StripeEvent | undefined => {
  const decoded = objectOf(body);
  if (decoded === undefined) {
    return undefined;
  }
  const { id, type, data } = decoded;
  if (!validEventId(id) || typeof type !== "string") {
    return undefined;
  }
  const object = isRecord(data) ? data["object"] : undefined;
  return { id, type, object: isRecord(object) ? object : null };
};

const signatureMatches = (
  secrets: ReadonlyArray<Redacted.Redacted<string>>,
  signed: Uint8Array,
  signatures: ReadonlyArray<string>,
): Effect.Effect<boolean> =>
  Effect.map(
    Effect.forEach(
      Arr.filter(secrets, (secret) => Redacted.value(secret) !== ""),
      (secret) => Effect.map(hmacSha256(utf8(Redacted.value(secret)), signed), hex),
    ),
    (expected) =>
      Arr.some(expected, (digest) =>
        Arr.some(signatures, (signature) => constantTimeEqual(signature, digest)),
      ),
  );

/**
 * `verify_event/3`: checks the sizes, the signature over the raw bytes, the
 * timestamp against the clock, and the event shape.
 */
export const verifyStripeEvent = (
  body: Uint8Array,
  header: string,
  secrets: ReadonlyArray<Redacted.Redacted<string>>,
): Effect.Effect<StripeEvent, InvalidSignature> =>
  Effect.gen(function* () {
    if (body.length > maxWebhookBodyBytes || byteLength(header) > maxSignatureHeaderBytes) {
      return yield* new InvalidSignature();
    }
    const parsed = parseSignatureHeader(header);
    if (parsed === undefined) {
      return yield* new InvalidSignature();
    }
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    if (Math.abs(now - parsed.timestamp) > signatureToleranceSeconds) {
      return yield* new InvalidSignature();
    }
    const signed = concat(utf8(`${parsed.timestamp}.`), body);
    if (!(yield* signatureMatches(secrets, signed, parsed.signatures))) {
      return yield* new InvalidSignature();
    }
    const event = eventOf(body);
    return event === undefined ? yield* new InvalidSignature() : event;
  });

/** A paid checkout session that the caller must match against its order. */
export interface PaidSession {
  readonly kind: "paid_session";
  readonly eventId: string;
  /** The session id, or `null` when the object has none. */
  readonly checkoutId: string | null;
  /** The payment intent when it has 1 to 255 bytes, else `null`. */
  readonly paymentIntentId: string | null;
  readonly object: Readonly<Record<string, JsonValue>>;
}

const paidTypes: ReadonlySet<string> = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

const intentOf = (value: JsonValue | undefined): string | null =>
  typeof value === "string" && byteLength(value) >= 1 && byteLength(value) <= 255 ? value : null;

/** `apply_event/1` without the database: what a verified event asks for. */
export const classifyEvent = (event: StripeEvent): PaidSession | PaymentEvent => {
  const object = event.object;
  const ignored: PaymentEvent = { kind: "ignored", eventId: event.id };
  if (object === null) {
    return ignored;
  }
  if (paidTypes.has(event.type)) {
    return object["payment_status"] === "paid" && object["mode"] === "payment"
      ? {
          kind: "paid_session",
          eventId: event.id,
          checkoutId: typeof object["id"] === "string" ? object["id"] : null,
          paymentIntentId: intentOf(object["payment_intent"]),
          object,
        }
      : ignored;
  }
  if (event.type === "checkout.session.expired") {
    return typeof object["id"] === "string"
      ? { kind: "expired", eventId: event.id, checkoutId: object["id"] }
      : ignored;
  }
  if (event.type === "charge.refunded") {
    const intent = intentOf(object["payment_intent"]);
    return intent === null
      ? ignored
      : { kind: "refunded", eventId: event.id, paymentIntentId: intent };
  }
  return ignored;
};

/** `payment_matches?/2`: the session names the order and pays its price. */
export const paymentMatches = (
  order: SiteAuditOrderRow,
  object: Readonly<Record<string, JsonValue>>,
): boolean => {
  const metadata = object["metadata"];
  return (
    object["client_reference_id"] === order.id &&
    isRecord(metadata) &&
    metadata["order_id"] === order.id &&
    object["amount_total"] === order.amount_cents &&
    object["currency"] === order.currency &&
    object["status"] === "complete" &&
    typeof object["payment_intent"] === "string" &&
    object["payment_intent"] !== ""
  );
};

/** `valid_checkout_url?/1`: an https URL on `checkout.stripe.com`, port 443, no user info. */
export const isTrustedCheckoutUrl = (url: string): boolean => {
  const uri = parseUri(url);
  return (
    uri.scheme === "https" &&
    uri.host === "checkout.stripe.com" &&
    uri.userinfo === undefined &&
    (uri.port === undefined || uri.port === 443)
  );
};

/** The order fields that a checkout session needs. */
export type CheckoutOrder = Pick<
  SiteAuditOrderRow,
  "id" | "amount_cents" | "currency" | "max_pages"
>;

/** The supported locales of the return URLs. Another locale becomes `en`. */
export const checkoutLocale = (locale: string): "en" | "nl" => (locale === "nl" ? "nl" : "en");

/** The form of `create/2`: the server purchase snapshot and the return URLs. */
export const checkoutSessionForm = (
  order: CheckoutOrder,
  locale: string,
  baseUrl: string,
  automaticTax: boolean,
): ReadonlyArray<readonly [string, string]> => {
  const language = checkoutLocale(locale);
  const returnUrl = `${baseUrl}/${language}/audits/${order.id}`;
  return [
    ["mode", "payment"],
    ["payment_method_types[0]", "card"],
    ["locale", language],
    ["client_reference_id", order.id],
    ["metadata[brand]", brand],
    ["metadata[order_id]", order.id],
    ["payment_intent_data[metadata][brand]", brand],
    ["payment_intent_data[metadata][order_id]", order.id],
    ["payment_intent_data[statement_descriptor_suffix]", statementDescriptor],
    ["success_url", returnUrl],
    ["cancel_url", returnUrl],
    ["line_items[0][quantity]", "1"],
    ["line_items[0][price_data][currency]", order.currency],
    ["line_items[0][price_data][unit_amount]", String(order.amount_cents)],
    ["line_items[0][price_data][tax_behavior]", "inclusive"],
    [
      "line_items[0][price_data][product_data][name]",
      `Site readiness audit, up to ${order.max_pages} pages`,
    ],
    ["automatic_tax[enabled]", String(automaticTax)],
  ];
};

/** A hosted checkout session. */
export interface CheckoutSession {
  readonly id: string;
  readonly url: string;
}

export interface StripeCheckoutShape {
  /** Creates one idempotent hosted session for an order. */
  readonly create: (
    order: CheckoutOrder,
    locale: string,
  ) => Effect.Effect<CheckoutSession, CheckoutUnavailable>;
}

export class StripeCheckout extends Context.Service<StripeCheckout, StripeCheckoutShape>()(
  "@isagentready/site-audits/StripeCheckout",
) {}

const SessionResponse = Schema.Struct({ id: Schema.String, url: Schema.String });

/**
 * The Stripe API layer on an Effect `HttpClient`. The app supplies the
 * client (for example `FetchHttpClient`). A test supplies a stub client.
 */
export const stripeCheckoutLayer: Layer.Layer<
  StripeCheckout,
  never,
  HttpClient.HttpClient | SiteAuditSettings
> = Layer.effect(
  StripeCheckout,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const settings = yield* SiteAuditSettings;
    const create = (order: CheckoutOrder, locale: string) =>
      Effect.gen(function* () {
        if (settings.stripeSecretKey === null) {
          return yield* new CheckoutUnavailable();
        }
        const request = HttpClientRequest.post("https://api.stripe.com/v1/checkout/sessions").pipe(
          HttpClientRequest.bearerToken(Redacted.value(settings.stripeSecretKey)),
          HttpClientRequest.setHeader("idempotency-key", `site-audit-${order.id}`),
          HttpClientRequest.bodyUrlParams(
            checkoutSessionForm(order, locale, settings.baseUrl, settings.automaticTax),
          ),
        );
        const response = yield* client.execute(request);
        if (response.status !== 200) {
          return yield* new CheckoutUnavailable();
        }
        const session = yield* HttpClientResponse.schemaBodyJson(SessionResponse)(response);
        return isTrustedCheckoutUrl(session.url) ? session : yield* new CheckoutUnavailable();
      }).pipe(
        Effect.mapError(() => new CheckoutUnavailable()),
        Effect.timeoutOrElse({
          duration: "15 seconds",
          orElse: () => Effect.fail(new CheckoutUnavailable()),
        }),
      );
    return { create };
  }),
);
