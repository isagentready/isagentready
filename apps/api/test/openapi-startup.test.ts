/**
 * The OpenAPI text builds on the first request to `/openapi.json`, not at the start of the
 * Worker: the start of a Worker has a CPU limit of 1 s (cutover runbook, gap 11).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

type DocumentModule = typeof import("../src/http/contract/document.ts");

const builds = vi.hoisted(() => ({ count: 0 }));

vi.mock("../src/http/contract/document.ts", (importOriginal) =>
  importOriginal<DocumentModule>().then((original) => ({
    ...original,
    contractDocument: (): Record<string, unknown> => {
      builds.count += 1;
      return original.contractDocument();
    },
  })),
);

describe("the OpenAPI route", () => {
  it.effect("builds no contract document when the module loads", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => import("../src/discovery/routes.ts"));
      expect(builds.count).toBe(0);
    }),
  );
});
