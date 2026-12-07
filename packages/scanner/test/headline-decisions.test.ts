import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { headlineImpact, scoreHeadline } from "../src/headline-scoring.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import { methodologyRegistry } from "../src/methodology-registry.ts";
import { evidence, fail, notMeasured, skip } from "./support/headline.ts";

const surfaces = ["website"];
const rules = methodologyRegistry.rules("2027-01");

describe("published score components", () => {
  it("counts earned and applicable points from the scored categories only", () => {
    const input = evidence({ "1.2": fail("1.2"), "1.4": fail("1.4") });
    const components = rules?.scoreScan(input, surfaces).score_components;
    // Access has 65 points, content has 125, and interaction has 45.
    expect(components?.stable_core).toMatchObject({
      applicable_score: 215,
      applicable_max_score: 235,
      applicable: true,
      complete: true,
      measured_coverage: { earned_points: 215, applicable_points: 235 },
    });
    expect(components?.emerging).toMatchObject({ score: 90, applicable: true });
    expect(components?.informational.applicable).toBe(false);
    expect(rules?.checkpoint("1.8")?.score_role).toBe("core");
  });

  it("marks the failed checker and its dependent categories unavailable", () => {
    const input = Arr.map(evidence(), (entry) =>
      entry.category === "security" ? { ...entry, checkpoints: [fail("5.error")] } : entry,
    );
    const result = rules?.scoreScan(input, surfaces);
    expect(result?.score_components.stable_core).toMatchObject({
      complete: false,
      applicable: false,
      measured_categories: 0,
      failed_categories: ["security"],
      invalid_checkpoints: [
        { category: "security", checkpoint_id: "5.error", reason: "checker_failed" },
      ],
    });
    expect(result?.categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "security",
          available: false,
          completeness: "incomplete",
        }),
        expect.objectContaining({
          category: "discovery",
          available: true,
          completeness: "complete",
        }),
      ]),
    );
    expect(result?.headline?.categories).toContainEqual(
      expect.objectContaining({
        id: "agent_interfaces",
        unavailable_reason: "checker_failed",
      }),
    );
  });
});

describe("the category lists of the published score components", () => {
  it("name each category under its own diagnostic only", () => {
    const withoutSecurity = Arr.filter(evidence(), (entry) => entry.category !== "security");
    const input = [
      ...Arr.map(withoutSecurity, (entry) =>
        entry.category === "discovery"
          ? { ...entry, checkpoints: [...entry.checkpoints, { id: "unknown" }] }
          : entry,
      ),
      { category: "bogus", checkpoints: [] },
    ];
    const stable = rules?.scoreScan(input, surfaces).score_components.stable_core;
    expect({
      failed: stable?.failed_categories,
      missing: stable?.missing_categories,
      duplicate: stable?.duplicate_categories,
      unexpected: stable?.unexpected_categories,
    }).toEqual({ failed: [], missing: ["security"], duplicate: [], unexpected: ["bogus"] });
  });
});

describe("scoring decisions at the evidence boundary", () => {
  it("accepts exactly one quarter of applicable points without measurements", () => {
    const input = evidence({ "1.1": skip("1.1"), "1.5": skip("1.5"), "1.3": notMeasured("1.3") });
    const result = scoreHeadline(version202701, input, surfaces);
    expect(result.outcome.status).toBe("scored");
    expect(result.categories[0]).toMatchObject({
      percentage: 100,
      max_score: 30,
      not_measured_points: 10,
    });
  });

  it("reports invalid statuses, missing categories and invalid identifiers in category order", () => {
    const input = Arr.filter(evidence(), (entry) => entry.category !== "security");
    const broken = Arr.map(input, (entry) =>
      entry.category === "discovery"
        ? {
            ...entry,
            checkpoints: [
              ...Arr.map(entry.checkpoints, (check) =>
                check.id === "1.2" ? { ...check, status: "invalid" } : check,
              ),
              { checkpoint_id: 8 },
            ],
          }
        : entry,
    );
    expect(scoreHeadline(version202701, broken, surfaces).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: null, reason: "unknown_checkpoint_id" },
      { category: "discovery", checkpoint_id: "1.2", reason: "invalid_status" },
      { category: "security", checkpoint_id: null, reason: "missing_category" },
    ]);
  });

  it("orders diagnostics by category when the input arrives in reverse order", () => {
    const input = Arr.map(Arr.reverse(evidence()), (entry) =>
      entry.category === "discovery" || entry.category === "security"
        ? { ...entry, checkpoints: [...entry.checkpoints, { id: "unknown" }] }
        : entry,
    );
    expect(scoreHeadline(version202701, input, surfaces).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "unknown", reason: "unknown_checkpoint_id" },
      { category: "security", checkpoint_id: "unknown", reason: "unknown_checkpoint_id" },
    ]);
  });

  it("does not treat a diagnostic of another kind as a failed checker", () => {
    const input = Arr.map(evidence(), (entry) =>
      entry.category === "discovery"
        ? { ...entry, checkpoints: [...entry.checkpoints, { id: "unknown" }] }
        : entry,
    );
    const result = scoreHeadline(version202701, input, surfaces);
    // A foreign checkpoint is a contract error (R6), not a failed checker.
    expect(result.outcome.reason).not.toBe("checker_failed");
    expect(
      Arr.filter(result.categories, (category) => category.unavailable_reason === "checker_failed"),
    ).toEqual([]);
  });

  it("omits a missing interaction check and reports its identifier", () => {
    const input = evidence({ "3.9": undefined });
    expect(scoreHeadline(version202701, input, surfaces).diagnostics).toEqual([
      { category: "semantics", checkpoint_id: "3.9", reason: "missing_checkpoint_evidence" },
    ]);
  });

  it("gives a failed bonus checkpoint no score impact", () => {
    const input = evidence({ "1.4": fail("1.4") });
    expect(headlineImpact(version202701, input, surfaces, "1.4")).toBeNull();
  });

  it("gives a broken advertised interface an impact only while it applies", () => {
    const input = evidence({ "4.5": fail("4.5") });
    expect(headlineImpact(version202701, input, surfaces, "4.5")).toBeNull();
    expect(headlineImpact(version202701, input, ["website", "api"], "4.5")).toMatchObject({
      score_before: 93,
      score_after: 100,
      score_delta: 7,
    });
  });
});
