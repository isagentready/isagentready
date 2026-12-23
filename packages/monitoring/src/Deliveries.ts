/**
 * The delivery of alerts: e-mail, webhook channels and MCP event callbacks.
 * Port of `deliver_email/2` and `deliver_webhook/2` of
 * `Isagentready.Monitoring`, and `Isagentready.Monitoring.Events.Delivery`.
 *
 * Trigger: one queue message per delivery id, from `evaluateRun` and from
 * `recheckOwnership`. The send happens outside the database. A claim in the
 * database (a marker or a lease of 120 seconds) lets one worker send at a
 * time; the finish checks the claim again, so a late worker changes nothing.
 *
 * Retry: every function returns a `DeliveryStep`. `retry` asks the queue
 * for another attempt after `delaySeconds`; `done` acknowledges the message.
 * Each delivery has a cap: 5 attempts for e-mail, 8 for a webhook and for an
 * MCP event. At the cap the delivery becomes `failed`. Elixir leaves a
 * webhook delivery `pending` after its last attempt (a deliberate
 * difference).
 */
import type * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import type * as Result from "effect/Result";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { QueryError } from "@isagentready/db/Errors";
import { type McpDeliveryClaim, McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring, type ResendGuard } from "@isagentready/db/Monitoring";
import type { MonitoredSiteRow, MonitoringAlertRow, MonitoringRunRow } from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { RENEWED_ERROR } from "./Alerts.ts";
import { postSignedWebhook } from "./Channels.ts";
import { alertEmail } from "./Emails.ts";
import { decryptSigningKey } from "./EventSecret.ts";
import { type CallbackFailure, isUnsafeCallback, sendEvent } from "./McpWebhook.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import { Mailer, MonitoringConfig } from "./Services.ts";
import { fieldOf, isoMicros, type JsonObject } from "./Values.ts";
import {
  classifyWebhookResponse,
  EMAIL_MAX_ATTEMPTS,
  retryDelaySeconds,
  WEBHOOK_MAX_ATTEMPTS,
} from "./Webhook.ts";

/** The next step of a delivery message. */
export type DeliveryStep =
  | { readonly kind: "done"; readonly status: "delivered" | "failed" | "skipped" | "final" }
  | { readonly kind: "retry"; readonly delaySeconds: number };

const done = (status: "delivered" | "failed" | "skipped" | "final"): DeliveryStep => ({
  kind: "done",
  status,
});

const retry = (delaySeconds: number): DeliveryStep => ({ kind: "retry", delaySeconds });

/** The most attempts of an MCP event. Port of `@maximum_attempts`. */
export const MCP_MAX_ATTEMPTS = 8;

/**
 * The sweep sends a claimed e-mail or webhook again only in the 23 hours after
 * its alert. A stopped worker can have sent the e-mail. The mail provider knows
 * the idempotency key for 24 hours, so inside this window it sends no second
 * e-mail. The claim checks the window again, because the queue can be late.
 */
export const RESEND_WINDOW_MS = 82_800_000;

/** The guard of a message with `seenAttempts`, or `null` for another message. */
const resendGuard = (attempts: number | undefined): Effect.Effect<ResendGuard | null> =>
  attempts === undefined
    ? Effect.succeed(null)
    : Effect.map(Clock.currentTimeMillis, (now) => ({
        attempts,
        insertedAfter: now - RESEND_WINDOW_MS,
      }));

/**
 * The `seenAttempts` of the message of the next attempt. After an attempt that
 * the sweep gave to a claimed delivery, the next message has the same guard, so
 * it does not send after `RESEND_WINDOW_MS`. The other messages have no guard.
 */
export const nextSeenAttempts = (seenAttempts: number | undefined): number | undefined =>
  seenAttempts === undefined || seenAttempts === 0 ? undefined : seenAttempts + 1;

/** The lease of a claim. A message that meets a live claim waits this long. */
const LEASE_SECONDS = 120;

/**
 * The step when the claim gave nothing: a final delivery ends, a live claim
 * waits. A message of the sweep ends too, because another worker has the row.
 */
