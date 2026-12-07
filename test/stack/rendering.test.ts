/**
 * The rendering unit in local workerd: a report request from the request to
 * the download, a retried render step, an expired token, a hostile scan, and
 * the OG image. The local Browser Rendering binding of Alchemy drives a real
 * headless Chrome on this machine over CDP, the same protocol as Cloudflare.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import Stack from "../../alchemy.run.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";
import { postScan, waitForResult } from "./support/scanClient.ts";

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

/** The container program waits for the start gate of the lane; this file keeps it open. */
const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, websiteUrl };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

class NotCompleted extends Schema.TaggedError<NotCompleted>()("@isagentready/test/NotCompleted", {
  status: Schema.String,
}) {}

const RequestState = Schema.Struct({
  status: Schema.String,
  prints: Schema.Int,
  lastBlockedRequests: Schema.Int,
  report: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      filePath: Schema.String,
      fileSizeBytes: Schema.NullOr(Schema.Int),
      downloadCount: Schema.Int,
      token: Schema.NullOr(Schema.String),
      expiredToken: Schema.NullOr(Schema.String),
    }),
  ),
});

interface Fetched {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly bytes: Uint8Array;
}

const fetchBytes = (request: HttpClientRequest.HttpClientRequest): Effect.Effect<Fetched> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(request);
    return {
      status: response.status,
      headers: response.headers,
      bytes: new Uint8Array(yield* response.arrayBuffer),
    };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    // A redirect is an answer to check, not to follow.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** This helper reads the `/Contents` stream length of each PDF page object. */
const pdfPageStreamLengths = (bytes: Uint8Array): ReadonlyArray<number> => {
  const latin1 = new TextDecoder("latin1").decode(bytes);
  const lengths: Array<number> = [];
  for (const pageObj of Str.matchAll(/\b\d+\s+0\s+obj\b[\s\S]*?\bendobj\b/g)(latin1)) {
    const body = pageObj[0];
    if (!/\/Type\s*\/Page\b(?!s)/.test(body)) {
      continue;
    }
    const ref = /\/Contents\s+(\d+)\s+0\s+R/.exec(body);
    const objectId = ref?.[1];
    if (objectId === undefined) {
      continue;
    }
    const streamObj = new RegExp(`\\b${objectId}\\s+0\\s+obj\\b[\\s\\S]*?\\bendobj\\b`).exec(
      latin1,
    );
    const len = streamObj === null ? null : /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(streamObj[0]);
    lengths.push(len?.[1] === undefined ? 0 : Number(len[1]));
  }
  return lengths;
};

/** A direct call to an internal endpoint of the API Worker, with the secret of the lane. */
const internalFetch = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.flatMap(internalHeaders, (headers) =>
    fetchBytes(HttpClientRequest.setHeaders(request, headers)),
  );

const createRequest = (apiUrl: string, scanId: string, locale: "en" | "nl") =>
  Effect.gen(function* () {
    const response = yield* internalFetch(
      HttpClientRequest.post(`${apiUrl}/internal/test/report-requests`).pipe(
        HttpClientRequest.setBody(
          HttpBody.jsonUnsafe({ scanId, email: "owner@example.org", locale }),
        ),
      ),
    );
    expect(response.status).toBe(200);
    const body = yield* Schema.decodeEffect(
      Schema.fromJsonString(Schema.Struct({ requestId: Schema.String })),
    )(text(response.bytes)).pipe(Effect.orDie);
    return body.requestId;
  });

const requestState = (apiUrl: string, requestId: string) =>
  Effect.flatMap(
    internalFetch(HttpClientRequest.get(`${apiUrl}/internal/test/report-requests/${requestId}`)),
    (response) =>
      Schema.decodeEffect(Schema.fromJsonString(RequestState))(text(response.bytes)).pipe(
        Effect.orDie,
      ),
  );

/** Polls the request until its report exists. */
const waitForReport = (apiUrl: string, requestId: string) =>
  requestState(apiUrl, requestId).pipe(
    Effect.filterOrFail(
      (state) => state.status === "completed" && state.report !== null,
      (state) => new NotCompleted({ status: state.status }),
    ),
    Effect.retry({ schedule: Schedule.spaced("1 second"), times: 180 }),
    Effect.orDie,
  );

/** A completed scan of a fixture site. */
const scanOf = (apiUrl: string, url: string, domain: string) =>
  Effect.gen(function* () {
    const created = yield* postScan(apiUrl, url);
    expect([202, 200]).toContain(created.status);
    const result = yield* waitForResult(apiUrl, domain);
    expect(result.body["status"]).toBe("completed");
    const id = result.body["id"];
    return typeof id === "string" ? id : "";
  });

