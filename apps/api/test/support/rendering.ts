/**
 * In-memory services of the rendering unit for the API tests, and a
 * completed scan made by the real scan workflow with a scripted runner.
 */
import { Leads } from "@isagentready/db/Leads";
import { Scanning } from "@isagentready/db/Scanning";
import type { ScanResult } from "@isagentready/scan-runner/protocol";
import { completeResult } from "./results.ts";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { RequestQuota } from "../../src/http/frame/rateLimit.ts";
import { acquire, emptyGate, type GateState, release } from "../../src/rendering/gate.ts";
import { OgLocks } from "../../src/rendering/og.ts";
import {
  gatePolicy,
  ReportConfig,
  type ReportSettings,
} from "../../src/rendering/reportPipeline.ts";
import {
  DownloadSecrets,
  PdfPrinter,
  RenderBucket,
  RenderFailed,
  RenderSlots,
  type StoredRender,
} from "../../src/rendering/services.ts";
import { ReportMailer, type ReportRequestMail } from "../../src/scanPage/services.ts";
import { initiateScans } from "../../src/scans/initiation.ts";
import { RunnerGateway, ScanWorkflow, scanPipeline } from "../../src/scans/pipeline.ts";
import { defaultScanLimits } from "../../src/scans/quota.ts";

export const SECRET = Str.repeat(40)("s");

const reportSettings: ReportSettings = {
  capacity: 2,
  dailyBudget: 100,
  renderTimeoutMs: 100,
  maxPdfBytes: 1_000_000,
  gatePollMs: 5,
  maxGateTicks: 3,
  renderRetryMs: 5,
};

export interface RenderRecorder {
  readonly objects: Map<string, StoredRender>;
  readonly prints: Ref.Ref<ReadonlyArray<string>>;
  readonly notices: Ref.Ref<ReadonlyArray<ReportRequestMail>>;
  readonly gate: Ref.Ref<GateState>;
  /** The answers of the printer, one per call; the last repeats. */
  readonly script: Ref.Ref<ReadonlyArray<"pdf" | "fail" | "html" | "slow">>;
  readonly ogLocks: Set<string>;
  readonly quotaHits: Ref.Ref<number>;
  readonly quotaLimit: Ref.Ref<number>;
}

export const makeRenderRecorder: Effect.Effect<RenderRecorder> = Effect.gen(function* () {
  return {
    objects: new Map(),
    prints: yield* Ref.make<ReadonlyArray<string>>([]),
    notices: yield* Ref.make<ReadonlyArray<ReportRequestMail>>([]),
    gate: yield* Ref.make<GateState>(emptyGate),
    script: yield* Ref.make<ReadonlyArray<"pdf" | "fail" | "html" | "slow">>(["pdf"]),
    ogLocks: new Set(),
    quotaHits: yield* Ref.make(0),
    quotaLimit: yield* Ref.make(1_000),
  };
});

const encoder = new TextEncoder();

export const renderTestServices = (
  recorder: RenderRecorder,
  secrets: ReadonlyArray<string> = [SECRET],
): ReturnType<typeof makeRenderTestServices> => makeRenderTestServices(recorder, secrets);

