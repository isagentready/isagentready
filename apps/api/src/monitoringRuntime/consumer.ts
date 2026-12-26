/**
 * The consumer of the monitoring queue and the Cron Trigger sweeps. Each
 * step calls one function of `packages/monitoring` and then sends the
 * follow-up messages, arms the site alarm or starts a scan through the
 * ports below. The Worker gives the real ports; the tests give fakes.
 *
 * Retry rules:
 * - A step that fails (a database error, a failed send of a follow-up)
 *   fails the message. The queue delivers it again, at most 5 times, then
 *   moves it to the dead-letter queue. Each domain function is safe to run
 *   again: a repeated alarm loses the compare-and-set of its slot, a
 *   repeated evaluation gives the deliveries that no worker claimed, a
 *   delivery claims its row before it sends.
 * - A planned retry of the domain (a waiting evaluation, a delivery retry, a
 *   retryable channel e-mail) is a new message with a delay, so the queue
 *   attempts of a message count only failures of this code.
 * - A message that is lost after its batch comes back through a sweep:
 *   the outbox (channel e-mails, scan starts), the stranded deliveries, the
 *   waiting runs (evaluations) and the late alarms (site alarms).
 */
import type { DnsResolver } from "@isagentready/monitoring/DnsOwnership";
import type { NotFound } from "@isagentready/monitoring/Errors";
import type { MonitoringSecrets } from "@isagentready/monitoring/Secrets";
import type { Mailer, MonitoringConfig, ScanQuota } from "@isagentready/monitoring/Services";
import type { OutboundTransport } from "@isagentready/outbound-transport";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { McpEvents } from "@isagentready/db/McpEvents";
import type { Monitoring, NewDelivery } from "@isagentready/db/Monitoring";
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import { deliverChannelEmail } from "@isagentready/monitoring/Channels";
import {
  deliverEmail,
  deliverMcpEvent,
  deliverWebhook,
  nextSeenAttempts,
} from "@isagentready/monitoring/Deliveries";
import type { DeliveryStep } from "@isagentready/monitoring/Deliveries";
import { EVALUATION_RETRY_SECONDS, evaluateRun } from "@isagentready/monitoring/Evaluation";
import {
  applyAccessRetention,
  lateSiteAlarms,
  outboxMessages,
  runSiteAlarm,
  startScan,
  unsentDeliveryMessages,
  waitingRunMessages,
} from "@isagentready/monitoring/Jobs";
import { recheckOwnership } from "@isagentready/monitoring/OwnershipChecks";
import { nextAlarmAt } from "@isagentready/monitoring/Schedule";
import { isRetryableMail } from "@isagentready/monitoring/Services";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  after,
  decodeMessage,
  type JobSendFailed,
  MonitoringJobs,
  type MonitoringMessage,
  now,
  type Send,
  tagOf,
} from "../monitoring/messages.ts";

/** A follow-up could not leave: the alarm or the scan start failed. */
export class RuntimeSendFailed extends Schema.TaggedError<RuntimeSendFailed>()(
  "@isagentready/api/RuntimeSendFailed",
  { target: Schema.Literals(["clock", "scan"]) },
) {}

/** The alarm of each site Durable Object. `null` deletes the alarm. */
export class SiteClocks extends Context.Service<
  SiteClocks,
  {
    readonly arm: (siteId: string, at: number | null) => Effect.Effect<void, RuntimeSendFailed>;
  }
>()("@isagentready/api/SiteClocks") {}

/** The start of the scan workflow of a scan. The workflow instance id is the scan id. */
export class ScanStarter extends Context.Service<
  ScanStarter,
  { readonly start: (scanId: string) => Effect.Effect<void, RuntimeSendFailed> }
>()("@isagentready/api/ScanStarter") {}

/** The first wait before the evaluation of a new run: a scan takes about a minute. */
export const FIRST_EVALUATION_DELAY_SECONDS = 60;

/** The attempts of a channel e-mail before the outbox takes over (`ChannelEmailJob`, `max_attempts: 3`). */
export const CHANNEL_EMAIL_ATTEMPTS = 3;

/** The attempts of a recheck with an operational outcome. */
const RECHECK_ATTEMPTS = 3;

/** The wait between two attempts of a channel e-mail or a recheck. */
const SHORT_RETRY_SECONDS = 60;

