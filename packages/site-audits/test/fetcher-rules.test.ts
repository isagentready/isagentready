/** The request rules of the audit fetcher: the run cache, the audit scope, robots and the body bound. */
import { describe, expect, it } from "@effect/vitest";
import {
  type FetchError,
  RequestRefused,
  TransportError,
} from "@isagentready/scanner/fetch-errors";
import {
  Fetcher,
  type FetcherShape,
  fetcherOperations,
  OutboundTransport,
  type OutboundTransportShape,
  type TransportRequest,
} from "@isagentready/scanner/fetcher";
import { auditUserAgent } from "@isagentready/scanner/identity";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  type AuditRobots,
  cached,
  makeAuditFetcher,
  newRunCache,
  type RunCache,
  robotsRefusal,
} from "../src/AuditFetcher.ts";
import { utf8 } from "../src/Crypto.ts";
import { makeNetwork, type Routes } from "./support/network.ts";

const origin = "https://example.com";
const allowAll: AuditRobots = { state: "missing", rules: [] };

const isRefusal = Schema.is(RequestRefused);

/** The result of a request as one word: `ok`, the refusal reason, or the error tag. */
const outcome = <A>(effect: Effect.Effect<A, FetchError>): Effect.Effect<string> =>
  Effect.match(effect, {
    onSuccess: () => "ok",
    onFailure: (error) => (isRefusal(error) ? error.reason : error._tag),
  });

/** An audit fetcher on the fake network, with optional changes to the upstream fetcher. */
const auditFetcher = (input: {
  readonly routes?: Routes;
  readonly robots?: AuditRobots;
  readonly origin?: string;
  readonly cache?: RunCache;
  readonly upstream?: Partial<FetcherShape>;
  readonly transport?: OutboundTransportShape;
}) => {
  const network = makeNetwork(input.routes ?? {});
  return Effect.gen(function* () {
    const audit = makeAuditFetcher({
      upstream: { ...(yield* Effect.service(Fetcher)), ...input.upstream },
      transport: input.transport ?? (yield* Effect.service(OutboundTransport)),
      origin: input.origin ?? origin,
      robots: input.robots ?? allowAll,
      ...(input.cache === undefined ? {} : { cache: input.cache }),
    });
    return { audit, requests: network.requests };
  }).pipe(Effect.provide(network.layer));
};

/** A request that counts its runs and succeeds with `value`. */
const counted = <A>(value: A) => {
  const runs = { count: 0 };
  const request = Effect.sync(() => {
    runs.count += 1;
    return value;
  });
  return { runs, request };
};

