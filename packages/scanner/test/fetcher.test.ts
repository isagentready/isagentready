/**
 * Port of the fetcher cases of `test/isagentready/scanning/fetcher_test.exs`.
 * A fake transport stands in for `OutboundTransport` and for the plug and
 * `request_fun` seams of the Elixir tests.
 */
import { describe, expect, it } from "@effect/vitest";
import { makeCachedFetcher, makeFetchCache } from "../src/cached-fetcher.ts";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import {
  BodyTooLarge,
  type FetchError,
  InvalidCorsProbeOptions,
  InvalidJson,
  RequestRefused,
  TransportError,
  UnexpectedStatus,
  UnsafeProtocolHeaders,
} from "../src/fetch-errors.ts";
import {
  defaultFetcherConfig,
  FetcherConfigOverride,
  makeFetcher,
  normalizeHeaders,
  type OutboundTransportShape,
  type TransportRequest,
  type TransportResponse,
} from "../src/fetcher.ts";
import { repeat } from "./support/text.ts";

const replacementCharacter = String.fromCharCode(0xfffd);

const encoder = new TextEncoder();

const response = (
  status: number,
  body: string | Uint8Array,
  headers: Readonly<Record<string, string>> = {},
  finalUrl = "https://example.com/",
): TransportResponse => ({
  status,
  headers,
  body: typeof body === "string" ? encoder.encode(body) : body,
  final_url: finalUrl,
});

interface FakeTransport {
  readonly transport: OutboundTransportShape;
  readonly requests: ReadonlyArray<TransportRequest>;
}

const fakeTransport = (
  handler: (request: TransportRequest) => Effect.Effect<TransportResponse, FetchError>,
): FakeTransport => {
  const requests: Array<TransportRequest> = [];
  return {
    transport: {
      exchange: (request) =>
        Effect.suspend(() => {
          requests.push(request);
          return handler(request);
        }),
      tcpReachable: () => Effect.succeed(true),
    },
    requests,
  };
};

const respond = (result: TransportResponse): FakeTransport =>
  fakeTransport(() => Effect.succeed(result));

const headerOf = (request: TransportRequest | undefined, name: string): string | undefined =>
  Arr.findFirst(request?.headers ?? [], ([key]) => key === name).pipe((option) =>
    option._tag === "Some" ? option.value[1] : undefined,
  );

describe("normalize_headers/1", () => {
  it("lowercases names and joins repeated values", () => {
    expect(normalizeHeaders({ "Content-Type": ["text/html"], "X-Custom": ["value"] })).toEqual({
      "content-type": "text/html",
      "x-custom": "value",
    });
    expect(normalizeHeaders({ "Set-Cookie": ["a=1", "b=2"] })).toEqual({
      "set-cookie": "a=1, b=2",
    });
    expect(normalizeHeaders({ "content-type": "text/plain" })).toEqual({
      "content-type": "text/plain",
    });
    expect(
      normalizeHeaders([
        ["Content-Type", "text/html"],
        ["X-Frame-Options", "DENY"],
      ]),
    ).toEqual({
      "content-type": "text/html",
      "x-frame-options": "DENY",
    });
    expect(normalizeHeaders({})).toEqual({});
  });
});

describe("normalize_headers/1 with names of prototype members", () => {
  it("keeps a header named __proto__ or constructor", () => {
    for (const headers of [
      // A computed key makes an own property. A literal `__proto__:` key would set the prototype.
      normalizeHeaders({ ["__proto__"]: "a", Constructor: "b" }),
      normalizeHeaders([
        ["__proto__", "a"],
        ["Constructor", "b"],
      ]),
    ]) {
      expect(Reflect.ownKeys(headers)).toEqual(["__proto__", "constructor"]);
      expect(headers["__proto__"]).toBe("a");
    }
  });

  it("gives no value for a missing header that names a prototype member", () => {
    expect(normalizeHeaders({ "Content-Type": "text/html" })["constructor"]).toBeUndefined();
    expect(normalizeHeaders([["Content-Type", "text/html"]])["toString"]).toBeUndefined();
  });
});

