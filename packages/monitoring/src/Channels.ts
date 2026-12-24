/**
 * Notification channels, the e-mail channel confirmation and the
 * management-token recovery. Port of `create_channel/3`,
 * `rotate_webhook_secret/3`, `delete_channel/2`, `verify_email_channel/1`,
 * `request_recovery/1`, `confirm_recovery/1` and `deliver_channel_email/2`
 * of `Isagentready.Monitoring`.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { parseEmailAddress } from "@isagentready/email-address";
import type { QueryError } from "@isagentready/db/Errors";
import { type CreatedChannel, Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type {
  MonitoredSiteRow,
  MonitoringChannelRow,
  MonitoringOutboxRow,
} from "@isagentready/db/Rows";
import { OutboundTransport, type TransportResponse } from "@isagentready/outbound-transport";
import { actorTarget, authorizationStatements, type SiteActor } from "./Actors.ts";
import { channelVerificationEmail, recoveryEmail } from "./Emails.ts";
import {
  AccessDenied,
  InvalidInput,
  type LimitUnavailable,
  NotFound,
  orNotFound,
  type RateLimited,
  StateConflict,
} from "./Errors.ts";
import { alertsUpdatedEvent } from "./EventData.ts";
import { preparedVerificationEmail } from "./Confirmation.ts";
import { deriveChallenge } from "./Ownership.ts";
import { type OutboxItem, outboxItem, sendOnce } from "./Outbox.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import {
  ConfirmationLimiter,
  type ConfirmationUnit,
  Mailer,
  type MailFailed,
  MonitoringConfig,
  type OutgoingEmail,
  Throttle,
} from "./Services.ts";
import { hasCurrentOwnership, isUuid } from "./Sites.ts";
import { issueToken, signLink, verifyLink } from "./Tokens.ts";
import { encodedChannelSecret, sendSignedWebhook } from "./Webhook.ts";

/** A confirmation link of an e-mail channel stays valid one day. Port of `max_age: 86_400`. */
export const CHANNEL_LINK_LIFETIME_MS = 86_400_000;

/** A recovery link stays valid 30 minutes. Port of `max_age: 1800`. */
export const RECOVERY_LINK_LIFETIME_MS = 1_800_000;

/** A second recovery e-mail for a site waits this long. Port of `@recovery_email_dedup_seconds`. */
export const RECOVERY_DEDUP_MS = 300_000;

const MAX_TARGET_LENGTH = 2048;

/**
 * A queue message for a channel e-mail. It holds no token: the sender signs
 * the link before it contacts the provider.
 */
export interface ChannelEmailMessage {
  readonly purpose: "verification" | "recovery";
  readonly siteId: string;
  readonly channelId: string;
  /** The `updated_at` of the channel at the enqueue. A changed channel gets no mail. */
  readonly channelUpdatedAt: number;
  /** The `ownership_token_version` at the enqueue. A recovered site gets no stale mail. */
  readonly ownershipTokenVersion: number;
  /** The outbox row of a confirmation e-mail. A recovery e-mail has none. */
  readonly outboxId: string | null;
}

/** The kind and the request id of a channel request. */
const channelRequest = (params: {
  readonly request_id: string;
  readonly kind: string;
}): Effect.Effect<
  { readonly kind: "email" | "webhook"; readonly requestId: string },
  InvalidInput
> => {
  if (!isUuid(params.request_id)) {
    return Effect.fail(new InvalidInput({ field: "request_id", code: "invalid" }));
  }
  return params.kind === "email" || params.kind === "webhook"
    ? Effect.succeed({ kind: params.kind, requestId: params.request_id })
    : Effect.fail(new InvalidInput({ field: "kind", code: "invalid" }));
};

/**
 * The stored target, and the key of the mailbox that gets a confirmation
 * e-mail: an address, or a checked webhook URL without a mailbox.
 */
const channelTarget = (
  kind: "email" | "webhook",
  target: string,
): Effect.Effect<
  { readonly target: string; readonly emailKey: string | null },
  InvalidInput,
  OutboundTransport | MonitoringConfig
