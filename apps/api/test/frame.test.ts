/**
 * The request frame through the HTTP API, in memory. The cases come from
 * the Phoenix plug and controller tests: `rate_limiter_test.exs`,
 * `link_headers_test.exs`, the `MonitoringAuth` pipelines and the
 * `ProblemController` fallback.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { website } from "../../../packages/db/test/support/fixtures.ts";
import { clientKey } from "../src/http/frame/clientKey.ts";
import { DEFAULT_CACHE_CONTROL } from "../src/http/frame/frame.ts";
import { RequestLimits, requestLimits } from "../src/http/frame/rateLimit.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";

/** The test clock: 2027-01-15. */
const NOW = 1_800_000_000_000;

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    // The ownership checks compare with the clock: start it at the wall time.
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const get = (path: string, headers: Record<string, string> = {}) =>
  serve(
    new Request(`${BASE}${path}`, { headers: { "cf-connecting-ip": "198.51.100.7", ...headers } }),
  );

const json = (response: Response) => Effect.promise(() => response.json());
const text = (response: Response) => Effect.promise(() => response.text());

/** The management token of a site: one per site, as each digest is unique. */
const tokenOf = (siteId: string): string =>
  `iar_mon_${Str.padEnd(43, "a")(Str.replaceAll(siteId, "-", ""))}`;

const sha256 = (value: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).pipe(
    Effect.map((digest) => new Uint8Array(digest)),
  );

/** A monitored site whose management token is `TOKEN`. */
const site = (status: "pending" | "verified" | "paused", expiresAt: number | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const row = yield* website(`site-${yield* random.uuidV4()}.example`);
    const id = yield* random.uuidV4();
    const digest = yield* sha256(tokenOf(id));
    const challenge = status === "pending" ? 9_999_999_999_999 : null;
    yield* sql`INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
        challenge_expires_at, ownership_expires_at, inserted_at, updated_at)
      VALUES (${id}, ${row.id}, ${status}, ${digest}, ${challenge}, ${expiresAt}, 0, 0)`;
    return id;
  });

describe("the problem fallback", () => {
  it.effect("an unknown path under /api is a 404 problem with the headers of the frame", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/api/nope", { accept: "text/html" });
        expect(response.status).toBe(404);
        expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
        expect(yield* json(response)).toEqual({
          type: "https://isagentready.com/problems/not-found",
          title: "Not found",
          status: 404,
          detail: "The requested API resource was not found",
          instance: "/api/nope",
          error: "not_found",
          message: "The requested API resource was not found",
        });
        expect(response.headers.get("cache-control")).toBe(DEFAULT_CACHE_CONTROL);
        expect(response.headers.get("link")).toContain('rel="api-catalog"');
        expect(response.headers.get("ratelimit-limit")).toBe("100");
        expect(response.headers.get("ratelimit-remaining")).toBe("99");
        expect(response.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9_-]{20}$/u);
      }),
    ),
  );

  it.effect("a wrong method on a known API path is the same 404 problem", () =>
    run(
      Effect.gen(function* () {
        const response = yield* serve(new Request(`${BASE}/api/v2/rankings`, { method: "DELETE" }));
        expect(response.status).toBe(404);
        expect(yield* json(response)).toMatchObject({
          error: "not_found",
          instance: "/api/v2/rankings",
        });
      }),
    ),
  );

  it.effect("a path outside the API is a plain 404 without a Link header", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/nope");
        expect(response.status).toBe(404);
        expect(response.headers.get("link")).toBeNull();
        expect(response.headers.get("ratelimit-limit")).toBeNull();
      }),
    ),
  );
});