describe("fetch_page/1", () => {
  it.effect("returns body, headers, status and final URL", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(200, "<html><body>Hello</body></html>", {
          "content-type": "text/html; charset=utf-8",
          "x-custom": "test-value",
        }),
      );
      const result = yield* makeFetcher(fake.transport).fetchPage("https://example.com");
      expect(result).toEqual({
        status: 200,
        body: "<html><body>Hello</body></html>",
        headers: { "content-type": "text/html; charset=utf-8", "x-custom": "test-value" },
        final_url: "https://example.com/",
      });
    }),
  );

  it.effect("returns valid UTF-8 when an HTML response contains invalid bytes", () =>
    Effect.gen(function* () {
      const body = Uint8Array.from([
        ...encoder.encode("before"),
        0xd2,
        0xb3,
        0xc3,
        0xe6,
        ...encoder.encode("after"),
      ]);
      const result = yield* makeFetcher(respond(response(200, body)).transport).fetchPage(
        "https://example.com",
      );
      expect(result.body).toBe(`beforeҳ${replacementCharacter}${replacementCharacter}after`);
    }),
  );

  it.effect("returns the status and body of a non-2xx response and an empty body", () =>
    Effect.gen(function* () {
      expect(
        (yield* makeFetcher(respond(response(404, "Not Found")).transport).fetchPage(
          "https://example.com/missing",
        )).status,
      ).toBe(404);
      const empty = yield* makeFetcher(respond(response(204, "")).transport).fetchPage(
        "https://example.com/empty",
      );
      expect(empty.body).toBe("");
      expect(empty.status).toBe(204);
    }),
  );

  it.effect("passes transport failures through", () =>
    Effect.gen(function* () {
      const dns = fakeTransport(() => Effect.fail(new TransportError({ reason: "nxdomain" })));
      expect(
        yield* Effect.flip(makeFetcher(dns.transport).fetchPage("https://missing.test")),
      ).toEqual(new TransportError({ reason: "nxdomain" }));
      const large = fakeTransport(() => Effect.fail(new BodyTooLarge({ limit: 2_000_000 })));
      expect(
        yield* Effect.flip(makeFetcher(large.transport).fetchPage("https://example.com")),
      ).toEqual(new BodyTooLarge({ limit: 2_000_000 }));
    }),
  );

  it.effect(
    "keeps a transport reason from the closed list and maps others to transport_error",
    () =>
      Effect.gen(function* () {
        const failWith = (reason: string): FakeTransport =>
          fakeTransport(() => Effect.fail(new TransportError({ reason })));
        const reasonOf = (reason: string) =>
          Effect.flip(makeFetcher(failWith(reason).transport).fetchPage("https://example.com"));
        expect(yield* reasonOf("econnreset")).toEqual(new TransportError({ reason: "econnreset" }));
        // An errno outside the list (for example from a newer runtime) is not a new reason code.
        expect(yield* reasonOf("eproto")).toEqual(
          new TransportError({ reason: "transport_error" }),
        );
        expect(yield* reasonOf("drop table users")).toEqual(
          new TransportError({ reason: "transport_error" }),
        );
      }),
  );

  it.effect("sends the default user agent and limits first", () =>
    Effect.gen(function* () {
      const fake = respond(response(200, "ok"));
      yield* makeFetcher(fake.transport).fetchPage("https://example.com");
      const [request] = fake.requests;
      expect(request?.headers[0]).toEqual([
        "user-agent",
        "Mozilla/5.0 (compatible; IsAgentReady/1.0; +https://isagentready.com)",
      ]);
      expect(request?.maxBodySize).toBe(2_000_000);
      expect(request?.maxRedirects).toBe(5);
      expect(request?.maxRetries).toBe(1);
      expect(request?.totalTimeoutMillis).toBe(20_000);
    }),
  );

  it.effect("applies the per-fiber configuration override", () =>
    Effect.gen(function* () {
      const fake = respond(response(200, "ok"));
      yield* makeFetcher(fake.transport)
        .fetchPage("https://example.com")
        .pipe(
          Effect.provideService(FetcherConfigOverride, {
            maxRetries: 0,
            receiveTimeoutMillis: 5_000,
          }),
        );
      expect(fake.requests[0]?.maxRetries).toBe(0);
      expect(fake.requests[0]?.receiveTimeoutMillis).toBe(5_000);
      expect(fake.requests[0]?.connectTimeoutMillis).toBe(
        defaultFetcherConfig.connectTimeoutMillis,
      );
    }),
  );
});

