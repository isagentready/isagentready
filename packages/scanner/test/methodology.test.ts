/**
 * Port of `test/isagentready/scanning/methodology_test.exs`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import {
  type CheckpointMetadata,
  checkpointMetadata,
  checkpoints,
  isActiveCheckpoint,
  isApplicable,
  isExactScannerCheckpointContract,
  isStableCheckpoint,
  isStableEvidenceTier,
  methodologyVersion,
  profileLabel,
  profileScores,
  type ProfileScores,
  profiles,
  retiredCheckpointIds,
  scannerCheckpointContractDiagnostics,
  scannerCheckpointIds,
  scoreRole,
  storedProfile,
  supportedVersions,
  UnknownCategory,
  UnknownCheckpointStatus,
  UnsupportedMethodologyVersion,
  updatesBetween,
  validateRegistry,
  validateVersion,
} from "../src/methodology.ts";
import { calculateOverall } from "../src/scoring.ts";
import { checkpoint, completeGivenCategories, type TestCategory } from "./support/scoring.ts";

const removedMetadata: CheckpointMetadata = {
  evidence_tier: "standard",
  profiles: ["ai_search_visibility"],
  maturity: "essential",
  surfaces: ["website"],
  applicability: "always",
  score_role: "core",
};

const scoresOf = (
  categories: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options: Parameters<typeof profileScores>[1] = {},
): ProfileScores => {
  const outcome = profileScores(categories, options);
  expect(Result.isSuccess(outcome)).toBe(true);
  return Result.getOrThrow(outcome);
};

describe("version/0", () => {
  it("returns the immutable date-based scoring version", () => {
    expect(methodologyVersion).toBe("2026-10-30");
    for (const version of ["2026-09-02", "2026-08-29", "2026-08-27", "2026-08-25", "2026-08-24"]) {
      expect(supportedVersions).toContain(version);
    }
    expect(Result.isSuccess(validateVersion("2026-08-24"))).toBe(true);
  });

  it("retired checkpoints stay resolvable for stored reports only", () => {
    expect(retiredCheckpointIds()).toEqual(["2.5", "3.8", "3.16", "4.2", "4.8"]);
    for (const id of ["2.5", "4.2", "4.8"]) {
      expect(scannerCheckpointIds()).not.toContain(id);
    }
    expect(checkpointMetadata("2.5", "2026-08-29")?.score_role).toBe("core");
    expect(checkpointMetadata("4.2", "2026-08-25")?.score_role).toBe("informational");
    expect(checkpointMetadata("4.8", "2026-08-24")?.score_role).toBe("informational");
    const rejected = validateVersion("2025-01-01");
    expect(Result.isFailure(rejected) && rejected.failure).toBeInstanceOf(
      UnsupportedMethodologyVersion,
    );
  });

  it("resolves checkpoint activity at introduction and retirement boundaries", () => {
    for (const id of ["2.5", "3.8"]) {
      expect(isActiveCheckpoint(id, "2026-08-29")).toBe(true);
      expect(isActiveCheckpoint(id, "2026-09-02")).toBe(false);
    }
    expect(isActiveCheckpoint("3.16", "2026-08-24")).toBe(false);
    expect(isActiveCheckpoint("3.16", "2026-08-25")).toBe(true);
    expect(isActiveCheckpoint("3.16", "2026-08-29")).toBe(true);
    expect(isActiveCheckpoint("3.16", "2026-09-02")).toBe(false);
    for (const id of ["4.2", "4.8"]) {
      expect(isActiveCheckpoint(id, "2026-08-25")).toBe(true);
      expect(isActiveCheckpoint(id, "2026-08-27")).toBe(false);
    }
    for (const version of supportedVersions) {
      for (const id of ["1.error", "5.error"]) {
        expect(isActiveCheckpoint(id, version)).toBe(true);
        expect(scoreRole(id, version)).toBe("informational");
      }
    }
    expect(isActiveCheckpoint("9.9", methodologyVersion)).toBe(false);
    expect(isActiveCheckpoint("1.1", "2025-01-01")).toBe(false);
    expect(isActiveCheckpoint(11, methodologyVersion)).toBe(false);
  });

  it("keeps the immediately preceding methodology executable for historical reports", () => {
    const scores = scoresOf(
      [{ category: "discovery", checkpoints: [checkpoint("1.6", "pass", 10, 10)] }],
      { methodologyVersion: "2026-08-29" },
    );
    expect(scores.ai_search_visibility.methodology_version).toBe("2026-08-29");
    expect(scores.ai_search_visibility.score).toBe(100);
  });
});

describe("profile_scores/2", () => {
  it("scores profiles from mapped checkpoint points deterministically", () => {
    const scores = scoresOf(
      completeGivenCategories([
        {
          category: "discovery",
          checkpoints: [checkpoint("1.1", "pass", 15, 15), checkpoint("1.4", "partial", 5, 15)],
        },
        { category: "semantics", checkpoints: [checkpoint("3.9", "pass", 10, 10)] },
      ]),
    );
    expect(scores.ai_search_visibility).toEqual({
      score: 67,
      applicable_score: 20,
      applicable_max_score: 30,
      applicable: true,
      methodology_version: "2026-10-30",
    });
    expect(scores.browser_agent_usability.score).toBe(100);
    expect(scores.browser_agent_usability.applicable_score).toBe(10);
    expect(scores.browser_agent_usability.applicable_max_score).toBe(10);
  });

  it("a skipped checkpoint stays outside the denominator", () => {
    const scores = scoresOf(
      completeGivenCategories([
        {
          category: "semantics",
          checkpoints: [checkpoint("3.9", "pass", 10, 10), checkpoint("3.10", "skip", 0, 10)],
        },
      ]),
    );
    expect(scores.browser_agent_usability.score).toBe(100);
    expect(scores.browser_agent_usability.applicable_max_score).toBe(10);
  });

  it("normalizes JSON-shaped categories and checkpoint statuses", () => {
    const scores = scoresOf(
      completeGivenCategories([
        {
          category: "discovery",
          checkpoints: [checkpoint("1.1", "pass", 15, 15), checkpoint("1.2", "skip", 0, 15)],
        },
        { category: "training_exposure", checkpoints: [checkpoint("1.3", "fail", 0, 15)] },
      ]),
    );
    expect(scores.ai_search_visibility.score).toBe(100);
    expect(scores.ai_search_visibility.applicable_max_score).toBe(15);
  });

  it("reads checkpoint_id before id and treats null points as zero", () => {
    const [discovery] = completeGivenCategories([
      { category: "discovery", checkpoints: [checkpoint("1.1", "pass", 15, 15)] },
    ]);
    const renamed = {
      category: "discovery",
      checkpoints: Arr.map(discovery?.checkpoints ?? [], (entry) =>
        entry.id === "1.1"
          ? { checkpoint_id: "1.1", id: "ignored", status: "pass", score: null, max_score: 15 }
          : entry,
      ),
    };
    const scores = scoresOf([renamed]);
    expect(scores.ai_search_visibility.applicable_score).toBe(0);
    expect(scores.ai_search_visibility.applicable_max_score).toBe(15);
  });

  it("rejects unknown JSON-shaped category and status values", () => {
    const unknownCategory = profileScores([
      { category: "unmapped", checkpoints: [checkpoint("1.1", "pass", 15, 15)] },
    ]);
    expect(Result.isFailure(unknownCategory) && unknownCategory.failure).toBeInstanceOf(
      UnknownCategory,
    );
    const unknownStatus = profileScores([
      { category: "discovery", checkpoints: [checkpoint("1.1", "unknown", 15, 15)] },
    ]);
    expect(Result.isFailure(unknownStatus) && unknownStatus.failure).toBeInstanceOf(
      UnknownCheckpointStatus,
    );
    const unknownExplicit = profileScores([], { unavailableCategories: ["unmapped"] });
    expect(Result.isFailure(unknownExplicit) && unknownExplicit.failure).toBeInstanceOf(
      UnknownCategory,
    );
    const unknownVersion = profileScores([], { methodologyVersion: "2025-01-01" });
    expect(Result.isFailure(unknownVersion) && unknownVersion.failure).toBeInstanceOf(
      UnsupportedMethodologyVersion,
    );
  });

  it("commerce is non-applicable without applicable commerce checkpoints", () => {
    const scores = scoresOf(
      completeGivenCategories([
        { category: "agent_protocols", checkpoints: [checkpoint("4.12", "skip", 0, 0)] },
      ]),
    );
    expect(scores.agentic_commerce).toEqual({
      score: null,
      applicable_score: 0,
      applicable_max_score: 0,
      applicable: false,
      methodology_version: "2026-10-30",
    });
  });

  it("commerce stays applicable through stable prerequisites when an experimental anchor applies", () => {
    const scores = scoresOf(
      completeGivenCategories([
        {
          category: "agent_protocols",
          checkpoints: [checkpoint("4.12", "fail", 0, 5), checkpoint("4.5", "pass", 20, 20)],
        },
      ]),
    );
    expect(scores.agentic_commerce.applicable).toBe(true);
    expect(scores.agentic_commerce.score).toBe(100);
    expect(scores.agentic_commerce.applicable_max_score).toBe(20);
  });

  it("an anchor without points does not make commerce applicable", () => {
    const scores = scoresOf(
      completeGivenCategories([
        {
          category: "agent_protocols",
          checkpoints: [checkpoint("4.12", "fail", 0, 0), checkpoint("4.5", "pass", 20, 20)],
        },
      ]),
    );
    expect(scores.agentic_commerce.applicable).toBe(false);
  });

  it("experimental evidence is visible in metadata but excluded by default", () => {
    const categories = completeGivenCategories([
      {
        category: "agent_protocols",
        checkpoints: [checkpoint("4.1", "pass", 25, 25), checkpoint("4.5", "fail", 0, 20)],
      },
    ]);
    expect(checkpointMetadata("4.1")?.evidence_tier).toBe("experimental");
    expect(scoresOf(categories).api_tool_readiness.score).toBe(0);
    const included = scoresOf(categories, { includeExperimental: true });
    expect(included.api_tool_readiness.score).toBe(56);
    expect(included.api_tool_readiness.applicable_max_score).toBe(45);
  });

  it("makes only profiles backed by an incomplete scored category unavailable", () => {
    const scores = scoresOf(
      completeGivenCategories([
        { category: "semantics", checkpoints: [checkpoint("3.9", "pass", 10, 10)] },
        { category: "agent_protocols", checkpoints: [checkpoint("4.5", "pass", 20, 20)] },
      ]),
      { unavailableCategories: ["agent_protocols"] },
    );
    expect(scores.api_tool_readiness.score).toBeNull();
    expect(scores.api_tool_readiness.complete).toBe(false);
    expect(scores.api_tool_readiness.unavailable_categories).toEqual(["agent_protocols"]);
    expect(scores.browser_agent_usability.score).toBe(100);
    expect(scores.browser_agent_usability).not.toHaveProperty("complete");
  });

  it("training exposure policy cannot affect any profile", () => {
    const categories = completeGivenCategories([
      { category: "discovery", checkpoints: [checkpoint("1.1", "pass", 15, 15)] },
    ]);
    const baseline = scoresOf(categories);
    const withTraining = scoresOf([
      ...categories,
      { category: "training_exposure", checkpoints: [checkpoint("training.1", "fail", 0, 100)] },
    ]);
    expect(withTraining).toEqual(baseline);
    expect(
      calculateOverall([
        { category: "discovery", score: 15, max_score: 15 },
        { category: "training_exposure", score: 0, max_score: 100 },
      ]),
    ).toBe(calculateOverall([{ category: "discovery", score: 15, max_score: 15 }]));
  });

  it("unknown scored checkpoint IDs make dependent profiles unavailable", () => {
    const scores = scoresOf([
      { category: "discovery", checkpoints: [checkpoint("9.9", "pass", 10, 10)] },
    ]);
    for (const profile of ["ai_search_visibility", "browser_agent_usability"] as const) {
      expect(scores[profile].score).toBeNull();
      expect(scores[profile].complete).toBe(false);
      expect(scores[profile].unavailable_categories).toEqual(["discovery"]);
    }
  });

  it("an unavailable or incomplete category flag makes dependent profiles unavailable", () => {
    const [complete] = completeGivenCategories([
      { category: "discovery", checkpoints: [checkpoint("1.1", "pass", 10, 10)] },
    ]);
    const base = complete ?? { category: "discovery", checkpoints: [] };
    for (const category of [
      { ...base, available: false },
      { ...base, completeness: "incomplete" },
    ]) {
      const scores = scoresOf([category]);
      expect(scores.ai_search_visibility.unavailable_categories).toEqual(["discovery"]);
    }
  });

  it("empty or partial current category output makes dependent profiles unavailable", () => {
    const [complete] = completeGivenCategories([
      { category: "discovery", checkpoints: [checkpoint("1.1", "pass", 10, 10)] },
    ]);
    const base: TestCategory = complete ?? { category: "discovery", checkpoints: [] };
    const partial = {
      ...base,
      checkpoints: Arr.filter(base.checkpoints, (entry) => entry.id !== "1.2"),
    };
    for (const category of [{ ...base, checkpoints: [] }, partial]) {
      const scores = scoresOf([category]);
      for (const profile of ["ai_search_visibility", "browser_agent_usability"] as const) {
        expect(scores[profile].score).toBeNull();
        expect(scores[profile].complete).toBe(false);
        expect(scores[profile].unavailable_categories).toEqual(["discovery"]);
      }
    }
  });

  it("duplicate and foreign current checkpoint evidence makes dependent profiles unavailable", () => {
    const [complete] = completeGivenCategories([
      { category: "discovery", checkpoints: [checkpoint("1.1", "pass", 10, 10)] },
    ]);
    const base: TestCategory = complete ?? { category: "discovery", checkpoints: [] };
    const [first] = base.checkpoints;
    const duplicate = { ...base, checkpoints: [...base.checkpoints, first ?? checkpoint("1.1")] };
    const foreign = {
      ...base,
      checkpoints: [...base.checkpoints, checkpoint("5.1", "pass", 10, 10)],
    };
    for (const category of [duplicate, foreign]) {
      const scores = scoresOf([category]);
      for (const profile of ["ai_search_visibility", "browser_agent_usability"] as const) {
        expect(scores[profile].score).toBeNull();
        expect(scores[profile].complete).toBe(false);
        expect(scores[profile].unavailable_categories).toEqual(["discovery"]);
      }
    }
  });

  it("excludes retired checkpoints from current profiles but scores them historically", () => {
    const categories: ReadonlyArray<TestCategory> = [
      {
        category: "structured_data",
        checkpoints: [checkpoint("2.1", "pass", 10, 10), checkpoint("2.5", "fail", 0, 90)],
      },
      {
        category: "semantics",
        checkpoints: [checkpoint("3.8", "fail", 0, 90), checkpoint("3.16", "fail", 0, 90)],
      },
      {
        category: "agent_protocols",
        checkpoints: [
          checkpoint("4.2", "fail", 0, 90),
          checkpoint("4.8", "fail", 0, 90),
          checkpoint("4.error", "fail", 0, 1),
        ],
      },
    ];
    const current = scoresOf(completeGivenCategories(categories));
    const historical = scoresOf(categories, { methodologyVersion: "2026-08-25" });
    expect(current.ai_search_visibility.score).toBeNull();
    expect(current.ai_search_visibility.complete).toBe(false);
    expect([...(current.ai_search_visibility.unavailable_categories ?? [])].sort()).toEqual([
      "semantics",
      "structured_data",
    ]);
    expect(historical.ai_search_visibility.score).toBeLessThan(100);
    expect(historical.ai_search_visibility.applicable_max_score).toBeGreaterThan(10);
    expect(current.api_tool_readiness.score).toBeNull();
    expect(current.api_tool_readiness.complete).toBe(false);
    expect(current.api_tool_readiness.unavailable_categories).toEqual(["agent_protocols"]);
    expect(historical.api_tool_readiness.applicable_max_score).toBe(0);
  });
});

describe("2026-10-22 coverage checkpoints", () => {
  const coverageIds = ["1.15", "4.25", "4.26", "4.27", "4.28", "4.29", "4.30"];

  it("are bonus or informational and never core", () => {
    for (const id of coverageIds) {
      expect(["bonus", "informational"]).toContain(scoreRole(id, methodologyVersion));
      expect(scannerCheckpointIds()).toContain(id);
    }
    expect(scoreRole("4.26", "2026-10-22")).toBe("informational");
    expect(scoreRole("4.27", "2026-10-22")).toBe("informational");
    expect(scoreRole("4.29", "2026-10-22")).toBe("bonus");
  });

  it("are not active in 2026-09-02, so stored reports keep their contract", () => {
    for (const id of coverageIds) {
      expect(isActiveCheckpoint(id, methodologyVersion)).toBe(true);
      expect(isActiveCheckpoint(id, "2026-09-02")).toBe(false);
    }
  });

  it("conditional checks only apply on their detected surfaces", () => {
    expect(checkpointMetadata("4.25")?.surfaces).toEqual(["mcp"]);
    expect(checkpointMetadata("4.27")?.surfaces).toEqual(["commerce"]);
    expect(checkpointMetadata("4.29")?.surfaces).toEqual(["api", "mcp", "commerce", "auth"]);
    expect(checkpointMetadata("4.30", "2026-10-22")?.surfaces).toEqual(["api", "mcp"]);
    expect(checkpointMetadata("4.30")?.surfaces).toEqual(["website"]);
    expect(checkpointMetadata("4.28")?.applicability).toBe("always");
  });

  it("2026-09-02 metadata stays the 2026-09-02 metadata", () => {
    for (const id of ["1.6", "1.9", "4.23", "4.24", "5.7"]) {
      expect(checkpointMetadata(id, "2026-09-02")).toEqual(checkpointMetadata(id, "2026-10-22"));
    }
    expect(checkpointMetadata("1.6", "2026-08-29")?.score_role).toBe("core");
    expect(checkpointMetadata("4.24", "2026-08-29")?.score_role).toBe("core");
  });
});

describe("updates_between/2", () => {
  it("records every revised checkpoint in the 2026-09-02 methodology", () => {
    expect(updatesBetween("2026-08-29", "2026-09-02")).toEqual({
      introduced: [],
      revised: [
        "1.1",
        "1.2",
        "1.6",
        "1.9",
        "1.10",
        "2.3",
        "2.8",
        "2.9",
        "3.2",
        "3.3",
        "3.4",
        "3.7",
        "3.9",
        "3.10",
        "4.23",
        "4.24",
        "5.7",
      ],
      retired: ["2.5", "3.8", "3.16"],
    });
  });

  it("introduces the agentready.org coverage checkpoints in 2026-10-22", () => {
    expect(updatesBetween("2026-09-02", "2026-10-22")).toEqual({
      introduced: ["1.15", "4.25", "4.26", "4.27", "4.28", "4.29", "4.30"],
      revised: [],
      retired: [],
    });
  });

  it("declares scanner measurement revisions in the 2026-08-29 methodology", () => {
    expect(updatesBetween("2026-08-27", "2026-08-29")).toEqual({
      introduced: [],
      revised: ["2.7", "4.9", "4.17"],
      retired: [],
    });
  });

  it("gives no updates for a non-string version", () => {
    expect(updatesBetween(null, "2026-08-29")).toEqual({
      introduced: [],
      revised: [],
      retired: [],
    });
  });
});

describe("checkpoint metadata", () => {
  it("makes editorial freshness and API link discovery bonus evidence", () => {
    for (const id of ["1.6", "1.9", "4.23", "4.24", "5.7"]) {
      expect(checkpointMetadata(id)).toMatchObject({
        evidence_tier: "emerging",
        score_role: "bonus",
      });
    }
    expect(checkpointMetadata("5.7")).toMatchObject({
      profiles: ["api_tool_readiness"],
      surfaces: ["api"],
      applicability: "detected_surface",
    });
    expect(checkpointMetadata("1.6", "2026-08-29")).toMatchObject({
      score_role: "core",
      maturity: "essential",
    });
    expect(checkpointMetadata("1.9", "2026-08-29")).toMatchObject({
      score_role: "core",
      maturity: "recommended",
    });
    expect(checkpointMetadata("5.7", "2026-08-29")).toMatchObject({ surfaces: ["website"] });
  });

  it("resolves versioned score roles and detected-surface applicability", () => {
    const metadata = checkpointMetadata("4.5", "2026-08-24");
    expect(metadata?.score_role).toBe("core");
    expect(metadata?.surfaces).toEqual(["api"]);
    expect(metadata?.applicability).toBe("detected_surface");
    if (metadata !== undefined) {
      expect(isApplicable(metadata, ["website"], "fail")).toBe(false);
      expect(isApplicable(metadata, ["website", "api"], "fail")).toBe(true);
      expect(isApplicable(metadata, ["website", "api"], "skip")).toBe(false);
    }
  });

  it("runtime verification is stable core while AI Catalog remains bonus evidence", () => {
    expect(scoreRole("4.19", "2026-08-24")).toBe("core");
    expect(checkpointMetadata("4.19")?.surfaces).toEqual(["api"]);
    expect(scoreRole("4.20", "2026-08-24")).toBe("core");
    expect(checkpointMetadata("4.20")?.surfaces).toEqual(["mcp"]);
    expect(scoreRole("4.21", "2026-08-24")).toBe("bonus");
  });

  it("every scanner checkpoint has one tier and an explicit profile list", () => {
    expect(Result.isSuccess(validateRegistry())).toBe(true);
    for (const [id, metadata] of checkpoints()) {
      expect(typeof id).toBe("string");
      expect(["standard", "supported", "emerging", "experimental"]).toContain(
        metadata.evidence_tier,
      );
      expect(["essential", "recommended", "emerging"]).toContain(metadata.maturity);
      expect(["core", "bonus", "informational"]).toContain(metadata.score_role);
      expect(["always", "detected_surface"]).toContain(metadata.applicability);
      for (const surface of metadata.surfaces) {
        expect(["website", "api", "auth", "mcp", "commerce"]).toContain(surface);
      }
    }
  });

  it("gives no metadata for an unknown id or an unsupported version", () => {
    expect(checkpointMetadata("9.9")).toBeUndefined();
    expect(checkpointMetadata(9)).toBeUndefined();
    expect(checkpointMetadata("1.1", "2025-01-01")).toBeUndefined();
  });

  it("validate! rejects a registry that breaks the scanner contract", () => {
    const registry = new Map<
      string,
      { readonly evidence_tier: string; readonly profiles: ReadonlyArray<string> }
    >(checkpoints());
    const message = (entries: Parameters<typeof validateRegistry>[0]): string => {
      const outcome = validateRegistry(entries);
      return Result.isFailure(outcome) ? outcome.failure.message : "";
    };
    const removed = new Map(registry);
    removed.delete("1.1");
    expect(message(removed)).toBe("checkpoint registry does not match the scanner contract");
    const extra = new Map(registry);
    extra.set("9.9", registry.get("1.1") ?? removedMetadata);
    expect(message(extra)).toBe("checkpoint registry does not match the scanner contract");
    const swapped = new Map(registry);
    swapped.delete("1.1");
    swapped.set("1.99", registry.get("1.2") ?? removedMetadata);
    expect(message(swapped)).toBe("checkpoint registry does not match the scanner contract");
    expect(
      message(new Map([...registry, ["1.1", { ...removedMetadata, evidence_tier: "rumour" }]])),
    ).toBe("invalid evidence tier for 1.1");
    expect(
      message(new Map([...registry, ["1.1", { ...removedMetadata, profiles: ["nope"] }]])),
    ).toBe("invalid profile mapping for 1.1");
  });

  it("stable policy validation rejects experimental, unknown, and wrong-profile checkpoints", () => {
    expect(isStableEvidenceTier("standard")).toBe(true);
    expect(isStableEvidenceTier("supported")).toBe(true);
    expect(isStableEvidenceTier("emerging")).toBe(true);
    expect(isStableEvidenceTier("experimental")).toBe(false);
    expect(isStableEvidenceTier(1)).toBe(false);
    expect(isStableCheckpoint("1.1", "ai_search_visibility")).toBe(true);
    expect(isStableCheckpoint("4.1", "api_tool_readiness")).toBe(false);
    expect(isStableCheckpoint("3.4", "ai_search_visibility")).toBe(false);
    expect(isStableCheckpoint("unknown", "ai_search_visibility")).toBe(false);
    expect(isStableCheckpoint("1.1", "unknown-profile")).toBe(false);
    expect(isStableCheckpoint("2.5", "ai_search_visibility")).toBe(false);
  });
});

describe("profiles", () => {
  it("labels each profile and reads a stored profile", () => {
    expect(Arr.map(profiles, profileLabel)).toEqual([
      "AI search visibility",
      "Browser agent usability",
      "API and tool readiness",
      "Agentic commerce",
    ]);
    expect(storedProfile({ agentic_commerce: { score: 1 } }, "agentic_commerce")).toEqual({
      score: 1,
    });
    expect(storedProfile({}, "agentic_commerce")).toBeNull();
    expect(storedProfile(null, "agentic_commerce")).toBeNull();
  });
});

describe("scanner checkpoint contract", () => {
  it("accepts the exact current contract and a checker failure", () => {
    const [complete] = completeGivenCategories([{ category: "security", checkpoints: [] }]);
    const ids = Arr.map(complete?.checkpoints ?? [], (entry) => entry.id);
    expect(isExactScannerCheckpointContract("security", ids, methodologyVersion)).toBe(true);
    expect(isExactScannerCheckpointContract("security", ["5.error"], methodologyVersion)).toBe(
      true,
    );
    expect(isExactScannerCheckpointContract("security", ["5.1"], methodologyVersion)).toBe(false);
    expect(isExactScannerCheckpointContract("security", ["5.1"], "2026-08-24")).toBe(true);
    const [first, ...rest] = ids;
    expect(
      isExactScannerCheckpointContract("security", [...rest, first, first], methodologyVersion),
    ).toBe(false);
    expect(isExactScannerCheckpointContract("security", [...rest, "1.1"], methodologyVersion)).toBe(
      false,
    );
  });

  it("reports duplicate and foreign ids in a sorted order", () => {
    expect(
      scannerCheckpointContractDiagnostics(
        "security",
        ["5.3", "1.1", "5.3", "5.1", "5.1"],
        methodologyVersion,
      ),
    ).toEqual([
      { category: "security", checkpoint_id: "1.1", reason: "checkpoint_category_mismatch" },
      { category: "security", checkpoint_id: "5.1", reason: "duplicate_checkpoint_id" },
      { category: "security", checkpoint_id: "5.3", reason: "duplicate_checkpoint_id" },
    ]);
    expect(
      scannerCheckpointContractDiagnostics("security", ["1.1", "5.error"], methodologyVersion),
    ).toEqual([]);
    expect(scannerCheckpointContractDiagnostics("security", ["1.1"], "2026-08-24")).toEqual([]);
  });
});
