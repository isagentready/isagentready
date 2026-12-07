/**
 * The conversion of a report that Phoenix stored (`Isagentready.SiteAudits.Report.build/4`
 * over the `json_safe/1` scans of `Engine.audit_page/2`) to the stored form of the Worker.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuditReportWire } from "../src/ReportWire.ts";
import { convertStoredReport, isStoredReport } from "../src/StoredReport.ts";

/** A completed page as Phoenix stored it: the complete scan result with `url`, `status` and `error`. */
const completedPage = {
  url: "https://example.test/",
  status: "completed",
  error: null,
  overall_score: 82,
  letter_grade: "A",
  scan_duration_ms: 1200,
  waf_info: { detected: false },
  surface_classification: { surfaces: ["website", "api"], evidence: { api: ["openapi"] } },
  categories: [
    {
      category: "discovery",
      score: 70,
      weight: 0.3,
      checkpoints: [
        {
          id: "1.2",
          name: "robots.txt",
          status: "fail",
          score: 0,
          max_score: 10,
          score_role: "core",
          details: "Missing %{file}",
          details_bindings: { file: "robots.txt", list: ["a", "b"] },
          recommendation: "Add the file",
          recommendation_bindings: null,
          why: "Crawlers read it",
          code_example: "User-agent: *",
          references: [{ title: "RFC 9309", url: "https://www.rfc-editor.org/rfc/rfc9309" }],
          observed: { status: 404 },
        },
        {
          id: "1.1",
          name: "HTTP access",
          status: "pass",
          score: 10,
          max_score: 10,
          score_role: "core",
          details: "Reachable",
          recommendation: "Nothing to do",
          references: [],
        },
      ],
    },
  ],
};

/** The JSON text of a value. The values of this test always encode. */
const toText = (value: unknown): string =>
  Result.getOrElse(
    Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown))(value),
    () => "",
  );

const elixirReport = (extra: object = {}): string =>
  toText({
    schema_version: 1,
    methodology_version: "2026-10-30",
    target_url: "https://example.test/",
    requested_url: "https://example.test",
    audited_at: "2026-12-01T10:00:00.123456Z",
    coverage: {
      scanned: 1,
      failed: 0,
      blocked: 1,
      discovered: 2,
      limit: 25,
      truncated: false,
      reasons: [],
      robots: "available",
      scope: "Same origin",
    },
    overall_score: null,
    score_basis: "Equal-URL mean.",
    pages: [
      completedPage,
      {
        url: "https://example.test/private",
        status: "blocked",
        overall_score: null,
        letter_grade: null,
        categories: [],
        error: ":robots_excluded",
      },
    ],
    findings: [
      {
        id: "1.2",
        category: "discovery",
        title: "robots.txt",
        status: "fail",
        role: "core",
        recommendation: "Add the file",
        why: "Crawlers read it",
        code_example: "User-agent: *",
        references: [],
        affected_urls: ["https://example.test/"],
        details: { "https://example.test/": "Missing robots.txt" },
      },
    ],
    opportunities: [],
    disclaimer: "Technical readiness checks only.",
    ...extra,
  });

/** The converted report, read with the reader of the Worker. */
const converted = (text: string): Effect.Effect<typeof AuditReportWire.Type, unknown> =>
  Schema.decodeEffect(Schema.fromJsonString(AuditReportWire))(convertStoredReport(text) ?? "");

describe("convertStoredReport", () => {
  it.effect("keeps the compact record of each page and every other field of the report", () =>
    Effect.gen(function* () {
      const report = yield* converted(elixirReport({ infrastructure_probes: ["dns"] }));
      expect(report.pages[0]).toEqual({
        url: "https://example.test/",
        status: "completed",
        overall_score: 82,
        letter_grade: "A",
        surfaces: ["website", "api"],
        categories: [
          {
            category: "discovery",
            score: 70,
            checkpoints: [
              {
                id: "1.2",
                name: "robots.txt",
                status: "fail",
                score: 0,
                max_score: 10,
                score_role: "core",
                details: "Missing %{file}",
                // A list is not a binding of the Worker: the record drops it.
                details_bindings: { file: "robots.txt" },
                recommendation: "Add the file",
                recommendation_bindings: null,
                why: "Crawlers read it",
                code_example: "User-agent: *",
                references: [{ title: "RFC 9309", url: "https://www.rfc-editor.org/rfc/rfc9309" }],
              },
              {
                id: "1.1",
                name: "HTTP access",
                status: "pass",
                score: 10,
                max_score: 10,
                score_role: "core",
                // A passed checkpoint keeps no repair fields.
                details: null,
                details_bindings: null,
                recommendation: null,
                recommendation_bindings: null,
                why: null,
                code_example: null,
                references: [],
              },
            ],
          },
        ],
        error: null,
      });
      expect(report.pages[1]).toEqual({
        url: "https://example.test/private",
        status: "blocked",
        overall_score: null,
        letter_grade: null,
        surfaces: [],
        categories: [],
        error: ":robots_excluded",
      });
      expect(report.audited_at).toBe("2026-12-01T10:00:00.123456Z");
      expect(report.coverage.robots).toBe("available");
      expect(report.findings[0]?.details).toEqual({
        "https://example.test/": "Missing robots.txt",
      });
      expect(report.infrastructure_probes).toEqual(["dns"]);
      expect(isStoredReport(toText(report))).toBe(true);
    }),
  );

  it.effect(
    "gives an older report without probes an empty list, and a page without surfaces the website",
    () =>
      Effect.gen(function* () {
        const { surface_classification: _, ...withoutSurfaces } = completedPage;
        const report = yield* converted(elixirReport({ pages: [withoutSurfaces] }));
        expect(report.infrastructure_probes).toEqual([]);
        expect(report.pages[0]?.surfaces).toEqual(["website"]);
      }),
  );

  it("refuses a text that is not a report", () => {
    expect(convertStoredReport("not json")).toBeNull();
    expect(convertStoredReport("[]")).toBeNull();
    expect(convertStoredReport(elixirReport({ schema_version: 2 }))).toBeNull();
    expect(convertStoredReport(elixirReport({ coverage: null }))).toBeNull();
    expect(isStoredReport("{}")).toBe(false);
  });
});
