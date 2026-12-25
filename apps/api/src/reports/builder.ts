/**
 * The report builder of `packages/report` for one request, and the stored
 * scan that it reads.
 *
 * The aggregate rates of each checkpoint come from the latest published
 * benchmark snapshot (`Benchmarks.latestPublishedReport`). Phoenix keeps the
 * rates for 10 minutes in ETS; the Worker reads them once per request.
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { type QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { PageScanRow } from "@isagentready/db/Rows";
import { PageScanDocumentStore, ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { makeReportBuilder, type ReportBuilder } from "@isagentready/report/build";
import { buildPageReport } from "@isagentready/report/page/build";
import type { PageReport } from "@isagentready/report/page/page-report";
import {
  decodeStoredPageScan,
  type StoredPageScan,
} from "@isagentready/report/page/stored-page-scan";
import type { Locale } from "@isagentready/report/routes";
import { Grade } from "@isagentready/report/schema";
import { decodeStoredScan, type StoredScan } from "@isagentready/report/stored-scan";
import type { V1Timing } from "@isagentready/report/v1";
import {
  makeCheckpointCatalog,
  type CheckpointCatalog,
} from "@isagentready/scanner/checkpoint-catalog";
import {
  type AggregateCache,
  AggregateLoadFailed,
  aggregateRows,
  makeAggregateCache,
} from "@isagentready/scanner/checkpoint-catalog/aggregate";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { isoMicros } from "../scans/time.ts";
import { catalogTexts } from "./texts.ts";

/** The host of the catalog URLs: `SiteConfig.get!(:isagentready).host`. */
const SITE_HOST = "isagentready.com";

interface CachedAggregates {
  readonly cache: AggregateCache;
  readonly loaded: Ref.Ref<boolean>;
  readonly coldError: Ref.Ref<QueryError | null>;
}

const CurrentBenchmarks = Context.Reference<Benchmarks["Service"] | null>(
  "@isagentready/api/CurrentBenchmarks",
  { defaultValue: () => null },
);

/** Isolate-scoped aggregate cache shared across requests. Defaults to `null` in isolated tests. */
export const AggregateCatalogCache = Context.Reference<CachedAggregates | null>(
  "@isagentready/api/AggregateCatalogCache",
  { defaultValue: () => null },
);

/** Creates one aggregate cache that reads the `Benchmarks` service of the calling request. */
export const makeAggregateCatalogCache: Effect.Effect<CachedAggregates> = Effect.gen(function* () {
  const loaded = yield* Ref.make(false);
  const coldError = yield* Ref.make<QueryError | null>(null);
  const loader = Effect.flatMap(CurrentBenchmarks, (benchmarks) =>
    benchmarks === null
      ? Effect.fail(new AggregateLoadFailed())
      : benchmarks.latestPublishedReport.pipe(
          Effect.map((report) =>
            Option.match(report, {
              onNone: () => new Map(),
              onSome: (row) =>
                row.aggregate_snapshot === null
                  ? new Map()
                  : aggregateRows(SITE_HOST, row.version, row.aggregate_snapshot),
            }),
          ),
          Effect.tap(() => Effect.andThen(Ref.set(loaded, true), Ref.set(coldError, null))),
          Effect.catch((error) =>
            Effect.andThen(
              Effect.flatMap(Ref.get(loaded), (warm) =>
                warm ? Effect.void : Ref.set(coldError, error),
              ),
              Effect.fail(new AggregateLoadFailed()),
            ),
          ),
        ),
  );
  const cache = yield* makeAggregateCache(loader);
  return { cache, loaded, coldError };
});

const aggregateCaches = new WeakMap<Benchmarks["Service"], CachedAggregates>();

const fallbackCacheFor = (benchmarks: Benchmarks["Service"]): Effect.Effect<CachedAggregates> => {
  const existing = aggregateCaches.get(benchmarks);
  if (existing !== undefined) {
    return Effect.succeed(existing);
  }
  return Effect.map(makeAggregateCatalogCache, (created) => {
    const raced = aggregateCaches.get(benchmarks);
    if (raced !== undefined) {
      return raced;
    }
    aggregateCaches.set(benchmarks, created);
    return created;
  });
};

