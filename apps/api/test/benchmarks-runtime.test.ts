/**
 * Unit tests for the benchmarks runtime: `ScanStarter` bridge to
 * `initiateScans`, queue consumer batch isolation and delayed retries,
 * dead-letter handling, `sweepBenchmarks` wait-state handling, and test-hook
 * route gating.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  createCohort,
  createWave,
  rescanObservation,
  ScanStarter,
  supportedAnalysisVersion,
  supportedProfile,
} from "@isagentready/benchmarks/waves";
import { Benchmarks, finalizeDelayMillis } from "@isagentready/db/Benchmarks";
import { DatabaseError } from "@isagentready/db/Errors";
import { Outcomes } from "@isagentready/db/Outcomes";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { CrawlerSourceFetcher } from "@isagentready/outcomes/sources";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import {
  benchmarkScanStarterLayer,
  consumeBenchmarkBatch,
  handleBenchmarkBody,
  readBenchmarkDeadLetter,
  sweepBenchmarks,
} from "../src/benchmarksRuntime/consumer.ts";
import {
  BenchmarkDeadLetters,
  BenchmarkJobs,
  BenchmarkJobSendFailed,
  benchmarkJobsLayer,
  type BenchmarkSend,
  decodeBenchmarkMessage,
} from "../src/benchmarksRuntime/messages.ts";
import { benchmarksOutcomesTestRoutes } from "../src/benchmarksOutcomes/testHooks.ts";
import { ParsedBody } from "../src/http/frame/body.ts";
import { initiateScans, type InitiationSettings } from "../src/scans/initiation.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import { makeRecorder, type TestServices, testServices } from "./support/harness.ts";

const initiationSettings = (benchmarkLimit = 25): InitiationSettings => ({
  limits: {
    ...defaultScanLimits,
    benchmarkScansGlobalPerHour: benchmarkLimit,
  },
  startGraceMs: 60_000,
});

const seedCompletedScan = (domain: string, score = 80, category = "retail") =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const store = yield* ScanDocumentStore;
    const website = yield* scanning.findOrCreateWebsite({ url: `https://${domain}/`, domain });
    yield* scanning.updateWebsiteCategory(website.id, category);
    const [scan] = yield* scanning.createScans([{ kind: "fresh", websiteId: website.id }], {
      methodologyVersion: currentMethodologyVersion,
      cooldownMs: 0,
    });
    const scanId = scan?.id ?? "";
    yield* scanning.markRunning(scanId);
    const stored = yield* store.put(scanId, {
      scan: { id: scanId, profile_results: { [supportedProfile]: { score } } },
    });
    yield* scanning.completeScan({
      scanId,
      overallScore: score,
      letterGrade: "B",
      stableCoreScore: score,
      categories: [],
      ranking: {
        overallScore: score,
        letterGrade: "B",
        profileResults: null,
        v1ProfileResults: null,
        projectionVersion: 2,
      },
      documentSha256: stored.sha256,
    });
    return { website, scanId };
  });

const recordingQueue = (
  sent: Ref.Ref<ReadonlyArray<BenchmarkSend>>,
  fail?: Ref.Ref<boolean>,
): Layer.Layer<BenchmarkJobs> =>
  benchmarkJobsLayer((messages) =>
    Effect.gen(function* () {
      if (fail !== undefined && (yield* Ref.get(fail))) {
        return yield* new BenchmarkJobSendFailed();
      }
      const decoded = yield* Effect.forEach(messages, (item) =>
        Effect.map(decodeBenchmarkMessage(item.body), (message) =>
          message === undefined ? [] : [{ message, delaySeconds: item.delaySeconds }],
        ),
      );
      yield* Ref.update(sent, (list) => [...list, ...Arr.flatten(decoded)]);
    }),
  );

describe("benchmarkScanStarterLayer", () => {
  it.effect("maps created, active/cooldown busy, rate_limited, and invalid URLs", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const base = testServices(recorder);
      const starter = benchmarkScanStarterLayer(initiationSettings(1)).pipe(
        Layer.provideMerge(base),
      );
      yield* Effect.gen(function* () {
        const scanStarter = yield* ScanStarter;
        // 1. Fresh site -> created and starts workflow.
        const first = yield* scanStarter.start("https://alpha.example/", "report-1");
        expect(first.kind).toBe("created");
        if (first.kind === "created") {
          expect(yield* Ref.get(recorder.started)).toEqual([first.scanId]);
        }

        // 2. Active scan on the same site -> busy (retries after 60s).
        const busyActive = yield* scanStarter.start("https://alpha.example/", "report-1");
        expect(busyActive).toEqual({ kind: "busy" });

        // 3. Complete the scan; within cooldown -> busy.
        if (first.kind === "created") {
          const scanning = yield* Scanning;
          yield* scanning.markRunning(first.scanId);
          yield* scanning.completeScan({
            scanId: first.scanId,
            overallScore: 70,
            letterGrade: "C",
            stableCoreScore: 70,
            categories: [],
            ranking: {
              overallScore: 70,
              letterGrade: "C",
              profileResults: null,
              v1ProfileResults: null,
              projectionVersion: 2,
            },
            documentSha256: new Uint8Array(32),
          });
        }
        const busyCooldown = yield* scanStarter.start("https://alpha.example/", "report-1");
        expect(busyCooldown).toEqual({ kind: "busy" });

        // 4. Second distinct site exceeds hourly benchmark quota (limit=1) -> rate_limited.
        const limited = yield* scanStarter.start("https://beta.example/", "report-1");
        expect(limited.kind).toBe("rate_limited");
        if (limited.kind === "rate_limited") {
          expect(limited.retryAfterSeconds).toBeGreaterThanOrEqual(1);
        }

        // 5. Invalid target URL -> failed.
        const invalid = yield* scanStarter.start("https://localhost/", "report-1");
        expect(invalid).toEqual({ kind: "failed" });
      }).pipe(Effect.provide(starter));
    }),
  );

  /** Starts a benchmark scan whose D1 answer is lost. `beforeRead` runs before the read by id. */
  const startWithLostAnswer = <E>(
    beforeRead: (scanId: string) => Effect.Effect<unknown, E, TestServices>,
  ) =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      return yield* Effect.gen(function* () {
        const services = yield* Effect.context<TestServices>();
        const scanning = yield* Scanning;
        const own = yield* Ref.make("");
        const lateScanning = Layer.succeed(Scanning, {
          ...scanning,
          createScans: (plans, options) =>
            Effect.andThen(
              scanning.createScans(plans, options),
              Effect.fail(new DatabaseError({ operation: "test", message: "connection lost" })),
            ),
          getScans: ([scanId = "", ...rest]) =>
            Ref.set(own, scanId).pipe(
              Effect.andThen(beforeRead(scanId)),
              Effect.provide(services),
              Effect.orDie,
              Effect.andThen(scanning.getScans([scanId, ...rest])),
            ),
        });
        const starter = benchmarkScanStarterLayer(initiationSettings(25)).pipe(
          Layer.provide(Layer.merge(Layer.succeedContext(services), lateScanning)),
        );
        const start = yield* Effect.flatMap(Effect.service(ScanStarter), (service) =>
          service.start("https://late.example/", "report-1"),
        ).pipe(Effect.provide(starter));
        const site = Option.getOrThrow(yield* scanning.getWebsiteByDomain("late.example"));
        return { start, own: { kind: "created", scanId: yield* Ref.get(own), websiteId: site.id } };
      }).pipe(Effect.provide(testServices(recorder)));
    });

  it.effect("links its own scan when the scan completed before a late D1 answer", () =>
    Effect.gen(function* () {
      const { own, start } = yield* startWithLostAnswer((scanId) =>
        Effect.gen(function* () {
          const scanning = yield* Scanning;
          yield* scanning.markRunning(scanId);
          yield* scanning.completeScan({
            scanId,
            overallScore: 70,
            letterGrade: "C",
            stableCoreScore: 70,
            categories: [],
            ranking: {
              overallScore: 70,
              letterGrade: "C",
              profileResults: null,
              v1ProfileResults: null,
              projectionVersion: 2,
            },
            documentSha256: new Uint8Array(32),
          });
        }),
      );
      expect(start).toEqual(own);
    }),
  );

  // The failure counts for the wave. A second scan would hide it.
  it.effect("links its own scan when the scan failed before a late D1 answer", () =>
    Effect.gen(function* () {
      const { own, start } = yield* startWithLostAnswer((scanId) =>
        Effect.flatMap(Effect.service(Scanning), (scanning) =>
          scanning.failScan(scanId, "The site did not answer."),
        ),
      );
      expect(start).toEqual(own);
    }),
  );

  it.effect("does not link the scan of another client that replaced its own scan", () =>
    Effect.gen(function* () {
      const { start } = yield* startWithLostAnswer(() =>
        Effect.gen(function* () {
          yield* TestClock.adjust("61 seconds");
          const other = yield* initiateScans(
            ["https://late.example/"],
            { kind: "ip", ip: "203.0.113.9" },
            initiationSettings(),
          );
          expect(other.scans[0]?.state).toBe("created");
        }),
      );
      expect(start).toEqual({ kind: "busy" });
    }),
  );

  it.effect("propagates DatabaseError as QueryError so the queue retries and dead-letters", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const base = testServices(recorder);
      const failingScanning = Layer.effect(
        Scanning,
        Effect.map(Effect.service(Scanning), (real) =>
          Scanning.of({
            ...real,
            findOrCreateWebsite: () =>
              Effect.fail(new DatabaseError({ operation: "test", message: "d1 busy" })),
          }),
        ),
      ).pipe(Layer.provide(base));
      const starter = benchmarkScanStarterLayer(initiationSettings(25)).pipe(
        Layer.provide(Layer.merge(base, failingScanning)),
      );
      const error = yield* Effect.flip(
        Effect.flatMap(Effect.service(ScanStarter), (service) =>
          service.start("https://transient.example/", "report-1"),
        ).pipe(Effect.provide(starter)),
      );
      expect(error._tag).toBe("@isagentready/db/DatabaseError");
    }),
  );
});

