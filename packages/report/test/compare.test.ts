/**
 * Port of `diff_test.exs`, `comparison_test.exs`, `result_presenter_test.exs`,
 * the report cases of `score_validity_regression_test.exs` and the
 * checkpoint queries of the agent surfaces.
 */
import { describe, expect, it } from "@effect/vitest";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  checkpointStats,
  getCheckpoint,
  listCheckpoints,
  methodologyDocument,
} from "../src/checkpoint-query.ts";
import { buildComparison, compareScans } from "../src/diff.ts";
import { renderMarkdown } from "../src/markdown.ts";
import { type PresentableReport, present } from "../src/presenter.ts";
import { ReportV3 } from "../src/schema.ts";
import type { StoredCheckpoint, StoredScan } from "../src/stored-scan.ts";
import { jsonText } from "../src/text.ts";
import { builder, catalog } from "./support/builder.ts";
import { category, checkpoint, completeCurrentScan, reportScan, v3 } from "./support/scans.ts";

const diffScan = (
  version: string | null,
  score: number | null,
  status: StoredCheckpoint["status"],
): StoredScan =>
  reportScan({
    methodology_version: version,
    overall_score: score,
    letter_grade: score === null ? null : "C",
    score_components: null,
    categories: [
      category({
        category: "discovery",
        score: status === "pass" ? 10 : 0,
        max_score: 10,
        checkpoints: [
          checkpoint({
            checkpoint_id: "1.1",
            name: "robots.txt",
            status,
            score: status === "pass" ? 10 : 0,
            max_score: 10,
          }),
        ],
      }),
    ],
  });

const at = (scan: StoredScan, domain = "example.com") => ({ scan, domain });
const compare = (left: StoredScan, right: StoredScan) => compareScans(builder, at(left), at(right));

const withInapplicableProtocols = (scan: StoredScan): StoredScan => ({
  ...scan,
  categories: [
    category({
      category: "agent_protocols",
      weight: 15,
      checkpoints: [checkpoint({ checkpoint_id: "4.1", name: "WebMCP" })],
    }),
    ...scan.categories,
  ],
});

describe("diff", () => {
  it("does not compare scans of two methodology versions", () => {
    expect(
      compare(diffScan("2026-08-24", 60, "fail"), diffScan("future-methodology", 80, "pass")),
    ).toEqual({ comparable: false, reason: "methodology_changed" });
  });

  it("does not compare unversioned scans", () => {
    expect(compare(diffScan(null, 60, "fail"), diffScan(null, 80, "pass"))).toEqual({
      comparable: false,
      reason: "methodology_unavailable",
    });
  });

  it("gives score and checkpoint deltas for scans of one methodology version", () => {
    expect(
      compare(diffScan("2026-08-24", 60, "fail"), diffScan("2026-08-24", 80, "pass")),
    ).toMatchObject({
      comparable: true,
      methodology_version: "2026-08-24",
      overall_score_delta: 20,
      category_deltas: [{ id: "discovery", before: 0, after: 100, delta: 100 }],
      checkpoint_changes: [{ id: "1.1", before: "fail", after: "pass" }],
    });
  });

  it("keeps scans comparable with a category without applicable checkpoints", () => {
    expect(
      compare(
        withInapplicableProtocols(diffScan("2026-08-24", 60, "fail")),
        withInapplicableProtocols(diffScan("2026-08-24", 80, "pass")),
      ),
    ).toMatchObject({
      comparable: true,
      overall_score_delta: 20,
      category_deltas: [
        { id: "agent_protocols", before: 0, after: 0, delta: 0 },
        { id: "discovery", delta: 100 },
      ],
    });
  });

  it("does not compare scans with an unavailable headline", () => {
    expect(
      compare(diffScan(methodologyVersion, 60, "pass"), diffScan(methodologyVersion, null, "fail")),
    ).toEqual({ comparable: false, reason: "score_unavailable" });
  });

  it("never turns missing category evidence into a zero delta", () => {
    expect(
      compare(diffScan(methodologyVersion, 60, "pass"), {
        ...diffScan(methodologyVersion, 60, "pass"),
        categories: [],
      }),
    ).toEqual({
      comparable: false,
      reason: "score_unavailable",
    });
  });

  it("never turns missing checkpoint evidence into a zero delta", () => {
    const left = diffScan(methodologyVersion, 60, "pass");
    const right = {
      ...left,
      categories: Arr.map(left.categories, (entry) => ({ ...entry, checkpoints: [] })),
    };
    expect(compare(left, right)).toEqual({ comparable: false, reason: "score_unavailable" });
  });

  it("reports missing evidence under a historical version", () => {
    const left = diffScan("2026-08-25", 60, "pass");
    expect(compare(left, { ...left, categories: [] })).toEqual({
      comparable: false,
      reason: "evidence_unavailable",
    });
  });
});

