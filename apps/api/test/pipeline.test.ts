/**
 * The scan workflow on the in-memory workflow engine. Ports of the cases of
 * `scan_job_test.exs` and `job_lifecycle_test.exs` that the workflow owns,
 * plus the retry and idempotency rules of the Cloudflare design.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError, ScanDocumentError } from "@isagentready/db/Errors";
import { Rankings } from "@isagentready/db/Rankings";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { ScanResult } from "@isagentready/scan-runner/protocol";
import type { CategoryResult } from "@isagentready/scanner/checkpoint";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { WorkflowEngine } from "effect/workflow";
import { decodeStoredScan } from "@isagentready/report/stored-scan";
import { projectionBuilder } from "../src/reports/builder.ts";
import { buildScanDocument, ScanDocument } from "../src/scans/document.ts";
import { ScanAdmission } from "../src/scans/admission.ts";
import {
  DeadlineExceeded,
  RunnerCrashed,
  RunnerNotReady,
  RunnerOutOfMemory,
} from "../src/scans/errors.ts";
import { outOfMemoryMessage } from "../src/scans/failureMessages.ts";
import { initiateScans } from "../src/scans/initiation.ts";
import {
  admissionPolicy,
  PipelineConfig,
  defaultPipelineSettings,
  type PipelineSettings,
  RunnerGateway,
  type RunnerOutcome,
  ScanWorkflow,
  scanPipeline,
} from "../src/scans/pipeline.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import { isoMicros } from "../src/scans/time.ts";
import { completeResult } from "./support/results.ts";
import {
  makeRecorder,
  type Recorder,
  type TestServices,
  testServices,
  unitsTaken,
} from "./support/harness.ts";

const category = (id: CategoryResult["category"], score: number): CategoryResult => ({
  category: id,
  score,
  max_score: 10,
  checkpoints: [
    {
      id: `${id}.1`,
      name: `${id} check`,
      status: score === 10 ? "pass" : "fail",
      score,
      max_score: 10,
      details: "d",
    },
    // A duplicate id. D1 keys checkpoints by id, so the document keeps the first.
    { id: `${id}.1`, name: "duplicate", status: "pass", score: 0, max_score: 0, details: "dup" },
  ],
});

const result = (score: number, scores: Partial<ScanResult["scores"]> = {}): ScanResult => ({
  categories: Arr.map(
    ["discovery", "structured_data", "semantics", "agent_protocols", "security"] as const,
    (id) => category(id, score),
  ),
  surfaces: [],
  training_exposure: null,
  waf_info: { detected: false },
  methodology_version: "2026-10-30",
  page_status: 200,
  final_url: "https://site.example.com/",
  scores: {
    overall_score: score * 10,
    letter_grade: score === 10 ? "A+" : "C",
    stable_core_score: null,
    score_components: { stable_core: { score: score * 10 } },
    profile_results: {},
    industry: null,
    category_weights: {},
    checkpoint_roles: {},
    ...scores,
  },
});

/** The services that a scripted answer can use, for example to change the scan meanwhile. */
type ScriptServices = Scanning | ScanDocumentStore | SqlClient.SqlClient;

type Script = ReadonlyArray<
  Effect.Effect<
    RunnerOutcome,
    RunnerNotReady | RunnerCrashed | RunnerOutOfMemory | DeadlineExceeded,
    ScriptServices
  >
>;

/** The wait for the end of the container. The default container is gone at once. */
type Settle = (scanId: string) => Effect.Effect<boolean, never, ScriptServices>;

/** A gateway that answers each call with the next scripted answer. */
const scriptedGateway = (
  script: Script,
  calls: Ref.Ref<number>,
  settle: Settle = () => Effect.succeed(true),
) =>
  Layer.effect(
    RunnerGateway,
    Effect.map(Effect.context<ScriptServices>(), (context) =>
      RunnerGateway.of({
        run: () =>
          Effect.flatMap(
            Ref.getAndUpdate(calls, (n) => n + 1),
            (n) =>
              Effect.suspend(
                () => script[Math.min(n, script.length - 1)] ?? Effect.die("no script"),
              ).pipe(Effect.provideContext(context)),
          ),
        settle: (scanId) => settle(scanId).pipe(Effect.provideContext(context)),
      }),
    ),
  );

const settings: PipelineSettings = {
  deadlineMs: 1_000,
  pageDeadlineMs: 400,
  maxAttempts: 3,
  notReadyDelayMs: 5,
  maxNotReadyTries: 4,
  capacity: 4,
  queuePollMs: 5,
  maxQueueWaitMs: 60_000,
};

/**
 * The registration of the scan workflow with a scripted gateway. The engine
 * keeps one registration for each workflow name, and each run continues in the
 * scope of the last one. Scans that run at the same time share one
 * registration, as in the Worker. If not, the scan with the last registration
 * can end first. A scan that continues after that is interrupted.
 */
const scanWorkflow = (script: Script, calls: Ref.Ref<number>, settle?: Settle) =>
  ScanWorkflow.toLayer(scanPipeline).pipe(Layer.provide(scriptedGateway(script, calls, settle)));

/** Creates one scan through the initiation and runs its registered workflow to the end. */
const executeScan = (domain: string, config: PipelineSettings) =>
  Effect.gen(function* () {
    const initiated = yield* initiateScans(
      [domain],
      { kind: "ip", ip: "192.0.2.1" },
      {
        limits: defaultScanLimits,
        startGraceMs: 60_000,
      },
    );
    const scanId = initiated.scans[0]?.scan.id ?? "";
    yield* ScanWorkflow.execute({ scanId }).pipe(Effect.provideService(PipelineConfig, config));
    const scanning = yield* Scanning;
    const scan = Option.getOrUndefined(yield* scanning.getScan(scanId));
    return { scanId, scan };
  });

/** Runs one scan with its own registration. Do not run two of these at the same time. */
const runScan = (
  recorder: Recorder,
  script: Script,
  domain = "site.example.com",
  config: PipelineSettings = settings,
  settle?: Settle,
) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0);
    const ended = yield* executeScan(domain, config).pipe(
      Effect.provide(scanWorkflow(script, calls, settle)),
    );
    return { ...ended, calls: yield* Ref.get(calls) };
  });

