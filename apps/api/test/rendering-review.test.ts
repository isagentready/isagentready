/**
 * Regression tests for the findings of the review of the rendering unit.
 * Each test failed on the code before its fix.
 */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { ogFontBytes } from "@isagentready/rendering/fonts";
import { isPng, OG_CARD_VERSION, ogObjectKey } from "@isagentready/rendering/keys";
import { signDownloadToken } from "@isagentready/rendering/download-token";
import { initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?inline";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Scheduler from "effect/Scheduler";
import type * as Scope from "effect/Scope";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { WorkflowEngine } from "effect/workflow";
import { beforeAll, vi } from "vite-plus/test";
import { resolveReportDownload } from "../src/rendering/downloads.ts";
import { acquire, emptyGate, type GateState, release } from "../src/rendering/gate.ts";
import { OgFonts, ogImage, OgLocks } from "../src/rendering/og.ts";
import {
  gatePolicy,
  ReportConfig,
  ReportWorkflow,
  reportPipeline,
} from "../src/rendering/reportPipeline.ts";
import {
  PdfPrinter,
  RenderBucket,
  RenderSlots,
  RenderStorageFailed,
} from "../src/rendering/services.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import {
  leadsLayer,
  completedRenderScan as completedScan,
  makeRenderRecorder,
  type RenderRecorder,
  renderTestServices,
  reportRequest,
  SECRET,
} from "./support/rendering.ts";

beforeAll(() =>
  initWasm(
    Result.getOrElse(
      Base64.decode(
        Str.slice(Option.getOrElse(Str.indexOf(",")(resvgWasm), () => -1) + 1)(resvgWasm),
      ),
      () => new Uint8Array(),
    ),
  ),
);

const baseLayer = (
  recorder: RenderRecorder,
  scanRecorder: Effect.Success<typeof makeRecorder>,
  overrides: Layer.Layer<never> = Layer.empty,
) =>
  Layer.mergeAll(
    leadsLayer.pipe(Layer.provideMerge(testServices(scanRecorder))),
    Layer.merge(renderTestServices(recorder), overrides),
    Layer.succeed(OgFonts, { load: Effect.sync(ogFontBytes) }),
    WorkflowEngine.layerMemory,
  );

const reportWorkflow = ReportWorkflow.toLayer(reportPipeline);

/** Runs one report with its own registration. Do not run two of these at the same time. */
const runReport = (requestId: string) =>
  ReportWorkflow.execute({ requestId }).pipe(Effect.provide(reportWorkflow));

/**
 * The production store compresses and hashes on the thread pool of Node.
 * That work takes real time, so the test clock cannot know when a render
 * attempt reaches its print. This store writes through to the memory store
 * and keeps each document of `put`, so a read of it does no real I/O.
 */
const cachedDocumentStore = Layer.effect(
  ScanDocumentStore,
  Effect.gen(function* () {
    const store = yield* ScanDocumentStore;
    const documents = new Map<string, unknown>();
    return ScanDocumentStore.of({
      put: (scanId, document) =>
        Effect.tap(store.put(scanId, document), () =>
          Effect.sync(() => documents.set(scanId, document)),
        ),
      putText: store.putText,
      get: (scanId, sha256) =>
        documents.has(scanId)
          ? Effect.sync(() => documents.get(scanId))
          : store.get(scanId, sha256),
    });
  }),
).pipe(Layer.provide(ScanDocumentStore.memory));

interface WorkCount {
  readonly scheduler: Scheduler.Scheduler;
  /** True when no task waits in the scheduler and no digest runs. */
  readonly idle: () => boolean;
  /** Counts the digests of `crypto.subtle` until the test ends. */
  readonly countDigests: Effect.Effect<void, never, Scope.Scope>;
}

/**
 * Counts the work that can still move a run: the tasks that wait in the
 * scheduler, and the SHA-256 digests on the thread pool of Node. The workflow
 * engine hashes each execution id with `crypto.subtle.digest`.
 */
