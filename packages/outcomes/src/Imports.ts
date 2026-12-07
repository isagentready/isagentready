/**
 * Port of the import, deletion and intervention functions of
 * `Isagentready.Outcomes`: the actions of the verified owner of a site.
 *
 * Each action reads the verified site first, for a fast `not_found`, and the
 * data layer checks it again in the statement of the write, so an ownership
 * that ends in between cannot pass. Only daily aggregates and their
 * provenance reach the data layer; the uploaded files never do.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { type MetricInput, Outcomes } from "@isagentready/db/Outcomes";
import type { OutcomeImportBatchRow, OutcomeInterventionRow } from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import { graphemes, trim } from "@isagentready/scanner/elixir";
import { formatIsoDate } from "@isagentready/scanner/iso8601";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import { type CrawlerLogImport, crawlerLogMaxBytes, parseCrawlerLog } from "./CrawlerLog.ts";
import { sizeRefusal } from "./CsvInput.ts";
import { unpackEnvelope } from "./Envelope.ts";
import { ImportRefused } from "./Errors.ts";
import { classifierVersion } from "./Registry.ts";
import { parseSearchConsole, type SearchConsoleImport, type Upload } from "./SearchConsole.ts";
import { makeSha256, sizePrefix } from "./Sha256.ts";

/** The owner action does not reach a verified site, a batch or an intervention of it. */
export class OutcomeNotFound extends Schema.TaggedError<OutcomeNotFound>()(
  "@isagentready/outcomes/OutcomeNotFound",
  {},
) {}

/** The crawler import needs at least one active official source set. */
export class CrawlerSourcesUnavailable extends Schema.TaggedError<CrawlerSourcesUnavailable>()(
  "@isagentready/outcomes/CrawlerSourcesUnavailable",
  {},
) {}

/** An intervention field that `Intervention.changeset/2` refuses. */
export class InvalidIntervention extends Schema.TaggedError<InvalidIntervention>()(
  "@isagentready/outcomes/InvalidIntervention",
  { field: Schema.Literals(["request_id", "kind", "title", "related_scan_id"]) },
) {}

const decodeCidrs = Schema.decodeUnknownOption(Schema.Array(Schema.String));

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** `Ecto.UUID.cast/1` for a text: the 36-character form in any case, in lower case, or `null`. */
const castUuid = (value: string): string | null =>
  uuidPattern.test(value) ? Str.toLowerCase(value) : null;

/**
 * The request id of an import. Elixir raised on an id that is not a UUID
 * (`existing_import/4` casts it); the port refuses it with `invalid_request_id`.
 */
const requestIdOf = (value: string): Effect.Effect<string, ImportRefused> => {
  const id = castUuid(value);
  return id === null
    ? Effect.fail(new ImportRefused({ reason: "invalid_request_id" }))
    : Effect.succeed(id);
};

/** The verified site: the id and the domain of its website, or `OutcomeNotFound`. */
const verifiedWebsite = (
  siteId: string,
): Effect.Effect<
  { readonly id: string; readonly domain: string },
  OutcomeNotFound | QueryError,
  Outcomes | Scanning
> =>
  Effect.gen(function* () {
    const site = yield* (yield* Outcomes).verifiedSite(siteId);
    if (Option.isNone(site)) {
      return yield* new OutcomeNotFound();
    }
    const website = yield* (yield* Scanning).getWebsite(site.value.website_id);
    if (Option.isNone(website)) {
      return yield* new OutcomeNotFound();
    }
    return { id: website.value.id, domain: website.value.domain };
  });

const verifiedDomain = (siteId: string) =>
  Effect.map(verifiedWebsite(siteId), (website) => website.domain);

/** The bytes of one upload, passed through the hash of `combined_hash/1`: its size, then its bytes. */
const hashed = <E, R>(upload: Upload<E, R>, hash: ReturnType<typeof makeSha256>): Upload<E, R> => {
  hash.update(sizePrefix(upload.size));
  return {
    size: upload.size,
    chunks: Stream.tap(upload.chunks, (chunk) => Effect.sync(() => hash.update(chunk))),
  };
};

/** `daily_metric_attrs/2` of a Search Console import. */
const searchConsoleMetrics = (parsed: SearchConsoleImport): ReadonlyArray<MetricInput> =>
  Arr.flatMap(parsed.metrics, (metric) => {
    const date = formatIsoDate(metric.date);
    return [
      {
        date,
        metricKey: "search_clicks",
        evidenceKind: "owner_uploaded",
        valueInteger: metric.clicks,
      },
      {
        date,
        metricKey: "search_impressions",
        evidenceKind: "owner_uploaded",
        valueInteger: metric.impressions,
      },
      {
        date,
        metricKey: "search_ctr",
        evidenceKind: "owner_uploaded",
        valueDecimal: metric.ctr.value,
      },
      {
        date,
        metricKey: "search_average_position",
        evidenceKind: "owner_uploaded",
        valueDecimal: metric.position.value,
      },
    ];
  });