describe("the run cache", () => {
  it.effect("keeps each result once and counts the body text of a response", () =>
    Effect.gen(function* () {
      const cache = newRunCache();
      const page = counted({ body: "abc" });
      yield* cached(cache, cache.texts, "page", page.request);
      yield* cached(cache, cache.texts, "page", page.request);
      expect(page.runs.count).toBe(1);
      expect(cache.budget).toEqual({ entries: 1, bytes: 3 });

      yield* cached(
        cache,
        cache.jsonResponses,
        "object",
        Effect.succeed({ status: 200, final_url: "", headers: {}, body: { a: 1 } }),
      );
      yield* cached(cache, cache.jsons, "null", Effect.succeed(null));
      yield* cached(cache, cache.jsons, "number", Effect.succeed(5));
      expect(cache.budget).toEqual({ entries: 4, bytes: 3 + 3 * 64 });

      const down = { count: 0 };
      const failing = Effect.suspend(() => {
        down.count += 1;
        return Effect.fail(new TransportError({ reason: "econnrefused" }));
      });
      yield* Effect.result(cached(cache, cache.texts, "down", failing));
      yield* Effect.result(cached(cache, cache.texts, "down", failing));
      expect(down.count).toBe(1);
      expect(cache.budget).toEqual({ entries: 5, bytes: 3 + 3 * 64 });
    }),
  );

  it.effect("keeps the first result when two requests of one key run at the same time", () =>
    Effect.gen(function* () {
      const cache = newRunCache();
      const secondStarted = yield* Deferred.make<void>();
      const firstKept = yield* Deferred.make<void>();
      const first = Effect.as(Deferred.await(secondStarted), { body: "first" });
      const second = Effect.andThen(
        Deferred.succeed(secondStarted, undefined),
        Effect.as(Deferred.await(firstKept), { body: "second answer" }),
      );
      yield* Effect.all(
        [
          Effect.andThen(
            cached(cache, cache.texts, "page", first),
            Deferred.succeed(firstKept, undefined),
          ),
          cached(cache, cache.texts, "page", second),
        ],
        { concurrency: "unbounded" },
      );
      expect(cache.budget).toEqual({ entries: 1, bytes: 5 });
      const later = counted({ body: "later" });
      expect((yield* cached(cache, cache.texts, "page", later.request)).body).toBe("first");
      expect(later.runs.count).toBe(0);
    }),
  );

  it.effect("keeps at most 4 096 results in one run", () =>
    Effect.gen(function* () {
      const cache = newRunCache();
      for (let index = 0; index < 4_096; index += 1) {
        yield* cached(cache, cache.texts, `page ${index}`, Effect.succeed({ body: "" }));
      }
      expect(cache.budget.entries).toBe(4_096);
      const extra = counted({ body: "" });
      yield* cached(cache, cache.texts, "extra", extra.request);
      yield* cached(cache, cache.texts, "extra", extra.request);
      expect(extra.runs.count).toBe(2);
      expect(cache.budget.entries).toBe(4_096);
    }),
  );

  it.effect("keeps body text up to a total of 48 000 000 bytes in one run", () =>
    Effect.gen(function* () {
      const cache = newRunCache();
      const full = counted({ body: Str.repeat("x", 48_000_000) });
      yield* cached(cache, cache.texts, "full", full.request);
      yield* cached(cache, cache.texts, "full", full.request);
      expect(full.runs.count).toBe(1);
      expect(cache.budget).toEqual({ entries: 1, bytes: 48_000_000 });
      const extra = counted({ body: "y" });
      yield* cached(cache, cache.texts, "extra", extra.request);
      yield* cached(cache, cache.texts, "extra", extra.request);
      expect(extra.runs.count).toBe(2);
      expect(cache.budget).toEqual({ entries: 1, bytes: 48_000_000 });
    }),
  );

  it.effect("counts the UTF-8 bytes of body text, not its string length", () =>
    Effect.gen(function* () {
      const cache = newRunCache();
      // One million characters of two bytes each.
      const body = Str.repeat("\u00e9", 1_000_000);
      for (let index = 0; index < 25; index += 1) {
        yield* cached(cache, cache.texts, `page ${index}`, Effect.succeed({ body }));
      }
      expect(cache.budget).toEqual({ entries: 24, bytes: 48_000_000 });
    }),
  );

  it.effect("counts the bytes of the JSON text of a parsed answer, and at least 64 bytes", () =>
    Effect.gen(function* () {
      const cache = newRunCache();
      const counts = <A>(entries: Map<string, Exit.Exit<A, FetchError>>, key: string, value: A) =>
        Effect.gen(function* () {
          const before = cache.budget.bytes;
          yield* cached(cache, entries, key, Effect.succeed(value));
          return cache.budget.bytes - before;
        });
      const response = (body: Schema.Json) => ({ status: 200, final_url: "", headers: {}, body });

      // {"list":["...",{"...":1}]}: two texts of 2 000 bytes, and 20 other bytes.
      const text = Str.repeat("\u00e9", 1_000);
      const json = { list: [text, { [text]: 1 }] };
      expect(yield* counts(cache.jsons, "value", json)).toBe(4_020);
      expect(yield* counts(cache.jsonResponses, "value", response(json))).toBe(4_020);
      // {"x":"..."}: 40 control characters with an escape of 6 bytes each, and 8 other bytes.
      expect(yield* counts(cache.jsons, "escapes", { x: Str.repeat("\u0000", 40) })).toBe(248);
      // The key "body" of a site value is not the body of a response.
      expect(yield* counts(cache.jsons, "body", { body: "", rest: json })).toBe(4_039);
      expect(yield* counts(cache.jsons, "small", [])).toBe(64);
      // A text counts the same bytes in each map.
      expect(yield* counts(cache.jsons, "text", text)).toBe(2_000);
      expect(yield* counts(cache.jsonResponses, "text", response(text))).toBe(2_000);
    }),
  );

  it.effect("does not keep a JSON answer whose JSON text cannot be made", () =>
    Effect.gen(function* () {
      // On some versions of Node a very deep nesting fails too. A cycle fails on each version.
      const endless: Array<Schema.Json> = [];
      endless.push(endless);
      const cache = newRunCache();
      const answer = counted<Schema.Json>(endless);
      yield* cached(cache, cache.jsons, "endless", answer.request);
      yield* cached(cache, cache.jsons, "endless", answer.request);
      expect(answer.runs.count).toBe(2);
      expect(cache.budget).toEqual({ entries: 0, bytes: 0 });
    }),
  );

  it.effect(
    "fetches a crawl page again for its own step, and gives back the share of the old answer",
    () =>
      Effect.gen(function* () {
        const url = `${origin}/products`;
        const routes: Routes = { [url]: { body: "products" }, [`${origin}/down`]: "down" };
        const cache = newRunCache();
        const site = yield* auditFetcher({ routes, cache });
        yield* site.audit.fetcher.fetchPage(url);
        yield* Effect.result(site.audit.fetcher.fetchPage(`${origin}/down`));
        expect(cache.budget).toEqual({ entries: 2, bytes: 8 });

        const step = yield* auditFetcher({ routes, cache });
        step.audit.markCrawlPage(url);
        step.audit.markCrawlPage(`${origin}/down`);
        yield* step.audit.fetcher.fetchPage(url);
        yield* step.audit.fetcher.fetchPage(url);
        yield* Effect.result(step.audit.fetcher.fetchPage(`${origin}/down`));
        expect(step.requests).toEqual([url, `${origin}/down`]);
        expect(cache.budget).toEqual({ entries: 2, bytes: 8 });
      }),
  );
});

