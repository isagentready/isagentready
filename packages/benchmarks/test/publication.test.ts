/** Port of `Isagentready.Benchmarks.PublicationTest`. */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { BatchConflict } from "@isagentready/db/Errors";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { completedScan, website } from "../../db/test/support/fixtures.ts";
import { PublishRefused } from "../src/Errors.ts";
import { publishWave, requiredLimitations } from "../src/Waves.ts";
import { dataLayer, insertObservation, readyReport } from "./support/layers.ts";

/** A locked cohort with no entries. */
const emptyCohort = (version: string) =>
  Effect.gen(function* () {
    return yield* (yield* Benchmarks).createCohort({
      version,
      selectionCutoff: 0,
      cohortSeed: "fixed",
      selectionAlgorithmVersion: "sha256-domain-seed-v1",
      definition: { frame: "eligible_previously_submitted_public_sites" },
      frameCounts: {},
      limitations: requiredLimitations,
      entries: [],
    });
  });

/** A locked cohort of one website. */
const cohortEntry = (version: string) =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const site = yield* website(`${version}.example.com`);
    const cohort = yield* benchmarks.createCohort({
      version,
      selectionCutoff: 0,
      cohortSeed: "fixed",
      selectionAlgorithmVersion: "sha256-domain-seed-v1",
      definition: { frame: "eligible_previously_submitted_public_sites" },
      frameCounts: {},
      limitations: requiredLimitations,
      entries: [
        {
          websiteId: site.id,
          frozenDomain: site.domain,
          frozenIndustry: "unknown",
          selectionHash: Str.repeat("a", 64),
        },
      ],
    });
    const [entry] = yield* benchmarks.cohortEntries(cohort.id);
    return { cohort, site, entryId: entry?.id ?? "" };
  });

const isPublishRefused = Schema.is(PublishRefused);

const reason = <R>(effect: Effect.Effect<unknown, unknown, R>): Effect.Effect<unknown, never, R> =>
  Effect.match(effect, {
    onFailure: (error) => (isPublishRefused(error) ? error.reason : error),
    onSuccess: () => "succeeded",
  });

const statusOf = (version: string) =>
  Effect.gen(function* () {
    const report = yield* (yield* Benchmarks).getReportByVersion(version);
    return Option.map(report, (row) => row.status);
  });