> =>
  kind === "email"
    ? Effect.mapBoth(Effect.fromResult(parseEmailAddress(target)), {
        onSuccess: (address) => ({ target: address.entered, emailKey: address.key }),
        onFailure: () => new InvalidInput({ field: "target", code: "invalid_email" }),
      })
    : Effect.map(validateWebhookTarget(target), (url) => ({ target: url, emailKey: null }));

/** Takes a unit for the confirmation e-mail of a channel. A webhook channel sends none. */
const takeConfirmation = (
  siteId: string,
  emailKey: string | null,
): Effect.Effect<ConfirmationUnit, RateLimited | LimitUnavailable, ConfirmationLimiter> =>
  emailKey === null
    ? Effect.succeed({ giveBack: Effect.void })
    : Effect.flatMap(Effect.service(ConfirmationLimiter), (limiter) =>
        limiter.take({ siteId, emailKey }),
      );

const ChannelParams = Schema.Struct({
  request_id: Schema.String.check(Schema.isMaxLength(64)),
  kind: Schema.String.check(Schema.isMaxLength(16)),
  target: Schema.String.check(Schema.isMaxLength(MAX_TARGET_LENGTH)),
});

/** The checks of a webhook URL. Port of `validate_channel_target/4` for a webhook. */
const validateWebhookTarget = (
  target: string,
): Effect.Effect<string, InvalidInput, OutboundTransport | MonitoringConfig> =>
  Effect.gen(function* () {
    const trimmed = Str.trim(target);
    const config = yield* MonitoringConfig;
    if (!URL.canParse(trimmed)) {
      return yield* new InvalidInput({ field: "target", code: "invalid_url" });
    }
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && !config.allowHttpWebhooks) {
      return yield* new InvalidInput({ field: "target", code: "not_https" });
    }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === "") {
      return yield* new InvalidInput({ field: "target", code: "invalid_url" });
    }
    const transport = yield* OutboundTransport;
    yield* Effect.mapError(
      transport.validateUrl(trimmed),
      () => new InvalidInput({ field: "target", code: "not_allowed" }),
    );
    return trimmed;
  });

/**
 * Sends one signed event to a webhook channel through the pinned transport.
 * `None` is a transport failure (a refused address, a timeout).
 */
export const postSignedWebhook = (
  channel: MonitoringChannelRow,
  event: { readonly eventId: string; readonly kind: string; readonly payload: unknown },
): Effect.Effect<Option.Option<TransportResponse>, never, OutboundTransport | MonitoringSecrets> =>
  Effect.flatMap(Effect.service(MonitoringSecrets), (secrets) =>
    sendSignedWebhook(secrets.webhookKey, channel, event),
  );

/**
 * Sends the signed verification event to a pending webhook channel and
 * records a 2xx (verified) or a 410 (disabled) answer. Any other answer
 * leaves the channel pending. Port of `verify_webhook_channel/3`.
 */
export const verifyWebhookChannel = (
  channel: MonitoringChannelRow,
): Effect.Effect<
  MonitoringChannelRow,
  QueryError,
  Monitoring | OutboundTransport | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const response = yield* postSignedWebhook(channel, {
      eventId: channel.id,
      kind: "verification",
      payload: { channel_id: channel.id },
    });
    const status = Option.map(response, (answer) => answer.status);
    const outcome = Option.flatMap(status, (code) =>
      code >= 200 && code <= 299
        ? Option.some("verified" as const)
        : code === 410
          ? Option.some("disabled" as const)
          : Option.none(),
    );
    if (Option.isNone(outcome)) {
      return channel;
    }
    const monitoring = yield* Monitoring;
    const settled = yield* monitoring.settleWebhookChannel(
      channel.id,
      channel.secret_version,
      outcome.value,
    );
    return Option.getOrElse(settled, () => channel);
  });

/** The result of `createChannel`. */
export interface CreatedChannelResult {
  readonly channel: MonitoringChannelRow;
  /** The webhook secret, once, for the request that created a webhook channel. */
  readonly webhookSecret: string | null;
  /** A queue message for the confirmation e-mail of a new e-mail channel. */
  readonly email: ChannelEmailMessage | null;
}

/**
 * Creates a channel under the limit of 10, idempotent by request id. A new
 * webhook channel gets its secret and a signed verification request; a new
 * e-mail channel gets a confirmation e-mail. Port of `create_channel/3`
 * (`manage`). A new e-mail channel takes a unit of `ConfirmationLimiter`
 * before the write, so a refused request stores no channel.
 */
