/**
 * Stores a completed scan from a given document, for the stack lane only. The lane needs a scan
 * under an older methodology version, which the scanner of this build cannot produce.
 * `workerRoutes` adds the route only when `TestRoutes.seedScans` is true. The Worker sets it from
 * `SCAN_PAGE_TEST_SEED`, and a deploy outside a test lane with that variable stops
 * (`config/testLane.ts`). A unit test proves that the routes without the switch answer 404.
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import type { BatchConflict, QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ParsedBody } from "../http/frame/body.ts";

/** The body of the seed request: the domain and the R2 document of the scan. */
const SeedRequest = Schema.Struct({
  domain: Schema.String,
  methodology_version: Schema.String,
  overall_score: Schema.NullOr(Schema.Int),
  document: Schema.Unknown,
  /** The state of the scan. The default is a completed scan with the document. */
  status: Schema.optionalKey(
    Schema.Literals(["pending", "running", "failed", "canceled", "completed"]),
  ),
  error_message: Schema.optionalKey(Schema.String),
});
type SeedRequest = typeof SeedRequest.Type;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** The document with the id of the new scan, so the report has the id of its row. */
const withScanId = (document: unknown, id: string): unknown =>
  isRecord(document) && isRecord(document["scan"])
    ? { ...document, scan: { ...document["scan"], id } }
    : document;

/** Writes the website, the scan rows and, for a completed scan, the document. Returns the scan id. */
const seedCompletedScan = (
  seed: SeedRequest,
): Effect.Effect<
  string,
  QueryError | ScanDocumentError | BatchConflict,
  Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const store = yield* ScanDocumentStore;
    const website = yield* scanning.findOrCreateWebsite({
      url: `https://${seed.domain}/`,
      domain: seed.domain,
    });
    // A seeded domain can have an earlier scan: no cooldown, only no active scan.
    const [scan] = yield* scanning.createScans([{ kind: "fresh", websiteId: website.id }], {
      methodologyVersion: seed.methodology_version,
      cooldownMs: 0,
    });
    const id = scan?.id ?? "";
    const status = seed.status ?? "completed";
    if (status === "pending") {
      return id;
    }
    yield* scanning.markRunning(id);
    if (status === "failed") {
      yield* scanning.failScan(id, seed.error_message ?? "Scan failed");
      return id;
    }
    if (status === "canceled") {
      yield* scanning.cancelScan(id);
      return id;
    }
    if (status === "running") {
      return id;
    }
    const document = yield* store.put(id, withScanId(seed.document, id));
    yield* scanning.completeScan({
      scanId: id,
      overallScore: seed.overall_score,
      letterGrade: null,
      stableCoreScore: null,
      categories: [],
      ranking: {
        overallScore: seed.overall_score,
        letterGrade: null,
        profileResults: null,
        v1ProfileResults: null,
        projectionVersion: 2,
      },
      documentSha256: document.sha256,
    });
    return id;
  });

const BenchmarkSeedRequest = Schema.Struct({
  version: Schema.String,
  cohort_version: Schema.String,
  methodology_version: Schema.String,
  profile: Schema.String,
  analysis_version: Schema.String,
  status: Schema.Literals(["ready", "published"]),
  actual_window_start: Schema.NullOr(Schema.Int),
  actual_window_end: Schema.NullOr(Schema.Int),
  snapshot: Schema.Unknown,
});
type BenchmarkSeedRequest = typeof BenchmarkSeedRequest.Type;

/** Stores a locked cohort and a ready or published benchmark report, for the stack lane only. */
const seedBenchmarkReport = (
  seed: BenchmarkSeedRequest,
): Effect.Effect<
  { readonly id: string; readonly published_at: number | null },
  QueryError | BatchConflict,
  Benchmarks
> =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const cohort = yield* benchmarks.createCohort({
      version: seed.cohort_version,
      selectionCutoff: 1_782_864_000_000,
      cohortSeed: "fixed",
      selectionAlgorithmVersion: "sha256-domain-seed-v1",
      definition: { frame: "eligible_previously_submitted_public_sites" },
      frameCounts: {},
      limitations: [],
      entries: [],
    });
    const created = yield* benchmarks.createReport({
      cohortId: cohort.id,
      version: seed.version,
      methodologyVersion: seed.methodology_version,
      profile: seed.profile,
      analysisVersion: seed.analysis_version,
      intendedRescanAt: 1_783_036_800_000,
    });
    if (Option.isNone(created)) {
      return { id: "", published_at: null };
    }
    const reportId = created.value.report.id;
    yield* benchmarks.finalizeReport(reportId, {
      updates: [],
      snapshot: seed.snapshot,
      actualWindowStart: seed.actual_window_start,
      actualWindowEnd: seed.actual_window_end,
    });
    if (seed.status === "published") {
      const published = yield* benchmarks.publishReport(reportId);
      return { id: reportId, published_at: published.published_at };
    }
    return { id: reportId, published_at: null };
  });

/** Test-only seed routes for the stack lane: scans and benchmark reports. */
export const seedRoute = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/internal/test/scans",
    Effect.gen(function* () {
      // The frame parsed the JSON body already (`ParsedBody`).
      const body = yield* ParsedBody;
      const seed = yield* Schema.decodeUnknownEffect(SeedRequest)(body.params);
      const id = yield* seedCompletedScan(seed);
      return yield* HttpServerResponse.json({ id });
    }).pipe(Effect.orDie),
  ),
  HttpRouter.add(
    "POST",
    "/internal/test/benchmarks",
    Effect.gen(function* () {
      const body = yield* ParsedBody;
      const seed = yield* Schema.decodeUnknownEffect(BenchmarkSeedRequest)(body.params);
      const seeded = yield* seedBenchmarkReport(seed);
      return yield* HttpServerResponse.json(seeded);
    }).pipe(Effect.orDie),
  ),
);