/** The messages of new alert deliveries. */
const deliveryMessages = (input: {
  readonly deliveries: ReadonlyArray<NewDelivery & { readonly attempts?: number }>;
  /** Without `attempt`, the message is the first attempt. */
  readonly mcpDeliveries?: ReadonlyArray<{
    readonly id: string;
    readonly attempt?: number;
    readonly updatedAt?: number;
  }>;
}): ReadonlyArray<Send> => [
  ...Arr.map(input.deliveries, ({ id, kind, attempts }) =>
    now({
      _tag: kind === "email" ? "EmailDelivery" : "WebhookDelivery",
      deliveryId: id,
      ...(attempts === undefined ? {} : { seenAttempts: attempts }),
    }),
  ),
  ...Arr.map(input.mcpDeliveries ?? [], ({ id, attempt = 1, updatedAt }) =>
    now({
      _tag: "McpDelivery",
      deliveryId: id,
      attempt,
      ...(updatedAt === undefined ? {} : { updatedAt }),
    }),
  ),
];

/** The follow-up of a delivery step: a retry is a later message. */
const deliveryFollowUp = (step: DeliveryStep, retry: MonitoringMessage): ReadonlyArray<Send> =>
  step.kind === "retry" ? [after(retry, step.delaySeconds)] : [];

const send = (sends: ReadonlyArray<Send>) =>
  sends.length === 0
    ? Effect.void
    : Effect.flatMap(Effect.service(MonitoringJobs), (queue) => queue.send(sends));

/** Starts the scan of an outbox row once. A failed start stays for the outbox sweep. */
const startOnce = (outboxId: string, scanId: string) =>
  Effect.gen(function* () {
    const starter = yield* ScanStarter;
    yield* startScan(outboxId, starter.start(scanId)).pipe(
      Effect.catchTag("@isagentready/api/RuntimeSendFailed", () =>
        Effect.logWarning("Monitoring scan start failed").pipe(Effect.annotateLogs({ outboxId })),
      ),
    );
  });

const siteAlarm = (siteId: string) =>
  Effect.gen(function* () {
    const outcome = yield* runSiteAlarm(siteId);
    const slot = outcome.slot;
    if (slot.kind === "scheduled" && slot.scanCreated && slot.outboxId !== null) {
      yield* startOnce(slot.outboxId, slot.run.scan_id);
    }
    yield* send([
      ...(slot.kind === "scheduled"
        ? [after({ _tag: "Evaluate", siteId, runId: slot.run.id }, FIRST_EVALUATION_DELAY_SECONDS)]
        : []),
      ...(outcome.recheck ? [now({ _tag: "Recheck", siteId, attempt: 1, ifDue: true })] : []),
      ...deliveryMessages(outcome),
    ]);
    yield* (yield* SiteClocks).arm(siteId, outcome.nextAlarmAt);
  });

const evaluate = (siteId: string, runId: string) =>
  Effect.gen(function* () {
    const outcome = yield* evaluateRun({ siteId, runId });
    switch (outcome.kind) {
      case "missing":
        return;
      case "waiting":
        return yield* send([after({ _tag: "Evaluate", siteId, runId }, EVALUATION_RETRY_SECONDS)]);
      case "already_evaluated":
      case "evaluated":
        return yield* send(deliveryMessages(outcome));
      default: {
        const exhaustive: never = outcome;
        return exhaustive;
      }
    }
  });

const recheck = (
  { siteId, attempt, ifDue = false }: Extract<MonitoringMessage, { readonly _tag: "Recheck" }>,
  burstRetry: boolean,
) =>
  Effect.gen(function* () {
    const result = yield* recheckOwnership(siteId, { ifDue });
    if (result.kind === "missing" || result.kind === "not_due") {
      return;
    }
    yield* send([
      ...deliveryMessages(result),
      // Scheduled alarms already retry on RECHECK_INTERVAL_MS; skip 60s burst retries even after redelivery.
      ...(burstRetry &&
      result.kind === "checked" &&
      result.outcome.kind === "operational" &&
      attempt < RECHECK_ATTEMPTS
        ? [after({ _tag: "Recheck", siteId, attempt: attempt + 1 }, SHORT_RETRY_SECONDS)]
        : []),
    ]);
    if (result.kind === "checked") {
      const time = yield* Clock.currentTimeMillis;
      yield* (yield* SiteClocks).arm(siteId, nextAlarmAt(result.site, time));
    }
  });