/** `daily_metric_attrs/2` of a crawler log import. */
const crawlerMetrics = (parsed: CrawlerLogImport): ReadonlyArray<MetricInput> =>
  Arr.map(parsed.metrics, (metric) => ({
    date: metric.date,
    metricKey: metric.metricKey,
    provider: metric.provider,
    crawlerIdentity: metric.crawlerIdentity,
    product: metric.product,
    classifierVersion: metric.classifierVersion,
    crawlerSourceSnapshotId: metric.crawlerSourceSnapshotId,
    evidenceKind: metric.evidenceKind,
    statusClass: metric.statusClass,
    valueInteger: metric.value,
  }));

const persisted = (
  stored: Option.Option<{ readonly batch: OutcomeImportBatchRow }>,
): Effect.Effect<OutcomeImportBatchRow, OutcomeNotFound> =>
  Option.match(stored, {
    onNone: () => Effect.fail(new OutcomeNotFound()),
    onSome: ({ batch }) => Effect.succeed(batch),
  });

/**
 * `import_search_console/2`: the envelope of the two exports of the verified
 * property. A repeated request or the same content returns the first batch.
 */
export const importSearchConsole = (input: {
  readonly siteId: string;
  readonly requestId: string;
  readonly property: string;
  readonly envelope: Uint8Array;
}): Effect.Effect<
  OutcomeImportBatchRow,
  OutcomeNotFound | ImportRefused | QueryError,
  Outcomes | Scanning
> =>
  Effect.gen(function* () {
    // The controller unpacked the envelope before the import read the site.
    const parts = unpackEnvelope(input.envelope);
    if (parts === null) {
      return yield* new ImportRefused({ reason: "invalid_search_console_envelope" });
    }
    const domain = yield* verifiedDomain(input.siteId);
    if (input.property !== domain) {
      return yield* new OutcomeNotFound();
    }
    const requestId = yield* requestIdOf(input.requestId);
    const parsed = yield* parseSearchConsole({
      property: input.property,
      ownedHost: domain,
      dates: { size: parts.dates.length, chunks: Stream.make(parts.dates) },
      filters: { size: parts.filters.length, chunks: Stream.make(parts.filters) },
    });
    // `combined_hash/1`: the size and the bytes of `Dates.csv`, then of `Filters.csv`.
    const hash = makeSha256();
    for (const part of [parts.dates, parts.filters]) {
      hash.update(sizePrefix(part.length));
      hash.update(part);
    }
    const stored = yield* (yield* Outcomes).persistImport({
      monitoredSiteId: input.siteId,
      requestId,
      sourceType: "search_console",
      contentSha256: hash.digest(),
      classifierVersion: null,
      sourceDateFrom: parsed.dateFrom,
      sourceDateTo: parsed.dateTo,
      sourceTimezone: parsed.sourceTimezone,
      sourceScope: parsed.scope,
      acceptedRows: parsed.acceptedRows,
      rejectedRows: parsed.rejectedRows,
      unverifiedRows: 0,
      metrics: searchConsoleMetrics(parsed),
    });
    return yield* persisted(stored);
  });

/**
 * `import_crawler_log/3`: one canonical crawler log of the verified site,
 * matched against every active official source snapshot.
 */
export const importCrawlerLog = <E, R>(input: {
  readonly siteId: string;
  readonly requestId: string;
  readonly log: Upload<E, R>;
}): Effect.Effect<
  OutcomeImportBatchRow,
  OutcomeNotFound | CrawlerSourcesUnavailable | ImportRefused | QueryError | E,
  Outcomes | Scanning | R
> =>
  Effect.gen(function* () {
    const domain = yield* verifiedDomain(input.siteId);
    const requestId = yield* requestIdOf(input.requestId);
    const outcomes = yield* Outcomes;
    const snapshots = yield* outcomes.activeCrawlerSnapshots;
    if (snapshots.length === 0) {
      return yield* new CrawlerSourcesUnavailable();
    }
    const refusal = sizeRefusal(input.log.size, crawlerLogMaxBytes);
    if (refusal !== null) {
      return yield* new ImportRefused({ reason: refusal });
    }
    const hash = makeSha256();
    const parsed = yield* parseCrawlerLog({
      ownedHost: domain,
      snapshots: Arr.map(snapshots, (row) => ({
        id: row.id,
        provider: row.provider,
        identity: row.crawler_identity,
        providerCreationTime: row.provider_creation_time,
        fetchedAt: row.fetched_at,
        cidrs: Option.getOrElse(decodeCidrs(row.cidrs), () => []),
      })),
      log: hashed(input.log, hash),
    });
    const stored = yield* outcomes.persistImport({
      monitoredSiteId: input.siteId,
      requestId,
      sourceType: "crawler_log",
      contentSha256: hash.digest(),
      classifierVersion,
      sourceDateFrom: parsed.dateFrom,
      sourceDateTo: parsed.dateTo,
      sourceTimezone: parsed.sourceTimezone,
      sourceScope: parsed.scope,
      acceptedRows: parsed.acceptedRows,
      rejectedRows: 0,
      unverifiedRows: parsed.unverifiedRows,
      metrics: crawlerMetrics(parsed),
    });
    return yield* persisted(stored);
  });

