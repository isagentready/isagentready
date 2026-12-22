/**
 * The texts of 2.9, 3.15 and 4.20 under `evidenceTexts: "plain"`: each text
 * names the cause of a result without an internal term. The status, the score
 * and the reason code are the same as under the `elixir` texts.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import type { CheckerRules } from "../../src/checker-rules.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";
import { checkAgentProtocols } from "../../src/checkers/agent-protocols.ts";
import { checkSemantics } from "../../src/checkers/semantics.ts";
import { trustPagesCheckpoint } from "../../src/checkers/structured-data/trust-pages.ts";
import {
  BodyTooLarge,
  type FetchError,
  InvalidJson,
  InvalidResponse,
  RequestRefused,
  TransportError,
} from "../../src/fetch-errors.ts";
import type { JsonResponse, PageResult } from "../../src/fetcher.ts";
import type { JsonValue } from "../../src/json.ts";
import { interpolate } from "../../src/messages.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { causeMessage } from "../../src/reason-messages.ts";
import { jsonText } from "../support/json.ts";
import { makeStubFetcher, page as pageResult } from "../support/stub-fetcher.ts";

const origin = "https://example.com";
const plain = checkerRules202701;
const elixir: CheckerRules = { ...checkerRules202701, evidenceTexts: "elixir" };

const shown = (item: Checkpoint | undefined): string =>
  interpolate(item?.details ?? "", item?.details_bindings ?? {});
/** The details as the report shows them: with the message of the cause in `skip_reason`. */
const reportText = (item: Checkpoint | undefined): string => {
  const cause = item?.details_bindings?.["skip_reason"];
  return interpolate(item?.details ?? "", {
    ...item?.details_bindings,
    skip_reason: typeof cause === "string" ? (causeMessage(cause) ?? "no message") : null,
  });
};
const verdict = (item: Checkpoint | undefined) => [
  item?.status,
  item?.score,
  item?.max_score,
  item?.reason_code,
  item?.observed,
];
const internalTerm = /%\{|%Req|\{:|(?:^|\s):[a-z]/;

describe("4.20 for an advertised MCP server", () => {
  const endpoint = `${origin}/mcp`;
  const card = {
    serverInfo: { name: "Example", version: "1" },
    description: "An example service.",
    transport: { type: "streamable-http", endpoint },
    capabilities: { tools: {} },
    auth: "none",
  };
  const answer = (body: JsonValue, status = 200, headers = {}): JsonResponse => ({
    status,
    final_url: endpoint,
    body,
    headers: { "content-type": "application/json", ...headers },
  });
  const live = (post: JsonResponse | FetchError, rules: CheckerRules, transport?: JsonValue) => {
    const stub = makeStubFetcher({
      json: {
        [`${origin}/.well-known/mcp.json`]: { ...card, transport: transport ?? card.transport },
      },
      post: { [endpoint]: post },
    });
    return checkAgentProtocols({
      url: origin,
      requestedUrl: origin,
      finalUrl: origin,
      pageStatus: 200,
      html: "",
      headers: {},
      surfaces: ["website"],
      apiEndpoint: null,
      completed: [],
      rules,
      fetchResult: { original_url: origin, final_url: origin, redirect_chain: [], ssl_valid: true },
    }).pipe(
      Effect.provide(stub.layer),
      Effect.map((result) => Arr.filter(result.checkpoints, (item) => item.id === "4.20")[0]),
    );
  };

  const cases: ReadonlyArray<readonly [JsonResponse | FetchError, string, string]> = [
    [new TransportError({ reason: "transport_error" }), "the connection failed", "TLS certificate"],
    [new TransportError({ reason: "closed" }), "the server closed the connection", "firewall"],
    [
      new RequestRefused({ reason: "post_redirect_not_allowed" }),
      "a redirect of a POST request is not allowed",
      "without a redirect",
    ],
    [
      answer({}, 500),
      "the server returned an unexpected HTTP status",
      "For an unknown method, the stateless protocol uses HTTP 404",
    ],
    [answer({}, 403), "refused the request without credentials (HTTP 403)", "firewall"],
    [
      answer({}, 401, { "www-authenticate": "Bearer" }),
      "refused the request without credentials (HTTP 401)",
      "RFC 9728",
    ],
    [new InvalidJson({}), "a response that is not valid JSON", "not a web page"],
    [
      answer({ jsonrpc: "2.0", id: 1, result: {} }, 200, { "mcp-protocol-version": "2025-11-25" }),
      "the protocol header does not match",
      "Support current stateless discovery",
    ],
  ];

  it.effect.each(cases)("names the cause and gives advice for it (%#)", ([post, cause, advice]) =>
    Effect.gen(function* () {
      const next = yield* live(post, plain);
      const old = yield* live(post, elixir);
      expect(next?.status).not.toBe("pass");
      expect(next?.status).not.toBe("skip");
      expect(shown(next)).toContain(endpoint);
      // The report shows the message of the cause that the binding names.
      expect(shown(next)).not.toMatch(internalTerm);
      expect(reportText(next)).toContain(cause);
      expect(next?.recommendation).toContain(advice);
      expect(verdict(next)).toEqual(verdict(old));
      expect(next?.evidence).toEqual(old?.evidence);
    }),
  );

  it.effect("gives no protocol advice for a failure of the connection or the response", () =>
    Effect.gen(function* () {
      // The fetcher of a site audit has these reasons. It sends no MCP request.
      const auditReasons = new Set<string>([
        "robots_excluded",
        "robots_unavailable",
        "excluded_crawl_redirect",
        "cross_origin_or_missing_audit_scope",
        "invalid_or_oversized_body",
      ]);
      const errors: ReadonlyArray<FetchError> = [
        ...Arr.map(
          ["eaddrnotavail", "enotconn", "epipe"] as const,
          (reason) => new TransportError({ reason }),
        ),
        ...Arr.map(
          Arr.filter(RequestRefused.fields.reason.literals, (reason) => !auditReasons.has(reason)),
          (reason) => new RequestRefused({ reason }),
        ),
        ...Arr.map(
          InvalidResponse.fields.reason.literals,
          (reason) => new InvalidResponse({ reason }),
        ),
        new BodyTooLarge({ limit: 2_000_000 }),
      ];
      for (const error of errors) {
        const item = yield* live(error, plain);
        expect(item?.status).toBe("fail");
        expect(item?.recommendation).not.toContain("stateless discovery");
      }
      const large = yield* live(new BodyTooLarge({ limit: 2_000_000 }), plain);
      expect(large?.recommendation).toContain("smaller");
    }),
  );

  it.effect("keeps the text of a card without an endpoint", () =>
    Effect.gen(function* () {
      const item = yield* live(answer({}), plain, {});
      expect(item?.reason_code).toBe("mcp_live_endpoint_missing");
      expect(item?.details).toBe(
        "The MCP server card names no endpoint, so an agent cannot reach the server.",
      );
    }),
  );
});

describe("2.9 with pages that the scanner cannot read", () => {
  const longText = Str.repeat("Real content about the company. ", 30);
  const good = (path: string): PageResult =>
    pageResult(`<html><body><main><p>${longText}</p></main></body></html>`, {
      final_url: origin + path,
    });
  const status = (path: string, code: number): PageResult =>
    pageResult("", { status: code, final_url: origin + path });
  const trust = (
    about: PageResult | FetchError,
    contact: PageResult | FetchError,
    privacy: PageResult | FetchError,
    rules: CheckerRules,
  ) =>
    trustPagesCheckpoint(
      origin,
      "",
      [],
      makeStubFetcher({
        pageSameOrigin: {
          [`${origin}/about`]: about,
          [`${origin}/contact`]: contact,
          [`${origin}/privacy`]: privacy,
        },
      }).fetcher,
      rules,
    );
  const closed = new TransportError({ reason: "closed" });

  it.effect("does not call a page missing that gave no usable response", () =>
    Effect.gen(function* () {
      const pages = [closed, status("/contact", 403), good("/privacy")] as const;
      const next = yield* trust(...pages, plain);
      const old = yield* trust(...pages, elixir);
      expect(shown(next)).toBe(
        "Verified privacy; no usable response: about, contact. The scanner could not read these pages.",
      );
      expect(next.recommendation).toContain("firewall or CDN");
      expect(next.recommendation).not.toContain("Publish");
      expect(verdict(next)).toEqual(verdict(old));
    }),
  );

  it.effect("separates a missing page from a page without a usable response", () =>
    Effect.gen(function* () {
      const pages = [status("/about", 404), status("/contact", 503), good("/privacy")] as const;
      const next = yield* trust(...pages, plain);
      expect(shown(next)).toBe(
        "Verified privacy; missing or thin: about; no usable response: contact.",
      );
      expect(verdict(next)).toEqual(verdict(yield* trust(...pages, elixir)));
    }),
  );

  it.effect("has its own text when no page is verified", () =>
    Effect.gen(function* () {
      const blocked = yield* trust(closed, closed, closed, plain);
      expect(shown(blocked)).toBe(
        "No page is verified. No usable response: about, contact, privacy. The scanner could not read these pages.",
      );
      const absent = status("/about", 404);
      expect(shown(yield* trust(absent, absent, absent, plain))).toBe(
        "No page is verified. Missing or thin: about, contact, privacy.",
      );
      expect(shown(yield* trust(absent, absent, closed, plain))).toBe(
        "No page is verified. Missing or thin: about, contact; no usable response: privacy.",
      );
    }),
  );

  it.effect("names the page size for a page that is too large", () =>
    Effect.gen(function* () {
      const large = new BodyTooLarge({ limit: 2_000_000 });
      const item = yield* trust(large, good("/contact"), good("/privacy"), plain);
      expect(item.recommendation).toContain("page size");
    }),
  );

  it.effect("keeps the text when the pages are absent or thin", () =>
    Effect.gen(function* () {
      const pages = [status("/about", 404), status("/contact", 410), good("/privacy")] as const;
      const next = yield* trust(...pages, plain);
      expect(next).toEqual(yield* trust(...pages, elixir));
      expect(shown(next)).toBe("Verified privacy; missing or thin: about, contact.");
    }),
  );

  it.effect("does not name a missing page when the other pages passed our deadline", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          [`${origin}/about`]: good("/about"),
          [`${origin}/contact`]: good("/contact"),
          [`${origin}/privacy`]: Effect.never,
        },
      });
      const fiber = yield* Effect.forkChild(
        trustPagesCheckpoint(origin, "", [], stub.fetcher, plain),
      );
      yield* TestClock.adjust(5_000);
      const item = yield* Fiber.join(fiber);
      expect(item.status).toBe("pass");
      expect(shown(item)).toBe(
        "Verified about, contact. The other pages did not answer within the time limit, so they are not measured.",
      );
      expect(item.recommendation).toBeNull();
    }),
  );

  it.effect("shows the cause of a failed request in words in the evidence", () =>
    Effect.gen(function* () {
      const pages = [closed, good("/contact"), good("/privacy")] as const;
      const next = yield* trust(...pages, plain);
      const old = yield* trust(...pages, elixir);
      const first = (item: Checkpoint) => Arr.take(Arr.ensure(item.evidence?.["pages"]), 1);
      expect(jsonText(first(next))).toContain("the server closed the connection");
      expect(jsonText(first(old))).toContain("%Req.TransportError");
      expect(next.details_bindings?.["checked"]).not.toMatch(internalTerm);
    }),
  );
});

