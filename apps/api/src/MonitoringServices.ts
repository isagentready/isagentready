/**
 * The services of monitoring on the bindings of the Worker. The API, the
 * monitoring pages and the queue consumer use the same layers.
 *
 * | Service | Layer |
 * | --- | --- |
 * | `MonitoringSecrets` | five redacted secrets, parsed one time when the Worker starts |
 * | `MonitoringConfig` | `PUBLIC_BASE_URL`; HTTP webhooks only in a test stage |
 * | `MonitoringAccess` | D1 |
 * | `MonitoringJobs` | the queue `MonitoringJobs`, one `sendBatch` per call |
 * | `DnsResolver` | DNS over HTTPS to Cloudflare and Google; an answer only when both agree |
 * | `Mailer` | Resend over `fetch`, 15 seconds |
 * | `Throttle`, `AccessRateLimiter`, `ConfirmationLimiter` | the quota Durable Objects (`ScanQuotaCounter`) |
 * | `WebsiteDirectory` | the URL rules and the website row of the scan pipeline |
 * | `SecurityReporter` | a log line with ids only |
 *
 * The queue `MonitoringJobs` has the dead-letter queue
 * `MonitoringJobsDeadLetters`. The consumer belongs to the monitoring pages
 * unit; `bindMonitoring` gives its settings (`maxRetries` 5).
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import { Scanning } from "@isagentready/db/Scanning";
import { SqlBatch } from "@isagentready/db/Sql";
import type { InvalidSecrets } from "@isagentready/monitoring/Errors";
import { MonitoringSecrets } from "@isagentready/monitoring/Secrets";
import { MonitoringConfig } from "@isagentready/monitoring/Services";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { SpanCounters } from "./monitoring/counters.ts";
import { websiteDirectoryLayer, securityReporterLayer } from "./monitoring/directory.ts";
import { dnsOverHttpsLayer } from "./monitoring/dns.ts";
import { sendJobs } from "./monitoring/jobs.ts";
import {
  accessRateLimiterLayer,
  confirmationLimiterLayer,
  throttleLayer,
} from "./monitoring/limits.ts";
import { resendMailerLayer } from "./monitoring/mailer.ts";
import { JobSendFailed, MonitoringJobs } from "./monitoring/messages.ts";
import { type MonitoringBaseServices, MonitoringRuntime } from "./monitoring/runtime.ts";
import { loadMonitoringSettings } from "./monitoring/settings.ts";
import { testHttpBase, testHttpClientLayer } from "./monitoring/testHttp.ts";
import { MonitoringJobsQueue } from "./MonitoringJobsQueue.ts";
import { bindScanStorage } from "./ScanServices.ts";

/** The messages that failed `maxRetries` times. Kept 14 days. The consumer reads it too. */
const MonitoringJobsDeadLetters = Cloudflare.Queues.Queue("MonitoringJobsDeadLetters", {
  messageRetentionPeriod: 1_209_600,
});

/**
 * The bindings of monitoring: the scan storage (D1 and the quota objects),
 * the queue and its producer, and the settings. The Worker resolves them
 * one time, when it starts.
 *
 * `consumer` holds the settings for the consumer of the queue: 5 retries,
 * then the dead-letter queue. A planned retry of the domain is a new delayed
 * message, so a queue retry counts only a failure of the consumer code.
 */
export const bindMonitoring = Effect.gen(function* () {
  const storage = yield* bindScanStorage;
  const jobsQueue = yield* MonitoringJobsQueue;
  const queue = yield* Cloudflare.Queues.WriteQueue(jobsQueue);
  const deadLetters = yield* MonitoringJobsDeadLetters;
  const settings = yield* loadMonitoringSettings;
  const testHttp = yield* testHttpBase;
  return {
    testHttp,
    storage,
    queue,
    jobsQueue,
    consumer: { maxRetries: 5, deadLetterQueue: deadLetters },
    settings,
  };
});

type MonitoringBindings = Effect.Success<typeof bindMonitoring>;

const databaseLayer = (bindings: MonitoringBindings) =>
  Layer.mergeAll(SqlBatch.d1, SecureRandom.layerWebCrypto).pipe(
    Layer.provideMerge(SQL.D1Layer(bindings.storage.database)),
  );