const channelEmail = (message: Extract<MonitoringMessage, { readonly _tag: "ChannelEmail" }>) =>
  deliverChannelEmail(message).pipe(
    Effect.asVoid,
    Effect.catchTag("@isagentready/monitoring/MailFailed", (error) =>
      isRetryableMail(error) && message.attempt < CHANNEL_EMAIL_ATTEMPTS
        ? send([after({ ...message, attempt: message.attempt + 1 }, SHORT_RETRY_SECONDS)])
        : Effect.logWarning("Monitoring channel e-mail failed").pipe(
            Effect.annotateLogs({ channelId: message.channelId, reason: error.reason }),
          ),
    ),
  );

/** The failures of a step: the queue delivers the message again. */
type RuntimeError = QueryError | NotFound | ScanDocumentError | RuntimeSendFailed | JobSendFailed;

/** The services of the steps. */
type RuntimeServices =
  | Monitoring
  | MonitoringAccess
  | McpEvents
  | Scanning
  | ScanDocumentStore
  | ScanQuota
  | OutboundTransport
  | DnsResolver
  | SecureRandom.SecureRandom
  | MonitoringSecrets
  | MonitoringConfig
  | Mailer
  | MonitoringJobs
  | SiteClocks
  | ScanStarter;

/** Runs one message of the queue. */
/** The message of the next attempt of an e-mail or a webhook. */
const nextDelivery = ({
  _tag,
  deliveryId,
  seenAttempts,
}: Extract<
  MonitoringMessage,
  { readonly _tag: "EmailDelivery" | "WebhookDelivery" }
>): MonitoringMessage => {
  const next = nextSeenAttempts(seenAttempts);
  return { _tag, deliveryId, ...(next === undefined ? {} : { seenAttempts: next }) };
};

export const handleMessage = (
  message: MonitoringMessage,
  options: { readonly burstRetry?: boolean } = {},
): Effect.Effect<void, RuntimeError, RuntimeServices> => {
  switch (message._tag) {
    case "SiteAlarm":
      return siteAlarm(message.siteId);
    case "Evaluate":
      return evaluate(message.siteId, message.runId);
    case "Recheck":
      return recheck(message, options.burstRetry ?? message.ifDue !== true);
    case "EmailDelivery":
      return Effect.flatMap(deliverEmail(message.deliveryId, message.seenAttempts), (step) =>
        send(deliveryFollowUp(step, nextDelivery(message))),
      );
    case "WebhookDelivery":
      return Effect.flatMap(deliverWebhook(message.deliveryId, message.seenAttempts), (step) =>
        send(deliveryFollowUp(step, nextDelivery(message))),
      );
    case "McpDelivery":
      return Effect.flatMap(deliverMcpEvent(message), (step) =>
        send(
          deliveryFollowUp(step, {
            _tag: "McpDelivery",
            deliveryId: message.deliveryId,
            attempt: message.attempt + 1,
          }),
        ),
      );
    case "ChannelEmail":
      return channelEmail(message);
    case "ScanStart":
      return startOnce(message.outboxId, message.scanId);
    default: {
      const exhaustive: never = message;
      return exhaustive;
    }
  }
};

/**
 * The sweep of each 5 minutes: the unsent outbox rows, the stranded alert
 * deliveries, the waiting runs and the late site alarms. Two sweeps at the
 * same time are safe: each message runs a function that claims its work.
 */
export const fiveMinuteSweep = Effect.gen(function* () {
  const outbox = yield* outboxMessages();
  const deliveries = yield* unsentDeliveryMessages();
  const waiting = yield* waitingRunMessages();
  const late = yield* lateSiteAlarms();
  yield* send([
    ...Arr.map(outbox, (item) =>
      now(
        item.kind === "channel_email"
          ? { _tag: "ChannelEmail", ...item.message, attempt: 1 }
          : { _tag: "ScanStart", outboxId: item.outboxId, scanId: item.scanId },
      ),
    ),
    ...deliveryMessages(deliveries),
    ...Arr.map(waiting, ({ siteId, runId }) => now({ _tag: "Evaluate", siteId, runId })),
    ...Arr.map(late, (siteId) => now({ _tag: "SiteAlarm", siteId })),
  ]);
  const counts = {
    outbox: outbox.length,
    deliveries: deliveries.deliveries.length + deliveries.mcpDeliveries.length,
    waiting: waiting.length,
    late: late.length,
  };
  // An empty sweep stays quiet. A sweep with work leaves one log line, so an
  // operator can see a late alarm or a resend in Workers Logs. The counts are
  // in the message: the Worker logger writes each annotation as its own line.
  if (counts.outbox + counts.deliveries + counts.waiting + counts.late > 0) {
    yield* Effect.logInfo(
      `Monitoring sweep sent work: outbox=${counts.outbox} deliveries=${counts.deliveries} waiting=${counts.waiting} late=${counts.late}`,
    );
  }
  return counts;
});

