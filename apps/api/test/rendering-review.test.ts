/**
 * Regression tests for the findings of the review of the rendering unit.
 * Each test failed on the code before its fix.
 */
import { describe, expect, it } from "@effect/vitest";
import { Scanning } from "@isagentready/db/Scanning";
import { ogFontBytes } from "@isagentready/rendering/fonts";
import { OG_CARD_VERSION, ogObjectKey } from "@isagentready/rendering/keys";
import { signDownloadToken } from "@isagentready/rendering/download-token";
import { initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?inline";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { WorkflowEngine } from "effect/workflow";
import { beforeAll } from "vite-plus/test";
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
    Layer.succeed(OgFonts, ogFontBytes()),
    WorkflowEngine.layerMemory,
  );

const runReport = (requestId: string) =>
  ReportWorkflow.execute({ requestId }).pipe(
    Effect.provide(ReportWorkflow.toLayer(reportPipeline)),
  );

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
      const overrides = Layer.mergeAll(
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
              Effect.flatMap(
                Ref.updateAndGet(active, (n) => n + 1),
                (now) => Ref.update(peak, (top) => Math.max(top, now)),
              ),
              () => Effect.never,
              () => Ref.update(active, (n) => n - 1),
            ),
        }),
      );
      yield* Effect.gen(function* () {
        const fibers: Array<Fiber.Fiber<void, unknown>> = [];
        for (const domain of ["a.example.com", "b.example.com", "c.example.com", "d.example.com"]) {
          const request = yield* reportRequest(yield* completedScan(domain), `o@${domain}`);
          fibers.push(yield* Effect.forkChild(runReport(request.id)));
        }
        for (let second = 0; second < 200; second += 1) {
          yield* TestClock.adjust("1 second");
        }
        for (const fiber of fibers) {
          yield* Fiber.interrupt(fiber);
        }
        expect(yield* Ref.get(peak)).toBeLessThanOrEqual(settings.capacity);
      }).pipe(Effect.provide(baseLayer(recorder, scanRecorder, overrides)));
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
