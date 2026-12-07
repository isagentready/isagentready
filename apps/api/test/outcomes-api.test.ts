/**
 * The private outcome import, timeline and intervention endpoints through the
 * frame and the API in memory. The expected answers match
 * `OutcomeImportController` and `OutcomeController`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Outcomes } from "@isagentready/db/Outcomes";
import { envelopeMaxBytes, packEnvelope } from "@isagentready/outcomes/envelope";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { DAY, verifiedSite } from "../../../packages/monitoring/test/fixtures.ts";
import {
  OutcomeImport,
  OutcomeIntervention,
  OutcomeTimeline,
} from "../src/http/contract/schemas/Outcomes.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";
const NOW = Date.UTC(2026, 6, 15, 12, 0, 0);
const encoder = new TextEncoder();

const encodeJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

const send = (
  method: string,
  path: string,
  options: {
    readonly token?: string;
    readonly body?: string | Uint8Array;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
) =>
  Effect.gen(function* () {
    const headers: Record<string, string> = {
      accept: "application/json",
      ...options.headers,
    };
    if (options.token !== undefined) {
      headers["authorization"] = `Bearer ${options.token}`;
    }
    const body =
      options.body === undefined
        ? undefined
        : typeof options.body === "string"
          ? options.body
          : Uint8Array.from(options.body);
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
      }),
    );
    const text = yield* Effect.promise(() => response.text());
    return {
      status: response.status,
      text,
      body: fieldsOf(Option.getOrNull(decodeJson(text))),
    };
  });

const postJson = (path: string, body: unknown, token?: string) =>
  send("POST", path, {
    ...(token === undefined ? {} : { token }),
    headers: { "content-type": "application/json" },
    body: Option.getOrElse(encodeJson(body), () => ""),
  });

const makeSite = (domain: string) =>
  Effect.gen(function* () {
    const created = yield* verifiedSite(domain);
    yield* TestClock.setTime(NOW);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${NOW + 30 * DAY} WHERE id = ${created.site.id}`;
    return {
      siteId: created.site.id,
      websiteId: created.website.id,
      domain: created.website.domain,
      token: created.token,
    };
  });

const searchConsoleEnvelope = (
  datesCsv = "Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n",
  filtersCsv = "Filter,Value\nSearch type,Web\n",
) => packEnvelope(encoder.encode(datesCsv), encoder.encode(filtersCsv));

const crawlerLogCsv = (host: string, occurredAt = "2026-07-02T10:00:00Z") =>
  `${Arr.join(
    [
      "occurred_at,client_ip,method,host,path,status,user_agent,referer",
      `${occurredAt},23.98.142.176,GET,${host},/docs,200,Mozilla/5.0 (compatible; GPTBot/1.0),`,
    ],
    "\n",
  )}\n`;

const seedCrawlerSnapshot = Effect.gen(function* () {
  const outcomes = yield* Outcomes;
  yield* outcomes.insertCrawlerSourceSet([
    {
      registryVersion: "1",
      provider: "openai",
      crawlerIdentity: "gptbot",
      sourceUrl: "https://openai.com/gptbot.json",
      providerCreationTime: Date.UTC(2026, 6, 1, 0, 0, 0),
      fetchedAt: Date.UTC(2026, 6, 10, 0, 0, 0),
      etag: null,
      contentSha256: new Uint8Array(32).fill(7),
      cidrs: ["23.98.142.0/24"],
    },
  ]);
});

describe("outcome import, timeline and intervention endpoints", () => {
  it.effect(
    "imports Search Console evidence, normalizes property, replays idempotently, and deletes",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("sc.example.com");
          const requestId = uuidV4Unsafe();
          const path = `/api/v1/monitoring/sites/${site.siteId}/outcome-imports/search-console`;
          const envelope = searchConsoleEnvelope();

          const created = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${encodeURIComponent("  HTTPS://www.www.SC.Example.com/  ")}`,
            {
              token: site.token,
              headers: { "content-type": "application/octet-stream" },
              body: envelope,
            },
          );
          expect(created.status).toBe(200);
          const decoded = Schema.decodeUnknownResult(OutcomeImport)(created.body);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            expect(decoded.success.source_type).toBe("search_console");
            expect(decoded.success.provenance).toBe("owner_uploaded_search_console_csv");
            expect(decoded.success.accepted_rows).toBe(1);
            expect(decoded.success.source_date_from).toBe("2026-07-01");
            expect(decoded.success.source_date_to).toBe("2026-07-01");
            expect(decoded.success.source_timezone).toBe("America/Los_Angeles");
          }

          // Replay returns the same batch id.
          const replay = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${site.domain}`,
            {
              token: site.token,
              headers: { "content-type": "application/octet-stream" },
              body: envelope,
            },
          );
          expect(replay.status).toBe(200);
          expect(replay.body["id"]).toBe(created.body["id"]);

          // Delete returns 204, second delete returns 404.
          const batchId = String(created.body["id"]);
          const deleted = yield* send(
            "DELETE",
            `/api/v1/monitoring/sites/${site.siteId}/outcome-imports/${batchId}`,
            { token: site.token },
          );
          expect(deleted.status).toBe(204);
          expect(deleted.text).toBe("");

          const again = yield* send(
            "DELETE",
            `/api/v1/monitoring/sites/${site.siteId}/outcome-imports/${batchId}`,
            { token: site.token },
          );
          expect(again.status).toBe(404);
          expect(again.body["error"]).toBe("not_found");
        }),
      ),
  );

  it.effect(
    "validates Search Console parameters, media type, NUL bytes, envelope format, and size cap",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("sc-checks.example.com");
          const path = `/api/v1/monitoring/sites/${site.siteId}/outcome-imports/search-console`;
          const requestId = uuidV4Unsafe();

          const missingParam = yield* send("POST", `${path}?request_id=${requestId}`, {
            token: site.token,
            headers: { "content-type": "application/octet-stream" },
            body: searchConsoleEnvelope(),
          });
          expect(missingParam.status).toBe(422);
          expect(missingParam.body["error"]).toBe("missing_required_parameter");

          const wrongType = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${site.domain}`,
            {
              token: site.token,
              headers: { "content-type": "text/csv" },
              body: searchConsoleEnvelope(),
            },
          );
          expect(wrongType.status).toBe(422);
          expect(wrongType.body["error"]).toBe("unsupported_media_type");

          const badEnvelope = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${site.domain}`,
            {
              token: site.token,
              headers: { "content-type": "application/octet-stream" },
              body: "not-an-envelope",
            },
          );
          expect(badEnvelope.status).toBe(422);
          expect(badEnvelope.body["error"]).toBe("invalid_search_console_envelope");

          const nulByte = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${site.domain}`,
            {
              token: site.token,
              headers: { "content-type": "application/octet-stream" },
              body: new Uint8Array([73, 65, 82, 0, 10]),
            },
          );
          expect(nulByte.status).toBe(422);
          expect(nulByte.body["error"]).toBe("invalid_encoding");

          const tooLarge = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${site.domain}`,
            {
              token: site.token,
              headers: {
                "content-type": "application/octet-stream",
                "content-length": String(envelopeMaxBytes + 1),
              },
              body: "small",
            },
          );
          expect(tooLarge.status).toBe(422);
          expect(tooLarge.body["error"]).toBe("file_too_large");

          // Unauthenticated huge request fails auth with 404 before reading body.
          const unauthHuge = yield* send(
            "POST",
            `${path}?request_id=${requestId}&property=${site.domain}`,
            {
              headers: {
                "content-type": "application/octet-stream",
                "content-length": String(envelopeMaxBytes + 100),
              },
              body: "small",
            },
          );
          expect(unauthHuge.status).toBe(404);

          // Percent-encoded prefix + invalid matrix suffix and %2F segment still bypass body parsing before auth.
          for (const variant of [
            `/%61pi/v1/monitoring/sites/${site.siteId}/outcome-imports/search-console;%ZZ`,
            "/api/v1/monitoring/sites/foo%2Fbar/outcome-imports/search-console",
          ]) {
            const bypassed = yield* send("POST", variant, {
              headers: { "content-type": "application/json" },
              body: "{bad",
            });
            expect(bypassed.status).toBe(404);
          }
        }),
      ),
  );

  it.effect(
    "returns 503 when crawler snapshots are missing and imports canonical crawler logs when active",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("crawler.example.com");
          const path = `/api/v1/monitoring/sites/${site.siteId}/outcome-imports/crawler-log`;
          const csv = crawlerLogCsv(site.domain);

          const noSnapshots = yield* send("POST", `${path}?request_id=${uuidV4Unsafe()}`, {
            token: site.token,
            headers: { "content-type": "text/csv; charset=utf-8" },
            body: csv,
          });
          expect(noSnapshots.status).toBe(503);
          expect(noSnapshots.body["error"]).toBe("crawler_sources_unavailable");

          const badType = yield* send("POST", `${path}?request_id=${uuidV4Unsafe()}`, {
            token: site.token,
            headers: { "content-type": "application/json" },
            body: csv,
          });
          expect(badType.status).toBe(422);
          expect(badType.body["error"]).toBe("unsupported_media_type");

          const missingRequestId = yield* send("POST", path, {
            token: site.token,
            headers: { "content-type": "text/csv" },
            body: csv,
          });
          expect(missingRequestId.status).toBe(422);
          expect(missingRequestId.body["error"]).toBe("missing_required_parameter");

          yield* seedCrawlerSnapshot;

          const created = yield* send("POST", `${path}?request_id=${uuidV4Unsafe()}`, {
            token: site.token,
            headers: { "content-type": "application/octet-stream" },
            body: csv,
          });
          expect(created.status).toBe(200);
          const decoded = Schema.decodeUnknownResult(OutcomeImport)(created.body);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            expect(decoded.success.source_type).toBe("crawler_log");
            expect(decoded.success.provenance).toBe("owner_uploaded_canonical_crawler_log");
            expect(decoded.success.accepted_rows).toBe(1);
            expect(decoded.success.unverified_rows).toBe(0);
            expect(decoded.success.source_timezone).toBe("UTC");
          }
        }),
      ),
  );

  it.effect(
    "creates and deletes interventions, validates fields, and enforces related scan ownership",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("interventions.example.com");
          const other = yield* makeSite("other-int.example.com");
          const path = `/api/v1/monitoring/sites/${site.siteId}/interventions`;
          const requestId = uuidV4Unsafe();
          const occurredAt = DateTime.formatIso(DateTime.makeUnsafe(Date.UTC(2026, 6, 3, 9, 0, 0)));

          const created = yield* postJson(
            path,
            {
              request_id: requestId,
              occurred_at: occurredAt,
              kind: "readiness_change",
              title: "  Published llms.txt  ",
            },
            site.token,
          );
          expect(created.status).toBe(201);
          const decoded = Schema.decodeUnknownResult(OutcomeIntervention)(created.body);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            expect(decoded.success.title).toBe("Published llms.txt");
            expect(decoded.success.kind).toBe("readiness_change");
            expect(decoded.success.related_scan_id).toBeNull();
            expect(decoded.success.label).toBe("intervention");
          }

          // Duplicate request_id returns 422 invalid_intervention with details.
          const duplicate = yield* postJson(
            path,
            {
              request_id: requestId,
              occurred_at: occurredAt,
              kind: "readiness_change",
              title: "Duplicate request",
            },
            site.token,
          );
          expect(duplicate.status).toBe(422);
          expect(duplicate.body["error"]).toBe("invalid_intervention");
          expect(fieldsOf(duplicate.body["details"])["request_id"]).toBeDefined();

          // Invalid occurred_at returns 422 invalid_intervention with occurred_at detail.
          const badDate = yield* postJson(
            path,
            {
              request_id: uuidV4Unsafe(),
              occurred_at: "not-a-timestamp",
              kind: "other",
              title: "Bad time",
            },
            site.token,
          );
          expect(badDate.status).toBe(422);
          expect(badDate.body["error"]).toBe("invalid_intervention");
          expect(fieldsOf(badDate.body["details"])["occurred_at"]).toBeDefined();

          // Unknown or foreign related_scan_id returns 404 not_found even when occurred_at is invalid.
          const foreignScan = yield* postJson(
            path,
            {
              request_id: uuidV4Unsafe(),
              occurred_at: "not-a-timestamp",
              kind: "other",
              title: "Foreign scan",
              related_scan_id: uuidV4Unsafe(),
            },
            site.token,
          );
          expect(foreignScan.status).toBe(404);

          const interventionId = String(created.body["id"]);
          // Cross-site delete returns 404.
          const crossDelete = yield* send(
            "DELETE",
            `/api/v1/monitoring/sites/${other.siteId}/interventions/${interventionId}`,
            { token: other.token },
          );
          expect(crossDelete.status).toBe(404);

          // Owner delete returns 204, repeat returns 404.
          const deleted = yield* send(
            "DELETE",
            `/api/v1/monitoring/sites/${site.siteId}/interventions/${interventionId}`,
            { token: site.token },
          );
          expect(deleted.status).toBe(204);
          expect(deleted.text).toBe("");

          const repeatDelete = yield* send(
            "DELETE",
            `/api/v1/monitoring/sites/${site.siteId}/interventions/${interventionId}`,
            { token: site.token },
          );
          expect(repeatDelete.status).toBe(404);
        }),
      ),
  );

  it.effect(
    "returns a contract-valid outcome timeline and enforces date_from, date_to, batch_ids, and site status",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("timeline.example.com");
          const scPath = `/api/v1/monitoring/sites/${site.siteId}/outcome-imports/search-console`;
          const batch1 = yield* send(
            "POST",
            `${scPath}?request_id=${uuidV4Unsafe()}&property=${site.domain}`,
            {
              token: site.token,
              headers: { "content-type": "application/octet-stream" },
              body: searchConsoleEnvelope(
                "Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n2026-07-02,4,20,20%,3.0\n",
              ),
            },
          );
          expect(batch1.status).toBe(200);
          const batch1Id = String(batch1.body["id"]);

          const batch2 = yield* send(
            "POST",
            `${scPath}?request_id=${uuidV4Unsafe()}&property=${site.domain}`,
            {
              token: site.token,
              headers: { "content-type": "application/octet-stream" },
              body: searchConsoleEnvelope(
                "Date,Clicks,Impressions,CTR,Position\n2026-07-01,3,15,20%,3.2\n2026-07-02,5,25,20%,2.9\n",
              ),
            },
          );
          expect(batch2.status).toBe(200);
          const batch2Id = String(batch2.body["id"]);

          const intRes = yield* postJson(
            `/api/v1/monitoring/sites/${site.siteId}/interventions`,
            {
              request_id: uuidV4Unsafe(),
              occurred_at: "2026-07-01T18:00:00Z",
              kind: "content_change",
              title: "Updated docs",
            },
            site.token,
          );
          expect(intRes.status).toBe(201);

          const timelinePath = `/api/v1/monitoring/sites/${site.siteId}/outcomes`;
          const timeline = yield* send(
            "GET",
            `${timelinePath}?date_from=2026-07-01&date_to=2026-07-02&batch_ids=${batch1Id}`,
            { token: site.token },
          );
          expect(timeline.status).toBe(200);
          const decoded = Schema.decodeUnknownResult(OutcomeTimeline)(timeline.body);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            expect(decoded.success.date_from).toBe("2026-07-01");
            expect(decoded.success.date_to).toBe("2026-07-02");
            expect(decoded.success.interpretation).toBe("observed_association_only");
            expect(decoded.success.causal_claim).toBe(false);
            expect(decoded.success.selected_batches).toHaveLength(1);
            expect(decoded.success.selected_batches[0]?.id).toBe(batch1Id);
            expect(decoded.success.overlapping_batches["search_console"]).toBe(true);
            expect(decoded.success.interventions).toHaveLength(1);
            expect(decoded.success.daily_metrics.length).toBeGreaterThan(0);
          }

          // Selecting two batches of the same source_type returns 422 overlapping_selected_batches.
          const overlapping = yield* send(
            "GET",
            `${timelinePath}?date_from=2026-07-01&date_to=2026-07-02&batch_ids=${batch1Id},${batch2Id}`,
            { token: site.token },
          );
          expect(overlapping.status).toBe(422);
          expect(overlapping.body["error"]).toBe("overlapping_selected_batches");

          // Invalid date_from returns 422 invalid_date_range.
          const badDate = yield* send(
            "GET",
            `${timelinePath}?date_from=not-a-date&date_to=0001-01-02`,
            { token: site.token },
          );
          expect(badDate.status).toBe(422);
          expect(badDate.body["error"]).toBe("invalid_date_range");

          // Signed ISO dates match Phoenix: +YYYY-MM-DD succeeds, -YYYY-MM-DD returns 422 invalid_date_range.
          const plusDate = yield* send(
            "GET",
            `${timelinePath}?date_from=%2B2026-07-01&date_to=%2B2026-07-02&batch_ids=${batch1Id}`,
            { token: site.token },
          );
          expect(plusDate.status).toBe(200);
          expect(plusDate.body["date_from"]).toBe("2026-07-01");

          const minusDate = yield* send(
            "GET",
            `${timelinePath}?date_from=-2026-07-01&date_to=2026-07-02`,
            { token: site.token },
          );
          expect(minusDate.status).toBe(422);
          expect(minusDate.body["error"]).toBe("invalid_date_range");

          // Non-UUID batch_ids returns 404 not_found.
          const badBatch = yield* send(
            "GET",
            `${timelinePath}?date_from=2026-07-01&date_to=2026-07-02&batch_ids=not-a-uuid`,
            { token: site.token },
          );
          expect(badBatch.status).toBe(404);
          expect(badBatch.body["error"]).toBe("not_found");

          // Paused site returns 404 not_found.
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.siteId}`;
          const paused = yield* send("GET", timelinePath, { token: site.token });
          expect(paused.status).toBe(404);
        }),
      ),
  );
});
