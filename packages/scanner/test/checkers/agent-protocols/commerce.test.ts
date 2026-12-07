import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  checkAcp,
  checkAp2,
  checkMpp,
  checkUcp,
  checkX402,
  commerce,
  isCommerceSite,
} from "../../../src/checkers/agent-protocols/commerce.ts";
import type { JsonObject, Probe } from "../../../src/checkers/agent-protocols/module.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { TextResult } from "../../../src/fetcher.ts";
import type { JsonValue } from "../../../src/json.ts";
import { makeStubFetcher, textResult } from "../../support/stub-fetcher.ts";

const base = "https://example.com";
const emptyHtml = "<html><head></head><body><p>Hello</p></body></html>";

/** The binding that `SurfaceClassifier` reads to add the commerce surface. */
const surfaceEvidence = (checkpoint: Checkpoint): JsonValue | undefined =>
  checkpoint.status === "pass" ? checkpoint.details_bindings?.["surface_evidence"] : undefined;

const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** The Base64 of the JSON text of a challenge. */
const encode = (value: JsonValue): Effect.Effect<string> =>
  toJson(value).pipe(
    Effect.orDie,
    Effect.map((json) => btoa(String.fromCodePoint(...new TextEncoder().encode(json)))),
  );

const offer = {
  scheme: "exact",
  network: "eip155:8453",
  amount: "1000",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  payTo: "0x3C5f3a6cE224BB89D72f5EB4232ecC27F67B3eeA",
  maxTimeoutSeconds: 60,
};

const challengeResponse = (headerValue: string | undefined): TextResult =>
  textResult("", {
    status: 402,
    content_type: "application/json",
    headers: headerValue === undefined ? {} : { "payment-required": headerValue },
  });

const x402 = (response: TextResult | undefined, commerceSite = true): Effect.Effect<Checkpoint> =>
  checkX402(base, commerceSite).pipe(
    Effect.provide(
      makeStubFetcher({
        text: response === undefined ? {} : { "https://example.com/api": response },
      }).layer,
    ),
  );

const withJson = (
  check: (baseUrl: string, commerceSite: boolean) => Probe<Checkpoint>,
  json: Readonly<Record<string, JsonValue>>,
  commerceSite = true,
): Effect.Effect<Checkpoint> =>
  check(base, commerceSite).pipe(Effect.provide(makeStubFetcher({ json }).layer));

