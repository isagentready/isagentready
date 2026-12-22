/** Decisions that the mutation sample showed without a test. */
import { describe, expect, it } from "@effect/vitest";
import { listOf } from "@isagentready/scanner/fields";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { listCheckpoints, methodologyDocument } from "../src/checkpoint-query.ts";
import { buildComparison, compareScans } from "../src/diff.ts";
import { toOpenApi } from "../src/json-schema.ts";
import { present } from "../src/presenter.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { jsonText } from "../src/text.ts";
import { fieldOf, fieldsOf } from "../src/values.ts";
import { builder, catalog } from "./support/builder.ts";
import { category, checkpoint, completeCurrentScan, reportScan, v3 } from "./support/scans.ts";

const wire = (value: unknown): unknown =>
  Result.getOrThrow(Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(jsonText(value)));
const bundleOf = (scan: StoredScan): unknown =>
  wire(Result.getOrThrow(builder.snapshotBundle(scan, "example.com")));
const storedV3 = (scan: StoredScan, locale = "en"): Record<string, unknown> =>
  fieldsOf(fieldOf(fieldOf(fieldOf(bundleOf(scan), "reports"), locale), "3"));
const snapshotV3 = (scan: StoredScan) => Result.getOrThrow(builder.buildV3(scan, "example.com"));