describe("benchmark queue consumer", () => {
  it.effect(
    "defers rate_limited observations without stacking delayed retries and dead-letters undecodable bodies",
    () =>
      Effect.gen(function* () {
        const recorder = yield* makeRecorder;
        const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
        const dead = yield* Ref.make<ReadonlyArray<unknown>>([]);
        const base = testServices(recorder);

        const waveSetup = Effect.gen(function* () {
          yield* seedCompletedScan("retry.example");
          const now = yield* Clock.currentTimeMillis;
          yield* createCohort({
            version: "2026-q4",
            selectionCutoff: now + 1_000,
            cohortSeed: "seed",
            requestedPerStratum: { retail: 1 },
          });
          return yield* createWave({
            version: "2026-q4-r1",
            cohortVersion: "2026-q4",
            methodologyVersion: currentMethodologyVersion,
            profile: supportedProfile,
            analysisVersion: supportedAnalysisVersion,
            intendedRescanAt: now,
          });
        });

        const rateLimitedStarter = Layer.succeed(ScanStarter, {
          start: () => Effect.succeed({ kind: "rate_limited", retryAfterSeconds: 90_000 }),
        });

        const env = Layer.mergeAll(
          base,
          Benchmarks.layer.pipe(Layer.provide(base)),
          recordingQueue(sent),
          Layer.succeed(BenchmarkDeadLetters, {
            send: (body) => Ref.update(dead, (list) => [...list, body]),
          }),
          rateLimitedStarter,
        );

        yield* Effect.gen(function* () {
          const wave = yield* waveSetup;
          const observationId = wave.observations[0]?.id ?? "";

          // Rate-limited observation acks cleanly without stacking delayed retries on the queue.
          yield* handleBenchmarkBody({ _tag: "Rescan", observationId });
          expect(yield* Ref.get(sent)).toEqual([]);

          // Undecodable body goes straight to dead letters without throwing.
          yield* handleBenchmarkBody({ _tag: "Broken", secret: "do-not-log" });
          expect(yield* Ref.get(dead)).toEqual([{ _tag: "Broken", secret: "do-not-log" }]);

          // Dead-letter reader logs valid and invalid bodies cleanly.
          yield* readBenchmarkDeadLetter({ _tag: "Rescan", observationId });
          yield* readBenchmarkDeadLetter("raw-garbage");
        }).pipe(Effect.provide(env));
      }),
  );

  it.effect("isolates per-message ack and retry in a mixed batch", () =>
    Effect.gen(function* () {
      const acked: Array<string> = [];
      const retried: Array<string> = [];
      const items = [
        {
          body: { _tag: "Rescan", observationId: "obs-1" },
          ack: () => acked.push("obs-1"),
          retry: () => retried.push("obs-1"),
        },
        {
          body: { _tag: "Rescan", observationId: "obs-2" },
          ack: () => acked.push("obs-2"),
          retry: () => retried.push("obs-2"),
        },
        {
          body: { _tag: "Rescan", observationId: "obs-3" },
          ack: () => acked.push("obs-3"),
          retry: () => retried.push("obs-3"),
        },
      ];
      yield* consumeBenchmarkBatch(Stream.fromIterable(items), (body) =>
        typeof body === "object" && body !== null && Reflect.get(body, "observationId") === "obs-2"
          ? Effect.fail("boom")
          : Effect.void,
      );
      expect(acked).toEqual(["obs-1", "obs-3"]);
      expect(retried).toEqual(["obs-2"]);
    }),
  );
});

