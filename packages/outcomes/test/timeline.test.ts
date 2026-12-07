import { expect, it } from "@effect/vitest";
import { Discoverability } from "@isagentready/db/Discoverability";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import { Outcomes, type ImportInput } from "@isagentready/db/Outcomes";
import { Scanning } from "@isagentready/db/Scanning";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { SpanNameGenerator } from "effect/sql/Statement";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { forSite, sourceCalendarDate } from "../src/Timeline.ts";

const services = Layer.merge(
  withDatabase(
    Layer.mergeAll(
      Scanning.layer,
      Outcomes.layer,
      Monitoring.layer,
      MonitoringAccess.layer,
      Discoverability.layer,
    ),
  ),
  ScanDocumentStore.memory,
);
const day = "2026-07-01";
const makeActor = (domain: string) =>
  Effect.gen(function* () {
    const web = yield* website(domain);
    const siteId = yield* monitoredSite(web.id);
    const tokenDigest = Option.getOrThrow(
      yield* (yield* Monitoring).getSite(siteId),
    ).management_token_digest;
    return { kind: "management_token", siteId, tokenDigest } as const;
  });
const batch = (siteId: string, hash: number, scope: Partial<ImportInput> = {}) =>
  Effect.gen(function* () {
    const inserted = yield* (yield* Outcomes).persistImport({
      monitoredSiteId: siteId,
      requestId: `request-${hash}`,
      sourceType: "search_console",
      contentSha256: new Uint8Array(32).fill(hash),
      classifierVersion: null,
      sourceDateFrom: day,
      sourceDateTo: day,
      sourceTimezone: "America/Los_Angeles",
      sourceScope: {},
      acceptedRows: 1,
      rejectedRows: 0,
      unverifiedRows: 0,
      metrics: [
        {
          date: day,
          metricKey: "search_clicks",
          evidenceKind: "owner_uploaded",
          valueInteger: hash,
        },
      ],
      ...scope,
    });
    return Option.getOrThrow(inserted).batch;
  });

it.effect("uses the current token and refuses foreign batches and revoked access", () =>
  Effect.gen(function* () {
    const actor = yield* makeActor("first.example");
    const other = yield* makeActor("second.example");
    const own = yield* batch(actor.siteId, 1);
    const foreign = yield* batch(other.siteId, 2);
    const opts = { dateFrom: day, dateTo: day, batchIds: [own.id, own.id] };
    const result = yield* forSite(actor, opts);
    expect(result.selected_batches).toMatchObject([
      { id: own.id, provenance: "owner_uploaded_search_console_csv" },
    ]);
    expect(result.overlapping_batches).toEqual({ search_console: false });
    expect(result.discoverability_observations_meta.truncated).toBe(false);
    expect(yield* Effect.flip(forSite(actor, { ...opts, batchIds: ["invalid"] }))).toMatchObject({
      _tag: "@isagentready/outcomes/OutcomeNotFound",
    });
    expect(
      yield* Effect.flip(forSite(actor, { ...opts, batchIds: [Str.repeat(37)("x")] })),
    ).toMatchObject({
      reason: "invalid_query",
    });
    expect(result.daily_metrics).toMatchObject([{ metric_key: "search_clicks", value: 1 }]);
    expect((yield* Effect.flip(forSite(actor, { ...opts, batchIds: [foreign.id] })))._tag).toBe(
      "@isagentready/outcomes/OutcomeNotFound",
    );
    yield* (yield* SqlClient.SqlClient)`UPDATE monitored_sites SET management_token_digest = zeroblob(32) WHERE id = ${actor.siteId}`;
    expect((yield* Effect.flip(forSite(actor, opts)))._tag).toBe(
      "@isagentready/outcomes/OutcomeNotFound",
    );
  }).pipe(Effect.provide(services)),
);

