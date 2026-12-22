import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  type Soft404Result,
  soft404Checkpoint,
  verifySoft404,
} from "../../../src/checkers/discovery/soft-404.ts";
import { TransportError } from "../../../src/fetch-errors.ts";
import type { PageResult } from "../../../src/fetcher.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";

const url = "https://example.com/.well-known/isagentready-missing-abc";

describe("soft-404 checkpoint (1.13)", () => {
  it("passes when the unknown path returns 404", () => {
    const item = soft404Checkpoint({
      _tag: "Missing",
      url,
      final_url: url,
      status: 404,
      request_count: 1,
    });
    expect(item).toMatchObject({ id: "1.13", status: "pass", score: 10, max_score: 10 });
    expect(item.details_bindings?.["status"]).toBe("404");
  });

  it("passes when the unknown path returns 410", () => {
    expect(
      soft404Checkpoint({ _tag: "Missing", url, final_url: url, status: 410, request_count: 1 })
        .status,
    ).toBe("pass");
  });

  it("fails on a soft 404 (200 with the home page shell)", () => {
    const item = soft404Checkpoint({
      _tag: "Soft404",
      url,
      final_url: url,
      status: 200,
      similar_to_home: true,
    });
    expect(item).toMatchObject({
      status: "fail",
      score: 0,
      max_score: 10,
      reason_code: "soft_404_detected",
    });
    expect(item.details_bindings?.["shell"]).toBe("the same content as the home page");
    expect(item.recommendation).toContain("404");
    expect(typeof item.code_example).toBe("string");
  });

  it("is partial for other statuses and cross-origin redirects", () => {
    expect(soft404Checkpoint({ _tag: "UnexpectedStatus", status: 403 })).toMatchObject({
      status: "partial",
      score: 5,
    });
    expect(soft404Checkpoint({ _tag: "CrossOriginRedirect" })).toMatchObject({
      status: "partial",
      score: 5,
    });
  });

  // Elixir passes a timeout sentinel through `checkpoint/1`. The port gives the
  // timeout checkpoint for 1.13 in the orchestrator, so that case lives in the
  // probe isolation tests.

  it("skips without scoring when the probe could not run", () => {
    const item = soft404Checkpoint({
      _tag: "RequestFailed",
      reason: new TransportError({ reason: "timeout" }),
    });
    expect(item).toMatchObject({ status: "skip", max_score: 0 });
  });

  it("grades throttling by the Retry-After evidence", () => {
    const valid: Soft404Result = {
      _tag: "RateLimited",
      evidence: { retry_after: "30", retry_after_valid: true },
    };
    const invalid: Soft404Result = {
      _tag: "RateLimited",
      evidence: { retry_after: null, retry_after_valid: false },
    };
    expect(soft404Checkpoint(valid)).toMatchObject({
      status: "partial",
      score: 5,
      reason_code: "missing_path_throttled",
    });
    expect(soft404Checkpoint(invalid)).toMatchObject({
      status: "fail",
      score: 0,
      reason_code: "rate_limit_retry_after_invalid",
      observed: { retry_after: null, retry_after_valid: false, http_status: 429 },
    });
  });
});

const page = (body: string, overrides: Partial<PageResult> = {}): PageResult => ({
  body,
  headers: {},
  status: 200,
  final_url: "https://example.com/",
  ...overrides,
});

describe("verifySoft404", () => {
  const probe = "https://example.com/isagentready-missing-fixed";
  const docs = "https://example.com/docs";
  const home = '<html><body><a href="/docs">Docs</a> Home page</body></html>';
  const docsBody = "<html><head><title>Docs</title></head><body>Real documentation</body></html>";

  const verify = (pages: Readonly<Record<string, PageResult>>): Effect.Effect<Soft404Result> =>
    verifySoft404("https://example.com", home, Effect.succeed("fi/xed")).pipe(
      Effect.provide(makeStubFetcher({ pageSameOrigin: pages }).layer),
    );

  it.effect("accepts a redirect to a linked, genuine page when a control path returns 404", () =>
    Effect.gen(function* () {
      const result = yield* verify({
        [probe]: page(docsBody, { final_url: docs }),
        [docs]: page(docsBody, { final_url: docs }),
        [`${probe}-control`]: page("gone", { status: 404, final_url: `${probe}-control` }),
      });
      expect(result).toEqual({
        _tag: "ValidRedirect",
        url: probe,
        final_url: docs,
        status: 200,
        valid_redirect: true,
        request_count: 3,
      });
    }),
  );

  it.effect("rejects a redirect to a bot challenge page", () =>
    Effect.gen(function* () {
      const challenge = page(docsBody, {
        final_url: docs,
        headers: { "cf-mitigated": "challenge" },
      });
      const result = yield* verify({
        [probe]: challenge,
        [docs]: challenge,
        [`${probe}-control`]: page("gone", { status: 404, final_url: `${probe}-control` }),
      });
      expect(result._tag).not.toBe("ValidRedirect");
    }),
  );

  it.effect("rejects the redirect when the control path also answers 200", () =>
    Effect.gen(function* () {
      const result = yield* verify({
        [probe]: page(docsBody, { final_url: docs }),
        [docs]: page(docsBody, { final_url: docs }),
        [`${probe}-control`]: page(docsBody, { final_url: docs }),
      });
      expect(result).toEqual({
        _tag: "Soft404",
        url: probe,
        final_url: docs,
        status: 200,
        similar_to_home: false,
      });
    }),
  );

  it.effect("rejects a redirect to a page with a 404 title", () =>
    Effect.gen(function* () {
      const notFoundPage = "<html><head><title>404 Not Found</title></head><body>x</body></html>";
      const result = yield* verify({
        [probe]: page(notFoundPage, { final_url: docs }),
        [docs]: page(notFoundPage, { final_url: docs }),
        [`${probe}-control`]: page("gone", { status: 404, final_url: `${probe}-control` }),
      });
      expect(result._tag).toBe("Soft404");
    }),
  );

  it.effect("reports throttling and other statuses", () =>
    Effect.gen(function* () {
      expect(
        yield* verify({
          [probe]: page("slow", { status: 429, final_url: probe, headers: { "retry-after": "5" } }),
        }),
      ).toEqual({ _tag: "RateLimited", evidence: { retry_after: "5", retry_after_valid: true } });
      expect(yield* verify({ [probe]: page("no", { status: 500, final_url: probe }) })).toEqual({
        _tag: "UnexpectedStatus",
        status: 500,
      });
      expect(
        yield* verify({ [probe]: page("x", { final_url: "https://other.example/" }) }),
      ).toEqual({
        _tag: "CrossOriginRedirect",
      });
    }),
  );
});