describe("content negotiation", () => {
  it.effect("a client that cannot take JSON gets 406 without a Link header", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/api/v2/rankings", { accept: "text/html" });
        expect(response.status).toBe(406);
        expect(yield* text(response)).toBe("Not Acceptable");
        expect(response.headers.get("link")).toBeNull();
        expect(response.headers.get("ratelimit-remaining")).toBe("99");
      }),
    ),
  );

  it.effect("JSON, a wildcard, no Accept header and _format=json pass; _format=html does not", () =>
    run(
      Effect.gen(function* () {
        const statuses = yield* Effect.forEach(
          [
            get("/api/v2/rankings", { accept: "application/json" }),
            get("/api/v2/rankings", { accept: "text/html, application/*;q=0.1" }),
            get("/api/v2/rankings"),
            get("/api/v2/rankings?_format=json", { accept: "text/html" }),
            get("/api/v2/rankings?_format=html"),
          ],
          (request) => Effect.map(request, (response) => response.status),
        );
        expect(statuses).toEqual([200, 200, 200, 200, 406]);
      }),
    ),
  );

  it.effect("the health check has no pipeline: it takes any Accept header", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/health", { accept: "text/html" });
        expect(response.status).toBe(200);
        expect(response.headers.get("ratelimit-limit")).toBeNull();
        expect(response.headers.get("link")).toBeNull();
      }),
    ),
  );
});

