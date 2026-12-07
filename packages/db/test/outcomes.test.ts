import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { type ImportInput, MAX_IMPORT_METRICS, Outcomes, RETENTION_MS } from "../src/Outcomes.ts";
import { Scanning } from "../src/Scanning.ts";
import { monitoredSite, rankedWebsite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";
import { heavyTestTimeout } from "@isagentready/test-support/scaling";

const layer = withDatabase(Layer.merge(Outcomes.layer, Scanning.layer));

const searchConsole = (siteId: string, requestId: string, hashByte: number): ImportInput => ({
  monitoredSiteId: siteId,
  requestId,
  sourceType: "search_console",
  contentSha256: new Uint8Array(32).fill(hashByte),
  classifierVersion: null,
  sourceDateFrom: "2026-11-01",
  sourceDateTo: "2026-11-02",
  sourceTimezone: "America/Los_Angeles",
  sourceScope: { host: "a.example" },
  acceptedRows: 2,
  rejectedRows: 0,
  unverifiedRows: 0,
  metrics: Arr.flatMap(["2026-11-01", "2026-11-02"], (date) => [
    { date, metricKey: "search_clicks", evidenceKind: "owner_uploaded", valueInteger: 10 },
    { date, metricKey: "search_ctr", evidenceKind: "owner_uploaded", valueDecimal: 0.125 },
  ]),
});

const count = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT count(*) AS n FROM ${sql(table)}`;
    return rows[0]?.["n"];
  });

describe("Outcomes imports", () => {
  // One import is one D1 batch. A larger import fails before it writes a row.
  // The test writes 50 000 rows, so it uses `heavyTestTimeout`: under machine
  // load, the write can take longer than the default timeout.
  it.effect(
    "writes an import of the largest size and refuses a larger one",
    () =>
      Effect.gen(function* () {
        const outcomes = yield* Outcomes;
        const web = yield* website("a.example");
        const site = yield* monitoredSite(web.id);
        const large = (requestId: string, size: number, hashByte: number): ImportInput => ({
          ...searchConsole(site, requestId, hashByte),
          metrics: Arr.makeBy(size, (i) => ({
            date: "2026-11-01",
            metricKey: `key_${i}`,
            evidenceKind: "owner_uploaded",
            valueInteger: i,
          })),
        });
        const refused = yield* Effect.flip(
          outcomes.persistImport(large("req-big", MAX_IMPORT_METRICS + 1, 1)),
        );
        expect(refused).toMatchObject({ limit: "import_metrics", actual: MAX_IMPORT_METRICS + 1 });
        expect(yield* count("outcome_import_batches")).toBe(0);
        const accepted = Option.getOrThrow(
          yield* outcomes.persistImport(large("req-max", MAX_IMPORT_METRICS, 2)),
        );
        expect(accepted.created).toBe(true);
        expect(yield* count("outcome_daily_metrics")).toBe(MAX_IMPORT_METRICS);
      }).pipe(Effect.provide(layer)),
    heavyTestTimeout,
  );

  it.effect("imports aggregates idempotently by request and by content", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const first = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-1", 1)),
      );
      expect(first.created).toBe(true);
      expect(first.batch.retention_expires_at).toBe(RETENTION_MS);
      const sameRequest = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-1", 2)),
      );
      const sameContent = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-2", 1)),
      );
      expect([sameRequest.created, sameContent.created]).toEqual([false, false]);
      expect(sameContent.batch.id).toBe(first.batch.id);
      expect(yield* count("outcome_daily_metrics")).toBe(4);
      const metrics = yield* outcomes.metrics(site, [first.batch.id], "2026-11-02", "2026-11-02");
      // Another site cannot read the metrics of the batch by its id.
      const otherSite = yield* monitoredSite((yield* website("other.example")).id);
      expect(
        yield* outcomes.metrics(otherSite, [first.batch.id], "2026-11-01", "2026-11-02"),
      ).toEqual([]);
      expect(
        Arr.map(metrics, (metric) => [
          metric.metric_key,
          metric.value_integer,
          metric.value_decimal,
        ]),
      ).toEqual([
        ["search_clicks", 10, null],
        ["search_ctr", null, 0.125],
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stores every dimension of a crawler metric", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      yield* outcomes.insertCrawlerSourceSet([
        {
          registryVersion: "1",
          provider: "openai",
          crawlerIdentity: "GPTBot",
          sourceUrl: "https://openai.com/gptbot.json",
          providerCreationTime: 0,
          fetchedAt: 1_000,
          etag: "e1",
          contentSha256: new Uint8Array(32),
          cidrs: ["192.0.2.0/24"],
        },
      ]);
      const snapshot = Option.getOrThrow(Arr.head(yield* outcomes.activeCrawlerSnapshots));
      const { batch } = Option.getOrThrow(
        yield* outcomes.persistImport({
          ...searchConsole(site, "crawler", 4),
          sourceType: "crawler_log",
          classifierVersion: "2026-08-13",
          metrics: [
            {
              date: "2026-11-01",
              metricKey: "crawler_requests",
              provider: "openai",
              product: "search",
              classifierVersion: "2026-08-13",
              crawlerSourceSnapshotId: snapshot.id,
              evidenceKind: "verified_crawler",
              statusClass: 2,
              valueInteger: 12,
            },
          ],
        }),
      );
      const metric = Option.getOrThrow(
        Arr.head(yield* outcomes.metrics(site, [batch.id], "2026-11-01", "2026-11-01")),
      );
      expect([
        metric.provider,
        metric.product,
        metric.classifier_version,
        metric.crawler_source_snapshot_id,
        metric.status_class,
        metric.value_integer,
      ]).toEqual(["openai", "search", "2026-08-13", snapshot.id, 2, 12]);
    }).pipe(Effect.provide(layer)),
  );

  // Two replays race: the unique indexes keep one aggregate set.
  it.effect("keeps one aggregate set when two replays race", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const results = yield* Effect.all(
        [
          outcomes.persistImport(searchConsole(site, "req-1", 1)),
          outcomes.persistImport(searchConsole(site, "req-1", 1)),
        ],
        { concurrency: 2 },
      );
      expect(
        Arr.filter(results, (result) => Option.isSome(result) && result.value.created),
      ).toHaveLength(1);
      expect(yield* count("outcome_import_batches")).toBe(1);
      expect(yield* count("outcome_daily_metrics")).toBe(4);
    }).pipe(Effect.provide(layer)),
  );

  // 6 000 metric rows pass 2 MB of JSON, so the import uses several chunks.
  it.effect("stores a large import in chunks under the value limit", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const metrics = Arr.makeBy(9_000, (index) => ({
        date: "2026-11-01",
        metricKey: `crawler_requests_${index}`,
        provider: Str.repeat(200)("p"),
        evidenceKind: "verified_crawler",
        statusClass: 2,
        valueInteger: index,
      }));
      const result = Option.getOrThrow(
        yield* outcomes.persistImport({ ...searchConsole(site, "big", 3), metrics }),
      );
      expect(result.created).toBe(true);
      expect(yield* count("outcome_daily_metrics")).toBe(9_000);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deletes only an owned batch with its metrics", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const other = yield* monitoredSite((yield* website("b.example")).id);
      const { batch } = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-1", 1)),
      );
      expect(yield* outcomes.deleteImport(other, batch.id)).toBe(false);
      expect(yield* outcomes.deleteImport(site, batch.id)).toBe(true);
      expect(yield* count("outcome_daily_metrics")).toBe(0);
      expect(yield* outcomes.listImports(site)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("authorizes only a verified site whose ownership has not expired", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const verified = yield* monitoredSite((yield* website("a.example")).id);
      const paused = yield* monitoredSite((yield* website("b.example")).id, { status: "paused" });
      const expired = yield* monitoredSite((yield* website("c.example")).id, {
        ownershipExpiresAt: 1,
      });
      yield* TestClock.setTime(1);
      expect(Option.isSome(yield* outcomes.verifiedSite(verified))).toBe(true);
      expect(Option.isNone(yield* outcomes.verifiedSite(paused))).toBe(true);
      expect(Option.isNone(yield* outcomes.verifiedSite(expired))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("applies retention to expired imports and unused old snapshots", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      Option.getOrThrow(yield* outcomes.persistImport(searchConsole(site, "req-1", 1)));
      yield* outcomes.insertCrawlerSourceSet([
        {
          registryVersion: "1",
          provider: "openai",
          crawlerIdentity: "GPTBot",
          sourceUrl: "https://openai.com/gptbot.json",
          providerCreationTime: 0,
          fetchedAt: 0,
          etag: null,
          contentSha256: new Uint8Array(32),
          cidrs: ["192.0.2.0/24"],
        },
      ]);
      expect(yield* outcomes.applyRetention).toEqual({ imports: 0, snapshots: 0 });
      yield* TestClock.setTime(RETENTION_MS + 1);
      expect(yield* outcomes.applyRetention).toEqual({ imports: 1, snapshots: 1 });
    }).pipe(Effect.provide(layer)),
  );
});

describe("Outcomes interventions and timeline", () => {
  it.effect("accepts a related scan only of the site website, once per request", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const own = yield* rankedWebsite("a.example", 50, 1_000);
      const foreign = yield* rankedWebsite("b.example", 50, 1_000);
      const site = yield* monitoredSite(own.website.id);
      const input = {
        requestId: "r1",
        occurredAt: 5_000,
        kind: "content_change" as const,
        title: "New docs",
        relatedScanId: own.scan.id,
      };
      const first = Option.getOrThrow(yield* outcomes.createIntervention(site, input));
      const created = first.row;
      expect(first.created).toBe(true);
      const repeat = Option.getOrThrow(
        yield* outcomes.createIntervention(site, { ...input, title: "Other" }),
      );
      expect([repeat.row.id, repeat.created]).toEqual([created.id, false]);
      const rejected = yield* outcomes.createIntervention(site, {
        ...input,
        requestId: "r2",
        relatedScanId: foreign.scan.id,
      });
      expect(Option.isNone(rejected)).toBe(true);
      expect(Arr.map(yield* outcomes.interventions(site, 0, 10_000), (row) => row.title)).toEqual([
        "New docs",
      ]);
      expect(yield* outcomes.deleteIntervention(site, created.id)).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("selects the newest covering batch per source type", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const older = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-1", 1)),
      );
      yield* TestClock.setTime(10);
      const newer = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-2", 2)),
      );
      const covering = yield* outcomes.coveringBatches(site, "2026-11-01", "2026-11-02");
      expect(Arr.map(covering, (batch) => batch.id)).toEqual([newer.batch.id]);
      expect(yield* outcomes.overlappingBatchCounts(site, "2026-11-02", "2026-11-30")).toEqual([
        { source_type: "search_console", n: 2 },
      ]);
      expect((yield* outcomes.batchesByIds(site, [older.batch.id])).length).toBe(1);
      expect((yield* outcomes.availableBatches(site, "2026-10-01", "2026-10-31")).length).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads the completed scans and their checkpoint states of the range", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const { website: site, scan } = yield* rankedWebsite("a.example", 50, 1_000);
      const scans = yield* outcomes.completedScans(site.id, 0, 2_000);
      expect(Arr.map(scans, (row) => row.id)).toEqual([scan.id]);
      const states = yield* outcomes.scanCheckpoints([scan.id]);
      expect(states).toHaveLength(5);
      expect(yield* outcomes.completedScans(site.id, 1_001, 2_000)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Outcomes writes of an owner", () => {
  // Port of the authorization of `Outcomes`: each write checks the verified,
  // unexpired site in its own statement, not in an earlier read.
  it.effect("stores no import for a paused or an expired site", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const paused = yield* monitoredSite((yield* website("a.example")).id, { status: "paused" });
      const expired = yield* monitoredSite((yield* website("b.example")).id, {
        ownershipExpiresAt: 5_000,
      });
      yield* TestClock.setTime(5_000);
      expect(Option.isNone(yield* outcomes.persistImport(searchConsole(paused, "req-1", 1)))).toBe(
        true,
      );
      expect(Option.isNone(yield* outcomes.persistImport(searchConsole(expired, "req-2", 2)))).toBe(
        true,
      );
      expect(yield* count("outcome_import_batches")).toBe(0);
      expect(yield* count("outcome_daily_metrics")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("returns no earlier import once the ownership has ended", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      Option.getOrThrow(yield* outcomes.persistImport(searchConsole(site, "req-1", 1)));
      yield* sql`UPDATE monitored_sites SET status = 'ownership_lost' WHERE id = ${site}`;
      expect(Option.isNone(yield* outcomes.persistImport(searchConsole(site, "req-1", 1)))).toBe(
        true,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deletes and creates nothing for a site that is no longer verified", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const { batch } = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-1", 1)),
      );
      const intervention = Option.getOrThrow(
        yield* outcomes.createIntervention(site, {
          requestId: "i-1",
          occurredAt: 1_000,
          kind: "content_change",
          title: "Added llms.txt",
          relatedScanId: null,
        }),
      );
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site}`;
      expect(yield* outcomes.deleteImport(site, batch.id)).toBe(false);
      expect(yield* outcomes.deleteIntervention(site, intervention.row.id)).toBe(false);
      expect(
        Option.isNone(
          yield* outcomes.createIntervention(site, {
            requestId: "i-2",
            occurredAt: 2_000,
            kind: "content_change",
            title: "Another",
            relatedScanId: null,
          }),
        ),
      ).toBe(true);
      expect(yield* count("outcome_import_batches")).toBe(1);
      expect(yield* count("outcome_interventions")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );
});