const withPipeline = <A, E>(
  body: (recorder: Recorder) => Effect.Effect<A, E, TestServices | WorkflowEngine.WorkflowEngine>,
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    return yield* body(recorder).pipe(
      Effect.provide(Layer.merge(testServices(recorder), WorkflowEngine.layerMemory)),
    );
  });

const updatesOf = (recorder: Recorder, scanId: string) =>
  Effect.map(Ref.get(recorder.updates), (all) =>
    Arr.map(
      Arr.filter(all, (entry) => entry.scanId === scanId),
      (entry) => entry.update._tag,
    ),
  );

const checkpointRows = (scanId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`SELECT category, checkpoint_id, status, score FROM scan_checkpoints
      WHERE scan_id = ${scanId} ORDER BY category, checkpoint_id`;
  });

describe("the public report at completion", () => {
  it.live("stores the snapshot of each locale and the canonical ranking projection", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: completeResult() }),
        ]);
        expect(scan).toMatchObject({
          status: "completed",
          ranking_overall_score: 100,
          ranking_letter_grade: "A",
          ranking_projection_version: 3,
          ranking_headline: {
            status: "scored",
            reason: null,
            categories: expect.arrayContaining([
              expect.objectContaining({ id: "access_discovery", percentage: 100, weight: 35 }),
              expect.objectContaining({ id: "agent_interfaces", percentage: null }),
            ]),
          },
        });
        const store = yield* ScanDocumentStore;
        const raw = yield* store.get(scanId, scan?.document_sha256 ?? new Uint8Array());
        const document = yield* Schema.decodeUnknownEffect(ScanDocument)(raw);
        expect(document.public_snapshot).toMatchObject({
          version: "1",
          reports: {
            en: { "3": { schema_version: "3", domain: "site.example.com" } },
            nl: { "3": { schema_version: "3" } },
          },
        });
        const rankings = yield* Rankings;
        const page = yield* rankings.summaries({});
        expect(page.entries[0]).toMatchObject({
          domain: "site.example.com",
          ranking_overall_score: 100,
          ranking_profile_results: expect.any(Object),
          ranking_v1_profile_results: expect.any(Object),
        });
      }),
    ),
  );
});