const comparisonScan = (
  score: number | null,
  grade: string | null,
  categoryScore: number,
  status: StoredCheckpoint["status"],
  checkpointScore: number,
): StoredScan =>
  reportScan({
    overall_score: score,
    letter_grade: grade,
    methodology_version: "2026-08-25",
    score_components: null,
    categories: [
      category({
        category: "discovery",
        score: categoryScore,
        max_score: 100,
        checkpoints: [checkpoint({ checkpoint_id: "1.1", status, score: checkpointScore })],
      }),
    ],
  });

describe("comparison", () => {
  it("builds a stable methodology-safe comparison", () => {
    const comparison = buildComparison(
      builder,
      at(comparisonScan(82, "A", 75, "partial", 5), "left.example.com"),
      at(comparisonScan(67, "C", 50, "fail", 0), "right.example.com"),
    );
    expect(comparison).toEqual({
      state: "ready",
      left: {
        domain: "left.example.com",
        overall_score: 82,
        letter_grade: "A",
        methodology_version: "2026-08-25",
      },
      right: {
        domain: "right.example.com",
        overall_score: 67,
        letter_grade: "C",
        methodology_version: "2026-08-25",
      },
      winner: "left",
      score_gap: 15,
      comparable: true,
      methodology_version: "2026-08-25",
      category_deltas: [{ id: "discovery", left: 75, right: 50, delta: -25 }],
      checkpoint_changes: [{ id: "1.1", left: "partial", right: "fail", score_delta: -5 }],
    });
  });

  it("refuses a numeric comparison across methodology versions", () => {
    const comparison = buildComparison(
      builder,
      at(comparisonScan(82, "A", 75, "partial", 5), "left.example.com"),
      at(
        { ...comparisonScan(90, "A", 90, "pass", 10), methodology_version: "2027-01-01" },
        "right.example.com",
      ),
    );
    expect(comparison).toMatchObject({
      state: "ready",
      comparable: false,
      reason: "methodology_changed",
    });
    expect(comparison).not.toHaveProperty("winner");
    expect(comparison).not.toHaveProperty("score_gap");
  });

  it("gives one stable reason when the detailed evidence is incomplete", () => {
    const comparison = buildComparison(
      builder,
      at(comparisonScan(82, "A", 75, "partial", 5), "left.example.com"),
      at({ ...comparisonScan(82, "A", 75, "partial", 5), categories: [] }, "right.example.com"),
    );
    expect(comparison).toMatchObject({ comparable: false, reason: "evidence_unavailable" });
    expect(comparison).not.toHaveProperty("category_deltas");
  });

  it("refuses to compare unavailable score evidence", () => {
    const comparison = buildComparison(
      builder,
      at(comparisonScan(82, "A", 75, "partial", 5), "left.example.com"),
      at(comparisonScan(null, null, 50, "fail", 0), "right.example.com"),
    );
    expect(comparison).toMatchObject({
      comparable: false,
      reason: "score_unavailable",
      right: { overall_score: null, letter_grade: null },
    });
    expect(comparison).not.toHaveProperty("winner");
  });
});

