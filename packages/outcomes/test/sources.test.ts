/** Port of `CrawlerSourcesTest` and `CrawlerSourceFetcherTest`. */
import { Outcomes } from "@isagentready/db/Outcomes";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { withDatabase } from "../../db/test/support/layers.ts";
import { crawlerIdentities } from "../src/Registry.ts";
import {
  CrawlerSourceFetcher,
  parseSource,
  refreshCrawlerSources,
  SourceRefused,
  sourceSetOverlaps,
} from "../src/Sources.ts";

const encoder = new TextEncoder();
const fetchedAt = Date.UTC(2026, 6, 2);

/** A provider payload with one prefix; `created: false` leaves out the creation time. */
const body = (prefix: string, created = true) =>
  encoder.encode(
    `{${created ? '"creationTime":"2026-07-01T00:00:00Z",' : ""}"prefixes":[{"ipv4Prefix":"${prefix}"}]}`,
  );

const reasonOf = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, never, R> =>
  Effect.match(effect, {
    onFailure: (error) => (Schema.is(SourceRefused)(error) ? error.reason : String(error)),
    onSuccess: () => "ok",
  });

const [google, bing] = crawlerIdentities;
const openai = Arr.filter(crawlerIdentities, (entry) => entry.provider === "openai");

describe("parseSource", () => {
  it.effect("rejects malformed, private and reserved provider ranges", () =>
    Effect.gen(function* () {
      if (google === undefined) return;
      for (const prefix of [
        "10.0.0.0/8",
        "100.64.0.0/10",
        "192.0.2.0/24",
        "2001:db8::/32",
        "30.0.0.0/33",
        "bad",
      ]) {
        expect(yield* reasonOf(parseSource(google, body(prefix), fetchedAt)), prefix).toBe(
          "invalid_cidr",
        );
      }
      expect(yield* reasonOf(parseSource(google, body("30.0.0.0/24", false), fetchedAt))).toBe(
        "missing_creation_time",
      );
    }),
  );

  it.effect("parses the official UTC-naive creation time format", () =>
    Effect.gen(function* () {
      if (google === undefined) return;
      const texts = import.meta.glob<string>("./fixtures/openai_searchbot.json", {
        query: "?raw",
        import: "default",
        eager: true,
      });
      const source = yield* parseSource(
        google,
        encoder.encode(texts["./fixtures/openai_searchbot.json"] ?? ""),
        Date.UTC(2026, 7, 13),
      );
      expect(source.providerCreationTime).toBe(Date.UTC(2026, 5, 30));
      expect(source.cidrs).toEqual(["20.10.20.0/24"]);
    }),
  );

  it.effect("rejects overlapping identities, and accepts the reviewed shared OpenAI ranges", () =>
    Effect.gen(function* () {
      const [left, right] = openai;
      if (google === undefined || bing === undefined || left === undefined || right === undefined)
        return;
      const shared = body("30.0.0.0/24");
      const sources = [
        yield* parseSource(google, shared, fetchedAt),
        yield* parseSource(bing, shared, fetchedAt),
      ];
      expect(sourceSetOverlaps(sources)).toBe(true);
      const openaiSources = [
        yield* parseSource(left, shared, fetchedAt),
        yield* parseSource(right, shared, fetchedAt),
      ];
      expect(sourceSetOverlaps(openaiSources)).toBe(false);
      expect(openaiSources[0]?.crawlerIdentity).not.toBe(openaiSources[1]?.crawlerIdentity);
    }),
  );
});

/** A transport stub that answers every request with one response. */
const transport = (contentType: string) =>
  Layer.succeed(
    OutboundTransport,
    OutboundTransport.of({
      request: (url) =>
        Effect.succeed({
          status: 200,
          headers: { "content-type": contentType, etag: "official-etag" },
          body: encoder.encode('{"prefixes":[]}'),
          finalUrl: url,
        }),
      validateUrl: () => Effect.void,
      resolvePublicDestination: () => Effect.die("not used"),
      tcpReachable: () => Effect.succeed(true),
    }),
  );

const fetchWith = (url: string, contentType: string) =>
  Effect.flatMap(Effect.service(CrawlerSourceFetcher), (fetcher) => fetcher.fetch(url)).pipe(
    Effect.provide(CrawlerSourceFetcher.layer.pipe(Layer.provide(transport(contentType)))),
  );

const urlOf = (identity: string): string =>
  Option.getOrElse(
    Option.map(
      Arr.findFirst(crawlerIdentities, (entry) => entry.identity === identity),
      (entry) => entry.url,
    ),
    () => "",
  );

describe("CrawlerSourceFetcher", () => {
  it.effect("accepts octet-stream bytes only from the ChatGPT user source", () =>
    Effect.gen(function* () {
      const fetched = yield* fetchWith(urlOf("chatgpt_user"), "application/octet-stream");
      expect([new TextDecoder().decode(fetched.body), fetched.etag]).toEqual([
        '{"prefixes":[]}',
        "official-etag",
      ]);
      expect(yield* reasonOf(fetchWith(urlOf("gptbot"), "application/octet-stream"))).toBe(
        "invalid_content_type",
      );
    }),
  );

  it.effect("accepts exact JSON media types with parameters, and nothing else", () =>
    Effect.gen(function* () {
      expect(
        yield* reasonOf(fetchWith(urlOf("google_common"), " Application/JSON ; charset=utf-8")),
      ).toBe("ok");
      expect(yield* reasonOf(fetchWith(urlOf("google_common"), "text/html"))).toBe(
        "invalid_content_type",
      );
      expect(
        yield* reasonOf(fetchWith("https://example.com/ranges.json", "application/json")),
      ).toBe("source_not_allowlisted");
    }),
  );
});

/** A fetcher that answers each registry URL with its own public range, and can fail one URL. */
const fixtureFetcher = (failing: { url: string | null }) =>
  Layer.succeed(
    CrawlerSourceFetcher,
    CrawlerSourceFetcher.of({
      fetch: (url) =>
        url === failing.url
          ? Effect.fail(new SourceRefused({ reason: "request_failed" }))
          : Effect.succeed({
              body: body(
                `${
                  Option.getOrElse(
                    Arr.findFirstIndex(crawlerIdentities, (entry) => entry.url === url),
                    () => 0,
                  ) + 20
                }.0.0.0/24`,
              ),
              etag: "fixture",
            }),
    }),
  );

describe("refreshCrawlerSources", () => {
  it.effect("activates only a complete set and keeps the last good set on a failure", () => {
    const failing: { url: string | null } = { url: null };
    return Effect.gen(function* () {
      yield* refreshCrawlerSources;
      const outcomes = yield* Outcomes;
      const sql = yield* SqlClient.SqlClient;
      const first = yield* outcomes.activeCrawlerSnapshots;
      expect(first).toHaveLength(crawlerIdentities.length);
      expect(new Set(Arr.map(first, (row) => row.activation_set_id)).size).toBe(1);
      failing.url = google?.url ?? null;
      expect(yield* reasonOf(refreshCrawlerSources)).toBe("request_failed");
      const count = yield* sql<{
        readonly n: number;
      }>`SELECT count(*) AS n FROM crawler_source_snapshots`;
      expect(count[0]?.n).toBe(first.length);
      failing.url = null;
      yield* refreshCrawlerSources;
      expect(yield* outcomes.activeCrawlerSnapshots).toHaveLength(2 * first.length);
    }).pipe(Effect.provide(Layer.merge(withDatabase(Outcomes.layer), fixtureFetcher(failing))));
  });
});
