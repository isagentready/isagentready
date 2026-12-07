/** Port of `Isagentready.Benchmarks.AnalyzerTest`. */
import { describe, expect, it } from "@effect/vitest";
import { analyze, comparable } from "../src/Analyzer.ts";

describe("analyze", () => {
  it("keeps attrition in the denominator and has no browser task counts", () => {
    const snapshot = analyze({
      cohort: { version: "2026-h2-public-submissions-v1", total: 3 },
      report: {
        version: "2026-h2-v1",
        methodology_version: "2026-08-12",
        profile: "ai_search_visibility",
        analysis_version: "1",
      },
      observations: [
        {
          status: "completed",
          reason_code: null,
          industry: "news",
          profile_score: 80,
          overall_score: 75,
          grade: "B",
          checkpoints: [
            { id: "1.1", status: "pass", evidence_tier: "standard" },
            { id: "1.2", status: "partial", evidence_tier: "supported" },
          ],
        },
        {
          status: "failed",
          reason_code: "scan_failed",
          industry: "news",
          profile_score: null,
          overall_score: null,
          grade: null,
          checkpoints: [],
        },
        {
          status: "unavailable",
          reason_code: "unavailable",
          industry: "unknown",
          profile_score: null,
          overall_score: null,
          grade: null,
          checkpoints: [],
        },
      ],
    });

    expect(snapshot["sampling"]).toStrictEqual({
      frame_definition: {},
      selection_algorithm_version: null,
      cohort_seed: null,
      frame_counts: {},
    });
    expect(snapshot["denominators"]).toStrictEqual({
      scheduled: 3,
      cohort: 3,
      completed: 1,
      strata: { news: 2, unknown: 1 },
    });
    expect(snapshot["attrition"]).toStrictEqual({
      failed: 1,
      unavailable: 1,
      methodology_mismatch: 0,
      completed: 1,
      reasons: { scan_failed: 1, unavailable: 1 },
    });
    expect(snapshot).not.toHaveProperty("browser_tasks");
    expect(snapshot["stable_checkpoints"]).toMatchObject({
      "1.1": {
        denominator: 1,
        statuses: { pass: 1, partial: 0, fail: 0, skip: 0 },
        rates: { pass: 1, partial: 0, fail: 0, skip: 0 },
      },
    });
    expect(snapshot["evidence_tiers"]).toMatchObject({
      supported: {
        denominator: 1,
        statuses: { pass: 0, partial: 1, fail: 0, skip: 0 },
        rates: { pass: 0, partial: 1, fail: 0, skip: 0 },
      },
    });
  });
});

describe("comparable", () => {
  it("is deterministic and exposes fixed comparison reasons", () => {
    const left = {
      cohort_version: "a",
      methodology_version: "m1",
      profile: "ai_search_visibility",
      analysis_version: "1",
      probe_version: "p1",
    };
    expect(comparable(left, left)).toBe("ok");
    expect(comparable(left, { ...left, methodology_version: "m2" })).toBe(
      "methodology_version_mismatch",
    );
    // The browser probe is removed, so a probe version does not affect the comparison.
    expect(comparable(left, { ...left, probe_version: "p2" })).toBe("ok");
    expect(
      comparable(
        { ...left, browser_tasks: { by_probe_version: { p1: {} } } },
        { ...left, browser_tasks: { by_probe_version: { p2: {} } } },
      ),
    ).toBe("ok");
  });
});

describe("comparability across the methodology restart of 2027-01", () => {
  it("treats a wave of 2027-01 and a wave of 2026-10-30 as not comparable", () => {
    const wave = {
      cohort_version: "c1",
      methodology_version: "2026-10-30",
      profile: "default",
      analysis_version: "1",
      probe_version: "p1",
    };
    expect(comparable(wave, { ...wave, methodology_version: "2027-01" })).toBe(
      "methodology_version_mismatch",
    );
    expect(
      comparable(
        { ...wave, methodology_version: "2027-01" },
        { ...wave, methodology_version: "2027-01" },
      ),
    ).toBe("ok");
  });
});