describe("sweepBenchmarks", () => {
  it.effect("enqueues due rescans, waits on pending observations, and finalizes ready waves", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
      const base = testServices(recorder);
      const env = Layer.mergeAll(
        base,
        Benchmarks.layer.pipe(Layer.provide(base)),
        recordingQueue(sent),
      );

      yield* Effect.gen(function* () {
        const a = yield* seedCompletedScan("ready-wave.example", 85, "retail");
        const b = yield* seedCompletedScan("waiting-wave.example", 65, "news");
        const now = yield* Clock.currentTimeMillis;

        // Cohort + wave 1: ready to finalize once the scan is linked.
        yield* createCohort({
          version: "cohort-ready",
          selectionCutoff: now + 1_000,
          cohortSeed: "s1",
          requestedPerStratum: { retail: 1 },
        });
        const readyWave = yield* createWave({
          version: "wave-ready",
          cohortVersion: "cohort-ready",
          methodologyVersion: currentMethodologyVersion,
          profile: supportedProfile,
          analysisVersion: supportedAnalysisVersion,
          intendedRescanAt: now - finalizeDelayMillis - 1_000,
        });
        const benchmarks = yield* Benchmarks;
        yield* benchmarks.linkObservationScan(readyWave.observations[0]?.id ?? "", {
          id: a.scanId,
          websiteId: a.website.id,
        });

        // Cohort + wave 2: due for rescan AND past finalize time, but observation still pending -> waiting.
        yield* createCohort({
          version: "cohort-waiting",
          selectionCutoff: now + 1_000,
          cohortSeed: "s2",
          requestedPerStratum: { news: 1 },
        });
        const waitingWave = yield* createWave({
          version: "wave-waiting",
          cohortVersion: "cohort-waiting",
          methodologyVersion: currentMethodologyVersion,
          profile: supportedProfile,
          analysisVersion: supportedAnalysisVersion,
          intendedRescanAt: now - finalizeDelayMillis - 1_000,
        });

        // Cohort + wave 3: a completed scan without browser evidence finalizes. The browser probe is removed.
        yield* createCohort({
          version: "cohort-no-browser",
          selectionCutoff: now + 1_000,
          cohortSeed: "s3",
          requestedPerStratum: { news: 1 },
        });
        const noBrowserWave = yield* createWave({
          version: "wave-no-browser",
          cohortVersion: "cohort-no-browser",
          methodologyVersion: currentMethodologyVersion,
          profile: supportedProfile,
          analysisVersion: supportedAnalysisVersion,
          intendedRescanAt: now - finalizeDelayMillis - 1_000,
        });
        yield* benchmarks.linkObservationScan(noBrowserWave.observations[0]?.id ?? "", {
          id: b.scanId,
          websiteId: b.website.id,
        });

        const summary = yield* sweepBenchmarks(25);
        expect(summary).toEqual({
          rescansEnqueued: 1,
          finalized: 2,
          waiting: 1,
          failed: 0,
        });
        expect(yield* Ref.get(sent)).toEqual([
          {
            message: { _tag: "Rescan", observationId: waitingWave.observations[0]?.id ?? "" },
            delaySeconds: 0,
          },
        ]);

        const finalizedReport = yield* benchmarks.getReportByVersion("wave-ready");
        expect(Option.isSome(finalizedReport)).toBe(true);
        if (Option.isSome(finalizedReport)) {
          expect(finalizedReport.value.status).toBe("ready");
          expect(finalizedReport.value.aggregate_snapshot).not.toBeNull();
          expect(finalizedReport.value.aggregate_snapshot).not.toHaveProperty("browser_tasks");
        }
        const noBrowserReport = yield* benchmarks.getReportByVersion("wave-no-browser");
        expect(Option.map(noBrowserReport, (report) => report.status)).toEqual(
          Option.some("ready"),
        );
      }).pipe(Effect.provide(env));
    }),
  );

  it.effect(
    "still finalizes due waves when enqueuing rescans fails, then reports the send error",
    () =>
      Effect.gen(function* () {
        const recorder = yield* makeRecorder;
        const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
        const failSend = yield* Ref.make(true);
        const base = testServices(recorder);
        const env = Layer.mergeAll(
          base,
          Benchmarks.layer.pipe(Layer.provide(base)),
          recordingQueue(sent, failSend),
        );

        yield* Effect.gen(function* () {
          const a = yield* seedCompletedScan("resilient.example", 90, "retail");
          yield* seedCompletedScan("pending-send.example", 70, "news");
          const now = yield* Clock.currentTimeMillis;

          yield* createCohort({
            version: "cohort-resilient",
            selectionCutoff: now + 1_000,
            cohortSeed: "s1",
            requestedPerStratum: { retail: 1 },
          });
          const readyWave = yield* createWave({
            version: "wave-resilient",
            cohortVersion: "cohort-resilient",
            methodologyVersion: currentMethodologyVersion,
            profile: supportedProfile,
            analysisVersion: supportedAnalysisVersion,
            intendedRescanAt: now - finalizeDelayMillis - 1_000,
          });
          const benchmarks = yield* Benchmarks;
          yield* benchmarks.linkObservationScan(readyWave.observations[0]?.id ?? "", {
            id: a.scanId,
            websiteId: a.website.id,
          });

          yield* createCohort({
            version: "cohort-needs-queue",
            selectionCutoff: now + 1_000,
            cohortSeed: "s2",
            requestedPerStratum: { news: 1 },
          });
          yield* createWave({
            version: "wave-needs-queue",
            cohortVersion: "cohort-needs-queue",
            methodologyVersion: currentMethodologyVersion,
            profile: supportedProfile,
            analysisVersion: supportedAnalysisVersion,
            intendedRescanAt: now - 1_000,
          });

          const error = yield* Effect.flip(sweepBenchmarks(25));
          expect(error._tag).toBe("@isagentready/api/BenchmarkJobSendFailed");

          // Finalization still succeeded despite the rescan queue failure.
          const finalized = yield* benchmarks.getReportByVersion("wave-resilient");
          expect(Option.isSome(finalized) && finalized.value.status === "ready").toBe(true);
        }).pipe(Effect.provide(env));
      }),
  );
});

