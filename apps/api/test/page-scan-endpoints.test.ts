/**
 * The public endpoints of page scans (docs/architecture/page-scans.md, "REST"),
 * through the frame and the router of the Worker, on the real migrations.
 */
import { describe, expect, it } from "@effect/vitest";
import { PageScanning } from "@isagentready/db/PageScanning";
import { jsonSchemaOf } from "@isagentready/report/json-schema";
import { PageReport } from "@isagentready/report/page/page-report";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { noTestRoutes } from "../src/config/testLane.ts";
import { contractDocument } from "../src/http/contract/document.ts";
import {
  PageScanAccepted,
  PageScanEnded,
  PageScanLimited,
  PageScanPending,
} from "../src/http/contract/schemas/PageScans.ts";
import { PageScansEnabled } from "../src/scans/kind.ts";
import { ScanQuota } from "../src/scans/quota.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, type Recorder, testServices } from "./support/harness.ts";
import { completePageScan, completeWithoutDocument } from "./support/pageScans.ts";

const BASE = "https://api.example";
const SECRET = "token-7f3a";
const DOCS = `https://example.com/docs/${SECRET}`;
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

interface Context {
  readonly recorder: Recorder;
  readonly burstOpen: Ref.Ref<boolean>;
}

const servicesOf = ({ burstOpen, recorder }: Context) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(burstOpen),
    faviconDoubles(),
  );

const run = <A, E>(
  body: (context: Context) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof servicesOf>>>,
) =>
  Effect.gen(function* () {
    const context = { recorder: yield* makeRecorder, burstOpen: yield* Ref.make(true) };
    return yield* body(context).pipe(Effect.provide(servicesOf(context)));
  });

interface RequestOptions {
  readonly method?: string;
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** Sends one request to a Worker with page scans on, unless `pageScans` is false. */
const send = (path: string, init: RequestOptions = {}, pageScans = true) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.7",
          ...init.headers,
        },
      }),
      noTestRoutes,
      false,
      pageScans,
    ).pipe(Effect.provideService(PageScansEnabled, pageScans));
    const text = yield* Effect.promise(() => response.text());
    const body: unknown = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
      text,
    ).pipe(Effect.orElseSucceed(() => text));
    return { status: response.status, headers: response.headers, body };
  });

const post = (body: string, pageScans = true, path = "/api/v2/page-scans") =>
  send(path, { method: "POST", body }, pageScans);

const start = (url: string) => post(`{"url":"${url}"}`);

const latest = (url: string, query = "") =>
  send(`/api/v2/page-scans/latest?url=${encodeURIComponent(url)}${query}`);

/** Decodes a body with its schema in the contract. Each member must be in the schema. */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, body: unknown) =>
  Schema.decodeUnknownEffect(schema)(body, { onExcessProperty: "error" });

const started = (url: string) =>
  Effect.flatMap(start(url), ({ body }) => decode(PageScanAccepted, body));

const expectUnavailable = (response: { readonly status: number; readonly headers: Headers }) => {
  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("5");
};

