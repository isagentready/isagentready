/**
 * The OG card of a stored scan on each site. The card shows the same
 * headline as the scan page of that site.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { siteHeadline } from "@isagentready/scan-page/build";
import { apiScan, olderScan } from "../../../packages/scan-page/test/fixtures.ts";
import { projectionBuilder } from "../src/reports/builder.ts";
import { ogCard } from "../src/rendering/og.ts";

const reportOf = (scan: StoredScan) => {
  const report = Result.getOrThrow(
    projectionBuilder.buildV3(scan, "example.com", { locale: "en" }),
  );
  return { scan, report };
};

/** The subtitle under the domain: what the headline measures. */
const subtitleOf = (svg: string): string | null =>
  /letter-spacing="3">([^<]*)<\/text>/.exec(svg)?.[1] ?? null;

/** The large score of the card, or `null` when the card shows no score. */
const headlineOf = (svg: string): string | null =>
  /font-size="128" font-weight="700" letter-spacing="-4">(\d+)<\/text>/.exec(svg)?.[1] ?? null;

describe("OG card of a report older than contract 4.0", () => {
  it("shows the site score on IsAgentReady", () => {
    const { scan, report } = reportOf(olderScan());
    const svg = ogCard(scan, report, "isagentready");
    expect(headlineOf(svg)).toBe("70");
    expect(subtitleOf(svg)).toBe("MEASURED STABLE-CORE COVERAGE");
  });

  it("shows no score on WebMCP Audit when the page shows no Agent interfaces score", () => {
    const { scan, report } = reportOf(olderScan());
    const svg = ogCard(scan, report, "webmcpaudit");
    expect(headlineOf(svg)).toBeNull();
    expect(svg).toContain("Score unavailable");
    expect(subtitleOf(svg)).toBe("PROTOCOLS");
  });
});

describe("OG card of a current v3 report of an API site on WebMCP Audit", () => {
  it("shows the Agent interfaces score of the scan page, not the site score", () => {
    const { scan, report } = reportOf(apiScan());
    const headline = siteHeadline("webmcpaudit", scan, report);
    expect(headline.score).not.toBeNull();
    expect(headline.score).not.toBe(report.overall_score);
    const svg = ogCard(scan, report, "webmcpaudit");
    expect(headlineOf(svg)).toBe(String(headline.score));
    expect(svg).toContain(`font-size="32" font-weight="700">${headline.grade}</text>`);
    // The score is the score of one category, so the card names that category.
    const label = Option.getOrNull(
      Option.flatMapNullishOr(
        Arr.findFirst(report.categories, (category) => category.id === "agent_protocols"),
        (category) => category.label,
      ),
    );
    expect(label).not.toBeNull();
    expect(subtitleOf(svg)).toBe(Str.toUpperCase(label ?? ""));
  });
});
