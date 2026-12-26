import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { AuditRunnerHost, AuditRunnerHostLive } from "./AuditRunnerHost.ts";
import { FallowCoverageRelay, FallowCoverageRelayLive } from "./FallowCoverageRelay.ts";
import { MonitoringSiteClock, MonitoringSiteClockLive } from "./MonitoringSiteClock.ts";
import { RenderGate, RenderGateLive } from "./RenderGate.ts";
import { ScanAdmissionQueue, ScanAdmissionQueueLive } from "./ScanAdmissionQueue.ts";
import { ScanProgressHub, ScanProgressHubLive } from "./ScanProgressHub.ts";
import { ScanQuotaCounter, ScanQuotaCounterLive } from "./ScanQuotaCounter.ts";
import { ScanRunnerHost, ScanRunnerHostLive } from "./ScanRunnerHost.ts";
import { ToolRunLease, ToolRunLeaseLive } from "./ToolRunLease.ts";
import { ToolRunnerHost, ToolRunnerHostLive } from "./ToolRunnerHost.ts";

const objectLayers = Layer.mergeAll(
  ScanRunnerHostLive,
  ToolRunnerHostLive,
  AuditRunnerHostLive,
  MonitoringSiteClockLive.pipe(Layer.provide(Cloudflare.Queues.WriteQueueBinding)),
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ScanAdmissionQueueLive,
      ScanProgressHubLive,
      ScanQuotaCounterLive,
      ToolRunLeaseLive,
      RenderGateLive,
      FallowCoverageRelayLive,
      Logger.layer([Logger.consoleJson]),
    ),
  ),
);

/**
 * The init of the lightweight Durable Objects that need no module of the HTTP API. An isolate
 * that hosts only these objects runs this init and not `ApiRuntime.ts`, so the first call to a
 * new object does not wait for the modules of the HTTP API (docs/architecture/object-cold-start.md).
 *
 * `ApiRuntime.ts` registers the same layers, because the deploy reads the classes and the
 * bindings from it. This module must not import a module of the HTTP API.
 */
export const objectRuntime = Effect.all(
  [
    AuditRunnerHost,
    FallowCoverageRelay,
    MonitoringSiteClock,
    RenderGate,
    ScanAdmissionQueue,
    ScanProgressHub,
    ScanQuotaCounter,
    ScanRunnerHost,
    ToolRunLease,
    ToolRunnerHost,
  ],
  { discard: true },
).pipe(Effect.as({}), Effect.provide(objectLayers));