/** The window counters on the quota Durable Objects: one object per key. */
const spanCountersLayer = (
  bindings: MonitoringBindings,
): Layer.Layer<SpanCounters, never, RuntimeContext> =>
  Layer.effect(
    SpanCounters,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const counter = (key: string) => bindings.storage.counters.getByName(key);
      return SpanCounters.of({
        take: (bucket, requestId) =>
          counter(bucket.key)
            .takeSpan({ requestId, limit: bucket.limit, windowMs: bucket.windowMs })
            .pipe(Effect.provideContext(context)),
        peek: (bucket) =>
          counter(bucket.key)
            .peekSpan({ limit: bucket.limit, windowMs: bucket.windowMs })
            .pipe(Effect.provideContext(context)),
        refund: (key, requestId) =>
          counter(key).refundSpan(requestId).pipe(Effect.provideContext(context)),
        admit: (key, windowMs) =>
          counter(key).admit({ windowMs }).pipe(Effect.provideContext(context)),
      });
    }),
  );

/** `MonitoringJobs` on the queue binding: one `sendBatch` with the delay of each message. */
const jobsLayer = (
  bindings: MonitoringBindings,
): Layer.Layer<MonitoringJobs, never, RuntimeContext> =>
  Layer.effect(
    MonitoringJobs,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      MonitoringJobs.of({
        send: sendJobs((messages) =>
          Effect.flatMap(bindings.queue.raw, (queue) =>
            Effect.tryPromise(() =>
              queue.sendBatch(
                Arr.map(messages, (message) => ({
                  body: message.body,
                  contentType: "json" as const,
                  delaySeconds: message.delaySeconds,
                })),
              ),
            ),
          ).pipe(
            Effect.mapError(() => new JobSendFailed()),
            Effect.provideContext(context),
          ),
        ),
      }),
    ),
  );

/** The services of monitoring that need no secret. */
const baseServicesLayer = (
  bindings: MonitoringBindings,
): Layer.Layer<MonitoringBaseServices, never, RuntimeContext> => {
  const database = databaseLayer(bindings);
  const counters = spanCountersLayer(bindings);
  return Layer.mergeAll(
    MonitoringAccess.layer.pipe(Layer.provide(database)),
    websiteDirectoryLayer.pipe(Layer.provide(Scanning.layer), Layer.provide(database)),
    jobsLayer(bindings),
    throttleLayer.pipe(Layer.provide(counters)),
    Layer.merge(accessRateLimiterLayer, confirmationLimiterLayer).pipe(
      Layer.provide(Layer.merge(counters, SecureRandom.layerWebCrypto)),
    ),
    Layer.succeed(MonitoringConfig, {
      baseUrl: bindings.settings.baseUrl,
      allowHttpWebhooks: bindings.settings.allowHttpWebhooks,
    }),
    securityReporterLayer,
    Layer.merge(dnsOverHttpsLayer, resendMailerLayer(bindings.settings.resendApiKey)).pipe(
      Layer.provide(
        Option.match(bindings.testHttp, {
          onNone: () => FetchHttpClient.layer,
          onSome: (base) => testHttpClientLayer(base).pipe(Layer.provide(FetchHttpClient.layer)),
        }),
      ),
    ),
  );
};

/**
 * The layers of monitoring on the bindings:
 *
 * - `services`: every service that `packages/monitoring` asks the caller
 *   for, except the data layer and the outbound transport. It fails with
 *   `InvalidSecrets` when a secret is missing or bad; the error names the
 *   secret, never its value. The pages and the queue consumer use it.
 * - `runtime`: the runtime of one API request. A bad secret does not fail
 *   it; each handler that needs the secrets answers `503`.
 */
export const monitoringLayers = (
  bindings: MonitoringBindings,
): {
  readonly services: Layer.Layer<
    MonitoringBaseServices | MonitoringSecrets,
    InvalidSecrets,
    RuntimeContext
  >;
  readonly runtime: Layer.Layer<MonitoringRuntime, never, RuntimeContext>;
} => {
  const base = baseServicesLayer(bindings);
  return {
    services: Layer.merge(
      base,
      Layer.effect(MonitoringSecrets, Effect.fromResult(bindings.settings.secrets)),
    ),
    runtime: Layer.effect(
      MonitoringRuntime,
      Effect.map(Effect.context<MonitoringBaseServices>(), (services) =>
        MonitoringRuntime.of({ services, secrets: bindings.settings.secrets }),
      ),
    ).pipe(Layer.provide(base)),
  };
};