/** The checkpoint catalog with the aggregate rates of the latest published benchmark. */
export const checkpointCatalog: Effect.Effect<CheckpointCatalog, QueryError, Benchmarks> =
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const shared = yield* AggregateCatalogCache;
    const entry = shared ?? (yield* fallbackCacheFor(benchmarks));
    const now = yield* Clock.currentTimeMillis;
    const initial = yield* entry.cache
      .rows(now)
      .pipe(Effect.provideService(CurrentBenchmarks, benchmarks));
    const warm = yield* Ref.get(entry.loaded);
    if (!warm) {
      const error = yield* Ref.get(entry.coldError);
      if (error !== null) {
        return yield* error;
      }
    }
    // If an overlapping cold load failed after another succeeded, read the populated cache.
    const rows =
      warm && initial.size === 0
        ? yield* entry.cache.rows(now).pipe(Effect.provideService(CurrentBenchmarks, benchmarks))
        : initial;
    return makeCheckpointCatalog({
      host: SITE_HOST,
      aggregate: (legacyId) => rows.get(legacyId) ?? null,
    });
  });

/** The report builder with the message catalogs and the checkpoint catalog. */
export const reportBuilder: Effect.Effect<ReportBuilder, QueryError, Benchmarks> = Effect.map(
  checkpointCatalog,
  (catalog) => makeReportBuilder({ texts: catalogTexts, catalog }),
);

/**
 * A report builder without benchmark rates: the ranking projection of a
 * completion reads only the stored scan, so a replayed step gives the
 * same rows.
 */
export const projectionDependencies = {
  texts: catalogTexts,
  catalog: makeCheckpointCatalog({ host: SITE_HOST }),
};

export const projectionBuilder: ReportBuilder = makeReportBuilder(projectionDependencies);

/**
 * The builder and the catalogs of the scan page. Only a completed scan shows
 * the benchmark rates, so only a completed scan reads them.
 */
export const pageBuilder = (
  completed: boolean,
): Effect.Effect<
  {
    readonly builder: ReportBuilder;
    readonly catalog: CheckpointCatalog;
    readonly texts: typeof catalogTexts;
  },
  QueryError,
  Benchmarks
> =>
  Effect.map(
    completed ? checkpointCatalog : Effect.succeed(makeCheckpointCatalog({ host: SITE_HOST })),
    (catalog) => ({
      builder: makeReportBuilder({ texts: catalogTexts, catalog }),
      catalog,
      texts: catalogTexts,
    }),
  );

const isGrade = Schema.is(Grade);

/**
 * The report of a completed page scan, with the newest site result of its
 * domain at the time of the request. The page score is not public: the
 * maintainer did not agree on its rule yet.
 */
export const pageReport = (
  stored: StoredPageScan,
  locale: Locale,
): Effect.Effect<PageReport, QueryError, Benchmarks | Scanning> =>
  Effect.gen(function* () {
    const catalog = yield* checkpointCatalog;
    const scanning = yield* Scanning;
    const site = yield* scanning.latestSiteResult(stored.scan.domain);
    return buildPageReport({ texts: catalogTexts, catalog, host: SITE_HOST }, stored, {
      locale,
      score: "withheld",
      site: Option.match(site, {
        onNone: () => null,
        onSome: (row) => ({
          domain: row.domain,
          url: row.url,
          overall_score: row.ranking_overall_score,
          letter_grade: isGrade(row.ranking_letter_grade) ? row.ranking_letter_grade : null,
          methodology_version: row.methodology_version,
          scanned_at: row.completed_at === null ? null : isoMicros(row.completed_at),
        }),
      }),
    });
  });

/**
 * The report of a completed page scan. `None`: the document is missing in R2,
 * or the page report cannot read it. The error of the decoder can quote the
 * path of the page, so the log has only the scan and the reason.
 */
