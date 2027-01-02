import { actorSiteId, authorizationStatements, type SiteActor } from "./SiteActor.ts";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { LimitExceeded, type QueryError } from "./Errors.ts";
import {
  CrawlerSourceSnapshotRow,
  MonitoredSiteRow,
  MonitoringRunRow,
  OutcomeDailyMetricRow,
  OutcomeImportBatchRow,
  OutcomeInterventionRow,
  ScanCheckpointRow,
  ScanRow,
} from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/** Imports expire after two years. Port of `@retention_days`. */
export const RETENTION_MS = 730 * 86_400_000;

/**
 * The most metrics of one import. `persistImport` writes an import in one
 * batch, and D1 must finish a batch in 30 s. The Elixir parsers accept at most
 * 90 days with 72 metric keys a day (6 480 metrics), so real files stay far
 * below this limit. In one batch, local D1 wrote 30 000 metrics in 0.33 s and
 * 100 000 metrics in 1.1 s (one run each).
 */
export const MAX_IMPORT_METRICS = 50_000;

/** One daily metric of an import. Exactly one of the two values is set. */
export interface MetricInput {
  readonly date: string;
  readonly metricKey: string;
  readonly provider?: string | null | undefined;
  readonly crawlerIdentity?: string | null | undefined;
  readonly product?: string | null | undefined;
  readonly classifierVersion?: string | null | undefined;
  readonly crawlerSourceSnapshotId?: string | null | undefined;
  readonly evidenceKind: string;
  readonly statusClass?: number | null | undefined;
  readonly valueInteger?: number | null | undefined;
  readonly valueDecimal?: number | null | undefined;
}

/** The input of `persistImport`. The caller parses and hashes the files. */
export interface ImportInput {
  readonly monitoredSiteId: string;
  readonly requestId: string;
  readonly sourceType: OutcomeImportBatchRow["source_type"];
  readonly contentSha256: Uint8Array;
  readonly classifierVersion: string | null;
  readonly sourceDateFrom: string;
  readonly sourceDateTo: string;
  readonly sourceTimezone: string;
  readonly sourceScope: unknown;
  readonly acceptedRows: number;
  readonly rejectedRows: number;
  readonly unverifiedRows: number;
  readonly metrics: ReadonlyArray<MetricInput>;
}

/** One fetched crawler source of a new activation set. */
export interface CrawlerSourceInput {
  readonly registryVersion: string;
  readonly provider: string;
  readonly crawlerIdentity: string;
  readonly sourceUrl: string;
  readonly providerCreationTime: number;
  /** The start of the refresh, before the first fetch. It is also the activation time. */
  readonly fetchedAt: number;
  readonly etag: string | null;
  readonly contentSha256: Uint8Array;
  readonly cidrs: ReadonlyArray<string>;
}

/** The input of `createIntervention`. */
export interface InterventionInput {
  readonly requestId: string;
  readonly occurredAt: number;
  readonly kind: OutcomeInterventionRow["kind"];
  readonly title: string;
  readonly relatedScanId: string | null;
}

const SourceCount = Schema.Struct({
  source_type: OutcomeImportBatchRow.fields.source_type,
  n: Schema.Int,
});