describe("scan workflow", () => {
  it.live("completes a scan: document in R2, rows and projection in D1, progress", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: { ...result(10), rule_revision: 2 } }),
        ]);
        expect(scan).toMatchObject({ status: "completed", overall_score: 100, letter_grade: "A+" });
        expect(scan?.stable_core_score).toBe(100);
        // Five checkpoints are not the current methodology: the canonical
        // report has no headline, so the ranking has none, as in Phoenix.
        expect(scan).toMatchObject({
          ranking_overall_score: null,
          ranking_letter_grade: null,
          ranking_projection_version: 3,
          ranking_headline: { status: "incomplete", reason: "contract_violation" },
        });
        const store = yield* ScanDocumentStore;
        const document = yield* store.get(scanId, scan?.document_sha256 ?? new Uint8Array());
        expect(document).toMatchObject({
          schema: "scan-document/1",
          scan: { id: scanId, status: "completed", rule_revision: 2 },
        });
        const rows = yield* checkpointRows(scanId);
        expect(rows).toHaveLength(5);
        expect(Arr.map(rows, (row) => row["status"])).toEqual(Arr.makeBy(5, () => "pass"));
        const sql = yield* SqlClient.SqlClient;
        const website = yield* sql`SELECT latest_ranked_scan_id, last_scanned_at FROM websites`;
        // A scan without a ranking headline does not rank the website.
        expect(website[0]?.["latest_ranked_scan_id"]).toBeNull();
        expect(website[0]?.["last_scanned_at"]).not.toBeNull();
        expect(yield* updatesOf(recorder, scanId)).toEqual(["Running", "Starting", "Completed"]);
      }),
    ),
  );

  it.live("stores the times and the category weights in the document that API v1 reads", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.as(Effect.sleep("20 millis"), { _tag: "Completed", result: result(10) }),
        ]);
        if (scan?.started_at == null || scan.completed_at === null) {
          return expect.unreachable("expected the times of a completed scan");
        }
        // The format has 6 fraction digits.
        expect(isoMicros(123)).toBe("1970-01-01T00:00:00.123000Z");
        const duration = scan.completed_at - scan.started_at;
        expect(duration).toBeGreaterThan(0);
        const store = yield* ScanDocumentStore;
        const document = yield* store.get(scanId, scan.document_sha256 ?? new Uint8Array());
        expect(document).toMatchObject({
          scan: { scan_duration_ms: duration, started_at: isoMicros(scan.started_at) },
          // The weights are percentages.
          categories: [
            { category: "agent_protocols", weight: 15 },
            { category: "discovery", weight: 30 },
            { category: "security", weight: 15 },
            { category: "semantics", weight: 20 },
            { category: "structured_data", weight: 20 },
          ],
        });
      }),
    ),
  );

  it.live("fails a scan on a fatal fetch error without a retry", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scan, calls } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Failed", reason: "nxdomain" }),
        ]);
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "Domain not found. Check if the URL is correct.",
          document_sha256: null,
        });
        expect(calls).toBe(1);
      }),
    ),
  );

  it.live("retries a crash and gives up after three attempts", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scan, calls } = yield* runScan(recorder, [
          Effect.fail(new RunnerCrashed({ reason: "exit 137" })),
        ]);
        expect(calls).toBe(3);
        expect(scan).toMatchObject({ status: "failed", error_message: "Scan failed: exit 137" });
      }),
    ),
  );

  it.live("ends a scan that runs out of memory with one message for exit 134 and 137", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scan, calls } = yield* runScan(recorder, [
          Effect.fail(new RunnerOutOfMemory({ exitCode: 137 })),
          Effect.fail(new RunnerOutOfMemory({ exitCode: 134 })),
          Effect.fail(new RunnerOutOfMemory({ exitCode: 134 })),
        ]);
        expect(calls).toBe(3);
        expect(scan).toMatchObject({ status: "failed", error_message: outOfMemoryMessage });
      }),
    ),
  );

  it.live("completes after a crash when a later attempt succeeds", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scan, calls } = yield* runScan(recorder, [
          Effect.fail(new RunnerCrashed({ reason: "exit 137" })),
          Effect.succeed({ _tag: "Completed", result: result(5) }),
        ]);
        expect(calls).toBe(2);
        expect(scan?.status).toBe("completed");
      }),
    ),
  );

  it.live("stops a scan past the deadline with the timeout message", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scan, calls } = yield* runScan(recorder, [
          Effect.fail(new DeadlineExceeded({ deadlineMs: 1_000 })),
        ]);
        expect(calls).toBe(3);
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "The scan took too long and was stopped. Try again later.",
        });
      }),
    ),
  );

  it.live("waits for a container that is not ready without using an attempt", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const notReady = Effect.fail(new RunnerNotReady({ reason: "provisioning" }));
        const { scanId, scan, calls } = yield* runScan(recorder, [
          notReady,
          notReady,
          notReady,
          Effect.succeed({ _tag: "Completed", result: result(5) }),
        ]);
        // Three not-ready tries do not use the three attempts of a crash.
        expect(calls).toBe(4);
        expect(scan?.status).toBe("completed");
        const updates = yield* Ref.get(recorder.updates);
        const starting = Arr.filter(
          updates,
          (entry) => entry.scanId === scanId && entry.update._tag === "Starting",
        );
        expect(
          Arr.map(starting, (entry) =>
            entry.update._tag === "Starting" ? entry.update.message : "",
          ),
        ).toEqual([
          "Starting the scanner...",
          "Waiting for a free scanner...",
          "Waiting for a free scanner...",
          "Waiting for a free scanner...",
        ]);
        expect(yield* updatesOf(recorder, scanId)).not.toContain("Failed");
      }),
    ),
  );

  it.effect("waits the full delay before each new try to get a container", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const config: PipelineSettings = { ...settings, notReadyDelayMs: 10_000 };
        const tries: Array<number> = [];
        const notReady = Effect.flatMap(Clock.currentTimeMillis, (now) => {
          tries.push(now);
          return Effect.fail(new RunnerNotReady({ reason: "provisioning" }));
        });
        const fiber = yield* Effect.forkChild(runScan(recorder, [notReady], undefined, config));
        yield* TestClock.adjust("1 second").pipe(
          Effect.andThen(TestClock.withLive(Effect.sleep("1 millis"))),
          Effect.repeat({ until: () => fiber.pollUnsafe() !== undefined }),
        );
        expect((yield* Fiber.join(fiber)).scan?.status).toBe("failed");
        const gaps = Arr.zipWith(tries, Arr.drop(tries, 1), (before, after) => after - before);
        expect(gaps).toHaveLength(config.maxNotReadyTries - 1);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(config.notReadyDelayMs);
      }),
    ),
  );

  it.live("fails after the not-ready limit", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scan, calls } = yield* runScan(recorder, [
          Effect.fail(new RunnerNotReady({ reason: "provisioning" })),
        ]);
        expect(calls).toBe(4);
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "Scan failed: no scanner was ready",
        });
      }),
    ),
  );

  it.live("does not restart a canceled scan, and a late result does not complete it", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const cancelDuringRun = Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql`SELECT id FROM scans WHERE status = 'running'`;
          yield* scanning.cancelScan(String(rows[0]?.["id"]));
          return { _tag: "Completed", result: result(10) } satisfies RunnerOutcome;
        }).pipe(Effect.orDie);
        const store = yield* ScanDocumentStore;
        const stored: Array<string> = [];
        const recording = Layer.succeed(ScanDocumentStore, {
          ...store,
          put: (id, document) =>
            Effect.suspend(() => {
              stored.push(id);
              return store.put(id, document);
            }),
        });
        const { scanId, scan } = yield* runScan(recorder, [cancelDuringRun]).pipe(
          Effect.provide(recording),
        );
        expect(scan?.status).toBe("canceled");
        expect(stored).toEqual([]);
        expect(yield* checkpointRows(scanId)).toHaveLength(0);
        expect(yield* updatesOf(recorder, scanId)).not.toContain("Completed");
      }),
    ),
  );

  it.live("a cancel between two attempts starts no new attempt and leaves no slot", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const canceledWhileNotReady = Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql`SELECT id FROM scans WHERE status = 'running'`;
          yield* (yield* Scanning).cancelScan(String(rows[0]?.["id"]));
        }).pipe(Effect.orDie, Effect.andThen(new RunnerNotReady({ reason: "provisioning" })));
        const { scanId, scan, calls } = yield* runScan(recorder, [
          canceledWhileNotReady,
          Effect.succeed({ _tag: "Completed", result: result(10) }),
        ]);
        expect(calls).toBe(1);
        expect(scan).toMatchObject({ status: "canceled", error_message: null });
        expect(yield* updatesOf(recorder, scanId)).toEqual(["Running", "Starting"]);
        expect(yield* Ref.get(recorder.admission)).toEqual({ slots: [], queue: [] });
      }),
    ),
  );

  it.live("a cancel after the document is stored changes no website and completes nothing", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const store = yield* ScanDocumentStore;
        const canceling = Layer.succeed(ScanDocumentStore, {
          ...store,
          put: (id, document) =>
            Effect.tap(store.put(id, document), () => Effect.orDie(scanning.cancelScan(id))),
        });
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: result(10, { industry: "news" }) }),
        ]).pipe(Effect.provide(canceling));
        expect(scan?.status).toBe("canceled");
        expect(yield* updatesOf(recorder, scanId)).not.toContain("Completed");
        const sql = yield* SqlClient.SqlClient;
        const [website] = yield* sql`SELECT category, last_scanned_at FROM websites`;
        expect(website).toEqual({ category: null, last_scanned_at: null });
      }),
    ),
  );

  it.live("skips a scan that is terminal before the workflow starts", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const calls = yield* Ref.make(0);
        const initiated = yield* initiateScans(
          ["early.example.com"],
          { kind: "ip", ip: "192.0.2.2" },
          {
            limits: defaultScanLimits,
            startGraceMs: 60_000,
          },
        );
        const scanId = initiated.scans[0]?.scan.id ?? "";
        const scanning = yield* Scanning;
        yield* scanning.cancelScan(scanId);
        yield* ScanWorkflow.execute({ scanId }).pipe(
          Effect.provide(
            ScanWorkflow.toLayer(scanPipeline).pipe(
              Layer.provide(
                scriptedGateway([Effect.succeed({ _tag: "Failed", reason: "timeout" })], calls),
              ),
            ),
          ),
          Effect.provideService(PipelineConfig, settings),
        );
        expect(yield* Ref.get(calls)).toBe(0);
        expect(Option.map(yield* scanning.getScan(scanId), (scan) => scan.status)).toEqual(
          Option.some("canceled"),
        );
      }),
    ),
  );
});

