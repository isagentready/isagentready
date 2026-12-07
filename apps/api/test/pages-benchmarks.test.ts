/**
 * `GET /pages/{locale}/benchmarks/state-of-agent-ready-web[/{version}]`:
 * the localized view model of the benchmark research pages.
 */
import { describe, expect, it } from "@effect/vitest";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import type { BenchmarkReportRow } from "@isagentready/db/Rows";
import { BenchmarkReportView, BenchmarkView } from "@isagentready/rankings-page/benchmark-model";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { buildBenchmarkReport } from "../src/pages/benchmarkBuild.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.internal";
const NOW = 1_800_000_000_000;

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

const get = (path: string) => serve(new Request(`${BASE}${path}`));

const seedReport = (input: {
  readonly version: string;
  readonly status: "ready" | "published";
  readonly methodologyVersion?: string;
  readonly snapshot: Readonly<Record<string, unknown>>;
}) =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const cohort = yield* benchmarks.createCohort({
      version: `${input.version}-cohort`,
      selectionCutoff: NOW - 10_000,
      cohortSeed: "fixed",
      selectionAlgorithmVersion: "sha256-domain-seed-v1",
      definition: { frame: "eligible_previously_submitted_public_sites" },
      frameCounts: {},
      limitations: [],
      entries: [],
    });
    const created = yield* benchmarks.createReport({
      cohortId: cohort.id,
      version: input.version,
      methodologyVersion: input.methodologyVersion ?? "2026-08-12",
      profile: "ai_search_visibility",
      analysisVersion: "1",
      intendedRescanAt: NOW - 5_000,
    });
    expect(Option.isSome(created)).toBe(true);
    if (Option.isNone(created)) {
      return;
    }
    const reportId = created.value.report.id;
    yield* benchmarks.finalizeReport(reportId, {
      updates: [],
      snapshot: input.snapshot,
      actualWindowStart: NOW - 4_000,
      actualWindowEnd: NOW - 1_000,
    });
    if (input.status === "published") {
      yield* benchmarks.publishReport(reportId);
    }
  });

const fullSnapshot = (version: string): Readonly<Record<string, unknown>> => ({
  schema_version: "1",
  cohort_version: `${version}-cohort`,
  report_version: version,
  methodology_version: "2026-08-12",
  profile: "ai_search_visibility",
  analysis_version: "1",
  selection_cutoff: "2026-07-01T00:00:00Z",
  sampling: {
    selection_algorithm_version: "sha256-domain-seed-v1",
    frame_definition: { frame: "eligible_previously_submitted_public_sites" },
    frame_counts: {
      tech: { requested: 50, actual: 48, eligible: 120 },
      finance: { requested: 30, actual: 30, eligible: 45 },
    },
  },
  denominators: { cohort: 78, completed: 70 },
  attrition: {
    completed: 70,
    failed: 5,
    unavailable: 3,
    reasons: { scan_failed: 5, scan_document_missing: 3 },
  },
  profile_scores: { bins: { "80-100": 20, "0-19": 5, "60-79": 45 } },
  stable_checkpoints: {
    "1.1": {
      denominator: 4,
      statuses: { pass: 3, partial: 0, fail: 1, skip: 0 },
      rates: { pass: 0.75, partial: 0, fail: 0.25, skip: 0 },
    },
    "4.3": {
      denominator: 4,
      statuses: { pass: 1, partial: 0, fail: 3, skip: 0 },
      rates: { pass: 0.25, partial: 0, fail: 0.75, skip: 0 },
    },
    "custom.unknown": {
      denominator: 2,
      statuses: { pass: 1, partial: null, fail: 1, skip: 0 },
      rates: { pass: 0.5, partial: null, fail: 0.5, skip: 0 },
    },
  },
  browser_tasks: {
    by_probe_version: {
      "probe-v1": { succeeded: 12, blocked: 3 },
    },
  },
  limitations: ["self_selection", "fixed_sample_not_whole_web"],
});