describe("report decisions", () => {
  it("drops a reference that is empty after trimming", () => {
    const base = reportScan();
    const scan = reportScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({
          ...row,
          references: ["   ", { url: "  " }],
        })),
      })),
    });
    expect(v3(scan).categories[0]?.checkpoints[0]?.references).toEqual([]);
  });

  it("keeps an empty checkpoint name empty", () => {
    const base = reportScan();
    const scan = reportScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({ ...row, name: "" })),
      })),
    });
    expect(v3(scan).categories[0]?.checkpoints[0]?.name).toBe("");
  });

  it("drops a measured coverage without integer points", () => {
    const report = v3(
      reportScan({
        score_components: {
          stable_core: {
            score: 70,
            measured_coverage: { earned_points: null, applicable_points: 9 },
          },
        },
      }),
    );
    expect(report.score_breakdown.stable_core).not.toHaveProperty("measured_coverage");
  });

  it("marks a current scan without a completeness flag and without a score as incomplete", () => {
    const report = v3(
      reportScan({
        methodology_version: methodologyVersion,
        overall_score: null,
        letter_grade: null,
        score_components: {},
      }),
    );
    expect(report.score_context.completeness).toBe("incomplete");
  });

  it("orders issues with equal impact by priority before id", () => {
    const scan = reportScan({
      categories: [
        category({
          category: "discovery",
          max_score: 20,
          checkpoints: [
            checkpoint({
              checkpoint_id: "1.1",
              status: "partial",
              max_score: 10,
              score_role: "bonus",
            }),
            checkpoint({
              checkpoint_id: "1.2",
              status: "fail",
              max_score: 10,
              score_role: "bonus",
            }),
          ],
        }),
      ],
    });
    expect(Arr.map(v3(scan, "example.com").issues, (issue) => issue.id)).toEqual(["1.2", "1.1"]);
  });

  it("sorts contract diagnostics by category, then by checkpoint id", () => {
    const complete = completeCurrentScan();
    const scan: StoredScan = {
      ...complete,
      categories: Arr.map(complete.categories, (entry) =>
        entry.category === "security" || entry.category === "discovery"
          ? { ...entry, checkpoints: [...entry.checkpoints, ...Arr.take(entry.checkpoints, 1)] }
          : entry,
      ),
    };
    const categories = Arr.map(
      v3(scan).score_breakdown.stable_core.invalid_checkpoints ?? [],
      (entry) => fieldOf(entry, "category"),
    );
    expect(categories).toEqual(["discovery", "security"]);
  });

  it("sorts stored and computed contract diagnostics together", () => {
    const complete = completeCurrentScan({
      score_components: {
        stable_core: {
          score: null,
          complete: false,
          invalid_checkpoints: [
            { category: "semantics", checkpoint_id: "3.1", reason: "duplicate_checkpoint_id" },
          ],
        },
      },
    });
    const scan: StoredScan = {
      ...complete,
      categories: Arr.map(complete.categories, (entry) =>
        entry.category === "security" || entry.category === "discovery"
          ? { ...entry, checkpoints: [...entry.checkpoints, ...Arr.take(entry.checkpoints, 1)] }
          : entry,
      ),
    };
    const categories = Arr.map(
      v3(scan).score_breakdown.stable_core.invalid_checkpoints ?? [],
      (entry) => fieldOf(entry, "category"),
    );
    expect(categories).toEqual(["discovery", "security", "semantics"]);
  });

  it("marks a historical scan with a false completeness flag as incomplete", () => {
    const report = v3(
      reportScan({ score_components: { stable_core: { score: 70, complete: false } } }),
    );
    expect(report.score_context.completeness).toBe("incomplete");
    expect(report.issues).toEqual([]);
  });

  it("makes a stored category unavailable when the stored component names it", () => {
    const scan = reportScan();
    const stored = storedV3(scan);
    const breakdown = fieldsOf(fieldOf(stored, "score_breakdown"));
    const report = snapshotV3({
      ...scan,
      public_snapshot: {
        version: "1",
        reports: {
          en: {
            "3": {
              ...stored,
              score_breakdown: {
                ...breakdown,
                stable_core: {
                  ...fieldsOf(fieldOf(breakdown, "stable_core")),
                  failed_categories: ["discovery"],
                },
              },
            },
          },
        },
      },
    });
    expect(report.categories[0]).toMatchObject({
      id: "discovery",
      available: false,
      completeness: "incomplete",
    });
    expect(report.overall_score).toBeNull();
  });

  it("makes a stored current report with a category outside the scored list unavailable", () => {
    const complete = completeCurrentScan();
    const stored = storedV3(complete);
    const categories = Arr.map(listOf(fieldOf(stored, "categories")), fieldsOf);
    const report = snapshotV3({
      ...complete,
      public_snapshot: {
        version: "1",
        reports: {
          en: {
            "3": {
              ...stored,
              categories: [...categories, { ...categories[0], id: "training_exposure" }],
            },
          },
        },
      },
    });
    expect(report.overall_score).toBeNull();
  });

  it("takes the score context of a stored current report from the scan when the scan has a completeness flag", () => {
    const scan = reportScan({
      methodology_version: methodologyVersion,
      score_components: { stable_core: { score: 70, complete: true } },
    });
    const stored = storedV3(scan);
    const { score_context: _context, ...withoutContext } = stored;
    const report = snapshotV3({
      ...scan,
      public_snapshot: { version: "1", reports: { en: { "3": withoutContext } } },
    });
    expect(report.score_context.scope).toBe("applicable_stable_web_signals");
  });

  it("names the methodology of the scan when a stored legacy report has none", () => {
    const scan = reportScan();
    const { score_context: _context, methodology_version: _version, ...stored } = storedV3(scan);
    const report = snapshotV3({
      ...scan,
      public_snapshot: {
        version: "1",
        reports: { en: { "3": { ...stored, methodology_version: "2026-08-24" } } },
      },
    });
    expect(report.score_context).toMatchObject({
      scope: "legacy_methodology_score",
      methodology_version: "2026-08-24",
    });
  });

  it("translates the recommendation of a stored issue again", () => {
    const base = reportScan();
    const english = "Add a Sitemap: directive for this sitemap to robots.txt.";
    const scan = reportScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({ ...row, recommendation: english })),
      })),
    });
    const stored = storedV3(scan, "nl");
    const issues = Arr.map(listOf(fieldOf(stored, "issues")), (issue) => ({
      ...fieldsOf(issue),
      recommendation: "stale",
    }));
    const report = Result.getOrThrow(
      builder.buildV3(
        {
          ...scan,
          public_snapshot: { version: "1", reports: { nl: { "3": { ...stored, issues } } } },
        },
        "example.com",
        { locale: "nl" },
      ),
    );
    expect(report.issues[0]?.recommendation).not.toBe("stale");
    expect(report.issues[0]?.recommendation).toBe(
      report.categories[0]?.checkpoints[0]?.recommendation,
    );
  });
});