describe("POST /api/v2/page-scans", () => {
  it.effect("answers 202 for a new page scan, with the normalized target and a cancel token", () =>
    run(({ recorder }) =>
      Effect.gen(function* () {
        const response = yield* start("http://www.Example.com/docs/a%2fb/?token=x#top");
        expect(response.status).toBe(202);
        expect(response.headers.get("retry-after")).toBe("5");
        const body = yield* decode(PageScanAccepted, response.body);
        expect(body).toEqual({
          id: body.id,
          status: "pending",
          methodology_version: "2027-01",
          target: {
            url: "http://example.com/docs/a%2Fb/",
            domain: "example.com",
            path: "/docs/a%2Fb/",
          },
          poll_url: `/api/v2/page-scans/${body.id}`,
          retry_after: 5,
          message: "Page scan started.",
          cancel_token: expect.any(String),
        });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([body.id]);
        expect(yield* Ref.get(recorder.started)).toEqual([]);
      }),
    ),
  );

  it.effect("answers 202 with the active page scan of the target, without a cancel token", () =>
    run(() =>
      Effect.gen(function* () {
        const first = yield* started(DOCS);
        const again = yield* start(`${DOCS}?other=1`);
        expect(again.status).toBe(202);
        const body = yield* decode(PageScanAccepted, again.body);
        expect(body.id).toBe(first.id);
        expect(body).not.toHaveProperty("cancel_token");
      }),
    ),
  );

  it.effect("answers 200 with the report in the cooldown, and starts a scan after it", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completePageScan(id);
        const cooldown = yield* start(DOCS);
        expect(cooldown.status).toBe(200);
        expect((yield* decode(PageReport, cooldown.body)).id).toBe(id);
        yield* TestClock.adjust("61 minutes");
        expect((yield* started(DOCS)).id).not.toBe(id);
      }),
    ),
  );

  it.effect("answers 503 in the cooldown when the result is not readable", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completeWithoutDocument(id);
        expectUnavailable(yield* start(DOCS));
      }),
    ),
  );

  it.effect.each([
    { name: "a missing url", body: "{}", status: 400, answer: { error: "bad_request" } },
    { name: "a body that does not parse", body: '{"url":', status: 400, answer: "Bad Request" },
    {
      name: "a url that is not text",
      body: '{"url":["https://example.com/"]}',
      status: 422,
      answer: { error: "validation_error" },
    },
    {
      name: "a private host",
      body: '{"url":"http://127.0.0.1/docs"}',
      status: 422,
      answer: { error: "validation_error" },
    },
    {
      name: "credentials",
      body: '{"url":"https://a:b@example.com/docs"}',
      status: 422,
      answer: { error: "validation_error" },
    },
  ])("answers $status for $name, and stores nothing", ({ answer, body, status }) =>
    run(({ recorder }) =>
      Effect.gen(function* () {
        expect(yield* post(body)).toMatchObject({ status, body: answer });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([]);
        expect(recorder.counters.size).toBe(0);
      }),
    ),
  );

  it.effect("does not read the url from the query", () =>
    run(() =>
      Effect.gen(function* () {
        const response = yield* post(
          "{}",
          true,
          `/api/v2/page-scans?url=${encodeURIComponent(DOCS)}`,
        );
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ detail: "Missing required parameter: url" });
      }),
    ),
  );

  it.effect("answers 429 with the budget of the domain, and an active page scan stays usable", () =>
    run(() =>
      Effect.gen(function* () {
        for (const page of Arr.range(1, 5)) {
          expect((yield* start(`https://example.com/${page}`)).status).toBe(202);
        }
        const denied = yield* start("https://example.com/6");
        expect(denied.status).toBe(429);
        expect(denied.headers.get("retry-after")).toBe("3600");
        expect(denied.headers.get("ratelimit-limit")).toBe("5");
        expect(denied.headers.get("ratelimit-policy")).toBe('"hourly";q=5;w=3600');
        expect(denied.headers.get("ratelimit")).toBe('"hourly";r=0;t=3600');
        expect(yield* decode(PageScanLimited, denied.body)).toMatchObject({
          error: "rate_limited",
          reason: "page_scan_budget",
          detail: "Page scan limit of this domain exceeded",
          retry_after: 3600,
          instance: "/api/v2/page-scans",
        });
        expect((yield* start("https://example.com/5")).status).toBe(202);
        expect((yield* start("https://other.example/1")).status).toBe(202);
      }),
    ),
  );

  it.effect("returns the time until midnight when the daily page budget is empty", () =>
    run(({ recorder }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("8 hours");
        const quota = yield* ScanQuota;
        expect(
          yield* quota.consume(
            { key: "page_scan_global:0", day: 0, limit: 10_000 },
            { requestId: "earlier", units: 10_000 },
          ),
        ).toEqual({ _tag: "Allowed" });
        const denied = yield* start(DOCS);
        expect(denied.status).toBe(429);
        expect(denied.headers.get("retry-after")).toBe("57600");
        expect(denied.headers.get("ratelimit-limit")).toBe("10000");
        expect(denied.headers.get("ratelimit-policy")).toBe('"daily";q=10000;w=86400');
        expect(denied.headers.get("ratelimit")).toBe('"daily";r=0;t=57600');
        expect(yield* decode(PageScanLimited, denied.body)).toMatchObject({
          reason: "page_scan_budget",
          detail: "Daily page scan limit exceeded",
          retry_after: 57_600,
        });
        const sql = yield* SqlClient.SqlClient;
        expect(yield* sql`SELECT count(*) AS n FROM page_targets`).toEqual([{ n: 0 }]);
        expect(yield* sql`SELECT count(*) AS n FROM page_scans`).toEqual([{ n: 0 }]);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([]);
      }),
    ),
  );

  it.effect("answers 429 with the scan quota of the client", () =>
    run(() =>
      Effect.gen(function* () {
        const quota = yield* ScanQuota;
        const denied = yield* start(DOCS).pipe(
          Effect.provideService(ScanQuota, {
            ...quota,
            consume: (bucket, request) =>
              Str.startsWith("scan:")(bucket.key)
                ? Effect.succeed({ _tag: "Denied" as const, retryAfterSeconds: 120 })
                : quota.consume(bucket, request),
          }),
        );
        expect(denied.status).toBe(429);
        expect(denied.headers.get("retry-after")).toBe("120");
        expect(denied.headers.get("ratelimit-limit")).toBe("100");
        expect(yield* decode(PageScanLimited, denied.body)).toMatchObject({
          reason: "scan_quota",
          detail: "Scan limit exceeded",
          retry_after: 120,
        });
      }),
    ),
  );

  it.effect("answers 429 without a reason for the burst limit", () =>
    run(({ burstOpen }) =>
      Effect.gen(function* () {
        yield* Ref.set(burstOpen, false);
        const denied = yield* start(DOCS);
        expect(denied.status).toBe(429);
        expect(denied.headers.get("retry-after")).toBe("60");
        const body = yield* decode(PageScanLimited, denied.body);
        expect(body.retry_after).toBe(60);
        expect(body).not.toHaveProperty("reason");
      }),
    ),
  );

  it.effect("answers 503 when the quota is not available", () =>
    run(() =>
      Effect.gen(function* () {
        const quota = yield* ScanQuota;
        const lines: Array<unknown> = [];
        const logger = Logger.layer([
          Logger.map(Logger.formatJson, (line) => void lines.push(line)),
        ]);
        const response = yield* start(DOCS).pipe(
          Effect.provideService(ScanQuota, { ...quota, consume: () => Effect.die("no answer") }),
          Effect.provide(logger),
        );
        expectUnavailable(response);
        // The line names the service that failed.
        expect(Arr.join(Arr.map(lines, String), "\n")).toContain('"reason":"quota_consume:');
      }),
    ),
  );
});