describe("the benchmark page view model", () => {
  it.effect(
    "returns the empty state when no published report exists, even with a ready draft",
    () =>
      run(
        Effect.gen(function* () {
          yield* seedReport({
            version: "draft-v1",
            status: "ready",
            snapshot: fullSnapshot("draft-v1"),
          });
          const response = yield* get("/pages/en/benchmarks/state-of-agent-ready-web");
          expect(response.status).toBe(200);
          expect(response.headers.get("cache-control")).toBe("no-store");
          const body: unknown = yield* Effect.promise(() => response.json());
          expect(Schema.is(BenchmarkView)(body)).toBe(true);
          expect(body).toEqual({ state: "empty" });
        }),
      ),
  );

  it.effect("returns the latest published report and localized versioned views", () =>
    run(
      Effect.gen(function* () {
        yield* seedReport({
          version: "2026-h1-v1",
          status: "published",
          snapshot: fullSnapshot("2026-h1-v1"),
        });
        yield* TestClock.adjust("10 seconds");
        yield* seedReport({
          version: "2026-h2-v1",
          status: "published",
          snapshot: fullSnapshot("2026-h2-v1"),
        });

        const latestRes = yield* get("/pages/en/benchmarks/state-of-agent-ready-web");
        expect(latestRes.status).toBe(200);
        const latest: unknown = yield* Effect.promise(() => latestRes.json());
        expect(Schema.is(BenchmarkView)(latest)).toBe(true);
        expect(latest).toMatchObject({
          state: "report",
          version: "2026-h2-v1",
          methodologyVersion: "2026-08-12",
          cohortVersion: "2026-h2-v1-cohort",
          analysisVersion: "1",
          cohortMembers: 78,
          completedScans: 70,
          selectionAlgorithm: "sha256-domain-seed-v1",
          samplingFrame: "eligible_previously_submitted_public_sites",
          scoreBins: [
            { label: "0-19", value: 5 },
            { label: "60-79", value: 45 },
            { label: "80-100", value: 20 },
          ],
          stratumRows: [
            { stratum: "finance", requested: 30, actual: 30, eligible: 45 },
            { stratum: "tech", requested: 50, actual: 48, eligible: 120 },
          ],
          attritionRows: [
            { key: "completed", value: "70" },
            { key: "failed", value: "5" },
            { key: "unavailable", value: "3" },
          ],
          reasonRows: [
            { key: "scan_document_missing", value: "3" },
            { key: "scan_failed", value: "5" },
          ],
          limitations: ["self_selection", "fixed_sample_not_whole_web"],
        });
        // The browser probe is removed: the page ignores the browser counts of a stored snapshot.
        expect(latest).not.toHaveProperty("browserRows");

        const nlRes = yield* get("/pages/nl/benchmarks/state-of-agent-ready-web/2026-h1-v1");
        expect(nlRes.status).toBe(200);
        const nlRaw: unknown = yield* Effect.promise(() => nlRes.json());
        const nlBody = yield* Schema.decodeUnknownEffect(BenchmarkReportView)(nlRaw);
        expect(nlBody.version).toBe("2026-h1-v1");
        expect(Arr.map(nlBody.checkpointGroups, (group) => group.id)).toEqual([
          "find",
          "read",
          "act",
          "other",
        ]);
        const findRow = nlBody.checkpointGroups[0]?.rows[0];
        expect(findRow?.id).toBe("1.1");
        expect(findRow?.path).toBe("/nl/methodology/checkpoints/ia.robots-txt");
        expect(findRow?.rates.pass).toEqual({ count: "3", rate: "75%" });
        const actRow = nlBody.checkpointGroups[2]?.rows[0];
        expect(actRow?.id).toBe("4.3");
        expect(actRow?.arIds).toContain("AR-READ-06");
        const otherRow = nlBody.checkpointGroups[3]?.rows[0];
        expect(otherRow?.id).toBe("custom.unknown");
        expect(otherRow?.path).toBeNull();
        expect(otherRow?.rates.partial).toEqual({ count: "-", rate: "-" });
      }),
    ),
  );

  it.effect("returns 404 for draft, unknown, invalid locale, or invalid version parameters", () =>
    run(
      Effect.gen(function* () {
        yield* seedReport({
          version: "ready-only",
          status: "ready",
          snapshot: {},
        });
        expect(
          (yield* get("/pages/en/benchmarks/state-of-agent-ready-web/ready-only")).status,
        ).toBe(404);
        expect(
          (yield* get("/pages/en/benchmarks/state-of-agent-ready-web/missing-v1")).status,
        ).toBe(404);
        expect((yield* get("/pages/fr/benchmarks/state-of-agent-ready-web")).status).toBe(404);
        expect(
          (yield* get(`/pages/en/benchmarks/state-of-agent-ready-web/${Str.repeat(129)("a")}`))
            .status,
        ).toBe(404);
        expect((yield* get("/pages/en/benchmarks/state-of-agent-ready-web/%20%20")).status).toBe(
          404,
        );
        yield* seedReport({
          version: "exact-v1",
          status: "published",
          snapshot: fullSnapshot("exact-v1"),
        });
        expect(
          (yield* get("/pages/en/benchmarks/state-of-agent-ready-web/%20exact-v1%20")).status,
        ).toBe(404);
      }),
    ),
  );

  it("handles unsafe integers, overflowing rates, out-of-range timestamps, and 2027-01-only checkpoints", () => {
    const row: BenchmarkReportRow = {
      id: "r1",
      cohort_id: "c1",
      version: "2027-v1",
      methodology_version: "2027-01",
      profile: "ai_search_visibility",
      analysis_version: "1",
      intended_rescan_at: NOW,
      actual_window_start: 9_000_000_000_000_000,
      actual_window_end: -9_000_000_000_000_000,
      status: "published",
      published_at: 9_000_000_000_000_000,
      inserted_at: NOW,
      updated_at: NOW,
      aggregate_snapshot: {
        published_at: "2027-01-01T00:00:00Z",
        denominators: { cohort: 1e21, completed: 42 },
        sampling: {
          frame_counts: {
            tech: { requested: 1e21, actual: 10, eligible: 20 },
          },
        },
        profile_scores: { bins: { "0-19": 1e308, "80-100": 5 } },
        stable_checkpoints: {
          "ia.site-identity-schema": {
            statuses: { pass: 1, partial: 0, fail: 0, skip: 0 },
            rates: { pass: 1e308, partial: 0, fail: 0, skip: 0 },
          },
          "ia.robots-txt": {
            statuses: { pass: 2, partial: 0, fail: 0, skip: 0 },
            rates: { pass: 1, partial: 0, fail: 0, skip: 0 },
          },
        },
      },
    };
    const built = buildBenchmarkReport(row, "en");
    expect(Schema.is(BenchmarkView)(built)).toBe(true);
    expect(built.publishedAt).toBe("2027-01-01T00:00:00Z");
    expect(built.actualWindowStart).toBeNull();
    expect(built.actualWindowEnd).toBeNull();
    expect(built.cohortMembers).toBeNull();
    expect(built.completedScans).toBe(42);
    expect(built.stratumRows).toEqual([
      { stratum: "tech", requested: null, actual: 10, eligible: 20 },
    ]);
    expect(built.scoreBins).toEqual([{ label: "80-100", value: 5 }]);
    const rows = Arr.flatMap(built.checkpointGroups, (group) => group.rows);
    const introduced = Option.getOrUndefined(
      Arr.findFirst(rows, (item) => item.id === "ia.site-identity-schema"),
    );
    expect(introduced?.path).toBeNull();
    expect(introduced?.rates.pass.rate).toBe("-");
    const existing = Option.getOrUndefined(
      Arr.findFirst(rows, (item) => item.id === "ia.robots-txt"),
    );
    expect(existing?.path).toBe("/en/methodology/checkpoints/ia.robots-txt");
  });
});