describe("retried workflow steps", () => {
  it.live("a run step that runs again keeps the first document, and D1 matches it", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        // The first run stores its document, then the step fails before it records
        // its result. Cloudflare runs the step again, and the scan gives another result.
        const storedThenCrashed = Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql`SELECT id FROM scans WHERE status = 'running'`;
          const scanId = String(rows[0]?.["id"]);
          const store = yield* ScanDocumentStore;
          const scanning = yield* Scanning;
          const detail = Option.getOrThrow(yield* scanning.getScanDetail(scanId));
          yield* store
            .put(
              scanId,
              buildScanDocument({
                scan: detail.scan,
                website: detail.website,
                result: result(10),
                completedAt: 1,
              }),
            )
            .pipe(Effect.orDie);
          return yield* new RunnerCrashed({ reason: "lost after store" });
        }).pipe(
          Effect.catchTags({
            "@isagentready/db/DatabaseError": Effect.die,
            "@isagentready/db/LimitExceeded": Effect.die,
            SqlError: Effect.die,
          }),
        );
        const { scanId, scan } = yield* runScan(recorder, [
          storedThenCrashed,
          Effect.succeed({ _tag: "Completed", result: result(5) }),
        ]);
        expect(scan?.status).toBe("completed");
        // The second run scored 50, but R2 keeps the first document (100). D1 follows R2.
        expect(scan?.overall_score).toBe(100);
        const store = yield* ScanDocumentStore;
        const document = yield* store.get(scanId, scan?.document_sha256 ?? new Uint8Array());
        expect(document).toMatchObject({ scan: { overall_score: 100 } });
        const rows = yield* checkpointRows(scanId);
        expect(Arr.map(rows, (row) => row["score"])).toEqual(Arr.makeBy(5, () => 10));
      }),
    ),
  );

  it.live("a complete step that runs again after a D1 failure completes one time", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const failures = yield* Ref.make(1);
        const flaky = Layer.effect(
          Scanning,
          Effect.map(Effect.service(Scanning), (scanning) => ({
            ...scanning,
            completeScan: (completion: Parameters<typeof scanning.completeScan>[0]) =>
              Effect.flatMap(
                Ref.getAndUpdate(failures, (n) => n - 1),
                (left) =>
                  left > 0
                    ? Effect.andThen(
                        scanning.completeScan(completion),
                        Effect.fail(
                          new DatabaseError({
                            operation: "test",
                            message: "network lost after commit",
                          }),
                        ),
                      )
                    : scanning.completeScan(completion),
              ),
          })),
        );
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: result(10) }),
        ]).pipe(Effect.provide(flaky));
        expect(scan?.status).toBe("completed");
        expect(yield* checkpointRows(scanId)).toHaveLength(5);
        expect(
          Arr.filter(yield* updatesOf(recorder, scanId), (tag) => tag === "Completed"),
        ).toHaveLength(1);
        // The quota counted the scan one time, at the initiation.
        expect(unitsTaken(recorder, "scan:192.0.2.1")).toBe(1);
        expect(Hex.encode(scan?.document_sha256 ?? new Uint8Array())).toHaveLength(64);
      }),
    ),
  );

  it.live("a fail step that runs again after a lost D1 answer still publishes Failed", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const failures = yield* Ref.make(1);
        const flaky = Layer.effect(
          Scanning,
          Effect.map(Effect.service(Scanning), (scanning) => ({
            ...scanning,
            failScan: (scanId: string, errorMessage: string) =>
              Effect.flatMap(
                Ref.getAndUpdate(failures, (n) => n - 1),
                (left) =>
                  left > 0
                    ? Effect.andThen(
                        scanning.failScan(scanId, errorMessage),
                        Effect.fail(
                          new DatabaseError({
                            operation: "test",
                            message: "network lost after commit",
                          }),
                        ),
                      )
                    : scanning.failScan(scanId, errorMessage),
              ),
          })),
        );
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Failed", reason: "nxdomain" }),
        ]).pipe(Effect.provide(flaky));
        expect(scan?.status).toBe("failed");
        expect(
          Arr.filter(yield* updatesOf(recorder, scanId), (tag) => tag === "Failed"),
        ).toHaveLength(1);
      }),
    ),
  );

  it.live("a fail step does not publish Failed for a scan that was already canceled", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.gen(function* () {
            const scanning = yield* Scanning;
            const sql = yield* SqlClient.SqlClient;
            const rows = yield* sql<{ readonly id: string }>`SELECT id FROM scans`;
            const id = rows[0]?.id ?? "";
            yield* scanning.cancelScan(id);
            return { _tag: "Failed" as const, reason: "nxdomain" as const };
          }).pipe(Effect.orDie),
        ]);
        expect(scan?.status).toBe("canceled");
        expect(
          Arr.filter(yield* updatesOf(recorder, scanId), (tag) => tag === "Failed"),
        ).toHaveLength(0);
      }),
    ),
  );
});

