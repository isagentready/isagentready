/**
 * Test doubles of the monitoring runtime of the API: the services of
 * `MonitoringRuntime` on the test database, a recording queue producer, a
 * recording mailer, the fixed test secrets, and an outbound transport that
 * answers from a script.
 */
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { Scanning } from "@isagentready/db/Scanning";
import type { SqlBatch } from "@isagentready/db/Sql";
import { DnsResolver } from "@isagentready/monitoring/DnsOwnership";
import { InvalidSecrets } from "@isagentready/monitoring/Errors";
import { testSecrets } from "@isagentready/monitoring/Secrets";
import {
  AccessRateLimiter,
  Mailer,
  MonitoringConfig,
  type OutgoingEmail,
  SecurityReporter,
  Throttle,
} from "@isagentready/monitoring/Services";
import { OutboundTransport, type TransportOptions } from "@isagentready/outbound-transport";
import { PrivateAddress, TransportError } from "@isagentready/outbound-transport/errors";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import {
  admitOnce,
  peekSpan,
  refundSpan,
  SpanCounters,
  takeSpan,
} from "../../src/monitoring/counters.ts";
import { websiteDirectoryLayer } from "../../src/monitoring/directory.ts";
import { recordingJobsLayer } from "../../src/monitoring/jobs.ts";
import { confirmationLimiterLayer } from "../../src/monitoring/limits.ts";
import type { Send } from "../../src/monitoring/messages.ts";
import {
  type MonitoringBaseServices,
  MonitoringOutbound,
  type OutboundPurpose,
  MonitoringRuntime,
} from "../../src/monitoring/runtime.ts";
import { memoryStore } from "./harness.ts";

export interface MonitoringRecorder {
  readonly sent: Ref.Ref<ReadonlyArray<Send>>;
  readonly queueDown: Ref.Ref<boolean>;
  /** True while the counters of the confirmation limit fail. */
  readonly countersDown: Ref.Ref<boolean>;
  readonly mail: Ref.Ref<ReadonlyArray<OutgoingEmail>>;
  readonly requests: Ref.Ref<
    ReadonlyArray<{
      readonly purpose: OutboundPurpose;
      readonly url: string;
      readonly options: TransportOptions | undefined;
    }>
  >;
  /**
   * The answer of each outbound request: a status, `timeout` (a failure),
   * or `echo` (200 with the challenge of the request body).
   */
  readonly reply: Ref.Ref<number | "timeout" | "echo">;
}

export const makeMonitoringRecorder: Effect.Effect<MonitoringRecorder> = Effect.gen(function* () {
  return {
    sent: yield* Ref.make<ReadonlyArray<Send>>([]),
    queueDown: yield* Ref.make(false),
    countersDown: yield* Ref.make(false),
    mail: yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]),
    requests: yield* Ref.make<
      ReadonlyArray<{
        readonly purpose: OutboundPurpose;
        readonly url: string;
        readonly options: TransportOptions | undefined;
      }>
    >([]),
    reply: yield* Ref.make<number | "timeout" | "echo">(200),
  };
});

/** The counters in memory, one store per key, with the test clock. */
export const memoryCounters = (
  stores: Map<string, Map<string, unknown>>,
): Layer.Layer<SpanCounters> => {
  const store = (key: string) => {
    const entries = stores.get(key) ?? new Map<string, unknown>();
    stores.set(key, entries);
    return memoryStore(entries);
  };
  const now = Effect.clockWith((clock) => clock.currentTimeMillis);
  return Layer.succeed(SpanCounters, {
    take: (bucket, requestId) =>
      Effect.flatMap(now, (time) =>
        takeSpan(store(bucket.key), { ...bucket, requestId, now: time }),
      ),
    peek: (bucket) =>
      Effect.flatMap(now, (time) => peekSpan(store(bucket.key), { ...bucket, now: time })),
    refund: (key, requestId) => refundSpan(store(key), requestId),
    admit: (key, windowMs) =>
      Effect.flatMap(now, (time) => admitOnce(store(key), { windowMs, now: time })),
  });
};

