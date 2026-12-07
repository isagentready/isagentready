/** Port of `test/isagentready/scanning/public_report_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { jsonSchemaDocument } from "../src/json-schema.ts";
import { present } from "../src/presenter.ts";
import { ReportV2, ReportV3 } from "../src/schema.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { jsonText } from "../src/text.ts";
import { fieldOf, fieldsOf } from "../src/values.ts";
import { listOf } from "@isagentready/scanner/fields";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { builder, catalogTextsFor } from "./support/builder.ts";
import { category, checkpoint, completeCurrentScan, reportScan, v3 } from "./support/scans.ts";

const v2 = (scan: StoredScan, locale: "en" | "nl" = "en") =>
  Result.getOrThrow(builder.buildV2(scan, "example.com", { locale }));
const snapshotV2 = (scan: StoredScan) => Result.getOrThrow(builder.buildV2(scan, "example.com"));
const snapshotV3 = (scan: StoredScan, locale: "en" | "nl" = "en") =>
  Result.getOrThrow(builder.buildV3(scan, "example.com", { locale }));
const bundle = (scan: StoredScan) => Result.getOrThrow(builder.snapshotBundle(scan, "example.com"));
const wire = (value: unknown): unknown =>
  Result.getOrThrow(Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(jsonText(value)));
const strictly = { onExcessProperty: "error" } as const;

const expectUnavailableHeadline = (report: ReturnType<typeof v3>): void => {
  expect(report.overall_score).toBeNull();
  expect(report.letter_grade).toBeNull();
  expect(report.score_context.completeness).toBe("incomplete");
  expect(report.score_breakdown.stable_core.score).toBeNull();
  expect(report.score_breakdown.stable_core.letter_grade).toBeNull();
  expect(report.issues).toEqual([]);
};

describe("build v2", () => {
  it("returns one presentation-ready report", () => {
    const report = v2(reportScan());
    expect(report?.schema_version).toBe("2");
    expect(report?.report_url).toBe("/en/scan/example.com");
    expect(report?.snapshot_url).toBe(
      "/en/scan/example.com/snapshots/11111111-1111-4111-8111-111111111111",
    );
    expect(report?.issues).toMatchObject([{ id: "1.1", priority: "high" }]);
    expect(report?.browser_journeys).toEqual({ included_in_score: false, evidence: [] });
    expect(report?.score_breakdown.stable_core.score).toBe(70);
    expect(report?.score_breakdown.emerging.applicable).toBe(false);
    expect(report?.surfaces.detected).toEqual(["website", "api"]);
  });

  it("does not project non-applicable core failures as issues or score opportunities", () => {
    const scan = reportScan({
      surface_classification: { surfaces: ["website"] },
      categories: [
        category({
          category: "agent_protocols",
          max_score: 10,
          weight: 15,
          checkpoints: [
            checkpoint({
              checkpoint_id: "4.5",
              status: "fail",
              max_score: 10,
              score_role: "core",
              surface_applicability: ["api"],
            }),
          ],
        }),
      ],
    });
    const report = v2(scan);
    expect(report?.issues).toEqual([]);
    expect(report?.categories).toMatchObject([
      {
        id: "agent_protocols",
        applicable: false,
        percentage: 0,
        applicable_max_score: 0,
        checkpoints: [{ id: "4.5", applicable: false }],
      },
    ]);
  });

  it("treats legacy checkpoints without a score role as score-impacting", () => {
    const base = reportScan();
    const scan = reportScan({
      methodology_version: null,
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({ ...row, score_role: null })),
      })),
    });
    const report = v2(scan);
    expect(report?.categories).toMatchObject([{ applicable: true, applicable_max_score: 10 }]);
    expect(report?.issues).toMatchObject([{ id: "1.1", potential_gain: 10 }]);
  });

  it("projects explicit maturity buckets and only durable access blockers", () => {
    const base = reportScan();
    const scan = reportScan({
      waf_info: { detected: true, provider: "Fixture WAF" },
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: [
          ...entry.checkpoints,
          checkpoint({
            checkpoint_id: "2.5",
            status: "partial",
            max_score: 10,
            score_role: "core",
          }),
          checkpoint({ checkpoint_id: "1.4", status: "fail", max_score: 10, score_role: "bonus" }),
        ],
      })),
    });
    const report = v2(scan);
    const issue = (id: string) => Arr.findFirst(report?.issues ?? [], (entry) => entry.id === id);
    expect(issue("1.1")).toMatchObject({
      value: { maturity: "essential", access_blocker: false, potential_gain: 10 },
    });
    expect(issue("2.5")).toMatchObject({ value: { maturity: "recommended", potential_gain: 10 } });
    expect(issue("1.4")).toMatchObject({ value: { maturity: "emerging", potential_gain: 0 } });
    expect(report?.access_blockers).toMatchObject([
      { kind: "bot_protection", provider: "Fixture WAF" },
    ]);
  });

  it("localizes access-blocker titles in the requested report locale", () => {
    const scan = reportScan({ waf_info: { detected: true, provider: "Fixture WAF" } });
    expect(v2(scan, "en")?.access_blockers).toMatchObject([
      { title: "Bot protection blocks automated access" },
    ]);
    expect(v2(scan, "nl")?.access_blockers).toMatchObject([
      { title: "Botbescherming blokkeert geautomatiseerde toegang" },
    ]);
  });

  it("applies its explicit locale to categories, checkpoints and issues", () => {
    const base = reportScan();
    const scan = reportScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({
          ...row,
          name: "OpenAPI / API documentation",
          details: "No robots.txt found. Training crawlers can freely access your content.",
          details_bindings: {},
          recommendation: "Add %{header} header.",
          recommendation_bindings: { header: "X-Robots-Tag" },
        })),
      })),
    });
    const report = v2(scan, "nl");
    expect(report?.categories).toMatchObject([{ label: "AI-contentontdekking" }]);
    const projected = report?.categories[0]?.checkpoints[0];
    expect(projected?.name).toBe("OpenAPI / API-documentatie");
    expect(projected?.details).toBe(
      "Geen robots.txt gevonden. Trainingscrawlers kunnen vrij toegang krijgen tot je content.",
    );
    expect(projected?.recommendation).toBe("Add X-Robots-Tag header.");
    expect(report?.issues).toMatchObject([
      { evidence: projected?.details, recommendation: projected?.recommendation },
    ]);
  });

  it("normalizes historical string references into the strict wire schema", () => {
    const base = reportScan();
    const scan = reportScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({
          ...row,
          references: [
            "https://example.com/legacy-reference",
            { url: "https://example.com/map-reference", extra: "drop" },
            { title: Str.repeat(130)("é"), url: `https://example.com/${Str.repeat(2100)("x")}` },
          ],
        })),
      })),
    });
    const report = v2(scan);
    const references = report?.categories[0]?.checkpoints[0]?.references ?? [];
    expect(Arr.take(references, 2)).toEqual([
      {
        title: "https://example.com/legacy-reference",
        url: "https://example.com/legacy-reference",
      },
      { title: "https://example.com/map-reference", url: "https://example.com/map-reference" },
    ]);
    expect(report?.issues[0]?.references).toEqual(references);
    for (const reference of references) {
      expect(new TextEncoder().encode(reference.title).length).toBeLessThanOrEqual(240);
      expect(new TextEncoder().encode(reference.url).length).toBeLessThanOrEqual(2048);
    }
  });

  it("does not invent detected surfaces for a persisted classification", () => {
    const report = v2(reportScan({ surface_classification: { classification: "incomplete" } }));
    expect(report?.surfaces).toEqual({
      detected: null,
      classification: { classification: "incomplete" },
    });
  });

  it("supplies every required score component for a legacy fallback report", () => {
    const report = v2(reportScan({ score_components: null }));
    expect(report?.score_breakdown.stable_core).toMatchObject({
      score: 70,
      max_score: 100,
      letter_grade: "B",
    });
    expect(report?.score_breakdown.emerging).toMatchObject({
      score: null,
      max_score: 0,
      applicable_max_score: 0,
    });
  });

  it("returns null without a retained headline", () => {
    expect(v2(reportScan({ overall_score: null, letter_grade: null }))).toBeNull();
  });
});

describe("build v3 with unavailable evidence", () => {
  it("does not publish retired current checkpoints as applicable issues", () => {
    const scan = reportScan({
      methodology_version: methodologyVersion,
      categories: [
        category({
          category: "structured_data",
          max_score: 10,
          weight: 20,
          checkpoints: [
            checkpoint({ checkpoint_id: "2.5", status: "fail", max_score: 10, score_role: "core" }),
          ],
        }),
      ],
    });
    const report = v3(scan);
    expect(report.categories).toMatchObject([
      {
        checkpoints: [{ id: "2.5", applicable: false }],
        available: false,
        completeness: "incomplete",
        score: null,
        percentage: null,
        grade: null,
      },
    ]);
    expectUnavailableHeadline(report);
  });

  it("publishes category-level incomplete diagnostics as unavailable evidence", () => {
    const report = v3(
      reportScan({
        score_components: {
          stable_core: {
            score: null,
            applicable_score: null,
            applicable_max_score: 10,
            complete: false,
            invalid_checkpoints: [
              { category: "discovery", checkpoint_id: "2.5", reason: "inactive_checkpoint_id" },
            ],
          },
        },
      }),
    );
    expect(report.categories).toMatchObject([
      {
        id: "discovery",
        score: null,
        percentage: null,
        grade: null,
        applicable_score: null,
        applicable: true,
        available: false,
        completeness: "incomplete",
      },
    ]);
    expectUnavailableHeadline(report);
  });

  it("makes a current report without category evidence unavailable", () => {
    const report = v3(
      reportScan({
        methodology_version: methodologyVersion,
        categories: [],
        score_components: { stable_core: { score: 70, max_score: 100, complete: true } },
      }),
    );
    expectUnavailableHeadline(report);
  });

  it("makes a current report with only one complete category unavailable", () => {
    const complete = completeCurrentScan();
    const report = v3({ ...complete, categories: Arr.take(complete.categories, 1) });
    expect(report.categories).toMatchObject([
      { id: "discovery", available: true, completeness: "complete" },
    ]);
    expectUnavailableHeadline(report);
  });

  it("makes duplicate and foreign current checkpoint evidence unavailable, also in a stored snapshot", () => {
    const complete = completeCurrentScan();
    expect(v3(complete).overall_score).toBe(100);
    const discovery = complete.categories[0];
    const security = complete.categories[4];
    const duplicate = discovery?.checkpoints[0];
    const foreign = Arr.findFirst(
      security?.checkpoints ?? [],
      (row) => row.checkpoint_id === "5.1",
    );
    for (const [extra, id, reason] of [
      [duplicate, duplicate?.checkpoint_id, "duplicate_checkpoint_id"],
      [foreign._tag === "Some" ? foreign.value : undefined, "5.1", "checkpoint_category_mismatch"],
    ] as const) {
      expect(extra).toBeDefined();
      if (extra === undefined || discovery === undefined) {
        continue;
      }
      const scan: StoredScan = {
        ...complete,
        categories: [
          { ...discovery, checkpoints: [...discovery.checkpoints, extra] },
          ...Arr.drop(complete.categories, 1),
        ],
      };
      const report = v3(scan);
      expect(Arr.findFirst(report.categories, (entry) => entry.id === "discovery")).toMatchObject({
        value: { available: false, completeness: "incomplete", score: null, percentage: null },
      });
      expectUnavailableHeadline(report);
      expect(report.score_breakdown.stable_core.complete).toBe(false);
      expect(report.score_breakdown.stable_core.invalid_checkpoints).toContainEqual({
        category: "discovery",
        checkpoint_id: id,
        reason,
      });
    }
    const stored = wire(bundle(complete));
    const reports = fieldOf(fieldOf(fieldOf(stored, "reports"), "en"), "3");
    const categories = fieldOf(reports, "categories");
    const malformed = Arr.isArray(categories)
      ? Arr.map(categories, (entry) => {
          const rows = fieldOf(entry, "checkpoints");
          return fieldOf(entry, "id") === "discovery" && Arr.isArray(rows)
            ? { ...fieldsOf(entry), checkpoints: [...rows, rows[0]] }
            : entry;
        })
      : [];
    const retained = snapshotV3({
      ...complete,
      public_snapshot: {
        version: "1",
        reports: { en: { "3": { ...fieldsOf(reports), categories: malformed } } },
      },
    });
    expect(retained.overall_score).toBeNull();
    expect(retained.score_breakdown.stable_core.complete).toBe(false);
    expect(retained.score_breakdown.stable_core.invalid_checkpoints).toContainEqual(
      expect.objectContaining({ reason: "duplicate_checkpoint_id" }),
    );
  });

  it("keeps an incomplete current scan in the v3 representation only", () => {
    const scan = reportScan({
      overall_score: null,
      letter_grade: null,
      categories: [
        category({
          category: "discovery",
          max_score: 100,
          checkpoints: [
            checkpoint({
              checkpoint_id: "1.error",
              name: "Discovery checker error",
              status: "fail",
              max_score: 1,
              details: "The discovery checker did not complete.",
              recommendation: "Retry the scan.",
              evidence_tier: "standard",
              score_role: "informational",
              surface_applicability: ["website"],
            }),
          ],
        }),
      ],
      score_components: {
        stable_core: {
          score: null,
          applicable_score: null,
          applicable_max_score: 100,
          complete: false,
        },
      },
    });
    expect(v2(scan)).toBeNull();
    const stored = bundle(scan);
    expect(Rec.keys(stored.reports.en)).toEqual(["3"]);
    expect(Rec.keys(stored.reports.nl)).toEqual(["3"]);
    expect(
      Result.isSuccess(
        Schema.decodeUnknownResult(ReportV3)(wire(stored.reports.en["3"]), strictly),
      ),
    ).toBe(true);
    const persisted = { ...scan, public_snapshot: wire(stored) };
    expect(snapshotV2(persisted)).toBeNull();
    const report = snapshotV3(persisted);
    expect(report.categories).toMatchObject([
      {
        id: "discovery",
        score: null,
        max_score: 100,
        percentage: null,
        grade: null,
        applicable_score: null,
        applicable_max_score: 100,
        applicable: true,
        available: false,
        completeness: "incomplete",
        checkpoints: [{ id: "1.error", applicable: false }],
      },
    ]);
    expectUnavailableHeadline(report);
  });

  it("upgrades stale stored reports of an incomplete scan to unavailable evidence", () => {
    const scan = reportScan({
      overall_score: null,
      letter_grade: null,
      categories: [
        category({
          category: "discovery",
          max_score: 100,
          checkpoints: [
            checkpoint({
              checkpoint_id: "1.error",
              status: "fail",
              max_score: 1,
              score_role: "informational",
            }),
          ],
        }),
      ],
      score_components: {
        stable_core: {
          score: null,
          applicable_score: null,
          applicable_max_score: 100,
          complete: false,
        },
      },
    });
    const fresh = wire(bundle(scan).reports.en["3"]);
    const categories = fieldOf(fresh, "categories");
    const staleV3 = {
      ...fieldsOf(fresh),
      categories: Arr.isArray(categories)
        ? Arr.map(categories, (entry) => {
            const { grade: _g, available: _a, completeness: _c, ...rest } = fieldsOf(entry);
            return { ...rest, score: 0, percentage: 0, applicable_score: 0, applicable: true };
          })
        : [],
    };
    for (const [version, stale] of [["3", staleV3]] as const) {
      const upgraded = snapshotV3({
        ...scan,
        public_snapshot: { version: "1", reports: { en: { [version]: stale } } },
      });
      expect(upgraded.categories).toMatchObject([
        {
          score: null,
          percentage: null,
          grade: null,
          applicable_score: null,
          available: false,
          completeness: "incomplete",
        },
      ]);
      expectUnavailableHeadline(upgraded);
      expect(upgraded.profiles["ai_search_visibility"]).toMatchObject({
        score: null,
        grade: null,
        completeness: "incomplete",
      });
      expect(Result.isSuccess(Schema.decodeUnknownResult(ReportV3)(wire(upgraded), strictly))).toBe(
        true,
      );
    }
  });

  it("does not publish score-impact advice for an incomplete missing-category report", () => {
    const report = v3(
      reportScan({
        overall_score: null,
        letter_grade: null,
        score_components: {
          stable_core: {
            score: null,
            applicable_score: null,
            applicable_max_score: 10,
            complete: false,
            missing_categories: ["agent_protocols"],
          },
        },
      }),
    );
    expect(report.score_context.completeness).toBe("incomplete");
    expect(report.issues).toEqual([]);
  });

  it("keeps an unavailable current score null with explicit measured coverage", () => {
    const report = v3(
      reportScan({
        overall_score: null,
        letter_grade: null,
        methodology_version: methodologyVersion,
        score_components: {
          stable_core: {
            status: "unavailable",
            score: null,
            complete: false,
            measured_categories: 4,
            expected_categories: 5,
            failed_categories: ["security"],
            missing_categories: [],
            measured_coverage: { earned_points: 70, applicable_points: 90 },
          },
        },
        profile_results: {
          ai_search_visibility: { score: null, grade: null, applicable: true, complete: false },
        },
      }),
    );
    expect(report.score_context).toEqual({
      scope: "applicable_stable_web_signals",
      outcome_validation: "not_a_prediction_of_agent_task_success",
      methodology_version: methodologyVersion,
      detected_surfaces: ["website", "api"],
      completeness: "incomplete",
      measured_coverage: { earned_points: 70, applicable_points: 90 },
    });
    expect(report.profiles["ai_search_visibility"]).toMatchObject({ score: null, grade: null });
  });
});

describe("stored snapshots", () => {
  it("gives an empty browser evidence list, also for a stored report with browser evidence", () => {
    const source = reportScan();
    const stored = wire(bundle(source));
    const en = fieldOf(fieldOf(stored, "reports"), "en");
    const journey = { task_key: "same_origin_navigation", outcome: "success" };
    const withEvidence = (report: unknown, experimental: boolean): unknown => ({
      ...fieldsOf(report),
      browser_journeys: {
        ...(experimental ? { experimental: true } : {}),
        included_in_score: false,
        evidence: [journey],
      },
    });
    const scan = {
      ...source,
      public_snapshot: {
        version: "1",
        reports: {
          en: {
            "2": withEvidence(fieldOf(en, "2"), false),
            "3": withEvidence(fieldOf(en, "3"), true),
          },
        },
      },
    };
    expect(snapshotV2(scan)?.browser_journeys).toEqual({ included_in_score: false, evidence: [] });
    expect(snapshotV3(scan).browser_journeys).toEqual({
      experimental: true,
      included_in_score: false,
      evidence: [],
    });
  });

  it("freezes every read locale and schema version", () => {
    const stored = wire(bundle(reportScan()));
    expect(fieldOf(stored, "version")).toBe("1");
    for (const locale of ["en", "nl"]) {
      const reports = fieldOf(fieldOf(stored, "reports"), locale);
      expect(Arr.sort(Rec.keys(fieldsOf(reports)), Order.String)).toEqual(["2", "3"]);
      expect(fieldOf(fieldOf(reports, "2"), "schema_version")).toBe("2");
      expect(fieldOf(fieldOf(reports, "3"), "schema_version")).toBe("3");
    }
    const en = fieldOf(fieldOf(stored, "reports"), "en");
    expect(fieldOf(fieldOf(en, "2"), "browser_journeys")).toEqual({
      included_in_score: false,
      evidence: [],
    });
    expect(fieldOf(fieldOf(en, "3"), "browser_journeys")).toEqual({
      included_in_score: false,
      experimental: true,
      evidence: [],
    });
  });

  it("hydrates every field that the result presenter needs from a stored v2 report", () => {
    const source = reportScan();
    const report = snapshotV2({ ...source, public_snapshot: wire(bundle(source)) });
    expect(report?.issues).toMatchObject([{ category: "discovery" }]);
    expect(report?.issues[0]?.score_impact.score_delta).toBeGreaterThan(0);
    expect(report?.categories).toMatchObject([
      { checkpoints: [{ details: "No robots.txt file was found." }] },
    ]);
    expect(
      present(report ?? { categories: [], issues: [] }, { sourceCategories: source.categories })
        .quick_wins,
    ).toMatchObject([{ id: "1.1", category: "discovery" }]);
  });

  it("translates the checkpoint text of a stored report again with the current translations", () => {
    const english = "No API Catalog found at /.well-known/api-catalog.";
    const stale = "Stale text frozen in the snapshot.";
    const base = reportScan();
    const source = reportScan({
      categories: Arr.map(base.categories, (entry) => ({
        ...entry,
        checkpoints: Arr.map(entry.checkpoints, (row) => ({ ...row, details: english })),
      })),
    });
    const stored = wire(bundle(source));
    const nl = fieldOf(fieldOf(fieldOf(stored, "reports"), "nl"), "3");
    const staleReport = {
      ...fieldsOf(nl),
      categories: Arr.map(listOf(fieldOf(nl, "categories")), (entry) => ({
        ...fieldsOf(entry),
        checkpoints: Arr.map(listOf(fieldOf(entry, "checkpoints")), (row) => ({
          ...fieldsOf(row),
          details: stale,
        })),
      })),
      issues: Arr.map(listOf(fieldOf(nl, "issues")), (issue) => ({
        ...fieldsOf(issue),
        evidence: stale,
      })),
    };
    const report = snapshotV3(
      { ...source, public_snapshot: { version: "1", reports: { nl: { "3": staleReport } } } },
      "nl",
    );
    const dutch = catalogTextsFor("scanner", "nl", english);
    expect(dutch).not.toBe(english);
    expect(report.categories[0]?.checkpoints[0]?.details).toBe(dutch);
    expect(report.issues[0]?.evidence).toBe(dutch);
    expect(report.overall_score).toBe(fieldOf(nl, "overall_score"));
  });

  it("gives a stored report precedence over the current presentation code", () => {
    const source = reportScan();
    const stored = wire(bundle(source));
    const en = fieldOf(fieldOf(stored, "reports"), "en");
    const frozen = {
      ...fieldsOf(fieldOf(en, "2")),
      overall_score: 12,
      letter_grade: "F",
      methodology_version: "frozen",
    };
    const scan = { ...source, public_snapshot: { version: "1", reports: { en: { "2": frozen } } } };
    expect(snapshotV2(scan)?.overall_score).toBe(12);
    expect(v2(scan)?.methodology_version).toBe("frozen");
  });

  it("rebuilds a stored report that breaks the contract from the stored rows", () => {
    const partial = {
      schema_version: "2",
      overall_score: 12,
      letter_grade: "F",
      methodology_version: "frozen",
      score_breakdown: { stable_core: { score: 12 } },
    };
    const scan = {
      ...reportScan(),
      public_snapshot: { version: "1", reports: { en: { "2": partial } } },
    };
    expect(v2(scan)?.overall_score).toBe(70);
    expect(snapshotV3(scan).overall_score).toBe(70);
  });

  it("gives a stored report without score context an explicit legacy fallback", () => {
    const source = reportScan();
    const en = fieldOf(fieldOf(wire(bundle(source)), "reports"), "en");
    const report = snapshotV3({
      ...source,
      public_snapshot: {
        version: "1",
        reports: {
          en: { "2": { ...fieldsOf(fieldOf(en, "2")), overall_score: 12, letter_grade: "F" } },
        },
      },
    });
    expect(report.overall_score).toBe(12);
    expect(report.schema_version).toBe("3");
    expect(report.score_context).toMatchObject({
      completeness: "legacy_unknown",
      scope: "legacy_methodology_score",
      methodology_version: "2026-08-24",
    });
  });

  it("gives the canonical projection from a built report", () => {
    const scan = reportScan();
    const snapshotted = { ...scan, public_snapshot: wire(bundle(scan)) };
    const legacy = { ...scan, methodology_version: "2026-01-01" };
    for (const variant of [scan, snapshotted, legacy]) {
      for (const locale of ["en", "nl"] as const) {
        const expected = Result.getOrThrow(builder.canonicalScanProjection(variant, "example.com"));
        for (const report of [
          v3(variant, "example.com", { locale }),
          snapshotV3(variant, locale),
        ]) {
          expect(builder.canonicalScanProjectionFromReport(variant, report)).toEqual(expected);
        }
      }
    }
  });
});

describe("profiles", () => {
  it("keeps raw profiles in v2 and publishes normalized readiness profiles in v3", () => {
    const profiles = {
      ai_search_visibility: {
        score: 81,
        applicable: true,
        applicable_score: 81,
        applicable_max_score: 100,
      },
    };
    const trainingExposure = {
      summary: { exposed: true },
      checks: [{ id: "training-policy", status: "partial" }],
    };
    const scan = reportScan({ profile_results: profiles, training_exposure: trainingExposure });
    expect(v2(scan)?.profiles).toEqual(profiles);
    const report = v3(scan);
    expect(report.profiles["ai_search_visibility"]).toEqual({
      score: 81,
      grade: "A",
      applicable: true,
      completeness: "complete",
    });
    expect(Arr.sort(Rec.keys(report.profiles), Order.String)).toEqual([
      "agentic_commerce",
      "ai_search_visibility",
      "api_tool_readiness",
      "browser_agent_usability",
    ]);
    expect(report.training_exposure).toEqual(trainingExposure);
  });

  it("distinguishes complete, incomplete, not applicable and legacy profile states", () => {
    const normalized = builder.normalizeProfiles(
      {
        ai_search_visibility: { score: 80, applicable: true },
        browser_agent_usability: { score: null, applicable: false },
        api_tool_readiness: { score: null, applicable: true, complete: false },
      },
      "2026-08-24",
    );
    expect(normalized["ai_search_visibility"]?.completeness).toBe("complete");
    expect(normalized["browser_agent_usability"]?.completeness).toBe("not_applicable");
    expect(normalized["api_tool_readiness"]?.completeness).toBe("incomplete");
    expect(normalized["agentic_commerce"]?.completeness).toBe("legacy_unknown");
  });
});

describe("output schemas", () => {
  const v2Schema = jsonSchemaDocument(ReportV2);
  const v3Schema = jsonSchemaDocument(ReportV3);
  const at = (value: unknown, ...path: ReadonlyArray<string>): unknown =>
    Arr.reduce(path, value, (node, key) => fieldOf(node, key));

  it("describes the report fields that renderers read", () => {
    expect(v2Schema["type"]).toBe("object");
    expect(v2Schema["required"]).toEqual(
      expect.arrayContaining(["snapshot_url", "access_blockers", "profiles", "training_exposure"]),
    );
    expect(at(v2Schema, "properties", "browser_journeys", "type")).toBe("object");
    expect(at(v2Schema, "properties", "issues", "items", "required")).toEqual(
      expect.arrayContaining(["maturity", "access_blocker", "score_impact"]),
    );
    expect(at(v2Schema, "properties", "schema_version", "const")).toBe("2");
    expect(at(v2Schema, "properties", "categories", "items", "required")).toContain("applicable");
    expect(at(v2Schema, "properties", "training_exposure", "type")).toEqual(["object", "null"]);
  });

  it("keeps the closed v2 contract and publishes the breaking fields only in v3", () => {
    expect(v2Schema["required"]).not.toContain("score_context");
    expect(at(v2Schema, "properties", "overall_score", "type")).toBe("integer");
    expect(at(v2Schema, "properties", "letter_grade", "type")).toBe("string");
    expect(at(v2Schema, "properties", "browser_journeys", "required")).toEqual([
      "included_in_score",
      "evidence",
    ]);
    expect(at(v2Schema, "properties", "profiles")).toEqual({
      type: "object",
      additionalProperties: true,
    });
    expect(at(v3Schema, "properties", "schema_version", "const")).toBe("3");
    expect(v3Schema["required"]).toContain("score_context");
    expect(at(v3Schema, "properties", "overall_score", "type")).toEqual(["integer", "null"]);
    expect(at(v3Schema, "properties", "browser_journeys", "required")).toEqual([
      "experimental",
      "included_in_score",
      "evidence",
    ]);
    const categorySchema = at(v3Schema, "properties", "categories", "items");
    expect(fieldOf(categorySchema, "additionalProperties")).toBe(false);
    expect(fieldOf(categorySchema, "required")).toEqual(
      expect.arrayContaining(["completeness", "available"]),
    );
    for (const field of ["score", "applicable_score", "percentage"]) {
      expect(at(categorySchema, "properties", field, "type")).toEqual(["integer", "null"]);
    }
    expect(at(categorySchema, "properties", "grade", "type")).toEqual(["string", "null"]);
  });

  it("closes every stable report wrapper and item", () => {
    for (const path of [
      ["properties", "score_breakdown"],
      ["properties", "score_breakdown", "properties", "stable_core"],
      ["properties", "surfaces"],
      ["properties", "issues", "items"],
      ["properties", "access_blockers", "items"],
      ["properties", "categories", "items"],
      ["properties", "categories", "items", "properties", "checkpoints", "items"],
      ["properties", "browser_journeys"],
      ["properties", "browser_journeys", "properties", "evidence", "items"],
    ]) {
      expect(at(v2Schema, ...path, "additionalProperties"), Arr.join(path, ".")).toBe(false);
    }
    expect(
      at(
        v2Schema,
        "properties",
        "surfaces",
        "properties",
        "classification",
        "additionalProperties",
      ),
    ).toBe(true);
  });

  it("decodes the fresh and the stored v2 and v3 outputs with their schemas", () => {
    const scan = reportScan();
    const persisted = { ...scan, public_snapshot: wire(bundle(scan)) };
    for (const [schema, report] of [
      [ReportV2, v2(scan)],
      [ReportV3, v3(scan)],
      [ReportV2, snapshotV2(persisted)],
      [ReportV3, snapshotV3(persisted)],
    ] as const) {
      expect(Result.isSuccess(Schema.decodeUnknownResult(schema)(wire(report), strictly))).toBe(
        true,
      );
    }
  });

  it("refuses a domain without a host", () => {
    expect(Result.isFailure(builder.buildV3(reportScan(), ""))).toBe(true);
  });
});