export const loadPageReport = (
  scan: PageScanRow,
  locale: Locale,
): Effect.Effect<
  Option.Option<PageReport>,
  QueryError,
  Benchmarks | Scanning | PageScanDocumentStore
> =>
  Effect.gen(function* () {
    const store = yield* PageScanDocumentStore;
    const document =
      scan.document_sha256 === null
        ? Result.fail("missing")
        : Result.mapError(
            yield* Effect.result(store.get(scan.id, scan.document_sha256)),
            ({ reason }) => reason,
          );
    const stored = Result.flatMap(document, (raw) =>
      Result.mapError(decodeStoredPageScan(raw), () => "invalid"),
    );
    if (Result.isFailure(stored)) {
      yield* Effect.logError("Completed page scan without a readable document").pipe(
        Effect.annotateLogs({ scan: scan.id, reason: stored.failure }),
      );
      return Option.none();
    }
    return Option.some(yield* pageReport(stored.success, locale));
  });

/** A completed scan with the fields that only API v1 reads. */
interface LoadedScan {
  readonly scan: StoredScan;
  readonly timing: V1Timing;
}

const NullableText = Schema.optionalKey(Schema.NullOr(Schema.String));

/**
 * The timing fields of the document. A converted document holds what
 * PostgreSQL held, so each field may be `null`.
 */
const TimingFields = Schema.Struct({
  scan: Schema.Struct({
    scan_duration_ms: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
    started_at: NullableText,
    completed_at: NullableText,
    inserted_at: NullableText,
  }),
});

/** `ranking_completed_at/1`: the completion time, else the insertion time. */
const timingOf = (raw: unknown): V1Timing =>
  Option.match(Schema.decodeUnknownOption(TimingFields)(raw), {
    onNone: () => ({ scan_duration_ms: null, started_at: null, completed_at: null }),
    onSome: ({ scan }) => ({
      scan_duration_ms: scan.scan_duration_ms ?? null,
      started_at: scan.started_at ?? null,
      completed_at: scan.completed_at ?? scan.inserted_at ?? null,
    }),
  });

/**
 * Reads the R2 document with a known checksum. The report package checks
 * the shape that it reads; a document it cannot read is a
 * `ScanDocumentError`.
 */
export const loadDocument = (
  scanId: string,
  sha256: Uint8Array,
): Effect.Effect<LoadedScan, ScanDocumentError, ScanDocumentStore> =>
  Effect.gen(function* () {
    const store = yield* ScanDocumentStore;
    const raw = yield* store.get(scanId, sha256);
    const scan = yield* Result.match(decodeStoredScan(raw), {
      onFailure: (error) =>
        Effect.fail(new ScanDocumentError({ scanId, reason: "invalid", message: error.message })),
      onSuccess: Effect.succeed,
    });
    return { scan, timing: timingOf(raw) };
  });

/** Reads the R2 document of a completed scan. A scan without a document is `None`. */
export const loadStoredScan = (
  scanId: string,
): Effect.Effect<
  Option.Option<LoadedScan>,
  QueryError | ScanDocumentError,
  Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const row = yield* scanning.getScan(scanId);
    if (Option.isNone(row) || row.value.document_sha256 === null) {
      return Option.none();
    }
    return Option.some(yield* loadDocument(scanId, row.value.document_sha256));
  });

/**
 * `loadStoredScan` for a report: a document that is missing in R2 or that
 * the report package cannot read counts as no document, and goes to the
 * log. Phoenix builds the report from database rows, so it has no such case;
 * the Worker answers as for a scan without a result.
 */
export const loadReadableScan = (
  scanId: string,
): Effect.Effect<Option.Option<LoadedScan>, QueryError, Scanning | ScanDocumentStore> =>
  loadStoredScan(scanId).pipe(
    Effect.catchTag("@isagentready/db/ScanDocumentError", (error) =>
      Effect.as(
        Effect.logError("Completed scan without a readable document").pipe(
          Effect.annotateLogs({ scan: scanId, reason: error.reason }),
        ),
        Option.none(),
      ),
    ),
  );