const countWork = (parent: Scheduler.Scheduler): WorkCount => {
  let tasks = 0;
  let digests = 0;
  return {
    idle: () => tasks === 0 && digests === 0,
    scheduler: {
      executionMode: parent.executionMode,
      shouldYield: (fiber) => parent.shouldYield(fiber),
      makeDispatcher: () => {
        const dispatcher = parent.makeDispatcher();
        return {
          scheduleTask: (task, priority) => {
            tasks += 1;
            dispatcher.scheduleTask(() => {
              tasks -= 1;
              task();
            }, priority);
          },
          flush: () => dispatcher.flush(),
        };
      },
    },
    countDigests: Effect.asVoid(
      Effect.acquireRelease(
        Effect.sync(() => {
          const digest = crypto.subtle.digest.bind(crypto.subtle);
          return vi
            .spyOn(crypto.subtle, "digest")
            .mockImplementation((algorithm: AlgorithmIdentifier, data: BufferSource) => {
              digests += 1;
              return digest(algorithm, data).finally(() => {
                digests -= 1;
              });
            });
        }),
        (spy) => Effect.sync(() => spy.mockRestore()),
      ),
    ),
  };
};

/**
 * Moves the test clock to `until`, one deadline at a time. Before each move,
 * the counted work runs out, so each run waits inside the program. A loaded
 * machine makes the test slower, not different.
 */
const advanceSettled = (work: WorkCount, until: number): Effect.Effect<void> =>
  Effect.gen(function* () {
    const clock = yield* TestClock.testClockWith(Effect.succeed);
    for (;;) {
      while (!work.idle()) {
        yield* Effect.yieldNow;
      }
      const { timestamp, sleeps } = clock.stateUnsafe();
      if (timestamp >= until) {
        return;
      }
      const next = Option.match(Arr.head(sleeps), {
        onNone: () => until,
        onSome: ([deadline]) => Math.min(deadline, until),
      });
      yield* TestClock.setTime(Math.max(next, timestamp));
    }
  });