describe("fetch_json/1", () => {
  it.effect("returns decoded JSON on success", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(200, `{"name":"test","score":42}`, { "content-type": "application/json" }),
      );
      expect(yield* makeFetcher(fake.transport).fetchJson("https://example.com/data.json")).toEqual(
        { name: "test", score: 42 },
      );
      expect(headerOf(fake.requests[0], "accept")).toBe("application/json");
    }),
  );

  it.effect("fails with InvalidJson for an invalid body", () =>
    Effect.gen(function* () {
      const fake = respond(response(200, "not valid json {{{"));
      expect(
        yield* Effect.flip(makeFetcher(fake.transport).fetchJson("https://example.com/bad.json")),
      ).toEqual(new InvalidJson({}));
    }),
  );

  it.effect("fails with UnexpectedStatus for a non-2xx status", () =>
    Effect.gen(function* () {
      expect(
        yield* Effect.flip(
          makeFetcher(respond(response(500, `{"error":"internal"}`)).transport).fetchJson(
            "https://example.com/error",
          ),
        ),
      ).toEqual(new UnexpectedStatus({ status: 500 }));
      expect(
        yield* Effect.flip(
          makeFetcher(respond(response(404, "Not Found")).transport).fetchJson(
            "https://example.com/missing.json",
          ),
        ),
      ).toEqual(new UnexpectedStatus({ status: 404 }));
    }),
  );
});

