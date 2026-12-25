/** The scan workflow for a page scan, on the in-memory workflow engine and the real migrations. */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError, ScanDocumentError } from "@isagentready/db/Errors";
import { PageScanning } from "@isagentready/db/PageScanning";
import { PageScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { decodeStoredPageScan } from "@isagentready/report/page/stored-page-scan";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import { WorkflowEngine } from "effect/workflow";
import { type AdmissionState, release, ScanAdmission } from "../src/scans/admission.ts";
import { DeadlineExceeded, type RunnerError } from "../src/scans/errors.ts";
import { timedOutMessage } from "../src/scans/failureMessages.ts";
import { initiateScans, type InitiationSettings } from "../src/scans/initiation.ts";
import { initiatePageScan } from "../src/scans/pageInitiation.ts";
import {
  PipelineConfig,
  type PipelineSettings,
  RunnerGateway,
  type RunnerOutcome,
  ScanWorkflow,
  scanPipeline,
} from "../src/scans/pipeline.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import { makeRecorder, type Recorder, type TestServices, testServices } from "./support/harness.ts";
import { pageResult } from "./support/pageResult.ts";
import { completeResult } from "./support/results.ts";

const secretPath = "/share/token-7f3a";
const pageUrl = `https://docs.example.com${secretPath}`;
const actor = { kind: "ip", ip: "192.0.2.1" } as const;
const initiation: InitiationSettings = { limits: defaultScanLimits, startGraceMs: 60_000 };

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

type Request = Parameters<RunnerGateway["Service"]["run"]>[0];
type Answer = Effect.Effect<RunnerOutcome, RunnerError, TestServices>;

/** A gateway that records each request. `answer` gets the request and the number of the call. */
const gateway = (requests: Array<Request>, answer: (request: Request, call: number) => Answer) =>
  Layer.effect(
    RunnerGateway,
    Effect.map(Effect.context<TestServices>(), (context) =>
      RunnerGateway.of({
        run: (request) =>
          Effect.suspend(() => {
            requests.push(request);
            return answer(request, requests.length);
          }).pipe(Effect.provideContext(context)),
        settle: () => Effect.succeed(true),
      }),
    ),
  );

const execute = (
  payload: { readonly scanId: string; readonly kind?: "page" },
  answer: (request: Request, call: number) => Answer,
) =>
  Effect.gen(function* () {
    const requests: Array<Request> = [];
    yield* ScanWorkflow.execute(payload).pipe(
      Effect.provide(
        ScanWorkflow.toLayer(scanPipeline).pipe(Layer.provide(gateway(requests, answer))),
      ),
      Effect.provideService(PipelineConfig, settings),
    );
    return requests;
  });

/** Creates a page scan and runs its workflow to the end. */
const runPage = (answer: (request: Request, call: number) => Answer, url = pageUrl) =>
  Effect.gen(function* () {
    const { scan } = yield* initiatePageScan(url, actor, initiation);
    const requests = yield* execute({ scanId: scan.id, kind: "page" }, answer);
    const pageScanning = yield* PageScanning;
    const row = Option.getOrThrow(yield* pageScanning.getScan(scan.id));
    return { scanId: scan.id, row, requests };
  });

const completed = (status = 200) =>
  Effect.map(pageResult(pageUrl, status), (result): RunnerOutcome => ({
    _tag: "PageCompleted",
    result,
  }));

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
      (entry) => entry.update,
    ),
  );

const documentOf = (scanId: string, sha256: Uint8Array | null) =>
  Effect.flatMap(PageScanDocumentStore, (store) => store.get(scanId, sha256 ?? new Uint8Array()));

/** The rows of each table of the database, except the tables of page scans. */
const siteTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`SELECT name FROM sqlite_schema WHERE type = 'table'
    AND name NOT LIKE 'sqlite_%' AND name NOT IN ('page_targets', 'page_scans') ORDER BY name`;
  const rows = yield* Effect.forEach(tables, ({ name }) =>
    Effect.map(sql`SELECT * FROM ${sql(String(name))}`, (all) => [String(name), all] as const),
  );
  return Record.fromEntries(rows);
});