test(
  "a report request runs from the request to the download, with one retried render step",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    const scanId = yield* scanOf(apiUrl, "http://ready.fixture.test/", "ready.fixture.test");
    const requestId = yield* createRequest(apiUrl, scanId, "nl");
    const state = yield* waitForReport(apiUrl, requestId);
    // RENDERING_TEST_FAIL_FIRST_PRINT fails the first print: the step ran again.
    expect(state.prints).toBe(2);
    expect(state.lastBlockedRequests).toBe(0);
    expect(state.report?.filePath).toMatch(/^reports\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.pdf$/);
    const token = state.report?.token ?? "";

    const download = yield* fetchBytes(HttpClientRequest.get(`${websiteUrl}/nl/reports/${token}`));
    expect(download.status).toBe(200);
    expect(download.headers["content-type"]).toBe("application/pdf");
    expect(download.headers["cache-control"]).toBe("private, no-store");
    expect(Str.startsWith("%PDF-")(text(download.bytes.slice(0, 5)))).toBe(true);
    expect(download.bytes.length).toBe(state.report?.fileSizeBytes);
    // Every printed page must hold real content: a footer-only blank page is ~576 bytes.
    const pageStreams = pdfPageStreamLengths(download.bytes);
    expect(pageStreams.length).toBeGreaterThanOrEqual(4);
    expect(pageStreams.length).toBeLessThanOrEqual(10);
    for (const length of pageStreams) {
      expect(length).toBeGreaterThan(1_500);
    }
    expect((yield* requestState(apiUrl, requestId)).report?.downloadCount).toBe(1);

    // A second start of the same request is the same run: no second render.
    yield* internalFetch(
      HttpClientRequest.post(`${apiUrl}/internal/test/report-requests/${requestId}/start`),
    );
    yield* Effect.sleep("3 seconds");
    const after = yield* requestState(apiUrl, requestId);
    expect(after.prints).toBe(2);
    expect(after.report?.id).toBe(state.report?.id);
  }),
  { timeout: 600_000 },
);

test(
  "an expired or a forged token gets no PDF",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    const scanId = yield* scanOf(apiUrl, "http://site-901.fixture.test/", "site-901.fixture.test");
    const requestId = yield* createRequest(apiUrl, scanId, "en");
    const state = yield* waitForReport(apiUrl, requestId);
    const expired = yield* fetchBytes(
      HttpClientRequest.get(`${websiteUrl}/en/reports/${state.report?.expiredToken ?? ""}`),
    );
    expect(expired.status).toBe(410);
    expect(text(expired.bytes)).toContain("Invalid or expired download link.");
    const token = state.report?.token ?? "";
    const forged = `${Str.slice(0, -3)(token)}${Str.endsWith("AAA")(token) ? "BBB" : "AAA"}`;
    const refused = yield* fetchBytes(HttpClientRequest.get(`${websiteUrl}/en/reports/${forged}`));
    expect(refused.status).toBe(404);
    expect(refused.headers["content-type"]).toContain("text/html");
    expect(text(refused.bytes)).not.toContain(forged);
    // The message page has the site stylesheet of the build and no script.
    expect(text(refused.bytes)).toMatch(/<link rel="stylesheet" href="\/assets\/[^"]+\.css">/);
    expect(text(refused.bytes)).not.toContain("<script");
  }),
  { timeout: 600_000 },
);

test(
  "a hostile site renders to a PDF and an OG image without a request of the page",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const scanId = yield* scanOf(
      apiUrl,
      "http://hostile-report.fixture.test/",
      "hostile-report.fixture.test",
    );
    const requestId = yield* createRequest(apiUrl, scanId, "en");
    const state = yield* waitForReport(apiUrl, requestId);
    expect(state.lastBlockedRequests).toBe(0);
    const og = yield* fetchBytes(
      HttpClientRequest.get(`${apiUrl}/og/scan/hostile-report.fixture.test`),
    );
    expect(og.status).toBe(200);
    expect(og.headers["content-type"]).toBe("image/png");
  }),
  { timeout: 600_000 },
);

test(
  "the OG image renders one time, then comes from storage with its cache rules",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    yield* scanOf(apiUrl, "http://site-902.fixture.test/", "site-902.fixture.test");
    const first = yield* fetchBytes(
      HttpClientRequest.get(`${apiUrl}/og/scan/site-902.fixture.test`),
    );
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe("public, max-age=300");
    const etag = first.headers["etag"] ?? "";
    expect(etag).toMatch(/^"og-v\d+-[0-9a-f-]{36}"$/);
    const second = yield* fetchBytes(
      HttpClientRequest.get(`${apiUrl}/og/scan/site-902.fixture.test`),
    );
    expect(second.bytes).toEqual(first.bytes);
    const revalidated = yield* fetchBytes(
      HttpClientRequest.get(`${apiUrl}/og/scan/site-902.fixture.test`).pipe(
        HttpClientRequest.setHeader("if-none-match", etag),
      ),
    );
    expect(revalidated.status).toBe(304);
    const unknown = yield* fetchBytes(
      HttpClientRequest.get(`${apiUrl}/og/scan/unknown.fixture.test`),
    );
    expect(unknown.status).toBe(302);
    expect(unknown.headers["location"]).toBe("/images/og-default.png");
  }),
  { timeout: 600_000 },
);