describe("JSON protocol requests", () => {
  it.effect("same-origin page fetch passes the origin rule to the transport", () =>
    Effect.gen(function* () {
      const fake = fakeTransport(() =>
        Effect.fail(new RequestRefused({ reason: "cross_origin_redirect" })),
      );
      expect(
        yield* Effect.flip(
          makeFetcher(fake.transport).fetchPageSameOrigin("https://example.com/start"),
        ),
      ).toEqual(new RequestRefused({ reason: "cross_origin_redirect" }));
      expect(fake.requests[0]?.sameOrigin).toBe("https://example.com/start");
    }),
  );

  it.effect("same-site page fetch follows a redirect to a docs host of the same site", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(
          200,
          "<h1>Docs</h1>",
          { "content-type": "text/html" },
          "https://docs.example.com/",
        ),
      );
      const result = yield* makeFetcher(fake.transport).fetchPageSameSite(
        "https://example.com/docs",
        "https://example.com/",
      );
      expect(result.final_url).toBe("https://docs.example.com/");
      const validator = fake.requests[0]?.redirectValidator;
      expect(validator?.("https://docs.example.com/")).toBeUndefined();
      expect(validator?.("https://docs.other.example/")).toEqual(
        new RequestRefused({ reason: "cross_site_redirect" }),
      );
    }),
  );

  it.effect("same-site page fetch refuses a URL on another site before the request", () =>
    Effect.gen(function* () {
      const fake = respond(response(200, "unexpected"));
      expect(
        yield* Effect.flip(
          makeFetcher(fake.transport).fetchPageSameSite(
            "https://docs.other.example/",
            "https://example.com/",
          ),
        ),
      ).toEqual(new RequestRefused({ reason: "cross_site_request" }));
      expect(fake.requests).toEqual([]);
    }),
  );

  it.effect("keeps the card representation separate at the same catalog URL", () =>
    Effect.gen(function* () {
      const url = "https://example.com/catalog";
      const media = "application/mcp-server-card+json";
      const fake = fakeTransport((request) =>
        Effect.succeed(
          response(
            200,
            headerOf(request, "accept") === media ? '{"card":true}' : '{"entries":[]}',
            {},
            url,
          ),
        ),
      );
      const fetcher = makeCachedFetcher(makeFetcher(fake.transport), yield* makeFetchCache);
      expect((yield* fetcher.fetchJsonResponse(url)).body).toEqual({ entries: [] });
      expect((yield* fetcher.fetchJsonResponse(url, media)).body).toEqual({ card: true });
      expect((yield* fetcher.fetchJsonResponse(url, media)).body).toEqual({ card: true });
      expect(Arr.map(fake.requests, (request) => request.sameOrigin)).toEqual([url, url]);
    }),
  );

  it.effect("fetch_json_response preserves bounded response metadata", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(
          200,
          `{"ok":true}`,
          { "x-protocol-version": "2025-06-18", "content-type": "application/json" },
          "https://example.com/protocol",
        ),
      );
      const result = yield* makeFetcher(fake.transport).fetchJsonResponse(
        "https://example.com/protocol",
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ ok: true });
      expect(result.headers["x-protocol-version"]).toBe("2025-06-18");
      expect(result.final_url).toBe("https://example.com/protocol");
      expect(fake.requests[0]?.sameOrigin).toBe("https://example.com/protocol");
    }),
  );

  const corsOptions = {
    origin: "https://isagentready.com",
    method: "GET",
    headers: [["content-type", "application/json"]] as const,
  };

  it.effect("CORS probe sends credential-free GET and matching OPTIONS requests", () =>
    Effect.gen(function* () {
      const fake = fakeTransport((request) =>
        Effect.succeed(
          response(request.method === "OPTIONS" ? 204 : 200, "ignored", {
            "access-control-allow-origin": "https://isagentready.com",
            "access-control-allow-methods": "GET",
            "access-control-allow-headers": "content-type",
            vary: "Origin",
          }),
        ),
      );
      const probe = yield* makeFetcher(fake.transport).fetchCorsProbe(
        "https://example.com/api/items",
        corsOptions,
      );
      expect(probe.response?.status).toBe(200);
      expect(probe.preflight.status).toBe(204);
      const [preflight, get] = fake.requests;
      expect(preflight?.method).toBe("OPTIONS");
      expect(headerOf(preflight, "access-control-request-method")).toBe("GET");
      expect(headerOf(preflight, "access-control-request-headers")).toBe("content-type");
      expect(get?.method).toBe("GET");
      expect(headerOf(get, "origin")).toBe("https://isagentready.com");
      expect(headerOf(get, "content-type")).toBe("application/json");
      for (const request of fake.requests) {
        expect(headerOf(request, "authorization")).toBeUndefined();
        expect(headerOf(request, "cookie")).toBeUndefined();
        expect(request.maxRedirects).toBe(0);
        expect(request.maxRetries).toBe(0);
        expect(request.sameOrigin).toBe("https://example.com/api/items");
      }
    }),
  );

  it.effect("CORS probe rejects a method it cannot send consistently", () =>
    Effect.gen(function* () {
      const fake = respond(response(200, ""));
      expect(
        yield* Effect.flip(
          makeFetcher(fake.transport).fetchCorsProbe("https://example.com/api/items", {
            ...corsOptions,
            method: "HEAD",
          }),
        ),
      ).toEqual(new InvalidCorsProbeOptions({}));
      expect(fake.requests).toEqual([]);
    }),
  );

  it.effect("CORS probe does not send the actual request after a rejected preflight", () =>
    Effect.gen(function* () {
      const denied = respond(response(403, "denied"));
      const result = yield* makeFetcher(denied.transport).fetchCorsProbe(
        "https://example.com/api/items",
        corsOptions,
      );
      expect(result.response).toBeNull();
      expect(result.preflight.status).toBe(403);
      expect(denied.requests).toHaveLength(1);

      const semantic = respond(
        response(204, "", {
          "access-control-allow-origin": "https://isagentready.com",
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": "x-other",
        }),
      );
      expect(
        (yield* makeFetcher(semantic.transport).fetchCorsProbe(
          "https://example.com/api/items",
          corsOptions,
        )).response,
      ).toBeNull();
      expect(semantic.requests).toHaveLength(1);
    }),
  );

  it.effect("CORS probe fails when the transport refuses a redirect, and sends no GET", () =>
    Effect.gen(function* () {
      const fake = fakeTransport(() =>
        Effect.fail(new RequestRefused({ reason: "too_many_redirects" })),
      );
      expect(
        yield* Effect.flip(
          makeFetcher(fake.transport).fetchCorsProbe("https://example.com/api/items", corsOptions),
        ),
      ).toEqual(new RequestRefused({ reason: "too_many_redirects" }));
      expect(Arr.map(fake.requests, (request) => request.method)).toEqual(["OPTIONS"]);
    }),
  );

  it.effect("post_json sends JSON without credentials and keeps an error response", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(400, `{"error":{"code":-32600}}`, { "content-type": "application/json" }),
      );
      const result = yield* makeFetcher(fake.transport).postJson("https://example.com/mcp", {
        jsonrpc: "2.0",
        method: "initialize",
      });
      expect(result.status).toBe(400);
      expect(result.body).toEqual({ error: { code: -32600 } });
      const [request] = fake.requests;
      expect(request?.method).toBe("POST");
      expect(request?.body).toBe(`{"jsonrpc":"2.0","method":"initialize"}`);
      expect(headerOf(request, "content-type")).toBe("application/json");
      expect(headerOf(request, "accept")).toBe("application/json, text/event-stream");
      expect(headerOf(request, "authorization")).toBeUndefined();
      expect(request?.maxRetries).toBe(0);
    }),
  );

  it.effect("post_json keeps SSE text before JSON decoding", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(200, "event: message\ndata: {}\n\n", {
          "content-type": "text/event-stream; charset=utf-8",
        }),
      );
      const result = yield* makeFetcher(fake.transport).postJson("https://example.com/mcp", {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
      });
      expect(result.body).toBe("event: message\ndata: {}\n\n");
    }),
  );

  it.effect("post_json notification carries only allowlisted bounded MCP headers", () =>
    Effect.gen(function* () {
      const fake = respond(response(202, ""));
      const fetcher = makeFetcher(fake.transport);
      const result = yield* fetcher.postJson(
        "https://example.com/mcp",
        { jsonrpc: "2.0", method: "notifications/initialized" },
        {
          headers: [
            ["mcp-session-id", "session-123"],
            ["Mcp-Protocol-Version", "2025-06-18"],
          ],
          expectResponse: false,
        },
      );
      expect(result.status).toBe(202);
      expect(result.body).toBeNull();
      expect(headerOf(fake.requests[0], "mcp-session-id")).toBe("session-123");
      expect(headerOf(fake.requests[0], "mcp-protocol-version")).toBe("2025-06-18");
      expect(
        yield* Effect.flip(
          fetcher.postJson(
            "https://example.com/mcp",
            {},
            { headers: [["authorization", "Bearer secret"]], expectResponse: false },
          ),
        ),
      ).toEqual(new UnsafeProtocolHeaders({}));
    }),
  );

  it.effect("post_json sends a bounded Mcp-Name header and rejects one with a line break", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(200, `{"jsonrpc":"2.0","id":5,"result":{"contents":[]}}`, {
          "content-type": "application/json",
        }),
      );
      const fetcher = makeFetcher(fake.transport);
      yield* fetcher.postJson(
        "https://example.com/mcp",
        { id: 5 },
        { headers: [["mcp-name", "ui://app/main"]] },
      );
      expect(headerOf(fake.requests[0], "mcp-name")).toBe("ui://app/main");
      expect(
        yield* Effect.flip(
          fetcher.postJson(
            "https://example.com/mcp",
            {},
            { headers: [["mcp-name", "ui://a\r\nX-Evil: 1"]] },
          ),
        ),
      ).toEqual(new UnsafeProtocolHeaders({}));
      expect(
        yield* Effect.flip(
          fetcher.postJson(
            "https://example.com/mcp",
            {},
            { headers: [["mcp-name", repeat("x", 257)]] },
          ),
        ),
      ).toEqual(new UnsafeProtocolHeaders({}));
    }),
  );

  it.effect("a JSON response with a non-JSON body is invalid, also for an error status", () =>
    Effect.gen(function* () {
      const fake = respond(response(500, "<html>error</html>"));
      expect(
        yield* Effect.flip(makeFetcher(fake.transport).fetchJsonResponse("https://example.com/x")),
      ).toEqual(new InvalidJson({}));
    }),
  );
});