describe("the workflow of a page scan", () => {
  it.effect("scores the page and stores a document that the page report reads", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { requests, row, scanId } = yield* runPage(() => completed());
        expect(requests).toHaveLength(1);
        expect(requests).toMatchObject([
          {
            scanId,
            url: pageUrl,
            methodologyVersion: currentMethodologyVersion,
            deadlineMs: settings.pageDeadlineMs,
            kind: "page",
          },
        ]);
        expect(row).toMatchObject({ status: "completed", outcome: "scored" });
        const stored = Result.getOrThrow(
          decodeStoredPageScan(yield* documentOf(scanId, row.document_sha256)),
        );
        expect(stored.scan).toMatchObject({
          id: scanId,
          domain: "docs.example.com",
          path: secretPath,
          url: pageUrl,
          page_score: row.page_score,
        });
        expect(DateTime.toEpochMillis(DateTime.makeUnsafe(stored.scan.completed_at))).toBe(
          row.completed_at,
        );
        expect((yield* updatesOf(recorder, scanId)).at(-1)).toEqual({ _tag: "Completed" });
        expect((yield* Ref.get(recorder.admission)).slots).toEqual([]);
      }),
    ),
  );

  it.effect("completes a blocked page as not measurable, without a page score", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const { row } = yield* runPage(() => completed(403));
        expect(row).toMatchObject({
          status: "completed",
          outcome: "not_measurable",
          page_score: null,
        });
      }),
    ),
  );

  it.effect("fails the page scan on a fatal fetch error", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const { row, scanId } = yield* runPage(() =>
          Effect.succeed({ _tag: "Failed", reason: "nxdomain", target: "page" }),
        );
        const error = "Domain not found. Check if the URL is correct.";
        expect(row).toMatchObject({ status: "failed", error_message: error });
        expect((yield* updatesOf(recorder, scanId)).at(-1)).toEqual({ _tag: "Failed", error });
      }),
    ),
  );

  it.effect("fails the page scan after three runs over its own deadline", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const { requests, row } = yield* runPage(({ deadlineMs }) =>
          Effect.fail(new DeadlineExceeded({ deadlineMs })),
        );
        expect(Arr.map(requests, ({ deadlineMs }) => deadlineMs)).toEqual([400, 400, 400]);
        expect(row).toMatchObject({ status: "failed", error_message: timedOutMessage });
      }),
    ),
  );

  /** Runs a page scan. The first store fails, and `change` then changes the scanner queue. */
  const runAfterStoreError = (
    recorder: Recorder,
    change: (state: AdmissionState) => AdmissionState,
  ) =>
    Effect.gen(function* () {
      const store = yield* PageScanDocumentStore;
      const slots: Array<AdmissionState["slots"][number]> = [];
      const failed = yield* Ref.make(false);
      const brokenOnce = Layer.succeed(PageScanDocumentStore, {
        ...store,
        put: (...input) =>
          Effect.gen(function* () {
            if (!(yield* Ref.getAndSet(failed, true))) {
              yield* Ref.update(recorder.admission, change);
              return yield* new ScanDocumentError({
                scanId: "",
                reason: "storage",
                message: "no answer",
              });
            }
            return yield* store.put(...input);
          }),
      });
      const { requests, row, scanId } = yield* runPage(() =>
        Effect.gen(function* () {
          slots.push(...(yield* Ref.get(recorder.admission)).slots);
          return yield* completed();
        }),
      ).pipe(Effect.provide(brokenOnce));
      return { requests, row, scanId, slots };
    });

  it.live(
    "renews its slot before each run again after a D1 or R2 error",
    () =>
      withPipeline((recorder) =>
        Effect.gen(function* () {
          // The lease of the first run is almost over when the store fails.
          const { requests, row, slots } = yield* runAfterStoreError(recorder, (state) => ({
            ...state,
            slots: Arr.map(state.slots, (slot) => ({ ...slot, leaseUntil: 1 })),
          }));
          expect(requests).toHaveLength(2);
          expect(row.status).toBe("completed");
          expect(slots).toHaveLength(2);
          expect(slots[1]?.leaseUntil).toBeGreaterThan(1);
          // The renewal keeps the page mark, so the slot stays in the share of page scans.
          expect(Arr.map(slots, ({ kind }) => kind)).toEqual(["page", "page"]);
        }),
      ),
    30_000,
  );

  it.live(
    "does not run again without a slot, and goes back to the queue",
    () =>
      withPipeline((recorder) =>
        Effect.gen(function* () {
          const far = 9_000_000_000_000;
          const { requests, row, scanId } = yield* runAfterStoreError(recorder, () => ({
            slots: Arr.map(["a", "b", "c", "d"], (id) => ({ scanId: id, leaseUntil: far })),
            queue: [],
          })).pipe(
            Effect.raceFirst(
              // A slot comes free only after the admission step told that the scan waits.
              Effect.andThen(
                Ref.get(recorder.updates).pipe(
                  Effect.repeat({
                    until: Arr.some(({ update }) => update._tag === "Queued"),
                    schedule: Schedule.spaced("10 millis"),
                  }),
                  Effect.andThen(Ref.update(recorder.admission, (state) => release(state, "a"))),
                ),
                Effect.never,
              ),
            ),
          );
          expect(requests).toHaveLength(2);
          expect(row.status).toBe("completed");
          expect(yield* updatesOf(recorder, scanId)).toContainEqual({
            _tag: "Queued",
            position: 1,
          });
        }),
      ),
    30_000,
  );

  it.live("waits for a new container when an old one scans the site instead", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const { requests, row } = yield* runPage((_request, call) =>
          // An old container uses no attempt, so it can answer as often as `maxAttempts`.
          call <= settings.maxAttempts
            ? Effect.succeed({ _tag: "Completed", result: completeResult() })
            : completed(),
        );
        expect(requests).toHaveLength(settings.maxAttempts + 1);
        expect(row).toMatchObject({ status: "completed", outcome: "scored" });
      }),
    ),
  );

  it.live("waits for a new container when an old one cannot read the root of the site", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const { requests, row } = yield* runPage((_request, call) =>
          call <= settings.maxAttempts
            ? Effect.succeed({ _tag: "Failed", reason: "blocked_access" })
            : completed(),
        );
        expect(requests).toHaveLength(settings.maxAttempts + 1);
        expect(row).toMatchObject({ status: "completed", outcome: "scored" });
      }),
    ),
  );

  it.effect("a cancel just before the renewal of the slot stops the run and leaves no slot", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const admission = yield* ScanAdmission;
        const pageScanning = yield* PageScanning;
        const canceling = Layer.succeed(ScanAdmission, {
          ...admission,
          acquire: (scanId, policy, resume, kind) =>
            Effect.gen(function* () {
              if (resume) {
                yield* Effect.orDie(pageScanning.cancelScan(scanId));
                yield* admission.release(scanId);
              }
              return yield* admission.acquire(scanId, policy, resume, kind);
            }),
        });
        const { requests, row } = yield* runPage(() => completed()).pipe(Effect.provide(canceling));
        expect(requests).toEqual([]);
        expect(row.status).toBe("canceled");
        expect(yield* Ref.get(recorder.admission)).toEqual({ slots: [], queue: [] });
      }),
    ),
  );

  it.effect("stores no document that the page report cannot read, and fails", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const { requests, row, scanId } = yield* runPage(() =>
          Effect.map(pageResult(pageUrl), (result) => ({
            _tag: "PageCompleted",
            // The outcome says "scored" without a score.
            result: { ...result, scores: { ...result.scores, page_score: null } },
          })),
        );
        expect(requests).toHaveLength(3);
        expect(row.status).toBe("failed");
        const store = yield* PageScanDocumentStore;
        const error = yield* Effect.flip(store.get(scanId, new Uint8Array(32)));
        expect(error.reason).toBe("missing");
      }),
    ),
  );

  it.effect("a cancel during the run wins against the result, and stores no document", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const store = yield* PageScanDocumentStore;
        const stored: Array<string> = [];
        const recording = Layer.succeed(PageScanDocumentStore, {
          ...store,
          put: (scanId, document) =>
            Effect.suspend(() => {
              stored.push(scanId);
              return store.put(scanId, document);
            }),
        });
        const { row } = yield* runPage(({ scanId }) =>
          Effect.gen(function* () {
            yield* (yield* PageScanning).cancelScan(scanId);
            return yield* completed();
          }).pipe(Effect.orDie),
        ).pipe(Effect.provide(recording));
        expect(row).toMatchObject({ status: "canceled", document_sha256: null });
        expect(stored).toEqual([]);
      }),
    ),
  );

  it.effect("a cancel after the document is stored gives no completed state", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const store = yield* PageScanDocumentStore;
        const pageScanning = yield* PageScanning;
        const canceling = Layer.succeed(PageScanDocumentStore, {
          ...store,
          put: (scanId, document) =>
            Effect.tap(store.put(scanId, document), () =>
              Effect.orDie(pageScanning.cancelScan(scanId)),
            ),
        });
        const { row, scanId } = yield* runPage(() => completed()).pipe(Effect.provide(canceling));
        expect(row).toMatchObject({ status: "canceled", document_sha256: null });
        expect(yield* updatesOf(recorder, scanId)).not.toContainEqual({ _tag: "Completed" });
      }),
    ),
  );

  it.effect("does not run a page scan that ended before its workflow", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const { scan } = yield* initiatePageScan(pageUrl, actor, initiation);
        yield* (yield* PageScanning).cancelScan(scan.id);
        const requests = yield* execute({ scanId: scan.id, kind: "page" }, () => completed());
        expect(requests).toEqual([]);
      }),
    ),
  );

  it.effect("writes no path of the page to a log line", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const lines: Array<string> = [];
        const capture = Logger.layer([Logger.map(Logger.formatJson, (line) => lines.push(line))]);
        const unreadable = Effect.map(pageResult(pageUrl), (result) => ({
          _tag: "PageCompleted" as const,
          result: { ...result, final_url: `ftp://docs.example.com${secretPath}` },
        }));
        const { row } = yield* runPage(() => unreadable).pipe(Effect.provide(capture));
        expect(row.status).toBe("failed");
        expect(row.error_message).not.toContain(secretPath);
        expect(Arr.some(lines, Str.includes("Page document is not readable"))).toBe(true);
        expect(Arr.filter(lines, Str.includes("token-7f3a"))).toEqual([]);
      }),
    ),
  );
});