describe("render gate lease", () => {
  it.effect("keeps the slot through every attempt of a render, so the capacity holds", () =>
    Effect.gen(function* () {
      const scanRecorder = yield* makeRecorder;
      const recorder = yield* makeRenderRecorder;
      // The production defaults: capacity 2, a time limit of 45 s, a retry wait of 5 s.
      const settings = yield* ReportConfig;
      const policy = gatePolicy(settings);
      const gate = yield* Ref.make<GateState>(emptyGate);
      const active = yield* Ref.make(0);
      const peak = yield* Ref.make(0);
      const prints = yield* Ref.make<ReadonlyArray<number>>([]);
      const uncovered = yield* Ref.make<ReadonlyArray<number>>([]);
      /** Records the time when fewer than `running` slots last until `until`. */
      const checkLeases = (running: number, until: number): Effect.Effect<void> =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const { slots } = yield* Ref.get(gate);
          const covered = Arr.filter(Record.values(slots), (end) => end >= until).length;
          if (covered < running) {
            yield* Ref.update(uncovered, (times) => Arr.append(times, now));
          }
        });
      const overrides = Layer.mergeAll(
        cachedDocumentStore,
        Layer.succeed(ReportConfig, settings),
        Layer.succeed(RenderSlots, {
          acquire: (holder) =>
            Effect.flatMap(Clock.currentTimeMillis, (now) =>
              Ref.modify(gate, (state) => {
                const result = acquire(state, holder, now, policy);
                return [result.decision, result.state];
              }),
            ),
          release: (holder) =>
            Effect.flatMap(Clock.currentTimeMillis, (now) =>
              Ref.update(gate, (state) => release(state, holder, now)),
            ),
        }),
        // A browser that hangs: each print runs to the time limit.
        Layer.succeed(PdfPrinter, {
          print: () =>
            Effect.acquireUseRelease(
              Effect.gen(function* () {
                const running = yield* Ref.updateAndGet(active, (n) => n + 1);
                const now = yield* Clock.currentTimeMillis;
                yield* Ref.update(prints, (times) => Arr.append(times, now));
                yield* Ref.update(peak, (top) => Math.max(top, running));
                // A print that starts needs a lease that lasts to its time limit.
                yield* checkLeases(running, now + settings.renderTimeoutMs);
              }),
              () => Effect.never,
              () =>
                Effect.gen(function* () {
                  // A print that ends still needs its lease: a slot that is
                  // free while a print runs lets another run take it.
                  const now = yield* Clock.currentTimeMillis;
                  yield* checkLeases(yield* Ref.get(active), now + 1);
                  yield* Ref.update(active, (n) => n - 1);
                }),
            ),
        }),
      );
      const work = countWork(yield* Scheduler.Scheduler);
      yield* work.countDigests;
      yield* Effect.gen(function* () {
        const fibers: Array<Fiber.Fiber<void, unknown>> = [];
        for (const domain of ["a.example.com", "b.example.com", "c.example.com", "d.example.com"]) {
          const request = yield* reportRequest(yield* completedScan(domain), `o@${domain}`);
          fibers.push(yield* Effect.forkChild(ReportWorkflow.execute({ requestId: request.id })));
        }
        // The clock moves only when the runs have no work left. A loop that
        // moves the clock each second also moves it while a run waits for
        // real I/O between its slot and its print. On a loaded machine that
        // I/O is slow, the lease ends, and a third run takes a slot.
        yield* advanceSettled(work, 200_000);
        for (const fiber of fibers) {
          yield* Fiber.interrupt(fiber);
        }
        // The first two runs print at 0 s, at 50 s and at 105 s. The waits
        // between the attempts are 5 s and 10 s. These runs free their slots
        // at 150 s. Then the other two runs take the slots and retry at 200 s.
        expect(yield* Ref.get(prints)).toEqual([
          0, 0, 50_000, 50_000, 105_000, 105_000, 150_000, 150_000, 200_000, 200_000,
        ]);
        expect(yield* Ref.get(peak)).toBeLessThanOrEqual(settings.capacity);
        expect(yield* Ref.get(uncovered)).toEqual([]);
      }).pipe(
        // One registration for all runs, as in the Worker. The engine continues
        // each run in the scope of the last registration.
        Effect.provide(
          reportWorkflow.pipe(Layer.provideMerge(baseLayer(recorder, scanRecorder, overrides))),
        ),
        // Every fiber of the block, the layers included, runs on the counted
        // scheduler. A task leaves the count when it starts, so the check in
        // `advanceSettled` does not count its own task.
        Effect.provideService(Scheduler.Scheduler, work.scheduler),
      );
    }),
  );

  it.live("frees the slot when the render step dies", () =>
    Effect.gen(function* () {
      const scanRecorder = yield* makeRecorder;
      const recorder = yield* makeRenderRecorder;
      const dying = Layer.succeed(PdfPrinter, { print: () => Effect.die("browser crashed") });
      yield* Effect.gen(function* () {
        const request = yield* reportRequest(yield* completedScan("site.example.com"));
        const exit = yield* Effect.exit(runReport(request.id));
        expect(Exit.isFailure(exit)).toBe(true);
        expect((yield* Ref.get(recorder.gate)).slots).toEqual({});
      }).pipe(Effect.provide(baseLayer(recorder, scanRecorder, dying)));
    }),
  );
});