export const createChannel = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly body: unknown;
}): Effect.Effect<
  CreatedChannelResult,
  InvalidInput | StateConflict | NotFound | RateLimited | LimitUnavailable | QueryError,
  | Monitoring
  | MonitoringAccess
  | OutboundTransport
  | MonitoringSecrets
  | MonitoringConfig
  | ConfirmationLimiter
> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    const params = Schema.decodeUnknownOption(ChannelParams)(input.body);
    if (Option.isNone(params)) {
      return yield* new InvalidInput({ field: "params", code: "invalid_params" });
    }
    const { kind, requestId } = yield* channelRequest(params.value);
    const monitoring = yield* Monitoring;
    const site = yield* orNotFound(monitoring.getSite(input.siteId));
    // Port of the order of `create_channel/3`: a known request id gives its
    // channel before any other check.
    const existing = Arr.findFirst(
      yield* monitoring.channels(site.id),
      (channel) => channel.request_id === requestId,
    );
    if (Option.isSome(existing)) {
      return { channel: existing.value, webhookSecret: null, email: null };
    }
    const now = yield* Clock.currentTimeMillis;
    if (site.status !== "verified" || !hasCurrentOwnership(site, now)) {
      return yield* new InvalidInput({
        field: "monitored_site_id",
        code: "ownership_not_verified",
      });
    }
    const { target, emailKey } = yield* channelTarget(kind, params.value.target);
    const event = yield* alertsUpdatedEvent({ id: requestId, kind, target }, "added");
    const authorization = yield* authorizationStatements(input.actor, "manage", now);
    const unit = yield* takeConfirmation(site.id, emailKey);
    const created = yield* monitoring
      .createChannel({
        siteId: site.id,
        requestId,
        kind,
        target,
        accessManaged: false,
        event: { ...event, occurredAt: now },
        authorization,
      })
      .pipe(
        // These failures store no channel. After another failure the row can
        // exist, and the outbox then sends its e-mail.
        Effect.catchTags({
          "@isagentready/db/BatchConflict": () =>
            Effect.andThen(
              unit.giveBack,
              Effect.fail(new StateConflict({ reason: "channel_limit_exceeded" })),
            ),
          "@isagentready/email-address/InvalidEmailAddress": () =>
            Effect.andThen(
              unit.giveBack,
              Effect.fail(new InvalidInput({ field: "target", code: "invalid_email" })),
            ),
        }),
      );
    if (!created.created) {
      yield* unit.giveBack;
    }
    return yield* createdResult(created, site);
  });

/** The answer of a created channel: the webhook secret and its check, or the confirmation message. */
const createdResult = (
  created: CreatedChannel,
  site: MonitoredSiteRow,
): Effect.Effect<
  CreatedChannelResult,
  QueryError,
  Monitoring | OutboundTransport | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const { created: isNew, outboxId, ...channel } = created;
    if (!isNew) {
      return { channel, webhookSecret: null, email: null };
    }
    if (channel.kind === "webhook") {
      const secrets = yield* MonitoringSecrets;
      const webhookSecret = yield* encodedChannelSecret(secrets.webhookKey, channel);
      return { channel: yield* verifyWebhookChannel(channel), webhookSecret, email: null };
    }
    return {
      channel,
      webhookSecret: null,
      email: {
        purpose: "verification",
        siteId: site.id,
        channelId: channel.id,
        channelUpdatedAt: channel.updated_at,
        ownershipTokenVersion: site.ownership_token_version,
        outboxId,
      },
    };
  });

/**
 * Moves a webhook channel to its next secret, returns the secret once, and
 * sends a signed verification request. Port of `rotate_webhook_secret/3`.
 */
export const rotateWebhookSecret = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly channelId: unknown;
}): Effect.Effect<
  { readonly channel: MonitoringChannelRow; readonly webhookSecret: string },
  NotFound | QueryError,
  Monitoring | MonitoringAccess | OutboundTransport | MonitoringSecrets
> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    if (!isUuid(input.channelId)) {
      return yield* new NotFound();
    }
    const monitoring = yield* Monitoring;
    const now = yield* Clock.currentTimeMillis;
    const authorization = yield* authorizationStatements(input.actor, "manage", now);
    const bumped = yield* monitoring
      .bumpSecretVersion(input.siteId, input.channelId, authorization)
      .pipe(Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.succeedNone));
    if (Option.isNone(bumped)) {
      return yield* new NotFound();
    }
    const secrets = yield* MonitoringSecrets;
    const webhookSecret = yield* encodedChannelSecret(secrets.webhookKey, bumped.value);
    return { channel: yield* verifyWebhookChannel(bumped.value), webhookSecret };
  });

/** Deletes a channel of the site and records the event. Port of `delete_channel/2`. */
export const deleteChannel = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly channelId: unknown;
}): Effect.Effect<void, NotFound | QueryError, Monitoring | MonitoringAccess> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    if (!isUuid(input.channelId)) {
      return yield* new NotFound();
    }
    const channelId = input.channelId;
    const monitoring = yield* Monitoring;
    const channel = Arr.findFirst(
      yield* monitoring.channels(input.siteId),
      (candidate) => candidate.id === channelId,
    );
    if (Option.isNone(channel)) {
      return yield* new NotFound();
    }
    const now = yield* Clock.currentTimeMillis;
    const event = yield* alertsUpdatedEvent(
      { id: channel.value.request_id, kind: channel.value.kind, target: channel.value.target },
      "removed",
    );
    const authorization = yield* authorizationStatements(input.actor, "manage", now);
    yield* monitoring
      .deleteChannel(input.siteId, channelId, { ...event, occurredAt: now }, authorization)
      .pipe(Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.fail(new NotFound())));
  });

const linkSubject = (siteId: string, channelId: string): string => `${siteId}/${channelId}`;

/**
 * Confirms an e-mail channel from its signed link. A confirmed channel
 * stays confirmed. Port of `verify_email_channel/1`.
 */
export const verifyEmailChannel = (
  token: unknown,
): Effect.Effect<MonitoringChannelRow, AccessDenied | QueryError, Monitoring | MonitoringSecrets> =>
  Effect.gen(function* () {
    const secrets = yield* MonitoringSecrets;
    const now = yield* Clock.currentTimeMillis;
    const denied = new AccessDenied({ reason: "invalid_or_expired" });
    const claims = yield* verifyLink(secrets.linkKeys, "channel_verification", token, now);
    if (Option.isNone(claims)) {
      return yield* denied;
    }
    const parts = Str.split("/")(claims.value.subject);
    const siteId = parts[0] ?? "";
    const channelId = parts[1] ?? "";
    const monitoring = yield* Monitoring;
    const verified = yield* monitoring.verifyChannel(channelId, claims.value.version);
    if (Option.isSome(verified) && verified.value.monitored_site_id === siteId) {
      return verified.value;
    }
    const channel = Arr.findFirst(
      yield* monitoring.channels(siteId),
      (candidate) => candidate.id === channelId && candidate.kind === "email",
    );
    return Option.isSome(channel) && channel.value.status === "verified"
      ? channel.value
      : yield* denied;
  });

/**
 * The verified e-mail channel that gets a token recovery. The access-managed
 * channel comes first. A site with an access e-mail uses only the channel of
 * that address. A site without an access e-mail falls back to its oldest
 * verified e-mail channel.
 */
const recoveryChannel = (
  accessEmailKey: string | null,
  channels: ReadonlyArray<MonitoringChannelRow>,
): Option.Option<MonitoringChannelRow> => {
  const verifiedEmails = Arr.filter(
    channels,
    (candidate) => candidate.kind === "email" && candidate.status === "verified",
  );
  const access = Arr.findFirst(
    verifiedEmails,
    (candidate) => candidate.access_managed || candidate.target_key === accessEmailKey,
  );
  return accessEmailKey === null ? Option.orElse(access, () => Arr.head(verifiedEmails)) : access;
};

/**
 * Asks for a management-token recovery. The answer is the same for every
 * site id: only a verified site with a current ownership and a verified
 * e-mail channel gets a queue message, at most once per 5 minutes. Port of
 * `request_recovery/1`.
 */