describe("a page scan and the site data", () => {
  it.effect("no end of a page scan changes a table of site scans", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        // A site with a result, in the rankings.
        const site = yield* initiateScans(["docs.example.com"], actor, initiation);
        const siteId = site.scans[0]?.scan.id ?? "";
        yield* execute({ scanId: siteId }, () =>
          Effect.succeed({ _tag: "Completed", result: completeResult() }),
        );
        const before = yield* siteTables;
        expect(before["scans"]).toHaveLength(1);
        expect(before["scan_checkpoints"]?.length).toBeGreaterThan(0);
        const ends = yield* Effect.forEach(
          [
            ["/scored", () => completed()],
            ["/blocked", () => completed(403)],
            [
              "/failed",
              () => Effect.succeed({ _tag: "Failed", reason: "timeout", target: "page" }),
            ],
            [
              "/canceled",
              ({ scanId }) =>
                Effect.gen(function* () {
                  yield* (yield* PageScanning).cancelScan(scanId);
                  return yield* completed();
                }).pipe(Effect.orDie),
            ],
          ] satisfies ReadonlyArray<readonly [string, (request: Request) => Answer]>,
          ([path, answer]) =>
            Effect.map(runPage(answer, `https://docs.example.com${path}`), ({ row }) => [
              row.status,
              row.outcome,
            ]),
        );
        expect(ends).toEqual([
          ["completed", "scored"],
          ["completed", "not_measurable"],
          ["failed", null],
          ["canceled", null],
        ]);
        expect(yield* siteTables).toEqual(before);
      }),
    ),
  );

  it.effect("a site scan and a page scan of one website run at the same time", () =>
    withPipeline(() =>
      Effect.gen(function* () {
        const site = yield* initiateScans(["docs.example.com"], actor, initiation);
        const siteId = site.scans[0]?.scan.id ?? "";
        const { scan: page } = yield* initiatePageScan(pageUrl, actor, initiation);
        // Each run waits until the other one is in the runner.
        const siteRuns = yield* Deferred.make<void>();
        const pageRuns = yield* Deferred.make<void>();
        const requests: Array<Request> = [];
        const answers = gateway(requests, ({ kind }) =>
          kind === "site"
            ? Effect.gen(function* () {
                yield* Deferred.succeed(siteRuns, undefined);
                yield* Deferred.await(pageRuns);
                return { _tag: "Completed", result: completeResult() };
              })
            : Effect.gen(function* () {
                yield* Deferred.succeed(pageRuns, undefined);
                yield* Deferred.await(siteRuns);
                return yield* completed();
              }),
        );
        // One registration for both scans, as in the Worker: the engine keeps one per workflow name.
        yield* Effect.all(
          [
            // A payload of a version before page scans has no kind.
            ScanWorkflow.execute({ scanId: siteId }),
            ScanWorkflow.execute({ scanId: page.id, kind: "page" }),
          ],
          { concurrency: 2 },
        ).pipe(
          Effect.provide(ScanWorkflow.toLayer(scanPipeline).pipe(Layer.provide(answers))),
          Effect.provideService(PipelineConfig, settings),
        );
        expect(requests).toHaveLength(2);
        expect(Arr.filter(requests, ({ kind }) => kind === "site")).toMatchObject([
          { url: "https://docs.example.com/", deadlineMs: settings.deadlineMs },
        ]);
        const pageRow = Option.getOrThrow(yield* (yield* PageScanning).getScan(page.id));
        expect(pageRow).toMatchObject({ status: "completed", outcome: "scored" });
        const scan = Option.getOrThrow(yield* (yield* Scanning).getScan(siteId));
        expect(scan).toMatchObject({
          status: "completed",
          overall_score: completeResult().scores.overall_score,
        });
      }),
    ),
  );

  it.live("a page fail step that runs again after a lost D1 answer still publishes Failed", () =>
    withPipeline((recorder) =>
      Effect.gen(function* () {
        const failures = yield* Ref.make(1);
        const flaky = Layer.effect(
          PageScanning,
          Effect.map(Effect.service(PageScanning), (scanning) => ({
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
        const { scanId, row } = yield* runPage(() =>
          Effect.succeed({ _tag: "Failed", reason: "nxdomain", target: "page" }),
        ).pipe(Effect.provide(flaky));
        expect(row.status).toBe("failed");
        expect(
          Arr.filter(yield* updatesOf(recorder, scanId), (update) => update._tag === "Failed"),
        ).toHaveLength(1);
      }),
    ),
  );
});
