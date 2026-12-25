/**
 * Regression reproductions. Each test states the Elixir behaviour and fails on
 * the current port.
 */
import { Outcomes } from "@isagentready/db/Outcomes";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import * as Option from "effect/Option";
import * as Arr from "effect/Array";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { packEnvelope } from "../src/Envelope.ts";
import { ImportRefused } from "../src/Errors.ts";
import {
  createIntervention,
  deleteImport,
  deleteIntervention,
  importCrawlerLog,
  importSearchConsole,
  InvalidIntervention,
} from "../src/Imports.ts";

const layer = withDatabase(Layer.merge(Outcomes.layer, Scanning.layer));
const encoder = new TextEncoder();
const requestId = "0b9b6c3e-8f0a-4a52-9d55-6a1d3e7f2c10";

const count = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT count(*) AS n FROM ${sql(table)}`;
    return rows[0]?.["n"];
  });

const withSources = Effect.gen(function* () {
  const outcomes = yield* Outcomes;
  yield* TestClock.setTime(Date.UTC(2026, 6, 2));
  yield* outcomes.insertCrawlerSourceSet([
    {
      registryVersion: "2026-08-13",
      provider: "openai",
      crawlerIdentity: "oai_searchbot",
      sourceUrl: "https://openai.com/searchbot.json",
      providerCreationTime: Date.UTC(2026, 5, 30),
      fetchedAt: Date.UTC(2026, 6, 2),
      etag: null,
      contentSha256: new Uint8Array(32),
      cidrs: ["20.10.20.0/24"],
    },
  ]);
});

const log = encoder.encode(
  "occurred_at,client_ip,method,host,path,status,user_agent,referer\n" +
    "2026-07-01T10:00:00Z,20.10.20.30,GET,a.example,/,200,OAI-SearchBot/1.0,\n",
);

describe("regression: crawler log content hash", () => {
  // Elixir: combined_hash/1 reads the size with File.stat!/1, so the hash
  // depends on the bytes only. The same bytes give the same hash, and
  // persist_import/6 returns the first batch.
  // The hash takes the declared size, so a body of another size is refused:
  // the same bytes can never give two hashes.
  it.effect("refuses a body whose size differs from the declared size", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      yield* withSources;
      const first = yield* importCrawlerLog({
        siteId: site,
        requestId,
        log: { size: log.length, chunks: Stream.make(log) },
      });
      const smaller = yield* Effect.flip(
        importCrawlerLog({
          siteId: site,
          requestId: "a1e2c3d4-0000-4000-8000-000000000009",
          log: { size: 1, chunks: Stream.make(log) },
        }),
      );
      expect(smaller).toMatchObject({ reason: "invalid_file" });
      const larger = yield* Effect.flip(
        importCrawlerLog({
          siteId: site,
          requestId: "a1e2c3d4-0000-4000-8000-000000000010",
          log: { size: log.length + 1, chunks: Stream.make(log) },
        }),
      );
      expect(larger).toMatchObject({ reason: "invalid_file" });
      expect(first.source_type).toBe("crawler_log");
      expect(yield* count("outcome_import_batches")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  // A declared size that is not an integer gives a typed refusal, not a defect.
  it.effect("a declared size of 1.5 does not throw", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      yield* withSources;
      const error = yield* Effect.flip(
        importCrawlerLog({
          siteId: site,
          requestId,
          log: { size: 1.5, chunks: Stream.make(log) },
        }),
      );
      expect(error).toBeInstanceOf(ImportRefused);
      expect(error).toMatchObject({ reason: "invalid_file" });
    }).pipe(Effect.provide(layer)),
  );
});

describe("regression: Search Console values that D1 cannot store", () => {
  // Elixir accepts "1e400" as an exact Decimal position. The documented port
  // decision is `invalid_value` for a value D1 cannot store. The port parses
  // it as finite, its double is Infinity, JSON makes it null, and the CHECK of
  // outcome_daily_metrics fails: a QueryError, not an ImportRefused.
  it.effect("a position of 1e400 is refused with invalid_value", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const envelope = packEnvelope(
        encoder.encode("Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,1e400\n"),
        encoder.encode("Filter,Value\nSearch type,Web\n"),
      );
      const result = yield* Effect.match(
        importSearchConsole({ siteId: site, requestId, property: "a.example", envelope }),
        {
          onFailure: (error) => ("reason" in error ? String(error.reason) : error._tag),
          onSuccess: () => "ok",
        },
      );
      expect(result).toBe("invalid_value");
    }).pipe(Effect.provide(layer)),
  );
});

describe("regression: UUID casts", () => {
  // Elixir: Ecto.UUID.cast/1 accepts upper case and returns lower case, so
  // delete_import/2 finds the batch for an upper-case id.
  it.effect("deleteImport accepts the id in upper case", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const envelope = packEnvelope(
        encoder.encode("Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n"),
        encoder.encode("Filter,Value\nSearch type,Web\n"),
      );
      const batch = yield* importSearchConsole({
        siteId: site,
        requestId,
        property: "a.example",
        envelope,
      });
      yield* deleteImport(site, Str.toUpperCase(batch.id));
      expect(yield* count("outcome_import_batches")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deleteIntervention accepts the id in upper case", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const created = yield* createIntervention(site, {
        requestId,
        occurredAt: 1,
        kind: "other",
        title: "x",
        relatedScanId: null,
      });
      yield* deleteIntervention(site, Str.toUpperCase(created.id));
      expect(yield* count("outcome_interventions")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  // Elixir: the request id of a batch is a :binary_id. "not-a-uuid" fails the
  // cast (existing_import/4 raises Ecto.Query.CastError), so nothing is stored.
  it.effect("an import with a request id that is not a UUID stores nothing", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const envelope = packEnvelope(
        encoder.encode("Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n"),
        encoder.encode("Filter,Value\nSearch type,Web\n"),
      );
      const error = yield* Effect.flip(
        importSearchConsole({
          siteId: site,
          requestId: "not-a-uuid",
          property: "a.example",
          envelope,
        }),
      );
      expect(error).toBeInstanceOf(ImportRefused);
      expect(error).toMatchObject({ reason: "invalid_request_id" });
      expect(yield* count("outcome_import_batches")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );
});

describe("regression: intervention replay", () => {
  // Elixir: Intervention.changeset/2 has unique_constraint([:monitored_site_id,
  // :request_id]). A second insert with the same request id returns
  // {:error, changeset}; the controller answers 422 invalid_intervention.
  // The port returns the first row as a success, also when the kind and the
  // title differ, so the caller cannot see that its write was dropped.
  it.effect("a second intervention with the same request id and another title fails", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const base = { requestId, occurredAt: 1, kind: "other", relatedScanId: null } as const;
      yield* createIntervention(site, { ...base, title: "first" });
      const second = yield* Effect.flip(createIntervention(site, { ...base, title: "second" }));
      expect(second).toBeInstanceOf(InvalidIntervention);
      expect(second).toMatchObject({ field: "request_id" });
    }).pipe(Effect.provide(layer)),
  );

  // Elixir: validate_related_scan/2 runs before the changeset, so an unknown
  // related scan gives :not_found even when the title is invalid.
  it.effect("an unknown related scan wins over an invalid title", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const error = yield* Effect.flip(
        createIntervention(site, {
          requestId,
          occurredAt: 1,
          kind: "other",
          title: "   ",
          relatedScanId: "a1e2c3d4-0000-4000-8000-000000000004",
        }),
      );
      expect(error._tag).toBe("@isagentready/outcomes/OutcomeNotFound");
    }).pipe(Effect.provide(layer)),
  );
});

describe("regression: fetched_at of a source set", () => {
  // Elixir: RefreshCrawlerSourcesJob.perform/1 takes fetched_at = utc_now()
  // before the fetches and stores it as fetched_at and active_at. A request
  // after that moment is outside the bracket of the snapshot. The port stores
  // the time of the insert, after all fetches (up to 5 fetches of 5 s each).
  it.effect("stores the time before the fetches as fetched_at", () =>
    Effect.gen(function* () {
      const { CrawlerSourceFetcher, refreshCrawlerSources } = yield* Effect.promise(
        () => import("../src/Sources.ts"),
      );
      const { crawlerIdentities } = yield* Effect.promise(() => import("../src/Registry.ts"));
      const start = Date.UTC(2026, 6, 2);
      yield* TestClock.setTime(start);
      const fetcher = Layer.succeed(
        CrawlerSourceFetcher,
        CrawlerSourceFetcher.of({
          fetch: (url) =>
            Effect.as(TestClock.adjust("5 seconds"), {
              body: encoder.encode(
                `{"creationTime":"2026-07-01T00:00:00Z","prefixes":[{"ipv4Prefix":"${
                  20 +
                  Option.getOrElse(
                    Arr.findFirstIndex(crawlerIdentities, (entry) => entry.url === url),
                    () => 0,
                  )
                }.0.0.0/24"}]}`,
              ),
              etag: null,
            }),
        }),
      );
      yield* Effect.provide(refreshCrawlerSources, fetcher);
      const rows = yield* (yield* Outcomes).activeCrawlerSnapshots;
      expect(rows).toHaveLength(crawlerIdentities.length);
      expect(Arr.map(rows, (row) => row.fetched_at)).toEqual(Arr.map(rows, () => start));
    }).pipe(Effect.provide(layer)),
  );
});

describe("regression: Search Console check order", () => {
  // Elixir: OutcomeImportController.search_console/2 unpacks the envelope
  // (SearchConsoleEnvelope.unpack/2) before import_search_console/2 compares
  // the property, so a broken envelope of a verified site gives
  // invalid_search_console_envelope also for another property.
  it.effect("a broken envelope wins over a wrong property", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const error = yield* Effect.flip(
        importSearchConsole({
          siteId: site,
          requestId,
          property: "b.example",
          envelope: encoder.encode("x"),
        }),
      );
      expect("reason" in error ? error.reason : error._tag).toBe("invalid_search_console_envelope");
    }).pipe(Effect.provide(layer)),
  );
});