describe("the request quota", () => {
  it.effect("a stage can set the hourly limit of the API bucket", () =>
    run(
      Effect.gen(function* () {
        const limited = Effect.provideService(RequestLimits, { ...requestLimits, api: 3 });
        yield* Effect.forEach(Array.from({ length: 3 }), () => limited(get("/api/v2/rankings")), {
          discard: true,
        });
        const response = yield* limited(get("/api/v2/rankings"));
        expect(response.status).toBe(429);
        expect(response.headers.get("ratelimit-policy")).toBe('"hourly";q=3;w=3600');
        expect(response.headers.get("ratelimit-limit")).toBe("3");
      }),
    ),
  );

  it.effect(
    "uses the default hourly bucket limits for API and MCP routes, and keeps badge at 3000",
    () =>
      run(
        Effect.gen(function* () {
          expect(requestLimits).toMatchObject({ api: 100, badge: 3000, mcp: 1000 });
          expect((yield* get("/api/v2/rankings")).headers.get("ratelimit-limit")).toBe("100");
          const mcp = yield* serve(
            new Request(`${BASE}/mcp`, {
              method: "POST",
              headers: { "cf-connecting-ip": "198.51.100.7" },
            }),
          );
          expect(mcp.headers.get("ratelimit-limit")).toBe("1000");
        }),
      ),
  );

  it.effect("the request past the API hourly limit gets 429 with the quota headers", () =>
    run(
      Effect.gen(function* () {
        const limited = Effect.provideService(RequestLimits, { ...requestLimits, api: 2 });
        yield* Effect.forEach(Array.from({ length: 2 }), () => limited(get("/api/v2/rankings")), {
          discard: true,
        });
        const response = yield* limited(get("/api/v2/rankings"));
        expect(response.status).toBe(429);
        expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
        expect(response.headers.get("ratelimit-policy")).toBe('"hourly";q=2;w=3600');
        expect(response.headers.get("ratelimit-remaining")).toBe("0");
        expect(response.headers.get("link")).toBeNull();
        expect(yield* json(response)).toMatchObject({
          type: "https://isagentready.com/problems/rate-limited",
          status: 429,
          error: "Too many requests",
          message: "Too many requests",
          instance: "/api/v2/rankings",
        });
        // Another client address has its own bucket.
        expect(
          (yield* limited(get("/api/v2/rankings", { "cf-connecting-ip": "203.0.113.9" }))).status,
        ).toBe(200);
        // The MCP endpoint has its own, larger bucket.
        const mcp = yield* limited(
          serve(
            new Request(`${BASE}/mcp`, {
              method: "POST",
              headers: { "cf-connecting-ip": "198.51.100.7" },
            }),
          ),
        );
        expect(mcp.headers.get("ratelimit-limit")).toBe("1000");
      }),
    ),
  );

  it.effect("a limited badge request gets a grey SVG that no cache keeps", () =>
    run(
      Effect.gen(function* () {
        const limited = Effect.provideService(RequestLimits, { ...requestLimits, badge: 2 });
        yield* Effect.forEach(
          Array.from({ length: 2 }),
          () => limited(get("/badge/example.com.svg")),
          { discard: true },
        );
        const response = yield* limited(get("/badge/example.com.svg"));
        expect(response.status).toBe(429);
        expect(response.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(yield* text(response)).toContain("AI-ready: rate limited");
      }),
    ),
  );

  it.effect("a limited A2A request gets the A2A error status", () =>
    run(
      Effect.gen(function* () {
        const limited = Effect.provideService(RequestLimits, { ...requestLimits, api: 2 });
        yield* Effect.forEach(Array.from({ length: 2 }), () => limited(get("/a2a/v1/tasks")), {
          discard: true,
        });
        const response = yield* limited(get("/a2a/v1/tasks"));
        expect(response.status).toBe(429);
        expect(response.headers.get("content-type")).toBe("application/a2a+json; charset=utf-8");
        const body = yield* json(response);
        expect(body).toMatchObject({
          error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Too many requests" },
        });
      }),
    ),
  );

  it.effect(
    "uppercase, trailing-slash and parameter paths count in the same bucket and get matching 429 bodies",
    () =>
      run(
        Effect.gen(function* () {
          const limited = Effect.provideService(RequestLimits, {
            ...requestLimits,
            api: 2,
            badge: 1,
            mcp: 2,
          });
          const apiScan = yield* limited(
            serve(
              new Request(`${BASE}/API/v1/scan`, {
                method: "POST",
                body: '{"url":"https://example.com"}',
                headers: {
                  "cf-connecting-ip": "198.51.100.7",
                  "content-type": "application/json",
                },
              }),
            ),
          );
          expect(apiScan.status).toBe(202);
          expect(apiScan.headers.get("ratelimit-limit")).toBe("2");
          expect(apiScan.headers.get("ratelimit-remaining")).toBe("1");

          const a2a = yield* limited(get("/A2A/v1/tasks"));
          expect(a2a.headers.get("ratelimit-limit")).toBe("2");
          expect(a2a.headers.get("ratelimit-remaining")).toBe("0");

          const apiLimited = yield* limited(get("/API/v1/scan/example.com;v=1"));
          expect(apiLimited.status).toBe(429);
          expect(apiLimited.headers.get("content-type")).toBe("application/json; charset=utf-8");
          expect(yield* json(apiLimited)).toMatchObject({
            status: 429,
            instance: "/API/v1/scan/example.com;v=1",
          });

          const a2aLimited = yield* limited(get("/A2A/v1/tasks"));
          expect(a2aLimited.status).toBe(429);
          expect(a2aLimited.headers.get("content-type")).toBe(
            "application/a2a+json; charset=utf-8",
          );

          const ogLimited = yield* limited(get("/OG/scan/example.com"));
          expect(ogLimited.status).toBe(429);

          const badgeFirst = yield* limited(get("/BADGE/example.com.svg"));
          expect(badgeFirst.status).toBe(200);
          const badgeLimited = yield* limited(get("/BADGE/example.com.svg"));
          expect(badgeLimited.status).toBe(429);
          expect(badgeLimited.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");

          const mcpSlash = yield* limited(
            serve(
              new Request(`${BASE}/MCP/`, {
                method: "POST",
                headers: { "cf-connecting-ip": "198.51.100.7" },
              }),
            ),
          );
          expect(mcpSlash.headers.get("ratelimit-limit")).toBe("2");
          expect(mcpSlash.headers.get("ratelimit-remaining")).toBe("1");

          const mcpParam = yield* limited(
            serve(
              new Request(`${BASE}/mcp;x`, {
                method: "POST",
                headers: { "cf-connecting-ip": "198.51.100.7" },
              }),
            ),
          );
          expect(mcpParam.headers.get("ratelimit-remaining")).toBe("0");
        }),
      ),
  );
});

describe("the request identifier", () => {
  it.effect("an incoming identifier of 20 to 200 bytes stays; a short one is replaced", () =>
    run(
      Effect.gen(function* () {
        const kept = yield* get("/api/nope", { "x-request-id": "abcdefghijklmnopqrstuvwxyz" });
        expect(kept.headers.get("x-request-id")).toBe("abcdefghijklmnopqrstuvwxyz");
        const replaced = yield* get("/api/nope", { "x-request-id": "short" });
        expect(replaced.headers.get("x-request-id")).not.toBe("short");
      }),
    ),
  );
});

describe("MonitoringAuth", () => {
  const status = (path: string, token: string | null, method = "GET") =>
    Effect.map(
      serve(
        new Request(`${BASE}${path}`, {
          method,
          headers: token === null ? {} : { authorization: `Bearer ${token}` },
        }),
      ),
      (response) => response.status,
    );

  it.effect("a verified site with its token reaches the endpoint; each failure is one 404", () =>
    run(
      Effect.gen(function* () {
        const future = NOW + 86_400_000;
        const verified = yield* site("verified", future);
        const expired = yield* site("verified", 1);
        const unknown = "00000000-0000-4000-8000-000000000000";
        const token = tokenOf(verified);
        expect(yield* status(`/api/v1/monitoring/sites/${verified}`, token)).toBe(200);
        expect(yield* status(`/api/v1/monitoring/sites/${verified}`, `${token}x`)).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${verified}`, tokenOf(expired))).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${verified}`, null)).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${expired}`, tokenOf(expired))).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${unknown}`, token)).toBe(404);
        expect(yield* status("/api/v1/monitoring/sites/not-a-uuid", token)).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${Str.toUpperCase(verified)}`, token)).toBe(
          200,
        );
      }),
    ),
  );

  it.effect("verify takes the token alone; the outcome routes need a verified site", () =>
    run(
      Effect.gen(function* () {
        const future = NOW + 86_400_000;
        const pending = yield* site("pending", null);
        const paused = yield* site("paused", future);
        const pendingToken = tokenOf(pending);
        const pausedToken = tokenOf(paused);
        // This test has no queue: a token that passes gets the 503 of the queue.
        expect(
          yield* status(`/api/v1/monitoring/sites/${pending}/verify`, pendingToken, "POST"),
        ).toBe(503);
        expect(
          yield* status(`/api/v1/monitoring/sites/${pending}/verify`, "iar_mon_x", "POST"),
        ).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${pending}/status`, pendingToken)).toBe(404);
        expect(yield* status(`/api/v1/monitoring/sites/${paused}`, pausedToken)).toBe(200);
        expect(yield* status(`/api/v1/monitoring/sites/${paused}/outcomes`, pausedToken)).toBe(404);
      }),
    ),
  );

  it.effect("the 404 of the plug is the default problem of ProblemController", () =>
    run(
      Effect.gen(function* () {
        const response = yield* serve(new Request(`${BASE}/api/v1/monitoring/sites/x/history`));
        expect(yield* json(response)).toEqual({
          type: "https://isagentready.com/problems/not-found",
          title: "Not found",
          status: 404,
          detail: "The request could not be completed",
          instance: "/api/v1/monitoring/sites/x/history",
          error: "not_found",
          message: "The request could not be completed",
        });
      }),
    ),
  );
});

