/**
 * The `Mailer` of the Worker: the Resend API over an HTTP client.
 *
 * - One `POST https://api.resend.com/emails` per e-mail, with a timeout of
 *   15 seconds.
 * - The mailer refuses control characters in the recipient, sender, or subject.
 * - It also refuses fields over their byte limits and fails with `rejected` before any request.
 * - Each request uses the caller's idempotency key or a hash of the JSON body.
 * - A 2xx answer must hold the `id` of the e-mail.
 * - Status 429 fails with `rate_limited`, and timeouts fail with `timeout`.
 * - Status 5xx, transport errors, duplicate keys, and a missing API key fail with `unavailable`.
 * - Any other status fails with `rejected` and does not retry.
 *
 * No log line holds an address, a subject or the key.
 */
import { Mailer, MailFailed, type OutgoingEmail } from "@isagentready/mail/Mailer";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** The time limit of one send, as the Swoosh adapter of Elixir. */
const MAIL_TIMEOUT_MS = 15_000;

/** The length limits of the fields, in UTF-8 bytes. */
const LIMITS = {
  address: 320,
  name: 200,
  subject: 998,
  body: 262_144,
  idempotencyKey: 256,
} as const;

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/** True when a header value is safe: no control character and within the limit. */
const safeHeader = (value: string, limit: number): boolean =>
  !/\p{Cc}/u.test(value) && bytes(value) <= limit;

const validUnsubscribeHeaders = (headers: OutgoingEmail["headers"]): boolean => {
  if (headers === undefined) return true;
  const link = headers["List-Unsubscribe"];
  return (
    headers["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click" &&
    safeHeader(link, 998) &&
    /^<https:\/\/[^\s<>]+>$/u.test(link) &&
    URL.canParse(Str.slice(1, -1)(link))
  );
};

/** True when each field of the e-mail is safe to send. */
const validEmail = (email: OutgoingEmail): boolean =>
  validUnsubscribeHeaders(email.headers) &&
  safeHeader(email.to, LIMITS.address) &&
  safeHeader(email.from.address, LIMITS.address) &&
  safeHeader(email.from.name, LIMITS.name) &&
  safeHeader(email.subject, LIMITS.subject) &&
  (email.idempotencyKey === undefined || safeHeader(email.idempotencyKey, LIMITS.idempotencyKey)) &&
  bytes(email.text) <= LIMITS.body &&
  bytes(email.html) <= LIMITS.body;

const hex = (digest: ArrayBuffer): string =>
  Arr.join(
    Arr.map(Arr.fromIterable(new Uint8Array(digest)), (byte) =>
      Str.padStart(2, "0")(byte.toString(16)),
    ),
    "",
  );

const messageBody = (email: OutgoingEmail): HttpBody.Uint8Array =>
  HttpBody.jsonUnsafe({
    from: `${email.from.name} <${email.from.address}>`,
    to: [email.to],
    subject: email.subject,
    text: email.text,
    html: email.html,
    ...(email.headers === undefined
      ? {}
      : {
          headers: {
            "List-Unsubscribe": email.headers["List-Unsubscribe"],
            "List-Unsubscribe-Post": email.headers["List-Unsubscribe-Post"],
          },
        }),
  });

const bodyKey = (body: HttpBody.Uint8Array): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", body.body.slice())),
    (digest) => `message-${hex(digest)}`,
  );

/** The answer of an accepted e-mail. */
const Accepted = Schema.Struct({ id: Schema.String.check(Schema.isMinLength(1)) });

/** The error answer of Resend; only `name` matters. */
const ResendError = Schema.Struct({ name: Schema.String });

const decodeAccepted = Schema.decodeUnknownOption(Schema.fromJsonString(Accepted));
const decodeError = Schema.decodeUnknownOption(Schema.fromJsonString(ResendError));

/** The reason of a failed status. */
const failureReason = (status: number, body: string): MailFailed["reason"] => {
  if (status === 429) {
    return "rate_limited";
  }
  if (status >= 500) {
    return "unavailable";
  }
  // Another request with the same key still runs; a later attempt gets its answer.
  const name = Option.map(decodeError(body), (error) => error.name);
  return status === 409 && Option.contains(name, "concurrent_idempotent_requests")
    ? "unavailable"
    : "rejected";
};

const requestOf = (
  body: HttpBody.Uint8Array,
  key: Redacted.Redacted<string>,
  idempotencyKey: string,
) =>
  HttpClientRequest.post(RESEND_ENDPOINT).pipe(
    HttpClientRequest.bearerToken(Redacted.value(key)),
    HttpClientRequest.setHeader("idempotency-key", idempotencyKey),
    HttpClientRequest.setBody(body),
  );

const send = (
  email: OutgoingEmail,
  apiKey: Option.Option<Redacted.Redacted<string>>,
): Effect.Effect<void, MailFailed, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    if (Option.isNone(apiKey)) {
      // A configuration failure: a later attempt can succeed after a deploy with the key.
      yield* Effect.logError("Monitoring mail not sent: RESEND_API_KEY is not set");
      return yield* new MailFailed({ reason: "unavailable" });
    }
    if (!validEmail(email)) {
      return yield* new MailFailed({ reason: "rejected" });
    }
    const client = yield* HttpClient.HttpClient;
    const unavailable = new MailFailed({ reason: "unavailable" });
    const payload = messageBody(email);
    const idempotencyKey = email.idempotencyKey ?? (yield* bodyKey(payload));
    const response = yield* client
      .execute(requestOf(payload, apiKey.value, idempotencyKey))
      .pipe(Effect.mapError(() => unavailable));
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    if (response.status < 200 || response.status > 299) {
      return yield* new MailFailed({ reason: failureReason(response.status, body) });
    }
    // A 2xx answer without an id is not the answer of the Resend API (for
    // example a proxy page). The e-mail may or may not be out. A retry is
    // safe, because each e-mail has an idempotency key: `unavailable`.
    if (Option.isNone(decodeAccepted(body))) {
      return yield* unavailable;
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: MAIL_TIMEOUT_MS,
      orElse: () => Effect.fail(new MailFailed({ reason: "timeout" })),
    }),
  );

/** The mailer on an HTTP client, with the API key of the Worker secret `RESEND_API_KEY`. */
export const resendMailerLayer = (
  apiKey: Option.Option<Redacted.Redacted<string>>,
): Layer.Layer<Mailer, never, HttpClient.HttpClient> =>
  Layer.effect(
    Mailer,
    Effect.map(Effect.context<HttpClient.HttpClient>(), (context) =>
      Mailer.of({ send: (email) => send(email, apiKey).pipe(Effect.provideContext(context)) }),
    ),
  );
