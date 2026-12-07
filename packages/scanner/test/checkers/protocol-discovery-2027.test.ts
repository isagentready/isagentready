import { describe, expect, it } from "@effect/vitest";
import { securityChecker } from "../../src/checkers/security.ts";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { Fetcher, makeFetcher } from "../../src/fetcher.ts";
import { TransportError } from "../../src/fetch-errors.ts";
import type { CheckerInput } from "../../src/checker.ts";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import { checkAgentProtocols } from "../../src/checkers/agent-protocols.ts";
import type { JsonValue } from "../../src/json.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";

const origin = "https://example.com";
const endpoint = origin + "/public-interface";
const cardUrl = origin + "/metadata/card";
const catalogUrl = origin + "/metadata/agents";
const mediaType = "application/mcp-server-card+json";
const card = {
  serverInfo: { name: "Example", version: "1" },
  description: "An example service.",
  transport: { type: "streamable-http", endpoint },
  capabilities: { tools: {} },
  auth: "none",
};
const catalog = (entries: ReadonlyArray<JsonValue>): JsonValue => ({
  specVersion: "1.0",
  entries: [...entries],
});
const entry = {
  identifier: "urn:air:example.com:mcp:public",
  displayName: "Public interface",
  type: mediaType,
  url: cardUrl,
};
const response = (final_url: string, body: JsonValue, media = "application/json") => ({
  status: 200,
  final_url,
  body,
  headers: { "content-type": media },
});
const scan = (
  config: Parameters<typeof makeStubFetcher>[0],
  rules = checkerRules202701,
  html = "",
  headers: CheckerInput["headers"] = {},
) =>
  Effect.gen(function* () {
    const stub = makeStubFetcher(config);
    const input: CheckerInput = {
      url: origin,
      requestedUrl: origin,
      finalUrl: origin,
      pageStatus: 200,
      html,
      headers,
      surfaces: ["website"],
      apiEndpoint: null,
      completed: [],
      rules,
      fetchResult: { original_url: origin, final_url: origin, redirect_chain: [], ssl_valid: true },
    };
    const result = yield* checkAgentProtocols(input).pipe(Effect.provide(stub.layer));
    return {
      byId: new Map(Arr.map(result.checkpoints, (cp) => [cp.id, cp] as const)),
      calls: stub.calls,
      input,
      result,
      layer: stub.layer,
    };
  });

describe("catalog and server card discovery", () => {
  it.effect("uses the ARD advertisement for the card, its quality and live endpoint", () =>
    Effect.gen(function* () {
      const config = {
        jsonResponse: {
          [catalogUrl]: response(catalogUrl, catalog([entry])),
          [cardUrl]: response(cardUrl, card, mediaType),
        },
      };
      const html = '<head><link rel="ard" href="/metadata/agents"></head>';
      const headers = { link: '</metadata/agents>; rel="ard"' };
      const current = yield* scan(config, checkerRules202701, html, headers);
      expect(current.byId.get("4.21")?.status).toBe("pass");
      expect(current.byId.get("4.4")).toMatchObject({
        status: "pass",
        evidence: { advertises: ["mcp"] },
      });
      expect(current.byId.get("4.18")).toMatchObject({
        status: "pass",
        observed: { url: cardUrl },
      });
      expect(
        Arr.some(current.calls, (call) => call.operation === "postJson" && call.url === endpoint),
      ).toBe(true);
      const old = yield* scan(config, elixirCheckerRules("2026-10-30"), html, headers);
      expect(old.byId.get("4.21")?.status).toBe("fail");
      expect(old.byId.get("4.4")?.status).toBe("fail");
    }),
  );
});

