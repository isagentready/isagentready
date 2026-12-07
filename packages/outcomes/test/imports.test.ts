/** Port of `Isagentready.OutcomesTest`, and the owner actions of the port. */
import { Outcomes } from "@isagentready/db/Outcomes";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { packEnvelope } from "../src/Envelope.ts";
import { ImportRefused } from "../src/Errors.ts";
import {
  createIntervention,
  CrawlerSourcesUnavailable,
  deleteImport,
  deleteIntervention,
  importCrawlerLog,
  importSearchConsole,
  InvalidIntervention,
  listImports,
  OutcomeNotFound,
} from "../src/Imports.ts";

const layer = withDatabase(Layer.merge(Outcomes.layer, Scanning.layer));
const encoder = new TextEncoder();

const envelope = packEnvelope(
  encoder.encode("Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n"),
  encoder.encode("Filter,Value\nSearch type,Web\n"),
);

const requestId = "0b9b6c3e-8f0a-4a52-9d55-6a1d3e7f2c10";

const count = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT count(*) AS n FROM ${sql(table)}`;
    return rows[0]?.["n"];
  });

/** The reason of a refused action, in the words of the Elixir error atoms. */
const reasonOf = (error: unknown): string => {
  if (Schema.is(ImportRefused)(error)) return error.reason;
  if (Schema.is(InvalidIntervention)(error)) return `invalid ${error.field}`;
  if (Schema.is(OutcomeNotFound)(error)) return "not_found";
  return Schema.is(CrawlerSourcesUnavailable)(error) ? "crawler_sources_unavailable" : "other";
};

const tagOf = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, never, R> =>
  Effect.match(effect, { onFailure: reasonOf, onSuccess: () => "ok" });

describe("importSearchConsole", () => {
  it.effect("imports owner-scoped aggregates idempotently without raw dimensions", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("owned-outcomes.example.com")).id);
      const input = { siteId: site, requestId, property: "owned-outcomes.example.com", envelope };
      const first = yield* importSearchConsole(input);
      const second = yield* importSearchConsole(input);
      expect(second.id).toBe(first.id);
      expect(yield* count("outcome_import_batches")).toBe(1);
      expect(yield* count("outcome_daily_metrics")).toBe(4);
      const sql = yield* SqlClient.SqlClient;
      const stored = yield* sql`SELECT * FROM outcome_daily_metrics`;
      const text = Arr.join(
        Arr.map(stored, (row) => Arr.join(Arr.map(Rec.values(row), String), ",")),
        "\n",
      );
      expect(text).not.toContain("owned-outcomes.example.com");
      expect(text).not.toContain("Date,Clicks");
      const replay = yield* importSearchConsole({
        ...input,
        requestId: "a1e2c3d4-0000-4000-8000-000000000001",
      });
      expect(replay.id).toBe(first.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a paused, expired or cross-host import without persistence", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* monitoredSite((yield* website("private-scope.example.com")).id, {
        ownershipExpiresAt: 50_000,
      });
      const input = { siteId: site, requestId, property: "other.example.com", envelope };
      expect(yield* tagOf(importSearchConsole(input))).toBe("not_found");
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site}`;
      expect(
        yield* tagOf(importSearchConsole({ ...input, property: "private-scope.example.com" })),
      ).toBe("not_found");
      yield* sql`UPDATE monitored_sites SET status = 'verified' WHERE id = ${site}`;
      yield* TestClock.setTime(50_000);
      expect(
        yield* tagOf(importSearchConsole({ ...input, property: "private-scope.example.com" })),
      ).toBe("not_found");
      expect(yield* count("outcome_import_batches")).toBe(0);
      expect(
        yield* tagOf(
          importSearchConsole({
            ...input,
            property: "private-scope.example.com",
            envelope: encoder.encode("x"),
          }),
        ),
      ).toBe("invalid_search_console_envelope");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a broken envelope of a verified site", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      expect(
        yield* tagOf(
          importSearchConsole({
            siteId: site,
            requestId,
            property: "a.example",
            envelope: encoder.encode("x"),
          }),
        ),
      ).toBe("invalid_search_console_envelope");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("hard deletes one owned batch with its metrics, and nothing of another site", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const other = yield* monitoredSite((yield* website("b.example")).id);
      const batch = yield* importSearchConsole({
        siteId: site,
        requestId,
        property: "a.example",
        envelope,
      });
      expect(yield* tagOf(deleteImport(other, batch.id))).toBe("not_found");
      expect(yield* tagOf(deleteImport(site, "not-a-uuid"))).toBe("not_found");
      yield* deleteImport(site, batch.id);
      expect(yield* count("outcome_import_batches")).toBe(0);
      expect(yield* count("outcome_daily_metrics")).toBe(0);
      expect(yield* listImports(site)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps one aggregate set when request and content replays race", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const input = { siteId: site, requestId, property: "a.example", envelope };
      const results = yield* Effect.all(
        [
          importSearchConsole(input),
          importSearchConsole(input),
          importSearchConsole({ ...input, requestId: "a1e2c3d4-0000-4000-8000-000000000002" }),
        ],
        { concurrency: 3 },
      );
      expect(new Set(Arr.map(results, (batch) => batch.id)).size).toBe(1);
      expect(yield* count("outcome_import_batches")).toBe(1);
      expect(yield* count("outcome_daily_metrics")).toBe(4);
    }).pipe(Effect.provide(layer)),
  );
});

