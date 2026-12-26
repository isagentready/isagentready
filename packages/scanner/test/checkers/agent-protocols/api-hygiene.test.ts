import { describe, expect, it } from "@effect/vitest";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Rec from "effect/Record";
import {
  apiBase,
  apiHygiene,
  docsDiscoverability,
  docsLinkUrl,
  errorResponses,
  rateLimitHeaders,
} from "../../../src/checkers/agent-protocols/api-hygiene.ts";
import type { JsonObject } from "../../../src/checkers/agent-protocols/module.ts";
import { rateLimitHeaderSubset } from "../../../src/checkers/agent-protocols/support.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { InvalidJson, TransportError } from "../../../src/fetch-errors.ts";
import type { FetcherOperation, JsonResponse } from "../../../src/fetcher.ts";
import { parseDocument } from "../../../src/html/parser.ts";
import type { JsonValue } from "../../../src/json.ts";
import { Nondeterminism, defaultNondeterminism } from "../../../src/nondeterminism.ts";
import { reasonCodeParts } from "../../../src/reason-codes.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";
import { checkpointWith, textOf } from "./fixtures.ts";

const base = "https://example.com";
const missingUrl = "https://example.com/api/v1/isagentready-missing-tok";

const specJson: JsonObject = {
  openapi: "3.0.3",
  servers: [{ url: "https://example.com" }],
  paths: {
    "/api/v1/scan": { post: {} },
    "/api/v1/scan/{domain}": { get: {} },
    "/api/v1/rankings": { get: {} },
  },
};

const fixedToken = (token: string) =>
  Effect.provideService(Nondeterminism, {
    ...defaultNondeterminism,
    randomToken: () => Effect.succeed(token),
  });

const probeWith = (
  spec: JsonObject | null,
  response: JsonResponse | InvalidJson | TransportError | undefined,
  options: { readonly token?: string; readonly unsupported?: ReadonlyArray<FetcherOperation> } = {},
): Effect.Effect<Checkpoint> =>
  errorResponses(base, spec).pipe(
    fixedToken(options.token ?? "tok"),
    Effect.provide(
      makeStubFetcher({
        jsonResponse: response === undefined ? {} : { [missingUrl]: response },
        unsupported: options.unsupported ?? [],
      }).layer,
    ),
  );

const observed = (responseHeaders: JsonValue, responseStatus: JsonValue = 200): Checkpoint =>
  checkpointWith({
    id: "4.22",
    evidence: { response_status: responseStatus, response_headers: responseHeaders },
  });