type HookServices = Layer.Success<Parameters<typeof benchmarksOutcomesTestRoutes<never>>[0]>;

/** The test routes on the given services, as one function that posts to a route. */
const hookPoster = (services: Layer.Layer<HookServices>) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() =>
        HttpRouter.toWebHandler(benchmarksOutcomesTestRoutes(services, true), {
          disableLogger: true,
        }),
      ),
      (handler) => Effect.promise(handler.dispose),
    ),
    (app) => (path: string, params: Readonly<Record<string, unknown>>) =>
      Effect.promise(() =>
        app.handler(
          new Request(`https://api.example/internal/test/runtime/${path}`, { method: "POST" }),
          Context.make(ParsedBody, { params }),
        ),
      ).pipe(Effect.flatMap((response) => Effect.promise((): Promise<unknown> => response.json()))),
  );

describe("benchmarksOutcomesTestRoutes", () => {
  it.effect("returns 404 for every test route when disabled and serves sweep when enabled", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
      const base = testServices(recorder);
      const hookServices = Layer.mergeAll(
        base,
        Benchmarks.layer.pipe(Layer.provide(base)),
        Outcomes.layer.pipe(Layer.provide(base)),
        recordingQueue(sent),
        Layer.succeed(CrawlerSourceFetcher, {
          fetch: () => Effect.die("unused"),
        }),
      );
      const emptyBody = Context.make(ParsedBody, { params: {} });
      const disabledApp = HttpRouter.toWebHandler(
        benchmarksOutcomesTestRoutes(hookServices, false),
        { disableLogger: true },
      );
      const paths = [
        ["POST", "/internal/test/runtime/benchmarks/seed"],
        ["POST", "/internal/test/runtime/benchmarks/sweep"],
        ["GET", "/internal/test/runtime/benchmarks/waves/v1"],
        ["POST", "/internal/test/runtime/outcomes/refresh-sources"],
        ["POST", "/internal/test/runtime/outcomes/retention"],
      ] as const;
      yield* Effect.forEach(paths, ([method, path]) =>
        Effect.promise(() =>
          disabledApp.handler(new Request(`https://api.example${path}`, { method }), emptyBody),
        ).pipe(
          Effect.tap((response) =>
            Effect.sync(() => {
              expect(response.status, `${method} ${path}`).toBe(404);
            }),
          ),
        ),
      ).pipe(Effect.ensuring(Effect.promise(disabledApp.dispose)));

      const enabledApp = HttpRouter.toWebHandler(benchmarksOutcomesTestRoutes(hookServices, true), {
        disableLogger: true,
      });
      const sweepResponse = yield* Effect.promise(() =>
        enabledApp.handler(
          new Request("https://api.example/internal/test/runtime/benchmarks/sweep", {
            method: "POST",
          }),
          Context.make(ParsedBody, { params: { due: "rescan" } }),
        ),
      ).pipe(Effect.ensuring(Effect.promise(enabledApp.dispose)));
      expect(sweepResponse.status).toBe(200);
    }),
  );

  it.live("seeds baseline scan outside the 1-hour scan cooldown so rescan starts immediately", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const recorder = yield* makeRecorder;
        const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
        const sharedContext = yield* Layer.build(testServices(recorder));
        const sharedBase = Layer.succeedContext(sharedContext);
        const benchmarksLayer = Benchmarks.layer.pipe(Layer.provide(sharedBase));
        const hookServices = Layer.mergeAll(
          sharedBase,
          benchmarksLayer,
          Outcomes.layer.pipe(Layer.provide(sharedBase)),
          recordingQueue(sent),
          Layer.succeed(CrawlerSourceFetcher, {
            fetch: () => Effect.die("unused"),
          }),
        );
        const seedParams = {
          domain: "cooldown-check.example",
          industry: "retail",
          cohortVersion: "cohort-cooldown",
          waveVersion: "wave-cooldown",
          dueFor: "hook",
        };
        const app = HttpRouter.toWebHandler(benchmarksOutcomesTestRoutes(hookServices, true), {
          disableLogger: true,
        });
        const response = yield* Effect.promise(() =>
          app.handler(
            new Request("https://api.example/internal/test/runtime/benchmarks/seed", {
              method: "POST",
            }),
            Context.make(ParsedBody, { params: seedParams }),
          ),
        ).pipe(Effect.ensuring(Effect.promise(app.dispose)));
        expect(response.status).toBe(200);
        const raw: unknown = yield* Effect.promise(() => response.json());
        const payload = yield* Schema.decodeUnknownEffect(
          Schema.Struct({ observationIds: Schema.Array(Schema.String) }),
        )(raw);
        const observationId = payload.observationIds[0] ?? "";
        expect(observationId.length).toBeGreaterThan(0);

        // Run rescanObservation through the real benchmarkScanStarterLayer (default 1-hour cooldown).
        const env = Layer.merge(
          benchmarksLayer,
          benchmarkScanStarterLayer(initiationSettings(25)).pipe(Layer.provide(sharedBase)),
        );
        const outcome = yield* rescanObservation(observationId).pipe(Effect.provide(env));
        expect(outcome).toEqual({ kind: "done" });
        const started = yield* Ref.get(recorder.started);
        expect(started).toHaveLength(1);
        const linked = yield* Effect.flatMap(Effect.service(Benchmarks), (benchmarks) =>
          benchmarks.getObservation(observationId),
        ).pipe(Effect.provide(env));
        expect(Option.isSome(linked) && linked.value.scan_id === started[0]).toBe(true);
      }),
    ),
  );

  it.live("leaves a seeded wave to the hook sweep when the cron sweep runs before each step", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const recorder = yield* makeRecorder;
        const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
        const base = Layer.succeedContext(yield* Layer.build(testServices(recorder)));
        const benchmarksLayer = Benchmarks.layer.pipe(Layer.provide(base));
        const hookServices = Layer.mergeAll(
          base,
          benchmarksLayer,
          Outcomes.layer.pipe(Layer.provide(base)),
          recordingQueue(sent),
          Layer.succeed(CrawlerSourceFetcher, { fetch: () => Effect.die("unused") }),
        );
        const post = yield* hookPoster(hookServices);

        yield* post("benchmarks/seed", {
          domain: "cron-order.example",
          industry: "retail",
          cohortVersion: "cohort-cron-order",
          waveVersion: "wave-cron-order",
          dueFor: "hook",
        });

        yield* Effect.gen(function* () {
          const idle = { rescansEnqueued: 0, finalized: 0, waiting: 0, failed: 0 };
          const benchmarks = yield* Benchmarks;
          const waveStatus = Effect.map(
            benchmarks.getReportByVersion("wave-cron-order"),
            Option.map((report) => report.status),
          );

          // The cron sweep before the first hook sweep.
          expect(yield* sweepBenchmarks()).toEqual(idle);
          expect(yield* post("benchmarks/sweep", { due: "rescan" })).toEqual({
            ...idle,
            rescansEnqueued: 1,
          });

          const observationId = (yield* Ref.get(sent))[0]?.message.observationId ?? "";
          const rescan = yield* seedCompletedScan("cron-order.example");
          yield* benchmarks.linkObservationScan(observationId, {
            id: rescan.scanId,
            websiteId: rescan.website.id,
          });

          // The cron sweep between the end of the scan and the last hook sweep.
          expect(yield* sweepBenchmarks()).toEqual(idle);
          expect(yield* waveStatus).toEqual(Option.some("collecting"));
          expect(yield* post("benchmarks/sweep", { due: "finalize" })).toEqual({
            ...idle,
            finalized: 1,
          });
          expect(yield* waveStatus).toEqual(Option.some("ready"));

          // A wave that is due for the cron is work of the cron sweep.
          yield* post("benchmarks/seed", {
            domain: "cron-wave.example",
            industry: "news",
            cohortVersion: "cohort-cron-wave",
            waveVersion: "wave-cron-wave",
            dueFor: "cron",
          });
          expect(yield* sweepBenchmarks()).toEqual({ ...idle, rescansEnqueued: 1, waiting: 1 });
        }).pipe(Effect.provide(hookServices));
      }),
    ),
  );

  it.live("leaves the finalize to the second hook sweep when the scan ends during the first", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const recorder = yield* makeRecorder;
        const base = Layer.succeedContext(yield* Layer.build(testServices(recorder)));
        const benchmarksLayer = Benchmarks.layer.pipe(Layer.provide(base));
        const services = Layer.merge(base, benchmarksLayer);
        // The consumer and the scan are complete before the send of the sweep returns.
        const instantJobs = benchmarkJobsLayer((messages) =>
          Effect.forEach(
            messages,
            (item) =>
              Effect.gen(function* () {
                const message = yield* decodeBenchmarkMessage(item.body);
                const rescan = yield* seedCompletedScan("fast-scan.example");
                yield* Effect.flatMap(Benchmarks, (benchmarks) =>
                  benchmarks.linkObservationScan(message?.observationId ?? "", {
                    id: rescan.scanId,
                    websiteId: rescan.website.id,
                  }),
                );
              }),
            { discard: true },
          ).pipe(Effect.provide(services), Effect.orDie),
        );
        const post = yield* hookPoster(
          Layer.mergeAll(
            services,
            Outcomes.layer.pipe(Layer.provide(base)),
            instantJobs,
            Layer.succeed(CrawlerSourceFetcher, { fetch: () => Effect.die("unused") }),
          ),
        );
        yield* post("benchmarks/seed", {
          domain: "fast-scan.example",
          industry: "retail",
          cohortVersion: "cohort-fast-scan",
          waveVersion: "wave-fast-scan",
          dueFor: "hook",
        });
        const idle = { rescansEnqueued: 0, finalized: 0, waiting: 0, failed: 0 };
        expect(yield* post("benchmarks/sweep", { due: "rescan" })).toEqual({
          ...idle,
          rescansEnqueued: 1,
        });
        expect(yield* post("benchmarks/sweep", { due: "finalize" })).toEqual({
          ...idle,
          finalized: 1,
        });
      }),
    ),
  );

  it.live(
    "leaves the seeded outcomes to the hook when the cron retention runs after the seed",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const recorder = yield* makeRecorder;
          const sent = yield* Ref.make<ReadonlyArray<BenchmarkSend>>([]);
          const base = Layer.succeedContext(yield* Layer.build(testServices(recorder)));
          const cronClock = yield* Clock.Clock;
          const cronRuns = yield* Ref.make<ReadonlyArray<unknown>>([]);
          // The daily cron runs its retention between the seed and the retention of the hook.
          const outcomesLayer = Layer.effect(
            Outcomes,
            Effect.map(Outcomes, (real) =>
              Outcomes.of({
                ...real,
                applyRetention: real.applyRetention.pipe(
                  Effect.provideService(Clock.Clock, cronClock),
                  Effect.tap((deleted) => Ref.update(cronRuns, (runs) => [...runs, deleted])),
                  Effect.andThen(real.applyRetention),
                ),
              }),
            ),
          ).pipe(Layer.provide(Outcomes.layer), Layer.provide(base));
          const post = yield* hookPoster(
            Layer.mergeAll(
              base,
              Benchmarks.layer.pipe(Layer.provide(base)),
              outcomesLayer,
              recordingQueue(sent),
              Layer.succeed(CrawlerSourceFetcher, { fetch: () => Effect.die("unused") }),
            ),
          );
          expect(yield* post("outcomes/retention", { seedExpired: true })).toEqual({
            imports: 1,
            snapshots: 1,
            passes: 1,
          });
          expect(yield* Ref.get(cronRuns)).toEqual([{ imports: 0, snapshots: 0 }]);
          expect(yield* post("outcomes/retention", { seedExpired: false })).toEqual({
            imports: 0,
            snapshots: 0,
            passes: 1,
          });
        }),
      ),
  );
});
