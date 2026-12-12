/**
 * The favicon proxy. Cases from `favicon_controller_test.exs` and the
 * doctests of `FaviconCache`: the scope rule (known websites only), the
 * media type and magic byte checks, the cache of hits and misses, and the
 * destination policy of the outbound fetch.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { website } from "../../../packages/db/test/support/fixtures.ts";
import type { FetchedIcon } from "../src/favicon/faviconCache.ts";
import { sniffContentType, validateFavicon } from "../src/favicon/faviconCache.ts";
import { allowedDestination } from "../src/favicon/faviconFetch.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const NOW = 1_800_000_000_000;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const GOOGLE = "https://www.google.com/s2/favicons?domain=known.example&sz=64";

const run = <A, E>(
  responses: ReadonlyMap<string, FetchedIcon>,
  fetched: Array<string>,
  body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open, responses, fetched)));
  });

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

const get = (domain: string) => serve(new Request(`https://api.example/favicon/${domain}`));

describe("the favicon route", () => {
  it.effect("refuses an invalid domain and asks nothing for an unknown one", () => {
    const fetched: Array<string> = [];
    return run(
      new Map(),
      fetched,
      Effect.gen(function* () {
        expect((yield* get("not_a_domain")).status).toBe(400);
        const unknown = yield* get("unknown.example");
        expect(unknown.status).toBe(204);
        expect(unknown.headers.get("cache-control")).toBe("no-store");
        expect(fetched).toEqual([]);
      }),
    );
  });

  it.effect("serves a valid icon for a day and keeps it", () => {
    const fetched: Array<string> = [];
    return run(
      new Map([[GOOGLE, { status: 200, contentType: "image/png", body: PNG }]]),
      fetched,
      Effect.gen(function* () {
        yield* website("known.example");
        const first = yield* get("Known.Example");
        expect(first.status).toBe(200);
        expect(first.headers.get("content-type")).toBe("image/png");
        expect(first.headers.get("cache-control")).toBe(
          "public, max-age=86400, stale-while-revalidate=604800",
        );
        expect(first.headers.get("x-content-type-options")).toBe("nosniff");
        expect((yield* get("known.example")).status).toBe(200);
        expect(fetched).toEqual([GOOGLE]);
      }),
    );
  });

  it.effect(
    "serves valid hostnames longer than 100 characters up to 253 characters, including Unicode",
    () => {
      const fetched: Array<string> = [];
      const domain109 = `${Str.repeat(50)("a")}.${Str.repeat(50)("b")}.example`;
      const domain253 = `${Str.repeat(63)("a")}.${Str.repeat(63)("b")}.${Str.repeat(63)("c")}.${Str.repeat(53)("d")}.example`;
      const unicodeLabel = Str.repeat(25)("ü");
      const unicodeLong = `${unicodeLabel}.${unicodeLabel}.${unicodeLabel}.${unicodeLabel}.example`;
      const unicodeLongAscii = new URL(`https://${unicodeLong}`).hostname;
      const domain254 = `${Str.repeat(63)("a")}.${Str.repeat(63)("b")}.${Str.repeat(63)("c")}.${Str.repeat(54)("d")}.example`;
      const google109 = `https://www.google.com/s2/favicons?domain=${domain109}&sz=64`;
      const google253 = `https://www.google.com/s2/favicons?domain=${domain253}&sz=64`;
      const googleUnicode = `https://www.google.com/s2/favicons?domain=${unicodeLongAscii}&sz=64`;
      return run(
        new Map([
          [google109, { status: 200, contentType: "image/png", body: PNG }],
          [google253, { status: 200, contentType: "image/png", body: PNG }],
          [googleUnicode, { status: 200, contentType: "image/png", body: PNG }],
        ]),
        fetched,
        Effect.gen(function* () {
          expect(domain109).toHaveLength(109);
          expect(domain253).toHaveLength(253);
          expect(domain254).toHaveLength(254);
          expect(unicodeLong.length).toBeGreaterThan(100);
          expect(encodeURIComponent(unicodeLong).length).toBeGreaterThan(512);
          expect(unicodeLongAscii.length).toBeLessThanOrEqual(253);

          yield* website(domain109);
          const response109 = yield* get(domain109);
          expect(response109.status).toBe(200);
          expect(response109.headers.get("content-type")).toBe("image/png");

          yield* website(domain253);
          const response253 = yield* get(domain253);
          expect(response253.status).toBe(200);
          expect(response253.headers.get("content-type")).toBe("image/png");

          yield* website(unicodeLong);
          const responseUnicode = yield* get(encodeURIComponent(unicodeLong));
          expect(responseUnicode.status).toBe(200);
          expect(responseUnicode.headers.get("content-type")).toBe("image/png");

          expect((yield* get(domain254)).status).toBe(400);
          expect(fetched).toEqual([google109, google253, googleUnicode]);
        }),
      );
    },
  );

  it.effect(
    "serves an internationalized domain using its Unicode website row and punycode fetch",
    () => {
      const fetched: Array<string> = [];
      const idnGoogle = "https://www.google.com/s2/favicons?domain=xn--bcher-kva.example&sz=64";
      const sigmaGoogle = "https://www.google.com/s2/favicons?domain=xn--pxavbq.example&sz=64";
      const middleDotGoogle = "https://www.google.com/s2/favicons?domain=xn--ll-0ea.example&sz=64";
      const cafeGoogle = "https://www.google.com/s2/favicons?domain=xn--caf-dma.example&sz=64";
      const shopGoogle = "https://www.google.com/s2/favicons?domain=shop.example.com&sz=64";
      return run(
        new Map([
          [idnGoogle, { status: 200, contentType: "image/png", body: PNG }],
          [sigmaGoogle, { status: 200, contentType: "image/png", body: PNG }],
          [middleDotGoogle, { status: 200, contentType: "image/png", body: PNG }],
          [cafeGoogle, { status: 200, contentType: "image/png", body: PNG }],
          [shopGoogle, { status: 200, contentType: "image/png", body: PNG }],
        ]),
        fetched,
        Effect.gen(function* () {
          yield* website("bücher.example");
          const response = yield* get(encodeURIComponent("Bücher.example"));
          expect(response.status).toBe(200);
          expect(response.headers.get("content-type")).toBe("image/png");
          expect(fetched).toEqual([idnGoogle]);
          // The ASCII form of a Unicode website row finds the same row and cache entry.
          expect((yield* get("xn--bcher-kva.example")).status).toBe(200);
          expect(fetched).toEqual([idnGoogle]);

          yield* website("οδοσ.example");
          const sigma = yield* get(encodeURIComponent("ΟΔΟΣ.example"));
          expect(sigma.status).toBe(200);
          expect(fetched).toEqual([idnGoogle, sigmaGoogle]);

          yield* website("l·l.example");
          const middleDot = yield* get(encodeURIComponent("l·l.example"));
          expect(middleDot.status).toBe(200);
          expect(fetched).toEqual([idnGoogle, sigmaGoogle, middleDotGoogle]);

          // A website scanned via its ASCII punycode form still resolves for Unicode lookups
          // and shares the ASCII cache key.
          yield* website("xn--caf-dma.example");
          const cafe = yield* get(encodeURIComponent("café.example"));
          expect(cafe.status).toBe(200);
          expect(fetched).toEqual([idnGoogle, sigmaGoogle, middleDotGoogle, cafeGoogle]);
          expect((yield* get("xn--caf-dma.example")).status).toBe(200);
          expect(fetched).toEqual([idnGoogle, sigmaGoogle, middleDotGoogle, cafeGoogle]);

          // IDNA dot equivalents (such as U+3002) resolve against the raw, Unicode or ASCII row.
          yield* website("shop.example.com");
          expect((yield* get(encodeURIComponent("shop.example。com"))).status).toBe(200);
          expect((yield* get(encodeURIComponent("bücher。example"))).status).toBe(200);
          expect(fetched).toEqual([
            idnGoogle,
            sigmaGoogle,
            middleDotGoogle,
            cafeGoogle,
            shopGoogle,
          ]);

          for (const invalid of [
            "-bücher.example",
            "bücher-.example",
            "bücher_test.example",
            "bücher..example",
            "bücher.example.",
            "bücher.example:80",
          ]) {
            expect((yield* get(encodeURIComponent(invalid))).status).toBe(400);
          }
        }),
      );
    },
  );

  it.effect("resolves a legacy website row stored with a trailing dot", () => {
    const fetched: Array<string> = [];
    const dottedGoogle = "https://www.google.com/s2/favicons?domain=dotted.example&sz=64";
    const idnDottedGoogle = "https://www.google.com/s2/favicons?domain=xn--bcher-kva.example&sz=64";
    const punycodeDottedGoogle =
      "https://www.google.com/s2/favicons?domain=xn--caf-dma.example&sz=64";
    return run(
      new Map([
        [dottedGoogle, { status: 200, contentType: "image/png", body: PNG }],
        [idnDottedGoogle, { status: 200, contentType: "image/png", body: PNG }],
        [punycodeDottedGoogle, { status: 200, contentType: "image/png", body: PNG }],
      ]),
      fetched,
      Effect.gen(function* () {
        yield* website("dotted.example.");
        const ascii = yield* get("dotted.example");
        expect(ascii.status).toBe(200);
        expect(ascii.headers.get("content-type")).toBe("image/png");
        expect((yield* get("dotted.example")).status).toBe(200);

        yield* website("bücher.example.");
        const unicode = yield* get(encodeURIComponent("bücher.example"));
        expect(unicode.status).toBe(200);

        yield* website("xn--caf-dma.example.");
        const punycode = yield* get(encodeURIComponent("café.example"));
        expect(punycode.status).toBe(200);

        expect(fetched).toEqual([dottedGoogle, idnDottedGoogle, punycodeDottedGoogle]);
      }),
    );
  });

  it.effect("fetches an icon older than 30 days again, so a new logo shows", () => {
    const fetched: Array<string> = [];
    const responses = new Map([[GOOGLE, { status: 200, contentType: "image/png", body: PNG }]]);
    return run(
      responses,
      fetched,
      Effect.gen(function* () {
        yield* website("known.example");
        expect((yield* get("known.example")).headers.get("content-type")).toBe("image/png");
        responses.set(GOOGLE, { status: 200, contentType: "image/jpeg", body: JPEG });
        yield* TestClock.adjust("29 days");
        expect((yield* get("known.example")).headers.get("content-type")).toBe("image/png");
        expect(fetched).toEqual([GOOGLE]);
        yield* TestClock.adjust("2 days");
        expect((yield* get("known.example")).headers.get("content-type")).toBe("image/jpeg");
        expect(fetched).toEqual([GOOGLE, GOOGLE]);
      }),
    );
  });

  it.effect("keeps serving an old icon when the new lookup finds nothing", () => {
    const fetched: Array<string> = [];
    const responses = new Map([[GOOGLE, { status: 200, contentType: "image/png", body: PNG }]]);
    return run(
      responses,
      fetched,
      Effect.gen(function* () {
        yield* website("known.example");
        expect((yield* get("known.example")).status).toBe(200);
        responses.delete(GOOGLE);
        yield* TestClock.adjust("31 days");
        const stale = yield* get("known.example");
        expect(stale.status).toBe(200);
        expect(stale.headers.get("content-type")).toBe("image/png");
        expect(fetched).toHaveLength(4);
        // The miss of the failed lookup holds the next lookup back for 30 minutes.
        expect((yield* get("known.example")).status).toBe(200);
        expect(fetched).toHaveLength(4);
      }),
    );
  });

  it.effect("skips a body whose type is not a matching raster image, and caches the miss", () => {
    const fetched: Array<string> = [];
    return run(
      new Map([
        [GOOGLE, { status: 200, contentType: "text/html", body: PNG }],
        [
          "https://icons.duckduckgo.com/ip3/known.example.ico",
          { status: 200, contentType: "image/png", body: JPEG },
        ],
        [
          "https://known.example/favicon.ico",
          { status: 200, contentType: "image/svg+xml", body: PNG },
        ],
      ]),
      fetched,
      Effect.gen(function* () {
        yield* website("known.example");
        const miss = yield* get("known.example");
        expect(miss.status).toBe(204);
        expect(miss.headers.get("cache-control")).toBe("public, max-age=1800");
        expect(fetched).toHaveLength(3);
        yield* get("known.example");
        expect(fetched).toHaveLength(3);
        yield* TestClock.adjust("31 minutes");
        yield* get("known.example");
        expect(fetched).toHaveLength(6);
      }),
    );
  });
});

describe("the media type checks (FaviconCache doctests)", () => {
  it("sniffs the magic bytes", () => {
    expect(sniffContentType(PNG)).toBe("image/png");
    expect(sniffContentType(JPEG)).toBe("image/jpeg");
    expect(sniffContentType(new TextEncoder().encode("<html>not an image</html>"))).toBe(
      "application/octet-stream",
    );
  });

  it("accepts a declared icon type for icon bytes, and refuses SVG and a missing type", () => {
    const ico = Uint8Array.from([0, 0, 1, 0, 1]);
    expect(Option.getOrNull(validateFavicon("image/vnd.microsoft.icon", ico))).toBe("image/x-icon");
    expect(validateFavicon("image/svg+xml", PNG)._tag).toBe("None");
    expect(validateFavicon(undefined, PNG)._tag).toBe("None");
    expect(validateFavicon("IMAGE/PNG; charset=binary", PNG)._tag).toBe("Some");
  });
});

describe("the destination policy", () => {
  it.each([
    ["https://www.google.com/s2/favicons?domain=a.example", true],
    ["https://example.com/favicon.ico", true],
    ["http://example.com/favicon.ico", false],
    ["https://127.0.0.1/favicon.ico", false],
    ["https://[::1]/favicon.ico", false],
    ["https://localhost/favicon.ico", false],
    ["https://intranet/favicon.ico", false],
    ["https://user:pw@example.com/favicon.ico", false],
  ])("%s: %s", (url, expected) => {
    expect(allowedDestination(new URL(url))).toBe(expected);
  });
});