const unclaimed = (
  deliveryId: string,
  resend: ResendGuard | null,
): Effect.Effect<DeliveryStep, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (resend !== null) {
      return done("final");
    }
    const row = yield* (yield* Monitoring).getDelivery(deliveryId);
    return Option.isSome(row) && row.value.status === "pending"
      ? retry(LEASE_SECONDS)
      : done("final");
  });

const websiteDomain = (websiteId: string): Effect.Effect<string, QueryError, Scanning> =>
  Effect.gen(function* () {
    const website = yield* (yield* Scanning).getWebsite(websiteId);
    return Option.match(website, { onNone: () => "", onSome: (row) => row.domain });
  });

/**
 * True for the alert of an expired ownership that a new proof restored. Its
 * e-mail asks for a confirmation that the owner already gave. A new proof
 * moves the expiry past the alert, and a later loss does not move it back.
 * It reads the site again, because the proof can come while the e-mail is built.
 */
const isRenewed = (
  alert: Pick<MonitoringAlertRow, "kind" | "payload" | "inserted_at">,
  siteId: string,
): Effect.Effect<boolean, QueryError, Monitoring> =>
  alert.kind === "ownership_lost" && fieldOf(alert.payload, "reason") === "expired"
    ? Effect.map(
        Effect.flatMap(Monitoring, (monitoring) => monitoring.getSite(siteId)),
        Option.exists((site) => (site.ownership_expires_at ?? 0) > alert.inserted_at),
      )
    : Effect.succeed(false);

/**
 * Sends one alert e-mail. Port of `deliver_email/2`: a failed send counts
 * an attempt; the fifth failed attempt is final. The e-mail of an expiry is
 * not sent after a new proof. The check is the last step before the send. A
 * proof that is stored during the send comes too late. `seenAttempts` comes
 * from a message of the sweep (`Jobs.unsentDeliveryMessages`).
 */
export const deliverEmail = (
  deliveryId: string,
  seenAttempts?: number,
): Effect.Effect<DeliveryStep, QueryError, Monitoring | Scanning | Mailer | MonitoringConfig> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const resend = yield* resendGuard(seenAttempts);
    const claim = yield* monitoring.claimDelivery(deliveryId, "email", resend);
    if (Option.isNone(claim)) {
      return yield* unclaimed(deliveryId, resend);
    }
    const { delivery, channel, alert } = claim.value;
    const site = Option.getOrNull(yield* monitoring.getSite(channel.monitored_site_id));
    if (site === null) {
      yield* monitoring.finishDelivery(claim.value, { status: "failed", error: "site_missing" });
      return done("failed");
    }
    const email = yield* alertEmail({
      to: channel.target,
      alert,
      site: { id: site.id, locale: site.locale },
      domain: yield* websiteDomain(site.website_id),
    });
    if (yield* isRenewed(alert, site.id)) {
      yield* monitoring.finishDelivery(claim.value, { status: "failed", error: RENEWED_ERROR });
      return done("skipped");
    }
    const sent = yield* Effect.result(
      (yield* Mailer).send({ ...email, idempotencyKey: delivery.id }),
    );
    if (sent._tag === "Success") {
      yield* monitoring.finishDelivery(claim.value, { status: "delivered" });
      return done("delivered");
    }
    const final = delivery.attempts >= EMAIL_MAX_ATTEMPTS;
    yield* monitoring.finishDelivery(
      claim.value,
      final
        ? { status: "failed", error: "email_delivery_failed" }
        : { status: "retry", error: "email_delivery_failed" },
    );
    return final ? done("failed") : retry(retryDelaySeconds(delivery.attempts, null));
  });

/**
 * Sends one signed webhook through the pinned transport. Port of
 * `deliver_webhook/2`: 2xx delivers, 410 disables the channel, another 4xx
 * fails, 408, 425, 429, 5xx and transport failures retry. `seenAttempts` comes
 * from a message of the sweep.
 */