export const requestRecovery = (
  siteId: unknown,
): Effect.Effect<ChannelEmailMessage | null, QueryError, Monitoring | Throttle> =>
  Effect.gen(function* () {
    if (!isUuid(siteId)) {
      return null;
    }
    const monitoring = yield* Monitoring;
    const site = Option.getOrNull(yield* monitoring.getSite(siteId));
    const now = yield* Clock.currentTimeMillis;
    if (site === null || site.status !== "verified" || !hasCurrentOwnership(site, now)) {
      return null;
    }
    const channel = recoveryChannel(site.access_email_key, yield* monitoring.channels(site.id));
    if (Option.isNone(channel)) {
      return null;
    }
    const throttle = yield* Throttle;
    const admitted = yield* throttle.admit(
      `monitoring-recovery:${site.id}:${channel.value.id}:${channel.value.updated_at}:${site.ownership_token_version}`,
      RECOVERY_DEDUP_MS,
    );
    return admitted
      ? {
          purpose: "recovery",
          siteId: site.id,
          channelId: channel.value.id,
          channelUpdatedAt: channel.value.updated_at,
          ownershipTokenVersion: site.ownership_token_version,
          outboxId: null,
        }
      : null;
  });

/**
 * Replaces the management token from a signed recovery link. The link
 * carries the token version, so it works once. A site without a stored
 * proof gets the file proof with the challenge of the old version. Port of
 * `confirm_recovery/1` and `recovery_credential_attrs/3`.
 */
export const confirmRecovery = (
  token: unknown,
): Effect.Effect<
  { readonly site: MonitoredSiteRow; readonly managementToken: string },
  AccessDenied | QueryError,
  Monitoring | MonitoringSecrets | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const secrets = yield* MonitoringSecrets;
    const now = yield* Clock.currentTimeMillis;
    const denied = new AccessDenied({ reason: "invalid_or_expired" });
    const claims = yield* verifyLink(secrets.linkKeys, "recovery", token, now);
    if (Option.isNone(claims)) {
      return yield* denied;
    }
    const monitoring = yield* Monitoring;
    const site = Option.getOrNull(yield* monitoring.getSite(claims.value.subject));
    if (
      site === null ||
      site.status !== "verified" ||
      site.ownership_token_version !== claims.value.version ||
      !hasCurrentOwnership(site, now)
    ) {
      return yield* denied;
    }
    const management = yield* issueToken("management");
    const proof =
      site.ownership_method === null && site.ownership_challenge === null
        ? {
            ownership_method: "file" as const,
            ownership_challenge: yield* deriveChallenge(secrets.challengeKey, {
              kind: "site",
              id: site.id,
              version: site.ownership_token_version,
            }),
          }
        : {};
    const updated = yield* monitoring
      .confirmRecovery(site, claims.value.version, {
        management_token_digest: management.digest,
        ownership_token_version: claims.value.version + 1,
        ...proof,
      })
      .pipe(Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.fail(denied)));
    return { site: updated, managementToken: management.raw };
  });

/** The site and the channel of a message while its snapshot is current, or `null`. */
const currentChannel = (
  message: ChannelEmailMessage,
  now: number,
): Effect.Effect<
  { readonly site: MonitoredSiteRow; readonly channel: MonitoringChannelRow } | null,
  QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const site = Option.getOrNull(yield* monitoring.getSite(message.siteId));
    if (
      site === null ||
      site.ownership_token_version !== message.ownershipTokenVersion ||
      !hasCurrentOwnership(site, now)
    ) {
      return null;
    }
    const channel = Option.getOrNull(
      Arr.findFirst(
        yield* monitoring.channels(site.id),
        (candidate) => candidate.id === message.channelId,
      ),
    );
    return channel !== null &&
      channel.kind === "email" &&
      channel.updated_at === message.channelUpdatedAt
      ? { site, channel }
      : null;
  });