/** Port of `Isagentready.Outcomes.SchemaTest`. */
describe("Outcomes schema rules", () => {
  const rejects = <R>(statement: Effect.Effect<unknown, unknown, R>, pattern: RegExp) =>
    Effect.match(statement, {
      onFailure: (error) =>
        expect(error instanceof Error ? error.message : String(error)).toMatch(pattern),
      onSuccess: () => expect.unreachable("the statement must fail"),
    });

  it.effect("keeps completed imports and daily aggregates append only, but hard deletable", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const { batch } = Option.getOrThrow(
        yield* outcomes.persistImport(searchConsole(site, "req-1", 1)),
      );
      yield* rejects(
        sql`UPDATE outcome_import_batches SET accepted_rows = 9 WHERE id = ${batch.id}`,
        /completed outcome imports are immutable/u,
      );
      yield* rejects(
        sql`UPDATE outcome_daily_metrics SET value_integer = 9`,
        /outcome daily metrics are immutable/u,
      );
      yield* sql`DELETE FROM outcome_import_batches WHERE id = ${batch.id}`;
      expect(yield* count("outcome_daily_metrics")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deletes the private imports and interventions of a deleted site", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      Option.getOrThrow(yield* outcomes.persistImport(searchConsole(site, "req-1", 1)));
      Option.getOrThrow(
        yield* outcomes.createIntervention(site, {
          requestId: "i-1",
          occurredAt: 1_000,
          kind: "other",
          title: "Note",
          relatedScanId: null,
        }),
      );
      yield* sql`DELETE FROM monitored_sites WHERE id = ${site}`;
      expect(yield* count("outcome_import_batches")).toBe(0);
      expect(yield* count("outcome_daily_metrics")).toBe(0);
      expect(yield* count("outcome_interventions")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses updates of crawler source observations and owner interventions", () =>
    Effect.gen(function* () {
      const outcomes = yield* Outcomes;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      yield* outcomes.insertCrawlerSourceSet([
        {
          registryVersion: "2026-08-13",
          provider: "openai",
          crawlerIdentity: "gptbot",
          sourceUrl: "https://openai.com/gptbot.json",
          providerCreationTime: 0,
          fetchedAt: 1_000,
          etag: null,
          contentSha256: new Uint8Array(32),
          cidrs: ["20.0.0.0/24"],
        },
      ]);
      Option.getOrThrow(
        yield* outcomes.createIntervention(site, {
          requestId: "i-1",
          occurredAt: 1_000,
          kind: "other",
          title: "Note",
          relatedScanId: null,
        }),
      );
      yield* rejects(sql`UPDATE crawler_source_snapshots SET etag = 'x'`, /immutable/u);
      yield* rejects(
        sql`UPDATE outcome_interventions SET title = 'x'`,
        /outcome interventions are immutable/u,
      );
    }).pipe(Effect.provide(layer)),
  );
});
