/**
 * The findings of the independent review of the read endpoints. Each case
 * failed on the code before its fix.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { website } from "../../../packages/db/test/support/fixtures.ts";
import { FaviconStore, type FetchedIcon } from "../src/favicon/faviconCache.ts";
import { allowedDestination } from "../src/favicon/faviconFetch.ts";
import { contractDocument } from "../src/http/contract/document.ts";
import { inspectBinary, inspectString } from "../src/http/frame/inspect.ts";
import { parsePositiveInt } from "../src/http/frame/params.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";
const NOW = 1_800_000_000_000;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

const services = (
  recorder: Parameters<typeof testServices>[0],
  open: Ref.Ref<boolean>,
  responses: ReadonlyMap<string, FetchedIcon>,
  fetched: Array<string>,
) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(responses, fetched),
  );

const run = <A, E>(
  body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
  responses: ReadonlyMap<string, FetchedIcon> = new Map(),
  fetched: Array<string> = [],
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open, responses, fetched)));
  });

const get = (path: string, headers: Record<string, string> = {}) =>
  serve(new Request(`${BASE}${path}`, { headers }));

const json = (response: Response) => Effect.promise(() => response.json());

describe("the favicon proxy (review findings 1 to 3)", () => {
  it.effect("limits the outbound lookups of one client address per hour", () => {
    const fetched: Array<string> = [];
    return run(
      Effect.gen(function* () {
        for (let index = 0; index < 61; index += 1) {
          yield* website(`site-${index}.example`);
        }
        const headers = { "cf-connecting-ip": "203.0.113.9" };
        for (let index = 0; index < 60; index += 1) {
          expect((yield* get(`/favicon/site-${index}.example`, headers)).status).toBe(204);
        }
        expect(fetched).toHaveLength(180);
        const deferred = yield* get("/favicon/site-60.example", headers);
        expect(deferred.status).toBe(204);
        expect(deferred.headers.get("cache-control")).toBe("no-store");
        expect(fetched).toHaveLength(180);
        const other = yield* get("/favicon/site-60.example", {
          "cf-connecting-ip": "203.0.113.10",
        });
        expect(other.headers.get("cache-control")).toBe("public, max-age=1800");
        expect(fetched).toHaveLength(183);
      }),
      new Map(),
      fetched,
    );
  });

  it.effect("checks the website row before the stored icon and miss, as Phoenix", () =>
    run(
      Effect.gen(function* () {
        const store = yield* FaviconStore;
        yield* store.put("removed.example", { contentType: "image/png", body: PNG });
        yield* store.putMiss("missed.example", NOW + 60_000);
        for (const domain of ["removed.example", "missed.example"]) {
          const response = yield* get(`/favicon/${domain}`);
          expect(response.status).toBe(204);
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
      }),
    ),
  );

  it.each([
    ["https://localhost./favicon.ico", false],
    ["https://foo.localhost./favicon.ico", false],
    ["https://localhost%2e/favicon.ico", false],
    ["https://example.com:8443/favicon.ico", false],
    ["https://example.com:443/favicon.ico", true],
    ["https://example.com./favicon.ico", true],
  ])("the destination policy: %s is %s", (url, expected) => {
    expect(allowedDestination(new URL(url))).toBe(expected);
  });
});

describe("methodology and checkpoints (review findings 4 and 6)", () => {
  it.effect("answers a structured methodology version with the 404 problem", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/api/v2/methodology?version[]=x");
        expect(response.status).toBe(404);
        expect(yield* json(response)).toMatchObject({ error: "unknown_methodology_version" });
      }),
    ),
  );

  it.effect("quotes the checkpoint id as Elixir inspect/1", () =>
    run(
      Effect.gen(function* () {
        const newline = yield* json(yield* get("/api/v2/checkpoints/a%0Ab%23%7By%7D"));
        expect(newline).toMatchObject({
          error: "checkpoint_not_found",
          detail: 'No checkpoint has the id "a\\nb\\#{y}"',
        });
        const invalid = yield* get("/api/v2/checkpoints/%FF");
        expect(invalid.status).toBe(404);
        expect(invalid.headers.get("ratelimit-limit")).toBe("100");
        expect(invalid.headers.get("link")).toContain('rel="api-catalog"');
        expect(yield* json(invalid)).toMatchObject({
          error: "checkpoint_not_found",
          detail: "No checkpoint has the id <<255>>",
        });
      }),
    ),
  );

  it.effect("answers the other undecodable read paths as their controller", () =>
    run(
      Effect.gen(function* () {
        for (const path of ["/api/v2/methodology/%FF", "/api/v2/methodology/%FF/scoring"]) {
          const response = yield* get(path);
          expect(response.status).toBe(404);
          expect(response.headers.get("ratelimit-limit")).toBe("100");
          expect(response.headers.get("link")).toContain('rel="api-catalog"');
          expect(yield* json(response)).toMatchObject({ error: "unknown_methodology_version" });
        }
        expect((yield* get("/favicon/%FF")).status).toBe(400);
        const scan = yield* get("/api/v1/scan/%FF");
        expect(scan.status).toBe(404);
        expect(yield* json(scan)).toMatchObject({ error: "not_found" });
      }),
    ),
  );

  it("formats the cases of the Elixir 1.20 reference", () => {
    const bytes = (...values: ReadonlyArray<number>) => Uint8Array.from(values);
    const cases: ReadonlyArray<readonly [string | Uint8Array, string]> = [
      ["a\nb", '"a\\nb"'],
      ["x#{y}", '"x\\#{y}"'],
      ["tab\tz", '"tab\\tz"'],
      [bytes(255), "<<255>>"],
      [bytes(97, 1, 98), "<<97, 1, 98>>"],
      ["del\u007f", '"del\\d"'],
      ["bell\u0007", '"bell\\a"'],
      ["esc\u001b", '"esc\\e"'],
      ["nbsp ", '"nbsp\\u00A0"'],
      ["c1\u0085", "<<99, 49, 194, 133>>"],
      ['q"\\', '"q\\"\\\\"'],
      ["nul\u0000", "<<110, 117, 108, 0>>"],
      ["vt\u000b\b\f\r", '"vt\\v\\b\\f\\r"'],
      ["é😀", '"é😀"'],
      ["zw​", '"zw\\u200B"'],
      ["bidi‮", '"bidi\\u202E"'],
      ["ls ", '"ls\\u2028"'],
      ["#", '"#"'],
      ["a#b", '"a#b"'],
      ["ok￿", "<<111, 107, 239, 191, 191>>"],
    ];
    for (const [input, expected] of cases) {
      expect(typeof input === "string" ? inspectString(input) : inspectBinary(input)).toBe(
        expected,
      );
    }
    const long = inspectString(Str.repeat(4100)("a"));
    expect(long.length).toBe(4105);
    expect(Str.endsWith('aa" <> ...')(long)).toBe(true);
  });
});

describe("the rankings pager (review finding 5)", () => {
  it("reads an integer above the safe range as a large page, which the caller caps", () => {
    expect(parsePositiveInt("99999999999999999999", 1)).toBe(Number.MAX_SAFE_INTEGER);
    expect(parsePositiveInt("-99999999999999999999", 1)).toBe(1);
    expect(parsePositiveInt("000", 25)).toBe(25);
    expect(parsePositiveInt("+7", 25)).toBe(7);
  });

  it.effect("caps such a page and page size as Phoenix", () =>
    run(
      Effect.gen(function* () {
        const body = yield* json(
          yield* get("/api/v2/rankings?per_page=99999999999999999999&page=99999999999999999999"),
        );
        expect(body).toMatchObject({ page: 10_000, per_page: 100 });
      }),
    ),
  );
});

describe("/openapi.json (review finding 7)", () => {
  it.effect("serves the contract document, built on the first request", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/openapi.json");
        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual(contractDocument(false));
      }),
    ),
  );

  it.effect("answers a matching If-None-Match with 304", () =>
    run(
      Effect.gen(function* () {
        const first = yield* get("/openapi.json");
        const etag = first.headers.get("etag") ?? "";
        expect(etag).not.toBe("");
        const second = yield* get("/openapi.json", { "if-none-match": etag });
        expect(second.status).toBe(304);
        expect(second.headers.get("etag")).toBe(etag);
      }),
    ),
  );
});