describe("protocol evidence in 2027", () => {
  it.effect("recognizes AP2 in the capabilities of a commerce agent card", () =>
    Effect.gen(function* () {
      const uri = "https://github.com/google-agentic-commerce/ap2/v1";
      const config = {
        json: {
          [origin + "/.well-known/agent-card.json"]: { capabilities: { extensions: [{ uri }] } },
        },
      };
      const page = '<main data-shopify="true"><a href="/cart">Cart</a></main>';
      const current = yield* scan(config, checkerRules202701, page);
      const old = yield* scan(config, elixirCheckerRules("2026-10-30"), page);
      expect(current.byId.get("4.16")?.status).toBe("pass");
      expect(old.byId.get("4.16")?.status).toBe("fail");
    }),
  );

  it.effect("identifies the explainer context of declarative forms and the Shopify adapter", () =>
    Effect.gen(function* () {
      const declarative = yield* scan(
        {},
        checkerRules202701,
        '<form toolname="search" tooldescription="Search articles"><input name="query"></form>',
      );
      expect(declarative.byId.get("4.1")?.details).toContain("explainer");
      expect(declarative.byId.get("4.7")?.why).toContain("2026-10-08");
      const security = yield* securityChecker
        .check({ ...declarative.input, completed: [declarative.result] })
        .pipe(Effect.provide(declarative.layer));
      for (const cp of security.checkpoints) {
        if (cp.id === "5.10" || cp.id === "5.11") expect(cp.why).toContain("2026-10-08");
      }
      const adapter = yield* scan(
        {},
        checkerRules202701,
        '<script src="https://cdn.shopify.com/storefront/webmcp/test.js"></script>',
      );
      expect(adapter.byId.get("4.1")?.details).toContain("adapter present");
    }),
  );
});

describe("bounded MCP discovery", () => {
  const conventional = origin + "/mcp/server-card";
  const oldCard = origin + "/.well-known/mcp.json";
  const ard = origin + "/.well-known/ard.json";
  const ai = origin + "/.well-known/ai-catalog.json";

  it.effect("reads a referenced or inline card from either manifest", () =>
    Effect.gen(function* () {
      const modern = {
        name: "com.example/public",
        version: "1",
        description: "Public interface.",
        remotes: [{ type: "streamable-http", url: endpoint }],
      };
      const inline = {
        identifier: entry.identifier,
        displayName: "Public interface",
        type: mediaType,
        data: modern,
      };
      for (const jsonResponse of [
        { [ard]: response(ard, { entries: [inline] }) },
        { [ard]: response(ard, { entries: [] }), [ai]: response(ai, catalog([inline])) },
        { [conventional]: response(conventional, modern) },
      ]) {
        const { byId, calls } = yield* scan({
          jsonResponse,
          post: {
            [endpoint]: {
              ...response(endpoint, {}),
              status: 401,
              headers: { "www-authenticate": "Bearer" },
            },
          },
        });
        expect(byId.get("4.4")?.status).toBe("pass");
        expect(byId.get("4.20")?.reason_code).toBe("mcp_live_authentication_required");
        expect(
          Arr.map(
            Arr.filter(calls, (call) => call.operation === "postJson"),
            (call) => call.url,
          ),
        ).toEqual([endpoint]);
      }
    }),
  );

  it.effect(
    "keeps a broken advertised card in the headline and gives legacy paths partial credit",
    () =>
      Effect.gen(function* () {
        const broken = yield* scan({ jsonResponse: { [ai]: response(ai, catalog([entry])) } });
        expect(broken.byId.get("4.4")).toMatchObject({
          status: "fail",
          evidence: { advertises: ["mcp"] },
        });
        expect(broken.byId.get("4.20")?.status).toBe("fail");
        const config = { json: { [oldCard]: card } };
        expect((yield* scan(config)).byId.get("4.4")).toMatchObject({
          status: "partial",
          score: 5,
          reason_code: "mcp_discovery_legacy_path",
          details: "The site publishes its MCP server card at the legacy location %{url}.",
        });
        expect(
          (yield* scan(config, elixirCheckerRules("2026-10-30"))).byId.get("4.4")?.status,
        ).toBe("pass");
      }),
  );

  it.effect("rejects a catalog with a foreign reference and a card that redirects off origin", () =>
    Effect.gen(function* () {
      const foreign = "https://other.example/card";
      const invalid = yield* scan({
        jsonResponse: { [ai]: response(ai, catalog([entry, { ...entry, url: foreign }])) },
      });
      expect(invalid.byId.get("4.21")?.status).toBe("fail");
      expect(invalid.byId.get("4.20")?.status).toBe("skip");
      const redirected = yield* scan({
        jsonResponse: { [ai]: response(ai, catalog([entry])), [cardUrl]: response(foreign, card) },
      });
      expect(redirected.byId.get("4.4")?.status).toBe("fail");
      expect(redirected.byId.get("4.20")?.status).toBe("fail");
      expect(
        Arr.map(
          Arr.filter(redirected.calls, (call) => call.operation === "postJson"),
          (call) => call.url,
        ),
      ).toEqual([origin + "/mcp"]);
    }),
  );
});