export const deliverWebhook = (
  deliveryId: string,
  seenAttempts?: number,
): Effect.Effect<DeliveryStep, QueryError, Monitoring | OutboundTransport | MonitoringSecrets> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const resend = yield* resendGuard(seenAttempts);
    const claim = yield* monitoring.claimDelivery(deliveryId, "webhook", resend);
    if (Option.isNone(claim)) {
      return yield* unclaimed(deliveryId, resend);
    }
    const { delivery, channel, alert } = claim.value;
    const response = yield* postSignedWebhook(channel, {
      eventId: alert.id,
      kind: alert.kind,
      payload: alert.payload,
    });
    const outcome = Option.match(response, {
      onNone: () => ({ kind: "retry", retryAfterSeconds: null }) as const,
      onSome: classifyWebhookResponse,
    });
    switch (outcome.kind) {
      case "delivered":
        yield* monitoring.finishDelivery(claim.value, { status: "delivered" });
        return done("delivered");
      case "disable":
        yield* monitoring.finishDelivery(claim.value, {
          status: "failed",
          error: "receiver_gone",
          disableChannel: true,
        });
        return done("failed");
      case "failed":
        yield* monitoring.finishDelivery(claim.value, {
          status: "failed",
          error: "permanent_response",
        });
        return done("failed");
      case "retry": {
        const error = Option.isNone(response) ? "transport_failed" : "retryable_response";
        if (delivery.attempts >= WEBHOOK_MAX_ATTEMPTS) {
          yield* monitoring.finishDelivery(claim.value, { status: "failed", error });
          return done("failed");
        }
        yield* monitoring.finishDelivery(claim.value, { status: "retry", error });
        return retry(retryDelaySeconds(delivery.attempts, outcome.retryAfterSeconds));
      }
    }
  });

/** The keys of a subscription: the current key and an unexpired previous key. Port of `signing_keys/3`. */
const signingKeys = (
  subscription: McpDeliveryClaim["subscription"],
  now: number,
): Effect.Effect<Option.Option<Arr.NonEmptyReadonlyArray<Uint8Array>>, never, MonitoringSecrets> =>
  Effect.gen(function* () {
    const ring = (yield* MonitoringSecrets).eventSecretKeys;
    const current = yield* Effect.option(decryptSigningKey(ring, subscription.secret_ciphertext));
    const previousCiphertext =
      subscription.previous_secret_expires_at !== null &&
      subscription.previous_secret_expires_at > now
        ? subscription.previous_secret_ciphertext
        : null;
    if (previousCiphertext === null) {
      return Option.map(current, (key): Arr.NonEmptyReadonlyArray<Uint8Array> => [key]);
    }
    const previous = yield* Effect.option(decryptSigningKey(ring, previousCiphertext));
    return Option.zipWith(current, previous, (key, old): Arr.NonEmptyReadonlyArray<Uint8Array> => [
      key,
      old,
    ]);
  });

const isTransientStatus = (status: number): boolean =>
  status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);

/** The final status of a send, or `null` when the send may retry. Port of `finalize_response/4`. */
const mcpSendStatus = (
  sent: Result.Result<{ readonly status: number }, CallbackFailure>,
): "delivered" | "failed" | null => {
  if (sent._tag === "Failure") {
    return isUnsafeCallback(sent.failure) ? "failed" : null;
  }
  if (sent.success.status >= 200 && sent.success.status <= 299) {
    return "delivered";
  }
  return isTransientStatus(sent.success.status) ? null : "failed";
};

/** The event envelope of an alert. Port of `event/3`. */
const mcpEvent = (
  claim: McpDeliveryClaim,
  site: MonitoredSiteRow,
  run: MonitoringRunRow,
): Effect.Effect<
  { readonly eventId: string } & JsonObject,
  QueryError,
  Scanning | MonitoringConfig
> =>
  Effect.gen(function* () {
    const config = yield* MonitoringConfig;
    const domain = encodeURIComponent(yield* websiteDomain(site.website_id));
    return {
      eventId: claim.alert.id,
      name: claim.subscription.event_name,
      timestamp: isoMicros(claim.alert.inserted_at),
      data: {
        site_id: site.id,
        run_id: claim.alert.run_id,
        conclusion: run.conclusion ?? "",
        severity: run.severity ?? "",
        report_url: `${config.baseUrl}/${site.locale}/scan/${domain}`,
      },
      cursor: null,
    };
  });