describe("OG lock", () => {
  it.effect("reads the bucket again after the lock and does not render a stored image again", () =>
    Effect.gen(function* () {
      const scanRecorder = yield* makeRecorder;
      const recorder = yield* makeRenderRecorder;
      const reads = yield* Ref.make(0);
      // The first read misses: another request stores the image between that read and the lock.
      const staleFirstRead = Layer.effect(
        RenderBucket,
        Effect.map(Effect.service(RenderBucket), (bucket) =>
          RenderBucket.of({
            ...bucket,
            get: (key) =>
              Effect.flatMap(
                Ref.getAndUpdate(reads, (n) => n + 1),
                (n) => (n === 0 ? Effect.succeedNone : bucket.get(key)),
              ),
          }),
        ),
      ).pipe(Layer.provide(renderTestServices(recorder)));
      yield* Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const earlier = {
          bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1),
          contentType: "image/png",
          sha256: null,
        };
        recorder.objects.set(ogObjectKey(scanId, OG_CARD_VERSION), earlier);
        const image = yield* ogImage({
          domain: "site.example.com",
          scanId: undefined,
          site: "isagentready",
          clientIp: "192.0.2.9",
          holder: "h",
        });
        expect(image._tag === "Image" && image.png).toBe(earlier.bytes);
        expect(recorder.ogLocks.size).toBe(0);
      }).pipe(Effect.provide(baseLayer(recorder, scanRecorder, staleFirstRead)));
    }),
  );

  it.effect("serves the rendered image and frees the lock when the store fails", () =>
    Effect.gen(function* () {
      const scanRecorder = yield* makeRecorder;
      const recorder = yield* makeRenderRecorder;
      const failingStore = Layer.effect(
        RenderBucket,
        Effect.map(Effect.service(RenderBucket), (bucket) =>
          RenderBucket.of({
            ...bucket,
            create: (key) => Effect.fail(new RenderStorageFailed({ key, message: "R2 down" })),
          }),
        ),
      ).pipe(Layer.provide(renderTestServices(recorder)));
      yield* Effect.gen(function* () {
        yield* completedScan("site.example.com");
        const image = yield* ogImage({
          domain: "site.example.com",
          scanId: undefined,
          site: "isagentready",
          clientIp: "192.0.2.9",
          holder: "h",
        });
        expect(image._tag === "Image" && isPng(image.png)).toBe(true);
        expect(recorder.objects.size).toBe(0);
        expect(recorder.ogLocks.size).toBe(0);
      }).pipe(Effect.provide(baseLayer(recorder, scanRecorder, failingStore)));
    }),
  );

  it.effect("names the full day as the reason of the fallback", () =>
    Effect.gen(function* () {
      const scanRecorder = yield* makeRecorder;
      const recorder = yield* makeRenderRecorder;
      const fullDay = Layer.succeed(OgLocks, {
        take: () => Effect.succeed("over_budget" as const),
        free: () => Effect.void,
      });
      yield* Effect.gen(function* () {
        yield* completedScan("site.example.com");
        const image = yield* ogImage({
          domain: "site.example.com",
          scanId: undefined,
          site: "isagentready",
          clientIp: "192.0.2.9",
          holder: "h",
        });
        expect(image).toEqual({ _tag: "Fallback", reason: "daily_budget" });
      }).pipe(Effect.provide(baseLayer(recorder, scanRecorder, fullDay)));
    }),
  );
});

describe("download during a storage failure", () => {
  it.live("fails with the storage error instead of calling a valid link invalid", () =>
    Effect.gen(function* () {
      const scanRecorder = yield* makeRecorder;
      const recorder = yield* makeRenderRecorder;
      const failing = yield* Ref.make(false);
      const bucketThatFails = Layer.effect(
        RenderBucket,
        Effect.map(Effect.service(RenderBucket), (bucket) =>
          RenderBucket.of({
            ...bucket,
            get: (key) =>
              Effect.flatMap(Ref.get(failing), (fail) =>
                fail
                  ? Effect.fail(new RenderStorageFailed({ key, message: "R2 down" }))
                  : bucket.get(key),
              ),
          }),
        ),
      ).pipe(Layer.provide(renderTestServices(recorder)));
      yield* Effect.gen(function* () {
        const created = yield* reportRequest(yield* completedScan("site.example.com"));
        yield* runReport(created.id);
        const scanning = yield* Scanning;
        const report = Option.getOrThrow(
          yield* scanning.getReportForScanAndLead(created.scan_id, created.lead_id),
        );
        const token = yield* signDownloadToken({
          secret: SECRET,
          reportId: report.id,
          nowMillis: yield* Clock.currentTimeMillis,
        });
        yield* Ref.set(failing, true);
        const error = yield* Effect.flip(resolveReportDownload(token));
        expect(error._tag).toBe("@isagentready/api/RenderStorageFailed");
      }).pipe(Effect.provide(baseLayer(recorder, scanRecorder, bucketThatFails)));
    }),
  );
});