it.effect(
  "marks an advertised MCP check as unmeasured when the live operation is unavailable",
  () =>
    Effect.gen(function* () {
      const ai = origin + "/.well-known/ai-catalog.json";
      const { byId } = yield* scan({
        unsupported: ["postJson"],
        jsonResponse: { [ai]: response(ai, catalog([entry])) },
      });
      expect(byId.get("4.20")).toMatchObject({
        status: "skip",
        reason_code: "not_measured_unsupported",
      });
    }),
);

it.effect("uses the reserved card location of a known non-default MCP endpoint", () =>
  Effect.gen(function* () {
    const legacy = origin + "/.well-known/mcp.json";
    const current = endpoint + "/server-card";
    const { byId } = yield* scan({
      json: { [legacy]: card },
      jsonResponse: { [current]: response(current, card) },
    });
    expect(byId.get("4.4")).toMatchObject({ status: "pass", details_bindings: { url: current } });
    expect(byId.get("4.18")).toMatchObject({ observed: { url: current } });
  }),
);

it.effect("uses a 401 challenge on the default MCP endpoint as an advertisement", () =>
  Effect.gen(function* () {
    const url = origin + "/mcp";
    const challenge = (value: string) =>
      scan({
        post: {
          [url]: { ...response(url, {}), status: 401, headers: { "www-authenticate": value } },
        },
      });
    expect((yield* challenge("Bearer")).byId.get("4.20")).toMatchObject({
      status: "partial",
      evidence: { advertises: ["mcp"] },
    });
    expect((yield* challenge("")).byId.get("4.20")?.status).toBe("skip");
  }),
);

it.effect("marks auth only when the default MCP path identifies a protected service", () =>
  Effect.gen(function* () {
    const url = origin + "/mcp";
    for (const [status, challenge, expected] of [
      [401, "Bearer", true],
      [401, "", false],
      [403, "", false],
    ] as const) {
      const fixture = yield* scan({
        post: {
          [url]: {
            ...response(url, {}),
            status,
            headers: { "www-authenticate": challenge },
          },
        },
      });
      const security = yield* securityChecker
        .check({
          ...fixture.input,
          completed: [fixture.result],
        })
        .pipe(Effect.provide(fixture.layer));
      const signals = Arr.flatMap(security.checkpoints, (cp) =>
        cp.id === "ia.agent-auth-metadata" ? [cp.evidence?.["advertises"]] : [],
      );
      expect(signals).toEqual([expected ? ["auth"] : undefined]);
    }
  }),
);

it.effect("uses the final catalog URL for relative card references", () =>
  Effect.gen(function* () {
    const final = origin + "/metadata/final/catalog.json";
    const relative = origin + "/metadata/final/card.json";
    const current = yield* scan(
      {
        jsonResponse: {
          [catalogUrl]: response(final, catalog([{ ...entry, url: "card.json" }])),
          [relative]: response(relative, card, mediaType),
        },
      },
      checkerRules202701,
      '<head><link rel="ard" href="/metadata/agents"></head>',
    );
    expect(current.byId.get("4.4")?.status).toBe("pass");
    expect(current.calls).toContainEqual({ operation: "postJson", url: endpoint });
  }),
);