describe("request bodies", () => {
  const post = (body: string, headers: Record<string, string>) =>
    serve(
      new Request(`${BASE}/api/v1/scan`, {
        method: "POST",
        body,
        headers: { "content-type": "application/json", ...headers },
      }),
    );

  it.effect("a broken JSON body gets the 400 of Plug.Parsers", () =>
    run(
      Effect.gen(function* () {
        const asJson = yield* post("{bad", { accept: "application/json" });
        expect(asJson.status).toBe(400);
        expect(yield* json(asJson)).toEqual({ errors: { detail: "Bad Request" } });
        const asHtml = yield* post("{bad", { accept: "*/*" });
        expect(yield* text(asHtml)).toBe("Bad Request");
      }),
    ),
  );

  it.effect("a body over 1 000 000 bytes gets 413", () =>
    run(
      Effect.gen(function* () {
        const response = yield* post(`{"url":"${Str.repeat("a", 1_000_001)}"}`, {});
        expect(response.status).toBe(413);
      }),
    ),
  );

  it.effect("a missing url is the 400 problem of the scan controller", () =>
    run(
      Effect.gen(function* () {
        const response = yield* post("{}", {});
        expect(response.status).toBe(400);
        expect(yield* json(response)).toMatchObject({
          error: "bad_request",
          detail: "Missing required parameter: url",
        });
      }),
    ),
  );
});