const CheckpointStatus = Schema.Struct({
  scan_id: Schema.String,
  checkpoint_id: Schema.String,
  status: ScanCheckpointRow.fields.status,
});

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  /**
   * The site when it is verified and its ownership has not expired. Port of `authorize_verified_site/1`.
   */
  const verifiedSite = (
    siteId: string,
  ): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      db.first(
        "outcomes.verifiedSite",
        MonitoredSiteRow,
        sql`SELECT * FROM monitored_sites WHERE id = ${siteId} AND status = 'verified'
              AND ownership_expires_at > ${now}`,
      ),
    );

  const existing = (input: {
    readonly monitoredSiteId: string;
    readonly requestId: string;
    readonly sourceType: string;
    readonly contentSha256: Uint8Array;
  }) =>
    sql`SELECT * FROM outcome_import_batches WHERE monitored_site_id = ${input.monitoredSiteId}
          AND (request_id = ${input.requestId}
            OR (source_type = ${input.sourceType} AND content_sha256 = ${input.contentSha256}))
        ORDER BY inserted_at, id LIMIT 1`;

  /**
   * The site is verified and its ownership has not expired at `now`. Each
   * write of an owner puts this condition in its own statement, so an
   * ownership that ends between a read and the write cannot slip through.
   */
  const verifiedAt = (siteId: string, now: number) =>
    sql`EXISTS (SELECT 1 FROM monitored_sites WHERE id = ${siteId} AND status = 'verified'
          AND ownership_expires_at > ${now})`;

  /** Resolve the site in the same batch as the current actor authorization. */
  const timelineSite = (actor: SiteActor) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const siteId = actorSiteId(actor);
      const authorization = yield* authorizationStatements(actor, "manage", now);
      const rows = yield* db.checkedBatch("outcomes.timelineSite", [
        ...authorization,
        sql`SELECT * FROM monitored_sites WHERE id = ${siteId} AND status = 'verified' AND ownership_expires_at > ${now}`,
      ]);
      return Arr.head(
        yield* db.decodeAll("outcomes.timelineSite", MonitoredSiteRow, rows[authorization.length]),
      );
    });

  /** Load provenance for the selected metrics, including retired source snapshots. */
  const snapshotsByIds = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      if (ids.length === 0) return [];
      const list = yield* db.json(ids);
      return yield* db.all(
        "outcomes.snapshotsByIds",
        CrawlerSourceSnapshotRow,
        sql`SELECT * FROM crawler_source_snapshots WHERE id IN (SELECT value FROM json_each(${list}))`,
      );
    });

  /** Port of `existing_import/4`. */
  const findImport = (input: {
    readonly monitoredSiteId: string;
    readonly requestId: string;
    readonly sourceType: string;
    readonly contentSha256: Uint8Array;
  }): Effect.Effect<Option.Option<OutcomeImportBatchRow>, QueryError> =>
    db.first("outcomes.findImport", OutcomeImportBatchRow, existing(input));

  /**
   * Stores an import batch and its daily metrics in one batch. A repeated
   * request or the same content returns the first batch, and adds nothing.
   * `None` when the site is not verified at the time of the write.
   * The metrics travel in JSON chunks under the D1 value limit.
   * Port of `persist_import/6`.
   */
  const persistImport = (
    input: ImportInput,
  ): Effect.Effect<
    Option.Option<{ readonly batch: OutcomeImportBatchRow; readonly created: boolean }>,
    QueryError
  > =>
    Effect.gen(function* () {
      if (input.metrics.length > MAX_IMPORT_METRICS) {
        return yield* new LimitExceeded({
          operation: "outcomes.persistImport",
          limit: "import_metrics",
          actual: input.metrics.length,
        });
      }
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const rows = yield* Effect.forEach(input.metrics, (metric) =>
        Effect.map(random.uuidV4(), (metricId) => ({
          id: metricId,
          date: metric.date,
          metric_key: metric.metricKey,
          provider: metric.provider ?? null,
          crawler_identity: metric.crawlerIdentity ?? null,
          product: metric.product ?? null,
          classifier_version: metric.classifierVersion ?? null,
          crawler_source_snapshot_id: metric.crawlerSourceSnapshotId ?? null,
          evidence_kind: metric.evidenceKind,
          status_class: metric.statusClass ?? null,
          value_integer: metric.valueInteger ?? null,
          value_decimal: metric.valueDecimal ?? null,
        })),
      );
      const chunks = yield* db.jsonChunks(rows);
      const scope = yield* db.json(input.sourceScope);
      const mine = sql`EXISTS (SELECT 1 FROM outcome_import_batches WHERE id = ${id})`;
      const results = yield* db.batch("outcomes.persistImport", [
        sql`INSERT INTO outcome_import_batches (id, monitored_site_id, request_id, source_type,
              schema_version, content_sha256, classifier_version, status, source_date_from,
              source_date_to, source_timezone, source_scope, accepted_rows, rejected_rows,
              unverified_rows, retention_expires_at, inserted_at, updated_at)
            SELECT ${id}, ${input.monitoredSiteId}, ${input.requestId}, ${input.sourceType}, '1',
              ${input.contentSha256}, ${input.classifierVersion}, 'completed', ${input.sourceDateFrom},
              ${input.sourceDateTo}, ${input.sourceTimezone}, ${scope}, ${input.acceptedRows},
              ${input.rejectedRows}, ${input.unverifiedRows}, ${now + RETENTION_MS}, ${now}, ${now}
            WHERE ${verifiedAt(input.monitoredSiteId, now)}
            ON CONFLICT DO NOTHING`,
        ...Arr.map(
          chunks,
          (chunk) =>
            sql`INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, provider,
                  product, crawler_identity, classifier_version, crawler_source_snapshot_id, evidence_kind, status_class,
                  value_integer, value_decimal, inserted_at, updated_at)
                SELECT j.value ->> 'id', ${id}, j.value ->> 'date', j.value ->> 'metric_key',
                  j.value ->> 'provider', j.value ->> 'product', j.value ->> 'crawler_identity', j.value ->> 'classifier_version',
                  j.value ->> 'crawler_source_snapshot_id', j.value ->> 'evidence_kind',
                  j.value ->> 'status_class', j.value ->> 'value_integer', j.value ->> 'value_decimal',
                  ${now}, ${now}
                FROM json_each(${chunk}) AS j WHERE ${mine}`,
        ),
        sql`SELECT * FROM (${existing(input)}) WHERE ${verifiedAt(input.monitoredSiteId, now)}`,
        sql`SELECT id FROM outcome_import_batches WHERE id = ${id}`,
      ]);
      const found = yield* db.decodeAll(
        "outcomes.persistImport",
        OutcomeImportBatchRow,
        results[results.length - 2],
      );
      return Option.map(Arr.head(found), (batch) => ({
        batch,
        created: changed(results[results.length - 1]) === 1,
      }));
    });

  /** The newest 100 imports of a site. Port of `list_imports/1`. */
  const listImports = (
    siteId: string,
  ): Effect.Effect<ReadonlyArray<OutcomeImportBatchRow>, QueryError> =>
    db.all(
      "outcomes.listImports",
      OutcomeImportBatchRow,
      sql`SELECT * FROM outcome_import_batches WHERE monitored_site_id = ${siteId}
          ORDER BY inserted_at DESC, id DESC LIMIT 100`,
    );

  /** Deletes an import and its metrics. `false` means not found. Port of `delete_import/2`. */
  const deleteImport = (siteId: string, batchId: string): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "outcomes.deleteImport",
        sql`DELETE FROM outcome_import_batches WHERE id = ${batchId} AND monitored_site_id = ${siteId}
              AND ${verifiedAt(siteId, now)}
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /**
   * Records an intervention. A related scan must belong to the website of the
   * site. A repeated request returns the first row with `created: false`.
   * Port of `create_intervention/2`.
   */
  const createIntervention = (
    siteId: string,
    input: InterventionInput,
  ): Effect.Effect<
    Option.Option<{ readonly row: OutcomeInterventionRow; readonly created: boolean }>,
    QueryError
  > =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const results = yield* db.batch("outcomes.createIntervention", [
        sql`INSERT INTO outcome_interventions (id, monitored_site_id, request_id, occurred_at, kind,
              title, related_scan_id, inserted_at, updated_at)
            SELECT ${id}, m.id, ${input.requestId}, ${input.occurredAt}, ${input.kind}, ${input.title},
              ${input.relatedScanId}, ${now}, ${now}
            FROM monitored_sites AS m WHERE m.id = ${siteId} AND ${verifiedAt(siteId, now)}
              AND (${input.relatedScanId} IS NULL OR EXISTS (SELECT 1 FROM scans AS s
                WHERE s.id = ${input.relatedScanId} AND s.website_id = m.website_id))
            ON CONFLICT (monitored_site_id, request_id) DO NOTHING
            RETURNING id`,
        sql`SELECT * FROM outcome_interventions WHERE monitored_site_id = ${siteId}
              AND request_id = ${input.requestId}`,
      ]);
      const rows = yield* db.decodeAll(
        "outcomes.createIntervention",
        OutcomeInterventionRow,
        results[1],
      );
      return Option.map(Arr.head(rows), (row) => ({ row, created: changed(results[0]) === 1 }));
    });

  /** Port of `delete_intervention/2`. */
  const deleteIntervention = (
    siteId: string,
    interventionId: string,
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "outcomes.deleteIntervention",
        sql`DELETE FROM outcome_interventions WHERE id = ${interventionId}
              AND monitored_site_id = ${siteId} AND ${verifiedAt(siteId, now)} RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /** Port of `active_crawler_snapshots/0`. */
  const activeCrawlerSnapshots: Effect.Effect<
    ReadonlyArray<CrawlerSourceSnapshotRow>,
    QueryError
  > = db.all(
    "outcomes.activeCrawlerSnapshots",
    CrawlerSourceSnapshotRow,
    sql`SELECT * FROM crawler_source_snapshots WHERE active_at IS NOT NULL
        ORDER BY fetched_at, provider, crawler_identity`,
  );

  /**
   * Stores one complete, active source set in one batch.
   * Port of `RefreshCrawlerSourcesJob.perform/1`.
   */
  const insertCrawlerSourceSet = (
    sources: ReadonlyArray<CrawlerSourceInput>,
  ): Effect.Effect<string, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const activationSetId = yield* random.uuidV4();
      const statements = yield* Effect.forEach(sources, (source) =>
        Effect.gen(function* () {
          const id = yield* random.uuidV4();
          const cidrs = yield* db.json(source.cidrs);
          return sql`INSERT INTO crawler_source_snapshots (id, registry_version, provider,
              crawler_identity, source_url, provider_creation_time, fetched_at, etag, content_sha256,
              cidrs, activation_set_id, active_at, inserted_at, updated_at)
            VALUES (${id}, ${source.registryVersion}, ${source.provider}, ${source.crawlerIdentity},
              ${source.sourceUrl}, ${source.providerCreationTime}, ${source.fetchedAt}, ${source.etag},
              ${source.contentSha256}, ${cidrs}, ${activationSetId}, ${source.fetchedAt}, ${now}, ${now})`;
        }),
      );
      yield* db.batch("outcomes.insertCrawlerSourceSet", statements);
      return activationSetId;
    });

  /**
   * Deletes up to 500 expired imports, then up to 100 old snapshots without
   * metrics. Port of `RetentionJob.perform/1`.
   */
  const applyRetention: Effect.Effect<
    { readonly imports: number; readonly snapshots: number },
    QueryError
  > = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const results = yield* db.batch("outcomes.applyRetention", [
      sql`DELETE FROM outcome_import_batches WHERE id IN (
            SELECT id FROM outcome_import_batches WHERE retention_expires_at < ${now}
            ORDER BY retention_expires_at, id LIMIT 500)
          RETURNING id`,
      sql`DELETE FROM crawler_source_snapshots WHERE id IN (
            SELECT s.id FROM crawler_source_snapshots AS s
            LEFT JOIN outcome_daily_metrics AS m ON m.crawler_source_snapshot_id = s.id
            WHERE m.id IS NULL AND s.fetched_at < ${now - RETENTION_MS}
            ORDER BY s.fetched_at, s.id LIMIT 100)
          RETURNING id`,
    ]);
    return { imports: changed(results[0]), snapshots: changed(results[1]) };
  });

  // ── Timeline reads (`Outcomes.Timeline`) ───────────────────────────────

  /**
   * The newest completed batch of each source type that covers the range.
   * Port of `select_batches/4` without explicit ids (`DISTINCT ON`).
   */
  const coveringBatches = (
    siteId: string,
    dateFrom: string,
    dateTo: string,
  ): Effect.Effect<ReadonlyArray<OutcomeImportBatchRow>, QueryError> =>
    db.all(
      "outcomes.coveringBatches",
      OutcomeImportBatchRow,
      sql`SELECT * FROM (
            SELECT b.*, row_number() OVER (PARTITION BY source_type
              ORDER BY inserted_at DESC, id DESC) AS rank
            FROM outcome_import_batches AS b
            WHERE monitored_site_id = ${siteId} AND status = 'completed'
              AND source_date_from <= ${dateFrom} AND source_date_to >= ${dateTo})
          WHERE rank = 1 ORDER BY source_type`,
    );

  /** The batches of the site with the given ids. Port of `select_batches/4` with `batch_ids`. */
  const batchesByIds = (
    siteId: string,
    ids: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<OutcomeImportBatchRow>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(ids)) {
        return [];
      }
      const list = yield* db.json(ids);
      return yield* db.all(
        "outcomes.batchesByIds",
        OutcomeImportBatchRow,
        sql`SELECT * FROM outcome_import_batches WHERE monitored_site_id = ${siteId}
              AND id IN (SELECT value FROM json_each(${list}))
            ORDER BY source_type, inserted_at DESC`,
      );
    });

  /** The count of completed batches per source type that overlap the range. */
  const overlappingBatchCounts = (
    siteId: string,
    dateFrom: string,
    dateTo: string,
  ): Effect.Effect<
    ReadonlyArray<{ readonly source_type: string; readonly n: number }>,
    QueryError
  > =>
    db.all(
      "outcomes.overlappingBatchCounts",
      SourceCount,
      sql`SELECT source_type, count(*) AS n FROM outcome_import_batches
          WHERE monitored_site_id = ${siteId} AND status = 'completed'
            AND source_date_from <= ${dateTo} AND source_date_to >= ${dateFrom}
          GROUP BY source_type ORDER BY source_type`,
    );

  /** The newest 100 completed batches that overlap the range. */
  const availableBatches = (
    siteId: string,
    dateFrom: string,
    dateTo: string,
  ): Effect.Effect<ReadonlyArray<OutcomeImportBatchRow>, QueryError> =>
    db.all(
      "outcomes.availableBatches",
      OutcomeImportBatchRow,
      sql`SELECT * FROM outcome_import_batches WHERE monitored_site_id = ${siteId} AND status = 'completed'
            AND source_date_from <= ${dateTo} AND source_date_to >= ${dateFrom}
          ORDER BY inserted_at DESC, id DESC LIMIT 100`,
    );

  /** The metrics of the batches in the range, with one JSON parameter. Port of `load_metrics/3`. */
  const metrics = (
    siteId: string,
    batchIds: ReadonlyArray<string>,
    dateFrom: string,
    dateTo: string,
  ): Effect.Effect<ReadonlyArray<OutcomeDailyMetricRow>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(batchIds)) {
        return [];
      }
      const list = yield* db.json(batchIds);
      return yield* db.all(
        "outcomes.metrics",
        OutcomeDailyMetricRow,
        sql`SELECT m.* FROM outcome_daily_metrics AS m
            JOIN outcome_import_batches AS b ON b.id = m.import_batch_id AND b.monitored_site_id = ${siteId}
            WHERE m.import_batch_id IN (SELECT value FROM json_each(${list}))
              AND m.date >= ${dateFrom} AND m.date <= ${dateTo}
            ORDER BY m.date, m.metric_key, m.provider, m.id`,
      );
    });

  /** Port of `load_interventions/3`. The range is `[from, until)` in milliseconds. */
  const interventions = (
    siteId: string,
    from: number,
    until: number,
  ): Effect.Effect<ReadonlyArray<OutcomeInterventionRow>, QueryError> =>
    db.all(
      "outcomes.interventions",
      OutcomeInterventionRow,
      sql`SELECT * FROM outcome_interventions WHERE monitored_site_id = ${siteId}
            AND occurred_at >= ${from} AND occurred_at < ${until}
          ORDER BY occurred_at, id`,
    );

  /** Port of `load_scans/3`. */
  const completedScans = (
    websiteId: string,
    from: number,
    until: number,
  ): Effect.Effect<ReadonlyArray<ScanRow>, QueryError> =>
    db.all(
      "outcomes.completedScans",
      ScanRow,
      sql`SELECT * FROM scans WHERE website_id = ${websiteId} AND status = 'completed'
            AND completed_at >= ${from} AND completed_at < ${until}
          ORDER BY completed_at, id`,
    );

  /**
   * The checkpoint states of the scans, with one JSON parameter. The caller
   * keeps the stable checkpoints. Port of `load_scan_checkpoints/1`.
   */
  const scanCheckpoints = (
    scanIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<typeof CheckpointStatus.Type>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(scanIds)) {
        return [];
      }
      const list = yield* db.json(scanIds);
      return yield* db.all(
        "outcomes.scanCheckpoints",
        CheckpointStatus,
        sql`SELECT scan_id, checkpoint_id, status FROM scan_checkpoints
            WHERE scan_id IN (SELECT value FROM json_each(${list}))`,
      );
    });

  /** Port of `load_monitoring_runs/3`. */
  const monitoringRuns = (
    siteId: string,
    from: number,
    until: number,
  ): Effect.Effect<ReadonlyArray<MonitoringRunRow>, QueryError> =>
    db.all(
      "outcomes.monitoringRuns",
      MonitoringRunRow,
      sql`SELECT * FROM monitoring_runs WHERE monitored_site_id = ${siteId}
            AND scheduled_for >= ${from} AND scheduled_for < ${until}
          ORDER BY scheduled_for, id`,
    );

  return {
    timelineSite,
    snapshotsByIds,
    verifiedSite,
    findImport,
    persistImport,
    listImports,
    deleteImport,
    createIntervention,
    deleteIntervention,
    activeCrawlerSnapshots,
    insertCrawlerSourceSet,
    applyRetention,
    coveringBatches,
    batchesByIds,
    overlappingBatchCounts,
    availableBatches,
    metrics,
    interventions,
    completedScans,
    scanCheckpoints,
    monitoringRuns,
  } as const;
});

/** Owner imports of outcome data. Port of `Isagentready.Outcomes` and `Outcomes.Timeline`. */
export class Outcomes extends Context.Service<Outcomes, Effect.Success<typeof make>>()(
  "@isagentready/db/Outcomes",
) {
  static readonly layer: Layer.Layer<Outcomes, never, DatabaseServices> = Layer.effect(
    Outcomes,
    make,
  );
}