/** `list_imports/1`: the newest 100 imports of the verified site. */
export const listImports = (
  siteId: string,
): Effect.Effect<
  ReadonlyArray<OutcomeImportBatchRow>,
  OutcomeNotFound | QueryError,
  Outcomes | Scanning
> =>
  Effect.flatMap(verifiedDomain(siteId), () =>
    Effect.flatMap(Effect.service(Outcomes), (outcomes) => outcomes.listImports(siteId)),
  );

/** `delete_import/2`: hard deletes one batch of the verified site and its aggregates. */
export const deleteImport = (
  siteId: string,
  batchId: string,
): Effect.Effect<void, OutcomeNotFound | QueryError, Outcomes | Scanning> =>
  Effect.gen(function* () {
    yield* verifiedDomain(siteId);
    const id = castUuid(batchId);
    if (id === null || !(yield* (yield* Outcomes).deleteImport(siteId, id))) {
      return yield* new OutcomeNotFound();
    }
  });

const interventionKinds = [
  "readiness_change",
  "content_change",
  "infrastructure_change",
  "measurement_change",
  "other",
] as const;

type InterventionKind = (typeof interventionKinds)[number];

const isKind = (kind: string): kind is InterventionKind =>
  Arr.some(interventionKinds, (known) => known === kind);

/**
 * `validate_related_scan/2`: no scan, or a scan of the website of the site.
 * Elixir checks it before the changeset, so its `not_found` comes first.
 */
const relatedScanOf = (
  websiteId: string,
  scanId: string | null,
): Effect.Effect<string | null, OutcomeNotFound | QueryError, Scanning> =>
  Effect.gen(function* () {
    if (scanId === null) {
      return null;
    }
    const id = castUuid(scanId);
    const scan = id === null ? Option.none() : yield* (yield* Scanning).getScan(id);
    if (id === null || Option.isNone(scan) || scan.value.website_id !== websiteId) {
      return yield* new OutcomeNotFound();
    }
    return id;
  });

/**
 * `create_intervention/2`: one owner annotation. The title is trimmed and
 * must have 1 to 120 characters (grapheme clusters, as `validate_length/3`
 * counts them). A related scan must be a scan of the website of the site.
 */
export const createIntervention = (
  siteId: string,
  input: {
    readonly requestId: string;
    readonly occurredAt: number;
    readonly kind: string;
    readonly title: string;
    readonly relatedScanId: string | null;
  },
): Effect.Effect<
  OutcomeInterventionRow,
  OutcomeNotFound | InvalidIntervention | QueryError,
  Outcomes | Scanning
> =>
  Effect.gen(function* () {
    const website = yield* verifiedWebsite(siteId);
    const relatedScanId = yield* relatedScanOf(website.id, input.relatedScanId);
    const requestId = castUuid(input.requestId);
    if (requestId === null) {
      return yield* new InvalidIntervention({ field: "request_id" });
    }
    const kind = input.kind;
    if (!isKind(kind)) {
      return yield* new InvalidIntervention({ field: "kind" });
    }
    const title = trim(input.title);
    const length = graphemes(title).length;
    if (length < 1 || length > 120) {
      return yield* new InvalidIntervention({ field: "title" });
    }
    const stored = yield* (yield* Outcomes).createIntervention(siteId, {
      requestId,
      occurredAt: input.occurredAt,
      kind,
      title,
      relatedScanId,
    });
    const result = yield* Effect.mapError(Effect.fromOption(stored), () => new OutcomeNotFound());
    // `unique_constraint([:monitored_site_id, :request_id])`: a repeated request fails.
    if (!result.created) {
      return yield* new InvalidIntervention({ field: "request_id" });
    }
    return result.row;
  });

/** `delete_intervention/2`: hard deletes one intervention of the verified site. */
export const deleteIntervention = (
  siteId: string,
  interventionId: string,
): Effect.Effect<void, OutcomeNotFound | QueryError, Outcomes | Scanning> =>
  Effect.gen(function* () {
    yield* verifiedDomain(siteId);
    const id = castUuid(interventionId);
    if (id === null || !(yield* (yield* Outcomes).deleteIntervention(siteId, id))) {
      return yield* new OutcomeNotFound();
    }
  });
