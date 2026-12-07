import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { aiCatalog } from "../../../src/checkers/agent-protocols/ai-catalog.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { TransportError, UnexpectedStatus } from "../../../src/fetch-errors.ts";
import type { FetcherOperation, Headers, JsonResponse } from "../../../src/fetcher.ts";
import type { JsonValue } from "../../../src/json.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";

const base = "https://example.com";
const wellKnown = "https://example.com/.well-known/ai-catalog.json";

const response = (
  finalUrl: string,
  body: JsonValue,
  contentType: string | null = "application/ai-catalog+json",
): JsonResponse => ({
  status: 200,
  headers: contentType === null ? {} : { "content-type": contentType },
  final_url: finalUrl,
  body,
});

interface Run {
  readonly checkpoint: Checkpoint;
  readonly fetches: ReadonlyArray<string>;
}

const runWith = (
  responses: Readonly<Record<string, JsonResponse | UnexpectedStatus | TransportError>>,
  headers: Headers = {},
  html = "",
  pageUrl = base,
  unsupported: ReadonlyArray<FetcherOperation> = [],
): Effect.Effect<Run> => {
  const stub = makeStubFetcher({ jsonResponse: responses, unsupported });
  return aiCatalog.check(base, headers, html, pageUrl).pipe(
    Effect.provide(stub.layer),
    Effect.map((checkpoint) => ({
      checkpoint,
      fetches: Arr.map(stub.calls, (call) => call.url),
    })),
  );
};

const run = (
  responses: Readonly<Record<string, JsonResponse | UnexpectedStatus | TransportError>>,
  headers: Headers = {},
  html = "",
  pageUrl = base,
): Effect.Effect<Checkpoint> =>
  Effect.map(runWith(responses, headers, html, pageUrl), ({ checkpoint }) => checkpoint);

const emptyCatalog = { specVersion: "1.0", entries: [] };

