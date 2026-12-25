/** Port of `test/isagentready/scanning/checkers/security_checker_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { CorsProbe } from "../../src/fetcher.ts";
import { TransportError } from "../../src/fetch-errors.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import {
  securityCheckpoint as checkpoint,
  comparisonOrigin,
  corsFetcher,
  corsMetadata,
  corsResult,
  emptyFetchResult,
  fullFetchResult,
  fullHeaders,
  html,
  markdown,
  preflightFor,
  probeOrigin,
  securityDetails as resolvedDetails,
  runSecurity,
  runSecurityWith,
  securityInput,
} from "./security-support.ts";

const oauthServer = "https://example.com/.well-known/oauth-authorization-server";
const protectedResource = "https://example.com/.well-known/oauth-protected-resource";
const authMd = "https://example.com/auth.md";

const completeOauth = {
  issuer: "https://example.com",
  authorization_endpoint: "https://example.com/oauth/authorize",
  token_endpoint: "https://example.com/oauth/token",
};

const authOkFetcher = () => makeStubFetcher({ json: { [oauthServer]: completeOauth } });
const partialOauthFetcher = () =>
  makeStubFetcher({ json: { [oauthServer]: { issuer: "https://example.com" } } });
const invalidOauthFetcher = () =>
  makeStubFetcher({
    json: {
      [oauthServer]: { issuer: null, authorization_endpoint: "", token_endpoint: "not a url" },
    },
  });
const protectedResourceFetcher = () =>
  makeStubFetcher({
    json: {
      [protectedResource]: {
        resource: "https://api.example.com",
        authorization_servers: ["https://example.com"],
      },
    },
  });
const authReadyFetcher = () =>
  makeStubFetcher({
    text: {
      [authMd]: markdown(
        "# Authentication\n\nUse OAuth authorization code with PKCE S256. Request narrow scopes and use bearer tokens only for the requested task.",
      ),
    },
    json: {
      [oauthServer]: {
        ...completeOauth,
        grant_types_supported: ["authorization_code"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["read:items", "write:items"],
      },
      [protectedResource]: {
        resource: "https://api.example.com",
        authorization_servers: ["https://example.com"],
        scopes_supported: ["read:items"],
      },
    },
  });
const authMdOnlyFetcher = () =>
  makeStubFetcher({
    text: {
      [authMd]: markdown(
        "# Authentication\n\nThe docs need no account. The paid product on another site uses an API key as a bearer token.",
      ),
    },
  });
const malformedAuthReadyFetcher = () =>
  makeStubFetcher({
    text: {
      [authMd]: markdown(
        "# Authentication\n\nUse OAuth bearer tokens for API access. Request only the minimum token scope required for the current task.",
      ),
    },
    json: {
      [oauthServer]: {
        issuer: "https://example.com",
        grant_types_supported: "authorization_code",
        code_challenge_methods_supported: "S256",
        scopes_supported: "read:items",
      },
    },
  });
const apiKeyFetcher = (docs: string, oauth?: typeof completeOauth) =>
  makeStubFetcher({
    text: { [authMd]: markdown(docs) },
    json: oauth === undefined ? {} : { [oauthServer]: oauth },
  });

const apiKeyDocs =
  "# Authentication\n\nCreate an API key in the [dashboard](/settings/api-keys).\n\n## Scopes\n- `read:items`: Read your items.\n- `write:items`: Create items.\n\nSend your API key in the Authorization header.";

describe("check/4 with all headers present", () => {
  const result = () => runSecurity(securityInput({ headers: fullHeaders }));

  it.effect("returns the security category with 12 checkpoints", () =>
    Effect.gen(function* () {
      const output = yield* result();
      expect(output.category).toBe("security");
      expect(output.checkpoints).toHaveLength(12);
    }),
  );

  it.effect("all checkpoints pass or skip", () =>
    Effect.gen(function* () {
      for (const item of (yield* result()).checkpoints) {
        expect(["pass", "skip"], `${item.id} ${item.status}`).toContain(item.status);
      }
    }),
  );

  it.effect("checkpoint ids are 5.1, 5.3-5.7, 5.9-5.14 in order", () =>
    Effect.gen(function* () {
      expect(Arr.map((yield* result()).checkpoints, (item) => item.id)).toEqual([
        "5.1",
        "5.3",
        "5.4",
        "5.5",
        "5.6",
        "5.7",
        "5.9",
        "5.10",
        "5.11",
        "5.12",
        "5.13",
        "5.14",
      ]);
    }),
  );
});

describe("check/4 with no headers", () => {
  const result = () => runSecurity(securityInput({ fetchResult: emptyFetchResult }));

  it.effect("scores 0 with 6 failures, and CORS skips without a verified API endpoint", () =>
    Effect.gen(function* () {
      const output = yield* result();
      expect(output.score).toBe(0);
      expect(Arr.filter(output.checkpoints, (item) => item.status === "fail")).toHaveLength(6);
      const cors = checkpoint(output, "5.7");
      expect(cors.status).toBe("skip");
      expect(cors.max_score).toBe(0);
    }),
  );
});

describe("check/3 (default fetch result)", () => {
  it.effect("scores 65 of 65 with every header and no conditional surface", () =>
    Effect.gen(function* () {
      const output = yield* runSecurity(securityInput({ headers: fullHeaders }));
      expect(output.max_score).toBe(65);
      expect(output.score).toBe(65);
    }),
  );
});

describe("5.1 HTTPS", () => {
  it.effect("passes with HTTPS and a valid certificate", () =>
    Effect.gen(function* () {
      const item = checkpoint(yield* runSecurity(securityInput()), "5.1");
      expect([item.status, item.score]).toEqual(["pass", 10]);
    }),
  );

  it.effect("is partial with HTTPS and an invalid certificate", () =>
    Effect.gen(function* () {
      const input = securityInput({ fetchResult: { ...fullFetchResult, ssl_valid: false } });
      const item = checkpoint(yield* runSecurity(input), "5.1");
      expect([item.status, item.score, item.reason_code]).toEqual([
        "partial",
        4,
        "https_certificate_invalid",
      ]);
      expect(item.observed).toEqual({ https: true, ssl_valid: false });
      expect(item.recommendation).not.toBeNull();
      expect(item.code_example).toContain("sudo certbot --nginx -d example.com -d www.example.com");
    }),
  );

  it.effect("fails over HTTP", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* runSecurity(securityInput({ fetchResult: emptyFetchResult })),
        "5.1",
      );
      expect([item.status, item.score, item.reason_code]).toEqual(["fail", 0, "https_missing"]);
      expect(item.recommendation).not.toBeNull();
    }),
  );
});

const headerCheckpoint = (headers: Record<string, string>, id: string) =>
  Effect.map(runSecurity(securityInput({ headers })), (result) => checkpoint(result, id));

describe("5.3 HSTS", () => {
  it.effect("passes with max-age of one year and includeSubDomains", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "strict-transport-security": "max-age=31536000; includeSubDomains" },
        "5.3",
      );
      expect([item.status, item.score]).toEqual(["pass", 20]);
      expect(item.details_bindings).toEqual({ max_age: "31536000" });
    }),
  );

  it.effect("passes with max-age above one year and mentions includeSubDomains", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "strict-transport-security": "max-age=63072000; includeSubDomains" },
        "5.3",
      );
      expect([item.status, item.score]).toEqual(["pass", 20]);
      expect(item.details).toContain("includeSubDomains");
    }),
  );

  it.effect("is partial with enough max-age but no includeSubDomains", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "strict-transport-security": "max-age=31536000" },
        "5.3",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "partial",
        16,
        "hsts_subdomains_missing",
      ]);
      expect(item.observed).toEqual({ max_age: 31_536_000, include_subdomains: false });
    }),
  );

  it.effect("is partial with a low max-age", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "strict-transport-security": "max-age=86400; includeSubDomains" },
        "5.3",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "partial",
        10,
        "hsts_max_age_short",
      ]);
      expect(item.observed).toEqual({ max_age: 86_400, include_subdomains: true });
    }),
  );

  it.effect("fails with max-age=0", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({ "strict-transport-security": "max-age=0" }, "5.3");
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "hsts_max_age_invalid",
      ]);
      expect(item.observed).toEqual({ value: "max-age=0" });
    }),
  );

  it.effect("fails when the header is missing and mentions the preload list", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.3");
      expect([item.status, item.score, item.reason_code]).toEqual(["fail", 0, "hsts_missing"]);
      expect(item.details).toMatch(/not set/);
      expect(item.details).toMatch(/preload/);
    }),
  );

  it.effect("gives an example without preload, which hstspreload.org does not recommend", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.3");
      expect(item.code_example).toContain('"max-age=31536000; includeSubDomains"');
      expect(item.code_example).not.toContain("includeSubDomains; preload");
    }),
  );

  it.effect("tells a domain on the preload list to keep the preload directive", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.3");
      expect(item.recommendation).toContain("keep the preload directive");
      expect(item.code_example).toContain('keeps "; preload"');
    }),
  );

  it.effect("mentions includeSubDomains with preload", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "strict-transport-security": "max-age=31536000; includeSubDomains; preload" },
        "5.3",
      );
      expect(item.details).toContain("includeSubDomains");
    }),
  );
});

describe("5.4 Content-Security-Policy", () => {
  it.effect("passes with meaningful directives", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "content-security-policy": "default-src 'self'; script-src 'self'" },
        "5.4",
      );
      expect([item.status, item.score]).toEqual(["pass", 15]);
    }),
  );

  it.effect("is partial with only upgrade-insecure-requests", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "content-security-policy": "upgrade-insecure-requests" },
        "5.4",
      );
      expect([item.status, item.score, item.reason_code]).toEqual(["partial", 5, "csp_trivial"]);
      expect(item.details_bindings).toEqual({ value: "upgrade-insecure-requests" });
    }),
  );

  it.effect("passes when upgrade-insecure-requests comes with other directives", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "content-security-policy": "upgrade-insecure-requests; default-src 'self'" },
        "5.4",
      );
      expect([item.status, item.score]).toEqual(["pass", 15]);
    }),
  );

  it.effect("fails when the header is missing", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.4");
      expect([item.status, item.score, item.reason_code]).toEqual(["fail", 0, "csp_missing"]);
    }),
  );
});

describe("5.5 X-Content-Type-Options", () => {
  it.effect("passes with nosniff", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({ "x-content-type-options": "nosniff" }, "5.5");
      expect([item.status, item.score]).toEqual(["pass", 5]);
    }),
  );

  it.effect("fails with another value", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({ "x-content-type-options": "something-else" }, "5.5");
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "x_content_type_options_invalid",
      ]);
      expect(item.details_bindings).toEqual({ other: "something-else" });
    }),
  );

  it.effect("fails when the header is missing", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.5");
      expect([item.status, item.reason_code]).toEqual(["fail", "x_content_type_options_missing"]);
    }),
  );
});

describe("5.6 Frame protection", () => {
  it.effect("passes with X-Frame-Options DENY or SAMEORIGIN", () =>
    Effect.gen(function* () {
      for (const value of ["DENY", "SAMEORIGIN"]) {
        const item = yield* headerCheckpoint({ "x-frame-options": value }, "5.6");
        expect([item.status, item.score]).toEqual(["pass", 5]);
        expect(item.details_bindings).toEqual({ xfo: value });
      }
    }),
  );

  it.effect("passes with CSP frame-ancestors", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "content-security-policy": "frame-ancestors 'self'" },
        "5.6",
      );
      expect([item.status, item.score, item.details]).toEqual([
        "pass",
        5,
        "CSP frame-ancestors directive is set.",
      ]);
    }),
  );

  it.effect("passes with both headers and says so", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'" },
        "5.6",
      );
      expect([item.status, item.score]).toEqual(["pass", 5]);
      expect(item.details).toContain("Both");
    }),
  );

  it.effect("fails when neither header is present", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.6");
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "frame_protection_missing",
      ]);
    }),
  );

  it.effect("fails with an invalid X-Frame-Options value", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({ "x-frame-options": "ALLOWALL" }, "5.6");
      expect([item.status, item.score]).toEqual(["fail", 0]);
    }),
  );
});

describe("5.7 CORS configuration", () => {
  const publicProbe = (origin: string): CorsProbe => ({
    response: corsMetadata(200, { "access-control-allow-origin": "*" }),
    preflight: preflightFor(origin),
  });

  it.effect("skips an ordinary website regardless of homepage headers", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint(
        { "access-control-allow-origin": "https://trusted.example.com" },
        "5.7",
      );
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
      expect(item.evidence).toEqual({ skip_reason: "no_api_surface_detected" });
    }),
  );

  it.effect("passes wildcard CORS for a credential-free public API", () =>
    Effect.gen(function* () {
      const item = checkpoint(yield* corsResult(publicProbe), "5.7");
      expect([item.status, item.score, item.max_score, item.reason_code]).toEqual([
        "pass",
        10,
        10,
        null,
      ]);
      expect(item.details_bindings).toEqual({ reason: "none" });
      expect(item.evidence).toEqual({
        endpoint: "https://example.com/api/items",
        reason: null,
        response_headers: { "access-control-allow-origin": "*" },
        preflight_headers: {
          "access-control-allow-origin": probeOrigin,
          "access-control-allow-methods": "GET",
          "access-control-allow-headers": "content-type",
        },
        preflight_status: 204,
      });
      expect(item.code_example).toContain("Access-Control-Allow-Origin: https://example.com");
    }),
  );

  it.effect("fails wildcard CORS combined with credentials", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, {
            "access-control-allow-origin": "*",
            "access-control-allow-credentials": "true",
          }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "cors_origin_not_permitted",
      ]);
      expect(item.details_bindings).toEqual({ reason: "origin_not_permitted" });
    }),
  );

  it.effect("fails a dynamically reflected origin without Vary Origin", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, { "access-control-allow-origin": origin }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "cors_missing_vary_origin",
      ]);
    }),
  );

  it.effect("accepts a proven static origin without Vary Origin", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, { "access-control-allow-origin": probeOrigin }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect([item.status, item.score]).toEqual(["pass", 10]);
    }),
  );

  it.effect("skips when the comparison-origin preflight is rejected", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) =>
          origin === probeOrigin
            ? {
                response: corsMetadata(200, { "access-control-allow-origin": probeOrigin }),
                preflight: preflightFor(probeOrigin),
              }
            : { response: null, preflight: corsMetadata(403, {}) },
        ),
        "5.7",
      );
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
      expect(item.evidence).toEqual({ skip_reason: "origin_behavior_unavailable" });
    }),
  );

  it.effect("requires Vary when a successful comparison omits ACAO", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(
            200,
            origin === probeOrigin ? { "access-control-allow-origin": origin } : {},
          ),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect(item.status).toBe("fail");
      expect(item.evidence?.["reason"]).toBe("missing_vary_origin");
    }),
  );

  it.effect("accepts Vary wildcard for a dynamically selected origin", () =>
    Effect.gen(function* () {
      const fetcher = corsFetcher((origin) => ({
        response: corsMetadata(200, { "access-control-allow-origin": origin, vary: "*" }),
        preflight: preflightFor(origin),
      }));
      const result = yield* runSecurityWith(
        securityInput({
          surfaces: ["website", "api"],
          apiEndpoint: "https://example.com/api/items",
        }),
        fetcher.layer,
      );
      const item = checkpoint(result, "5.7");
      expect([item.status, item.score]).toEqual(["pass", 10]);
      // Vary covers Origin, so no comparison probe runs.
      expect(fetcher.origins).toEqual([probeOrigin]);
    }),
  );

  it.effect("skips when a second probe cannot establish static or dynamic behavior", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) =>
          origin === probeOrigin
            ? {
                response: corsMetadata(200, { "access-control-allow-origin": probeOrigin }),
                preflight: preflightFor(probeOrigin),
              }
            : new TransportError({ reason: "timeout" }),
        ),
        "5.7",
      );
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
      expect(item.evidence).toEqual({ skip_reason: "origin_behavior_unavailable" });
    }),
  );

  it.effect("skips a transient API response instead of failing CORS", () =>
    Effect.gen(function* () {
      // The Elixir fixture has no preflight. The fetcher type always has one; the response
      // status decides before the preflight, so the result is the same.
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(503, { "access-control-allow-origin": "*" }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
      expect(item.evidence).toEqual({ skip_reason: "api_response_unavailable" });
    }),
  );

  it.effect("requires the preflight to permit the requested method and headers", () =>
    Effect.gen(function* () {
      const valid = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, {
            "access-control-allow-origin": origin,
            vary: "Accept, Origin",
          }),
          preflight: corsMetadata(204, {
            "access-control-allow-origin": origin,
            "access-control-allow-methods": "GET, POST",
            "access-control-allow-headers": "Content-Type",
            vary: "Origin",
          }),
        })),
        "5.7",
      );
      const invalid = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, { "access-control-allow-origin": origin, vary: "Origin" }),
          preflight: corsMetadata(204, {
            "access-control-allow-origin": origin,
            "access-control-allow-methods": "POST",
            "access-control-allow-headers": "X-Other",
            vary: "Origin",
          }),
        })),
        "5.7",
      );
      expect(valid.status).toBe("pass");
      expect(invalid.status).toBe("fail");
      expect(invalid.evidence?.["reason"]).toBe("preflight_constraints_not_permitted");
    }),
  );

  it.effect("fails when the endpoint rejects the preflight before an actual request", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult(() => ({ response: null, preflight: corsMetadata(403, {}) })),
        "5.7",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "cors_preflight_constraints_not_permitted",
      ]);
      expect(item.evidence?.["reason"]).toBe("preflight_constraints_not_permitted");
      expect(item.evidence?.["response_headers"]).toEqual({});
      expect(item.evidence?.["preflight_status"]).toBe(403);
    }),
  );

  it.effect("skips when the preflight endpoint is transiently unavailable", () =>
    Effect.gen(function* () {
      for (const status of [503, 408, 429, 500, 599]) {
        const item = checkpoint(
          yield* corsResult(() => ({ response: null, preflight: corsMetadata(status, {}) })),
          "5.7",
        );
        expect([item.status, item.max_score], String(status)).toEqual(["skip", 0]);
        expect(item.evidence).toEqual({ skip_reason: "api_response_unavailable" });
      }
    }),
  );

  it.effect("accepts wildcard preflight constraints for a credential-free probe", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult(() => ({
          response: corsMetadata(200, { "access-control-allow-origin": "*" }),
          preflight: corsMetadata(204, {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "*",
            "access-control-allow-headers": "*",
          }),
        })),
        "5.7",
      );
      expect([item.status, item.score]).toEqual(["pass", 10]);
    }),
  );

  it.effect("skips when no verified endpoint or supported live probe exists", () =>
    Effect.gen(function* () {
      const withoutEndpoint = checkpoint(
        yield* runSecurity(securityInput({ surfaces: ["website", "api"] })),
        "5.7",
      );
      const withoutProbe = checkpoint(
        yield* runSecurityWith(
          securityInput({
            surfaces: ["website", "api"],
            apiEndpoint: "https://example.com/api/items",
          }),
          corsFetcher(() => new TransportError({ reason: "timeout" }), { unsupported: true }).layer,
        ),
        "5.7",
      );
      expect([withoutEndpoint.status, withoutEndpoint.max_score]).toEqual(["skip", 0]);
      expect(withoutEndpoint.evidence).toEqual({ skip_reason: "no_verified_api_endpoint" });
      expect([withoutProbe.status, withoutProbe.max_score]).toEqual(["skip", 0]);
      expect(withoutProbe.evidence).toEqual({ skip_reason: "unsupported_fetcher_operation" });
    }),
  );
});

describe("5.9 Referrer-Policy", () => {
  it.effect("passes with a safe policy", () =>
    Effect.gen(function* () {
      for (const value of ["strict-origin-when-cross-origin", "no-referrer"]) {
        const item = yield* headerCheckpoint({ "referrer-policy": value }, "5.9");
        expect([item.status, item.score]).toEqual(["pass", 10]);
        expect(item.details_bindings).toEqual({ value });
      }
    }),
  );

  it.effect("fails with unsafe-url", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({ "referrer-policy": "unsafe-url" }, "5.9");
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "referrer_policy_unsafe_url",
      ]);
      expect(item.details).toContain("unsafe-url");
    }),
  );

  it.effect("fails when the header is missing", () =>
    Effect.gen(function* () {
      const item = yield* headerCheckpoint({}, "5.9");
      expect([item.status, item.reason_code]).toEqual(["fail", "referrer_policy_missing"]);
    }),
  );
});

describe("checkpoint result structure", () => {
  it.effect("every checkpoint has the required fields and a bounded score", () =>
    Effect.gen(function* () {
      const checkpoints = (yield* runSecurity(securityInput({ headers: fullHeaders }))).checkpoints;
      expect(checkpoints.length).toBeGreaterThan(0);
      for (const item of checkpoints) {
        expect(["pass", "partial", "fail", "skip"]).toContain(item.status);
        expect(Number.isInteger(item.score) && Number.isInteger(item.max_score)).toBe(true);
        expect(item.score).toBeGreaterThanOrEqual(0);
        expect(item.score).toBeLessThanOrEqual(item.max_score);
        expect(typeof item.details).toBe("string");
      }
    }),
  );

  it.effect("passing and skipped checkpoints have no recommendation", () =>
    Effect.gen(function* () {
      const checkpoints = (yield* runSecurity(securityInput({ headers: fullHeaders }))).checkpoints;
      expect(checkpoints.length).toBeGreaterThan(0);
      for (const item of checkpoints) {
        expect(item.recommendation ?? null, item.id).toBeNull();
      }
    }),
  );

  it.effect("failing checkpoints have a recommendation", () =>
    Effect.gen(function* () {
      const output = yield* runSecurity(securityInput({ fetchResult: emptyFetchResult }));
      const failing = Arr.filter(output.checkpoints, (entry) => entry.status === "fail");
      expect(failing.length).toBeGreaterThan(0);
      for (const item of failing) {
        expect(item.recommendation, item.id).toBeTypeOf("string");
      }
    }),
  );

  it.effect("all detail strings are in English", () =>
    Effect.gen(function* () {
      const checkpoints = (yield* runSecurity(securityInput({ headers: fullHeaders }))).checkpoints;
      expect(checkpoints.length).toBeGreaterThan(0);
      for (const item of checkpoints) {
        for (const word of ["Geen", "actief", "aanwezig"]) {
          expect(Str.includes(item.details, word), item.id).toBe(false);
        }
      }
    }),
  );
});

describe("score totals", () => {
  it.effect("the base max score is 65 and equals the sum of the checkpoints", () =>
    Effect.gen(function* () {
      const output = yield* runSecurity(securityInput({ fetchResult: emptyFetchResult }));
      expect(output.max_score).toBe(65);
      expect(Arr.reduce(output.checkpoints, 0, (sum, item) => sum + item.max_score)).toBe(65);
    }),
  );

  it.effect("the score never exceeds the max score", () =>
    Effect.gen(function* () {
      const output = yield* runSecurity(securityInput({ headers: fullHeaders }));
      expect(output.score).toBeLessThanOrEqual(output.max_score);
    }),
  );
});

const pageCheckpoint = (
  page: string,
  id: string,
  options: {
    readonly headers?: Record<string, string>;
    readonly stub?: ReturnType<typeof makeStubFetcher>;
  } = {},
) =>
  Effect.map(
    runSecurity(
      securityInput({ html: page, headers: options.headers ?? fullHeaders }),
      options.stub,
    ),
    (result) => checkpoint(result, id),
  );

describe("5.10 tool definition security", () => {
  it.effect("skips without tool definitions", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.10");
      expect([item.status, item.max_score, item.details]).toEqual([
        "skip",
        0,
        "Skipped - no tool definitions found.",
      ]);
    }),
  );

  it.effect("passes with clean tool definitions", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <form toolname="search-products" tooldescription="Search products by keyword">
    <label for="q">Query</label>
    <input id="q" type="text" name="query" toolparamdescription="Search keywords">
  </form>
</body></html>`,
        "5.10",
      );
      expect([item.status, item.score, item.max_score]).toEqual(["pass", 10, 10]);
      expect(item.details_bindings).toEqual({ total: "1" });
      expect(item.observed).toEqual({ tools: 1, issues: [] });
    }),
  );

  it.effect("is partial when a tool description holds sensitive data", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <form toolname="auth" tooldescription="Authenticate with token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9">
    <input type="text" name="user">
  </form>
</body></html>`,
        "5.10",
      );
      expect(["partial", "fail"]).toContain(item.status);
      expect(item.score).toBeLessThan(10);
      expect(resolvedDetails(item)).toMatch(/sensitive data/);
      // 0 (sensitive) + 2 (consistent) + 1 (scope) of 7 gives round(4.29) = 4.
      expect([item.score, item.reason_code]).toEqual([4, "tool_definition_security_issues"]);
    }),
  );

  it.effect("passes with explicit imperative trust annotations", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <script>
    document.modelContext.registerTool({
      name: "search",
      description: "Search products",
      annotations: {readOnlyHint: true, untrustedContentHint: true},
      execute: async () => ({results: []})
    }, {signal: controller.signal});
  </script>
</body></html>`,
        "5.10",
      );
      expect(item.status).toBe("pass");
      expect(item.score).toBe(item.max_score);
    }),
  );

  it.effect(
    "evaluates window.toolManager.registerTool definitions with naturalLanguageProperties for 5.10",
    () =>
      Effect.gen(function* () {
        const item = yield* pageCheckpoint(
          `<html><body>
  <script>
    window.toolManager.registerTool({
      name: "search",
      naturalLanguageProperties: {
        description: "Search products",
        inputSchema: {type: "object"},
        outputSchema: {type: "object"},
        annotations: {
          // read-only tool
          effectHint: "none",
          outputTrustHint: "trusted"
        }
      },
      execute: async () => ({results: []})
    }, {exposedToOrigins: ["https://app.example"], signal: controller.signal});
  </script>
</body></html>`,
          "5.10",
        );
        expect(item.status).toBe("pass");
        expect(item.score).toBe(item.max_score);
      }),
  );

  it.effect("flags insecure exposedToOrigins on window.toolManager registrations for 5.10", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <script>
    window.toolManager.registerTool({
      name: "search",
      naturalLanguageProperties: {
        description: "Search products",
        inputSchema: {type: "object"},
        outputSchema: {type: "object"},
        annotations: {effectHint: "none", outputTrustHint: "trusted"}
      },
      execute: async () => ({results: []})
    }, {exposedToOrigins: ["http://insecure.example"], signal: controller.signal});
  </script>
</body></html>`,
        "5.10",
      );
      expect(item.status).toBe("partial");
      expect(resolvedDetails(item)).toMatch(/insecure exposedTo origins/);
    }),
  );

  it.effect("is partial when the imperative trust annotations are missing", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <script>
    document.modelContext.registerTool({
      name: "update-profile",
      description: "Update user profile settings",
      execute: async () => ({updated: true})
    });
  </script>
</body></html>`,
        "5.10",
      );
      expect(item.status).toBe("partial");
      expect(resolvedDetails(item)).toMatch(/trust annotations/);
      // 4 + 2 + 1 of 10: no annotations and no AbortSignal.
      expect(item.score).toBe(7);
      expect(item.observed).toEqual({
        tools: 1,
        issues: [
          "imperative tools missing explicit trust annotations",
          "imperative tools missing registration AbortSignal lifecycle",
        ],
      });
    }),
  );

  it.effect("is partial when tools are exposed to an insecure origin", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <script>
    document.modelContext.registerTool({
      name: "search",
      description: "Search products",
      annotations: {readOnlyHint: true, untrustedContentHint: true},
      execute: async () => ({results: []})
    }, {exposedTo: ["http://insecure.example"]});
  </script>
</body></html>`,
        "5.10",
      );
      expect(item.status).toBe("partial");
      expect(resolvedDetails(item)).toMatch(/insecure exposedTo origins/);
    }),
  );

  it.effect("is partial when Permissions-Policy exposes tools to every origin", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body>
  <form toolname="search" tooldescription="Search products">
    <input name="q" toolparamdescription="Search keywords">
  </form>
</body></html>`,
        "5.10",
        { headers: { ...fullHeaders, "permissions-policy": "tools=*" } },
      );
      expect(item.status).toBe("partial");
      expect(resolvedDetails(item)).toMatch(/Permissions-Policy/);
    }),
  );
});

describe("5.11 auto-submit risk assessment", () => {
  it.effect("skips without forms", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.11");
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
    }),
  );

  it.effect("passes without auto-submit forms", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<form tool-name="search" tool-description="Search products"><input type="text" name="q"></form>`,
        "5.11",
      );
      expect([item.status, item.score]).toEqual(["pass", 10]);
    }),
  );

  it.effect("passes with auto-submit on a safe search form only", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<form tool-name="search" tool-description="Search products" tool-auto-submit><input type="text" name="q"></form>`,
        "5.11",
      );
      expect([item.status, item.score]).toEqual(["pass", 10]);
      expect(item.details_bindings).toEqual({ count: "1" });
    }),
  );

  it.effect("fails with auto-submit on a form with a password input", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<form tool-name="login" tool-description="Login to account" tool-auto-submit>
  <input type="text" name="username">
  <input type="password" name="password">
</form>`,
        "5.11",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "auto_submit_sensitive_form",
      ]);
      expect(item.details).toMatch(/password/);
      expect(item.observed).toEqual({ risky_forms: 1 });
    }),
  );

  it.effect("is partial with auto-submit on a form with risky actions", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<form tool-name="delete_account" tool-description="Delete user account" tool-auto-submit>
  <input type="text" name="confirmation">
  <button type="submit">Delete account</button>
</form>`,
        "5.11",
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "partial",
        5,
        "auto_submit_risky_form",
      ]);
      expect(item.details_bindings).toEqual({ count: "1" });
    }),
  );
});

const authStatus = (page: string, id: string, stub = makeStubFetcher()) =>
  Effect.map(pageCheckpoint(page, id, { stub }), (item) => item.status);

describe("5.12 OAuth Discovery", () => {
  it.effect("incidental login prose and script text do not advertise authentication", () =>
    Effect.gen(function* () {
      for (const page of [
        "<p>Practical checks for forms, login and task completion.</p>",
        "<script>const topic = 'oauth login';</script><p>Public documentation.</p>",
        `<a href="https://other.example/login">Sign in</a><p>Login tutorial</p>`,
        `<a href="/docs/oauth">OAuth documentation</a>`,
        `<a href="javascript:login()">Sign in</a>`,
      ]) {
        for (const id of ["5.12", "5.13", "5.14"]) {
          expect(yield* authStatus(page, id), `${id}: ${page}`).toBe("skip");
        }
      }
      for (const page of [
        `<a href="/login">Sign in</a>`,
        `<a href="https://accounts.example.com/login">Account</a>`,
        `<form><input type = "PASSWORD" name="password"></form>`,
        `<button type="button">Sign in with email</button>`,
      ]) {
        expect(yield* authStatus(page, "5.12"), page).toBe("fail");
      }
    }),
  );

  it.effect("login documentation links are distinct from authentication navigation", () =>
    Effect.gen(function* () {
      for (const page of [
        `<a href="/docs/login">Login tutorial</a>`,
        `<a href="/guides/accounts">Login tutorial</a>`,
      ]) {
        expect(yield* authStatus(page, "5.12"), page).toBe("skip");
      }
      for (const page of [`<a href="/account">Sign in</a>`, `<a href="/docs/login">Sign in</a>`]) {
        expect(yield* authStatus(page, "5.12"), page).toBe("fail");
      }
    }),
  );

  it.effect("passwordless authentication uses input values and accessible button names", () =>
    Effect.gen(function* () {
      for (const page of [
        `<form action="/"><input type="email"><input type="submit" value="Sign in"></form>`,
        `<button aria-label="Sign in"><svg></svg></button>`,
        `<input type="image" alt="Sign in" src="login.png">`,
      ]) {
        expect(yield* authStatus(page, "5.12"), page).toBe("fail");
      }
      expect(yield* authStatus(`<input type="submit" value="Subscribe">`, "5.12")).toBe("skip");
    }),
  );

  it.effect("skips without auth signals in the HTML or headers", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.12");
      expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
      expect(item.details).toBe("No authentication signals detected (skipped).");
    }),
  );

  it.effect("passes when a login page exposes valid OAuth authorization server metadata", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body><form><input type="password" name="pwd"></form></body></html>`,
        "5.12",
        { stub: authOkFetcher() },
      );
      expect([item.status, item.score, item.max_score]).toEqual(["pass", 10, 10]);
      expect(item.details_bindings).toEqual({ endpoint: oauthServer, surface_evidence: ["auth"] });
    }),
  );

  it.effect("is partial when the discovery document misses required keys", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        "<html><body>Please login to your account</body></html>",
        "5.12",
        { stub: partialOauthFetcher() },
      );
      expect([item.status, item.score, item.reason_code]).toEqual([
        "partial",
        5,
        "oauth_discovery_incomplete",
      ]);
      expect(resolvedDetails(item)).toMatch(/missing required keys/);
      expect(item.observed).toEqual({
        url: oauthServer,
        missing: ["authorization_endpoint", "token_endpoint"],
      });
      expect(item.recommendation).toBe(
        "Add the missing keys (authorization_endpoint, token_endpoint) to your discovery document.",
      );
    }),
  );

  it.effect("is partial when the required OAuth values are present but invalid", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        securityInput({ html: "login", headers: fullHeaders }),
        invalidOauthFetcher(),
      );
      expect(checkpoint(result, "5.12").status).toBe("partial");
    }),
  );

  it.effect("fails when a login page exists but no discovery document is published", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body><form><input type="password" name="password"></form></body></html>`,
        "5.12",
      );
      expect([item.status, item.score, item.max_score, item.reason_code]).toEqual([
        "fail",
        0,
        10,
        "oauth_discovery_missing",
      ]);
      expect(item.recommendation).not.toBeNull();
    }),
  );

  it.effect("passes on a content site with OAuth metadata but no auth signals", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        "<html><body><h1>Welcome</h1><p>Read our docs.</p></body></html>",
        "5.12",
        { stub: authOkFetcher() },
      );
      expect([item.status, item.score, item.max_score]).toEqual(["pass", 10, 10]);
    }),
  );

  it.effect("skips when the only sign-in link points to another site", () =>
    Effect.gen(function* () {
      const page = `<html><body><a href="https://dashboard.example.org/">Sign in</a></body></html>`;
      for (const id of ["5.12", "5.13", "5.14"]) {
        const item = yield* pageCheckpoint(page, id);
        expect([item.status, item.max_score], id).toEqual(["skip", 0]);
      }
    }),
  );

  it.effect("fails when a sign-in link points to a subdomain of the same site", () =>
    Effect.gen(function* () {
      expect(
        yield* authStatus(
          `<html><body><a href="https://accounts.example.com/login">Sign in</a></body></html>`,
          "5.12",
        ),
      ).toBe("fail");
    }),
  );

  const shopInput = (page: string) =>
    securityInput({
      url: "https://www.shop.co.uk",
      requestedUrl: "https://www.shop.co.uk",
      html: page,
      headers: fullHeaders,
      fetchResult: { ...fullFetchResult, final_url: "https://www.shop.co.uk/" },
    });

  it.effect("fails when a sign-in link points to a sibling subdomain", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        shopInput(`<html><body><a href="https://auth.shop.co.uk/login">Sign in</a></body></html>`),
      );
      expect(checkpoint(result, "5.12").status).toBe("fail");
    }),
  );

  it.effect("skips when a sign-in link points to another site under the same country suffix", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        shopInput(`<html><body><a href="https://other.co.uk/login">Sign in</a></body></html>`),
      );
      expect(checkpoint(result, "5.12").status).toBe("skip");
    }),
  );

  it.effect("fails when a password field posts to another site", () =>
    Effect.gen(function* () {
      expect(
        yield* authStatus(
          `<html><body><form action="https://auth.example.org/session"><input type="password" name="pwd"></form></body></html>`,
          "5.12",
        ),
      ).toBe("fail");
    }),
  );
});

describe("5.13 OAuth Protected Resource", () => {
  it.effect("skips without auth signals", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.13");
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
    }),
  );

  it.effect("passes with valid Protected Resource Metadata", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body><form><input type="password"></form></body></html>`,
        "5.13",
        { stub: protectedResourceFetcher() },
      );
      expect([item.status, item.score, item.max_score]).toEqual(["pass", 10, 10]);
      expect(item.details_bindings).toEqual({ surface_evidence: ["auth"] });
    }),
  );

  it.effect("passes when the homepage sets a WWW-Authenticate challenge", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.13", {
        headers: { ...fullHeaders, "www-authenticate": `Bearer realm="api"` },
      });
      expect([item.status, item.score]).toEqual(["pass", 10]);
      expect(resolvedDetails(item)).toMatch(/WWW-Authenticate/);
      expect(item.details_bindings).toEqual({
        value: `Bearer realm="api"`,
        surface_evidence: ["auth"],
      });
    }),
  );

  it.effect("does not accept an arbitrary WWW-Authenticate value", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.13", {
        headers: { ...fullHeaders, "www-authenticate": "not a challenge" },
      });
      expect([item.status, item.reason_code]).toEqual(["fail", "oauth_protected_resource_missing"]);
    }),
  );

  it.effect("fails when a login page exists without metadata or WWW-Authenticate", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body><a href="/login">Login here</a></body></html>`,
        "5.13",
      );
      expect([item.status, item.score, item.max_score]).toEqual(["fail", 0, 10]);
    }),
  );

  it.effect("passes on a content site with Protected Resource Metadata but no auth signals", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        "<html><body><h1>Welcome</h1><p>Read our docs.</p></body></html>",
        "5.13",
        { stub: protectedResourceFetcher() },
      );
      expect([item.status, item.score, item.max_score]).toEqual(["pass", 10, 10]);
    }),
  );
});

describe("5.14 Agent Auth Readiness", () => {
  it.effect("the published API-key example satisfies the documented credential path", () =>
    Effect.gen(function* () {
      // `fix.steps[-1].code_example` of priv/methodology/checkpoints/ia.agent-auth-readiness.json.
      const example =
        '# Authentication for agents\n\nCreate an API key in the [dashboard](https://example.com/settings/api-keys) without manual approval.\n\n## Scopes\n- `catalog:read`: Read the catalog. Select this scope for catalog queries.\n\nSend the key in the Authorization header as a bearer token.\n\nExample: `curl -H "Authorization: Bearer $API_KEY" https://example.com/api/catalog`';
      const item = yield* pageCheckpoint(html, "5.14", { stub: apiKeyFetcher(example) });
      expect(item.status).toBe("pass");
      expect(item.evidence?.["auth_method"]).toBe("documented_self_serve_api_key");
      expect(item.observed).toEqual({ self_serve_key_documented: true, scopes_documented: true });
      expect(item.evidence?.["auth_flow_completed"]).toBe(false);
    }),
  );

  it.effect("complete API-key documentation remains valid alongside OAuth metadata", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        securityInput({ headers: fullHeaders }),
        apiKeyFetcher(apiKeyDocs, completeOauth),
      );
      const item = checkpoint(result, "5.14");
      expect(item.status).toBe("pass");
      expect(item.evidence?.["auth_method"]).toBe("documented_self_serve_api_key");
      expect(item.evidence?.["auth_flow_completed"]).toBe(false);
      expect(checkpoint(result, "5.12").status).toBe("pass");
    }),
  );

  it.effect("documented self-serve API keys and named scopes are an alternative to OAuth", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.14", { stub: apiKeyFetcher(apiKeyDocs) });
      expect(item.status).toBe("pass");
      expect(item.reason_code).toBeNull();
      expect(item.evidence).toEqual({
        auth_method: "documented_self_serve_api_key",
        auth_flow_completed: false,
        task_success: "unknown",
        verification_scope: "documentation_only",
      });
      const incomplete = yield* pageCheckpoint(html, "5.14", {
        stub: apiKeyFetcher(
          Str.replace(
            apiKeyDocs,
            "## Scopes\n- `read:items`: Read your items.\n- `write:items`: Create items.",
            "Ask support about permissions.",
          ),
        ),
      });
      expect([incomplete.status, incomplete.score, incomplete.reason_code]).toEqual([
        "partial",
        5,
        "agent_api_key_scopes_missing",
      ]);
      expect(incomplete.details_bindings).toEqual({ surface_evidence: ["auth"], scopes: "false" });
    }),
  );

  it.effect("skips without an auth surface", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.14");
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
    }),
  );

  it.effect("skips when auth.md is the only auth surface", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(html, "5.14", { stub: authMdOnlyFetcher() });
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
    }),
  );

  it.effect("passes with PKCE, scopes, protected-resource metadata and auth.md", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        securityInput({
          html: `<html><body><a href="/login">Login</a></body></html>`,
          headers: fullHeaders,
        }),
        authReadyFetcher(),
      );
      const item = checkpoint(result, "5.14");
      expect([item.status, item.score, item.max_score]).toEqual(["pass", 10, 10]);
      expect(item.evidence?.["auth_flow_completed"]).toBe(false);
      expect(item.details_bindings).toEqual({ issues: "none" });
      for (const id of ["5.12", "5.13"]) {
        expect(checkpoint(result, id).evidence).toEqual({
          verification_scope: "metadata_only",
          auth_flow_completed: false,
          task_success: "unknown",
        });
      }
    }),
  );

  it.effect("handles malformed OAuth metadata arrays without crashing", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body><a href="/login">Login</a></body></html>`,
        "5.14",
        {
          stub: malformedAuthReadyFetcher(),
        },
      );
      expect([item.status, item.score]).toEqual(["partial", 2]);
      // `maybe_auth_issue/3` prepends, so observed lists the issues in reverse order.
      expect(item.observed).toEqual({
        score: 2,
        issues: [
          "missing agent-safe OAuth grant declaration",
          "missing protected-resource metadata or WWW-Authenticate hint",
          "missing scoped permissions metadata",
          "missing PKCE S256 support",
        ],
      });
      expect(item.details_bindings).toEqual({
        issues:
          "missing PKCE S256 support, missing scoped permissions metadata, missing protected-resource metadata or WWW-Authenticate hint, missing agent-safe OAuth grant declaration",
      });
    }),
  );

  it.effect("fails when an auth surface exists without agent-ready auth metadata", () =>
    Effect.gen(function* () {
      const item = yield* pageCheckpoint(
        `<html><body><a href="/login">Login</a></body></html>`,
        "5.14",
      );
      expect([item.status, item.score, item.max_score, item.reason_code]).toEqual([
        "fail",
        0,
        10,
        "agent_auth_readiness_incomplete",
      ]);
      expect(item.evidence).toEqual({
        auth_method: "oauth_metadata",
        auth_flow_completed: false,
        task_success: "unknown",
        verification_scope: "metadata_and_documentation",
      });
    }),
  );
});

describe("the CORS probe origins", () => {
  it.effect("sends a comparison probe only for a specific origin without Vary", () =>
    Effect.gen(function* () {
      const fetcher = corsFetcher((origin) => ({
        response: corsMetadata(200, { "access-control-allow-origin": probeOrigin }),
        preflight: preflightFor(origin),
      }));
      yield* runSecurityWith(
        securityInput({
          surfaces: ["website", "api"],
          apiEndpoint: "https://example.com/api/items",
        }),
        fetcher.layer,
      );
      expect(fetcher.origins).toEqual([probeOrigin, comparisonOrigin]);
    }),
  );
});