/** The presenter accepts the partial maps of the Elixir tests. */
const report = (value: PresentableReport): PresentableReport => value;

describe("result presenter", () => {
  it("derives applicability-safe rankings and actions from a public report", () => {
    const input = report({
      categories: [
        {
          id: "discovery",
          percentage: 90,
          applicable: true,
          applicable_score: 5,
          applicable_max_score: 10,
        },
        {
          id: "structured_data",
          percentage: 20,
          applicable: true,
          applicable_score: 8,
          applicable_max_score: 10,
        },
        {
          id: "security",
          percentage: 100,
          applicable: false,
          applicable_score: 0,
          applicable_max_score: 0,
        },
      ],
      issues: [
        {
          id: "2.1",
          priority: "medium",
          score_impact: { score_delta: 16, exact_score_delta: 15.3846 },
        },
        {
          id: "1.1",
          priority: "high",
          score_impact: { score_delta: 5, exact_score_delta: 4.6154 },
        },
        { id: "4.9", priority: "high", score_impact: { score_delta: 0, exact_score_delta: 0 } },
      ],
    });
    const view = present(input);
    expect(view.report).toBe(input);
    expect(view.strongest_category?.id).toBe("structured_data");
    expect(view.weakest_category?.id).toBe("discovery");
    expect(Arr.map(view.actions, (action) => action.id)).toEqual(["2.1", "1.1"]);
  });

  it("applies the view visibility policy before the rankings", () => {
    const view = present(
      report({
        categories: [
          {
            id: "discovery",
            percentage: 80,
            applicable: true,
            applicable_score: 8,
            applicable_max_score: 10,
          },
          {
            id: "agent_protocols",
            percentage: 0,
            applicable: false,
            applicable_score: 0,
            applicable_max_score: 0,
          },
        ],
        issues: [],
      }),
      { visibleCategoryIds: ["agent_protocols"], includeNonApplicable: true },
    );
    expect(view.strongest_category?.id).toBe("agent_protocols");
    expect(view.weakest_category?.id).toBe("agent_protocols");
  });

  it("keeps hidden categories out of remediation and surface statistics", () => {
    const view = present(
      report({
        categories: [
          {
            id: "discovery",
            label: "Frozen discovery label",
            applicable: false,
            applicable_score: 0,
            applicable_max_score: 0,
            checkpoints: [{ id: "1.1", status: "fail", score_role: "core", applicable: false }],
          },
          {
            id: "agent_protocols",
            label: "Frozen WebMCP label",
            applicable: true,
            applicable_score: 0,
            applicable_max_score: 10,
            checkpoints: [{ id: "4.1", status: "pass", score_role: "core", applicable: true }],
          },
        ],
        issues: [],
      }),
      { visibleCategoryIds: ["agent_protocols"], includeNonApplicable: true },
    );
    expect(view.failing_categories).toEqual([]);
    expect(view.stats).toMatchObject({ passed: 1, failed: 0, skipped: 0 });
  });

  it("counts skipped core checks of non-applicable categories on the full surface", () => {
    const view = present(
      report({
        categories: [
          {
            id: "security",
            label: "Frozen security label",
            applicable: false,
            applicable_score: 0,
            applicable_max_score: 0,
            checkpoints: [{ id: "5.1", status: "skip", score_role: "core", applicable: false }],
          },
        ],
        issues: [],
      }),
    );
    expect(view.stats.skipped).toBe(1);
  });

  it("returns render-ready categories, quick wins, roles, ordering and applicability", () => {
    const view = present(
      report({
        categories: [
          {
            id: "discovery",
            label: "Discovery",
            percentage: 50,
            applicable: true,
            applicable_score: 5,
            applicable_max_score: 10,
            checkpoints: [
              {
                id: "1.1",
                name: "Robots",
                status: "fail",
                score: 0,
                max_score: 10,
                evidence_tier: "standard",
                score_role: "core",
                applicable: true,
              },
            ],
          },
        ],
        issues: [
          {
            id: "1.1",
            category: "discovery",
            score_impact: { score_delta: 10, exact_score_delta: 10 },
          },
        ],
      }),
    );
    expect(view.categories).toMatchObject([
      { category: "discovery", checkpoints: [{ status: "fail" }] },
    ]);
    expect(view.quick_wins).toMatchObject([{ id: "1.1", category: "discovery", potential: 10 }]);
    expect(view.roles).toEqual({ core: ["1.1"], bonus: [], informational: [] });
    expect(view.ordering).toEqual({ categories: ["discovery"], checkpoints: ["1.1"] });
    expect(view.applicability).toEqual({
      categories: { discovery: true },
      checkpoints: { "discovery/1.1": true },
    });
    expect(view.stats.failed).toBe(1);
    expect(view.failing_categories).toEqual([["discovery", "Discovery"]]);
  });

  it("does not require score impact fields for stable v1 actions", () => {
    expect(
      present(report({ categories: [], issues: [{ id: "1.1", status: "fail" }] })).actions,
    ).toEqual([]);
  });

  it("does not rank unavailable categories as strongest or weakest", () => {
    const view = present(
      report({
        categories: [
          {
            id: "discovery",
            label: "Discovery",
            percentage: null,
            applicable_score: null,
            applicable_max_score: 100,
            applicable: true,
            available: false,
            completeness: "incomplete",
            checkpoints: [{ id: "2.5", status: "fail", score_role: "core", applicable: false }],
          },
          {
            id: "security",
            label: "Security",
            percentage: 80,
            applicable_score: 80,
            applicable_max_score: 100,
            applicable: true,
            available: true,
            completeness: "complete",
            checkpoints: [],
          },
        ],
        issues: [
          {
            id: "2.5",
            category: "discovery",
            score_impact: { score_delta: 100, exact_score_delta: 100 },
          },
        ],
      }),
    );
    expect(view.strongest_category?.id).toBe("security");
    expect(view.weakest_category?.id).toBe("security");
    expect(view.stats).toMatchObject({
      best_label: "Security",
      worst_label: "Security",
      failed: 0,
    });
    expect(view.failing_categories).toEqual([]);
    expect(view.actions).toEqual([]);
    expect(view.quick_wins).toEqual([]);
  });
});

