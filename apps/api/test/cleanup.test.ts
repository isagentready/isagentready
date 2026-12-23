/** Ports of the stale cleanup cases of `job_lifecycle_test.exs`, plus the start repair. */
import { describe, expect, it } from "@effect/vitest";
import { Scanning } from "@isagentready/db/Scanning";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import { cleanupScans, defaultCleanupSettings, STALE_MESSAGE } from "../src/scans/cleanup.ts";
import { initiateScans, ScanCreationFailed, ScanWorkflows } from "../src/scans/initiation.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import { makeRecorder, type Recorder, type TestServices, testServices } from "./support/harness.ts";

const pending = (domain: string) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const website = yield* scanning.findOrCreateWebsite({ url: `https://${domain}/`, domain });
    const [scan] = yield* scanning.createScans([{ kind: "new", websiteId: website.id }], {
      methodologyVersion: "2026-10-30",
    });
    return scan?.id ?? "";
  });

const statusOf = (scanId: string) =>
  Effect.flatMap(Effect.service(Scanning), (scanning) =>
    Effect.map(
      scanning.getScan(scanId),
      Option.map((scan) => [scan.status, scan.error_message]),
    ),
  );

const run = <A, E>(body: (recorder: Recorder) => Effect.Effect<A, E, TestServices>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    return yield* body(recorder).pipe(Effect.provide(testServices(recorder)));
  });