/** One message of a queue batch with per-message ack and retry controls. */
interface QueueItem {
  readonly body: unknown;
  /** The deliveries of this message, this one included. */
  readonly attempts: number;
  readonly ack: () => void;
  readonly retry: () => void;
}

/**
 * Processes a queue batch one message at a time. Each successful message is
 * acked immediately and each failed message is retried without aborting
 * trailing messages or retrying earlier siblings.
 */
export const consumeBatch = <E, R>(
  stream: Stream.Stream<QueueItem>,
  run: (body: unknown, redelivered: boolean) => Effect.Effect<void, E, R>,
): Effect.Effect<void, never, R> =>
  Stream.runForEach(stream, (message) =>
    run(message.body, message.attempts > 1).pipe(
      Effect.tap(() => Effect.sync(() => message.ack())),
      Effect.catchCause(() =>
        Effect.logError("Monitoring message failed").pipe(
          Effect.annotateLogs({ tag: tagOf(message.body) }),
          Effect.andThen(Effect.sync(() => message.retry())),
        ),
      ),
    ),
  );

/** The hourly sweep: expired access requests and setups. */
export const hourlySweep = applyAccessRetention;

/** The dead-letter queue: the bodies that do not decode, and the messages that failed 5 times. */
export class DeadLetters extends Context.Service<
  DeadLetters,
  { readonly send: (body: unknown) => Effect.Effect<void, JobSendFailed> }
>()("@isagentready/api/DeadLetters") {}

/**
 * Runs one queue body. A body that does not decode goes to the dead-letter
 * queue with a log line of its tag; it never runs and never loops. A
 * redelivery follows a failure, for example a lost retry message. A
 * redelivered recheck therefore runs, also when the last check is recent.
 */
export const handleBody = (
  body: unknown,
  redelivered = false,
): Effect.Effect<void, RuntimeError, RuntimeServices | DeadLetters> =>
  Effect.gen(function* () {
    const message = yield* decodeMessage(body);
    if (message === undefined) {
      yield* Effect.logError("Monitoring message does not decode").pipe(
        Effect.annotateLogs({ tag: tagOf(body) }),
      );
      return yield* (yield* DeadLetters).send(body);
    }
    const scheduledRecheck = message._tag === "Recheck" && message.ifDue === true;
    return yield* handleMessage(
      message._tag === "Recheck" && redelivered ? { ...message, ifDue: false } : message,
      { burstRetry: !scheduledRecheck },
    );
  });

/** The ids of a message for a log line: never an address, a token or site text. */
const idsOf = (message: MonitoringMessage): Readonly<Record<string, string | number>> =>
  Record.fromEntries(
    Arr.filterMap(ID_FIELDS, (name) => {
      const value: unknown = Reflect.get(message, name);
      return typeof value === "string" || typeof value === "number"
        ? Result.succeed([name, value] as const)
        : Result.failVoid;
    }),
  );

const ID_FIELDS = ["siteId", "runId", "deliveryId", "channelId", "outboxId", "scanId", "attempt"];

/**
 * The reader of the dead-letter queue: one error line per message, with
 * its tag and ids. The error tracker reports the line, so each dead letter
 * raises an alert.
 */
export const readDeadLetter = (body: unknown): Effect.Effect<void> =>
  Effect.gen(function* () {
    const message = yield* decodeMessage(body);
    yield* Effect.logError("Monitoring message dead-lettered").pipe(
      Effect.annotateLogs(
        message === undefined ? { tag: tagOf(body) } : { tag: message._tag, ...idsOf(message) },
      ),
    );
  });