it.effect("selects the newest overlapping import only on request and bounds the dates", () =>
  Effect.gen(function* () {
    const actor = yield* makeActor("calendar.example");
    yield* TestClock.setTime(Date.parse(day));
    const older = yield* batch(actor.siteId, 1, { sourceDateFrom: "2026-06-01" });
    yield* TestClock.adjust(1);
    const newer = yield* batch(actor.siteId, 2);
    const ids = Arr.replicate(older.id, 100);
    expect(
      (yield* forSite(actor, { dateFrom: day, dateTo: day, batchIds: ids })).selected_batches,
    ).toMatchObject([{ id: older.id }]);
    expect(yield* Effect.flip(forSite(actor, { batchIds: [...ids, older.id] }))).toMatchObject({
      _tag: "@isagentready/outcomes/TimelineRefused",
      reason: "invalid_query",
    });
    const automatic = yield* forSite(actor, { dateFrom: day, dateTo: day });
    expect(automatic.selected_batches).toMatchObject([{ id: newer.id }]);
    const normal = yield* forSite(actor);
    expect(normal.selected_batches).toEqual([]);
    expect(Arr.map(normal.available_batches, (b) => b.id)).toEqual([newer.id, older.id]);
    const fallback = yield* forSite(actor, { fallbackToLatestBatch: true });
    expect(fallback).toMatchObject({
      date_from: day,
      date_to: day,
      selected_batches: [{ id: newer.id }],
      overlapping_batches: { search_console: true },
    });
    expect(yield* Effect.flip(forSite(actor, { batchIds: [older.id, newer.id] }))).toMatchObject({
      reason: "overlapping_selected_batches",
    });
    const explicit = yield* forSite(actor, {
      dateFrom: day,
      dateTo: day,
      batchIds: [older.id],
      fallbackToLatestBatch: true,
    });
    expect(explicit.selected_batches).toMatchObject([{ id: older.id }]);
    expect((yield* forSite(actor, { dateFrom: "2024-12-29", dateTo: day })).date_from).toBe(
      "2024-12-29",
    );
    for (const dateFrom of ["2024-01-01", "2026-07-02", "2026-02-31"]) {
      expect(yield* Effect.flip(forSite(actor, { dateFrom, dateTo: day }))).toMatchObject({
        reason: "invalid_date_range",
      });
    }
  }).pipe(Effect.provide(services)),
);

it("assigns UTC and Pacific observations to their source dates across daylight saving time", () => {
  expect(sourceCalendarDate(Date.parse("2006-03-20T07:30:00Z"), "America/Los_Angeles")).toBe(
    "2006-03-19",
  );
  expect(sourceCalendarDate(Date.parse("2026-07-01T06:59:59Z"), "America/Los_Angeles")).toBe(
    "2026-06-30",
  );
  expect(sourceCalendarDate(Date.parse("2026-12-01T07:59:59Z"), "America/Los_Angeles")).toBe(
    "2026-11-30",
  );
  expect(sourceCalendarDate(Date.parse("2026-12-01T07:59:59Z"), "UTC")).toBe("2026-12-01");
});

it.effect("retains the snapshot that verified a request after the registry retires it", () =>
  Effect.gen(function* () {
    const actor = yield* makeActor("history.example");
    const outcomes = yield* Outcomes;
    const sql = yield* SqlClient.SqlClient;
    const snapshotId = "historical-source";
    yield* sql`INSERT INTO crawler_source_snapshots
    (id, registry_version, provider, crawler_identity, source_url, provider_creation_time, fetched_at,
     content_sha256, cidrs, activation_set_id, active_at, inserted_at, updated_at)
    VALUES (${snapshotId}, '1','openai','oai_searchbot','https://openai.com/searchbot.json',0,0,
      zeroblob(32),'[]','old',NULL,0,0)`;
    const saved = yield* batch(actor.siteId, 3, {
      sourceType: "crawler_log",
      sourceTimezone: "UTC",
      metrics: [
        {
          date: day,
          metricKey: "verified_crawler_requests",
          evidenceKind: "verified",
          provider: "openai",
          crawlerIdentity: "oai_searchbot",
          product: "search",
          crawlerSourceSnapshotId: snapshotId,
          valueInteger: 7,
        },
      ],
    });
    expect(yield* outcomes.activeCrawlerSnapshots).toEqual([]);
    const result = yield* forSite(actor, { dateFrom: day, dateTo: day, batchIds: [saved.id] });
    expect(result.selected_batches).toMatchObject([
      { provenance: "owner_uploaded_canonical_crawler_log" },
    ]);
    expect(result.daily_metrics).toMatchObject([
      {
        value: 7,
        crawler_identity: "oai_searchbot",
        product: "search",
        crawler_source_snapshot: {
          id: snapshotId,
          source_url: "https://openai.com/searchbot.json",
          verification_basis: "matched_provider_published_range_snapshot",
        },
      },
    ]);
  }).pipe(Effect.provide(services)),
);

