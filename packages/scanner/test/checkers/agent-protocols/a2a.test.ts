/** Port of `test/isagentready/scanning/checkers/agent_protocols/a2a_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { StubFailure } from "../../../src/fetch-errors.ts";
import type { JsonValue } from "../../../src/json.ts";
import { interpolate } from "../../../src/messages.ts";
import { a2aModule } from "../../../src/checkers/agent-protocols/a2a.ts";
import { baseUrl, mockFetcher } from "./case.ts";

const cardUrl = "https://example.com/.well-known/agent-card.json";
const legacyUrl = "https://example.com/.well-known/agent.json";

type JsonAnswers = NonNullable<NonNullable<Parameters<typeof mockFetcher>[0]>["json"]>;

const check = (json: JsonAnswers): Effect.Effect<Checkpoint> =>
  Effect.map(
    a2aModule.check(baseUrl, "example.com").pipe(Effect.provide(mockFetcher({ json }).layer)),
    (result) => result.checkpoint,
  );

const resolved = (checkpoint: Checkpoint): string =>
  interpolate(checkpoint.details, checkpoint.details_bindings ?? {});

const validInterfaces = [
  { url: "https://example.com/api/v1", protocolBinding: "HTTP+JSON", protocolVersion: "1.0" },
];

const complete = {
  name: "Example Agent",
  description: "An example AI agent",
  version: "1.0.0",
  capabilities: { streaming: true },
  supportedInterfaces: validInterfaces,
};

describe("4.3 A2A Agent Card", () => {
  it.effect("pass for an A2A 1.0 card without removed top-level transport fields", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [legacyUrl]: complete });
      expect(checkpoint).toMatchObject({
        status: "pass",
        score: 25,
        max_score: 25,
        details_bindings: {
          url: legacyUrl,
          required_fields: "name, description, version, capabilities, supportedInterfaces",
          surface_evidence: ["api"],
        },
      });
    }),
  );

  it.effect("returns the card for AP2, and null without a card", () =>
    Effect.gen(function* () {
      const found = yield* a2aModule
        .check(baseUrl, "example.com")
        .pipe(Effect.provide(mockFetcher({ json: { [cardUrl]: { name: "A" } } }).layer));
      expect(found.json).toEqual({ name: "A" });
      const invalid = yield* a2aModule
        .check(baseUrl, "example.com")
        .pipe(Effect.provide(mockFetcher({ json: { [legacyUrl]: [1] } }).layer));
      expect(invalid.json).toBeNull();
    }),
  );

  it.effect("partial when version is missing but the other current fields are present", () =>
    Effect.gen(function* () {
      const { version: _version, ...card } = complete;
      const checkpoint = yield* check({
        [legacyUrl]: { ...card, url: "https://example.com/agent" },
      });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 15,
        reason_code: "agent_card_missing_fields",
        observed: {
          url: legacyUrl,
          missing_fields: ["version"],
          present_fields: ["name", "description", "capabilities", "supportedInterfaces"],
        },
        recommendation_bindings: { missing_fields: "version" },
      });
      expect(resolved(checkpoint)).toContain("version");
    }),
  );

  it.effect("removed top-level preferredTransport is not required or awarded a bonus", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [legacyUrl]: { ...complete, url: "https://example.com/agent", preferredTransport: "MCP" },
      });
      expect(checkpoint).toMatchObject({ status: "pass", score: 25 });
      expect(resolved(checkpoint)).not.toContain("preferredTransport");
    }),
  );

  it.effect.each<readonly [string, JsonValue | undefined]>([
    ["missing", undefined],
    ["empty", []],
    ["not a list", { url: "https://example.com/a" }],
  ])("partial when supportedInterfaces is %s", ([, interfaces]) =>
    Effect.gen(function* () {
      const { supportedInterfaces: _interfaces, ...card } = complete;
      const value: Record<string, JsonValue> = { ...card, url: "https://example.com/agent" };
      if (interfaces !== undefined) {
        value["supportedInterfaces"] = interfaces;
      }
      const checkpoint = yield* check({ [legacyUrl]: value });
      expect(checkpoint).toMatchObject({ status: "partial", score: 15 });
      expect(resolved(checkpoint)).toContain("supportedInterfaces");
    }),
  );

  it.effect("partial when 2 required fields are present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [legacyUrl]: { name: "Example Agent", description: "An example AI agent" },
      });
      expect(checkpoint).toMatchObject({ status: "partial", score: 15 });
      expect(resolved(checkpoint)).toContain("missing fields");
      expect(resolved(checkpoint)).toContain("capabilities");
    }),
  );

  it.effect("partial when two current fields and removed top-level url are present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [legacyUrl]: {
          name: "Example Agent",
          description: "An example AI agent",
          url: "https://example.com/agent",
        },
      });
      expect(checkpoint).toMatchObject({ status: "partial", score: 15 });
    }),
  );

  it.effect("fail when only 1 required field is present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [legacyUrl]: { name: "Example Agent" } });
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "agent_card_incomplete",
        observed: { url: legacyUrl, present_count: 1, total_required: 5 },
        details_bindings: { url: legacyUrl, present_count: "1", total_required: "5" },
      });
    }),
  );

  it.effect("fail when 0 required fields are present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [legacyUrl]: { version: " ", extra: "data", name: 1 } });
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("fail when response is not a JSON object", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [legacyUrl]: [1, 2, 3] });
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "agent_card_invalid_json",
        observed: { url: legacyUrl },
      });
      expect(checkpoint.details).toContain("not a JSON object");
    }),
  );

  it.effect("the last path decides between invalid JSON and not found", () =>
    Effect.gen(function* () {
      const invalidFirst = yield* check({ [cardUrl]: {} });
      expect(invalidFirst.reason_code).toBe("agent_card_missing");
      const invalidLast = yield* check({ [legacyUrl]: "text" });
      expect(invalidLast.reason_code).toBe("agent_card_invalid_json");
    }),
  );

  it.effect("fail when endpoint returns error", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [legacyUrl]: new StubFailure({ reason: "not_found" }) });
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "agent_card_missing",
        observed: { paths: ["/.well-known/agent-card.json", "/.well-known/agent.json"] },
      });
      expect(checkpoint.code_example).toContain('"url": "https://example.com/api/v1"');
    }),
  );

  it.effect("pass when /.well-known/agent-card.json is preferred over legacy /agent.json", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [cardUrl]: { ...complete, name: "New Card" },
        [legacyUrl]: { ...complete, name: "Legacy Card" },
      });
      expect(checkpoint).toMatchObject({ status: "pass", score: 25 });
      expect(resolved(checkpoint)).toContain("/.well-known/agent-card.json");
    }),
  );

  it.effect("falls back to legacy /.well-known/agent.json when agent-card.json is missing", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [legacyUrl]: complete });
      expect(checkpoint).toMatchObject({ status: "pass", score: 25 });
      expect(resolved(checkpoint)).toContain("/.well-known/agent.json");
    }),
  );

  it.effect("partial when all supportedInterfaces entries are malformed", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [cardUrl]: {
          ...complete,
          capabilities: {},
          supportedInterfaces: [
            {
              url: "http://example.com/api/v1",
              protocolBinding: "HTTP+JSON",
              protocolVersion: "1.0",
            },
            { url: "https://example.com/api/v1", protocolBinding: "MCP", protocolVersion: "1.0" },
            { url: "https://example.com/api/v1", protocolBinding: "JSONRPC", protocolVersion: "" },
            { url: "https://localhost/a", protocolBinding: "GRPC", protocolVersion: "1" },
            { url: "https://127.0.0.1/a", protocolBinding: "GRPC", protocolVersion: "1" },
            { url: "https://[::1]/a", protocolBinding: "GRPC", protocolVersion: "1" },
            { url: "https://agent.local/a", protocolBinding: "GRPC", protocolVersion: "1" },
            { url: "https:///a", protocolBinding: "GRPC", protocolVersion: "1" },
            { protocolBinding: "GRPC", protocolVersion: "1" },
            "https://example.com/a",
          ],
        },
      });
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBeLessThan(checkpoint.max_score);
      expect(resolved(checkpoint)).toContain("supportedInterfaces");
    }),
  );

  it.effect("pass when at least one supported interface is complete", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [cardUrl]: {
          ...complete,
          supportedInterfaces: [
            { url: "https://example.com/api/v1" },
            { url: "https://example.com/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
          ],
        },
      });
      expect(checkpoint).toMatchObject({ status: "pass", score: 25 });
    }),
  );

  it.effect("partial when capabilities is empty", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [cardUrl]: { ...complete, capabilities: {} } });
      expect(checkpoint.status).toBe("partial");
      expect(resolved(checkpoint)).toContain("capabilities");
    }),
  );

  it.effect("legacy A2A 0.3 card is partial and labeled legacy", () =>
    Effect.gen(function* () {
      const legacy = {
        name: "Legacy Agent",
        description: "An A2A 0.3 agent",
        url: "https://example.com/a2a",
        version: "1.0.0",
        protocolVersion: "0.3.0",
        preferredTransport: "JSONRPC",
        capabilities: {},
      };
      const checkpoint = yield* check({ [legacyUrl]: legacy });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 15,
        reason_code: "agent_card_legacy_version",
        observed: { url: legacyUrl },
      });
      expect(resolved(checkpoint)).toContain("Legacy A2A 0.3");
      const notLegacy = yield* check({ [legacyUrl]: { ...legacy, protocolVersion: "0.2" } });
      expect(notLegacy.reason_code).toBe("agent_card_missing_fields");
      const noTransport = yield* check({ [legacyUrl]: { ...legacy, preferredTransport: " " } });
      expect(noTransport.reason_code).toBe("agent_card_missing_fields");
      const httpUrl = yield* check({ [legacyUrl]: { ...legacy, url: "http://example.com/a2a" } });
      expect(httpUrl.reason_code).toBe("agent_card_missing_fields");
    }),
  );
});