describe("publishWave", () => {
  it.effect("requires confirmation and freezes the exact aggregate", () =>
    Effect.gen(function* () {
      const cohort = yield* emptyCohort("publish-cohort-v1");
      yield* readyReport(cohort, "publish-report-v1", { value: 7 });
      expect(yield* reason(publishWave("publish-report-v1", false))).toBe("confirmation_required");
      yield* TestClock.setTime(30_000);
      const published = yield* publishWave("publish-report-v1", true);
      expect(published.status).toBe("published");
      expect(published.aggregate_snapshot).toMatchObject({
        value: 7,
        published_at: "1970-01-01T00:00:30.000Z",
      });
      const stored = yield* (yield* Benchmarks).getReportByVersion("publish-report-v1");
      expect(Option.map(stored, (row) => row.aggregate_snapshot)).toEqual(
        Option.some(published.aggregate_snapshot),
      );
      const sql = yield* SqlClient.SqlClient;
      const update = yield* Effect.flip(
        sql`UPDATE benchmark_reports SET aggregate_snapshot = '{"value":8}' WHERE id = ${published.id}`,
      );
      expect(update.message).toMatch(/published benchmark reports are immutable/u);
      expect(yield* reason(publishWave("publish-report-v1", true))).toBe("report_not_ready");
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("refuses an aggregate produced by another analysis version", () =>
    Effect.gen(function* () {
      const cohort = yield* emptyCohort("publish-cohort-v2");
      yield* readyReport(cohort, "publish-report-v2", { analysis_version: "other" });
      expect(yield* reason(publishWave("publish-report-v2", true))).toBe(
        "analysis_version_mismatch",
      );
      expect(yield* statusOf("publish-report-v2")).toEqual(Option.some("ready"));
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("refuses completed evidence from another website or methodology", () =>
    Effect.gen(function* () {
      const { cohort, site, entryId } = yield* cohortEntry("publish-evidence-cohort");
      const reportId = yield* readyReport(cohort, "publish-evidence-report");
      const other = yield* website("wrong-benchmark-evidence.example.com");
      const wrongScan = yield* completedScan(other.id, { score: 50, at: 1_000 });
      yield* insertObservation(reportId, entryId, wrongScan.id, "completed");
      expect(yield* reason(publishWave("publish-evidence-report", true))).toBe(
        "scan_website_mismatch",
      );
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM benchmark_observations WHERE report_id = ${reportId}`;
      const correctScan = yield* completedScan(site.id, { score: 50, at: 2_000 });
      yield* sql`UPDATE scans SET methodology_version = 'different' WHERE id = ${correctScan.id}`;
      yield* insertObservation(reportId, entryId, correctScan.id, "completed");
      expect(yield* reason(publishWave("publish-evidence-report", true))).toBe(
        "methodology_version_mismatch",
      );
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("cannot hide a completed scan behind attrition", () =>
    Effect.gen(function* () {
      const { cohort, site, entryId } = yield* cohortEntry("publish-terminal-bypass-cohort");
      const reportId = yield* readyReport(cohort, "publish-terminal-bypass-report");
      const scan = yield* completedScan(site.id, { score: 50, at: 1_000 });
      yield* insertObservation(reportId, entryId, scan.id, "failed", "scan_failed");
      expect(yield* reason(publishWave("publish-terminal-bypass-report", true))).toBe(
        "scan_status_mismatch",
      );
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("publishes a completed observation without browser evidence", () =>
    Effect.gen(function* () {
      const { cohort, site, entryId } = yield* cohortEntry("publish-no-browser-cohort");
      const reportId = yield* readyReport(cohort, "publish-no-browser-report");
      const scan = yield* completedScan(site.id, { score: 50, at: 1_000 });
      yield* insertObservation(reportId, entryId, scan.id, "completed");
      const published = yield* publishWave("publish-no-browser-report", true);
      expect(published.status).toBe("published");
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("reports a publish that another process finished first as not ready", () =>
    Effect.gen(function* () {
      const cohort = yield* emptyCohort("publish-race-cohort");
      yield* readyReport(cohort, "publish-race-report");
      expect(yield* reason(publishWave("publish-race-report", true))).toBe("report_not_ready");
    }).pipe(
      Effect.provide(
        Layer.effect(
          Benchmarks,
          Effect.map(Effect.service(Benchmarks), (benchmarks) => ({
            ...benchmarks,
            publishReport: () => Effect.fail(new BatchConflict({ operation: "publishReport" })),
          })),
        ).pipe(Layer.provideMerge(dataLayer)),
      ),
    ),
  );

  it.effect("refuses a cohort without a required limitation", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      for (const missing of requiredLimitations) {
        const cohort = yield* benchmarks.createCohort({
          version: `limitations-${missing}`,
          selectionCutoff: 0,
          cohortSeed: "fixed",
          selectionAlgorithmVersion: "sha256-domain-seed-v1",
          definition: {},
          frameCounts: {},
          limitations: Arr.filter(requiredLimitations, (limitation) => limitation !== missing),
          entries: [],
        });
        yield* readyReport(cohort, `limitations-report-${missing}`);
        expect(yield* reason(publishWave(`limitations-report-${missing}`, true))).toBe(
          "missing_required_limitation",
        );
      }
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("refuses a wave with fewer observations than cohort entries", () =>
    Effect.gen(function* () {
      const { cohort } = yield* cohortEntry("publish-missing-observation-cohort");
      yield* readyReport(cohort, "publish-missing-observation-report");
      expect(yield* reason(publishWave("publish-missing-observation-report", true))).toBe(
        "incomplete_observations",
      );
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("refuses an observation of an entry of another cohort", () =>
    Effect.gen(function* () {
      const { cohort } = yield* cohortEntry("publish-membership-cohort");
      const other = yield* cohortEntry("publish-membership-other");
      const reportId = yield* readyReport(cohort, "publish-membership-report");
      yield* insertObservation(reportId, other.entryId, null, "pending");
      expect(yield* reason(publishWave("publish-membership-report", true))).toBe(
        "observation_cohort_mismatch",
      );
    }).pipe(Effect.provide(dataLayer)),
  );
});
