import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { notMeasuredTimeout, notMeasuredUnstable } from "../src/checker-rules.ts";
import { openApiCheck } from "../src/checkers/agent-protocols/open-api.ts";
import { checkAiCrawlerDirectives } from "../src/checkers/discovery/robots.ts";
import { checkSitemap } from "../src/checkers/discovery/sitemap-llms.ts";
import { soft404Checkpoint } from "../src/checkers/discovery/soft-404.ts";
import { checkCors } from "../src/checkers/security/cors.ts";
import { TransportError, UnexpectedStatus } from "../src/fetch-errors.ts";
import { makeStubFetcher, textResult } from "./support/stub-fetcher.ts";

const baseUrl = "https://example.com";
const domain = "example.com";
const validSitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${baseUrl}/</loc></url>
</urlset>`;

describe("Group A: 1.2 AI crawler directives probe faults", () => {
  it("marks timeout as not_measured_timeout under not_measured", () => {
    const checkpoint = checkAiCrawlerDirectives(
      { ok: false, error: new TransportError({ reason: "timeout" }) },
      null,
      "rfc9309",
      "policy_groups",
      null,
      "not_measured",
    );
    expect(checkpoint.status).toBe("skip");
    expect(checkpoint.score).toBe(0);
    expect(checkpoint.max_score).toBe(0);
    expect(checkpoint.reason_code).toBe(notMeasuredTimeout);
  });

  it("marks 503 as not_measured_unstable_response under not_measured", () => {
    const serverError = checkAiCrawlerDirectives(
      { ok: true, value: textResult("Service Unavailable", { status: 503 }) },
      null,
      "rfc9309",
      "policy_groups",
      null,
      "not_measured",
    );
    expect(serverError.status).toBe("skip");
    expect(serverError.reason_code).toBe(notMeasuredUnstable);
  });

  it("keeps HTML robots.txt, refused connections, and non-timeout transport errors without a fault reason code", () => {
    const htmlRobots = checkAiCrawlerDirectives(
      {
        ok: true,
        value: textResult("<!doctype html><html><body>Not robots</body></html>", {
          status: 200,
          content_type: "text/html",
        }),
      },
      null,
      "rfc9309",
      "policy_groups",
      null,
      "not_measured",
    );
    expect(htmlRobots.status).toBe("skip");
    expect(htmlRobots.reason_code).toBeUndefined();

    for (const reason of ["econnrefused", "econnreset"] as const) {
      const checkpoint = checkAiCrawlerDirectives(
        { ok: false, error: new TransportError({ reason }) },
        null,
        "rfc9309",
        "policy_groups",
        null,
        "not_measured",
      );
      expect(checkpoint.status, reason).toBe("skip");
      expect(checkpoint.reason_code, reason).toBeUndefined();
    }
  });

  it("keeps old behavior without reason_code under probeTimeout: fail", () => {
    const checkpoint = checkAiCrawlerDirectives(
      { ok: false, error: new TransportError({ reason: "timeout" }) },
      null,
      "elixir",
      "agent_classes",
      null,
      "fail",
    );
    expect(checkpoint.status).toBe("skip");
    expect(checkpoint.reason_code).toBeUndefined();
  });
});

describe("Group A: 1.13 Soft-404 probe faults", () => {
  it("marks timeout RequestFailed as not_measured_timeout under not_measured", () => {
    const checkpoint = soft404Checkpoint(
      { _tag: "RequestFailed", reason: new TransportError({ reason: "timeout" }) },
      "plain",
      "not_measured",
    );
    expect(checkpoint.status).toBe("skip");
    expect(checkpoint.score).toBe(0);
    expect(checkpoint.max_score).toBe(0);
    expect(checkpoint.reason_code).toBe(notMeasuredTimeout);
  });

  it("marks unstable RequestFailed as not_measured_unstable_response under not_measured", () => {
    const checkpoint = soft404Checkpoint(
      { _tag: "RequestFailed", reason: new UnexpectedStatus({ status: 503 }) },
      "plain",
      "not_measured",
    );
    expect(checkpoint.status).toBe("skip");
    expect(checkpoint.reason_code).toBe(notMeasuredUnstable);
  });

  it("keeps refused connections, non-timeout transport errors, and fail mode without a fault reason code", () => {
    for (const reason of ["econnrefused", "econnreset"] as const) {
      const checkpoint = soft404Checkpoint(
        { _tag: "RequestFailed", reason: new TransportError({ reason }) },
        "plain",
        "not_measured",
      );
      expect(checkpoint.status, reason).toBe("skip");
      expect(checkpoint.reason_code, reason).toBeUndefined();
    }

    const oldMode = soft404Checkpoint(
      { _tag: "RequestFailed", reason: new TransportError({ reason: "timeout" }) },
      "elixir",
      "fail",
    );
    expect(oldMode.status).toBe("skip");
    expect(oldMode.reason_code).toBeUndefined();
  });
});

describe("Group A: 5.7 CORS transient preflight responses", () => {
  const endpoint = `${baseUrl}/api/items`;

  it.effect("marks 408, 429, and 503 preflight refusals as not_measured_unstable_response", () =>
    Effect.gen(function* () {
      for (const status of [408, 429, 503]) {
        const stub = makeStubFetcher({
          corsProbe: {
            [endpoint]: {
              preflight: { status, headers: {}, final_url: endpoint },
              response: null,
            },
          },
        });
        const checkpoint = yield* checkCors(
          `${baseUrl}/`,
          domain,
          ["website", "api"],
          endpoint,
          "not_measured",
        ).pipe(Effect.provide(stub.layer));
        expect(checkpoint.status, `status ${status}`).toBe("skip");
        expect(checkpoint.score, `status ${status}`).toBe(0);
        expect(checkpoint.max_score, `status ${status}`).toBe(0);
        expect(checkpoint.reason_code, `status ${status}`).toBe(notMeasuredUnstable);
      }
    }),
  );

  it.effect("marks a CORS transport timeout as not_measured_timeout under not_measured", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        corsProbe: {
          [endpoint]: new TransportError({ reason: "timeout" }),
        },
      });
      const checkpoint = yield* checkCors(
        `${baseUrl}/`,
        domain,
        ["website", "api"],
        endpoint,
        "not_measured",
      ).pipe(Effect.provide(stub.layer));
      expect(checkpoint.status).toBe("skip");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.max_score).toBe(0);
      expect(checkpoint.reason_code).toBe(notMeasuredTimeout);

      const oldMode = yield* checkCors(
        `${baseUrl}/`,
        domain,
        ["website", "api"],
        endpoint,
        "fail",
      ).pipe(Effect.provide(stub.layer));
      expect(oldMode.status).toBe("skip");
      expect(oldMode.reason_code).toBeUndefined();
    }),
  );

  it.effect("keeps old skip without reason_code under probeTimeout: fail", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        corsProbe: {
          [endpoint]: {
            preflight: { status: 503, headers: {}, final_url: endpoint },
            response: null,
          },
        },
      });
      const checkpoint = yield* checkCors(
        `${baseUrl}/`,
        domain,
        ["website", "api"],
        endpoint,
        "fail",
      ).pipe(Effect.provide(stub.layer));
      expect(checkpoint.status).toBe("skip");
      expect(checkpoint.reason_code).toBeUndefined();
    }),
  );
});

describe("Group B: 1.3 XML Sitemap probe faults", () => {
  const sitemap1 = `${baseUrl}/sitemap.xml`;
  const sitemap2 = `${baseUrl}/sitemap_index.xml`;

  it.effect("skips with the first faulted candidate reason when all candidates fault", () =>
    Effect.gen(function* () {
      const stubTimeoutFirst = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: new TransportError({ reason: "timeout" }),
          [sitemap2]: textResult("Service Unavailable", { status: 503, final_url: sitemap2 }),
        },
      });
      const timeoutFirst = yield* checkSitemap(
        baseUrl,
        baseUrl,
        null,
        domain,
        "plain",
        "protocol",
        "not_measured",
      ).pipe(Effect.provide(stubTimeoutFirst.layer));
      expect(timeoutFirst.status).toBe("skip");
      expect(timeoutFirst.score).toBe(0);
      expect(timeoutFirst.max_score).toBe(0);
      expect(timeoutFirst.reason_code).toBe(notMeasuredTimeout);

      const stubUnstableFirst = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: textResult("Too Many Requests", { status: 429, final_url: sitemap1 }),
          [sitemap2]: new TransportError({ reason: "timeout" }),
        },
      });
      const unstableFirst = yield* checkSitemap(
        baseUrl,
        baseUrl,
        null,
        domain,
        "plain",
        "protocol",
        "not_measured",
      ).pipe(Effect.provide(stubUnstableFirst.layer));
      expect(unstableFirst.status).toBe("skip");
      expect(unstableFirst.reason_code).toBe(notMeasuredUnstable);
    }),
  );

  it.effect("still passes when another candidate is a valid sitemap", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: new TransportError({ reason: "timeout" }),
          [sitemap2]: textResult(validSitemapXml, {
            status: 200,
            content_type: "application/xml",
            final_url: sitemap2,
          }),
        },
        headers: {
          [`${baseUrl}/`]: { status: 200, headers: {} },
        },
      });
      const checkpoint = yield* checkSitemap(
        baseUrl,
        baseUrl,
        `Sitemap: ${sitemap2}`,
        domain,
        "plain",
        "protocol",
        "not_measured",
      ).pipe(Effect.provide(stub.layer));
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.reason_code).toBeNull();
    }),
  );

  it.effect("keeps invalid result when another candidate is an invalid sitemap", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: new TransportError({ reason: "timeout" }),
          [sitemap2]: textResult("<not-a-sitemap/>", {
            status: 200,
            content_type: "application/xml",
            final_url: sitemap2,
          }),
        },
      });
      const checkpoint = yield* checkSitemap(
        baseUrl,
        baseUrl,
        null,
        domain,
        "plain",
        "protocol",
        "not_measured",
      ).pipe(Effect.provide(stub.layer));
      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.reason_code).toBe("sitemap_invalid");
    }),
  );

  it.effect(
    "skips with not_measured_unstable_response when a declared sitemap returns 503 and guessed paths return 404",
    () =>
      Effect.gen(function* () {
        const declared = `${baseUrl}/declared.xml`;
        const stub = makeStubFetcher({
          textSameOrigin: {
            [declared]: textResult("Service Unavailable", { status: 503, final_url: declared }),
            [sitemap1]: textResult("Not Found", { status: 404, final_url: sitemap1 }),
            [sitemap2]: textResult("Not Found", { status: 404, final_url: sitemap2 }),
          },
        });
        const checkpoint = yield* checkSitemap(
          baseUrl,
          baseUrl,
          `Sitemap: ${declared}`,
          domain,
          "plain",
          "protocol",
          "not_measured",
        ).pipe(Effect.provide(stub.layer));
        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.score).toBe(0);
        expect(checkpoint.max_score).toBe(0);
        expect(checkpoint.reason_code).toBe(notMeasuredUnstable);
      }),
  );

  it.effect("fails with sitemap_missing when all candidates return 404 or econnrefused", () =>
    Effect.gen(function* () {
      const stub404 = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: textResult("Not Found", { status: 404, final_url: sitemap1 }),
          [sitemap2]: textResult("Not Found", { status: 404, final_url: sitemap2 }),
        },
      });
      const result404 = yield* checkSitemap(
        baseUrl,
        baseUrl,
        null,
        domain,
        "plain",
        "protocol",
        "not_measured",
      ).pipe(Effect.provide(stub404.layer));
      expect(result404.status).toBe("fail");
      expect(result404.reason_code).toBe("sitemap_missing");

      const stubRefused = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: new TransportError({ reason: "econnrefused" }),
          [sitemap2]: new TransportError({ reason: "econnrefused" }),
        },
      });
      const resultRefused = yield* checkSitemap(
        baseUrl,
        baseUrl,
        null,
        domain,
        "plain",
        "protocol",
        "not_measured",
      ).pipe(Effect.provide(stubRefused.layer));
      expect(resultRefused.status).toBe("fail");
      expect(resultRefused.reason_code).toBe("sitemap_missing");
    }),
  );

  it.effect("keeps sitemap_missing under probeTimeout: fail", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: {
          [sitemap1]: new TransportError({ reason: "timeout" }),
          [sitemap2]: new TransportError({ reason: "timeout" }),
        },
      });
      const checkpoint = yield* checkSitemap(
        baseUrl,
        baseUrl,
        null,
        domain,
        "elixir",
        "elixir",
        "fail",
      ).pipe(Effect.provide(stub.layer));
      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.reason_code).toBe("sitemap_missing");
    }),
  );
});

describe("Group C: 4.5 OpenAPI fixedPathCheck timeouts", () => {
  it.effect(
    "returns tooSlow (not_measured_timeout) when a fixed path times out and no document is found",
    () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({
          textSameOrigin: {
            [`${baseUrl}/openapi.json`]: new TransportError({ reason: "timeout" }),
          },
        });
        const result = yield* openApiCheck(baseUrl, "api_catalog", "not_measured").pipe(
          Effect.provide(stub.layer),
        );
        expect(result.checkpoint.status).toBe("skip");
        expect(result.checkpoint.score).toBe(0);
        expect(result.checkpoint.max_score).toBe(0);
        expect(result.checkpoint.reason_code).toBe(notMeasuredTimeout);
        expect(result.json).toBeNull();
      }),
  );

  it.effect("still returns a document found on a later fixed path after an earlier timeout", () =>
    Effect.gen(function* () {
      const doc =
        '{"openapi":"3.1.0","info":{"title":"Demo","version":"1.0.0"},"paths":{"/items":{"get":{"responses":{"200":{"description":"ok"}}}}}}';
      const stub = makeStubFetcher({
        textSameOrigin: {
          [`${baseUrl}/openapi.json`]: new TransportError({ reason: "timeout" }),
          [`${baseUrl}/openapi.yaml`]: textResult(doc, {
            status: 200,
            content_type: "application/json",
            final_url: `${baseUrl}/openapi.yaml`,
          }),
        },
      });
      const result = yield* openApiCheck(baseUrl, "api_catalog", "not_measured").pipe(
        Effect.provide(stub.layer),
      );
      expect(result.checkpoint.status).toBe("pass");
      expect(result.endpoint).toBe(`${baseUrl}/openapi.yaml`);
    }),
  );

  it.effect("keeps openapi_missing under probeTimeout: fail", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: {
          [`${baseUrl}/openapi.json`]: new TransportError({ reason: "timeout" }),
        },
      });
      const result = yield* openApiCheck(baseUrl, "fixed_paths", "fail").pipe(
        Effect.provide(stub.layer),
      );
      expect(result.checkpoint.status).toBe("fail");
      expect(result.checkpoint.reason_code).toBe("openapi_missing");
    }),
  );
});