describe("scan workflow with the methodology scoring", () => {
  const roles = {
    "discovery.1": {
      evidence_tier: "standard" as const,
      score_role: "core" as const,
      profile_applicability: ["agent_ready", "ai_search"],
      surface_applicability: ["content"],
    },
  };
  const profiles = { agent_ready: { score: 90, applicable: true, complete: true } };

  it.live("stores the metadata of each checkpoint and ranks the profiles of the scan", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({
            _tag: "Completed",
            result: result(10, { checkpoint_roles: roles, profile_results: profiles }),
          }),
        ]);
        const store = yield* ScanDocumentStore;
        const document = yield* Schema.decodeUnknownEffect(ScanDocument)(
          yield* store.get(scanId, scan?.document_sha256 ?? new Uint8Array()),
        );
        const discovery = Arr.findFirst(document.categories, (c) => c.category === "discovery");
        expect(Option.getOrThrow(discovery).checkpoints[0]).toMatchObject({
          checkpoint_id: "discovery.1",
          evidence_tier: "standard",
          score_role: "core",
          profile_applicability: ["agent_ready", "ai_search"],
          surface_applicability: ["content"],
        });
        expect(document.scan.profile_results).toEqual(profiles);
        // With the public snapshot, the ranking takes the profiles of the
        // canonical projection and of the v2 snapshot, as `ranking_projection/1`.
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql`SELECT ranking_profile_results, ranking_v1_profile_results
          FROM scans WHERE id = ${scanId}`;
        const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
        const stored = Result.getOrThrow(decodeStoredScan(document));
        const projected = Result.getOrThrow(
          projectionBuilder.canonicalScanProjection(stored, document.scan.domain),
        );
        const v2 = Result.getOrThrow(
          projectionBuilder.buildV2(stored, document.scan.domain, { locale: "en" }),
        );
        expect(document.public_snapshot).not.toBeNull();
        expect(yield* parse(row?.["ranking_profile_results"])).toEqual(projected.profile_results);
        expect(yield* parse(row?.["ranking_v1_profile_results"])).toEqual(v2?.profiles ?? profiles);
      }),
    ),
  );

  it.live("an unavailable category gives no score, and the scan does not reach the ranking", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({
            _tag: "Completed",
            result: result(10, { overall_score: null, letter_grade: null }),
          }),
        ]);
        expect(scan).toMatchObject({
          status: "completed",
          overall_score: null,
          letter_grade: null,
          ranking_overall_score: null,
          ranking_letter_grade: null,
        });
        const sql = yield* SqlClient.SqlClient;
        const [website] = yield* sql`SELECT latest_ranked_scan_id FROM websites`;
        expect(website?.["latest_ranked_scan_id"]).toBeNull();
        expect(yield* updatesOf(recorder, scanId)).toContain("Completed");
      }),
    ),
  );

  it.live("sets the industry as the category of a website without one, as `ScanJob`", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: result(10, { industry: "ecommerce" }) }),
        ]);
        const sql = yield* SqlClient.SqlClient;
        const first = yield* sql`SELECT category FROM websites WHERE domain = 'site.example.com'`;
        expect(first[0]?.["category"]).toBe("ecommerce");
        // The website gets its category before the scan ends. A second scan is a reuse in the cooldown.
        const categorized = Effect.gen(function* () {
          const db = yield* SqlClient.SqlClient;
          yield* db`UPDATE websites SET category = 'finance' WHERE domain = 'other.example.com'`;
          return {
            _tag: "Completed",
            result: result(10, { industry: "news" }),
          } satisfies RunnerOutcome;
        }).pipe(Effect.orDie);
        const other = yield* runScan(recorder, [categorized], "other.example.com");
        expect(other.calls).toBe(1);
        const second = yield* sql`SELECT category FROM websites WHERE domain = 'other.example.com'`;
        expect(second[0]?.["category"]).toBe("finance");
      }),
    ),
  );
});