describe("importCrawlerLog", () => {
  const log = encoder.encode(
    "occurred_at,client_ip,method,host,path,status,user_agent,referer\n" +
      "2026-07-01T10:00:00Z,20.10.20.30,GET,a.example,/,200,OAI-SearchBot/1.0,\n",
  );

  it.effect("needs an active source set, then stores the counters with their snapshot", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const upload = { size: log.length, chunks: Stream.make(log) };
      expect(yield* tagOf(importCrawlerLog({ siteId: site, requestId, log: upload }))).toBe(
        "crawler_sources_unavailable",
      );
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
      const batch = yield* importCrawlerLog({ siteId: site, requestId, log: upload });
      expect([batch.source_type, batch.accepted_rows, batch.unverified_rows]).toEqual([
        "crawler_log",
        1,
        0,
      ]);
      const sql = yield* SqlClient.SqlClient;
      const metrics = yield* sql<{
        readonly metric_key: string;
      }>`SELECT metric_key FROM outcome_daily_metrics`;
      expect(Arr.map(metrics, (row) => row.metric_key)).toEqual(["verified_crawler_requests"]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("interventions", () => {
  it.effect("creates a trimmed, bounded annotation and deletes only an owned one", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const other = yield* monitoredSite((yield* website("b.example")).id);
      const base = {
        requestId,
        occurredAt: 1_000,
        kind: "content_change",
        title: "  Added llms.txt  ",
        relatedScanId: null,
      };
      const created = yield* createIntervention(site, base);
      expect(created.title).toBe("Added llms.txt");
      expect(yield* tagOf(createIntervention(site, { ...base, kind: "other_kind" }))).toBe(
        "invalid kind",
      );
      expect(yield* tagOf(createIntervention(site, { ...base, title: "   " }))).toBe(
        "invalid title",
      );
      expect(yield* tagOf(createIntervention(site, { ...base, title: Str.repeat("é", 121) }))).toBe(
        "invalid title",
      );
      expect(yield* tagOf(createIntervention(site, { ...base, requestId: "x" }))).toBe(
        "invalid request_id",
      );
      expect(
        yield* tagOf(
          createIntervention(site, {
            ...base,
            requestId: "a1e2c3d4-0000-4000-8000-000000000003",
            relatedScanId: "a1e2c3d4-0000-4000-8000-000000000004",
          }),
        ),
      ).toBe("not_found");
      expect(yield* tagOf(deleteIntervention(other, created.id))).toBe("not_found");
      yield* deleteIntervention(site, created.id);
      expect(yield* count("outcome_interventions")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );
});
