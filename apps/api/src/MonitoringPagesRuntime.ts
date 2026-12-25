/**
 * The runtime of monitoring in the API Worker: the alarm of each site, the
 * consumer of the queue `MonitoringJobs` and of its dead-letter queue, the
 * Cron Trigger jobs, and the services of the internal endpoints of the
 * monitoring pages. `docs/architecture/monitoring-pages.md` describes each
 * trigger and retry rule.
 *
 * | Trigger | Work |
 * | --- | --- |
 * | the alarm of `MonitoringSiteClock(<site id>)` | sends `SiteAlarm` to the queue |
 * | a message of `MonitoringJobs` | `handleBody` (`monitoringRuntime/consumer.ts`) |
 * | a message of `MonitoringJobsDeadLetters` | one error log line (`readDeadLetter`) |
 * | Cron Trigger `*\/5 * * * *` | outbox rows, waiting runs, late alarms (`fiveMinuteSweep`) |
 * | Cron Trigger `17 * * * *` | the access retention (`hourlySweep`) |
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { McpEvents } from "@isagentready/db/McpEvents";
import type { Monitoring } from "@isagentready/db/Monitoring";
import type { Outcomes } from "@isagentready/db/Outcomes";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import { MonitoringAccessFlows } from "@isagentready/db/MonitoringAccessFlows";
import { SqlBatch } from "@isagentready/db/Sql";
import type { OutboundTransport } from "@isagentready/outbound-transport";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { causeLogFields } from "./http/frame/defect.ts";
import { encodeMessage, JobSendFailed, type MonitoringMessage } from "./monitoring/messages.ts";
import { type OutboundPurpose } from "./monitoring/runtime.ts";
import {
  consumeBatch,
  DeadLetters,
  fiveMinuteSweep,
  handleBody,
  hourlySweep,
  readDeadLetter,
  RuntimeSendFailed,
  ScanStarter,
  SiteClocks,
} from "./monitoringRuntime/consumer.ts";
import { monitoringScanQuotaLayer } from "./monitoringRuntime/scanQuota.ts";
import type { MonitoringWebServices } from "./monitoringWeb/routes.ts";
import type { InvalidSecrets } from "@isagentready/monitoring/Errors";
import { Background, BaselineScanFailed, BaselineScans } from "./monitoringWeb/actions.ts";
import { MonitoringJobsQueue } from "./MonitoringJobsQueue.ts";
import { type bindMonitoring, monitoringLayers } from "./MonitoringServices.ts";
import type { RequestQuota } from "./http/frame/rateLimit.ts";
import { type InitiationSettings, initiateScans, ScanWorkflows } from "./scans/initiation.ts";
import type { ProgressSink } from "./scans/pipeline.ts";
import { ScanQuota, type ScanLimits } from "./scans/quota.ts";

const StoredSite = Schema.String.check(Schema.isMaxLength(64));

/**
 * The alarm of one monitored site. The object name is the site id. `arm`
 * sets the alarm, or deletes it for `null`. The alarm sends `SiteAlarm` to
 * the queue; the consumer runs the alarm handler of the domain and arms the
 * next alarm. A failed send fails the alarm, and the platform retries it;
 * after the retries, the late alarm job finds the site.
 */
class MonitoringSiteClock extends Cloudflare.DurableObject<
  MonitoringSiteClock,
  {
    arm: (input: {
      readonly siteId: string;
      readonly at: number | null;
    }) => Effect.Effect<void, never, RuntimeContext>;
  }
>()("MonitoringSiteClock") {}

const SITE_KEY = "site";

export const MonitoringSiteClockLive = MonitoringSiteClock.make(
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;
    const jobs = yield* MonitoringJobsQueue;
    const queue = yield* Cloudflare.Queues.WriteQueue(jobs);
    const handlers = {
      arm: (input: { readonly siteId: string; readonly at: number | null }) =>
        Effect.gen(function* () {
          yield* state.storage.put(SITE_KEY, input.siteId);
          if (input.at === null) {
            yield* state.storage.deleteAlarm();
            return;
          }
          yield* state.storage.setAlarm(input.at);
        }),
      alarm: () =>
        Effect.gen(function* () {
          const stored = Schema.decodeUnknownOption(StoredSite)(yield* state.storage.get(SITE_KEY));
          if (Option.isNone(stored)) {
            return;
          }
          const message: MonitoringMessage = { _tag: "SiteAlarm", siteId: stored.value };
          yield* queue.send(yield* encodeMessage(message), { contentType: "json" });
        }).pipe(Effect.orDie),
    };
    return yield* Effect.succeed(Effect.succeed(handlers));
  }),
);

/** The outbound purpose of a message. */
const purposeOf = (body: unknown): OutboundPurpose => {
  const tag: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "_tag") : null;
  return tag === "WebhookDelivery"
    ? "webhook_delivery"
    : tag === "McpDelivery"
      ? "mcp_event_delivery"
      : "ownership_file";
};

type Bindings = Effect.Success<typeof bindMonitoring>;

/** The services of a scan start. */
type InitiationServices =
  | ScanQuota
  | ScanWorkflows
  | Scanning
  | SecureRandom.SecureRandom
  | ProgressSink;

/** The inputs of the runtime that the Worker has. */
interface MonitoringPagesInput {
  readonly monitoring: Bindings;
  /** The services of the scan pipeline: the data layer, the scan quota, the workflow. */
  readonly scanServices: Layer.Layer<
    | Monitoring
    | Outcomes
    | Scanning
    | ScanDocumentStore
    | ScanQuota
    | ScanWorkflows
    | RequestQuota
    | ProgressSink,
    never,
    RuntimeContext
  >;
  readonly limits: ScanLimits;
  readonly initiation: InitiationSettings;
  /** The pinned outbound transport for each monitoring purpose (`OutboundRunnerHost`). */
  readonly transport: (
    purpose: OutboundPurpose,
  ) => Layer.Layer<OutboundTransport, never, RuntimeContext>;
}

