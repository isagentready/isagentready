/**
 * Compares `parseCrawlerLog` with `CrawlerLogImporter.parse_path/2` on
 * generated crawler logs and source snapshots. `test/reference/crawler-log.exs`
 * writes the reference. Each log goes in as chunks of a size that changes per
 * case.
 *
 * Elixir sorts the metrics by date, key and provider only, and keeps the map
 * order for a tie, so the test compares the metrics in a full order.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { parseCrawlerLog } from "../src/CrawlerLog.ts";

const Metric = Schema.Struct({
  date: Schema.String,
  metric_key: Schema.String,
  provider: Schema.NullOr(Schema.String),
  product: Schema.NullOr(Schema.String),
  evidence_kind: Schema.String,
  status_class: Schema.NullOr(Schema.Finite),
  classifier_version: Schema.NullOr(Schema.String),
  crawler_source_snapshot_id: Schema.NullOr(Schema.String),
  value: Schema.Finite,
});

const Snapshot = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  identity: Schema.String,
  provider_creation_time: Schema.Finite,
  fetched_at: Schema.Finite,
  cidrs: Schema.Array(Schema.String),
});

const Reference = Schema.Struct({
  snapshot_sets: Schema.Array(Schema.Array(Snapshot)),
  cases: Schema.Array(
    Schema.Struct({
      log: Schema.String,
      snapshots: Schema.Finite,
      output: Schema.Union([
        Schema.Struct({
          ok: Schema.Struct({
            metrics: Schema.Array(Metric),
            accepted_rows: Schema.Finite,
            unverified_rows: Schema.Finite,
            date_from: Schema.String,
            date_to: Schema.String,
            scope: Schema.Record(Schema.String, Schema.String),
          }),
        }),
        Schema.Struct({ error: Schema.String }),
      ]),
    }),
  ),
});

const texts = import.meta.glob<string>("./fixtures/crawler-log-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Reference))(
    texts["./fixtures/crawler-log-reference.json"],
  ),
);

const splitCases = await Effect.runPromise(
  Schema.decodeEffect(Schema.Record(Schema.String, Schema.Array(Metric)))(
    (await import("./fixtures/crawler-dimensions.json")).default,
  ),
);

type MetricRow = typeof Metric.Type;

const metricText = (metric: MetricRow): string =>
  Arr.join(
    Arr.map(
      [
        metric.date,
        metric.metric_key,
        metric.provider,
        metric.product,
        metric.evidence_kind,
        metric.status_class,
        metric.classifier_version,
        metric.crawler_source_snapshot_id,
      ],
      (part) => `${part}`,
    ),
    "|",
  );

const sorted = (metrics: ReadonlyArray<MetricRow>) =>
  Arr.sort(metrics, Order.mapInput(Order.String, metricText));

const upload = (bytes: Uint8Array, size: number) => ({
  size: bytes.length,
  chunks: Stream.fromIterable(
    Arr.makeBy(Math.ceil(bytes.length / size), (index) =>
      bytes.subarray(index * size, (index + 1) * size),
    ),
  ),
});

describe("parseCrawlerLog against CrawlerLogImporter.parse_path/2", () => {
  it.effect("matches Elixir with separate crawler dimensions for every generated log", () =>
    Effect.gen(function* () {
      for (const [index, entry] of reference.cases.entries()) {
        const snapshots = Arr.map(reference.snapshot_sets[entry.snapshots] ?? [], (snapshot) => ({
          id: snapshot.id,
          provider: snapshot.provider,
          identity: snapshot.identity,
          providerCreationTime: snapshot.provider_creation_time,
          fetchedAt: snapshot.fetched_at,
          cidrs: snapshot.cidrs,
        }));
        const bytes = Result.getOrThrow(Base64.decode(entry.log));
        const actual = yield* Effect.match(
          parseCrawlerLog({
            ownedHost: "example.com",
            snapshots,
            log: upload(bytes, 1 + ((index * 7919) % 131)),
          }),
          {
            onFailure: (error) => ({ error: error.reason }),
            onSuccess: (result) => ({
              ok: {
                metrics: sorted(
                  Arr.map(result.metrics, (metric) => ({
                    date: metric.date,
                    metric_key: metric.metricKey,
                    provider: metric.provider,
                    product: metric.product,
                    evidence_kind: metric.evidenceKind,
                    status_class: metric.statusClass,
                    classifier_version: metric.classifierVersion,
                    crawler_source_snapshot_id: metric.crawlerSourceSnapshotId,
                    value: metric.value,
                  })),
                ),
                accepted_rows: result.acceptedRows,
                unverified_rows: result.unverifiedRows,
                date_from: result.dateFrom,
                date_to: result.dateTo,
                scope: result.scope,
              },
            }),
          },
        );
        const expected =
          "ok" in entry.output
            ? {
                ok: {
                  ...entry.output.ok,
                  metrics: sorted(splitCases[String(index)] ?? entry.output.ok.metrics),
                },
              }
            : entry.output;
        expect(actual, `case ${index}`).toStrictEqual(expected);
      }
    }),
  );
});
