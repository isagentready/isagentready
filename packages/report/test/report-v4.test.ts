/**
 * Report contract 4.0 for a stored scan under methodology `2027-01`, and the
 * rules that keep a scan of an older version on contract 3.2.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { isContractV4Scan } from "../src/generation.ts";
import { ReportV4 } from "../src/next/report-v4.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { buildV4 } from "../src/v4.ts";
import { fieldOf, isFields } from "../src/values.ts";
import { builder, catalog } from "./support/builder.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { reportScan } from "./support/scans.ts";
import { catalogTexts } from "./support/texts.ts";

const decode = Schema.decodeUnknownResult(ReportV4, { onExcessProperty: "error" });

const build = (scan: StoredScan) =>
  Result.getOrThrow(
    buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", { locale: "en" }),
  );

describe("report contract 4.0", () => {
  it("reads the frozen result for the requested locale when stored evidence differs", () => {
    const source = scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } });
    const snapshot = Result.getOrThrow(builder.snapshotBundle(source, "example.com"));
    const fresh = scan2027();
    expect(build(fresh).overall_score).toBe(100);
    const frozen = build({ ...fresh, public_snapshot: snapshot });
    expect(frozen.outcome).toEqual({ status: "not_measurable", reason: "access_challenge" });
    expect(frozen.overall_score).toBeNull();
  });

  it("drops the browser journeys of a 4.0 report that a snapshot stored before the probe was removed", () => {
    const source = scan2027();
    const bundle = Result.getOrThrow(builder.snapshotBundle(source, "example.com"));
    const reports = fieldOf(bundle, "reports");
    const en = fieldOf(reports, "en");
    const v4 = fieldOf(en, "4");
    const stored = {
      ...source,
      public_snapshot: {
        ...bundle,
        reports: {
          ...(isFields(reports) ? reports : {}),
          en: {
            ...(isFields(en) ? en : {}),
            "4": {
              ...(isFields(v4) ? v4 : {}),
              browser_journeys: { experimental: true, included_in_score: false, evidence: [] },
            },
          },
        },
      },
    };
    const report = build(stored);
    expect(report).not.toHaveProperty("browser_journeys");
    expect(Result.isSuccess(decode(report))).toBe(true);
  });

  it("rejects a snapshot bundle for another domain before projecting its score", () => {
    const blocked = scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } });
    const foreign = Result.getOrThrow(builder.snapshotBundle(blocked, "foreign.example.com"));
    const stored = { ...scan2027(), public_snapshot: foreign };
    const report = build(stored);
    expect(report.domain).toBe("example.com");
    expect(report.outcome.status).toBe("scored");
    expect(
      Result.getOrThrow(builder.canonicalScanProjection(stored, "example.com")).overall_score,
    ).toBe(100);
  });

  it.each([
    { gateScore: 10, status: "scored", reason: null, overall: 100 },
    { gateScore: 11, status: "incomplete", reason: "contract_violation", overall: null },
  ])(
    "validates a gate score of $gateScore out of 10 before freezing its outcome",
    ({ gateScore, status, reason, overall }) => {
      const source = scan2027();
      const scan = {
        ...source,
        categories: Arr.map(source.categories, (category) => ({
          ...category,
          checkpoints: Arr.map(category.checkpoints, (point) =>
            point.checkpoint_id === "1.8" ? { ...point, score: gateScore } : point,
          ),
        })),
      };
      const outcome = { status, reason };
      const report = { outcome, overall_score: overall };
      expect(build(scan)).toMatchObject(report);
      const bundle = Result.getOrThrow(builder.snapshotBundle(scan, "example.com"));
      const projection = Result.getOrThrow(builder.canonicalScanProjection(scan, "example.com"));
      expect({
        en: bundle.reports.en["4"],
        nl: bundle.reports.nl["4"],
        projection,
      }).toMatchObject({
        en: report,
        nl: report,
        projection: { headline: outcome, overall_score: overall },
      });
    },
  );

  it("uses the frozen outcome and category evidence for rankings", () => {
    const source = scan2027({ "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" } });
    const snapshot = Result.getOrThrow(builder.snapshotBundle(source, "example.com"));
    const stored = { ...scan2027(), public_snapshot: snapshot };
    const report = build(stored);
    expect(report.overall_score).toBeLessThan(100);
    const projection = Result.getOrThrow(builder.canonicalScanProjection(stored, "example.com"));
    expect(projection).toMatchObject({
      overall_score: report.overall_score,
      letter_grade: report.letter_grade,
      profile_results: report.profiles,
      headline: {
        ...report.outcome,
        categories: expect.arrayContaining([
          expect.objectContaining({
            id: "access_discovery",
            percentage: report.categories[0]?.percentage,
            highlights: expect.arrayContaining([
              ["ia.ai-crawler-directives", "fail", 0, expect.any(Number)],
            ]),
          }),
        ]),
      },
    });
  });

  it("builds a scored report that decodes with the contract schema", () => {
    const report = build(
      scan2027({ "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" } }),
    );
    expect(Result.isSuccess(decode(report))).toBe(true);
    expect(report.contract_version).toBe("4.0");
    expect(report.outcome).toEqual({ status: "scored", reason: null });
    expect(report.overall_score).toBeLessThan(100);
    expect(Arr.map(report.categories, (category) => category.id)).toEqual([
      "access_discovery",
      "readable_content",
      "interaction",
      "agent_interfaces",
    ]);
    expect(Arr.map(report.panels, (panel) => panel.id)).toEqual([
      "bonus",
      "informational",
      "hygiene",
      "usage_preferences",
    ]);
    expect(report.issues[0]?.checkpoint_id).toBe("ia.ai-crawler-directives");
    expect(report.issues[0]?.score_impact?.score_after).toBe(100);
    expect(report.grade_bands[0]).toEqual({ grade: "A", min_score: 90 });
  });

  it("gives a not-measurable scan no score, no grade and no score impact", () => {
    const report = build(scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } }));
    expect(Result.isSuccess(decode(report))).toBe(true);
    expect(report.outcome).toEqual({ status: "not_measurable", reason: "access_challenge" });
    expect([report.overall_score, report.letter_grade]).toEqual([null, null]);
    expect(report.access_gate.passed).toBe(false);
    expect(report.access_gate.robots_policy).not.toBeNull();
    expect(Arr.every(report.issues, (issue) => issue.score_impact === null)).toBe(true);
  });

  it("shows a not-measured checkpoint as not measured", () => {
    const report = build(scan2027({ "1.3": { status: "skip", reason: "not_measured_timeout" } }));
    const access = Arr.findFirst(
      report.categories,
      (category) => category.id === "access_discovery",
    );
    const sitemap =
      access._tag === "Some"
        ? Arr.findFirst(
            access.value.checkpoints,
            (checkpoint) => checkpoint.checkpoint_id === "ia.xml-sitemap",
          )
        : undefined;
    expect(sitemap?._tag === "Some" && sitemap.value.status).toBe("not_measured");
  });

  it("names every legacy id of a merged checkpoint", () => {
    const report = build(scan2027());
    const content = Arr.findFirst(
      report.categories,
      (category) => category.id === "readable_content",
    );
    const identity =
      content._tag === "Some"
        ? Arr.findFirst(
            content.value.checkpoints,
            (checkpoint) => checkpoint.checkpoint_id === "ia.site-identity-schema",
          )
        : undefined;
    expect(identity?._tag === "Some" && identity.value.legacy_ids).toEqual(["2.1", "2.2"]);
  });
});

describe("the generation of a stored scan", () => {
  it("keeps every Elixir version on contract 3.2", () => {
    expect(isContractV4Scan(reportScan())).toBe(false);
    expect(isContractV4Scan(scan2027())).toBe(true);
  });

  it("never ranks a not-measurable scan", () => {
    expect(
      Result.getOrThrow(
        builder.canonicalScanProjection(
          scan2027({ "1.8": { status: "fail", reason: "bot_access_blocked" } }),
          "example.com",
        ),
      ),
    ).toMatchObject({
      overall_score: null,
      letter_grade: null,
    });
    const projected = Result.getOrThrow(builder.canonicalScanProjection(scan2027(), "example.com"));
    expect(projected.overall_score).toBe(100);
    expect(projected.letter_grade).toBe("A");
  });

  it("keeps the projection of an older scan the same", () => {
    const older = reportScan();
    const projected = Result.getOrThrow(builder.canonicalScanProjection(older, "example.com"));
    expect(projected.overall_score).toBe(older.overall_score);
  });
});

describe("the stored snapshot of a 2027-01 scan", () => {
  it("keeps the 4.0 report of each locale next to 3.2", () => {
    const bundle = Result.getOrThrow(builder.snapshotBundle(scan2027(), "example.com"));
    for (const locale of ["en", "nl"] as const) {
      const v4 = bundle.reports[locale]["4"];
      expect(Result.isSuccess(decode(v4))).toBe(true);
      expect(bundle.reports[locale]["3"]).toBeDefined();
    }
    const older = Result.getOrThrow(builder.snapshotBundle(reportScan(), "example.com"));
    expect(older.reports.en["4"]).toBeUndefined();
  });
});