describe("AICatalog (4.21)", () => {
  it.effect("uses a same-origin discovery Link before the well-known fallback", () =>
    Effect.gen(function* () {
      const url = "https://example.com/catalog/ai.json";
      const { checkpoint, fetches } = yield* runWith(
        {
          [url]: response(url, {
            specVersion: "1.0",
            entries: [
              { id: "docs", type: "documentation", url: "/docs" },
              { id: "about", type: "context", data: { summary: "Example" } },
            ],
          }),
        },
        { link: '</catalog/ai.json>; rel="ai-catalog"' },
      );

      expect(checkpoint.id).toBe("4.21");
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBe("ai_catalog_not_advertised");
      expect(checkpoint.evidence).toEqual({
        entry_count: 2,
        entry_limit: 100,
        spec_version: "1.0",
        trust_manifest: false,
        html_head_advertised: false,
        http_link_advertised: true,
        reason: "not_advertised",
      });
      expect(checkpoint.details_bindings).toEqual({
        entry_count: 2,
        entry_limit: 100,
        spec_version: "1.0",
        trust_manifest: false,
        html_head_advertised: false,
        http_link_advertised: true,
        url,
        reason: "not_advertised",
      });
      expect(checkpoint.observed).toMatchObject({ url, entry_count: 2 });
      expect(fetches).toEqual([url]);
    }),
  );

  it.effect("does not resolve an empty discovery Link target to the site root", () =>
    Effect.gen(function* () {
      const { checkpoint, fetches } = yield* runWith(
        { [base]: response(base, emptyCatalog) },
        { link: '<>; rel="ai-catalog"' },
      );

      expect(checkpoint.status).toBe("fail");
      expect(fetches).toEqual([wellKnown]);
    }),
  );

  it.effect("ignores links with another relation, an anchor or credentials", () =>
    Effect.gen(function* () {
      const { fetches } = yield* runWith(
        {},
        {
          link: '</a.json>; rel="other", </b.json>; rel="ai-catalog"; anchor="/x", <https://u@example.com/c.json>; rel="ai-catalog"',
        },
        '<a rel="AI-Catalog" href="https://other.example/d.json">x</a>',
      );

      expect(fetches).toEqual([wellKnown]);
    }),
  );

  it.effect("falls back to well-known and validates media type", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        [wellKnown]: response(wellKnown, emptyCatalog, "text/html"),
      });

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.reason_code).toBe("ai_catalog_invalid_media_type");
      expect(checkpoint.evidence).toEqual({ reason: "invalid_media_type" });
      expect(checkpoint.observed).toEqual({ url: wellKnown });
      expect(checkpoint.details_bindings).toEqual({ url: wellKnown, reason: "invalid_media_type" });
    }),
  );

  it.effect("rejects oversized catalogs and entries with both URL and inline data", () =>
    Effect.gen(function* () {
      const entries = Arr.makeBy(101, (index) => ({
        id: `entry-${index + 1}`,
        type: "documentation",
        url: `/docs/${index + 1}`,
        data: {},
      }));
      const oversized = yield* run({
        [wellKnown]: response(wellKnown, { specVersion: "1.0", entries }),
      });
      const both = yield* run({
        [wellKnown]: response(wellKnown, { specVersion: "1.0", entries: entries.slice(0, 1) }),
      });

      expect(oversized.status).toBe("fail");
      expect(oversized.evidence?.["reason"]).toBe("too_many_entries");
      expect(both.evidence?.["reason"]).toBe("invalid_entry");
    }),
  );

  it.effect("rejects an unversioned catalog label and accepts a final newline", () =>
    Effect.gen(function* () {
      const latest = yield* run({
        [wellKnown]: response(wellKnown, { specVersion: "latest", entries: [] }),
      });
      const newline = yield* run({
        [wellKnown]: response(wellKnown, { specVersion: "1.0.2\n", entries: [] }),
      });

      expect(latest.status).toBe("fail");
      expect(latest.evidence?.["reason"]).toBe("invalid_spec_version");
      expect(newline.status).toBe("partial");
    }),
  );

  it.effect("rejects empty or whitespace resource URLs", () =>
    Effect.gen(function* () {
      for (const resourceUrl of ["", "   "]) {
        const checkpoint = yield* run({
          [wellKnown]: response(wellKnown, {
            specVersion: "1.0",
            entries: [{ id: "docs", type: "documentation", url: resourceUrl }],
          }),
        });
        expect(checkpoint.status).toBe("fail");
      }
    }),
  );

  it.effect("validates entry identifiers, types and inline data", () =>
    Effect.gen(function* () {
      const reasonOf = (entry: JsonValue): Effect.Effect<JsonValue | undefined> =>
        Effect.map(
          run({ [wellKnown]: response(wellKnown, { specVersion: "1.0", entries: [entry] }) }),
          (checkpoint) => checkpoint.evidence?.["reason"],
        );

      expect(yield* reasonOf({ identifier: "urn:air:x", type: "t", data: "text" })).toBe(
        "not_advertised",
      );
      expect(yield* reasonOf({ identifier: false, id: "x", type: "t", data: [1] })).toBe(
        "not_advertised",
      );
      expect(yield* reasonOf({ id: "x", type: "t", data: false })).toBe("invalid_entry");
      expect(yield* reasonOf({ id: "x", type: "t", data: 5 })).toBe("invalid_entry");
      expect(yield* reasonOf({ id: "x", type: "t" })).toBe("invalid_entry");
      expect(yield* reasonOf({ id: repeat("x", 101), type: "t", data: {} })).toBe("invalid_entry");
      expect(yield* reasonOf({ id: "x", type: " ", data: {} })).toBe("invalid_entry");
      expect(yield* reasonOf("entry")).toBe("invalid_entry");
    }),
  );

  it.effect("allows missing content type but validates it when present", () =>
    Effect.gen(function* () {
      expect((yield* run({ [wellKnown]: response(wellKnown, emptyCatalog, null) })).status).toBe(
        "partial",
      );
      expect(
        (yield* run({
          [wellKnown]: response(wellKnown, emptyCatalog, "Application/JSON; charset=utf-8"),
        })).status,
      ).toBe("partial");
      expect(
        (yield* run({
          [wellKnown]: response(wellKnown, emptyCatalog, "application/octet-stream"),
        })).status,
      ).toBe("fail");
    }),
  );

  it.effect("rejects cross-origin resources, trust manifests and final redirects", () =>
    Effect.gen(function* () {
      for (const catalog of [
        {
          specVersion: "1.0",
          entries: [{ id: "docs", type: "documentation", url: "https://other.example/docs" }],
        },
        { specVersion: "1.0", trustManifest: "https://other.example/trust.json", entries: [] },
        { specVersion: "1.0", trust_manifest: 5, entries: [] },
      ]) {
        const checkpoint = yield* run({ [wellKnown]: response(wellKnown, catalog) });
        expect(checkpoint.status).toBe("fail");
      }

      const redirected = yield* run({
        [wellKnown]: response("https://other.example/catalog.json", emptyCatalog),
      });
      expect(redirected.status).toBe("fail");
      expect(redirected.reason_code).toBe("ai_catalog_cross_origin_redirect");
    }),
  );

  it.effect("records a same-origin trust manifest", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        [wellKnown]: response(wellKnown, { ...emptyCatalog, trust_manifest: "/trust.json" }),
      });

      expect(checkpoint.evidence?.["trust_manifest"]).toBe(true);
    }),
  );

  it.effect("reports fetch failures with the Elixir reason text", () =>
    Effect.gen(function* () {
      const missing = yield* run({});
      const status = yield* run({ [wellKnown]: new UnexpectedStatus({ status: 404 }) });
      const timeout = yield* run({ [wellKnown]: new TransportError({ reason: "timeout" }) });
      const errorStatus = yield* run({
        [wellKnown]: { ...response(wellKnown, emptyCatalog), status: 503 },
      });
      const document = yield* run({ [wellKnown]: response(wellKnown, ["x"]) });

      expect(missing.evidence).toEqual({ reason: "not_found" });
      expect(missing.reason_code).toBe("ai_catalog_not_found");
      expect(status.evidence).toEqual({ reason: "{:unexpected_status, 404}" });
      expect(status.reason_code).toBe("ai_catalog_unexpected_status");
      expect(timeout.evidence).toEqual({ reason: "%Req.TransportError{reason: :timeout}" });
      expect(timeout.reason_code).toBe("ai_catalog_req_transporterror_reason_timeout");
      expect(errorStatus.evidence).toEqual({ reason: "{:unexpected_status, 503}" });
      expect(document.evidence).toEqual({ reason: "invalid_document" });
    }),
  );

  it.effect("fails without a request when the fetcher keeps no response metadata", () =>
    Effect.gen(function* () {
      const { checkpoint, fetches } = yield* runWith({}, {}, "", base, ["fetchJsonResponse"]);

      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
      expect(checkpoint.reason_code).toMatch(/^ai_catalog_/);
      expect(checkpoint.evidence).toEqual({ reason: "unsupported_fetcher_operation" });
      expect(fetches).toEqual([]);
    }),
  );

  it.effect("missing catalog is a non-penalizing bonus checkpoint", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({});

      expect(checkpoint.id).toBe("4.21");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.max_score).toBe(10);
      expect(checkpoint.references).toEqual([]);
    }),
  );

  it.effect("well-known existence does not prove homepage advertisement", () =>
    Effect.gen(function* () {
      const responses = { [wellKnown]: response(wellKnown, emptyCatalog) };
      const checkpoint = yield* run(responses);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("ai_catalog_not_advertised");
      expect(checkpoint.evidence).toMatchObject({
        html_head_advertised: false,
        http_link_advertised: false,
      });

      const linked = yield* run(
        responses,
        { Link: '</.well-known/ai-catalog.json>; rel="ai-catalog"' },
        '<html><head><link rel="ai-catalog" href="/.well-known/ai-catalog.json"></head></html>',
      );
      expect(linked.status).toBe("pass");
      expect(linked.score).toBe(10);
      expect(linked.reason_code).toBeNull();
      expect(linked.observed).toEqual({});
      expect(linked.recommendation).toBeNull();
      expect(linked.evidence).toMatchObject({
        html_head_advertised: true,
        http_link_advertised: true,
        reason: null,
      });
    }),
  );

  describe("integration with the page", () => {
    const catalogUrl = "https://example.com/catalog/agents.json";

    it.effect("relative catalog advertisements resolve against the scanned subpage", () =>
      Effect.gen(function* () {
        const url = "https://example.com/docs/ai-catalog.json";
        const checkpoint = yield* run(
          { [url]: response(url, emptyCatalog, "application/json") },
          { link: '<ai-catalog.json>; rel="ai-catalog"' },
          '<html><head><link rel="ai-catalog" href="ai-catalog.json"></head></html>',
          "https://example.com/docs/",
        );

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.details_bindings?.["url"]).toBe(url);
        expect(checkpoint.evidence).toMatchObject({
          html_head_advertised: true,
          http_link_advertised: true,
        });
      }),
    );

    it.effect("the published catalog repair example is accepted by the real checker", () =>
      Effect.gen(function* () {
        // The JSON example of `fix.steps` in priv/methodology/checkpoints/ia.ai-catalog.json.
        const example = {
          specVersion: "1.0",
          entries: [
            {
              identifier: "urn:air:example:mcp",
              type: "application/mcp-server-card+json",
              url: "https://example.com/mcp/server-card",
            },
            {
              identifier: "urn:air:example:openapi",
              type: "application/openapi+json",
              url: "https://example.com/openapi.json",
            },
          ],
        };
        const checkpoint = yield* run(
          { [catalogUrl]: response(catalogUrl, example, "application/json") },
          { link: '</catalog/agents.json>; rel="ai-catalog"' },
          '<html><head><link rel="ai-catalog" href="/catalog/agents.json"></head></html>',
        );

        expect(checkpoint.status).toBe("pass");
        expect(checkpoint.evidence?.["entry_count"]).toBe(2);
      }),
    );

    it.effect("the protocol scanner verifies catalog advertisements from the homepage head", () =>
      Effect.gen(function* () {
        const responses = {
          [catalogUrl]: response(
            catalogUrl,
            {
              specVersion: "1.0",
              entries: [{ id: "docs", type: "documentation", url: "/docs" }],
            },
            null,
          ),
        };
        const headers = { link: '</catalog/agents.json>; rel="ai-catalog"' };
        const checkpoint = yield* run(
          responses,
          headers,
          '<html><head><link rel="ai-catalog" href="/catalog/agents.json"></head><body>Example</body></html>',
        );

        expect(checkpoint.status).toBe("pass");

        const unadvertised = yield* run(responses, headers, "<html><head></head></html>");
        expect(unadvertised.status).toBe("partial");
        expect(unadvertised.evidence?.["html_head_advertised"]).toBe(false);
      }),
    );

    it.effect("a body link counts as no head advertisement", () =>
      Effect.gen(function* () {
        const checkpoint = yield* run(
          { [catalogUrl]: response(catalogUrl, emptyCatalog) },
          { link: '</catalog/agents.json>; rel="ai-catalog"' },
          '<html><body><link rel="ai-catalog" href="/catalog/agents.json"></body></html>',
        );

        expect(checkpoint.status).toBe("partial");
      }),
    );
  });

  it.effect("reads rel tokens as String.split/1: a no-break space joins two words", () =>
    Effect.gen(function* () {
      const url = "https://example.com/c.json";
      const checkpoint = yield* run(
        { [url]: response(url, emptyCatalog) },
        { link: '</c.json>; rel="ai-catalog"' },
        '<html><head><link rel="x\u00a0ai-catalog" href="/c.json"></head></html>',
      );

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.evidence?.["html_head_advertised"]).toBe(false);
    }),
  );

  it.effect("rejects an entry URL with credentials", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        [wellKnown]: response(wellKnown, {
          specVersion: "1.0",
          entries: [{ id: "docs", type: "t", url: "https://user@example.com/docs" }],
        }),
      });

      expect(checkpoint.evidence?.["reason"]).toBe("invalid_entry");
    }),
  );

  it.effect("accepts an identifier of 100 bytes", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        [wellKnown]: response(wellKnown, {
          specVersion: "1.0",
          entries: [{ id: repeat("x", 100), type: "t", data: {} }],
        }),
      });

      expect(checkpoint.status).toBe("partial");
    }),
  );
});