it.effect(
  "returns the newest observations in chronological order and reports the omitted observation",
  () =>
    Effect.gen(function* () {
      const actor = yield* makeActor("probe.example");
      const discovery = yield* Discoverability;
      const start = Date.parse(day);
      for (let offset = 0; offset <= 100; offset++) {
        const provider = { provider: "provider", model: "model", locale: "en" };
        yield* discovery.persist({
          ...provider,
          monitoredSiteId: actor.siteId,
          requestId: `probe-${offset}`,
          probeSetVersion: "1",
          probeSetHash: new Uint8Array(32),
          probeSetSnapshot: {},
          contentSha256: new Uint8Array(32).fill(offset),
          provenanceJson: `{"offset":${offset}}`,
          observations: [
            {
              ...provider,
              probeKey: "brand",
              promptSha256: new Uint8Array(32),
              status: "found",
              position: 1,
              citationUrl: null,
              answerSummary: null,
              evidenceSource: "manual",
              evidence: null,
              observedAt: start + offset * 1000,
            },
          ],
        });
      }
      const intervention = start - 60_000;
      yield* (yield* SqlClient.SqlClient)`INSERT INTO outcome_interventions(id,monitored_site_id,request_id,occurred_at,kind,title,inserted_at,updated_at)
      VALUES('release',${actor.siteId},'request',${intervention},'content_change','Site update',0,0)`;
      const result = yield* forSite(actor, { dateFrom: "2026-06-30", dateTo: day });
      expect(result.discoverability_associations).toMatchObject([
        {
          intervention_id: "release",
          source: "discoverability",
          status: "insufficient_coverage",
          result: { before: null, after: { observed_at: "2026-07-01T00:00:01.000Z" } },
        },
      ]);
      expect(result.discoverability_observations_meta).toEqual({
        limit: 100,
        returned: 100,
        truncated: true,
        order: "chronological",
      });
      expect(Arr.map(result.discoverability_observations, (o) => o.provenance)).toEqual(
        Array.from({ length: 100 }, (_, i) => ({ offset: i + 1 })),
      );
      expect(result.discoverability_observations[0]).toMatchObject({
        label: "observation",
        experimental: true,
        included_in_score: false,
        causal_claim: false,
      });
    }).pipe(Effect.provide(services)),
);

const addAdjacentScans = (webId: string, intervention: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const [id, delta, status] of [
      ["early", -1, "fail"],
      ["late", 1, "pass"],
    ] as const) {
      const stamp = intervention + delta * 86_400_000;
      const doc = yield* (yield* ScanDocumentStore).put(id, {
        scan: { profile_results: { ai_search_visibility: { score: delta < 0 ? 40 : 65 } } },
      });
      yield* sql`INSERT INTO scans(id,website_id,status,methodology_version,completed_at,document_sha256,inserted_at,updated_at)
      VALUES(${id},${webId},'completed','2026-10-30',${stamp},${doc.sha256},${stamp},${stamp})`;
      yield* sql`INSERT INTO scan_categories(scan_id,category,score,max_score,weight) VALUES(${id},'discovery',0,1,1)`;
      for (const checkpoint of ["1.1", "9.99"])
        yield* sql`INSERT INTO scan_checkpoints(scan_id,checkpoint_id,category,status,max_score) VALUES(${id},${checkpoint},'discovery',${status},1)`;
    }
  });