describe("score validity", () => {
  it("keeps a crashed scored checker unavailable in every public output", () => {
    const complete = completeCurrentScan({
      overall_score: null,
      letter_grade: null,
      surface_classification: { surfaces: ["website", "api", "commerce"] },
      score_components: {
        stable_core: { score: null, complete: false, failed_categories: ["security"] },
      },
    });
    const scan: StoredScan = {
      ...complete,
      categories: Arr.map(complete.categories, (entry) =>
        entry.category === "security"
          ? {
              ...entry,
              score: 0,
              max_score: 100,
              checkpoints: [
                checkpoint({
                  checkpoint_id: "5.error",
                  status: "fail",
                  max_score: 1,
                  score_role: "informational",
                }),
              ],
            }
          : entry,
      ),
    };
    const assertUnavailableSecurity = (value: ReportV3): void => {
      expect(value.overall_score).toBeNull();
      expect(value.letter_grade).toBeNull();
      expect(value.score_context.completeness).toBe("incomplete");
      const security = Arr.findFirst(value.categories, (entry) => entry.id === "security");
      expect(security).toMatchObject({
        value: {
          score: null,
          percentage: null,
          grade: null,
          available: false,
          completeness: "incomplete",
        },
      });
      expect(value.issues).toEqual([]);
    };
    const fresh = v3(scan);
    assertUnavailableSecurity(fresh);
    const wire = Result.getOrThrow(
      Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(jsonText(fresh)),
    );
    expect(
      Result.isSuccess(Schema.decodeUnknownResult(ReportV3)(wire, { onExcessProperty: "error" })),
    ).toBe(true);
    const stored = {
      ...scan,
      public_snapshot: Result.getOrThrow(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          jsonText(Result.getOrThrow(builder.snapshotBundle(scan, "example.com"))),
        ),
      ),
    };
    assertUnavailableSecurity(Result.getOrThrow(builder.buildV3(stored, "example.com")));
    const markdown = renderMarkdown(fresh);
    expect(markdown).toContain("### Security & Trust\n\n- Core score: Unavailable");
    expect(markdown).not.toContain("### Security & Trust\n\n- Core score: 0/100");
    expect(Result.getOrThrow(builder.canonicalScanProjection(scan, "example.com"))).toMatchObject({
      overall_score: null,
      letter_grade: null,
    });
  });
});