/** The site and the run of a claimed event, when the alert belongs to the subscription. */
const mcpTarget = (
  claim: McpDeliveryClaim,
): Effect.Effect<
  { readonly site: MonitoredSiteRow; readonly run: MonitoringRunRow } | null,
  QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const siteId = claim.subscription.monitored_site_id;
    const site = Option.getOrNull(yield* monitoring.getSite(siteId));
    const run = Option.getOrNull(yield* monitoring.getRun(siteId, claim.alert.run_id));
    return site !== null && run !== null && eventMatches(claim, run) ? { site, run } : null;
  });

/** True when the alert belongs to the subscription. Port of `authorized?/4` beyond the claim. */
const eventMatches = (
  claim: McpDeliveryClaim,
  run: { readonly monitored_site_id: string } | null,
): boolean =>
  run !== null &&
  run.monitored_site_id === claim.subscription.monitored_site_id &&
  claim.subscription.event_name === `monitoring.${claim.alert.kind}` &&
  claim.alert.inserted_at >= claim.subscription.activated_at;

/** The step when the claim of an MCP event gave nothing. The rules are those of `unclaimed`. */
const unclaimedEvent = (input: {
  readonly deliveryId: string;
  readonly updatedAt?: number | undefined;
}): Effect.Effect<DeliveryStep, QueryError, McpEvents> =>
  Effect.gen(function* () {
    if (input.updatedAt !== undefined) {
      return done("final");
    }
    const row = yield* (yield* McpEvents).getDelivery(input.deliveryId);
    return Option.exists(row, (delivery) => delivery.status === "pending")
      ? retry(LEASE_SECONDS)
      : done("final");
  });

/**
 * Sends one MCP event. Port of `Events.Delivery.deliver/2`. The claim skips
 * a subscription that may no longer receive events; this function also
 * skips an alert of another site, another event name, or an alert from
 * before the subscription. `attempt` is the attempt number of the queue
 * message (1 for the first). The last attempt is final before the send, so no
 * worker sends after it. The row stores no attempt count. When the queue repeats
 * an attempt after a worker stopped, the receiver can get more than
 * `MCP_MAX_ATTEMPTS` requests. `updatedAt` comes from a message of the sweep.
 */
export const deliverMcpEvent = (input: {
  readonly deliveryId: string;
  readonly attempt: number;
  readonly updatedAt?: number | undefined;
}): Effect.Effect<
  DeliveryStep,
  QueryError,
  McpEvents | Monitoring | Scanning | OutboundTransport | MonitoringSecrets | MonitoringConfig
> =>
  Effect.gen(function* () {
    const events = yield* McpEvents;
    const claimed = yield* events.claimDelivery(input.deliveryId, {
      last: input.attempt >= MCP_MAX_ATTEMPTS,
      updatedAt: input.updatedAt,
    });
    if (Option.isNone(claimed)) {
      return yield* unclaimedEvent(input);
    }
    const claim = claimed.value;
    const target = yield* mcpTarget(claim);
    if (target === null) {
      yield* events.finishDelivery(claim, "skipped");
      return done("skipped");
    }
    const { site, run } = target;
    const keys = yield* signingKeys(claim.subscription, yield* Clock.currentTimeMillis);
    if (Option.isNone(keys)) {
      // A key that does not decrypt revokes the subscription.
      yield* events.finishDelivery(claim, "failed", { revokeSubscription: true });
      return done("failed");
    }
    const sent = yield* Effect.result(
      sendEvent({
        url: claim.subscription.callback_url,
        subscriptionId: claim.subscription.id,
        keys: keys.value,
        event: yield* mcpEvent(claim, site, run),
      }),
    );
    const status = mcpSendStatus(sent) ?? (input.attempt >= MCP_MAX_ATTEMPTS ? "failed" : null);
    yield* events.finishDelivery(claim, status ?? "pending");
    return status === null ? retry(retryDelaySeconds(input.attempt, null)) : done(status);
  });
