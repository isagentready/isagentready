/**
 * The scoring, profile and headline cases of `scanner_test.exs`: `scan`
 * scores the `ScanRun` of the orchestrator. The checkers are test checkers
 * that supply the complete current contract of their category.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import type { Checker } from "../src/checker.ts";
import { type CategoryId, type CategoryResult, categoryIds } from "../src/checkpoint.ts";
import {
  activeScannerCheckpointIds,
  methodologyVersion,
  UnsupportedMethodologyVersion,
} from "../src/methodology.ts";
import { isElixirProfiles, scan, type ScanRun, scoreRun } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const html = `<!DOCTYPE html><html lang="en"><head><title>Online webshop</title><meta name="description" content="Kopen en bestellen"></head><body><main><h1>Shop</h1></main></body></html>`;

/** A category result with each scanner checkpoint of the current contract. */
const contractResult = (category: CategoryId): CategoryResult => ({
  category,
  score: 0,
  max_score: 0,
  checkpoints: Arr.map(activeScannerCheckpointIds(category, methodologyVersion), (id) => ({
    id,
    name: "Check",
    status: "pass",
    score: 10,
    max_score: 10,
    details: "ok",
  })),
});

const contractCheckers = (
  overrides: Partial<Record<CategoryId, Checker["check"]>> = {},
): ReadonlyArray<Checker> =>
  Arr.map(categoryIds, (category) => ({
    category,
    check: overrides[category] ?? (() => Effect.succeed(contractResult(category))),
  }));

const training = {
  check: () => Effect.succeed({ checks: [], summary: "No AI training protections detected." }),
};

describe("Scanner.scan/2 scoring", () => {
  it.effect("rejects an unsupported stamped methodology before scanning", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const error = yield* scan("https://example.com", {
        methodologyVersion: "2025-01-01",
        checkers: contractCheckers(),
        trainingExposure: training,
      }).pipe(Effect.flip, Effect.provide(stub.layer));
      expect(error).toBeInstanceOf(UnsupportedMethodologyVersion);
      expect(stub.count("fetchPage", "https://example.com")).toBe(0);
    }),
  );

  it.effect("returns a complete scan result with all 5 categories and training exposure", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const result = yield* scan("https://example.com", {
        methodologyVersion,
        checkers: contractCheckers(),
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      expect(Number.isInteger(result.overall_score)).toBe(true);
      expect(result.overall_score).toBe(100);
      expect(result.letter_grade).toBe("A+");
      expect(result.methodology_version).toBe(methodologyVersion);
      expect(Arr.map(result.categories, (category) => category.category)).toEqual(categoryIds);
      // The test checkers pass 4.19 and 4.20, the live API and MCP evidence.
      expect(result.surface_classification).toEqual({ surfaces: ["website", "api", "mcp"] });
      expect(result.score_components.stable_core.score).toBe(result.overall_score);
      expect(result.score_components.emerging.applicable).toBe(true);
      expect(result.training_exposure?.summary).toBe("No AI training protections detected.");
      expect(result.waf_info).toEqual({ detected: false });
      expect(result.industry).toBe("E-commerce");
      const profiles = result.profiles;
      expect(isElixirProfiles(profiles)).toBe(true);
      for (const profile of isElixirProfiles(profiles) ? Rec.values(profiles) : []) {
        expect(profile.methodology_version).toBe(methodologyVersion);
      }
    }),
  );

  it.effect("gives each category an integer score and maximum and its checkpoints", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const result = yield* scan("https://example.com", {
        methodologyVersion,
        checkers: contractCheckers(),
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      for (const category of result.categories) {
        expect(Number.isInteger(category.score)).toBe(true);
        expect(Number.isInteger(category.max_score)).toBe(true);
        expect(category.score).toBeGreaterThanOrEqual(0);
        expect(category.score).toBeLessThanOrEqual(category.max_score);
        expect(category.checkpoints.length).toBeGreaterThan(0);
      }
    }),
  );

  it.effect(
    "preserves category errors while making headline and affected profiles unavailable",
    () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
        const result = yield* scan("https://example.com", {
          methodologyVersion,
          checkers: contractCheckers({ security: () => Effect.die(new Error("security crash")) }),
          trainingExposure: training,
        }).pipe(Effect.provide(stub.layer));
        expect(result.overall_score).toBeNull();
        expect(result.letter_grade).toBeNull();
        expect(result.score_components.stable_core.failed_categories).toEqual(["security"]);
        const security = Arr.findFirst(
          result.categories,
          (category) => category.category === "security",
        );
        expect(
          security._tag === "Some"
            ? Arr.map(security.value.checkpoints, (entry) => [entry.id, entry.status])
            : [],
        ).toEqual([["5.error", "fail"]]);
        expect(result.profiles.browser_agent_usability.score).toBeNull();
        expect(
          isElixirProfiles(result.profiles) ? result.profiles.agentic_commerce.score : 0,
        ).toBeNull();
        expect(result.profiles.api_tool_readiness.score).toBeNull();
        expect(result.profiles.ai_search_visibility.score).not.toBeNull();
      }),
  );

  it.effect("contains an explicit checker exit as a category error", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const result = yield* scan("https://example.com", {
        methodologyVersion,
        checkers: contractCheckers({ semantics: () => Effect.die("exit") }),
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      expect(result.overall_score).toBeNull();
      expect(result.profiles.browser_agent_usability.score).toBeNull();
      const profiles = result.profiles;
      expect(
        isElixirProfiles(profiles) ? profiles.browser_agent_usability.unavailable_categories : [],
      ).toEqual(["semantics"]);
    }),
  );
});

describe("scoreRun", () => {
  it("scores a stored run under its version and classifies the industry from the URL", () => {
    const run: ScanRun = {
      categories: [
        {
          ...contractResult("discovery"),
          checkpoints: [
            { id: "1.1", name: "x", status: "pass", score: 1, max_score: 1, details: "" },
          ],
        },
      ],
      surfaces: ["website"],
      training_exposure: null,
      waf_info: { detected: false },
      methodology_version: "2026-08-24",
      page: { body: "", headers: {}, status: 200, final_url: "https://example.com" },
    };
    const scored = scoreRun(run, "https://mit.edu");
    expect(scored._tag).toBe("Success");
    expect(scored._tag === "Success" ? scored.success.industry : null).toBe("Education");
    const unsupported = scoreRun(
      { ...run, methodology_version: "2025-01-01" },
      "https://example.com",
    );
    expect(unsupported._tag).toBe("Failure");
  });
});
