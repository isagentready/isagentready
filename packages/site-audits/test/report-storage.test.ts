/** The stored site audit report: the R2 layers of the Worker and the stored form. */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { DocumentBucket, memoryBucket } from "@isagentready/db/ScanDocumentStore";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import type { Coverage } from "../src/Crawler.ts";
import { hex, sha256, utf8 } from "../src/Crypto.ts";
import { type AuditReport, buildReport, failedPage, toJson } from "../src/Report.ts";
import { AuditReports, auditReportsLayer, reportStoreLayer } from "../src/ReportStorage.ts";
import type { CheckpointRecord } from "../src/ReportWire.ts";
import { ReportStore } from "../src/Runs.ts";
import { convertStoredReport } from "../src/StoredReport.ts";

/** The report store and the reader on one bucket. */
const storage = (bucket: DocumentBucket["Service"]): Layer.Layer<ReportStore | AuditReports> =>
  Layer.mergeAll(reportStoreLayer, auditReportsLayer).pipe(
    Layer.provide(Layer.succeed(DocumentBucket, bucket)),
  );

/** A memory bucket whose first `failures` writes fail as an R2 error. */
const flakyBucket = (failures: number): DocumentBucket["Service"] => {
  const state = { writes: 0 };
  const memory = memoryBucket(new Map());
  return {
    ...memory,
    create: (key, body, metadata) =>
      Effect.suspend(() => {
        state.writes += 1;
        return state.writes <= failures
          ? Effect.fail(new ScanDocumentError({ scanId: key, reason: "storage", message: "R2" }))
          : memory.create(key, body, metadata);
      }),
  };
};

const failing = (id: string): CheckpointRecord => ({
  id,
  name: `Check ${id}`,
  status: "fail",
  score: 0,
  max_score: 1,
  score_role: null,
  details: "Seen",
  details_bindings: null,
  recommendation: `Fix ${id}`,
  recommendation_bindings: null,
  why: null,
  code_example: null,
  references: [],
});

/** A report with a core, an emerging and an informational task, and a blocked and a failed page. */
const reportWith = (robots: NonNullable<Coverage["robots"]>): AuditReport =>
  buildReport({
    target: "https://example.com/",
    requested: "https://example.com",
    pages: [
      {
        url: "https://example.com/",
        status: "completed",
        overall_score: 50,
        letter_grade: "D",
        surfaces: ["website"],
        categories: [
          {
            category: "content",
            score: 50,
            checkpoints: [failing("3.1"), failing("1.4"), failing("4.26")],
          },
        ],
        error: null,
      },
      failedPage("https://example.com/private", "blocked", "robots_excluded"),
      failedPage("https://example.com/slow", "failed", "timeout"),
    ],
    coverage: {
      scanned: 1,
      failed: 1,
      blocked: 1,
      discovered: 3,
      limit: 25,
      truncated: false,
      reasons: [],
      robots,
      scope: "Same origin",
    },
    version: methodologyVersion,
    auditedAt: "2026-12-02T10:00:00Z",
    infrastructureProbes: ["dns"],
  });

/**
 * Moves the test clock until the fiber ends. The gzip step of each attempt runs
 * outside the fiber, so a short live wait comes before each move of the clock.
 */
const passRetryDelays = <A, E>(fiber: Fiber.Fiber<A, E>): Effect.Effect<void> =>
  Effect.gen(function* () {
    while ((yield* Effect.sync(() => fiber.pollUnsafe())) === undefined) {
      yield* TestClock.withLive(Effect.sleep("10 millis"));
      yield* TestClock.adjust("10 seconds");
    }
  });

describe("the stored report of a run generation", () => {
  it.effect("reads back each role, page status and robots state that the Worker writes", () =>
    Effect.gen(function* () {
      const missing = reportWith("missing");
      const unavailable = reportWith("unavailable");
      expect(Array.from(missing.findings, (finding) => finding.role)).toEqual([
        "core",
        "emerging",
        "informational",
      ]);
      const store = yield* ReportStore;
      const reports = yield* AuditReports;
      const digest = yield* store.putOnce(
        "run_1",
        { generation: 1, attempt: 1 },
        yield* toJson(missing),
      );
      expect(hex(digest.sha256)).toBe(hex(yield* sha256(utf8(yield* toJson(missing)))));
      yield* store.putOnce("run_1", { generation: 2, attempt: 1 }, yield* toJson(unavailable));
      expect(yield* reports.read("run_1", 1)).toEqual(Option.some(missing));
      expect(yield* reports.read("run_1", 2)).toEqual(Option.some(unavailable));
    }).pipe(Effect.provide(storage(memoryBucket(new Map())))),
  );

  it.effect(
    "reads nothing for another run or generation, or for an object that is not a report",
    () =>
      Effect.gen(function* () {
        const store = yield* ReportStore;
        const reports = yield* AuditReports;
        yield* store.putOnce(
          "run_1",
          { generation: 1, attempt: 1 },
          yield* toJson(reportWith("available")),
        );
        yield* store.putOnce("run_1", { generation: 2, attempt: 1 }, '{"schema_version":1}');
        expect(yield* reports.read("run_2", 1)).toEqual(Option.none());
        expect(yield* reports.read("run_1", 3)).toEqual(Option.none());
        expect(yield* reports.read("run_1", 2)).toEqual(Option.none());
      }).pipe(Effect.provide(storage(memoryBucket(new Map())))),
  );

  it.effect("tries a failed write three more times", () =>
    Effect.gen(function* () {
      const store = yield* ReportStore;
      const fiber = yield* Effect.forkChild(
        store.putOnce("run_1", { generation: 1, attempt: 1 }, "report"),
      );
      yield* passRetryDelays(fiber);
      expect(hex((yield* Fiber.join(fiber)).sha256)).toBe(hex(yield* sha256(utf8("report"))));
    }).pipe(Effect.provide(storage(flakyBucket(3)))),
  );

  it.effect("stops the workflow with a defect after the fourth failed write", () =>
    Effect.gen(function* () {
      const store = yield* ReportStore;
      const fiber = yield* Effect.forkChild(
        Effect.exit(store.putOnce("run_1", { generation: 1, attempt: 1 }, "report")),
      );
      yield* passRetryDelays(fiber);
      const exit = yield* Fiber.join(fiber);
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }).pipe(Effect.provide(storage(flakyBucket(4)))),
  );
});

describe("convertStoredReport of a text that is not a report object", () => {
  it("gives null for a JSON value that is not an object, and for pages that are not a list", () => {
    expect(convertStoredReport("1")).toBeNull();
    expect(convertStoredReport("null")).toBeNull();
    expect(convertStoredReport('"report"')).toBeNull();
    expect(convertStoredReport('{"pages":"none"}')).toBeNull();
  });
});