describe("robotsRefusal", () => {
  it("refuses each page when robots.txt is unavailable, and the bare origin when robots.txt disallows /", () => {
    expect(robotsRefusal({ state: "unavailable", rules: [] }, `${origin}/`)?.reason).toBe(
      "robots_unavailable",
    );
    expect(robotsRefusal({ state: "missing", rules: [] }, `${origin}/`)).toBeUndefined();
    const closed: AuditRobots = { state: "available", rules: [["disallow", "/"]] };
    expect(robotsRefusal(closed, origin)?.reason).toBe("robots_excluded");
    const longest: AuditRobots = {
      state: "available",
      rules: [
        ["allow", "/page"],
        ["disallow", "/*.htm"],
      ],
    };
    expect(robotsRefusal(longest, `${origin}/page.htm`)?.reason).toBe("robots_excluded");
  });
});

describe("the page requests of a step", () => {
  const robots: AuditRobots = { state: "available", rules: [["disallow", "/private"]] };

  it.effect("checks robots before the request and on the final URL of the response", () =>
    Effect.gen(function* () {
      const { audit, requests } = yield* auditFetcher({
        robots,
        routes: {
          [`${origin}/private`]: { body: "secret" },
          [`${origin}/moved`]: { finalUrl: `${origin}/private`, body: "secret" },
        },
      });
      expect(yield* outcome(audit.fetcher.fetchPage(`${origin}/private`))).toBe("robots_excluded");
      expect(requests).toEqual([]);
      expect(yield* outcome(audit.fetcher.fetchPage(`${origin}/moved`))).toBe("robots_excluded");
    }),
  );

  it.effect("keeps a same-site page request on the audited origin", () =>
    Effect.gen(function* () {
      const { audit, requests } = yield* auditFetcher({
        routes: { [`${origin}/about`]: { body: "about" } },
      });
      const page = yield* audit.fetcher.fetchPageSameSite(`${origin}/about`, origin);
      expect(page.body).toBe("about");
      expect(
        yield* outcome(audit.fetcher.fetchPageSameSite("https://blog.example.com/", origin)),
      ).toBe("cross_origin_or_missing_audit_scope");
      expect(requests).toEqual([`${origin}/about`]);
    }),
  );
});

