import { expect, it } from "@effect/vitest";
import { describeDiscoverability, type ProbePoint } from "../src/ProbeComparisons.ts";
const point = (day: string, id: string): ProbePoint => ({
  observed_at: day + "T00:00:00.000Z",
  observation_id: id,
  batch_id: "batch",
  probe_set_version: "1",
  probe_set_hash: "set",
  provider: "provider",
  model: "model",
  locale: "en",
  probe_key: "brand",
  prompt_sha256: "hash",
  status: "found",
  position: 1,
  citation_url: null,
});
it("compares the nearest dates across months and lists incompatible dimensions", () => {
  const jan = point("2026-01-31", "jan");
  const feb = point("2026-02-28", "feb");
  const mar = point("2026-03-02", "mar");
  expect(describeDiscoverability("2026-03-01", [jan, mar, feb])).toMatchObject([
    {
      status: "available",
      result: { before: { observation_id: "feb" }, after: { observation_id: "mar" } },
    },
  ]);
  expect(describeDiscoverability("2026-03-01", [feb])).toMatchObject([
    { status: "insufficient_coverage", result: { before: feb, after: null } },
  ]);
  const changed = { ...mar, locale: "nl", model: "next" };
  expect(describeDiscoverability("2026-03-01", [feb, changed])).toMatchObject([
    { status: "version_incompatible", result: { incompatible_dimensions: ["model", "locale"] } },
    { status: "version_incompatible", result: { incompatible_dimensions: ["model", "locale"] } },
  ]);
});

it("uses stable tie breaks and excludes intervention-day observations from both windows", () => {
  const day = "2026-03-01";
  const a = point("2026-02-28", "a");
  const b = { ...a, observation_id: "b" };
  const c = point("2026-03-02", "c");
  const d = { ...c, observation_id: "d" };
  const intervention = { ...point(day, "today"), model: "older" };
  const later = { ...c, model: "updated" };
  for (const points of [
    [b, d, intervention, later, c, a],
    [a, c, later, intervention, d, b],
  ]) {
    const result = describeDiscoverability(day, points);
    expect(result).toMatchObject([
      { identity: { model: "model" }, status: "available", result: { before: b, after: c } },
      {
        identity: { model: "older" },
        status: "insufficient_coverage",
        result: { before: null, after: null },
      },
      {
        identity: { model: "updated" },
        status: "version_incompatible",
        result: { before: a, after: later, incompatible_dimensions: ["model"] },
      },
    ]);
    for (const comparison of result) {
      expect(comparison).toMatchObject({
        experimental: true,
        included_in_score: false,
        causal_claim: false,
        result: {
          analysis_version: "1",
          interpretation: "observed_association_only",
          causal_claim: false,
          limitations: [expect.stringContaining("does not establish")],
        },
      });
    }
  }
});

it("uses the first identity when equally close observations come from different versions", () => {
  const preferred = { ...point("2026-03-01", "z"), model: "alpha" };
  const alternative = { ...point("2026-03-01", "a"), model: "beta" };
  const after = { ...point("2026-03-03", "current"), model: "new" };
  for (const before of [
    [alternative, preferred],
    [preferred, alternative],
  ]) {
    const comparisons = describeDiscoverability("2026-03-02", [...before, after]);
    expect(comparisons[2]).toMatchObject({
      status: "version_incompatible",
      result: { before: preferred, after, incompatible_dimensions: ["model"] },
    });
  }
});