it.effect(
  "joins adjacent scans to stored profiles and stable checkpoints, without browser evidence",
  () =>
    Effect.gen(function* () {
      const actor = yield* makeActor("readiness.example");
      const sql = yield* SqlClient.SqlClient;
      const webId = Option.getOrThrow(yield* (yield* Monitoring).getSite(actor.siteId)).website_id;
      const intervention = Date.parse(day) + 12 * 3_600_000;
      const metrics = Array.from({ length: 57 }, (_, i) => ({
        date: sourceCalendarDate(intervention + (i - 28) * 86_400_000, "UTC"),
        metricKey: "search_clicks",
        valueInteger: i < 28 ? 2 : 4,
        evidenceKind: "owner_uploaded",
      }));
      const first = metrics[0]?.date ?? day;
      const last = metrics.at(-1)?.date ?? day;
      const saved = yield* batch(actor.siteId, 5, {
        sourceDateFrom: first,
        sourceDateTo: last,
        metrics,
      });
      yield* sql`INSERT INTO outcome_interventions(id,monitored_site_id,request_id,occurred_at,kind,title,inserted_at,updated_at)
    VALUES('event',${actor.siteId},'request',${intervention},'content_change','Site update',0,0)`;
      yield* addAdjacentScans(webId, intervention);
      const timeline = yield* forSite(actor, {
        dateFrom: first,
        dateTo: last,
        batchIds: [saved.id],
      });
      expect(Arr.map(timeline.scans, (s) => s.id)).toEqual(["early", "late"]);
      expect(timeline).toMatchObject({
        interpretation: "observed_association_only",
        causal_claim: false,
        caveats: [
          expect.stringContaining("America/Los_Angeles"),
          expect.stringContaining("other factors"),
        ],
        interventions: [
          {
            id: "event",
            occurred_at: "2026-07-01T12:00:00.000Z",
            kind: "content_change",
            title: "Site update",
            label: "intervention",
          },
        ],
        associations: [
          {
            intervention_id: "event",
            source: "search_console",
            result: {
              source_versions: { search_console: saved.schema_version },
              metrics: [{ key: "search_clicks", before: 2, after: 4 }],
            },
          },
        ],
        scans: [
          { id: "early", label: "observation" },
          { id: "late", label: "observation" },
        ],
      });
      expect(timeline.associations[0]?.result?.readiness?.checkpoint_changes).toEqual({
        "1.1": { before: "fail", after: "pass" },
      });
      expect(timeline.associations[0]?.result?.readiness?.profile_changes).toEqual({
        ai_search_visibility: { before: 40, after: 65, absolute_delta: 25 },
      });
      expect(Arr.map(timeline.scans, (s) => s.browser_tasks)).toEqual([[], []]);
      expect(timeline.associations[0]?.result?.browser_evidence).toEqual({
        status: "compatible",
        probe_versions: [],
        evidence: [],
      });
    }).pipe(Effect.provide(services)),
);

it.effect("keeps D1 statement reads flat and reads one R2 object per completed scan", () =>
  Effect.gen(function* () {
    const actor = yield* makeActor("queries.example");
    const sql = yield* SqlClient.SqlClient;
    const webId = Option.getOrThrow(yield* (yield* Monitoring).getSite(actor.siteId)).website_id;
    const store = yield* ScanDocumentStore;
    const stamp = Date.parse(day);
    const add = (id: string) =>
      Effect.gen(function* () {
        const doc = yield* store.put(id, { scan: { profile_results: {} } });
        yield* sql`INSERT INTO scans(id,website_id,status,completed_at,document_sha256,inserted_at,updated_at)
      VALUES(${id},${webId},'completed',${stamp},${doc.sha256},${stamp},${stamp})`;
      });
    const measure = Effect.gen(function* () {
      let objects = 0;
      let statements = 0;
      const timeline = yield* forSite(actor, { dateFrom: day, dateTo: day }).pipe(
        Effect.provideService(SpanNameGenerator, () => {
          statements++;
          return "timeline.sql";
        }),
        Effect.provideService(ScanDocumentStore, {
          ...store,
          get: (id, sha) =>
            Effect.suspend(() => {
              objects++;
              return store.get(id, sha);
            }),
        }),
      );
      expect(timeline.scans[0]?.methodology_version).toBe("legacy");
      return { statements, objects };
    });
    yield* add("one");
    const one = yield* measure;
    expect(one.objects).toBe(1);
    expect(one.statements).toBeGreaterThan(0);
    for (const id of ["two", "three", "four", "five"]) yield* add(id);
    expect(yield* measure).toEqual({ statements: one.statements, objects: 5 });
  }).pipe(Effect.provide(services)),
);

