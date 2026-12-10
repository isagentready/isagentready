import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { builder, catalog } from "../../../packages/report/test/support/builder.ts";
import { completeCurrentScan, reportScan } from "../../../packages/report/test/support/scans.ts";
import { catalogTexts } from "../src/reports/texts.ts";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { completeResult } from "./support/results.ts";
import { MAX_DETAIL_LENGTH } from "../src/pages/comparePairs.ts";
import { CompareView } from "@isagentready/rankings-page/compare-model";
import { buildScanPage } from "@isagentready/scan-page/build";
import { buildCompare } from "../src/pages/compareBuild.ts";

const compare = (a: StoredScan, b: StoredScan, locale: "en" | "nl" = "en") =>
  buildCompare({
    locale,
    builder,
    catalog,
    texts: catalogTexts,
    a: { domain: "a.example", scan: a },
    b: { domain: "b.example", scan: b },
  });

/** The complete scan with one failed checkpoint in the first category. */
const withFailure = (overrides: Partial<StoredScan> = {}): StoredScan => {
  const scan = completeCurrentScan();
  return {
    ...scan,
    ...overrides,
    categories: Arr.map(scan.categories, (category, index) =>
      index === 0
        ? {
            ...category,
            score: category.score - 10,
            checkpoints: Arr.map(category.checkpoints, (checkpoint, position) =>
              position === 0
                ? {
                    ...checkpoint,
                    status: "fail" as const,
                    score: 0,
                    details: Str.repeat(5_000)("<b>x</b>"),
                  }
                : checkpoint,
            ),
          }
        : category,
    ),
  };
};

const headlineScan = (failed: ReadonlyArray<string> = []): StoredScan => {
  const result = completeResult(failed);
  return reportScan({
    methodology_version: result.methodology_version,
    surface_classification: { surfaces: result.surfaces },
    categories: Arr.map(result.categories, (category) => ({
      ...category,
      weight: 0,
      checkpoints: Arr.map(category.checkpoints, (point) => ({
        ...point,
        checkpoint_id: point.id,
      })),
    })),
  });
};