describe("diff and comparison decisions", () => {
  const scored = (score: number, version = "2026-08-25"): StoredScan =>
    reportScan({
      methodology_version: version,
      overall_score: score,
      letter_grade: "C",
      score_components: null,
    });

  it("does not compare a stored score that is not an integer", () => {
    expect(
      compareScans(
        builder,
        { scan: scored(70.5), domain: "a.example" },
        { scan: scored(70), domain: "b.example" },
      ),
    ).toEqual({
      comparable: false,
      reason: "score_unavailable",
    });
    expect(
      compareScans(
        builder,
        { scan: scored(70), domain: "a.example" },
        { scan: scored(70.5), domain: "b.example" },
      ),
    ).toEqual({
      comparable: false,
      reason: "score_unavailable",
    });
  });

  it("gives a tie for two equal scores", () => {
    expect(
      buildComparison(
        builder,
        { scan: scored(70), domain: "a.example" },
        { scan: scored(70), domain: "b.example" },
      ),
    ).toMatchObject({
      comparable: true,
      winner: "tie",
      score_gap: 0,
    });
  });
});

describe("presenter decisions", () => {
  it("copies the stored fields that the report does not carry", () => {
    const scan = reportScan({
      categories: [
        category({
          category: "discovery",
          max_score: 10,
          checkpoints: [
            checkpoint({
              checkpoint_id: "1.1",
              status: "fail",
              max_score: 10,
              profile_applicability: ["ai_search_visibility"],
              details_bindings: { url: "https://example.com" },
              recommendation_bindings: { header: "X-Robots-Tag" },
              code_example: "User-agent: *",
            }),
          ],
        }),
      ],
    });
    const view = present(v3(scan), { sourceCategories: scan.categories });
    expect(view.categories[0]?.checkpoints[0]).toMatchObject({
      profile_applicability: ["ai_search_visibility"],
      details_bindings: { url: "https://example.com" },
      recommendation_bindings: { header: "X-Robots-Tag" },
      code_example: "User-agent: *",
    });
    expect(present(v3(scan)).categories[0]?.checkpoints[0]).toMatchObject({
      profile_applicability: [],
      code_example: null,
    });
  });

  it("maps an unknown evidence tier to null", () => {
    const view = present({
      categories: [{ id: "discovery", checkpoints: [{ id: "1.1", evidence_tier: "folklore" }] }],
      issues: [],
    });
    expect(view.categories[0]?.checkpoints[0]?.evidence_tier).toBeNull();
  });

  it("ranks by the stored percentage without applicable totals, and keeps the first of a tie", () => {
    const view = present({
      categories: [
        { id: "discovery", label: "A", percentage: 40 },
        { id: "security", label: "B", percentage: 40 },
        { id: "semantics", label: "C", percentage: 90 },
      ],
      issues: [],
    });
    expect(view.strongest_category?.id).toBe("semantics");
    expect(view.weakest_category?.id).toBe("discovery");
  });
});

describe("schema and query decisions", () => {
  it("keeps a type list with two types besides null", () => {
    expect(toOpenApi({ type: ["string", "integer", "null"] })).toEqual({
      type: ["string", "integer", "null"],
    });
  });

  it("keeps null in the enum of a nullable OpenAPI schema, as the last value (#372)", () => {
    expect(toOpenApi({ type: ["string", "null"], enum: [null, "a", "b"] })).toEqual({
      type: "string",
      nullable: true,
      enum: ["a", "b", null],
    });
  });

  it("is not nullable when the enum excludes null", () => {
    expect(toOpenApi({ type: ["string", "null"], enum: ["a"] })).toEqual({
      type: "string",
      nullable: false,
      enum: ["a"],
    });
  });

  it("applies each string list filter and the retired flag", () => {
    const all = Result.getOrThrow(listCheckpoints(catalog, {})).count;
    for (const filter of [
      { strength: "MUST" },
      { category: "security" },
      { ar: "AR-FIND-01" },
      { stage: "act" },
    ]) {
      const count = Result.getOrThrow(listCheckpoints(catalog, filter)).count;
      expect(count, jsonText(filter)).toBeGreaterThan(0);
      expect(count, jsonText(filter)).toBeLessThan(all);
    }
    expect(
      Result.getOrThrow(listCheckpoints(catalog, { include_retired: true })).count,
    ).toBeGreaterThan(all);
  });

  it("gives the scoring document and names the document in the error", () => {
    expect(
      fieldOf(
        Result.getOrThrow(methodologyDocument(catalog, { document: "scoring" })),
        "category_weights",
      ),
    ).not.toBeNull();
    const failed = methodologyDocument(catalog, { document: "secrets" });
    expect(Result.isFailure(failed) ? failed.failure.message : "").toBe(
      'document must be spec, scoring or changelog, not "secrets".',
    );
  });
});