describe("3.15 without full marks", () => {
  const widgetState = (body: string, rules: CheckerRules) =>
    Arr.filter(
      checkSemantics(`<html><body>${body}</body></html>`, rules).checkpoints,
      (item) => item.id === "3.15",
    )[0];
  const button = '<button aria-expanded="false">Menu</button>';
  const bareTab = '<div role="tab">One</div>';
  const region = '<div role="status"></div>';

  const cases: ReadonlyArray<readonly [string, string, string, string]> = [
    ["no live region", button, "but no live region (aria-live,", 'role="status"'],
    [
      "no state",
      bareTab + region,
      "fewer ARIA state attributes (0) than dynamic widgets (1) in the server HTML. It counts",
      "Give each",
    ],
    [
      "neither",
      bareTab,
      "fewer ARIA state attributes (0) than dynamic widgets (1) in the server HTML, and no live region",
      'Native details, summary and dialog elements expose their own state. Add an element with role="status"',
    ],
  ];

  it.each(cases)("names what is missing: %s", (_name, body, details, advice) => {
    const next = widgetState(body, plain);
    expect(shown(next)).toContain(details);
    expect(next?.recommendation).toContain(advice);
    expect(verdict(next)).toEqual(verdict(widgetState(body, elixir)));
  });

  it("keeps the text of a pass", () => {
    const next = widgetState(button + region, plain);
    expect(next?.status).toBe("pass");
    expect(next).toEqual(widgetState(button + region, elixir));
  });
});
