/**
 * Regression tests of the findings of the review of the scan pipeline.
 * Each test failed on the code before its fix.
 */
import { describe, expect, it } from "@effect/vitest";
import type { ScanRow } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { ScanResult } from "@isagentready/scan-runner/protocol";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";
import { WorkflowEngine } from "effect/workflow";
import { getScan } from "../src/http/handlers/scanHandlers.ts";
import { cancelScan, ScanControl, stopEach } from "../src/scans/cancel.ts";
import { RunnerCrashed } from "../src/scans/errors.ts";
import { cleanupScans, defaultCleanupSettings } from "../src/scans/cleanup.ts";
import { ScanDocument } from "../src/scans/document.ts";
import { isoMicros } from "../src/scans/time.ts";
import { initiateScans } from "../src/scans/initiation.ts";
import {
  defaultPipelineSettings,
  PipelineConfig,
  RunnerGateway,
  ScanWorkflow,
  scanPipeline,
} from "../src/scans/pipeline.ts";
import { terminalUpdate } from "../src/scans/progressState.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import {
  makeRecorder,
  type Recorder,
  type TestServices,
  testServices,
  unitsTaken,
} from "./support/harness.ts";

const settings = { limits: defaultScanLimits, startGraceMs: 60_000 };

const run = <A, E>(body: (recorder: Recorder) => Effect.Effect<A, E, TestServices>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    return yield* body(recorder).pipe(Effect.provide(testServices(recorder)));
  });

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
      Option.map((scan) => scan.status),
    ),
  );

const request = (path: string) =>
  HttpServerRequest.fromWeb(new Request(`https://api.example/${path}`));

describe("review findings", () => {
  it.effect("GET /api/v1/scan/{domain} accepts www. and a scheme, as `normalize_domain/1`", () =>
    run(() =>
      Effect.gen(function* () {
        yield* pending("example.com");
        const statuses = yield* Effect.forEach(
          ["example.com", "www.example.com", "https://WWW.example.com"],
          (domain) =>
            Effect.map(
              getScan(domain, {}).pipe(
                Effect.provideService(
                  HttpServerRequest.HttpServerRequest,
                  request(`api/v1/scan/${domain}`),
                ),
              ),
              (response) => response.status,
            ),
        );
        expect(statuses).toEqual([202, 202, 202]);
      }),
    ),
  );

  it.effect("a URL with credentials is refused and takes no unit", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          initiateScans(
            ["https://user:pw@example.com"],
            { kind: "ip", ip: "198.51.100.7" },
            settings,
          ),
        );
        expect(error).toMatchObject({ message: "URL must not contain credentials" });
        expect(unitsTaken(recorder, "scan:198.51.100.7")).toBe(0);
      }),
    ),
  );

  it.effect("kept scans that wait for a container do not hide a dead scan from the cron job", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const live: Array<string> = [];
        for (let index = 0; index < 100; index += 1) {
          const id = yield* pending(`live${index}.example.com`);
          yield* scanning.markRunning(id);
          live.push(id);
        }
        yield* Ref.set(recorder.live, new Set(live));
        yield* TestClock.adjust("1 minute");
        const dead = yield* pending("dead.example.com");
        yield* scanning.markRunning(dead);
        yield* TestClock.adjust("6 minutes");
        const result = yield* cleanupScans(defaultCleanupSettings);
        expect(result.failed).toBe(1);
        expect(yield* statusOf(dead)).toEqual(Option.some("failed"));
      }),
    ),
  );

  it.effect("a stop that dies does not stop the cron job or the cancel", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const dyingStop = Layer.succeed(ScanControl, {
        registerCancelToken: () => Effect.void,
        isCancelToken: () => Effect.succeed(true),
        stop: () => Effect.die(new Error("instance.not_found")),
      });
      yield* Effect.gen(function* () {
        const first = yield* pending("one.example.com");
        const second = yield* pending("two.example.com");
        yield* TestClock.adjust("6 minutes");
        expect(yield* cleanupScans(defaultCleanupSettings)).toEqual({ failed: 2, repaired: 0 });
        expect([yield* statusOf(first), yield* statusOf(second)]).toEqual([
          Option.some("failed"),
          Option.some("failed"),
        ]);
        const third = yield* pending("three.example.com");
        yield* cancelScan(third, "token");
        expect(yield* statusOf(third)).toEqual(Option.some("canceled"));
      }).pipe(Effect.provide(Layer.merge(testServices(recorder), dyingStop)));
    }),
  );

  it.live("D1 keeps the completion time of the stored document", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        const initiated = yield* initiateScans(
          ["site.example.com"],
          { kind: "ip", ip: "192.0.2.1" },
          settings,
        );
        const scanId = initiated.scans[0]?.scan.id ?? "";
        const result: ScanResult = {
          categories: [],
          surfaces: [],
          training_exposure: null,
          waf_info: { detected: false },
          methodology_version: "2026-10-30",
          page_status: 200,
          final_url: "https://site.example.com/",
          scores: {
            overall_score: 50,
            letter_grade: "C",
            stable_core_score: null,
            score_components: {},
            profile_results: {},
            industry: null,
            category_weights: {},
            checkpoint_roles: {},
          },
        };
        const gateway = Layer.succeed(RunnerGateway, {
          settle: () => Effect.succeed(true),
          run: () => Effect.succeed({ _tag: "Completed" as const, result }),
        });
        const store = yield* ScanDocumentStore;
        // A slow read, as a complete step that runs later or again sees it.
        const slowStore = Layer.succeed(ScanDocumentStore, {
          put: store.put,
          putText: store.putText,
          get: (id, sha) => Effect.andThen(Effect.sleep("300 millis"), store.get(id, sha)),
        });
        yield* ScanWorkflow.execute({ scanId }).pipe(
          Effect.provide(
            ScanWorkflow.toLayer(scanPipeline).pipe(Layer.provide(Layer.merge(gateway, slowStore))),
          ),
          Effect.provideService(PipelineConfig, {
            ...defaultPipelineSettings,
            deadlineMs: 1_000,
            maxAttempts: 3,
            notReadyDelayMs: 5,
            maxNotReadyTries: 4,
          }),
        );
        const scanning = yield* Scanning;
        const scan = Option.getOrThrow(yield* scanning.getScan(scanId));
        const raw = yield* store.get(scanId, scan.document_sha256 ?? new Uint8Array());
        const document = yield* Schema.decodeUnknownEffect(ScanDocument)(raw);
        expect(document.scan.completed_at).toBe(isoMicros(scan.completed_at ?? 0));
        expect(document.scan.scan_duration_ms).toBe(scan.scan_duration_ms);
      }).pipe(Effect.provide(Layer.merge(testServices(recorder), WorkflowEngine.layerMemory)));
    }),
  );
});