/** The e-mail of a message with a new signed link, or `null` for a channel in another state. */
const channelEmail = (
  purpose: ChannelEmailMessage["purpose"],
  site: MonitoredSiteRow,
  channel: MonitoringChannelRow,
  now: number,
): Effect.Effect<OutgoingEmail | null, never, MonitoringSecrets | MonitoringConfig> =>
  Effect.gen(function* () {
    const ring = (yield* MonitoringSecrets).linkKeys;
    if (purpose === "verification" && channel.status === "pending") {
      const token = yield* signLink(ring, {
        purpose: "channel_verification",
        subject: linkSubject(site.id, channel.id),
        version: channel.secret_version,
        expiresAt: now + CHANNEL_LINK_LIFETIME_MS,
      });
      return yield* channelVerificationEmail({ to: channel.target, locale: site.locale, token });
    }
    if (purpose === "recovery" && channel.status === "verified") {
      const token = yield* signLink(ring, {
        purpose: "recovery",
        subject: site.id,
        version: site.ownership_token_version,
        expiresAt: now + RECOVERY_LINK_LIFETIME_MS,
      });
      return yield* recoveryEmail({ to: channel.target, locale: site.locale, token });
    }
    return null;
  });

/**
 * Sends a channel e-mail while its snapshot is current: the channel and the
 * token version are unchanged and the ownership is current. A stale message
 * sends nothing and succeeds. A recovery that keeps the channels moves the
 * outbox row of a confirmation to the new token version, so that the message
 * stays current. Port of `deliver_channel_email/2`.
 *
 * Trigger: a queue message. Retry: a provider failure fails the effect, and
 * the queue retries it at most 3 times (`ChannelEmailJob`, `max_attempts: 3`).
 * The outbox retains the original confirmation until its link expires.
 */
export const deliverChannelEmail = (
  message: ChannelEmailMessage,
): Effect.Effect<
  "sent" | "stale" | "skipped",
  MailFailed | QueryError,
  Monitoring | Mailer | MonitoringSecrets | MonitoringConfig
> =>
  message.outboxId === null
    ? channelEmailSend(message)
    : sendOnce(message.outboxId, confirmationSend);

/** The confirmation e-mail of a claimed outbox row, or `null` when the row is stale. */
const confirmationEmail = (
  row: MonitoringOutboxRow,
  item: Extract<OutboxItem, { readonly kind: "channel_email" }>,
): Effect.Effect<
  OutgoingEmail | null,
  QueryError,
  Monitoring | MonitoringSecrets | MonitoringConfig
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const current = yield* currentChannel({ ...item, purpose: "verification" }, now);
    if (current === null || current.channel.status !== "pending") {
      return null;
    }
    return yield* preparedVerificationEmail({
      row,
      channel: current.channel,
      locale: current.site.locale,
      subject: linkSubject(current.site.id, current.channel.id),
      now,
      lifetime: CHANNEL_LINK_LIFETIME_MS,
    });
  });

/**
 * Sends the confirmation of a claimed row, or ends a stale row. A recovery
 * that keeps the channels can move the row to the new token version after the
 * read. The row then stays open, and the sender decides again.
 */
const confirmationSend = (
  row: MonitoringOutboxRow,
): Effect.Effect<
  "sent" | "stale",
  MailFailed | QueryError,
  Monitoring | Mailer | MonitoringSecrets | MonitoringConfig
> =>
  Effect.gen(function* () {
    const item = outboxItem(row);
    if (item?.kind !== "channel_email") {
      return "stale" as const;
    }
    const email = yield* confirmationEmail(row, item);
    if (email !== null) {
      yield* (yield* Mailer).send(email);
      return "sent" as const;
    }
    const monitoring = yield* Monitoring;
    const moved = yield* monitoring.retireOutbox(row, item.ownershipTokenVersion);
    const next = Option.isSome(moved) ? outboxItem(moved.value) : null;
    // Only a higher version is a move. The same version again would repeat without an end.
    return Option.isSome(moved) &&
      next?.kind === "channel_email" &&
      next.ownershipTokenVersion > item.ownershipTokenVersion
      ? yield* confirmationSend(moved.value)
      : ("stale" as const);
  });

const channelEmailSend = (
  message: ChannelEmailMessage,
): Effect.Effect<
  "sent" | "stale",
  MailFailed | QueryError,
  Monitoring | Mailer | MonitoringSecrets | MonitoringConfig
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const current = yield* currentChannel(message, now);
    const email =
      current === null
        ? null
        : yield* channelEmail(message.purpose, current.site, current.channel, now);
    if (email === null) {
      return "stale" as const;
    }
    yield* (yield* Mailer).send({ ...email, idempotencyKey: message.outboxId ?? undefined });
    return "sent" as const;
  });
