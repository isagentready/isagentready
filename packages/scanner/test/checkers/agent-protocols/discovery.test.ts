/**
 * Port of `test/isagentready/scanning/checkers/agent_protocols/discovery_test.exs`.
 *
 * The Elixir tests run the whole checker and read one checkpoint. These
 * tests call the module function that builds the checkpoint. The Elixir
 * tests classify the surfaces of the checkpoint; the classifier reads the
 * `surface_evidence` binding, so these tests assert that binding.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { JsonValue } from "../../../src/json.ts";
import { agentsJson, apiCatalog } from "../../../src/checkers/agent-protocols/discovery.ts";
import { baseUrl, mockFetcher } from "./case.ts";

const catalogUrl = "https://example.com/.well-known/api-catalog";

const surfaceEvidence = (checkpoint: Checkpoint): JsonValue | undefined =>
  checkpoint.details_bindings?.["surface_evidence"];

const catalog = (json: JsonValue): Effect.Effect<Checkpoint> =>
  apiCatalog(baseUrl).pipe(Effect.provide(mockFetcher({ json: { [catalogUrl]: json } }).layer));

const agents = (json: Readonly<Record<string, JsonValue>>): Effect.Effect<Checkpoint> =>
  agentsJson(baseUrl, "example.com").pipe(Effect.provide(mockFetcher({ json }).layer));

describe("4.10 API Catalog", () => {
  it.effect("pass with a linkset entry containing anchor and service-desc", () =>
    Effect.gen(function* () {
      const checkpoint = yield* catalog({
        linkset: [
          {
            anchor: "https://example.com/api/v1",
            "service-desc": [
              { href: "https://example.com/openapi.json", type: "application/openapi+json" },
            ],
            status: [{ href: "https://example.com/health" }],
          },
        ],
      });
      expect(checkpoint).toMatchObject({ status: "pass", score: 10, max_score: 10 });
      expect(surfaceEvidence(checkpoint)).toEqual(["api"]);
      expect(checkpoint.details_bindings?.["url"]).toBe(catalogUrl);
    }),
  );

  it.effect("partial when linkset entry has no useful link relations", () =>
    Effect.gen(function* () {
      const checkpoint = yield* catalog({ linkset: [{ anchor: "https://example.com/api" }] });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 5,
        reason_code: "api_catalog_linkset_entries_invalid",
        observed: { url: catalogUrl, linkset_entries: 1 },
      });
    }),
  );

  it.effect("partial when relation arrays are empty", () =>
    Effect.gen(function* () {
      const checkpoint = yield* catalog({
        linkset: [{ anchor: "https://example.com/api", "service-desc": [] }],
      });
      expect(checkpoint.status).toBe("partial");
    }),
  );

  it.effect("accepts the item relation of a catalog context", () =>
    Effect.gen(function* () {
      const checkpoint = yield* catalog({
        linkset: [
          { anchor: "https://example.com/.well-known/api-catalog", item: [{ href: "/v1" }] },
        ],
      });
      expect(checkpoint.status).toBe("pass");
    }),
  );

  it.effect.each([
    { anchor: "", "service-desc": [{ href: "/openapi.json" }] },
    { anchor: "arbitrary", "service-desc": [{ href: "/openapi.json" }] },
    { anchor: "ftp://example.com/api", "service-desc": [{ href: "/openapi.json" }] },
    { anchor: "https://example.com/api", "service-desc": [{ href: "javascript:alert(1)" }] },
    { anchor: "https://example.com/api", "service-desc": [{ href: "unrelated text" }] },
    { anchor: "https://example.com/api", "service-desc": ["https://example.com/a"] },
    { anchor: "https://example.com/api", "service-desc": { href: "/openapi.json" } },
  ])("rejects malformed catalog anchors and relation targets %#", (entry) =>
    Effect.gen(function* () {
      const checkpoint = yield* catalog({ linkset: [entry, "not an entry"] });
      expect(checkpoint.status).not.toBe("pass");
      expect(surfaceEvidence(checkpoint)).toBeUndefined();
    }),
  );

  it.effect("partial when JSON document is missing the linkset array", () =>
    Effect.gen(function* () {
      const checkpoint = yield* catalog({ foo: "bar" });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 5,
        reason_code: "api_catalog_linkset_missing",
        observed: { url: catalogUrl },
        details_bindings: { url: catalogUrl },
      });
      expect(checkpoint.details).toContain("linkset");
    }),
  );

  it.effect("partial when the document is a JSON array or the linkset is not a list", () =>
    Effect.gen(function* () {
      expect((yield* catalog([1])).reason_code).toBe("api_catalog_linkset_missing");
      expect((yield* catalog({ linkset: "x" })).reason_code).toBe("api_catalog_linkset_missing");
      expect((yield* catalog("text")).reason_code).toBe("api_catalog_missing");
    }),
  );

  it.effect("fail when no api-catalog is served", () =>
    Effect.gen(function* () {
      const checkpoint = yield* apiCatalog(baseUrl).pipe(Effect.provide(mockFetcher().layer));
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        max_score: 10,
        reason_code: "api_catalog_missing",
        observed: { url: catalogUrl },
      });
    }),
  );
});

describe("4.6 agents.json", () => {
  const wellKnown = "https://example.com/.well-known/agents.json";
  const root = "https://example.com/agents.json";

  it.effect("pass when /.well-known/agents.json returns valid JSON", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({ [wellKnown]: { agents: [{ endpoint: "/api/agent" }] } });
      expect(checkpoint).toMatchObject({ status: "pass", score: 10, max_score: 10 });
      expect(checkpoint.details_bindings).toEqual({ url: wellKnown, surface_evidence: ["api"] });
    }),
  );

  it.effect("pass when /agents.json returns valid JSON (fallback)", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({ [root]: { agents: [{ url: "https://a.example/x" }] } });
      expect(checkpoint).toMatchObject({ status: "pass", score: 10 });
      expect(checkpoint.details_bindings?.["url"]).toBe(root);
    }),
  );

  it.effect("tries /.well-known/agents.json before /agents.json", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({
        [wellKnown]: { agents: [{ endpoint: "/well-known" }] },
        [root]: { agents: [{ endpoint: "/root" }] },
      });
      expect(checkpoint.details_bindings?.["url"]).toBe(wellKnown);
    }),
  );

  it.effect("fails for an empty agents list", () =>
    Effect.gen(function* () {
      expect((yield* agents({ [wellKnown]: { agents: [] } })).status).toBe("fail");
    }),
  );

  it.effect.each(["", "   ", "arbitrary text", "ftp://example.com/agent", "javascript:alert(1)"])(
    "rejects malformed agent endpoint form %j",
    (endpoint) =>
      Effect.gen(function* () {
        const checkpoint = yield* agents({ [wellKnown]: { agents: [{ endpoint }, "x"] } });
        expect(checkpoint.status).not.toBe("pass");
        expect(surfaceEvidence(checkpoint)).toBeUndefined();
      }),
  );

  it.effect("fail when no agents.json found", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({});
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "agents_json_missing",
        observed: { paths: ["/.well-known/agents.json", "/agents.json"] },
      });
      expect(checkpoint.recommendation).not.toBeNull();
      expect(checkpoint.code_example).toContain('"url": "https://example.com/agents/support"');
    }),
  );

  it.effect("fail when response is not a JSON object", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({ [wellKnown]: [1, 2, 3], [root]: "string" });
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("fail when response is an empty JSON object", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({ [wellKnown]: {}, [root]: {} });
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("fail when agents is not a list", () =>
    Effect.gen(function* () {
      const checkpoint = yield* agents({ [wellKnown]: { agents: { endpoint: "/a" } } });
      expect(checkpoint.status).toBe("fail");
    }),
  );
});