describe("the response checks", () => {
  it.effect(
    "accepts a response without a final URL and refuses one that ends on another origin",
    () =>
      Effect.gen(function* () {
        const { audit } = yield* auditFetcher({
          routes: {
            [`${origin}/llms.txt`]: { finalUrl: "", body: "# Example" },
            [`${origin}/elsewhere.txt`]: { finalUrl: "https://other.example/x.txt", body: "x" },
          },
        });
        expect((yield* audit.fetcher.fetchText(`${origin}/llms.txt`)).body).toBe("# Example");
        expect(yield* outcome(audit.fetcher.fetchText(`${origin}/elsewhere.txt`))).toBe(
          "cross_origin_redirect",
        );
      }),
  );

  it.effect(
    "refuses a body over 2 000 000 bytes, counted in UTF-8 bytes and not in characters",
    () =>
      Effect.gen(function* () {
        const { audit } = yield* auditFetcher({
          routes: {
            [`${origin}/limit.txt`]: { body: Str.repeat("a", 2_000_000) },
            [`${origin}/accent.txt`]: { body: `${Str.repeat("a", 1_999_999)}é` },
            [`${origin}/accents.txt`]: { body: Str.repeat("é", 1_000_001) },
          },
        });
        expect(yield* outcome(audit.fetcher.fetchText(`${origin}/limit.txt`))).toBe("ok");
        expect(yield* outcome(audit.fetcher.fetchText(`${origin}/accent.txt`))).toBe(
          "invalid_or_oversized_body",
        );
        expect(yield* outcome(audit.fetcher.fetchText(`${origin}/accents.txt`))).toBe(
          "invalid_or_oversized_body",
        );
      }),
  );

  it.effect(
    "keeps the JSON responses of two URLs apart and does not measure a decoded JSON body as text",
    () =>
      Effect.gen(function* () {
        const card = "application/mcp-server-card+json";
        const many = Arr.makeBy(150_000, () => ({}));
        const { audit } = yield* auditFetcher({
          upstream: {
            fetchJsonResponse: (url, accept) =>
              Effect.succeed({
                status: 200,
                final_url: url,
                headers: {},
                body: Str.endsWith(url, "/many.json") ? many : `${accept ?? ""} ${url}`,
              }),
          },
        });
        const first = yield* audit.fetcher.fetchJsonResponse(`${origin}/one.json`, card);
        const second = yield* audit.fetcher.fetchJsonResponse(`${origin}/two.json`, card);
        expect([first.body, second.body]).toEqual([
          `${card} ${origin}/one.json`,
          `${card} ${origin}/two.json`,
        ]);
        const plain = yield* audit.fetcher.fetchJsonResponse(`${origin}/one.json`);
        expect(plain.body).toBe(` ${origin}/one.json`);
        expect(yield* outcome(audit.fetcher.fetchJsonResponse(`${origin}/many.json`))).toBe("ok");
      }),
  );
});