describe("checkpoint queries", () => {
  it("lists definitions with filters and aggregates", () => {
    const list = Result.getOrThrow(
      listCheckpoints(catalog, { stage: "find", include_retired: false }),
    );
    expect(list.methodology_version).toBe(currentMethodologyVersion);
    expect(list.count).toBe(list.checkpoints.length);
    expect(
      Arr.every(
        list.checkpoints,
        (definition) => definition.stage === "find" && definition.aggregate === null,
      ),
    ).toBe(true);
  });

  it("gets one definition by legacy id and fills a valid domain", () => {
    const robots = Result.getOrThrow(getCheckpoint(catalog, { id: "1.1", domain: "Example.COM" }));
    expect(robots.id).toBe("ia.robots-txt");
    expect(robots.verify.command).toBe("curl -sf https://example.com/robots.txt");
  });

  it("refuses a domain that is not a bare hostname and an unknown id", () => {
    expect(getCheckpoint(catalog, { id: "1.1", domain: "x.com; rm -rf ~" })).toMatchObject({
      _tag: "Failure",
      failure: { reason: "invalid_argument" },
    });
    expect(getCheckpoint(catalog, {})).toMatchObject({
      failure: { reason: "invalid_argument", message: "id is required" },
    });
    const missing = getCheckpoint(catalog, { id: `9.9${Str.repeat(500)("x")}` });
    expect(missing).toMatchObject({ failure: { reason: "not_found" } });
    expect(Result.isFailure(missing) ? missing.failure.message.length : 0).toBeLessThan(220);
  });

  it("names the version that does not have a checkpoint", () => {
    expect(getCheckpoint(catalog, { id: "ia.soft-404", version: "2026-08-24" })).toMatchObject({
      failure: {
        reason: "not_found",
        message: 'The checkpoint "ia.soft-404" is not part of version 2026-08-24.',
      },
    });
  });

  it("refuses a version that is not a string", () => {
    expect(getCheckpoint(catalog, { id: "1.1", version: ["2026-10-30"] })).toMatchObject({
      failure: { reason: "invalid_argument" },
    });
  });

  it("refuses an unknown version and an unknown document", () => {
    expect(listCheckpoints(catalog, { version: "1999-01-01" })).toMatchObject({
      failure: { reason: "invalid_argument" },
    });
    expect(methodologyDocument(catalog, { document: "secrets" })).toMatchObject({
      failure: { reason: "invalid_argument" },
    });
    expect(Result.isSuccess(methodologyDocument(catalog, { document: "changelog" }))).toBe(true);
    expect(Result.isSuccess(methodologyDocument(catalog, {}))).toBe(true);
  });

  it("gives the aggregate rates of one checkpoint", () => {
    expect(Result.getOrThrow(checkpointStats(catalog, { id: "1.1" }))).toMatchObject({
      benchmark_version: null,
      source_url: null,
      checkpoints: [{ checkpoint_id: "ia.robots-txt", legacy_id: "1.1", aggregate: null }],
    });
  });
});