describe("buildCompare (CompareLive.assign_comparison/5)", () => {
  it("pairs categories and checkpoints of two scans under one methodology", () => {
    const view = compare(completeCurrentScan(), withFailure());
    expect(view.comparable).toBe(true);
    expect(view.reason).toBeNull();
    expect(Arr.map(view.categories, (category) => category.id)).toEqual([
      "discovery",
      "structured_data",
      "semantics",
      "agent_protocols",
      "security",
    ]);
    const first = view.categories[0];
    expect(first?.a).toBe(100);
    expect((first?.b ?? 100) < 100).toBe(true);
    expect(view.wins).toEqual({ a: 1, b: 0, tied: 4 });
    expect(view.profiles).toHaveLength(4);
    expect(view.a.segments).toHaveLength(5);
    expect(view.a.stages.length).toBeGreaterThan(0);
    const failed = first?.checkpoints[0];
    expect(failed?.a?.status).toBe("pass");
    expect(failed?.b?.status).toBe("fail");
    expect(Array.from(failed?.b?.details ?? "")).toHaveLength(MAX_DETAIL_LENGTH);
  });

  it("uses each contract 4.0 report for the gauge segments, including a score of zero", () => {
    const left = headlineScan();
    const right = headlineScan(["3.9", "3.10", "3.11", "3.13", "3.14", "3.15"]);
    const frozen = Result.getOrThrow(builder.snapshotBundle(right, "b.example"));
    const view = compare(left, { ...left, public_snapshot: frozen }, "nl");
    const axes = (side: typeof view.a) =>
      Arr.map(side.segments, ({ label, value }) => [label, value]);
    expect(axes(view.a)).toEqual([
      ["Toegang en vindbaarheid", 100],
      ["Leesbare inhoud", 100],
      ["Interactie", 100],
    ]);
    expect(axes(view.b)).toEqual([
      ["Toegang en vindbaarheid", 100],
      ["Leesbare inhoud", 100],
      ["Interactie", 0],
    ]);
  });

  it("sorts the checkpoint ids by number", () => {
    const ids = Arr.flatMap(
      compare(completeCurrentScan(), completeCurrentScan()).categories,
      (category) => Arr.map(category.checkpoints, (checkpoint) => checkpoint.id),
    );
    const discovery = Arr.filter(ids, (id) => Str.startsWith("1.")(id));
    const numbers = Arr.map(discovery, (id) => Number(Str.split(".")(id)[1]));
    expect(numbers).toEqual([...numbers].sort((left, right) => left - right));
  });

  it("withholds every numeric comparison across methodology versions", () => {
    const view = compare(completeCurrentScan(), reportScan());
    expect(view.comparable).toBe(false);
    expect(view.reason).toBe("methodology_changed");
    expect(view.categories).toEqual([]);
    expect(view.profiles).toEqual([]);
    expect(view.a.segments).toEqual([]);
    expect(view.a.methodologyVersion).not.toBe(view.b.methodologyVersion);
  });

  it("opens current checkpoint details in the language of the comparison", () => {
    const scan = headlineScan();
    const view = compare(scan, scan, "nl");
    expect(view.categories[0]).toMatchObject({
      label: "Toegang en vindbaarheid",
      checkpoints: expect.arrayContaining([
        expect.objectContaining({
          id: "ia.ai-crawler-directives",
          chip: expect.objectContaining({
            detailPath: "/nl/methodology/checkpoints/ia.ai-crawler-directives",
          }),
        }),
      ]),
    });
  });

  it("keeps the historical score and the independent outcome of a current scan across versions", () => {
    const historical = reportScan();
    const current = reportScan({ methodology_version: "2027-01", categories: [] });
    for (const [a, b] of [
      [historical, current],
      [current, historical],
    ] as const) {
      const view = compare(a, b);
      expect(view).toMatchObject({
        comparable: false,
        reason: "methodology_changed",
        categories: [],
        profiles: [],
        wins: { a: 0, b: 0, tied: 0 },
      });
      const earlier = view.a.methodologyVersion === "2027-01" ? view.b : view.a;
      const newer = view.a.methodologyVersion === "2027-01" ? view.a : view.b;
      expect(earlier).toMatchObject({ score: 70, grade: "B", methodologyVersion: "2026-08-24" });
      expect(newer).toMatchObject({
        score: null,
        grade: null,
        outcome: "incomplete",
        outcomeReason: "contract_violation",
      });
    }
  });

  it("rounds a fractional historical score in a mixed-version comparison", () => {
    const historical = reportScan({ overall_score: 72.6 });
    const current = headlineScan();
    const view = compare(historical, current);
    expect(view.comparable).toBe(false);
    expect(view.a.score).toBe(73);
    expect(Schema.is(CompareView)(view)).toBe(true);
  });

  it("withholds the comparison when a methodology version is unavailable", () => {
    const view = compare(completeCurrentScan(), completeCurrentScan({ methodology_version: null }));
    expect(view.comparable).toBe(false);
    expect(view.reason).toBe("methodology_unavailable");
  });

  it("adds the bot protection caveat to a failed checkpoint, in the locale", () => {
    const waf = { detected: true, provider: "Cloudflare" };
    const view = compare(withFailure({ waf_info: waf }), completeCurrentScan(), "nl");
    expect(view.a.waf).toBe("Cloudflare");
    expect(view.b.waf).toBeNull();
    const caveat = view.categories[0]?.checkpoints[0]?.a?.caveat ?? "";
    expect(caveat).toContain("Cloudflare");
    expect(caveat).not.toContain("This check may have failed");
    expect(view.categories[0]?.checkpoints[1]?.a?.caveat).toBeNull();
  });

  it("produces the same Find, Read and Act counts as the scan report for the same 2027-01 scan", () => {
    const scan = headlineScan(["1.3", "3.2"]);
    const page = buildScanPage(
      { builder, catalog, texts: catalogTexts },
      {
        domain: "a.example",
        locale: "en",
        site: "isagentready",
        snapshot: false,
        scan: {
          id: scan.id,
          status: "completed",
          error_message: null,
          methodology_version: scan.methodology_version,
          completed_at: 1_000,
        },
        stored: scan,
        compared: null,
        compareTo: null,
        history: [],
        queuePosition: 0,
        website: null,
      },
    );
    if (page.kind !== "scan" || page.result === null || !("journey" in page.result)) {
      return expect.unreachable("Expected a contract 4.0 scan report");
    }
    const compareView = compare(scan, scan, "en");
    const assessed = new Set(["pass", "partial", "fail"]);
    const compareCounts = Arr.map(["find", "read", "act"] as const, (stage) => {
      const rows = Arr.filter(
        compareView.a.stages,
        (row) => row.stage === stage && assessed.has(row.status),
      );
      return {
        stage,
        passed: Arr.filter(rows, (row) => row.status === "pass").length,
        total: rows.length,
      };
    });
    const reportCounts = Arr.map(page.result.journey, (step) => ({
      stage: step.step,
      passed: step.passed,
      total: step.assessed,
    }));
    expect(compareCounts).toEqual(reportCounts);
  });

  /** The composition of the scan report of a scan, in the shape of the compare model. */
  const reportComposition = (scan: StoredScan, domain: string, locale: "en" | "nl") => {
    const page = buildScanPage(
      { builder, catalog, texts: catalogTexts },
      {
        domain,
        locale,
        site: "isagentready",
        snapshot: false,
        scan: {
          id: scan.id,
          status: "completed",
          error_message: null,
          methodology_version: scan.methodology_version,
          completed_at: 1_000,
        },
        stored: scan,
        compared: null,
        compareTo: null,
        history: [],
        queuePosition: 0,
        website: null,
      },
    );
    if (page.kind !== "scan" || page.result === null || !("journey" in page.result)) {
      return null;
    }
    const report = page.result;
    return Arr.flatMap(report.journey, (step) =>
      Arr.map(
        Arr.flatMap(step.categories, (id) =>
          Arr.filter(report.categories, (entry) => entry.id === id),
        ),
        (category) => ({
          id: category.id,
          step: step.step,
          label: category.label,
          weight: category.weight,
          state: category.state,
          unavailable_reason: category.unavailable_reason,
          percentage: category.percentage,
          grade: category.grade,
          share: category.share,
          points_lost: category.points_lost,
        }),
      ),
    );
  };

  it("gives each 4.0 side the score composition of its own scan report", () => {
    const left = headlineScan(["1.3", "3.2", "3.9"]);
    const right = headlineScan(["3.10", "3.11", "3.13"]);
    const view = compare(left, right, "nl");
    const expectedA = reportComposition(left, "a.example", "nl");
    const expectedB = reportComposition(right, "b.example", "nl");
    expect(view.a.composition).toEqual(expectedA);
    expect(view.b.composition).toEqual(expectedB);
    expect(expectedA).not.toEqual(expectedB);
    expect(Arr.some(expectedA ?? [], (category) => (category.points_lost ?? 0) > 0)).toBe(true);
    expect(Schema.is(CompareView)(view)).toBe(true);
  });

  it("names the compared scan of each 4.0 side", () => {
    const scan = headlineScan();
    const view = compare(scan, scan, "nl");
    expect(view.a.scanId).toBe(scan.id);
    expect(view.b.scanId).toBe(scan.id);
    expect(Schema.is(CompareView)(view)).toBe(true);
    const mixed = compare(reportScan(), scan);
    expect(mixed.a.scanId).toBeUndefined();
    expect(mixed.b.scanId).toBeUndefined();
  });

  it("gives no score composition to a legacy side or across methodology versions", () => {
    expect(compare(completeCurrentScan(), withFailure()).a.composition).toBeUndefined();
    const view = compare(reportScan(), headlineScan());
    expect(view.a.composition).toBeUndefined();
    expect(view.b.composition).toBeUndefined();
  });

  it("produces the same Find, Read and Act counts as ResultSummaryCard for a legacy scan", () => {
    const scan = withFailure();
    const page = buildScanPage(
      { builder, catalog, texts: catalogTexts },
      {
        domain: "a.example",
        locale: "en",
        site: "isagentready",
        snapshot: false,
        scan: {
          id: scan.id,
          status: "completed",
          error_message: null,
          methodology_version: scan.methodology_version,
          completed_at: 1_000,
        },
        stored: scan,
        compared: null,
        compareTo: null,
        history: [],
        queuePosition: 0,
        website: null,
      },
    );
    if (page.kind !== "scan" || page.result === null || !("stages" in page.result)) {
      return expect.unreachable("Expected a contract 3.2 scan report");
    }
    const compareView = compare(scan, scan, "en");
    const assessed = new Set(["pass", "partial", "fail"]);
    const countsOf = (rows: ReadonlyArray<{ readonly stage: string; readonly status: string }>) =>
      Arr.map(["find", "read", "act"] as const, (stage) => {
        const matching = Arr.filter(rows, (row) => row.stage === stage && assessed.has(row.status));
        return {
          stage,
          passed: Arr.filter(matching, (row) => row.status === "pass").length,
          total: matching.length,
        };
      });
    expect(countsOf(compareView.a.stages)).toEqual(countsOf(page.result.stages));
  });
});
