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
  const sharedPathItemDoc = memoizeDoc((scale) => {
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

  it.effect("skips a shared path item whose required parameters block unauthenticated GET", () =>
    Effect.gen(function* () {
      const checkpoint = yield* openapi(makeLiveFetcher(), sharedPathItemDoc(1));
      expect(checkpoint.status).toBe("skip");
      expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
    }),
  );

  it.effect(
    "resolves a shared path item once",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.suspend(() => openapi(makeLiveFetcher(), sharedPathItemDoc(scale))),
      ),
    scalingTestOptions,
  );

  const sharedGetOperationDoc = memoizeDoc((scale) => {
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

  it.effect(
    "skips a shared get operation whose required parameters block unauthenticated GET",
    () =>
      Effect.gen(function* () {
        const checkpoint = yield* openapi(makeLiveFetcher(), sharedGetOperationDoc(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
      }),
  );

  it.effect(
    "resolves a shared get operation once",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.suspend(() => openapi(makeLiveFetcher(), sharedGetOperationDoc(scale))),
      ),
    scalingTestOptions,
  );

  const sharedRootSecurityDoc = memoizeDoc((scale) => {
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

  it.effect("skips operations guarded by a shared root security list", () =>
    Effect.gen(function* () {
      const checkpoint = yield* openapi(makeLiveFetcher(), sharedRootSecurityDoc(1));
      expect(checkpoint.status).toBe("skip");
      expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
    }),
  );

  it.effect(
    "checks a shared root security list once",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.suspend(() => openapi(makeLiveFetcher(), sharedRootSecurityDoc(scale))),
      ),
    scalingTestOptions,
  );

  const sharedCrossOriginServerDoc = memoizeDoc((scale) => {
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

  it.effect("skips operations on a shared cross-origin server URL", () =>
    Effect.gen(function* () {
      const checkpoint = yield* openapi(makeLiveFetcher(), sharedCrossOriginServerDoc(1));
      expect(checkpoint.status).toBe("skip");
      expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
    }),
  );

  it.effect(
    "checks a shared cross-origin server URL once",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.suspend(() => openapi(makeLiveFetcher(), sharedCrossOriginServerDoc(scale))),
      ),
    scalingTestOptions,
  );

  const sharedGetRefPointerDoc = memoizeDoc((scale) => {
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

  it.effect("skips operations whose shared get ref pointer is unresolved", () =>
    Effect.gen(function* () {
      const checkpoint = yield* openapi(makeLiveFetcher(), sharedGetRefPointerDoc(1));
      expect(checkpoint.status).toBe("skip");
      expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
    }),
  );

  it.effect(
    "resolves a shared get ref pointer once",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.suspend(() => openapi(makeLiveFetcher(), sharedGetRefPointerDoc(scale))),
      ),
    scalingTestOptions,
  );

  const sharedPathItemRefPointerDoc = memoizeDoc((scale) => {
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

  it.effect("skips paths whose shared path item ref pointer is unresolved", () =>
    Effect.gen(function* () {
      const checkpoint = yield* openapi(makeLiveFetcher(), sharedPathItemRefPointerDoc(1));
      expect(checkpoint.status).toBe("skip");
      expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
    }),
  );

  it.effect(
    "resolves a shared path item ref pointer once",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.suspend(() => openapi(makeLiveFetcher(), sharedPathItemRefPointerDoc(scale))),
      ),
    scalingTestOptions,
  );
});
