/** Test layers and rows of the benchmark waves: the data layer, scan documents and a scan starter. */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import type { BenchmarkCohortRow } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { type CategoryResult, Scanning } from "@isagentready/db/Scanning";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { withDatabase } from "../../../db/test/support/layers.ts";
import { type ScanStart, ScanStarter } from "../../src/Waves.ts";

/** The data layer on a fresh database, and an in-memory scan document store. */
export const dataLayer = Layer.merge(
  withDatabase(Layer.mergeAll(Benchmarks.layer, Scanning.layer)),
  ScanDocumentStore.memory,
);

/** A scan starter that gives the answers in order, and records each URL and report id. */
export const scanStarter = (
  answers: ReadonlyArray<ScanStart>,
  calls: Array<readonly [string, string]>,
): Layer.Layer<ScanStarter> =>
  Layer.succeed(ScanStarter, {
    start: (url, reportId) =>
      Effect.sync(() => {
        calls.push([url, reportId]);
        return answers[calls.length - 1] ?? { kind: "failed" };
      }),
  });

/** Stores a scan document with profile scores, and returns its SHA-256 for the scan row. */
const storeDocument = (
  scanId: string,
  profileScores: Readonly<Record<string, number>>,
): Effect.Effect<Uint8Array, unknown, ScanDocumentStore> =>
  Effect.map(
    Effect.flatMap(Effect.service(ScanDocumentStore), (store) =>
      store.put(scanId, {
        schema: "scan-document/1",
        scan: {
          id: scanId,
          profile_results: Rec.map(profileScores, (score) => ({ score })),
        },
        categories: [],
      }),
    ),
    (stored) => stored.sha256,
  );

/**
 * Completes a running scan. With a profile score, the scan document exists;
 * without one, the scan row points at a document that does not exist.
 */
export const completeScan = (
  scanId: string,
  score: number,
  profileScore: number | null,
  categories: ReadonlyArray<CategoryResult> = [],
): Effect.Effect<unknown, unknown, Scanning | ScanDocumentStore> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const grade = score >= 70 ? "B" : score >= 40 ? "C" : "D";
    const documentSha256 =
      profileScore === null
        ? new Uint8Array(32).fill(7)
        : yield* storeDocument(scanId, { ai_search_visibility: profileScore });
    yield* scanning.markRunning(scanId);
    return yield* scanning.completeScan({
      scanId,
      overallScore: score,
      letterGrade: grade,
      stableCoreScore: score,
      categories,
      ranking: {
        overallScore: score,
        letterGrade: grade,
        profileResults: null,
        v1ProfileResults: null,
        projectionVersion: 2,
      },
      documentSha256,
    });
  });

/**
 * A ready report with a stored snapshot, written directly, as the Elixir
 * publication tests insert it. The snapshot pins match unless `snapshot`
 * replaces them.
 */
export const readyReport = (
  cohort: BenchmarkCohortRow,
  version: string,
  snapshot: Readonly<Record<string, unknown>> = {},
): Effect.Effect<string, unknown, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `report-${version}`;
    const document = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
      cohort_version: cohort.version,
      report_version: version,
      methodology_version: "2026-10-30",
      profile: "ai_search_visibility",
      analysis_version: "1",
      ...snapshot,
    });
    yield* sql`INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile,
        analysis_version, intended_rescan_at, status, aggregate_snapshot, inserted_at, updated_at)
      VALUES (${id}, ${cohort.id}, ${version}, '2026-10-30', 'ai_search_visibility', '1', 0,
        'ready', ${document}, 0, 0)`;
    return id;
  });

/** One observation, written directly, to set up evidence that the flows must refuse. */
export const insertObservation = (
  reportId: string,
  entryId: string,
  scanId: string | null,
  status: string,
  reasonCode: string | null = null,
): Effect.Effect<void, unknown, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO benchmark_observations
        (id, report_id, cohort_entry_id, scan_id, status, reason_code, inserted_at, updated_at)
      VALUES (${`observation-${reportId}-${entryId}`}, ${reportId}, ${entryId}, ${scanId},
        ${status}, ${reasonCode}, 0, 0)`;
  });
