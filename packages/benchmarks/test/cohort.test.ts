/** Port of `Isagentready.Benchmarks.CohortTest`, plus the selection rules of `select_strata/3`. */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import { rankedWebsite } from "../../db/test/support/fixtures.ts";
import { InvalidExclusion } from "../src/Errors.ts";
import { createCohort, normalizeIndustry, selectStrata } from "../src/Waves.ts";
import { dataLayer } from "./support/layers.ts";

const digest = (text: string): Effect.Effect<Uint8Array> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
    (bytes) => new Uint8Array(bytes),
  );

const compareBytes = (left: Uint8Array, right: Uint8Array): number => {
  for (let index = 0; index < left.length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
};

describe("createCohort", () => {
  it.effect("freezes a deterministic stratified cohort without selecting by score", () =>
    Effect.gen(function* () {
      const low = yield* rankedWebsite("a-low.example.com", 10, 1_000, { category: "News" });
      const high = yield* rankedWebsite("z-high.example.com", 99, 1_000, { category: "News" });
      const unknown = yield* rankedWebsite("unknown.example.com", 50, 1_000);
      const cohort = yield* createCohort({
        version: "2026-h2-public-submissions-v1",
        selectionCutoff: 5_000,
        cohortSeed: "published-fixed-seed",
        requestedPerStratum: { news: 1, unknown: 1 },
      });
      const entries = yield* (yield* Benchmarks).cohortEntries(cohort.id);
      expect(cohort.locked_at).not.toBeNull();
      expect(entries).toHaveLength(2);
      const lowHash = yield* digest("a-low.example.compublished-fixed-seed");
      const highHash = yield* digest("z-high.example.compublished-fixed-seed");
      const expectedNews = compareBytes(lowHash, highHash) < 0 ? low : high;
      expect(Arr.map(entries, (entry) => entry.website_id)).toEqual([
        expectedNews.website.id,
        unknown.website.id,
      ]);
      expect(cohort.frame_counts).toEqual({
        news: { requested: 1, actual: 1, eligible: 2 },
        unknown: { requested: 1, actual: 1, eligible: 1 },
      });
      expect(cohort.selection_algorithm_version).toBe("sha256-domain-seed-v1");
      expect(cohort.limitations).toEqual([
        "self_selection",
        "public_submission_coverage",
        "industry_label_quality",
        "geographic_language_imbalance",
        "automation_blocking",
        "rescan_attrition",
        "fixed_sample_not_whole_web",
      ]);
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("excludes sites without a completed scan before the cutoff", () =>
    Effect.gen(function* () {
      yield* rankedWebsite("future-scan.example.com", 50, 9_000);
      const cohort = yield* createCohort({
        version: "cutoff-v1",
        selectionCutoff: 5_000,
        cohortSeed: "seed",
        requestedPerStratum: { unknown: 10 },
      });
      expect(cohort.total_entries).toBe(0);
      expect(cohort.frame_counts).toEqual({ unknown: { requested: 10, actual: 0, eligible: 0 } });
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("applies only explicit pre-cutoff legal or privacy exclusions", () =>
    Effect.gen(function* () {
      const excluded = yield* rankedWebsite("excluded-before-cutoff.example.com", 40, 1_000, {
        category: "News",
      });
      const cohort = yield* createCohort({
        version: "legal-exclusion-v1",
        selectionCutoff: 5_000,
        cohortSeed: "seed",
        requestedPerStratum: { news: 10 },
        exclusions: [{ websiteId: excluded.website.id, reasonCode: "legal_privacy_exclusion" }],
      });
      expect(cohort.total_entries).toBe(0);
      expect(cohort.definition).toEqual({
        frame: "eligible_previously_submitted_public_sites",
        exclusions: [{ website_id: excluded.website.id, reason_code: "legal_privacy_exclusion" }],
      });
      const refused = yield* Effect.flip(
        createCohort({
          version: "other-exclusion-v1",
          selectionCutoff: 5_000,
          cohortSeed: "seed",
          requestedPerStratum: { news: 10 },
          exclusions: [{ websiteId: excluded.website.id, reasonCode: "low_score" }],
        }),
      );
      expect(refused).toBeInstanceOf(InvalidExclusion);
    }).pipe(Effect.provide(dataLayer)),
  );
});

describe("selectStrata", () => {
  it.effect("takes the lowest hashes per stratum, in stratum name order, and never a score", () =>
    Effect.gen(function* () {
      const websites = Arr.map(["d.example", "c.example", "b.example", "a.example"], (domain) => ({
        id: `id-${domain}`,
        domain,
        category: domain === "a.example" ? "  Food & Drink " : "Retail",
      }));
      const selection = yield* selectStrata(
        websites,
        { retail: 2, zeta: 1, "food-drink": -3 },
        "s",
      );
      const hashes = yield* Effect.forEach(["d.example", "c.example", "b.example"], (domain) =>
        Effect.map(digest(`${domain}s`), (raw) => ({ domain, raw })),
      );
      const expected = Arr.take(
        [...hashes].sort((left, right) => compareBytes(left.raw, right.raw)),
        2,
      );
      expect(Arr.map(selection.entries, (entry) => entry.frozenDomain)).toEqual(
        Arr.map(expected, (entry) => entry.domain),
      );
      expect(Arr.map(selection.entries, (entry) => entry.frozenIndustry)).toEqual([
        "retail",
        "retail",
      ]);
      expect(selection.entries[0]?.selectionHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(Rec.keys(selection.frameCounts)).toEqual(["food-drink", "retail", "zeta"]);
      expect(selection.frameCounts).toEqual({
        "food-drink": { requested: 0, actual: 0, eligible: 1 },
        retail: { requested: 2, actual: 2, eligible: 3 },
        zeta: { requested: 1, actual: 0, eligible: 0 },
      });
    }),
  );

  it("normalizes an industry as Elixir does", () => {
    expect(normalizeIndustry(null)).toBe("unknown");
    expect(normalizeIndustry("  News  ")).toBe("news");
    expect(normalizeIndustry("Food & Drink")).toBe("food-drink");
    expect(normalizeIndustry("--Café--")).toBe("caf");
    expect(normalizeIndustry(" && ")).toBe("unknown");
  });
});