it.effect("refuses a malformed stored scan document", () =>
  Effect.gen(function* () {
    const actor = yield* makeActor("converted.example");
    const site = Option.getOrThrow(yield* (yield* Monitoring).getSite(actor.siteId));
    const sql = yield* SqlClient.SqlClient;
    const time = Date.parse(day);
    const doc = yield* (yield* ScanDocumentStore).put("old", { missing: "scan" });
    yield* sql`INSERT INTO scans(id,website_id,status,completed_at,document_sha256,inserted_at,updated_at)
      VALUES('old',${site.website_id},'completed',${time},${doc.sha256},0,0)`;
    const options = { dateFrom: day, dateTo: day };
    expect(yield* Effect.flip(forSite(actor, options))).toMatchObject({
      scanId: "old",
      reason: "invalid",
    });
  }).pipe(Effect.provide(services)),
);

it.effect("compares each intervention by source and calendar day", () =>
  Effect.gen(function* () {
    const actor = yield* makeActor("sources.example");
    const sql = yield* SqlClient.SqlClient;
    const window = { sourceDateFrom: "2026-06-01", sourceDateTo: "2026-07-29" };
    const utc = Date.parse(day);
    const dates = Arr.map(Arr.range(-28, 28), (offset) =>
      sourceCalendarDate(utc + offset * 86_400_000, "UTC"),
    );
    const search = yield* batch(actor.siteId, 1, {
      ...window,
      metrics: Arr.map(["2026-06-01", ...dates], (date) => ({
        date,
        metricKey: "search_clicks",
        evidenceKind: "owner_uploaded",
        valueInteger: date < day ? 1 : 3,
      })),
    });
    const crawls = yield* batch(actor.siteId, 2, {
      ...window,
      sourceType: "crawler_log",
      sourceTimezone: "UTC",
      sourceScope: { registry_version: 7, classifier_version: "fallback" },
      metrics: Arr.map(dates, (date) => ({
        date,
        metricKey: "claimed_crawler_requests",
        evidenceKind: "claimed",
        classifierVersion: "recorded",
        valueInteger: 5,
      })),
    });
    for (const [id, at] of [
      ["first", utc],
      ["later", utc + 86_400_000],
    ] as const) {
      yield* sql`INSERT INTO outcome_interventions(id,monitored_site_id,request_id,occurred_at,kind,title,inserted_at,updated_at)
        VALUES(${id},${actor.siteId},${id},${at},'content_change','Site update',0,0)`;
    }
    const result = yield* forSite(actor, {
      dateFrom: window.sourceDateFrom,
      dateTo: window.sourceDateTo,
      batchIds: [search.id, crawls.id],
    });
    expect(result.associations).toMatchObject([
      {
        intervention_id: "first",
        source: "crawler_log",
        result: {
          source_versions: {
            crawler_log: { registry_version: null, classifier_version: "recorded" },
          },
          coverage: { claimed_crawler_requests: { before: 28, after: 28 } },
        },
      },
      {
        intervention_id: "first",
        source: "search_console",
        result: { coverage: { search_clicks: { before: 27, after: 28 } } },
      },
      {
        intervention_id: "later",
        source: "crawler_log",
        result: { coverage: { claimed_crawler_requests: { before: 28, after: 27 } } },
      },
      {
        intervention_id: "later",
        source: "search_console",
        result: { coverage: { search_clicks: { before: 28, after: 28 } } },
      },
    ]);
  }).pipe(Effect.provide(services)),
);
