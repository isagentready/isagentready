/** The cron sweep, the cancel and the progress lookup of a page scan. */
import { describe, expect, it } from "@effect/vitest";
import { PageScanning } from "@isagentready/db/PageScanning";
import { Scanning } from "@isagentready/db/Scanning";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import { cancelScan, issueCancelToken } from "../src/scans/cancel.ts";
import {
  cleanupPageScans,
  cleanupScans,
  defaultCleanupSettings,
  STALE_MESSAGE,
} from "../src/scans/cleanup.ts";
import { initiateScans, type InitiationSettings } from "../src/scans/initiation.ts";
import { PageScansEnabled } from "../src/scans/kind.ts";
import { initiatePageScan, PageScanWorkflows } from "../src/scans/pageInitiation.ts";
import { progressScan } from "../src/scans/progressState.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import { makeRecorder, type Recorder, type TestServices, testServices } from "./support/harness.ts";

const settings: InitiationSettings = { limits: defaultScanLimits, startGraceMs: 60_000 };
const actor = { kind: "ip", ip: "198.51.100.7" } as const;

const run = <A, E>(body: (recorder: Recorder) => Effect.Effect<A, E, TestServices>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    return yield* body(recorder).pipe(Effect.provide(testServices(recorder)));
  });

const enabled = Effect.provideService(PageScansEnabled, true);

/** A pending page scan. Its workflow is lost. */
const lostPageScan = (recorder: Recorder) =>
  Effect.gen(function* () {
    const { scan } = yield* initiatePageScan("https://example.com/docs", actor, settings);
    yield* Ref.set(recorder.live, new Set());
    yield* Ref.set(recorder.startedPages, []);
    return scan.id;
  });

const stateOf = (scanId: string) =>
  Effect.gen(function* () {
    const scan = Option.getOrThrow(yield* (yield* PageScanning).getScan(scanId));
    return [scan.status, scan.error_message];
  });

const nothing = { failed: 0, repaired: 0 };

describe("cleanupPageScans", () => {
  it.effect("starts the lost workflow of a pending page scan as a page scan", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        expect(yield* cleanupPageScans(defaultCleanupSettings)).toEqual(nothing);
        yield* TestClock.adjust("2 minutes");
        // The sweep of the site scans does not see the page scan.
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual(nothing);
        const result = yield* cleanupPageScans(defaultCleanupSettings);
        expect(result).toEqual({ failed: 0, repaired: 1 });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([scanId]);
        expect(yield* Ref.get(recorder.started)).toEqual([]);
      }),
    ),
  );

  it.effect("claims the row before it starts the workflow", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        yield* TestClock.adjust("2 minutes");
        const pageScanning = yield* PageScanning;
        const workflows = yield* PageScanWorkflows;
        const readAt = Option.getOrThrow(yield* pageScanning.getScan(scanId)).updated_at;
        const claimed = yield* Ref.make(false);
        yield* cleanupPageScans(defaultCleanupSettings).pipe(
          Effect.provideService(PageScanWorkflows, {
            ...workflows,
            start: (id) =>
              Effect.gen(function* () {
                const row = Option.getOrThrow(yield* Effect.orDie(pageScanning.getScan(id)));
                yield* Ref.set(claimed, row.updated_at > readAt);
              }),
          }),
        );
        expect(yield* Ref.get(claimed)).toBe(true);
      }),
    ),
  );

  it.effect("does not start or fail a page scan that changed after the read", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        yield* TestClock.adjust("6 minutes");
        const pageScanning = yield* PageScanning;
        const workflows = yield* PageScanWorkflows;
        const result = yield* cleanupPageScans(defaultCleanupSettings).pipe(
          Effect.provideService(PageScanWorkflows, {
            ...workflows,
            // Another run claims the row between the read and the write of this run.
            isLive: (id) =>
              Effect.gen(function* () {
                const row = Option.getOrThrow(yield* pageScanning.getScan(id));
                yield* pageScanning.claimRepair(row);
                return false;
              }).pipe(Effect.orDie),
          }),
        );
        expect(result).toEqual(nothing);
        expect(yield* stateOf(scanId)).toEqual(["pending", null]);
        expect(yield* Ref.get(recorder.stopped)).toEqual([]);
      }),
    ),
  );

  it.effect("fails a page scan without a workflow after five minutes and stops it", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        yield* TestClock.adjust("6 minutes");
        const result = yield* cleanupPageScans(defaultCleanupSettings);
        expect(result).toEqual({ failed: 1, repaired: 0 });
        expect(yield* stateOf(scanId)).toEqual(["failed", STALE_MESSAGE]);
        expect(yield* Ref.get(recorder.stopped)).toEqual([scanId]);
      }),
    ),
  );

  it.effect("fails a running page scan with a live workflow only after 30 minutes", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        yield* Ref.set(recorder.live, new Set([scanId]));
        yield* (yield* PageScanning).markRunning(scanId);
        yield* TestClock.adjust("29 minutes");
        expect(yield* cleanupPageScans(defaultCleanupSettings)).toEqual(nothing);
        yield* TestClock.adjust("2 minutes");
        const result = yield* cleanupPageScans(defaultCleanupSettings);
        expect(result).toEqual({ failed: 1, repaired: 0 });
      }),
    ),
  );
});

describe("the cancel and the progress of a page scan id", () => {
  it.effect("the cancel token cancels the page scan and stops its workflow", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        const token = Option.getOrThrow(yield* issueCancelToken(scanId));
        expect(yield* Effect.flip(cancelScan(scanId, "other"))).toMatchObject({
          _tag: "@isagentready/api/CancelNotAuthorized",
        });
        yield* cancelScan(scanId, token);
        expect(yield* stateOf(scanId)).toEqual(["canceled", null]);
        expect(yield* Ref.get(recorder.stopped)).toEqual([scanId]);
        expect(yield* Effect.flip(cancelScan(scanId, token))).toMatchObject({
          _tag: "@isagentready/api/ScanNotCancelable",
        });
      }).pipe(enabled),
    ),
  );

  it.effect("while page scans are off, neither the cancel nor the progress reads a page scan", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* lostPageScan(recorder);
        const token = Option.getOrThrow(yield* issueCancelToken(scanId));
        expect(yield* Effect.flip(cancelScan(scanId, token))).toMatchObject({
          _tag: "@isagentready/api/ScanNotCancelable",
        });
        expect(yield* stateOf(scanId)).toEqual(["pending", null]);
        expect(yield* progressScan(scanId)).toEqual(Option.none());
      }),
    ),
  );

  it.effect("the progress lookup finds a site scan and a page scan, and no unknown id", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const pageId = yield* lostPageScan(recorder);
        yield* (yield* PageScanning).failScan(pageId, "broken");
        const site = yield* initiateScans(["example.com"], actor, settings);
        const siteId = site.scans[0]?.scan.id ?? "";
        yield* (yield* Scanning).cancelScan(siteId);
        expect(Option.getOrThrow(yield* progressScan(pageId))).toMatchObject({
          status: "failed",
          error_message: "broken",
        });
        expect(Option.getOrThrow(yield* progressScan(siteId))).toMatchObject({
          status: "canceled",
        });
        const unknown = yield* progressScan("00000000-0000-4000-8000-000000000000");
        expect(Option.isNone(unknown)).toBe(true);
      }).pipe(enabled),
    ),
  );
});