describe("cleanupScans", () => {
  it.effect("fails an old pending scan without a live workflow and stops it", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* pending("stale.example.com");
        yield* TestClock.adjust("6 minutes");
        const result = yield* cleanupScans(defaultCleanupSettings);
        expect(result).toEqual({ failed: 1, repaired: 0 });
        expect(yield* statusOf(scanId)).toEqual(Option.some(["failed", STALE_MESSAGE]));
        expect(yield* Ref.get(recorder.stopped)).toEqual([scanId]);
        expect(yield* Ref.get(recorder.updates)).toEqual([
          { scanId, update: { _tag: "Failed", error: STALE_MESSAGE } },
        ]);
      }),
    ),
  );

  it.effect("keeps an old pending scan while its workflow is live", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* pending("queued.example.com");
        yield* Ref.set(recorder.live, new Set([scanId]));
        yield* TestClock.adjust("6 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 0, repaired: 0 });
        // The limit of 30 minutes is for a running scan only: the queue has its own limit.
        yield* TestClock.adjust("30 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 0, repaired: 0 });
        expect(yield* statusOf(scanId)).toEqual(Option.some(["pending", null]));
      }),
    ),
  );

  it.effect("starts the workflow of a pending scan whose start was lost", () =>
    run((recorder) =>
      Effect.gen(function* () {
        // The test clock starts at 0, which hides an error in the age of a scan.
        yield* TestClock.adjust("1 day");
        const scanId = yield* pending("lost.example.com");
        yield* TestClock.adjust("2 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 0, repaired: 1 });
        expect(yield* Ref.get(recorder.started)).toEqual([scanId]);
        expect(yield* statusOf(scanId)).toEqual(Option.some(["pending", null]));
      }),
    ),
  );

  // The request read the scan without a live workflow, then the sweep repaired it.
  it.effect("a request does not replace a scan that the sweep repaired after the read", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* pending("repaired.example.com");
        yield* TestClock.adjust("2 minutes");
        const services = yield* Effect.context<TestServices>();
        const workflows = yield* ScanWorkflows;
        const sweep = cleanupScans(defaultCleanupSettings).pipe(
          Effect.provideContext(services),
          Effect.orDie,
        );
        const result = yield* initiateScans(
          ["repaired.example.com"],
          { kind: "ip", ip: "198.51.100.7" },
          { limits: defaultScanLimits, startGraceMs: 60_000 },
        ).pipe(
          Effect.provideService(ScanWorkflows, {
            ...workflows,
            isLive: (id) => Effect.tap(workflows.isLive(id), () => sweep),
          }),
        );
        expect(result.unitsConsumed).toBe(0);
        expect(result.scans[0]?.state).toBe("active");
        expect(result.scans[0]?.scan.id).toBe(scanId);
        expect(yield* Ref.get(recorder.started)).toEqual([scanId]);
        expect(yield* Ref.get(recorder.updates)).toEqual([]);
        expect(yield* statusOf(scanId)).toEqual(Option.some(["pending", null]));
      }),
    ),
  );

  it.effect("does not start the workflow of a scan that changed after the read", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* pending("replaced.example.com");
        yield* TestClock.adjust("2 minutes");
        const scanning = yield* Scanning;
        const workflows = yield* ScanWorkflows;
        const result = yield* cleanupScans(defaultCleanupSettings).pipe(
          Effect.provideService(ScanWorkflows, {
            ...workflows,
            isLive: (id) => scanning.failScan(id, "replaced").pipe(Effect.orDie, Effect.as(false)),
          }),
        );
        expect(result).toEqual({ failed: 0, repaired: 0 });
        expect(yield* Ref.get(recorder.started)).toEqual([]);
        expect(yield* statusOf(scanId)).toEqual(Option.some(["failed", "replaced"]));
      }),
    ),
  );

  // The slow run read the scan without a live workflow, then the next run repaired it.
  it.effect("does not fail a scan that another run repaired after the read", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* pending("parallel.example.com");
        yield* TestClock.adjust("6 minutes");
        const scanning = yield* Scanning;
        const workflows = yield* ScanWorkflows;
        const result = yield* cleanupScans(defaultCleanupSettings).pipe(
          Effect.provideService(ScanWorkflows, {
            ...workflows,
            isLive: (id) =>
              scanning
                .getScan(id)
                .pipe(
                  Effect.flatMap(Effect.fromOption),
                  Effect.flatMap(scanning.claimRepair),
                  Effect.andThen(workflows.start(id)),
                  Effect.orDie,
                  Effect.as(false),
                ),
          }),
        );
        expect(result).toEqual({ failed: 0, repaired: 0 });
        expect(yield* Ref.get(recorder.stopped)).toEqual([]);
        expect(yield* Ref.get(recorder.updates)).toEqual([]);
        expect(yield* statusOf(scanId)).toEqual(Option.some(["pending", null]));
      }),
    ),
  );

  // The next run reads the claim of a repair while the workflow start still runs.
  it.effect("fails a stale pending scan only one minute after its last repair", () =>
    run(() =>
      Effect.gen(function* () {
        const scanId = yield* pending("starting.example.com");
        const sweep = cleanupScans(defaultCleanupSettings).pipe(
          Effect.provideService(ScanWorkflows, {
            isLive: () => Effect.succeed(false),
            start: () => Effect.fail(new ScanCreationFailed({ reason: "engine down" })),
          }),
        );
        yield* TestClock.adjust("299 seconds");
        expect(yield* sweep).toEqual({ failed: 0, repaired: 0 });
        yield* TestClock.adjust("2 seconds");
        expect(yield* sweep).toEqual({ failed: 0, repaired: 0 });
        expect(yield* statusOf(scanId)).toEqual(Option.some(["pending", null]));
        yield* TestClock.adjust("58 seconds");
        expect(yield* sweep).toEqual({ failed: 1, repaired: 0 });
        expect(yield* statusOf(scanId)).toEqual(Option.some(["failed", STALE_MESSAGE]));
      }),
    ),
  );

  // A repair moves the scan to the end of the read order.
  it.effect("tries each repair one time in a run when the starts fail", () =>
    run(() =>
      Effect.gen(function* () {
        const first = yield* pending("first.example.com");
        const second = yield* pending("second.example.com");
        yield* TestClock.adjust("2 minutes");
        const starts: Array<string> = [];
        const result = yield* cleanupScans({ ...defaultCleanupSettings, batchSize: 1 }).pipe(
          Effect.provideService(ScanWorkflows, {
            isLive: () => Effect.succeed(false),
            start: (scanId) =>
              Effect.sync(() => starts.push(scanId)).pipe(
                Effect.andThen(TestClock.adjust("1 second")),
                Effect.andThen(Effect.fail(new ScanCreationFailed({ reason: "engine down" }))),
              ),
          }),
        );
        expect(result).toEqual({ failed: 0, repaired: 0 });
        expect(starts).toHaveLength(2);
        expect(new Set(starts)).toEqual(new Set([first, second]));
      }),
    ),
  );

  it.effect("lets a running scan with a live workflow wait for a container, up to the limit", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* pending("waiting.example.com");
        const scanning = yield* Scanning;
        yield* scanning.markRunning(scanId);
        yield* Ref.set(recorder.live, new Set([scanId]));
        yield* TestClock.adjust("10 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 0, repaired: 0 });
        yield* TestClock.adjust("25 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 1, repaired: 0 });
        expect(yield* statusOf(scanId)).toEqual(Option.some(["failed", STALE_MESSAGE]));
      }),
    ),
  );

  it.effect("fails a running scan without a live workflow after the stale time", () =>
    run(() =>
      Effect.gen(function* () {
        const scanId = yield* pending("dead.example.com");
        const scanning = yield* Scanning;
        yield* scanning.markRunning(scanId);
        yield* TestClock.adjust("4 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 0, repaired: 0 });
        yield* TestClock.adjust("2 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 1, repaired: 0 });
      }),
    ),
  );

  it.effect("a scan that left the active states is not a candidate", () =>
    run(() =>
      Effect.gen(function* () {
        const scanId = yield* pending("race.example.com");
        const scanning = yield* Scanning;
        yield* TestClock.adjust("6 minutes");
        yield* scanning.cancelScan(scanId);
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 0, repaired: 0 });
        expect(yield* statusOf(scanId)).toEqual(Option.some(["canceled", null]));
      }),
    ),
  );

  it.effect("skips a scan whose workflow status fails and checks the next scans", () =>
    run(() =>
      Effect.gen(function* () {
        const unknown = yield* pending("unknown.example.com");
        yield* TestClock.adjust("1 minute");
        const stale = yield* pending("stale.example.com");
        yield* TestClock.adjust("6 minutes");
        const result = yield* cleanupScans(defaultCleanupSettings).pipe(
          Effect.provideService(ScanWorkflows, {
            isLive: (scanId) =>
              scanId === unknown
                ? Effect.die(new Error("workflow status failed"))
                : Effect.succeed(false),
            start: () => Effect.void,
          }),
        );
        expect(result).toEqual({ failed: 1, repaired: 0 });
        expect(yield* statusOf(unknown)).toEqual(Option.some(["pending", null]));
        expect(yield* statusOf(stale)).toEqual(Option.some(["failed", STALE_MESSAGE]));
      }),
    ),
  );

  it.effect("logs a fixed reason, not the error text, when a workflow status fails", () =>
    run(() =>
      Effect.gen(function* () {
        const scanId = yield* pending("unknown.example.com");
        yield* TestClock.adjust("6 minutes");
        const lines: Array<string> = [];
        const capture = Logger.layer([
          Logger.map(Logger.formatJson, (line) => {
            lines.push(line);
          }),
        ]);
        yield* cleanupScans(defaultCleanupSettings).pipe(
          Effect.provideService(ScanWorkflows, {
            isLive: () =>
              Effect.orDie(
                Effect.tryPromise(() =>
                  Promise.reject(
                    new Error("status of https://unknown.example.com/?probe=1 failed"),
                  ),
                ),
              ),
            start: () => Effect.void,
          }),
          Effect.provide(capture),
        );
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(scanId);
        expect(lines[0]).toContain("workflow_status");
        expect(lines[0]).not.toContain("probe=");
      }),
    ),
  );
});