describe("scan workflow with the scanner queue", () => {
  const single: PipelineSettings = { ...settings, capacity: 1 };

  it.live("completes the scan before the container is gone, and frees the slot after that", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const seen: Array<unknown> = [];
        const { scanId } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          settings,
          (id) =>
            Effect.gen(function* () {
              const scan = yield* Effect.orDie((yield* Scanning).getScan(id));
              const { slots } = yield* Ref.get(recorder.admission);
              seen.push(
                Option.getOrUndefined(scan)?.status,
                Arr.map(slots, (slot) => slot.scanId),
              );
              return true;
            }),
        );
        // While the container still stops, the visitor has the result and the slot stays taken.
        expect(seen).toEqual(["completed", [scanId]]);
        expect(yield* updatesOf(recorder, scanId)).toEqual(["Running", "Starting", "Completed"]);
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  it.live("frees the slot when the wait for the container breaks", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        let waits = 0;
        const { scan } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          settings,
          () =>
            Effect.suspend(() => {
              waits += 1;
              return Effect.die("object reset");
            }),
        );
        expect(scan?.status).toBe("completed");
        // The wait runs again on a new stub before the step gives up.
        expect(waits).toBe(3);
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  it.live("asks again while the container still runs", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        let waits = 0;
        yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          settings,
          () =>
            Effect.sync(() => {
              waits += 1;
              return waits === 2;
            }),
        );
        expect(waits).toBe(2);
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  it.live("frees the slot when a step dies with a defect", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(runScan(recorder, [Effect.die("defect")]));
        expect(exit._tag).toBe("Failure");
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  const queuedPositions = (recorder: Recorder) =>
    Effect.map(Ref.get(recorder.updates), (all) =>
      Arr.flatMap(all, (entry) => (entry.update._tag === "Queued" ? [entry.update.position] : [])),
    );

  it.live("a scan without a free slot waits as pending with its position, then runs", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const scanning = yield* Scanning;
        // Another scan holds the only slot.
        expect(yield* admission.acquire("other", admissionPolicy(single), false, "site")).toEqual({
          _tag: "Granted",
        });
        const fiber = yield* Effect.forkChild(
          runScan(
            recorder,
            [Effect.succeed({ _tag: "Completed", result: result(10) })],
            undefined,
            single,
          ),
        );
        // Wait for the question of the workflow, not for a fixed time: under load
        // the workflow can need more than a few milliseconds to reach it.
        const positions = yield* queuedPositions(recorder).pipe(
          Effect.repeat({
            until: (seen) => seen.includes(1),
            schedule: Schedule.spaced("10 millis"),
          }),
          Effect.timeout("30 seconds"),
        );
        expect(positions).toContain(1);
        const pending = yield* Effect.flatMap(Ref.get(recorder.updates), (all) =>
          Effect.forEach(Arr.dedupe(Arr.map(all, (entry) => entry.scanId)), (id) =>
            scanning.getScan(id),
          ),
        );
        expect(Arr.map(pending, (scan) => Option.getOrUndefined(scan)?.status)).toEqual([
          "pending",
        ]);
        yield* admission.release("other");
        const { scanId, scan } = yield* Fiber.join(fiber);
        expect(scan?.status).toBe("completed");
        const tags = yield* updatesOf(recorder, scanId);
        expect(tags.indexOf("Queued")).toBeLessThan(tags.indexOf("Running"));
        // The scan freed its slot at the end.
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  it.live("a scan fails after the longest queue wait and leaves the queue", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const short: PipelineSettings = { ...single, maxQueueWaitMs: 50 };
        yield* admission.acquire("other", admissionPolicy(short), false, "site");
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          short,
        );
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "The scanner is busy. Try again later.",
        });
        expect(calls).toBe(0);
        const state = yield* Ref.get(recorder.admission);
        expect(Arr.map(state.slots, (slot) => slot.scanId)).toEqual(["other"]);
        expect(state.queue).toEqual([]);
      }),
    ),
  );

  it.effect(
    "a scan keeps its slot while the run step runs again after R2 errors",
    () =>
      withPipeline((recorder) =>
        Effect.gen(function* () {
          const admission = yield* ScanAdmission;
          const store = yield* ScanDocumentStore;
          const config: PipelineSettings = { ...defaultPipelineSettings, capacity: 1 };
          const stores = yield* Ref.make(0);
          // The first four stores fail, so the run step runs five times.
          const failing = Layer.succeed(ScanDocumentStore, {
            ...store,
            put: (scanId, document) =>
              Effect.flatMap(
                Ref.updateAndGet(stores, (n) => n + 1),
                (n) =>
                  n < 5
                    ? Effect.fail(
                        new ScanDocumentError({ scanId, reason: "storage", message: "no answer" }),
                      )
                    : store.put(scanId, document),
              ),
          });
          // At the end of each run, another scan asks for the only slot.
          const answers = yield* Ref.make<ReadonlyArray<string>>([]);
          const run = Effect.gen(function* () {
            yield* Effect.sleep(config.deadlineMs - 1_000);
            const other = yield* admission.acquire("other", admissionPolicy(config), false, "site");
            yield* Ref.update(answers, Arr.append(other._tag));
            yield* admission.release("other");
            return { _tag: "Completed", result: result(10) } as const;
          });
          const fiber = yield* Effect.forkChild(
            runScan(recorder, [run], undefined, config).pipe(Effect.provide(failing)),
          );
          yield* TestClock.adjust("1 second").pipe(
            Effect.andThen(TestClock.withLive(Effect.sleep("1 millis"))),
            Effect.repeat({ until: () => fiber.pollUnsafe() !== undefined }),
          );
          const { scan, calls } = yield* Fiber.join(fiber);
          expect(calls).toBe(5);
          expect(scan?.status).toBe("completed");
          expect(yield* Ref.get(answers)).toEqual(Arr.makeBy(5, () => "Queued"));
        }),
      ),
    30_000,
  );

  it.live(
    "a scan that lost its slot does not run again before it has a new one",
    () =>
      withPipeline((recorder) =>
        Effect.gen(function* () {
          const admission = yield* ScanAdmission;
          const store = yield* ScanDocumentStore;
          const other = { scanId: "other", leaseUntil: Number.MAX_SAFE_INTEGER };
          const failed = yield* Ref.make(false);
          // The first store fails. Meanwhile the lease ends and another scan takes the slot.
          const failing = Layer.succeed(ScanDocumentStore, {
            ...store,
            put: (scanId, document) =>
              Effect.flatMap(Ref.getAndSet(failed, true), (again) =>
                again
                  ? store.put(scanId, document)
                  : Effect.andThen(
                      Ref.set(recorder.admission, { slots: [other], queue: [] }),
                      new ScanDocumentError({ scanId, reason: "storage", message: "no answer" }),
                    ),
              ),
          });
          const runs = yield* Ref.make(0);
          const run = Effect.as(
            Ref.update(runs, (n) => n + 1),
            { _tag: "Completed", result: result(10) } as const,
          );
          const fiber = yield* Effect.forkChild(
            runScan(recorder, [run], undefined, single).pipe(Effect.provide(failing)),
          );
          yield* Ref.get(recorder.admission).pipe(
            Effect.repeat({
              until: ({ queue, slots }) => queue.length > 0 && slots[0]?.scanId === "other",
              schedule: Schedule.spaced("5 millis"),
            }),
            Effect.timeout("10 seconds"),
          );
          expect(yield* Ref.get(runs)).toBe(1);
          yield* admission.release("other");
          const { scan, calls } = yield* Fiber.join(fiber);
          expect(calls).toBe(2);
          expect(scan?.status).toBe("completed");
        }),
      ),
    30_000,
  );

  it.live("a cancel just before the renewal of the slot stops the run and leaves no slot", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const scanning = yield* Scanning;
        const canceling = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            Effect.gen(function* () {
              if (resume) {
                yield* Effect.orDie(scanning.cancelScan(scanId));
                yield* admission.release(scanId);
              }
              return yield* admission.acquire(scanId, policy, resume, kind);
            }),
        });
        // The release step asks for the end of the container before it frees the slot.
        const slotsAtEnd = yield* Ref.make<ReadonlyArray<unknown>>(["not read"]);
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          single,
          () =>
            Effect.flatMap(Ref.get(recorder.admission), ({ queue, slots }) =>
              Effect.as(Ref.set(slotsAtEnd, [...slots, ...queue]), true),
            ),
        ).pipe(Effect.provide(canceling));
        expect(calls).toBe(0);
        expect(scan?.status).toBe("canceled");
        expect(yield* Ref.get(slotsAtEnd)).toEqual([]);
      }),
    ),
  );

  it.live("a cancel between the first slot and the start gives no start and leaves no slot", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const scanning = yield* Scanning;
        const canceling = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            Effect.tap(admission.acquire(scanId, policy, resume, kind), () =>
              Effect.orDie(scanning.cancelScan(scanId)),
            ),
        });
        const { scanId, scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          single,
        ).pipe(Effect.provide(canceling));
        expect(calls).toBe(0);
        expect(scan?.status).toBe("canceled");
        expect(yield* updatesOf(recorder, scanId)).toEqual([]);
        expect(yield* Ref.get(recorder.admission)).toEqual({ slots: [], queue: [] });
      }),
    ),
  );

  /**
   * A queue that breaks at the questions with these numbers. The first question
   * is 1. Each call of `acquire` is one stub: a second run of the effect of a
   * broken stub breaks again, as a real stub does after a reset.
   */
  const breakingQueue = (breaks: (question: number) => boolean) =>
    Effect.gen(function* () {
      const admission = yield* ScanAdmission;
      const asked = yield* Ref.make(0);
      const stubs: Array<number> = [];
      const layer = Layer.succeed(ScanAdmission, {
        ...admission,
        acquire: (scanId, policy, resume, kind) => {
          const question = stubs.push(stubs.length);
          return Effect.andThen(
            Ref.update(asked, (n) => n + 1),
            breaks(question)
              ? Effect.die("the object was reset")
              : admission.acquire(scanId, policy, resume, kind),
          );
        },
      });
      return { asked, layer };
    });

  it.live("a scan gets its slot when the first question to the queue fails", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { asked, layer } = yield* breakingQueue((question) => question === 1);
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          single,
        ).pipe(Effect.provide(layer));
        // The failed question, its next try, and the renewal before the run.
        expect(yield* Ref.get(asked)).toBe(3);
        expect(calls).toBe(1);
        expect(scan?.status).toBe("completed");
      }),
    ),
  );

  it.live("a scan fails with a clear message and does not run when the queue never answers", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { asked, layer } = yield* breakingQueue(() => true);
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          single,
        ).pipe(Effect.provide(layer));
        expect(yield* Ref.get(asked)).toBe(3);
        expect(calls).toBe(0);
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "The scanner is busy. Try again later.",
        });
      }),
    ),
  );

  it.live("a scan does not run again when the queue stops answering before a later attempt", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        // Question 1 is the admission, and question 2 is the renewal of the first run.
        const { layer } = yield* breakingQueue((question) => question > 2);
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.fail(new RunnerNotReady({ reason: "no instance" }))],
          undefined,
          single,
        ).pipe(Effect.provide(layer));
        expect(calls).toBe(1);
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "The scanner is busy. Try again later.",
        });
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  /** Moves the test clock until the scan ends, for at most five minutes. */
  const runOnTestClock = <A, E, R>(scan: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(scan);
      yield* TestClock.adjust("1 second").pipe(
        Effect.andThen(TestClock.withLive(Effect.sleep("5 millis"))),
        Effect.repeat({ until: () => fiber.pollUnsafe() !== undefined, times: 300 }),
      );
      expect(fiber.pollUnsafe()).toBeDefined();
      return yield* Fiber.join(fiber);
    });

  it.effect("a scan fails with a clear message when the queue answers no call at all", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const hanging = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: () => Effect.never,
          release: () => Effect.never,
        });
        const { scan, calls } = yield* runOnTestClock(
          runScan(
            recorder,
            [Effect.succeed({ _tag: "Completed", result: result(10) })],
            undefined,
            single,
          ).pipe(Effect.provide(hanging)),
        );
        expect(calls).toBe(0);
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "The scanner is busy. Try again later.",
        });
      }),
    ),
  );

  it.effect("a scan gets its slot when a deployment holds the answer for 35 seconds", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const slow = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            Effect.andThen(
              resume ? Effect.void : Effect.sleep("35 seconds"),
              admission.acquire(scanId, policy, resume, kind),
            ),
        });
        const { scan, calls } = yield* runOnTestClock(
          runScan(
            recorder,
            [Effect.succeed({ _tag: "Completed", result: result(10) })],
            undefined,
            single,
          ).pipe(Effect.provide(slow)),
        );
        expect(calls).toBe(1);
        expect(scan?.status).toBe("completed");
      }),
    ),
  );

  it.live("a scan runs when the queue does not answer the renewal", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const asked = yield* Ref.make(0);
        const broken = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            resume
              ? Effect.andThen(
                  Ref.update(asked, (n) => n + 1),
                  Effect.die("the object was reset"),
                )
              : admission.acquire(scanId, policy, resume, kind),
        });
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          single,
        ).pipe(Effect.provide(broken));
        expect(yield* Ref.get(asked)).toBe(3);
        expect(calls).toBe(1);
        expect(scan?.status).toBe("completed");
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  it.effect("a scan runs after 10 seconds when the renewal hangs", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const hanging = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            resume ? Effect.never : admission.acquire(scanId, policy, resume, kind),
        });
        const start = yield* Clock.currentTimeMillis;
        const startedAt = yield* Ref.make<number | undefined>(undefined);
        const run = Effect.gen(function* () {
          yield* Ref.set(startedAt, (yield* Clock.currentTimeMillis) - start);
          return { _tag: "Completed", result: result(10) } as const;
        });
        const { scan } = yield* runOnTestClock(
          runScan(recorder, [run], undefined, single).pipe(Effect.provide(hanging)),
        );
        expect(scan?.status).toBe("completed");
        const waited = yield* Ref.get(startedAt);
        expect(waited).toBeGreaterThanOrEqual(10_000);
        // The clock moves in steps of one second, also before the renewal starts.
        expect(waited).toBeLessThan(60_000);
      }),
    ),
  );

  it.live("a lost slot does not use a try to get a container", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const renewals = yield* Ref.make(0);
        // The third question with `resume` is the renewal of the second attempt.
        const losing = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            Effect.flatMap(
              resume ? Ref.updateAndGet(renewals, (n) => n + 1) : Effect.succeed(0),
              (n) =>
                n === 3
                  ? Effect.succeed({ _tag: "Queued", position: 1, waitedMs: 0 } as const)
                  : admission.acquire(scanId, policy, resume, kind),
            ),
        });
        // One more answer "not ready" would be the last try.
        const { scan, calls } = yield* runScan(
          recorder,
          [
            Effect.fail(new RunnerNotReady({ reason: "no instance" })),
            Effect.succeed({ _tag: "Completed", result: result(10) }),
          ],
          undefined,
          { ...single, maxNotReadyTries: 2 },
        ).pipe(Effect.provide(losing));
        expect(yield* Ref.get(renewals)).toBe(5);
        expect(calls).toBe(2);
        expect(scan?.status).toBe("completed");
      }),
    ),
  );

  it.live("a scan fails at once when the queue is full", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        yield* Ref.set(recorder.admission, {
          slots: [{ scanId: "other", leaseUntil: now + 3_600_000 }],
          queue: Arr.makeBy(500, (index) => ({
            scanId: `waiting-${index}`,
            enqueuedAt: now,
            seenAt: now + 3_600_000,
          })),
        });
        const { scan, calls } = yield* runScan(
          recorder,
          [Effect.succeed({ _tag: "Completed", result: result(10) })],
          undefined,
          single,
        );
        expect(scan).toMatchObject({
          status: "failed",
          error_message: "The scanner is busy. Try again later.",
        });
        expect(calls).toBe(0);
        expect((yield* Ref.get(recorder.admission)).queue).toHaveLength(500);
      }),
    ),
  );

  it.live("more scans than slots run one after the other, in the order of the queue", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const running = yield* Ref.make(0);
        const peak = yield* Ref.make(0);
        const first = yield* Ref.make(true);
        // The first scan holds its slot until the two other scans wait in the
        // queue, so the test does not depend on the speed of the machine.
        const bothQueued = Ref.get(recorder.admission).pipe(
          Effect.flatMap((state) =>
            state.queue.length >= 2
              ? Effect.succeed(Arr.map(state.queue, (entry) => entry.scanId))
              : Effect.fail("not yet" as const),
          ),
          Effect.retry(Schedule.spaced("5 millis")),
          Effect.timeout("5 seconds"),
          Effect.orDie,
        );
        const queue = yield* Ref.make<ReadonlyArray<string>>([]);
        const slowRun = Effect.gen(function* () {
          const now = yield* Ref.updateAndGet(running, (n) => n + 1);
          yield* Ref.update(peak, (p) => Math.max(p, now));
          if (yield* Ref.getAndSet(first, false)) {
            yield* Ref.set(queue, yield* bothQueued);
          }
          yield* Effect.sleep("30 millis");
          yield* Ref.update(running, (n) => n - 1);
          return { _tag: "Completed" as const, result: result(10) };
        });
        const scans = yield* Effect.forEach(
          ["one.example.com", "two.example.com", "three.example.com"],
          (domain) => executeScan(domain, single),
          { concurrency: "unbounded" },
        ).pipe(Effect.provide(scanWorkflow([slowRun], yield* Ref.make(0))));
        expect(Arr.map(scans, ({ scan }) => scan?.status)).toEqual([
          "completed",
          "completed",
          "completed",
        ]);
        expect(yield* Ref.get(peak)).toBe(1);
        expect(yield* queuedPositions(recorder)).toContain(2);
        const started = Arr.flatMap(yield* Ref.get(recorder.updates), ({ scanId, update }) =>
          update._tag === "Running" ? [scanId] : [],
        );
        const waited = yield* Ref.get(queue);
        expect(waited).toHaveLength(2);
        expect(Arr.drop(started, 1)).toEqual(waited);
      }),
    ),
  );
});