describe("check_endpoint/1 and fetch_headers/1", () => {
  it.effect("returns status and headers of a HEAD request", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(200, "", { "content-type": "text/plain", "content-length": "3000000" }),
      );
      const result = yield* makeFetcher(fake.transport).fetchHeaders(
        "https://example.com/robots.txt",
      );
      expect(result).toEqual({
        status: 200,
        headers: { "content-type": "text/plain", "content-length": "3000000" },
      });
      expect(fake.requests[0]?.method).toBe("HEAD");
    }),
  );
});

describe("fetch_text/1 and fetch_markdown/1", () => {
  it.effect("returns body, status and content type", () =>
    Effect.gen(function* () {
      const robots = "User-agent: *\nDisallow: /admin\nAllow: /";
      const result = yield* makeFetcher(
        respond(response(200, robots, { "content-type": "text/plain; charset=utf-8" })).transport,
      ).fetchText("https://example.com/robots.txt");
      expect(result.status).toBe(200);
      expect(result.body).toBe(robots);
      expect(result.content_type).toBe("text/plain; charset=utf-8");
    }),
  );

  it.effect("returns an empty content type when the header is missing, and the body of a 404", () =>
    Effect.gen(function* () {
      expect(
        (yield* makeFetcher(respond(response(200, "some content")).transport).fetchText(
          "https://example.com/file",
        )).content_type,
      ).toBe("");
      const missing = yield* makeFetcher(
        respond(response(404, "<html>Not Found</html>", { "content-type": "text/html" })).transport,
      ).fetchText("https://example.com/llms.txt");
      expect(missing.status).toBe(404);
      expect(missing.body).toBe("<html>Not Found</html>");
    }),
  );

  it.effect("fetch_markdown negotiates Markdown and returns vary without headers", () =>
    Effect.gen(function* () {
      const fake = respond(
        response(200, "# Title", { "content-type": "text/markdown", vary: "Accept" }),
      );
      expect(yield* makeFetcher(fake.transport).fetchMarkdown("https://example.com/")).toEqual({
        body: "# Title",
        status: 200,
        content_type: "text/markdown",
        vary: "Accept",
      });
      expect(headerOf(fake.requests[0], "accept")).toBe(
        "text/markdown, text/plain;q=0.8, */*;q=0.1",
      );
    }),
  );
});