describe("Commerce", () => {
  describe("4.12 x402 payments", () => {
    it.effect("skip when no commerce signals are detected", () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher();
        const checkpoint = yield* checkX402(base, isCommerceSite(emptyHtml)).pipe(
          Effect.provide(stub.layer),
        );

        expect(checkpoint).toEqual({
          id: "4.12",
          name: "x402 payments",
          status: "skip",
          score: 0,
          max_score: 0,
          details: "Skipped - no commerce signals detected (no schema:Offer or schema:Product).",
          recommendation: null,
          why: null,
          code_example: null,
          references: null,
        });
        expect(stub.calls).toEqual([]);
      }),
    );

    it.effect("activates commerce when HTTP 402 includes a payment challenge", () =>
      Effect.gen(function* () {
        const challenge = yield* encode({
          x402Version: 2,
          resource: { url: "https://example.com/api" },
          accepts: [offer],
        });
        const checkpoint = yield* x402(challengeResponse(challenge));

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.score).toBe(5);
        expect(checkpoint.max_score).toBe(5);
        expect(checkpoint.details_bindings).toEqual({
          url: "https://example.com/api",
          surface_evidence: ["commerce"],
        });
      }),
    );

    it.effect("does not activate commerce from an unusable scheme-and-network-only offer", () =>
      Effect.gen(function* () {
        const challenge = yield* encode({
          x402Version: 2,
          resource: { url: "https://example.com/api" },
          accepts: [{ scheme: "exact", network: "eip155:8453" }],
        });
        const checkpoint = yield* x402(challengeResponse(challenge));

        expect(checkpoint.status).not.toBe("pass");
        expect(surfaceEvidence(checkpoint)).toBeUndefined();
      }),
    );

    it.effect("does not activate commerce when the protected resource URL is unusable", () =>
      Effect.gen(function* () {
        for (const resource of [{}, { url: "ftp://example.com/api" }]) {
          const challenge = yield* encode({ x402Version: 2, resource, accepts: [offer] });
          const checkpoint = yield* x402(challengeResponse(challenge));
          expect(checkpoint.status).not.toBe("pass");
        }
      }),
    );

    it.effect("rejects other versions, empty offers and invalid offer fields", () =>
      Effect.gen(function* () {
        for (const challenge of [
          { x402Version: 1, resource: { url: "https://example.com/api" }, accepts: [offer] },
          { x402Version: "2", resource: { url: "https://example.com/api" }, accepts: [offer] },
          { x402Version: 2, resource: { url: "https://example.com/api" }, accepts: [] },
          { x402Version: 2, resource: { url: "https://example.com/api" }, accepts: [offer, "x"] },
          {
            x402Version: 2,
            resource: { url: "https://example.com/api" },
            accepts: [{ ...offer, maxTimeoutSeconds: 0 }],
          },
          {
            x402Version: 2,
            resource: { url: "https://example.com/api" },
            accepts: [{ ...offer, payTo: " " }],
          },
        ]) {
          const checkpoint = yield* x402(challengeResponse(yield* encode(challenge)));
          expect(checkpoint.status).toBe("fail");
        }
      }),
    );

    it.effect("reads padded Base64 only", () =>
      Effect.gen(function* () {
        const valid = yield* encode({
          x402Version: 2,
          resource: { url: "https://example.com/api" },
          accepts: [{ ...offer, maxTimeoutSeconds: 1.5 }],
        });
        expect((yield* x402(challengeResponse(valid))).status).toBe("pass");
        expect((yield* x402(challengeResponse(Str.replace(valid, /=+$/, "")))).status).toBe(
          Str.endsWith(valid, "=") ? "fail" : "pass",
        );
        expect((yield* x402(challengeResponse(` ${valid}`))).status).toBe("fail");
        expect((yield* x402(challengeResponse("####"))).status).toBe("fail");
      }),
    );

    it.effect("does not activate commerce from a bare HTTP 402", () =>
      Effect.gen(function* () {
        const checkpoint = yield* x402(challengeResponse(undefined));
        expect(checkpoint.status).not.toBe("pass");
      }),
    );

    it.effect("does not activate commerce from a structurally empty payment challenge", () =>
      Effect.gen(function* () {
        const checkpoint = yield* x402(
          challengeResponse(yield* encode({ x402Version: 2, accepts: [null] })),
        );
        expect(checkpoint.status).not.toBe("pass");
      }),
    );

    it.effect("fail when commerce signals are present but no endpoint returns 402", () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher();
        const checkpoint = yield* checkX402(base, true).pipe(Effect.provide(stub.layer));

        expect(checkpoint.status).toBe("fail");
        expect(checkpoint.score).toBe(0);
        expect(checkpoint.max_score).toBe(5);
        expect(checkpoint.reason_code).toBe("x402_challenge_missing");
        expect(checkpoint.observed).toEqual({ paths: ["/api", "/api/v1", "/"] });
        expect(stub.calls).toEqual([
          { operation: "fetchText", url: "https://example.com/api" },
          { operation: "fetchText", url: "https://example.com/api/v1" },
          { operation: "fetchText", url: "https://example.com/" },
        ]);
      }),
    );
  });

  describe("4.13 MPP (x-payment-info)", () => {
    const openapiUrl = "https://example.com/openapi.json";

    it.effect("skip when no commerce signals are detected", () =>
      Effect.gen(function* () {
        const checkpoint = yield* withJson(checkMpp, {}, false);
        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.max_score).toBe(0);
        expect(checkpoint.name).toBe("MPP (x-payment-info)");
      }),
    );

    it.effect("pass when OpenAPI declares x-payment-info on an operation", () =>
      Effect.gen(function* () {
        const checkpoint = yield* withJson(checkMpp, {
          [openapiUrl]: {
            openapi: "3.1.0",
            paths: { "/pay": { post: { "x-payment-info": { currency: "USD" } } } },
          },
        });

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.score).toBe(5);
        expect(checkpoint.details_bindings).toEqual({
          url: openapiUrl,
          surface_evidence: ["commerce"],
        });
      }),
    );

    it.effect("does not activate commerce from empty x-payment-info values", () =>
      Effect.gen(function* () {
        for (const value of [null, {}, "", ["x"]]) {
          const checkpoint = yield* withJson(checkMpp, {
            [openapiUrl]: {
              openapi: "3.1.0",
              paths: { "/pay": { post: { "x-payment-info": value }, parameters: [] } },
            },
          });
          expect(checkpoint.status).toBe("fail");
          expect(checkpoint.reason_code).toBe("mpp_payment_info_missing");
          expect(checkpoint.observed).toEqual({ url: openapiUrl });
        }
      }),
    );

    it.effect("fail when OpenAPI exists but has no x-payment-info", () =>
      Effect.gen(function* () {
        for (const openapi of [
          { openapi: "3.1.0", paths: {} },
          { openapi: "3.1.0", paths: null },
          { openapi: "3.1.0" },
        ]) {
          const checkpoint = yield* withJson(checkMpp, { [openapiUrl]: openapi });
          expect(checkpoint.status).toBe("fail");
          expect(checkpoint.score).toBe(0);
          expect(checkpoint.reason_code).toBe("mpp_payment_info_missing");
        }
      }),
    );

    it.effect("fail when no OpenAPI object is available", () =>
      Effect.gen(function* () {
        for (const json of [{}, { [openapiUrl]: ["x"] }]) {
          const checkpoint = yield* withJson(checkMpp, json);
          expect(checkpoint.reason_code).toBe("mpp_openapi_missing");
          expect(checkpoint.observed).toEqual({ path: "/openapi.json" });
        }
      }),
    );
  });

  describe("4.14 UCP", () => {
    const ucpUrl = "https://example.com/.well-known/ucp";

    it.effect("skip when no commerce signals are detected", () =>
      Effect.gen(function* () {
        const checkpoint = yield* withJson(checkUcp, {}, false);
        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.max_score).toBe(0);
      }),
    );

    it.effect("pass when /.well-known/ucp returns a JSON profile", () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({
          json: { [ucpUrl]: { version: "1.0", capabilities: ["browse"] } },
        });
        const checkpoint = yield* checkUcp(base, true).pipe(Effect.provide(stub.layer));

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.score).toBe(5);
        expect(checkpoint.details).toBe("Found valid UCP profile at %{url}.");
        expect(checkpoint.details_bindings).toEqual({
          url: ucpUrl,
          surface_evidence: ["commerce"],
        });
        expect(stub.count("fetchJson", ucpUrl)).toBe(1);
      }),
    );

    it.effect("fail when /.well-known/ucp is missing or incomplete", () =>
      Effect.gen(function* () {
        for (const json of [
          {},
          { [ucpUrl]: { version: " ", capabilities: ["browse"] } },
          { [ucpUrl]: { version: "1.0", capabilities: [] } },
        ]) {
          const checkpoint = yield* withJson(checkUcp, json);
          expect(checkpoint.status).toBe("fail");
          expect(checkpoint.score).toBe(0);
          expect(checkpoint.reason_code).toBe("ucp_manifest_missing");
          expect(checkpoint.observed).toEqual({ url: ucpUrl });
        }
      }),
    );

    it.effect("fails without crashing for array, scalar, and nil JSON", () =>
      Effect.gen(function* () {
        for (const json of [[], "invalid", null]) {
          const checkpoint = yield* withJson(checkUcp, { [ucpUrl]: json });
          expect(checkpoint.status).toBe("fail");
        }
      }),
    );
  });

  describe("4.15 ACP", () => {
    const acpUrl = "https://example.com/.well-known/acp.json";

    it.effect("skip when no commerce signals are detected", () =>
      Effect.gen(function* () {
        const checkpoint = yield* withJson(checkAcp, {}, false);
        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.max_score).toBe(0);
      }),
    );

    it.effect("pass when /.well-known/acp.json returns a JSON document", () =>
      Effect.gen(function* () {
        const checkpoint = yield* withJson(checkAcp, {
          [acpUrl]: { flows: ["browse"], capabilities: {} },
        });

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.score).toBe(5);
      }),
    );

    it.effect("fail when /.well-known/acp.json is missing or incomplete", () =>
      Effect.gen(function* () {
        for (const json of [
          {},
          { [acpUrl]: { flows: [], capabilities: {} } },
          { [acpUrl]: { flows: ["browse"], capabilities: [] } },
        ]) {
          const checkpoint = yield* withJson(checkAcp, json);
          expect(checkpoint.status).toBe("fail");
          expect(checkpoint.score).toBe(0);
          expect(checkpoint.reason_code).toBe("acp_manifest_missing");
        }
      }),
    );

    it.effect("fails without crashing for array, scalar, and nil JSON", () =>
      Effect.gen(function* () {
        for (const json of [[], "invalid", null]) {
          const checkpoint = yield* withJson(checkAcp, { [acpUrl]: json });
          expect(checkpoint.status).toBe("fail");
        }
      }),
    );
  });

  describe("4.16 AP2 (A2A payments capability)", () => {
    const interfaces = [
      {
        url: "https://example.com/mcp",
        transport: "http",
        protocol: "MCP/2025-06-18",
        protocolBinding: "MCP",
        protocolVersion: "2025-06-18",
      },
    ];

    it("skip when no commerce signals are detected", () => {
      const checkpoint = checkAp2(null, false);
      expect(checkpoint.status).toBe("skip");
      expect(checkpoint.max_score).toBe(0);
      expect(checkpoint.name).toBe("AP2 (A2A payments capability)");
    });

    it("pass via canonical extensions[] entry whose uri references AP2", () => {
      const card: JsonObject = {
        name: "Pay Agent",
        description: "Pays for things",
        url: "https://example.com/agent",
        version: "1.0.0",
        capabilities: { streaming: false },
        supportedInterfaces: interfaces,
        extensions: [
          {
            uri: "https://google.github.io/A2A/extensions/ap2//",
            description: "Supports AP2",
            required: false,
          },
        ],
      };
      const checkpoint = checkAp2(card, true);

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.details).toContain("extensions");
      expect(checkpoint.details_bindings).toEqual({ surface_evidence: ["commerce"] });
      expect(checkpoint.code_example).toBeNull();
    });

    it("does not activate commerce from AP2 substrings or false capability flags", () => {
      for (const card of [
        { extensions: [{ uri: "https://example.com/not-ap2-protocol" }] },
        { capabilities: { payments: false, ap2: false } },
        { extensions: { uri: "https://google.github.io/A2A/extensions/ap2" } },
        { capabilities: ["payments"] },
      ]) {
        const checkpoint = checkAp2(card, true);
        expect(checkpoint.status).toBe("fail");
        expect(surfaceEvidence(checkpoint)).toBeUndefined();
      }
    });

    it("pass via legacy capabilities.payments key (non-canonical fallback)", () => {
      for (const capabilities of [{ payments: true, streaming: false }, { ap2: true }]) {
        const checkpoint = checkAp2(
          {
            name: "Pay Agent",
            capabilities,
            supportedInterfaces: interfaces,
          },
          true,
        );

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.score).toBe(5);
        expect(checkpoint.details).toContain("non-canonical");
        expect(checkpoint.details_bindings).toBeUndefined();
        expect(checkpoint.code_example).not.toBeNull();
      }
    });

    it("fail when the A2A Agent Card has no AP2 extension and no payments or ap2 capability", () => {
      const checkpoint = checkAp2(
        { name: "Agent", capabilities: { streaming: true }, supportedInterfaces: interfaces },
        true,
      );

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.reason_code).toBe("ap2_extension_missing");
      expect(checkpoint.observed).toEqual({ agent_card_found: true });
      expect(checkAp2(null, true).observed).toEqual({ agent_card_found: false });
    });
  });

  describe("isSite requires 2+ signals", () => {
    it("returns false for a single JSON-LD Offer (docs/marketing example)", () => {
      expect(
        commerce.isSite(
          '<html><body><script type="application/ld+json">{"@type":"Offer"}</script></body></html>',
        ),
      ).toBe(false);
    });

    it("returns false for a single Product without checkout/cart signals", () => {
      expect(
        isCommerceSite(
          '<html><body><script type="application/ld+json">{"@type":"Product"}</script></body></html>',
        ),
      ).toBe(false);
    });

    it("returns true with JSON-LD Product + a cart link (2 signals)", () => {
      expect(
        isCommerceSite(
          '<html><body><script type="application/ld+json">{"@type":"Product"}</script><a href="/cart">Cart</a></body></html>',
        ),
      ).toBe(true);
    });

    it("returns true with checkout form action + cart link (2 signals)", () => {
      expect(
        isCommerceSite(
          '<html><body><form action="/checkout"><input type="submit"></form><a href="/cart">Cart</a></body></html>',
        ),
      ).toBe(true);
    });

    it("returns true with AggregateOffer + Product (2 schema signals)", () => {
      expect(
        isCommerceSite(
          '<html><body><script type="application/ld+json">{"@type":"AggregateOffer"}</script><script type="application/ld+json">{"@type":"Product"}</script></body></html>',
        ),
      ).toBe(true);
    });

    it("returns true with data-shopify + Offer (2 signals)", () => {
      expect(
        isCommerceSite(
          '<html><body data-shopify="store"><script type="application/ld+json">{"@type":"Offer"}</script></body></html>',
        ),
      ).toBe(true);
    });

    it("counts each signal once and reads each pattern", () => {
      expect(isCommerceSite('<a href="/cart">a</a><a href="/cart">b</a>')).toBe(false);
      expect(isCommerceSite('<FORM method=post action="/x/CART"></FORM><a href="/checkout">')).toBe(
        true,
      );
      expect(
        isCommerceSite('{"@type" : "PaymentChargeSpecification"} <a href=\'/shop/checkout\'>'),
      ).toBe(true);
      expect(isCommerceSite('<form action="/cart"><a href="/checkout">')).toBe(true);
      expect(isCommerceSite('<form action="/x">"/cart"</form><a href="/checkout">')).toBe(false);
    });
  });

  it.effect("a float x402Version fails, as the Elixir pattern match on the integer 2", () =>
    Effect.gen(function* () {
      const challenge = (version: string): string =>
        btoa(
          `{"x402Version": ${version}, "resource": {"url": "https://example.com/api"}, "accepts": [{"scheme": "exact", "network": "n", "amount": "1", "asset": "a", "payTo": "p", "maxTimeoutSeconds": 60}]}`,
        );

      expect((yield* x402(challengeResponse(challenge("2")))).status).toBe("pass");
      expect((yield* x402(challengeResponse(challenge("2.0")))).status).toBe("fail");
      expect((yield* x402(challengeResponse(challenge("2e0")))).status).toBe("fail");
    }),
  );

  it.effect("gives each commerce checkpoint its id, name and status", () =>
    Effect.gen(function* () {
      const x402Check = yield* checkX402(base, true).pipe(Effect.provide(makeStubFetcher().layer));
      const mppCheck = yield* withJson(checkMpp, {});
      const ucpCheck = yield* withJson(checkUcp, {});
      const acpCheck = yield* withJson(checkAcp, {});

      expect(
        Arr.map([x402Check, mppCheck, ucpCheck, acpCheck, checkAp2(null, true)], (c) => [
          c.id,
          c.name,
          c.status,
        ]),
      ).toEqual([
        ["4.12", "x402 payments", "fail"],
        ["4.13", "MPP (x-payment-info)", "fail"],
        ["4.14", "UCP (.well-known/ucp)", "fail"],
        ["4.15", "ACP (.well-known/acp.json)", "fail"],
        ["4.16", "AP2 (A2A payments capability)", "fail"],
      ]);
      expect(
        Arr.map(
          [
            checkAp2({ capabilities: { ap2: true } }, true),
            checkAp2(
              { extensions: [{ uri: "https://google.github.io/A2A/extensions/ap2" }] },
              true,
            ),
          ],
          (c) => c.id,
        ),
      ).toEqual(["4.16", "4.16"]);
    }),
  );

  it.effect("decodes a challenge with one padding character and rejects a negative timeout", () =>
    Effect.gen(function* () {
      const text = (padding: string, timeout: number): string =>
        `{"x402Version":2,"resource":{"url":"https://example.com/api"},"accepts":[{"scheme":"exact","network":"n","amount":"1","asset":"a","payTo":"p","maxTimeoutSeconds":${timeout}}]}${padding}`;
      const padding = Arr.findFirst(
        ["", " ", "  "],
        (spaces) =>
          Str.endsWith(btoa(text(spaces, 60)), "=") && !Str.endsWith(btoa(text(spaces, 60)), "=="),
      );
      const spaces = padding._tag === "Some" ? padding.value : "";

      expect((yield* x402(challengeResponse(btoa(text(spaces, 60))))).status).toBe("pass");
      expect((yield* x402(challengeResponse(btoa(text("", -1))))).status).toBe("fail");
    }),
  );
});