const makeRenderTestServices = (recorder: RenderRecorder, secrets: ReadonlyArray<string>) =>
  Layer.mergeAll(
    Layer.succeed(RenderBucket, {
      head: (key) =>
        Effect.sync(() =>
          Option.map(Option.fromNullishOr(recorder.objects.get(key)), (object) => ({
            size: object.bytes.length,
          })),
        ),
      get: (key) => Effect.sync(() => Option.fromNullishOr(recorder.objects.get(key))),
      create: (key, body, metadata) =>
        Effect.sync(() => {
          if (recorder.objects.has(key)) {
            return false;
          }
          recorder.objects.set(key, {
            bytes: body,
            contentType: metadata.contentType,
            sha256: metadata.sha256,
          });
          return true;
        }),
      remove: (key) => Effect.sync(() => void recorder.objects.delete(key)),
    }),
    Layer.succeed(PdfPrinter, {
      print: (html) =>
        Effect.gen(function* () {
          const calls = yield* Ref.updateAndGet(recorder.prints, (all) => Arr.append(all, html));
          const script = yield* Ref.get(recorder.script);
          const answer = script[Math.min(calls.length - 1, script.length - 1)] ?? "pdf";
          switch (answer) {
            case "fail":
              return yield* new RenderFailed({ reason: "scripted failure" });
            case "html":
              return { pdf: encoder.encode("<html>not a pdf"), blockedRequests: 0 };
            case "slow":
              return yield* Effect.as(Effect.sleep("5 seconds"), {
                pdf: encoder.encode("%PDF-1.7 late"),
                blockedRequests: 0,
              });
            case "pdf":
              return { pdf: encoder.encode(`%PDF-1.7 ${html.length}`), blockedRequests: 0 };
            default: {
              const exhaustive: never = answer;
              return exhaustive;
            }
          }
        }),
    }),
    Layer.succeed(RenderSlots, {
      acquire: (holder) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Ref.modify(recorder.gate, (state) => {
            const result = acquire(state, holder, now, gatePolicy(reportSettings));
            return [result.decision, result.state];
          }),
        ),
      release: (holder) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Ref.update(recorder.gate, (state) => release(state, holder, now)),
        ),
    }),
    Layer.succeed(DownloadSecrets, secrets),
    Layer.succeed(ReportMailer, {
      send: (ready) => Ref.update(recorder.notices, (all) => Arr.append(all, ready)),
    }),
    Layer.succeed(OgLocks, {
      take: (scanId) =>
        Effect.sync(() => {
          if (recorder.ogLocks.has(scanId)) {
            return "busy" as const;
          }
          recorder.ogLocks.add(scanId);
          return "taken" as const;
        }),
      free: (scanId) => Effect.sync(() => void recorder.ogLocks.delete(scanId)),
    }),
    Layer.succeed(RequestQuota, {
      hit: (_key, limit) =>
        Effect.gen(function* () {
          const hits = yield* Ref.updateAndGet(recorder.quotaHits, (n) => n + 1);
          const own = yield* Ref.get(recorder.quotaLimit);
          return hits > Math.min(limit, own)
            ? ({ _tag: "Denied", retryAfterSeconds: 60 } as const)
            : ({ _tag: "Allowed", remaining: limit - hits, resetSeconds: 3600 } as const);
        }),
    }),
    Layer.succeed(ReportConfig, reportSettings),
  );

const scanResult = (details: string): ScanResult => {
  const result = completeResult(["1.2"]);
  return {
    ...result,
    categories: Arr.map(result.categories, (category) => ({
      ...category,
      checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
        ...checkpoint,
        details,
        details_bindings: {},
      })),
    })),
  };
};

/** Runs a scan of `domain` through the scan workflow to a completed scan. */
export const completedRenderScan = (
  domain: string,
  details = "No robots.txt file was found.",
): ReturnType<typeof runCompletedScan> => runCompletedScan(domain, details);

const runCompletedScan = (domain: string, details: string) =>
  Effect.gen(function* () {
    const initiated = yield* initiateScans(
      [domain],
      { kind: "ip", ip: "192.0.2.1" },
      { limits: defaultScanLimits, startGraceMs: 60_000 },
    );
    const scanId = initiated.scans[0]?.scan.id ?? "";
    yield* ScanWorkflow.execute({ scanId }).pipe(
      Effect.provide(
        ScanWorkflow.toLayer(scanPipeline).pipe(
          Layer.provide(
            Layer.succeed(RunnerGateway, {
              settle: () => Effect.succeed(true),
              run: () =>
                Effect.succeed({ _tag: "Completed" as const, result: scanResult(details) }),
            }),
          ),
        ),
      ),
    );
    return scanId;
  });

/** A lead and a pending report request for the scan. */
export const reportRequest = (
  scanId: string,
  email = "owner@example.org",
  locale = "en",
  site: "isagentready" | "webmcpaudit" = "isagentready",
): ReturnType<typeof createReportRequest> => createReportRequest(scanId, email, locale, site);

const createReportRequest = (
  scanId: string,
  email: string,
  locale: string,
  site: "isagentready" | "webmcpaudit",
) =>
  Effect.gen(function* () {
    const leads = yield* Leads;
    const lead = yield* leads.findOrCreate({ email, companyName: null, source: site });
    const scanning = yield* Scanning;
    return yield* scanning.requestReport({ scanId, leadId: lead.lead.id, locale, site });
  });

export const leadsLayer = Leads.layer;
