/**
 * The messages of the monitoring queue (`monitoring-jobs`). One queue
 * carries every background step of monitoring; the tag selects the domain
 * function (`docs/architecture/monitoring-domain.md`, "Background work").
 *
 * Rules of the queue:
 * - A message holds ids and counters only: no token, no address and no
 *   text from a site.
 * - A planned retry of the domain (a waiting evaluation, a delivery retry,
 *   a retryable channel e-mail) is a new message with a delay. The retries
 *   of the queue (5, then the dead-letter queue) count only failures of
 *   the consumer code.
 * - A `ChannelEmail` from a request handler has `attempt: 1`. The consumer
 *   sends a retryable mail failure again up to attempt 3; after that the
 *   outbox sweep sends it.
 * - A body that does not decode goes to the dead-letter queue with a log
 *   line that holds its tag only.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const Attempt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100));

/** The alarm of a site Durable Object fired: run `runSiteAlarm`. */
const SiteAlarm = Schema.TaggedStruct("SiteAlarm", { siteId: Id });

/** Evaluate a run after its scan: `evaluateRun`. */
const Evaluate = Schema.TaggedStruct("Evaluate", { siteId: Id, runId: Id });

/**
 * Check the ownership proof of a site again: `recheckOwnership`. `attempt`
 * starts at 1. An alarm sets `ifDue`, so repeated alarms check a site once
 * per pause. An owner request does not set it.
 */
const Recheck = Schema.TaggedStruct("Recheck", {
  siteId: Id,
  attempt: Attempt,
  ifDue: Schema.optionalKey(Schema.Boolean),
});

/** The attempts of a delivery that the sweep saw, also for the retries of a claimed delivery. */
const seenAttempts = Schema.optionalKey(Schema.Int);

/** Send one alert e-mail: `deliverEmail`. */
const EmailDelivery = Schema.TaggedStruct("EmailDelivery", { deliveryId: Id, seenAttempts });

/** Send one signed webhook: `deliverWebhook`. */
const WebhookDelivery = Schema.TaggedStruct("WebhookDelivery", { deliveryId: Id, seenAttempts });

/**
 * Send one MCP event: `deliverMcpEvent`. `attempt` starts at 1. `updatedAt` is
 * the version of the row that the sweep saw. Only a message of the sweep has it.
 */
const McpDelivery = Schema.TaggedStruct("McpDelivery", {
  deliveryId: Id,
  attempt: Attempt,
  updatedAt: Schema.optionalKey(Schema.Int),
});

/** Send one channel e-mail (confirmation or recovery): `deliverChannelEmail`. */
const ChannelEmail = Schema.TaggedStruct("ChannelEmail", {
  purpose: Schema.Literals(["verification", "recovery"]),
  siteId: Id,
  channelId: Id,
  channelUpdatedAt: Schema.Int,
  ownershipTokenVersion: Schema.Int,
  outboxId: Schema.NullOr(Id),
  attempt: Attempt,
});

/** Start the scan workflow of a scheduled run once: `startScan`. */
const ScanStart = Schema.TaggedStruct("ScanStart", { outboxId: Id, scanId: Id });

const MessageSchema = Schema.Union([
  SiteAlarm,
  Evaluate,
  Recheck,
  EmailDelivery,
  WebhookDelivery,
  McpDelivery,
  ChannelEmail,
  ScanStart,
]);
export type MonitoringMessage = typeof MessageSchema.Type;

/** A message and the seconds before the queue delivers it. */
export interface Send {
  readonly message: MonitoringMessage;
  readonly delaySeconds: number;
}

/** The longest delay of the queue: 12 hours. */
export const MAX_DELAY_SECONDS = 43_200;

/** A send without a delay. */
export const now = (message: MonitoringMessage): Send => ({ message, delaySeconds: 0 });

/** A send after `seconds`, within the limits of the queue. */
export const after = (message: MonitoringMessage, seconds: number): Send => ({
  message,
  delaySeconds: Math.min(Math.max(Math.ceil(seconds), 0), MAX_DELAY_SECONDS),
});

/** The message of a queue body, or `undefined`. */
export const decodeMessage = (body: unknown): Effect.Effect<MonitoringMessage | undefined> =>
  Schema.decodeUnknownEffect(MessageSchema)(body).pipe(Effect.orElseSucceed(() => undefined));

/** The tag of a body for a log line: a short tag, or `unknown`. Never a payload value. */
export const tagOf = (body: unknown): string => {
  const tag = typeof body === "object" && body !== null ? Reflect.get(body, "_tag") : undefined;
  return typeof tag === "string" && /^[A-Za-z]{1,40}$/u.test(tag) ? tag : "unknown";
};

/** The JSON body of a message for the queue. */
export const encodeMessage = (message: MonitoringMessage): Effect.Effect<unknown> =>
  Schema.encodeEffect(MessageSchema)(message).pipe(Effect.orDie);

/** A send to the queue failed. The caller fails, and its own retry rule applies. */
export class JobSendFailed extends Schema.TaggedError<JobSendFailed>()(
  "@isagentready/api/JobSendFailed",
  {},
) {}

/**
 * The producer of the monitoring queue. `send` sends a batch; each message
 * has its own delay (at most `MAX_DELAY_SECONDS`).
 */
export class MonitoringJobs extends Context.Service<
  MonitoringJobs,
  { readonly send: (sends: ReadonlyArray<Send>) => Effect.Effect<void, JobSendFailed> }
>()("@isagentready/api/MonitoringJobs") {}