describe("fetchJson", () => {
  const resolver = (query: string, base = "https://dns.google/resolve"): string =>
    `${base}?${query}`;
  const agentQuery = "name=_mcp._agents.example.com&type=SVCB";

  const jsonFetcher = (statuses: Readonly<Record<string, number>> = {}) => {
    const asked: Array<string> = [];
    return Effect.map(
      auditFetcher({
        origin: "https://www.example.com",
        upstream: {
          fetchJsonResponse: (url) =>
            Effect.sync(() => {
              asked.push(url);
              return { status: statuses[url] ?? 200, final_url: url, headers: {}, body: { url } };
            }),
        },
      }),
      ({ audit }) => ({ fetcher: audit.fetcher, asked }),
    );
  };

  it.effect("reads the audited origin and the DNS-AID resolver query of the domain only", () =>
    Effect.gen(function* () {
      const { fetcher, asked } = yield* jsonFetcher();
      expect(yield* fetcher.fetchJson("https://www.example.com/data.json")).toEqual({
        url: "https://www.example.com/data.json",
      });
      expect(yield* outcome(fetcher.fetchJson(resolver(agentQuery)))).toBe("ok");
      const refused = [
        "https://other.example/data.json",
        resolver(agentQuery, "http://dns.google:443/resolve"),
        resolver(agentQuery, "https://dns.example/resolve"),
        resolver(agentQuery, "https://dns.google/query"),
        resolver(agentQuery, "https://:@dns.google/resolve"),
        resolver(agentQuery, "https://dns.google:8443/resolve"),
      ];
      for (const url of refused) {
        expect([url, yield* outcome(fetcher.fetchJson(url))]).toEqual([
          url,
          "cross_origin_or_missing_audit_scope",
        ]);
      }
      expect(asked).toEqual(["https://www.example.com/data.json", resolver(agentQuery)]);
    }),
  );

  it.effect("accepts each status from 200 to 299 and fails on any other status", () =>
    Effect.gen(function* () {
      const statuses: Record<string, number> = {};
      for (const status of [199, 200, 201, 299, 300]) {
        statuses[`https://www.example.com/s${status}`] = status;
      }
      const { fetcher } = yield* jsonFetcher(statuses);
      const results: Array<string> = [];
      for (const status of [199, 200, 201, 299, 300]) {
        results.push(yield* outcome(fetcher.fetchJson(`https://www.example.com/s${status}`)));
      }
      expect(results).toEqual([
        "@isagentready/scanner/UnexpectedStatus",
        "ok",
        "ok",
        "ok",
        "@isagentready/scanner/UnexpectedStatus",
      ]);
    }),
  );
});