it.effect("scores the best advertised valid catalog independently of card selection", () =>
  Effect.gen(function* () {
    const ai = origin + "/ai.json";
    const current = yield* scan(
      {
        jsonResponse: {
          [catalogUrl]: response(catalogUrl, catalog([entry])),
          [cardUrl]: response(cardUrl, card),
          [ai]: response(ai, catalog([])),
        },
      },
      checkerRules202701,
      '<head><link rel="ard" href="/metadata/agents"><link rel="ai-catalog" href="/ai.json"></head>',
      { link: '</ai.json>; rel="ai-catalog"' },
    );
    expect(current.byId.get("4.21")?.status).toBe("pass");
    expect(current.byId.get("4.4")?.status).toBe("pass");
  }),
);

it.effect("rejects ARD entries with an invalid URN or media type", () =>
  Effect.gen(function* () {
    for (const bad of [{ identifier: "?" }, { type: "!" }]) {
      const current = yield* scan(
        {
          jsonResponse: {
            [catalogUrl]: response(catalogUrl, catalog([{ ...entry, ...bad }])),
          },
        },
        checkerRules202701,
        '<head><link rel="ard" href="/metadata/agents"></head>',
      );
      expect(current.byId.get("4.21")?.status).toBe("fail");
    }
  }),
);

it.effect("leaves a transport deadline out of the MCP headline", () =>
  Effect.gen(function* () {
    for (const reason of ["timeout", "etimedout"]) {
      const current = yield* scan({
        jsonResponse: {
          [origin + "/mcp/server-card"]: response(origin + "/mcp/server-card", card),
        },
        post: { [endpoint]: new TransportError({ reason }) },
      });
      expect(current.byId.get("4.20")).toMatchObject({
        status: "skip",
        reason_code: "not_measured_timeout",
      });
    }
  }),
);

it.effect("reads a challenge on the wire when its body is empty or plain text", () =>
  Effect.gen(function* () {
    const fixture = yield* scan({});
    for (const body of ["", "Access denied"]) {
      const live = makeFetcher({
        tcpReachable: () => Effect.succeed(false),
        exchange: (request) =>
          Effect.succeed({
            status: 401,
            headers: { "www-authenticate": "Bearer" },
            body: new TextEncoder().encode(body),
            final_url: request.url,
            redirect_chain: [],
          }),
      });
      const result = yield* checkAgentProtocols(fixture.input).pipe(
        Effect.provideService(Fetcher, {
          ...makeStubFetcher().fetcher,
          postJson: live.postJson,
        }),
      );
      expect(result.checkpoints).toContainEqual(
        expect.objectContaining({
          id: "4.20",
          status: "partial",
          evidence: expect.objectContaining({ advertises: ["mcp"] }),
        }),
      );
    }
  }),
);

it.effect("labels form coverage on a page with only a Shopify adapter", () =>
  Effect.gen(function* () {
    const html =
      '<script src="https://cdn.shopify.com/storefront/webmcp/test.js"></script><form><input name="search"></form>';
    const current = yield* scan({}, checkerRules202701, html);
    expect(current.byId.get("4.9")?.why).toContain("explainer");
  }),
);

it.effect("describes a top-level AP2 extension as a legacy declaration", () =>
  Effect.gen(function* () {
    const cfg = {
      json: {
        [origin + "/.well-known/agent-card.json"]: {
          extensions: [{ uri: "https://google.github.io/A2A/extensions/ap2" }],
        },
      },
    };
    const html = '<main data-shopify="true"><a href="/cart">Cart</a></main>';
    expect((yield* scan(cfg, checkerRules202701, html)).byId.get("4.16")?.details).toContain(
      "legacy",
    );
    expect(
      (yield* scan(cfg, elixirCheckerRules("2026-10-30"), html)).byId.get("4.16")?.details,
    ).toContain("canonical encoding");
  }),
);