describe("GET /api/v2/page-scans/{id}", () => {
  it.effect("answers 202 for a pending and for a running page scan", () =>
    run(() =>
      Effect.gen(function* () {
        const { id, target } = yield* started(DOCS);
        for (const status of ["pending", "running"]) {
          const response = yield* send(`/api/v2/page-scans/${id}`);
          expect(response.status).toBe(202);
          expect(response.headers.get("retry-after")).toBe("5");
          const body = yield* decode(PageScanPending, response.body);
          expect(body).toMatchObject({ id, status, target, retry_after: 5 });
          yield* (yield* PageScanning).markRunning(id);
        }
      }),
    ),
  );

  it.effect("answers 200 with the report, in the language of the request", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completePageScan(id);
        const english = yield* send(`/api/v2/page-scans/${Str.toUpperCase(id)}`);
        expect(english.status).toBe(200);
        const report = yield* decode(PageReport, english.body);
        expect(report).toMatchObject({
          id,
          status: "completed",
          target: { url: DOCS },
          outcome: { status: "scored" },
          // The page score is not public.
          page_score: null,
          site: null,
        });
        const dutch = yield* send(`/api/v2/page-scans/${id}?locale=nl`);
        const translated = yield* decode(PageReport, dutch.body);
        expect(translated.report_url).toBe(Str.replace("/en/", "/nl/")(report.report_url));
        expect(translated.categories[0]?.label).not.toBe(report.categories[0]?.label);
      }),
    ),
  );

  it.effect("answers 200 with the end of a failed page scan", () =>
    run(() =>
      Effect.gen(function* () {
        const { id, target } = yield* started(DOCS);
        yield* (yield* PageScanning).failScan(id, "Domain not found.");
        const response = yield* send(`/api/v2/page-scans/${id}`);
        expect(response.status).toBe(200);
        expect(yield* decode(PageScanEnded, response.body)).toEqual({
          id,
          status: "failed",
          methodology_version: "2027-01",
          target,
          message: "Domain not found.",
        });
      }),
    ),
  );

  it.effect("answers 200 with the end of a page scan that the cancel endpoint canceled", () =>
    run(() =>
      Effect.gen(function* () {
        const { cancel_token: token, id } = yield* started(DOCS);
        const canceled = yield* send(`/api/v1/scans/${id}/cancel`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
        });
        expect(canceled).toMatchObject({ status: 200, body: { id, status: "canceled" } });
        const response = yield* send(`/api/v2/page-scans/${id}`);
        expect(response.status).toBe(200);
        expect(yield* decode(PageScanEnded, response.body)).toMatchObject({
          status: "canceled",
          message: "The page scan was canceled.",
        });
      }),
    ),
  );

  it.effect("answers 404 for an unknown id and for a text that is not an id", () =>
    run(() =>
      Effect.gen(function* () {
        for (const id of [UNKNOWN_ID, "docs"]) {
          const response = yield* send(`/api/v2/page-scans/${id}`);
          expect(response).toMatchObject({ status: 404, body: { error: "not_found" } });
        }
      }),
    ),
  );

  it.effect("does not read the database for a text that is not an id", () =>
    run(() =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE page_scans`;
        expect((yield* send("/api/v2/page-scans/docs")).status).toBe(404);
        expect((yield* send(`/api/v2/page-scans/${UNKNOWN_ID}x`)).status).toBe(404);
        expectUnavailable(yield* send(`/api/v2/page-scans/${UNKNOWN_ID}`));
      }),
    ),
  );

  it.effect("answers 503 for a result that is not readable, and logs no path", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completeWithoutDocument(id);
        const lines: Array<unknown> = [];
        const logger = Logger.layer([
          Logger.map(Logger.formatJson, (line) => void lines.push(line)),
        ]);
        expectUnavailable(yield* send(`/api/v2/page-scans/${id}`).pipe(Effect.provide(logger)));
        const text = Arr.join(Arr.map(lines, String), "\n");
        expect(text).toContain("Completed page scan without a readable document");
        expect(text).toContain(id);
        expect(text).not.toContain(SECRET);
      }),
    ),
  );
});

describe("GET /api/v2/page-scans/latest", () => {
  it.effect("answers 200 with the newest completed page scan of the target", () =>
    run(() =>
      Effect.gen(function* () {
        const first = yield* started(DOCS);
        yield* completePageScan(first.id);
        yield* TestClock.adjust("2 hours");
        const second = yield* started(DOCS);
        // A page scan that did not complete does not hide the last result.
        const during = yield* latest(DOCS);
        expect((yield* decode(PageReport, during.body)).id).toBe(first.id);
        yield* completePageScan(second.id);
        const after = yield* latest(`${Str.replace("https://", "")(DOCS)}?x=1`, "&locale=nl");
        expect(after.status).toBe(200);
        const report = yield* decode(PageReport, after.body);
        expect(report.id).toBe(second.id);
        expect(report.report_url).toContain("/nl/");
      }),
    ),
  );

  it.effect("answers 404 without a completed page scan, and for another scheme or path", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        expect(yield* latest(DOCS)).toMatchObject({ status: 404, body: { error: "not_found" } });
        yield* completePageScan(id);
        expect((yield* latest(DOCS)).status).toBe(200);
        expect((yield* latest(Str.replace("https:", "http:")(DOCS))).status).toBe(404);
        expect((yield* latest(`${DOCS}/`)).status).toBe(404);
      }),
    ),
  );

  it.effect("answers 422 for a refused or a missing url", () =>
    run(() =>
      Effect.gen(function* () {
        for (const path of ["?url=http%3A%2F%2F127.0.0.1%2Fdocs", "?url=", ""]) {
          const response = yield* send(`/api/v2/page-scans/latest${path}`);
          expect(response).toMatchObject({ status: 422, body: { error: "validation_error" } });
        }
      }),
    ),
  );
});

describe("page scans and the other endpoints", () => {
  it.effect("each endpoint answers 503 when a read of the report fails, and logs no path", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completePageScan(id);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE benchmark_reports`;
        const lines: Array<unknown> = [];
        const logger = Logger.layer([
          Logger.map(Logger.formatJson, (line) => void lines.push(line)),
        ]);
        const requests = [start(DOCS), latest(DOCS), send(`/api/v2/page-scans/${id}`)];
        for (const request of requests) {
          const response = yield* Effect.provide(request, logger);
          expectUnavailable(response);
          expect(response.body).toMatchObject({ status: 503, error: "unavailable" });
        }
        const text = Arr.join(Arr.map(lines, String), "\n");
        // The line names the operation and the kind of the failure, for the operator.
        expect(text).toContain("@isagentready/db/DatabaseError");
        expect(text).toMatch(/"operation":"[^"]+"/u);
        expect(text).toMatch(/"failure":"[^"]+"/u);
        expect(text).not.toContain(SECRET);
      }),
    ),
  );

  it.effect(
    "the target of an IDN domain has the normalized host, and the contract permits it",
    () =>
      run(() =>
        Effect.gen(function* () {
          const { id, target } = yield* started("https://xn--bcher-kva.example/news");
          expect(target).toEqual({
            url: "https://bücher.example/news",
            domain: "bücher.example",
            path: "/news",
          });
          // The host is not ASCII, so the value is not a `uri` of RFC 3986.
          expect(jsonSchemaOf(PageScanAccepted)).not.toHaveProperty([
            "properties",
            "target",
            "properties",
            "url",
            "format",
          ]);
          yield* completePageScan(id);
          const report = yield* decode(PageReport, (yield* latest(target.url)).body);
          expect(report.id).toBe(id);
        }),
      ),
  );

  it.effect("a domain with only page scans has no site result", () =>
    run(() =>
      Effect.gen(function* () {
        yield* completePageScan((yield* started(DOCS)).id);
        expect((yield* send("/api/v1/scan/example.com")).status).toBe(404);
        expect((yield* send("/api/v2/scans/example.com/report")).status).toBe(404);
      }),
    ),
  );

  it.effect("each endpoint answers 406 to a client that does not accept JSON", () =>
    run(() =>
      Effect.gen(function* () {
        const response = yield* send("/api/v2/page-scans/latest", {
          headers: { accept: "text/html" },
        });
        expect(response.status).toBe(406);
      }),
    ),
  );

  it.effect("with the flag off, each endpoint answers as an unknown path and stores nothing", () =>
    run(({ recorder }) =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completePageScan(id);
        const units = recorder.counters.size;
        const query = `?url=${encodeURIComponent(DOCS)}`;
        const answers = [
          yield* post('{"url":"https://example.com/new"}', false),
          yield* send(`/api/v2/page-scans/${id}`, {}, false),
          yield* send(`/api/v2/page-scans/latest${query}`, {}, false),
        ];
        const unknown = yield* send("/api/v2/unknown", {}, false);
        for (const { body, status } of answers) {
          expect(status).toBe(404);
          expect(body).toEqual({
            ...(typeof unknown.body === "object" ? unknown.body : {}),
            instance: expect.any(String),
          });
        }
        const targets = yield* (yield* PageScanning).targetsByDomain("example.com", "/new");
        expect(targets).toEqual([]);
        expect(recorder.counters.size).toBe(units);
      }),
    ),
  );

  it.effect("only the document of a Worker with page scans lists the endpoints", () =>
    run(() =>
      Effect.gen(function* () {
        const off = yield* send("/openapi.json", {}, false);
        const on = yield* send("/openapi.json");
        expect(off.body).toEqual(contractDocument(false));
        expect(on.body).toEqual(contractDocument(true));
        // A client that has the document without page scans gets the new one.
        const etag = off.headers.get("etag") ?? "";
        const headers = { "if-none-match": etag };
        expect((yield* send("/openapi.json", { headers }, false)).status).toBe(304);
        expect((yield* send("/openapi.json", { headers })).status).toBe(200);
        expect(off.body).not.toHaveProperty(["paths", "/api/v2/page-scans"]);
      }),
    ),
  );
});