describe("ApiHygiene", () => {
  it("an observed 429 requires valid Retry-After even with valid RateLimit fields", () => {
    const headers = {
      "ratelimit-policy": '"hourly";q=100;w=3600',
      ratelimit: '"hourly";r=0;t=30',
    };
    for (const retryAfter of [null, "later", "-1", "Wed, 99 Oct 2026 99:99:99 GMT"]) {
      const checkpoint = rateLimitHeaders([
        observed(retryAfter === null ? headers : { ...headers, "retry-after": retryAfter }, 429),
      ]);
      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.reason_code).toBe("rate_limit_retry_after_missing_or_invalid");
      expect(checkpoint.observed).toEqual({
        headers: ["ratelimit", "ratelimit-policy"],
        invalid_headers: ["retry-after"],
      });
    }

    for (const retryAfter of ["30", "Wed, 21 Oct 2026 07:28:00 GMT", " 7 "]) {
      const checkpoint = rateLimitHeaders([
        observed({ ...headers, "retry-after": retryAfter }, 429),
      ]);
      expect(checkpoint.status).toBe("pass");
    }
  });

  describe("apiBase", () => {
    it("combines the same-origin server with the common path prefix", () => {
      expect(apiBase(base, specJson)).toEqual({ ok: true, url: "https://example.com/api/v1" });
    });

    it("supports relative server urls and stops the prefix at path parameters", () => {
      const spec = {
        servers: [{ url: "/v2" }],
        paths: { "/{tenant}/items": {}, "/{tenant}/orders": {} },
      };
      expect(apiBase(base, spec)).toEqual({ ok: true, url: "https://example.com/v2" });
    });

    it("ignores root-level outliers such as /health when most paths share a prefix", () => {
      const spec = {
        servers: [{ url: "https://example.com" }],
        paths: {
          "/health": {},
          "/api/v1/scan": {},
          "/api/v1/rankings": {},
          "/api/v2/rankings": {},
        },
      };
      expect(apiBase(base, spec)).toEqual({ ok: true, url: "https://example.com/api" });
    });

    it("keeps the first group in key order when two groups are equal", () => {
      const spec = { paths: { "/b/x": {}, "/b/y": {}, "/a/x": {}, "/a/y": {}, "/": {} } };
      expect(apiBase(base, spec)).toEqual({ ok: true, url: "https://example.com/a" });
      expect(apiBase(base, { paths: { "/": {}, "": {}, "/a": {} } })).toEqual({
        ok: true,
        url: "https://example.com",
      });
    });

    it("never lands the probe on a parameterised route", () => {
      expect(
        apiBase(base, {
          servers: [{ url: "https://example.com" }],
          paths: { "/users": {}, "/users/{id}": {} },
        }),
      ).toEqual({ ok: true, url: "https://example.com" });
      expect(
        apiBase(base, { servers: [], paths: { "/api/scan/{domain}": {}, "/api/scan": {} } }),
      ).toEqual({ ok: true, url: "https://example.com/api" });
    });

    it("rejects cross-origin API servers and invalid server URLs", () => {
      expect(apiBase(base, { servers: [{ url: "https://api.other.example" }], paths: {} })).toEqual(
        { ok: false, reason: "cross_origin_api_server" },
      );
      expect(apiBase(base, { servers: [{ url: "https://exa mple.com" }], paths: {} })).toEqual({
        ok: false,
        reason: "invalid_server_url",
      });
    });

    it("trims the server URL and its trailing slashes", () => {
      expect(
        apiBase(base, { servers: [{ url: " https://example.com/v1// " }], paths: { "/x": {} } }),
      ).toEqual({ ok: true, url: "https://example.com/v1/x" });
    });

    it("groups many paths with one first segment", () => {
      const spec: JsonObject = {
        servers: [{ url: base }],
        paths: Rec.fromEntries(Arr.map(Arr.range(1, 20), (index) => [`/api/r${index}`, {}])),
      };
      expect(apiBase(base, spec)).toEqual({ ok: true, url: "https://example.com/api" });
    });

    it("groups many paths with one first segment in linear time", scalingTestOptions, () => {
      const build = (count: number): JsonObject => ({
        servers: [{ url: base }],
        paths: Rec.fromEntries(Arr.map(Arr.range(1, count), (index) => [`/api/r${index}`, {}])),
      });
      expectLinearTime(2_000, build, (spec) => apiBase(base, spec));
    });
  });

  describe("4.22 errorResponses", () => {
    it.effect(
      "passes on a 404 problem-details body and keeps the rate-limit headers as evidence",
      () =>
        Effect.gen(function* () {
          const checkpoint = yield* probeWith(specJson, {
            status: 404,
            final_url: missingUrl,
            headers: {
              "content-type": "application/problem+json",
              "ratelimit-limit": "100",
              "ratelimit-remaining": "99",
              "x-request-id": "abc",
            },
            body: { type: "about:blank", title: "Not found", status: 404 },
          });

          expect(checkpoint.id).toBe("4.22");
          expect(checkpoint.status).toBe("pass");
          expect(checkpoint.score).toBe(10);
          expect(checkpoint.reason_code).toBeNull();
          expect(checkpoint.recommendation).toBeNull();
          expect(checkpoint.evidence).toEqual({
            url: missingUrl,
            response_status: 404,
            reason: null,
            response_headers: { "ratelimit-limit": "100", "ratelimit-remaining": "99" },
          });
          expect(checkpoint.details_bindings).toEqual({
            url: missingUrl,
            http_status: "404",
            reason: "none",
          });
        }),
    );

    it.effect("keeps only URL-safe token characters", () =>
      Effect.gen(function* () {
        const checkpoint = yield* probeWith(specJson, undefined, { token: "t/o+k" });

        expect(checkpoint.evidence?.["url"]).toBe(missingUrl);
      }),
    );

    it.effect("names no HTTP status that the scanner does not know in the plain text", () =>
      Effect.gen(function* () {
        const layer = makeStubFetcher({
          jsonResponse: { [missingUrl]: new InvalidJson({}) },
        }).layer;
        const probe = (texts: "elixir" | "plain") =>
          errorResponses(base, specJson, texts).pipe(fixedToken("tok"), Effect.provide(layer));
        const plain = yield* probe("plain");
        const elixir = yield* probe("elixir");

        expect(plain.details).toBe(
          "The scanner could not read the response to GET %{url} as JSON.",
        );
        expect(elixir.details).toContain("HTTP %{http_status}");
        expect([plain.status, plain.score, plain.reason_code]).toEqual([
          elixir.status,
          elixir.score,
          elixir.reason_code,
        ]);
      }),
    );

    it.effect("does not say that a JSON answer with HTTP 500 is not JSON in the plain text", () =>
      Effect.gen(function* () {
        const layer = makeStubFetcher({
          jsonResponse: {
            [missingUrl]: {
              status: 500,
              headers: { "content-type": "application/json" },
              final_url: missingUrl,
              body: { title: "Error" },
            },
          },
        }).layer;
        const probe = (texts: "elixir" | "plain") =>
          errorResponses(base, specJson, texts).pipe(fixedToken("tok"), Effect.provide(layer));
        const plain = yield* probe("plain");
        const elixir = yield* probe("elixir");

        expect(plain.details).toBe(
          "GET %{url} returned HTTP %{http_status}. The scanner expects a 4xx response with a JSON content type.",
        );
        expect(plain).toEqual({ ...elixir, details: plain.details });
      }),
    );

    it.effect("fails when the API answers with HTML", () =>
      Effect.gen(function* () {
        const checkpoint = yield* probeWith(specJson, new InvalidJson({}));

        expect(checkpoint.evidence?.["response_headers"]).toBeNull();
        expect(checkpoint.status).toBe("fail");
        expect(checkpoint.score).toBe(0);
        expect(checkpoint.reason_code).toBe("api_error_non_json_error");
        expect(checkpoint.details_bindings).toEqual({
          url: missingUrl,
          http_status: "none",
          reason: "non_json_error",
        });
        expect(checkpoint.recommendation).toContain("problem+json");
      }),
    );

    it.effect("fails on a soft 404 inside the API", () =>
      Effect.gen(function* () {
        const checkpoint = yield* probeWith(specJson, {
          status: 200,
          final_url: missingUrl,
          headers: { "content-type": "application/json", "x-ratelimit-limit": "10" },
          body: { data: [] },
        });

        expect(checkpoint.status).toBe("fail");
        expect(checkpoint.details_bindings?.["reason"]).toBe("soft_404_in_api");
        expect(checkpoint.evidence?.["response_headers"]).toEqual({ "x-ratelimit-limit": "10" });
      }),
    );

    it.effect("gives a listed reason code for a soft 404", () =>
      Effect.gen(function* () {
        const checkpoint = yield* probeWith(specJson, {
          status: 200,
          final_url: missingUrl,
          headers: { "content-type": "application/json" },
          body: { data: [] },
        });

        // `reasonSlug` removes the digits. Stored reports and API clients have this code.
        expect(checkpoint.reason_code).toBe("api_error_soft_in_api");
        expect(reasonCodeParts("api_error_soft_in_api")).toEqual({
          kind: "family",
          family: "api_error",
          cause: "soft_404_in_api",
        });
      }),
    );

    describe("the grade of each answer", () => {
      const structured: JsonValue = { title: "Not found" };
      const unstructured: JsonValue = { data: [] };
      const json = "application/json";
      const html = "text/html";

      it.effect.each<
        readonly [number, string, JsonValue, Checkpoint["status"], number, string | null]
      >([
        [200, json, unstructured, "fail", 0, "api_error_soft_in_api"],
        [200, json, structured, "fail", 0, "api_error_soft_in_api"],
        [200, html, null, "fail", 0, "api_error_soft_in_api"],
        [204, json, null, "fail", 0, "api_error_soft_in_api"],
        [299, json, unstructured, "fail", 0, "api_error_soft_in_api"],
        [301, json, unstructured, "fail", 0, "api_error_non_json_error"],
        [400, json, structured, "partial", 5, "api_error_json_without_error_fields_or_wrong"],
        [404, json, structured, "pass", 10, null],
        [404, json, unstructured, "partial", 5, "api_error_json_without_error_fields_or_wrong"],
        [404, html, structured, "fail", 0, "api_error_non_json_error"],
        [410, json, structured, "pass", 10, null],
        [499, json, structured, "partial", 5, "api_error_json_without_error_fields_or_wrong"],
        [500, json, structured, "fail", 0, "api_error_non_json_error"],
      ])("HTTP %i, %s, %j gives %s with score %i", ([http, type, body, status, score, code]) =>
        Effect.gen(function* () {
          const checkpoint = yield* probeWith(specJson, {
            status: http,
            final_url: missingUrl,
            headers: { "content-type": type },
            body,
          });

          expect([checkpoint.status, checkpoint.score, checkpoint.max_score]).toEqual([
            status,
            score,
            10,
          ]);
          expect(checkpoint.reason_code).toBe(code);
        }),
      );

      it.effect.each([200, 404, 500])(
        "HTTP %i after a redirect to another origin gives fail with score 0",
        (status) =>
          Effect.gen(function* () {
            const checkpoint = yield* probeWith(specJson, {
              status,
              final_url: "https://other.example/x",
              headers: { "content-type": json },
              body: structured,
            });

            expect(checkpoint).toMatchObject({
              status: "fail",
              score: 0,
              max_score: 10,
              reason_code: "api_error_cross_origin_redirect",
            });
          }),
      );

      it.effect("a body that is not JSON gives fail, and a failed request gives skip", () =>
        Effect.gen(function* () {
          expect(yield* probeWith(specJson, new InvalidJson({}))).toMatchObject({
            status: "fail",
            score: 0,
            max_score: 10,
            reason_code: "api_error_non_json_error",
          });
          const failed = yield* probeWith(specJson, new TransportError({ reason: "timeout" }));
          expect(failed).toMatchObject({ status: "skip", score: 0, max_score: 0 });
          expect(failed.reason_code ?? null).toBeNull();
        }),
      );
    });

    it.effect("grades JSON without error fields, other statuses and redirects", () =>
      Effect.gen(function* () {
        const at = (status: number, contentType: string, body: JsonValue, finalUrl = missingUrl) =>
          probeWith(specJson, {
            status,
            final_url: finalUrl,
            headers: { "content-type": contentType },
            body,
          });

        const plainJson = yield* at(404, "application/json", { data: 1 });
        const wrongStatus = yield* at(400, "application/json", { error: "x" });
        const gone = yield* at(410, "application/vnd.api+json", { errors: [] });
        const serverError = yield* at(500, "application/json", { error: "x" });
        const html = yield* at(404, "text/html", { title: "x" });
        const redirected = yield* at(
          404,
          "application/json",
          { title: "x" },
          "https://other.example/x",
        );

        expect(plainJson.status).toBe("partial");
        expect(plainJson.score).toBe(5);
        expect(plainJson.reason_code).toBe("api_error_json_without_error_fields_or_wrong");
        expect(wrongStatus.status).toBe("partial");
        expect(gone.status).toBe("pass");
        expect(serverError.reason_code).toBe("api_error_non_json_error");
        expect(html.reason_code).toBe("api_error_non_json_error");
        expect(redirected.reason_code).toBe("api_error_cross_origin_redirect");
      }),
    );

    it.effect("skips without an OpenAPI document", () =>
      Effect.gen(function* () {
        const checkpoint = yield* probeWith(null, undefined);

        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.max_score).toBe(0);
        expect(checkpoint.details_bindings).toEqual({ skip_reason: "openapi_not_discovered" });
        expect(checkpoint.evidence).toEqual({ skip_reason: "openapi_not_discovered" });
      }),
    );

    it.effect("skips on a cross-origin server and without response metadata", () =>
      Effect.gen(function* () {
        const crossOrigin = yield* probeWith(
          { servers: [{ url: "https://api.other.example" }], paths: {} },
          undefined,
        );
        const unsupported = yield* probeWith(specJson, undefined, {
          unsupported: ["fetchJsonResponse"],
        });

        expect(crossOrigin.evidence).toEqual({ skip_reason: "cross_origin_api_server" });
        expect(unsupported.evidence).toEqual({ skip_reason: "unsupported_fetcher_operation" });
      }),
    );

    it.effect("skips a failed request and keeps the probe URL", () =>
      Effect.gen(function* () {
        const checkpoint = yield* probeWith(specJson, new TransportError({ reason: "timeout" }));

        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.details_bindings).toEqual({
          skip_reason: "request_failed:%Req.TransportError{reason: :timeout}",
        });
        expect(checkpoint.evidence).toEqual({ url: missingUrl });
      }),
    );

    it.effect("dies on a paths value that is not a map, as Map.keys/1 raises", () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(probeWith({ paths: [] }, undefined));

        expect(Exit.isFailure(exit)).toBe(true);
      }),
    );
  });

  describe("4.23 rateLimitHeaders", () => {
    it("takes the status from the bindings when the evidence status is false", () => {
      const checkpoint = rateLimitHeaders([
        checkpointWith({
          id: "4.22",
          evidence: {
            response_status: false,
            response_headers: { ratelimit: '"hourly";r=0;t=1800' },
          },
          details_bindings: { response_status: 429 },
        }),
      ]);
      expect(checkpoint).toMatchObject({ status: "fail", reason_code: expect.any(String) });
      expect(checkpoint.evidence?.["observations"]).toMatchObject([{ response_status: 429 }]);
    });

    it("passes only parsed current RateLimit structured fields", () => {
      const checkpoint = rateLimitHeaders([
        checkpointWith({ id: "4.19", evidence: { response_headers: {} } }),
        observed({
          authorization: "Bearer do-not-copy",
          "ratelimit-policy": '"hourly";q=100;w=3600',
          ratelimit: '"hourly";r=42;t=1800',
        }),
      ]);

      expect(checkpoint.id).toBe("4.23");
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.details).toBe("Live API responses carry RateLimit headers (%{found}).");
      expect(checkpoint.reason_code).toBeNull();
      expect(checkpoint.details_bindings).toEqual({ found: "ratelimit, ratelimit-policy" });
      expect(checkpoint.evidence?.["observations"]).toEqual([
        {
          response_status: 200,
          fields: [
            {
              header: "ratelimit",
              valid: true,
              policies: [
                { policy: "hourly", remaining: 42, reset_seconds: 1800, partitioned: false },
              ],
            },
            {
              header: "ratelimit-policy",
              valid: true,
              policies: [
                { policy: "hourly", quota: 100, window_seconds: 3600, partitioned: false },
              ],
            },
          ],
        },
      ]);
    });

    it("reads the response status from the 4.19 details bindings", () => {
      const checkpoint = rateLimitHeaders([
        checkpointWith({
          id: "4.19",
          details_bindings: { response_status: 429 },
          evidence: { response_headers: { "retry-after": "5" } },
        }),
      ]);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("rate_limit_headers_legacy_only");
      expect(checkpoint.evidence?.["observations"]).toEqual([
        { response_status: 429, fields: [{ header: "retry-after", valid: true }] },
      ]);
    });

    it("rejects malformed current structured fields instead of passing on key presence", () => {
      const checkpoint = rateLimitHeaders([
        observed({ "ratelimit-policy": "hourly;q=100;w=0", ratelimit: '"hourly";r=-1' }),
      ]);

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.reason_code).toBe("rate_limit_headers_invalid");
      expect(checkpoint.evidence?.["invalid_headers"]).toEqual(["ratelimit", "ratelimit-policy"]);
      expect(checkpoint.evidence?.["observations"]).toEqual([
        {
          response_status: 200,
          fields: [
            { header: "ratelimit", valid: false },
            { header: "ratelimit-policy", valid: false },
          ],
        },
      ]);
    });

    it("is partial on a mix of valid and malformed fields", () => {
      const checkpoint = rateLimitHeaders([
        observed({ ratelimit: '"h";r=1' }),
        observed({ "ratelimit-policy": '"h";q=1.5', ratelimit: '"";r=1' }),
      ]);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(3);
      expect(checkpoint.reason_code).toBe("rate_limit_headers_mixed");
      expect(checkpoint.observed).toEqual({
        headers: ["ratelimit"],
        invalid_headers: ["ratelimit", "ratelimit-policy"],
      });
    });

    it("validates an allowlisted qu parameter after evidence redaction", () => {
      const checkpoint = rateLimitHeaders([
        observed(rateLimitHeaderSubset({ "ratelimit-policy": '"hourly";q=100;qu=?1' })),
      ]);

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.evidence?.["invalid_headers"]).toEqual(["ratelimit-policy"]);
    });

    it("uses the last duplicate parameter as required by Structured Fields", () => {
      const valid = rateLimitHeaders([observed({ "ratelimit-policy": '"hourly";q=-1;q=100' })]);
      const invalid = rateLimitHeaders([observed({ "ratelimit-policy": '"hourly";q=100;q=-1' })]);

      expect(valid.status).toBe("pass");
      expect(invalid.status).toBe("fail");
      expect(invalid.evidence?.["invalid_headers"]).toEqual(["ratelimit-policy"]);
    });

    it("bounds allowlisted diagnostic observations", () => {
      const probes = Arr.makeBy(12, (index) =>
        observed({
          authorization: `Bearer secret-${index + 1}`,
          ratelimit: `"policy-${index + 1}";r=1;note="${repeat("x", 700)}"`,
        }),
      );
      const checkpoint = rateLimitHeaders(probes);
      const observations = checkpoint.evidence?.["observations"];

      expect(Arr.isArray(observations) ? observations.length : 0).toBe(8);
      expect(textOf(observations)).not.toContain("Bearer secret");
      expect(textOf(observations)).not.toContain(repeat("x", 100));
    });

    it("persists parsed facts without partition keys or extension values", () => {
      const partitionKey = "c2Vuc2l0aXZlLXVzZXItaWQ=";
      const checkpoint = rateLimitHeaders([
        observed({
          ratelimit: `"per-user";r=1;t=30;pk=:${partitionKey}:;vendor="private-extension"`,
        }),
      ]);
      const snapshot = textOf(checkpoint.evidence ?? undefined);

      expect(snapshot).toContain("per-user");
      expect(snapshot).toContain("partitioned");
      expect(snapshot).not.toContain(partitionKey);
      expect(snapshot).not.toContain("private-extension");
    });

    it("cuts a policy identifier at 128 characters", () => {
      const checkpoint = rateLimitHeaders([observed({ ratelimit: `"${repeat("p", 200)}";r=1` })]);

      expect(checkpoint.evidence?.["observations"]).toEqual([
        {
          response_status: 200,
          fields: [
            {
              header: "ratelimit",
              valid: true,
              policies: [{ policy: repeat("p", 128), remaining: 1, partitioned: false }],
            },
          ],
        },
      ]);
    });

    it("is partial on legacy headers only", () => {
      const checkpoint = rateLimitHeaders([
        observed({
          "ratelimit-limit": "10",
          "ratelimit-remaining": "9",
          "ratelimit-reset": "60",
          "x-rate-limit-limit": "1.5",
        }),
      ]);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(3);
      expect(checkpoint.observed).toEqual({
        headers: ["ratelimit-limit", "ratelimit-remaining", "ratelimit-reset"],
        invalid_headers: [],
      });
      expect(checkpoint.recommendation).not.toContain("every API response");
      expect(checkpoint.recommendation).toContain("guidance is useful");
    });

    it("uses Retry-After only on a 429 response", () => {
      const ignored = rateLimitHeaders([observed({ "retry-after": "60" }, 200)]);
      const relevant = rateLimitHeaders([observed({ "retry-after": "60" }, 429)]);

      expect(ignored.status).toBe("skip");
      expect(ignored.max_score).toBe(0);
      expect(ignored.details_bindings).toEqual({ skip_reason: "optional_headers_not_observed" });
      expect(relevant.status).toBe("partial");
      expect(relevant.score).toBe(3);
    });

    it("skips when live responses carry no optional rate-limit headers", () => {
      const checkpoint = rateLimitHeaders([
        checkpointWith({ id: "4.19", evidence: { response_headers: {} } }),
      ]);

      expect(checkpoint.status).toBe("skip");
      expect(checkpoint.max_score).toBe(0);
    });

    it("skips when no probe produced a response", () => {
      const none = rateLimitHeaders([
        checkpointWith({ id: "4.19", evidence: { skip_reason: "x" } }),
        checkpointWith({ id: "4.22" }),
      ]);
      // A failed probe records nil headers, which is not an observation either.
      const nilHeaders = rateLimitHeaders([observed(null)]);

      expect(none.status).toBe("skip");
      expect(none.max_score).toBe(0);
      expect(none.details_bindings).toEqual({ skip_reason: "no_live_api_response" });
      expect(nilHeaders.status).toBe("skip");
    });
  });

  describe("docsLinkUrl for 4.30", () => {
    it("prefers the HTML docs link over a service-doc Link header", () => {
      const doc = parseDocument('<a href="/en/developers">Developers</a>');
      expect(docsLinkUrl(doc, { link: '</openapi.json>; rel="service-doc"' }, base)).toBe(
        "https://example.com/en/developers",
      );
    });

    it("accepts any link to a docs host of the scanned site", () => {
      const doc = parseDocument(
        '<a href="https://docs.other.example/">Docs</a><a href="https://docs.example.com/development">Bekijk de documentatie</a>',
      );
      expect(docsLinkUrl(doc, {}, base)).toBe("https://docs.example.com/development");
    });

    it("returns only docs links on the scanned site", () => {
      const doc = parseDocument('<a href="https://docs.vendor.example/api/reference">API docs</a>');
      expect(
        docsLinkUrl(
          doc,
          { link: '<https://docs.vendor.example/reference>; rel="service-doc"' },
          base,
        ),
      ).toBeNull();
    });

    it("falls back to the service-doc Link header and to null", () => {
      const doc = parseDocument("<p>no links</p>");
      expect(docsLinkUrl(doc, { link: '</docs>; rel="service-doc"' }, base)).toBe(
        "https://example.com/docs",
      );
      expect(docsLinkUrl(undefined, {}, base)).toBeNull();
    });
  });

  describe("4.24 docsDiscoverability", () => {
    const noLinks = parseDocument("<p>no links</p>");

    it("passes when the home page links to localized developer docs", () => {
      const checkpoint = apiHygiene.docsDiscoverability(
        parseDocument('<a href="/en/developers">Developers</a>'),
        {},
        base,
        true,
        true,
      );

      expect(checkpoint.id).toBe("4.24");
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBeNull();
      expect(checkpoint.evidence).toEqual({
        link: "https://example.com/en/developers",
        source: "html-link",
      });
      expect(checkpoint.details_bindings).toEqual({ link: "https://example.com/en/developers" });
      expect(checkpoint.observed).toEqual({ page_url: base });
    });

    it("prefers a valid RFC 8631 service-doc Link without requiring HTML", () => {
      const checkpoint = docsDiscoverability(
        noLinks,
        {
          link: '<https://docs.vendor.example/reference>; rel="service-doc"; type="application/pdf"',
        },
        base,
        true,
        true,
      );

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.evidence).toEqual({
        link: "https://docs.vendor.example/reference",
        source: "service-doc",
      });
    });

    it("accepts service-doc only when an anchor keeps the scanned context", () => {
      const statusWith = (anchor: string): string =>
        docsDiscoverability(
          noLinks,
          { link: `<https://docs.example.com/reference>; rel="service-doc"; ${anchor}` },
          base,
          true,
          true,
        ).status;

      expect(statusWith('anchor="https://example.com"')).toBe("pass");
      expect(statusWith('anchor="https://other.example/api"')).toBe("fail");
      expect(statusWith('anchor="https://[invalid"')).toBe("fail");
      expect(statusWith('anchor="#foreign-fragment"')).toBe("fail");
      expect(statusWith("anchor")).toBe("fail");
    });

    it("uses only the first duplicate rel parameter", () => {
      const checkpoint = docsDiscoverability(
        noLinks,
        { link: '<https://docs.example.com/reference>; rel="alternate"; rel="service-doc"' },
        base,
        true,
        true,
      );
      expect(checkpoint.status).toBe("fail");
    });

    it("accepts a clear link on an explicitly hosted documentation origin", () => {
      const checkpoint = docsDiscoverability(
        parseDocument('<a href="https://docs.example.com/api/reference">API reference</a>'),
        {},
        base,
        true,
        true,
      );
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.evidence?.["link"]).toBe("https://docs.example.com/api/reference");
    });

    it("passes for a link to the root of a docs host of the scanned site", () => {
      const checkpoint = docsDiscoverability(
        parseDocument('<a href="https://docs.example.com/">Documentatie</a>'),
        {},
        base,
        true,
        true,
      );
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.evidence?.["link"]).toBe("https://docs.example.com/");
    });

    it("accepts clear link text on the same origin and on an api host", () => {
      const statusOf = (html: string): string =>
        docsDiscoverability(parseDocument(html), {}, base, true, true).status;

      expect(statusOf('<a href="/start">Read the API  documentation</a>')).toBe("pass");
      expect(statusOf('<a href="https://api.vendor.example/x">Developer reference</a>')).toBe(
        "pass",
      );
      expect(statusOf('<a href="https://api.vendor.example/x">Open</a>')).toBe("fail");
      expect(statusOf('<a href="mailto:docs@example.com">API docs</a>')).toBe("fail");
    });

    it("rejects incidental API links and homepage strings", () => {
      const checkpoint = docsDiscoverability(
        parseDocument('<p>Our API powers integrations.</p><a href="/api">Open app</a>'),
        {},
        base,
        true,
        true,
      );
      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
    });

    it("fails when an API exists but nothing links to docs", () => {
      const checkpoint = docsDiscoverability(
        parseDocument('<a href="/blog">Blog</a><a href="https://docs.other.example/">x</a>'),
        {},
        base,
        true,
        true,
      );
      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.reason_code).toBe("developer_docs_link_missing");
      expect(checkpoint.recommendation).toContain("/developers");
      expect(checkpoint.evidence).toEqual({ link: null, source: null });
      expect(checkpoint.details_bindings).toEqual({ link: "none" });
    });

    it("skips for sites without an API surface or without a page response", () => {
      const noApi = docsDiscoverability(undefined, {}, base, false, true);
      const noPage = docsDiscoverability(noLinks, {}, base, true, false);

      expect(noApi.status).toBe("skip");
      expect(noApi.max_score).toBe(0);
      expect(noApi.evidence).toEqual({ skip_reason: "no_api_surface_detected" });
      expect(noPage.evidence).toEqual({ skip_reason: "page_response_unavailable" });
    });
  });

  describe("scoring edges", () => {
    it("4.24 fails without a parsed page and without a service-doc link", () => {
      const checkpoint = docsDiscoverability(undefined, {}, base, true, true);

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.reason_code).toBe("developer_docs_link_missing");
    });

    it("4.24 accepts each docs host label of the site and clear text in any case", () => {
      for (const label of ["developer", "developers", "docs", "documentation"]) {
        const checkpoint = docsDiscoverability(
          parseDocument(`<a href="https://${label}.example.com/x">Start</a>`),
          {},
          base,
          true,
          true,
        );
        expect(checkpoint.status, label).toBe("pass");
      }
      expect(
        docsDiscoverability(parseDocument('<a href="/x">API Docs</a>'), {}, base, true, true)
          .status,
      ).toBe("pass");
      expect(
        docsDiscoverability(
          parseDocument('<a href="https://api.example.com/x">x</a>'),
          {},
          base,
          true,
          true,
        ).status,
      ).toBe("fail");
    });

    it.effect("4.22 probes the server root when the spec has no paths", () =>
      Effect.gen(function* () {
        expect(apiBase(base, { servers: [{ url: "https://example.com/v1" }] })).toEqual({
          ok: true,
          url: "https://example.com/v1",
        });
        const checkpoint = yield* probeWith({ openapi: "3.1.0" }, undefined);
        expect(checkpoint.evidence?.["url"]).toBe("https://example.com/isagentready-missing-tok");
      }),
    );

    it.effect("4.22 accepts each error field of a 404 JSON body", () =>
      Effect.gen(function* () {
        for (const key of [
          "title",
          "detail",
          "error",
          "errors",
          "message",
          "code",
          "type",
          "status",
        ]) {
          const checkpoint = yield* probeWith(specJson, {
            status: 404,
            final_url: missingUrl,
            headers: { "content-type": "application/json" },
            body: { [key]: "x" },
          });
          expect(checkpoint.status, key).toBe("pass");
        }
      }),
    );

    it("4.23 marks a partitioned policy and sorts the facts by header", () => {
      const checkpoint = rateLimitHeaders([
        observed({
          "x-ratelimit-limit": "10",
          ratelimit: '"p";r=1;pk=:YQ==:',
          "ratelimit-limit": "10",
          "ratelimit-policy": '"p";q=10',
        }),
      ]);

      expect(checkpoint.evidence?.["observations"]).toEqual([
        {
          response_status: 200,
          fields: [
            {
              header: "ratelimit",
              valid: true,
              policies: [{ policy: "p", remaining: 1, partitioned: true }],
            },
            { header: "ratelimit-limit", valid: true },
            {
              header: "ratelimit-policy",
              valid: true,
              policies: [{ policy: "p", quota: 10, partitioned: false }],
            },
            { header: "x-ratelimit-limit", valid: true },
          ],
        },
      ]);
    });

    it("4.23 rejects a zero window and accepts a positive one", () => {
      expect(rateLimitHeaders([observed({ "ratelimit-policy": '"p";q=1;w=0' })]).status).toBe(
        "fail",
      );
      expect(rateLimitHeaders([observed({ "ratelimit-policy": '"p";q=1;w=1' })]).status).toBe(
        "pass",
      );
    });
  });

  it("4.23 needs a quoted string as the policy identifier", () => {
    const checkpoint = rateLimitHeaders([observed({ ratelimit: "hourly;r=1" })]);

    expect(checkpoint.status).toBe("fail");
    expect(checkpoint.evidence?.["invalid_headers"]).toEqual(["ratelimit"]);
  });
});
