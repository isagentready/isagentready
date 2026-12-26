import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { JsonObject } from "../../../src/checkers/agent-protocols/module.ts";
import { verifyOpenapi } from "../../../src/checkers/agent-protocols/live-verification.ts";
import { jsonField } from "../../../src/checkers/agent-protocols/support.ts";
import { isJsonObject, type JsonValue } from "../../../src/json.ts";
import { repeat } from "../../support/text.ts";
import { type LiveFetcher, makeLiveFetcher } from "./live-fetcher.ts";
import { expectLinearTimeEffect, scalingTestOptions } from "@isagentready/test-support/scaling";

const base = "https://example.com";

const openapi = (live: LiveFetcher, spec: JsonObject): Effect.Effect<Checkpoint> =>
  verifyOpenapi(base, spec).pipe(Effect.provide(live.layer));

const evidence = (checkpoint: Checkpoint, key: string): JsonValue | undefined =>
  isJsonObject(checkpoint.evidence) ? jsonField(checkpoint.evidence, key) : undefined;

const memoizeDoc = (build: (scale: number) => JsonObject): ((scale: number) => JsonObject) => {
  const docs = new Map<number, JsonObject>();
  return (scale: number): JsonObject => {
    const existing = docs.get(scale);
    if (existing !== undefined) {
      return existing;
    }
    const created = build(scale);
    docs.set(scale, created);
    return created;
  };
};

describe("4.19 Live OpenAPI verification scaling", () => {
  it.effect(
    "resolves a shared path item once",
    () =>
      Effect.gen(function* () {
        const docFor = memoizeDoc((scale) => {
          const count = 500 * scale;
          return {
            openapi: "3.1.0",
            components: {
              pathItems: {
                Shared: {
                  parameters: Arr.map(Arr.range(1, count), (index) => ({
                    name: `p${index}`,
                    in: "query",
                    required: true,
                  })),
                  get: { security: [], responses: { "200": {} } },
                },
              },
            },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { $ref: "#/components/pathItems/Shared" },
              ]),
            ),
          };
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    scalingTestOptions,
  );

  it.effect(
    "resolves a shared get operation once",
    () =>
      Effect.gen(function* () {
        const docFor = memoizeDoc((scale) => {
          const count = 500 * scale;
          return {
            openapi: "3.1.0",
            components: {
              "x-operations": {
                Shared: {
                  parameters: Arr.map(Arr.range(1, count), (index) => ({
                    name: `p${index}`,
                    in: "query",
                    required: true,
                  })),
                  security: [],
                  responses: { "200": {} },
                },
              },
            },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { $ref: "#/components/x-operations/Shared" } },
              ]),
            ),
          };
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    scalingTestOptions,
  );

  it.effect(
    "checks a shared root security list once",
    () =>
      Effect.gen(function* () {
        const docFor = memoizeDoc((scale) => {
          const count = 500 * scale;
          return {
            openapi: "3.1.0",
            security: Arr.map(Arr.range(1, count), () => ({ apiKey: [] })),
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { responses: { "200": {} } } },
              ]),
            ),
          };
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    scalingTestOptions,
  );

  it.effect(
    "checks a shared cross-origin server URL once",
    () =>
      Effect.gen(function* () {
        const docFor = memoizeDoc((scale) => {
          const count = 500 * scale;
          return {
            openapi: "3.1.0",
            servers: [{ url: `https://other.example/${repeat("a", 4_000 * scale)}` }],
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { security: [], responses: { "200": {} } } },
              ]),
            ),
          };
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    scalingTestOptions,
  );

  it.effect(
    "resolves a shared get ref pointer once",
    () =>
      Effect.gen(function* () {
        const docFor = memoizeDoc((scale) => {
          const count = 500 * scale;
          const longRef = `#/${repeat("x/", count)}missing`;
          return {
            openapi: "3.1.0",
            components: { "x-operations": { Shared: { $ref: longRef } } },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { $ref: "#/components/x-operations/Shared" } },
              ]),
            ),
          };
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    scalingTestOptions,
  );

  it.effect(
    "resolves a shared path item ref pointer once",
    () =>
      Effect.gen(function* () {
        const docFor = memoizeDoc((scale) => {
          const count = 500 * scale;
          const longRef = `#/${repeat("x/", count)}missing`;
          return {
            openapi: "3.1.0",
            components: { pathItems: { Shared: { $ref: longRef } } },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { $ref: "#/components/pathItems/Shared" },
              ]),
            ),
          };
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    scalingTestOptions,
  );
});