describe("review findings", () => {
  it.effect("a path with a repeated slash or an escape counts against the API bucket", () =>
    run(
      Effect.gen(function* () {
        const limited = Effect.provideService(RequestLimits, { ...requestLimits, api: 2 });
        yield* Effect.forEach(Array.from({ length: 2 }), () => limited(get("/api/v2/rankings")), {
          discard: true,
        });
        expect((yield* limited(get("//api/v2/rankings"))).status).toBe(429);
        expect((yield* limited(get("/%61pi/v2/rankings"))).status).toBe(429);
      }),
    ),
  );

  it.effect("a defect is the 500 of the endpoint, with the headers of the frame", () =>
    run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE monitored_sites`;
        const path = "/api/v1/monitoring/sites/00000000-0000-4000-8000-000000000000";
        const asJson = yield* get(path, { accept: "application/json" });
        expect(asJson.status).toBe(500);
        expect(yield* json(asJson)).toEqual({ errors: { detail: "Internal Server Error" } });
        expect(asJson.headers.get("x-request-id")).not.toBeNull();
        const asHtml = yield* get(path, { accept: "*/*" });
        expect(yield* text(asHtml)).toBe("Internal Server Error");
      }),
    ),
  );

  it.effect("the log of a database defect names the operation and the kind of failure", () =>
    run(
      Effect.gen(function* () {
        const lines: Array<Readonly<Record<string, unknown>>> = [];
        const capture = Logger.layer([
          Logger.make(({ message, fiber }) => {
            lines.push({
              message: Arr.join(Arr.map(Arr.ensure(message), String), " "),
              ...fiber.getRef(References.CurrentLogAnnotations),
            });
          }),
        ]);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE monitored_sites`;
        const path = "/api/v1/monitoring/sites/00000000-0000-4000-8000-000000000000";
        yield* get(path, { accept: "application/json" }).pipe(Effect.provide(capture));
        expect(Arr.filter(lines, (line) => line["message"] === "Request failed")).toEqual([
          {
            message: "Request failed",
            defect: "@isagentready/db/DatabaseError",
            operation: expect.any(String),
            failure: "other",
            path,
          },
        ]);
      }),
    ),
  );

  it.effect("each body goes through the parsers before the quota, as Plug.Parsers does", () =>
    run(
      Effect.gen(function* () {
        const broken = yield* serve(
          new Request(`${BASE}/api/nope`, {
            method: "POST",
            body: "{bad",
            headers: { "content-type": "application/json" },
          }),
        );
        expect(broken.status).toBe(400);
        expect(broken.headers.get("ratelimit-limit")).toBeNull();
        expect(broken.headers.get("link")).toBeNull();
        const large = yield* serve(
          new Request(`${BASE}/api/nope`, {
            method: "POST",
            body: Str.repeat("a", 1_000_001),
            headers: { "content-type": "application/x-www-form-urlencoded" },
          }),
        );
        expect(large.status).toBe(413);
        const form = new FormData();
        form.set("url", "https://multipart.example/");
        const multipart = yield* serve(
          new Request(`${BASE}/api/v1/scan`, { method: "POST", body: form }),
        );
        expect(multipart.status).toBe(202);
        expect(yield* json(multipart)).toMatchObject({ domain: "multipart.example" });
      }),
    ),
  );

  it.effect("a burst 429 of a handler does not claim that hourly quota remains", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(false);
      const response = yield* serve(
        new Request(`${BASE}/api/v1/scan`, {
          method: "POST",
          body: '{"url":"https://example.com"}',
          headers: { "content-type": "application/json" },
        }),
      ).pipe(Effect.provide(services(recorder, open)));
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
      expect(response.headers.get("ratelimit-remaining")).toBeNull();
    }),
  );

  it.effect("a scan answer has the JSON media type of Phoenix, with its charset", () =>
    run(
      Effect.gen(function* () {
        const response = yield* serve(
          new Request(`${BASE}/api/v1/scan`, {
            method: "POST",
            body: '{"url":"https://charset.example"}',
            headers: { "content-type": "application/json" },
          }),
        );
        expect(response.status).toBe(202);
        expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
      }),
    ),
  );

  it.effect("the Link header names the site of the host", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/api/nope", { host: "webmcpaudit.com" });
        expect(response.headers.get("link")).toContain(
          "<https://webmcpaudit.com/.well-known/api-catalog>",
        );
      }),
    ),
  );

  it.effect("a path with a malformed percent escape is unroutable and skips rate limiting", () =>
    run(
      Effect.gen(function* () {
        for (const path of ["/api/v1/scan/x%ZZ", "//api/v1/scan/x%ZZ"]) {
          const response = yield* get(path);
          expect(response.status).toBe(404);
          expect(yield* json(response)).toMatchObject({
            error: "not_found",
            instance: path,
          });
          expect(response.headers.get("ratelimit-limit")).toBeNull();
          expect(response.headers.get("link")).toBeNull();
        }
      }),
    ),
  );

  it.effect(
    "an unrouted API read path with invalid UTF-8 still uses the API quota and JSON 429",
    () =>
      run(
        Effect.gen(function* () {
          const paths = [
            "/api/v2/checkpoints/%FF",
            "//api/v2/checkpoints/%FF",
            "/api/v2/checkpoints/%FF/",
            "/API/v2/checkpoints/%FF",
          ];
          for (const [index, path] of paths.entries()) {
            const limited = Effect.provideService(RequestLimits, { ...requestLimits, api: 1 });
            const headers = { "cf-connecting-ip": `198.51.100.${index + 1}` };
            const first = yield* limited(get(path, headers));
            expect(first.status).toBe(404);
            expect(first.headers.get("ratelimit-limit")).toBe("1");
            expect(first.headers.get("ratelimit-remaining")).toBe("0");
            expect(first.headers.get("link")).toContain('rel="api-catalog"');
            expect(yield* json(first)).toMatchObject({
              error: "checkpoint_not_found",
              detail: "No checkpoint has the id <<255>>",
              instance: path,
            });
            const second = yield* limited(get(path, headers));
            expect(second.status).toBe(429);
            expect(second.headers.get("content-type")).toBe("application/json; charset=utf-8");
            expect(yield* json(second)).toMatchObject({
              status: 429,
              error: "Too many requests",
              instance: path,
            });
          }
        }),
      ),
  );
});

describe("the client key of the request limits", () => {
  it("counts an IPv6 address by its /64 prefix and an IPv4 address whole", () => {
    expect(clientKey("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:0db8:0001:0002:ffff:0:0:9")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(clientKey("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(clientKey("198.51.100.7")).toBe("198.51.100.7");
    expect(clientKey(undefined)).toBe("unknown");
    expect(clientKey("not an address")).toBe("not an address");
  });

  it.effect("gives the addresses of one IPv6 /64 one bucket", () =>
    run(
      Effect.gen(function* () {
        const first = yield* get("/api/v2/rankings", { "cf-connecting-ip": "2001:db8:1:2::1" });
        const second = yield* get("/api/v2/rankings", {
          "cf-connecting-ip": "2001:db8:1:2:ffff::9",
        });
        const other = yield* get("/api/v2/rankings", { "cf-connecting-ip": "2001:db8:1:3::1" });
        expect(first.headers.get("ratelimit-remaining")).toBe("99");
        expect(second.headers.get("ratelimit-remaining")).toBe("98");
        expect(other.headers.get("ratelimit-remaining")).toBe("99");
      }),
    ),
  );
});