describe("the direct requests of the audit fetcher", () => {
  /** A transport that records each request and answers with `headers` and a body. */
  const recording = (headers: Readonly<Record<string, string>>) => {
    const sent: Array<TransportRequest> = [];
    const transport: OutboundTransportShape = {
      exchange: (request) =>
        Effect.sync(() => {
          sent.push(request);
          return { status: 203, headers, body: utf8("# Docs"), final_url: request.url };
        }),
      tcpReachable: () => Effect.succeed(false),
    };
    return { sent, transport };
  };

  it.effect(
    "sends a markdown GET and a HEAD request with the audit user agent and no HTTPS downgrade",
    () =>
      Effect.gen(function* () {
        const { sent, transport } = recording({ "content-type": "text/markdown", vary: "Accept" });
        const { audit } = yield* auditFetcher({ transport });
        expect(yield* audit.fetcher.fetchMarkdown(`${origin}/docs`)).toEqual({
          body: "# Docs",
          status: 203,
          content_type: "text/markdown",
          vary: "Accept",
        });
        expect(yield* audit.fetcher.fetchHeaders(`${origin}/docs`)).toEqual({
          status: 203,
          headers: { "content-type": "text/markdown", vary: "Accept" },
        });
        expect(
          Arr.map(sent, ({ method, headers, sameOrigin, allowHttpsDowngrade, maxRetries }) => ({
            method,
            headers,
            sameOrigin,
            allowHttpsDowngrade,
            maxRetries,
          })),
        ).toEqual([
          {
            method: "GET",
            headers: [
              ["user-agent", auditUserAgent],
              ["accept", "text/markdown, text/plain;q=0.8, */*;q=0.1"],
            ],
            sameOrigin: `${origin}/docs`,
            allowHttpsDowngrade: false,
            maxRetries: 0,
          },
          {
            method: "HEAD",
            headers: [["user-agent", auditUserAgent]],
            sameOrigin: `${origin}/docs`,
            allowHttpsDowngrade: false,
            maxRetries: 0,
          },
        ]);
        expect(yield* outcome(audit.fetcher.fetchHeaders("https://other.example/docs"))).toBe(
          "cross_origin_or_missing_audit_scope",
        );
        expect(sent).toHaveLength(2);
      }),
  );

  it.effect("gives an empty content type and vary when the markdown response has none", () =>
    Effect.gen(function* () {
      const { transport } = recording({});
      const { audit } = yield* auditFetcher({ transport });
      const markdown = yield* audit.fetcher.fetchMarkdown(`${origin}/docs`);
      expect([markdown.content_type, markdown.vary]).toEqual(["", ""]);
    }),
  );

  it.effect("sends a CORS probe, a JSON POST and a TCP check only to the audited origin", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const { audit } = yield* auditFetcher({
        upstream: {
          fetchCorsProbe: (url, options) =>
            Effect.sync(() => {
              const headers = Arr.map(options.headers, ([name, value]) => `${name}=${value}`);
              calls.push(
                `cors ${url} ${options.origin} ${options.method} ${Arr.join(headers, ";")}`,
              );
              return { response: null, preflight: { final_url: url, status: 204, headers: {} } };
            }),
          postJson: (url) =>
            Effect.sync(() => {
              calls.push(`post ${url}`);
              return { status: 200, final_url: url, headers: {}, body: null };
            }),
          tcpReachable: (url) =>
            Effect.sync(() => {
              calls.push(`tcp ${url}`);
              return true;
            }),
        },
      });
      const probe = (url: string, from: string, method: string, value: string) =>
        audit.fetcher.fetchCorsProbe(url, {
          origin: from,
          method,
          headers: [["x-probe", value]],
        });
      const api = `${origin}/api`;
      for (const [from, method, value] of [
        ["https://a.example", "GET", "1"],
        ["https://a.example", "GET", "1"],
        ["https://b.example", "GET", "1"],
        ["https://a.example", "POST", "1"],
        ["https://a.example", "GET", "2"],
      ] as const) {
        yield* probe(api, from, method, value);
      }
      expect(
        yield* outcome(probe("https://other.example/api", "https://a.example", "GET", "1")),
      ).toBe("cross_origin_or_missing_audit_scope");
      expect(yield* outcome(audit.fetcher.postJson(api, { query: "x" }))).toBe("ok");
      expect(yield* outcome(audit.fetcher.postJson("https://other.example/api", {}))).toBe(
        "cross_origin_or_missing_audit_scope",
      );
      expect(yield* audit.fetcher.tcpReachable(api)).toBe(true);
      expect(yield* audit.fetcher.tcpReachable("https://other.example/api")).toBe(false);
      expect(calls).toEqual([
        `cors ${api} https://a.example GET x-probe=1`,
        `cors ${api} https://b.example GET x-probe=1`,
        `cors ${api} https://a.example POST x-probe=1`,
        `cors ${api} https://a.example GET x-probe=2`,
        `post ${api}`,
        `tcp ${api}`,
      ]);
    }),
  );

  it.effect("supports every fetcher operation, so no checker skips a check", () =>
    Effect.gen(function* () {
      const { audit } = yield* auditFetcher({});
      expect(
        Arr.filter(fetcherOperations, (operation) => !audit.fetcher.supports(operation)),
      ).toEqual([]);
    }),
  );
});