/**
 * Binds the clocks and the dead-letter queue, registers the consumers and
 * the Cron Triggers, and gives the layer of the internal endpoints of the
 * pages (without the transport: the endpoint of a request gives it).
 */
export const monitoringPagesRuntime = (
  input: MonitoringPagesInput,
): Effect.Effect<
  {
    readonly pageServices: Layer.Layer<MonitoringWebServices, InvalidSecrets, RuntimeContext>;
    readonly hookServices: Layer.Layer<SiteClocks | SqlClient.SqlClient, never, RuntimeContext>;
  },
  never,
  | Cloudflare.Workers.CronEventSource
  | Cloudflare.Queues.EventSource
  | MonitoringSiteClock
  | Cloudflare.Queues.WriteQueue
  | Cloudflare.Workers.Worker
> =>
  Effect.gen(function* () {
    const clocks = yield* MonitoringSiteClock;
    const deadQueue = yield* Cloudflare.Queues.WriteQueue(
      input.monitoring.consumer.deadLetterQueue,
    );
    const transport = input.transport;
    const layers = monitoringLayers(input.monitoring);

    const database = Layer.mergeAll(SqlBatch.d1, SecureRandom.layerWebCrypto).pipe(
      Layer.provideMerge(SQL.D1Layer(input.monitoring.storage.database)),
    );

    const ports = Layer.mergeAll(
      Layer.effect(
        SiteClocks,
        Effect.map(Effect.context<RuntimeContext>(), (context) =>
          SiteClocks.of({
            arm: (siteId, at) =>
              clocks
                .getByName(siteId)
                .arm({ siteId, at })
                .pipe(
                  Effect.mapError(() => new RuntimeSendFailed({ target: "clock" })),
                  Effect.provideContext(context),
                ),
          }),
        ),
      ),
      Layer.effect(
        ScanStarter,
        Effect.map(Effect.service(ScanWorkflows), (workflows) =>
          ScanStarter.of({
            start: (scanId) =>
              workflows
                .start(scanId)
                .pipe(Effect.mapError(() => new RuntimeSendFailed({ target: "scan" }))),
          }),
        ),
      ),
      Layer.effect(
        DeadLetters,
        Effect.map(Effect.context<RuntimeContext>(), (context) =>
          DeadLetters.of({
            send: (body) =>
              deadQueue.send(body, { contentType: "json" }).pipe(
                Effect.mapError(() => new JobSendFailed()),
                Effect.provideContext(context),
              ),
          }),
        ),
      ),
      monitoringScanQuotaLayer(input.limits),
    ).pipe(Layer.provideMerge(input.scanServices));

    /** The services of the consumer and the jobs, without the transport. */
    const services = Layer.mergeAll(
      ports,
      McpEvents.layer.pipe(Layer.provide(database)),
      MonitoringAccessFlows.layer.pipe(Layer.provide(Layer.merge(database, layers.services))),
    ).pipe(Layer.provideMerge(layers.services), Layer.provideMerge(SecureRandom.layerWebCrypto));

    yield* Cloudflare.Queues.consumeQueueMessages(
      input.monitoring.jobsQueue,
      { ...input.monitoring.consumer, batchSize: 10 },
      (stream) =>
        consumeBatch(stream, (body, redelivered) =>
          handleBody(body, redelivered).pipe(
            Effect.provide(Layer.merge(transport(purposeOf(body)), services)),
          ),
        ),
    );

    yield* Cloudflare.Queues.consumeQueueMessages(
      input.monitoring.consumer.deadLetterQueue,
      (stream) => Stream.runForEach(stream, (message) => readDeadLetter(message.body)),
    );

    yield* Cloudflare.Workers.cron("*/5 * * * *", () =>
      fiveMinuteSweep.pipe(
        Effect.provide(services),
        Effect.catchCause((cause) =>
          Effect.logError("Monitoring five-minute job failed").pipe(
            Effect.annotateLogs({ ...causeLogFields(cause) }),
          ),
        ),
      ),
    );

    yield* Cloudflare.Workers.cron("17 * * * *", () =>
      hourlySweep.pipe(
        Effect.provide(services),
        Effect.catchCause((cause) =>
          Effect.logError("Monitoring retention job failed").pipe(
            Effect.annotateLogs({ ...causeLogFields(cause) }),
          ),
        ),
      ),
    );

    /** The services of the internal endpoints of the pages. */
    const pageServices = Layer.mergeAll(
      services,
      transport("ownership_file"),
      Layer.effect(
        Background,
        Effect.map(Effect.context<RuntimeContext>(), (context) =>
          Background.of({
            run: (work) => Cloudflare.waitUntil(work).pipe(Effect.provideContext(context)),
          }),
        ),
      ),
      Layer.effect(
        BaselineScans,
        Effect.map(Effect.context<InitiationServices>(), (context) =>
          BaselineScans.of({
            start: ({ url, ip }) =>
              initiateScans([url], { kind: "browser", sessionId: null, ip }, input.initiation).pipe(
                Effect.asVoid,
                Effect.mapError(() => new BaselineScanFailed()),
                Effect.provideContext(context),
              ),
          }),
        ),
      ).pipe(Layer.provide(services)),
    );

    /** The services of the test hook of the stack lane (`monitoringWeb/testHooks.ts`). */
    const hookServices = Layer.merge(ports, database).pipe(
      Layer.provide(SecureRandom.layerWebCrypto),
    );

    return { pageServices, hookServices };
  });