describe("stopEach", () => {
  it.effect("runs each stop, also after a stop that fails or dies", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const mark = (name: string) => Effect.sync(() => void ran.push(name));
      yield* stopEach("scan-1", [
        Effect.andThen(mark("container"), Effect.die(new Error("instance.not_found"))),
        Effect.andThen(mark("queue"), Effect.fail(new RunnerCrashed({ reason: "unreachable" }))),
        mark("workflow"),
      ]);
      expect(ran).toEqual(["container", "queue", "workflow"]);
    }),
  );
});

describe("terminalUpdate", () => {
  const scan = (status: ScanRow["status"], error: string | null): ScanRow => ({
    id: "s",
    website_id: "w",
    lead_id: null,
    status,
    methodology_version: null,
    overall_score: null,
    letter_grade: null,
    stable_core_score: null,
    scan_duration_ms: null,
    error_message: error,
    started_at: null,
    completed_at: null,
    inserted_at: 0,
    updated_at: 0,
    ranking_overall_score: null,
    ranking_letter_grade: null,
    ranking_projection_version: null,
    ranking_profile_results: null,
    ranking_v1_profile_results: null,
    ranking_headline: null,
    ranking_retry_at: null,
    document_sha256: null,
  });

  it("gives the terminal update of a finished scan, and none for an active scan", () => {
    expect(terminalUpdate(scan("completed", null))).toEqual({ _tag: "Completed" });
    expect(terminalUpdate(scan("failed", "Domain not found."))).toEqual({
      _tag: "Failed",
      error: "Domain not found.",
    });
    expect(terminalUpdate(scan("canceled", null))).toEqual({ _tag: "Canceled" });
    expect(terminalUpdate(scan("running", null))).toBeUndefined();
    expect(terminalUpdate(scan("pending", null))).toBeUndefined();
  });
});