/** The counters in memory. A take fails while `down` is true. */
const breakableCounters = (down: Ref.Ref<boolean>): Layer.Layer<SpanCounters> =>
  Layer.effect(
    SpanCounters,
    Effect.map(Effect.service(SpanCounters), (counters) => ({
      ...counters,
      take: (bucket, requestId) =>
        Effect.flatMap(Ref.get(down), (broken) =>
          broken ? Effect.die("counter unavailable") : counters.take(bucket, requestId),
        ),
    })),
  ).pipe(Layer.provide(memoryCounters(new Map())));

const baseServices = (
  recorder: MonitoringRecorder,
): Layer.Layer<
  MonitoringBaseServices,
  never,
  Scanning | SqlClient.SqlClient | SqlBatch | SecureRandom.SecureRandom
> =>
  Layer.mergeAll(
    MonitoringAccess.layer,
    websiteDirectoryLayer,
    recordingJobsLayer(recorder.sent, recorder.queueDown),
    MonitoringConfig.test,
    Throttle.memory,
    AccessRateLimiter.unlimited,
    confirmationLimiterLayer.pipe(Layer.provide(breakableCounters(recorder.countersDown))),
    SecurityReporter.silent,
    DnsResolver.fixed(new Map()),
    Mailer.recording(recorder.mail),
  );

/** The runtime with the test secrets, or without secrets (`secrets: "missing"`). */
export const monitoringRuntime = (
  recorder: MonitoringRecorder,
  options: { readonly secrets?: "valid" | "missing" } = {},
): Layer.Layer<
  MonitoringRuntime,
  never,
  Scanning | SqlClient.SqlClient | SqlBatch | SecureRandom.SecureRandom
> =>
  Layer.effect(
    MonitoringRuntime,
    Effect.map(Effect.context<MonitoringBaseServices>(), (services) =>
      MonitoringRuntime.of({
        services,
        secrets:
          options.secrets === "missing"
            ? Result.fail(new InvalidSecrets({ message: "OWNERSHIP_CHALLENGE_KEY: missing" }))
            : Result.succeed(testSecrets),
      }),
    ),
  ).pipe(Layer.provide(baseServices(recorder)));

/** A transport that records each request and answers with the scripted status. */
export const monitoringOutbound = (recorder: MonitoringRecorder): Layer.Layer<MonitoringOutbound> =>
  Layer.succeed(
    MonitoringOutbound,
    MonitoringOutbound.of({
      transport: (purpose) =>
        Layer.succeed(
          OutboundTransport,
          OutboundTransport.of({
            request: (url, _method, options) =>
              Effect.gen(function* () {
                yield* Ref.update(recorder.requests, (list) => [
                  ...list,
                  { purpose, url, options },
                ]);
                const reply = yield* Ref.get(recorder.reply);
                if (reply === "timeout") {
                  return yield* new TransportError({ reason: "timeout" });
                }
                if (reply === "echo") {
                  const sent = typeof options?.body === "string" ? options.body : "";
                  const challenge = /"challenge":"([^"]+)"/u.exec(sent)?.[1] ?? "";
                  return {
                    status: 200,
                    headers: { "content-type": "application/json" },
                    body: new TextEncoder().encode(`{"challenge":"${challenge}"}`),
                    finalUrl: url,
                  };
                }
                return {
                  status: reply,
                  headers: { "content-type": "text/plain" },
                  body: new Uint8Array(),
                  finalUrl: url,
                };
              }),
            validateUrl: (url) =>
              Str.includes("127.0.0.1")(url) ? Effect.fail(new PrivateAddress()) : Effect.void,
            resolvePublicDestination: () => Effect.die("not used"),
            tcpReachable: () => Effect.succeed(true),
          }),
        ),
    }),
  );