describe("review findings of the scoring follow-up", () => {
  it.live("a release that dies does not lose the result of the scan", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const { scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: result(10) }),
        ]).pipe(
          Effect.provideService(ScanAdmission, {
            acquire: admission.acquire,
            release: () => Effect.die(new Error("queue object unreachable")),
          }),
        );
        expect(scan?.status).toBe("completed");
      }),
    ),
  );

  it.live("a complete step that runs again still sets the website category", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const failures = yield* Ref.make(1);
        yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: result(10, { industry: "ecommerce" }) }),
        ]).pipe(
          Effect.provideService(Scanning, {
            ...scanning,
            updateWebsiteCategory: (websiteId, category) =>
              Effect.flatMap(
                Ref.getAndUpdate(failures, (n) => n - 1),
                (left) =>
                  left > 0
                    ? Effect.fail(new DatabaseError({ operation: "test", message: "D1 busy" }))
                    : scanning.updateWebsiteCategory(websiteId, category),
              ),
          }),
        );
        const sql = yield* SqlClient.SqlClient;
        const [website] = yield* sql`SELECT category FROM websites`;
        expect(website?.["category"]).toBe("ecommerce");
      }),
    ),
  );

  it.live("the document keeps the surface classification as Elixir stores it", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const surfaces = [{ id: "content", detected: true }];
        const { scanId, scan } = yield* runScan(recorder, [
          Effect.succeed({ _tag: "Completed", result: { ...result(10), surfaces } }),
        ]);
        const store = yield* ScanDocumentStore;
        const document = yield* Schema.decodeUnknownEffect(ScanDocument)(
          yield* store.get(scanId, scan?.document_sha256 ?? new Uint8Array()),
        );
        expect(document.scan.surface_classification).toEqual({ surfaces });
      }),
    ),
  );
});
